/**
 * Fork: "Ajanların işleri" (agent work). A read-only company view of what each
 * agent is doing now, what waits for it, and where work waits in the flow.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 *
 * It only reads the run, task, decision, room and wait tables. It never goes
 * through the heartbeat service and never changes execution state
 * (rules/heartbeat-execution-boundaries.mdc): the per-agent concurrency limit
 * is read from the agent row with the same normalization the run queue uses.
 *
 * Fork (chat lane, plan §7.13): each active run says its dispatch lane and each
 * agent its chat slots, read with the same rule and policy queue dispatch uses
 * (`heartbeat/run-lanes.ts`, `departments/chat-lane.ts`); without rooms every
 * run is normal and no agent has chat slots.
 *
 * Privacy (doc/ISSUE-PRIVACY.md): a task's identifier and title appear only
 * when the viewer may read the task (`readCondition`, the viewer's
 * `issueReadSqlCondition`). Runs on other tasks keep only their timing, and
 * counts are company-wide totals that never name a task. The rooms' waits
 * (`flowWaits`, departments/flow-waits.ts) follow the room pages instead:
 * tasks the viewer may not read are neither counted nor listed there.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  approvals,
  authUsers,
  decisionRoutes,
  departmentAgents,
  departments,
  heartbeatRuns,
  issueApprovals,
  issueThreadInteractions,
  issues,
  resourceWaitEpisodes,
} from "@paperclipai/db";
import {
  AGENT_DEFAULT_MAX_CONCURRENT_RUNS,
  AGENT_WORK_ACTIVE_RUN_STATUSES,
  AGENT_WORK_FLOW_PREVIEW_LIMIT,
  AGENT_WORK_QUEUE_PREVIEW_LIMIT,
  AGENT_WORK_TIMELINE_HOURS,
  resolveAgentAppearance,
  type AgentWorkActiveRun,
  type AgentWorkActiveRunStatus,
  type AgentWorkAgent,
  type AgentWorkFlowItem,
  type AgentWorkFlowStage,
  type AgentWorkIssueRef,
  type AgentWorkLimitWait,
  type AgentWorkPerson,
  type AgentWorkQueuedTask,
  type AgentWorkResponse,
  type AgentWorkRoom,
  type AgentWorkTimelineRun,
  type AgentWorkWaitingItem,
} from "@paperclipai/shared";
import { executionIssueCondition } from "./issue-visibility.js";
// Fork (flow-waits): the rooms' unassigned and coordinator-held tasks for the rail (plan §7.12).
import { flowWaitsService } from "./departments/flow-waits.js";
// Fork (chat lane, plan §7.13): the lanes and chat slots as queue dispatch applies them.
import { classifyRunLanes, countRunningLanes, laneCapacity, type RunLane } from "./heartbeat/run-lanes.js";
import { effectiveChatLanePolicy, readChatLaneCompany } from "./departments/chat-lane.js";

const HOUR_MS = 60 * 60 * 1000;
const ACTIVE_RUN_STATUSES: string[] = [...AGENT_WORK_ACTIVE_RUN_STATUSES];
const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];
/** Open work an agent picks up next: assigned, and not in review, blocked or in the backlog. */
const QUEUE_ISSUE_STATUSES = ["todo", "in_progress"];
/** A wait episode counts while its current run is still live (the issue gate may have cancelled it). */
const LIVE_EPISODE_RUN_STATUSES = ["scheduled_retry", "queued", "running"];
const LIMIT_WAIT_KINDS: Array<"ai_account" | "device_login"> = ["ai_account", "device_login"];
const LIMIT_WAIT_REASONS = ["usage_limit", "credit_balance"];
/** The run queue's bounds for an agent's "at most N runs at once" setting (heartbeat/queue.ts). */
const MAX_CONCURRENT_RUNS_FLOOR = 1;
const MAX_CONCURRENT_RUNS_CEILING = 50;
/** Runner providers that hold one external turn, so the run queue runs them one at a time. */
const SINGLE_TURN_RUNNER_PROVIDERS = ["openai_dot", "grok_bot", "muse"];
/** Bounds for one read. Listed rows are capped; the stage and queue counts stay exact. */
const TIMELINE_RUN_LIMIT = 1000;
const DECISION_SCAN_LIMIT = 500;
/** "Today" may start at most this long ago (a day plus a daylight-saving hour). */
const DAY_START_MAX_AGE_MS = 26 * HOUR_MS;

type IssueFacts = {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  readable: boolean;
  execution: boolean;
};

type PendingDecision = {
  subjectKind: "interaction" | "approval";
  subjectId: string;
  issueId: string;
  title: string | null;
  since: Date;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function toIso(value: Date | string | null | undefined): string | null {
  return toDate(value)?.toISOString() ?? null;
}

function issueRef(issue: { id: string; identifier: string | null; title: string }): AgentWorkIssueRef {
  return { id: issue.id, identifier: issue.identifier ?? null, title: issue.title };
}

const priorityRankSql = sql<number>`case ${issues.priority}
  when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`;

/**
 * The agent's "at most N runs at once" setting as the run queue applies it:
 * `runtimeConfig.heartbeat.maxConcurrentRuns`, a number floored and bounded to
 * 1–50, default AGENT_DEFAULT_MAX_CONCURRENT_RUNS; single-turn runner
 * providers always run one at a time.
 */
export function agentMaxConcurrentRuns(agent: { adapterType: string; adapterConfig: unknown; runtimeConfig: unknown }): number {
  if (
    agent.adapterType === "paperclip_runner"
    && SINGLE_TURN_RUNNER_PROVIDERS.includes(String(record(agent.adapterConfig).provider))
  ) {
    return 1;
  }
  const raw = record(record(agent.runtimeConfig).heartbeat).maxConcurrentRuns;
  const value = typeof raw === "number" && Number.isFinite(raw) ? Math.floor(raw) : AGENT_DEFAULT_MAX_CONCURRENT_RUNS;
  return Math.max(MAX_CONCURRENT_RUNS_FLOOR, Math.min(MAX_CONCURRENT_RUNS_CEILING, value));
}

/** The viewer's local midnight when it is plausible; otherwise the last 24 hours. */
export function resolveDayStart(requested: Date | null | undefined, now: Date): Date {
  const fallback = new Date(now.getTime() - 24 * HOUR_MS);
  if (!requested || !Number.isFinite(requested.getTime())) return fallback;
  const age = now.getTime() - requested.getTime();
  if (age < 0 || age > DAY_START_MAX_AGE_MS) return fallback;
  return requested;
}

export interface AgentWorkOverviewOptions {
  now?: Date;
  /** Start of the viewer's day, for "done today". */
  dayStart?: Date | null;
  /** The viewer's task read predicate; every task is readable when omitted. */
  readCondition?: SQL<boolean>;
}

export function agentWorkService(db: Db) {
  // Fork (flow-waits): the rooms' waits, added to the overview for the rail.
  const roomWaits = flowWaitsService(db);

  /**
   * Identity, assignee and visibility of the given tasks, for the viewer. The
   * predicates stay in WHERE clauses: drizzle leaves select-list columns of a
   * single-table query unqualified, which would break their correlated subqueries.
   */
  async function loadIssueFacts(
    companyId: string,
    ids: string[],
    readCondition: SQL<boolean>,
  ): Promise<Map<string, IssueFacts>> {
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) return new Map();
    const scope = and(eq(issues.companyId, companyId), inArray(issues.id, unique));
    const [rows, readableRows, executionRows] = await Promise.all([
      db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          assigneeAgentId: issues.assigneeAgentId,
          assigneeUserId: issues.assigneeUserId,
        })
        .from(issues)
        .where(scope),
      db.select({ id: issues.id }).from(issues).where(and(scope, readCondition)),
      db.select({ id: issues.id }).from(issues).where(and(scope, executionIssueCondition())),
    ]);
    const readable = new Set(readableRows.map((row) => row.id));
    const execution = new Set(executionRows.map((row) => row.id));
    return new Map(
      rows.map((row) => [row.id, { ...row, readable: readable.has(row.id), execution: execution.has(row.id) }]),
    );
  }

  async function userNames(userIds: string[]): Promise<Map<string, string | null>> {
    const unique = Array.from(new Set(userIds));
    if (unique.length === 0) return new Map();
    const rows = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(inArray(authUsers.id, unique));
    return new Map(rows.map((row) => [row.id, row.name ?? null]));
  }

  /**
   * Every pending board question or approval on an open task of the company,
   * oldest first. A question addressed to an agent is agent work, not a
   * decision (the Decision Center's rule).
   */
  async function pendingDecisions(companyId: string): Promise<PendingDecision[]> {
    const openTask = and(
      eq(issues.companyId, companyId),
      notInArray(issues.status, CLOSED_ISSUE_STATUSES),
      executionIssueCondition(),
    );
    const approvalColumns = {
      subjectId: approvals.id,
      issueId: issues.id,
      payload: approvals.payload,
      since: approvals.createdAt,
    };
    const [interactionRows, routedApprovalRows, linkedApprovalRows] = await Promise.all([
      db
        .select({
          subjectId: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          title: issueThreadInteractions.title,
          since: issueThreadInteractions.createdAt,
        })
        .from(issueThreadInteractions)
        .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
        .where(
          and(
            eq(issueThreadInteractions.companyId, companyId),
            eq(issueThreadInteractions.status, "pending"),
            isNull(issueThreadInteractions.addresseeAgentId),
            openTask,
          ),
        )
        .orderBy(asc(issueThreadInteractions.createdAt))
        .limit(DECISION_SCAN_LIMIT),
      db
        .select(approvalColumns)
        .from(decisionRoutes)
        .innerJoin(approvals, eq(approvals.id, decisionRoutes.subjectId))
        .innerJoin(issues, eq(issues.id, decisionRoutes.issueId))
        .where(
          and(
            eq(decisionRoutes.companyId, companyId),
            eq(decisionRoutes.subjectKind, "approval"),
            eq(approvals.companyId, companyId),
            eq(approvals.status, "pending"),
            openTask,
          ),
        )
        .orderBy(asc(approvals.createdAt))
        .limit(DECISION_SCAN_LIMIT),
      db
        .select(approvalColumns)
        .from(issueApprovals)
        .innerJoin(approvals, eq(approvals.id, issueApprovals.approvalId))
        .innerJoin(issues, eq(issues.id, issueApprovals.issueId))
        .where(
          and(
            eq(issueApprovals.companyId, companyId),
            eq(approvals.companyId, companyId),
            eq(approvals.status, "pending"),
            openTask,
          ),
        )
        .orderBy(asc(approvals.createdAt))
        .limit(DECISION_SCAN_LIMIT),
    ]);

    const decisions: PendingDecision[] = interactionRows.map((row) => ({
      subjectKind: "interaction",
      subjectId: row.subjectId,
      issueId: row.issueId,
      title: row.title ?? null,
      since: row.since,
    }));
    const seenApprovals = new Set<string>();
    for (const row of [...routedApprovalRows, ...linkedApprovalRows]) {
      const key = `${row.subjectId}:${row.issueId}`;
      if (seenApprovals.has(key)) continue;
      seenApprovals.add(key);
      const title = record(row.payload).title;
      decisions.push({
        subjectKind: "approval",
        subjectId: row.subjectId,
        issueId: row.issueId,
        title: typeof title === "string" && title.trim().length > 0 ? title : null,
        since: row.since,
      });
    }
    return decisions.sort((a, b) => a.since.getTime() - b.since.getTime());
  }

  return {
    async overview(companyId: string, options: AgentWorkOverviewOptions = {}): Promise<AgentWorkResponse> {
      const now = options.now ?? new Date();
      const readCondition = options.readCondition ?? sql<boolean>`true`;
      const windowStart = new Date(now.getTime() - AGENT_WORK_TIMELINE_HOURS * HOUR_MS);
      // A run up to a day long that ended inside the window still shows; a longer one shows while active.
      const timelineLookback = new Date(windowStart.getTime() - AGENT_WORK_TIMELINE_HOURS * HOUR_MS);
      const dayStart = resolveDayStart(options.dayStart ?? null, now);

      const agentRows = await db
        .select({
          id: agents.id,
          name: agents.name,
          role: agents.role,
          title: agents.title,
          status: agents.status,
          appearance: agents.appearance,
          adapterType: agents.adapterType,
          adapterConfig: agents.adapterConfig,
          runtimeConfig: agents.runtimeConfig,
          // Raw, qualified names: drizzle leaves select-list columns of a single-table query unqualified.
          // The (company_id, agent_id, started_at) index answers max() per agent.
          lastRunAt: sql<Date | null>`(
            select max(last_run.started_at) from heartbeat_runs last_run
            where last_run.company_id = ${companyId} and last_run.agent_id = "agents"."id"
          )`.mapWith(heartbeatRuns.startedAt),
        })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), ne(agents.status, "terminated")))
        .orderBy(asc(agents.name));
      const agentIds = agentRows.map((row) => row.id);
      const agentIdSet = new Set(agentIds);

      const noActiveRun = sql<boolean>`not exists (
        select 1 from ${heartbeatRuns}
        where ${heartbeatRuns.companyId} = ${issues.companyId}
          and ${heartbeatRuns.issueId} = ${issues.id}
          and ${heartbeatRuns.status} in ('queued', 'running')
      )`;
      const noRunningRun = sql<boolean>`not exists (
        select 1 from ${heartbeatRuns}
        where ${heartbeatRuns.companyId} = ${issues.companyId}
          and ${heartbeatRuns.issueId} = ${issues.id}
          and ${heartbeatRuns.status} = 'running'
      )`;
      // An agent's queue leaves out tasks with a queued run: the agent's row shows that run instead.
      const queueCondition = and(
        eq(issues.companyId, companyId),
        isNotNull(issues.assigneeAgentId),
        inArray(issues.status, QUEUE_ISSUE_STATUSES),
        executionIssueCondition(),
        noActiveRun,
      );
      // The queued stage uses the same statuses as an agent's queue, assigned or not. A task whose
      // run waits for a free slot is not running yet, so it stays here (flagged) instead of "running".
      const todoCondition = and(
        eq(issues.companyId, companyId),
        inArray(issues.status, QUEUE_ISSUE_STATUSES),
        executionIssueCondition(),
        noRunningRun,
      );
      const reviewCondition = and(eq(issues.companyId, companyId), eq(issues.status, "in_review"), executionIssueCondition());
      const doneCondition = and(
        eq(issues.companyId, companyId),
        eq(issues.status, "done"),
        gte(issues.completedAt, dayStart),
        executionIssueCondition(),
      );
      const flowItemColumns = {
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        assigneeAgentId: issues.assigneeAgentId,
        assigneeUserId: issues.assigneeUserId,
      };
      const rankedQueue = db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          priority: issues.priority,
          assigneeAgentId: issues.assigneeAgentId,
          position: sql<number>`row_number() over (
            partition by ${issues.assigneeAgentId} order by ${priorityRankSql}, ${issues.createdAt}, ${issues.id}
          )`.as("position"),
        })
        .from(issues)
        .where(and(queueCondition, readCondition))
        .as("ranked_queue");

      const [
        roomRows,
        activeRunRows,
        timelineRunRows,
        decisions,
        queueCountRows,
        queueItemRows,
        todoStats,
        todoItems,
        reviewStats,
        reviewItems,
        doneCount,
        doneItems,
        limitRows,
        flowWaits,
        laneCompany,
      ] = await Promise.all([
        db
          .select({
            agentId: departmentAgents.agentId,
            id: departments.id,
            key: departments.key,
            name: departments.name,
            color: departments.color,
          })
          .from(departmentAgents)
          .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
          .where(
            and(eq(departmentAgents.companyId, companyId), eq(departments.companyId, companyId), isNull(departments.archivedAt)),
          ),
        db
          .select({
            id: heartbeatRuns.id,
            agentId: heartbeatRuns.agentId,
            status: heartbeatRuns.status,
            issueId: heartbeatRuns.issueId,
            invocationSource: heartbeatRuns.invocationSource,
            createdAt: heartbeatRuns.createdAt,
            startedAt: heartbeatRuns.startedAt,
            // Fork (chat lane): what the lane rule reads; only the task id of the context snapshot.
            wakeupRequestId: heartbeatRuns.wakeupRequestId,
            contextIssueId: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'issueId'`,
          })
          .from(heartbeatRuns)
          .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.status, ACTIVE_RUN_STATUSES)))
          .orderBy(asc(heartbeatRuns.createdAt)),
        agentIds.length === 0
          ? Promise.resolve([])
          : db
            .select({
              id: heartbeatRuns.id,
              agentId: heartbeatRuns.agentId,
              status: heartbeatRuns.status,
              issueId: heartbeatRuns.issueId,
              invocationSource: heartbeatRuns.invocationSource,
              startedAt: heartbeatRuns.startedAt,
              finishedAt: heartbeatRuns.finishedAt,
              updatedAt: heartbeatRuns.updatedAt,
            })
            .from(heartbeatRuns)
            .where(
              and(
                eq(heartbeatRuns.companyId, companyId),
                inArray(heartbeatRuns.agentId, agentIds),
                gte(heartbeatRuns.startedAt, timelineLookback),
                or(
                  gte(heartbeatRuns.startedAt, windowStart),
                  gte(heartbeatRuns.finishedAt, windowStart),
                  and(isNull(heartbeatRuns.finishedAt), inArray(heartbeatRuns.status, ACTIVE_RUN_STATUSES)),
                ),
              ),
            )
            .orderBy(desc(heartbeatRuns.startedAt))
            .limit(TIMELINE_RUN_LIMIT),
        pendingDecisions(companyId),
        db
          .select({ agentId: issues.assigneeAgentId, count: sql<number>`count(*)::int` })
          .from(issues)
          .where(queueCondition)
          .groupBy(issues.assigneeAgentId),
        db
          .select()
          .from(rankedQueue)
          .where(lte(rankedQueue.position, AGENT_WORK_QUEUE_PREVIEW_LIMIT))
          .orderBy(asc(rankedQueue.assigneeAgentId), asc(rankedQueue.position)),
        db
          .select({
            count: sql<number>`count(*)::int`,
            oldest: sql<Date | null>`min(${issues.createdAt})`.mapWith(issues.createdAt),
          })
          .from(issues)
          .where(todoCondition),
        db
          .select({ ...flowItemColumns, since: issues.createdAt })
          .from(issues)
          .where(and(todoCondition, readCondition))
          .orderBy(asc(priorityRankSql), asc(issues.createdAt))
          .limit(AGENT_WORK_FLOW_PREVIEW_LIMIT),
        db
          .select({
            count: sql<number>`count(*)::int`,
            oldest: sql<Date | null>`min(${issues.updatedAt})`.mapWith(issues.updatedAt),
          })
          .from(issues)
          .where(reviewCondition),
        db
          .select({ ...flowItemColumns, since: issues.updatedAt })
          .from(issues)
          .where(and(reviewCondition, readCondition))
          .orderBy(asc(issues.updatedAt))
          .limit(AGENT_WORK_FLOW_PREVIEW_LIMIT),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(issues)
          .where(doneCondition)
          .then((rows) => Number(rows[0]?.count ?? 0)),
        db
          .select({ ...flowItemColumns, since: issues.completedAt })
          .from(issues)
          .where(and(doneCondition, readCondition))
          .orderBy(desc(issues.completedAt))
          .limit(AGENT_WORK_FLOW_PREVIEW_LIMIT),
        db
          .select({
            agentId: resourceWaitEpisodes.agentId,
            kind: resourceWaitEpisodes.kind,
            reason: resourceWaitEpisodes.reason,
            since: resourceWaitEpisodes.since,
            resumeAt: resourceWaitEpisodes.resumeAt,
          })
          .from(resourceWaitEpisodes)
          .leftJoin(
            heartbeatRuns,
            and(eq(heartbeatRuns.id, resourceWaitEpisodes.currentRunId), eq(heartbeatRuns.companyId, companyId)),
          )
          .leftJoin(issues, and(eq(issues.id, resourceWaitEpisodes.issueId), eq(issues.companyId, companyId)))
          .where(
            and(
              eq(resourceWaitEpisodes.companyId, companyId),
              isNull(resourceWaitEpisodes.resolvedAt),
              inArray(resourceWaitEpisodes.kind, LIMIT_WAIT_KINDS),
              inArray(resourceWaitEpisodes.reason, LIMIT_WAIT_REASONS),
              or(isNull(resourceWaitEpisodes.currentRunId), inArray(heartbeatRuns.status, LIVE_EPISODE_RUN_STATUSES)),
              or(
                isNull(resourceWaitEpisodes.issueId),
                and(notInArray(issues.status, CLOSED_ISSUE_STATUSES), isNull(issues.hiddenAt)),
              ),
            ),
          )
          .orderBy(asc(resourceWaitEpisodes.since)),
        // Fork (flow-waits): read with the viewer's task predicate, so unreadable tasks are not counted.
        roomWaits.company(companyId, { now, readCondition }),
        // Fork (chat lane, plan §7.13): lanes exist only in a company with rooms; coordinators get a chat slot.
        readChatLaneCompany(db, companyId),
      ]);

      // Fork (chat lane, plan §7.13): the lane policy dispatch applies (one rule, chat-lane.ts) and one lane read
      // for the whole page; agents without a lane stay normal.
      const chatSlotsByAgent = new Map<string, number>();
      for (const agent of agentRows) {
        const lanePolicy = effectiveChatLanePolicy(agent, laneCompany);
        if (lanePolicy.enabled) chatSlotsByAgent.set(agent.id, lanePolicy.chatSlots);
      }
      const runLanes: Map<string, RunLane> = chatSlotsByAgent.size > 0
        ? await classifyRunLanes(
          db,
          activeRunRows
            .filter((run) => chatSlotsByAgent.has(run.agentId))
            .map((run) => ({
              id: run.id,
              companyId,
              agentId: run.agentId,
              issueId: run.issueId,
              contextSnapshot: run.contextIssueId ? { issueId: run.contextIssueId } : null,
              wakeupRequestId: run.wakeupRequestId,
            })),
        )
        : new Map();
      const laneOf = (runId: string): RunLane => runLanes.get(runId) ?? "normal";

      // Runs that started before the lookback and are still active belong on the timeline too.
      const timelineRows = [...timelineRunRows];
      const timelineIds = new Set(timelineRows.map((row) => row.id));
      for (const run of activeRunRows) {
        if (run.startedAt && !timelineIds.has(run.id) && run.startedAt.getTime() < timelineLookback.getTime()) {
          timelineRows.push({ ...run, finishedAt: null, updatedAt: run.startedAt });
          timelineIds.add(run.id);
        }
      }

      const issueFacts = await loadIssueFacts(
        companyId,
        [
          ...activeRunRows.map((run) => run.issueId),
          ...timelineRows.map((run) => run.issueId),
          ...decisions.map((decision) => decision.issueId),
        ].filter((id): id is string => Boolean(id)),
        readCondition,
      );

      // Decision routing: room, deciders, card question and urgency of each pending decision.
      const subjectIds = Array.from(new Set(decisions.map((decision) => decision.subjectId)));
      const routeRows = subjectIds.length
        ? await db
          .select({
            subjectKind: decisionRoutes.subjectKind,
            subjectId: decisionRoutes.subjectId,
            departmentId: decisionRoutes.departmentId,
            card: decisionRoutes.card,
            urgency: decisionRoutes.urgency,
            deadlineAt: decisionRoutes.deadlineAt,
            deciderUserIds: decisionRoutes.deciderUserIds,
          })
          .from(decisionRoutes)
          .where(and(eq(decisionRoutes.companyId, companyId), inArray(decisionRoutes.subjectId, subjectIds)))
        : [];
      const routes = new Map(routeRows.map((row) => [`${row.subjectKind}:${row.subjectId}`, row]));
      const routedRoomIds = Array.from(
        new Set(routeRows.map((row) => row.departmentId).filter((id): id is string => Boolean(id))),
      );
      const routedRooms = routedRoomIds.length
        ? await db
          .select({ id: departments.id, key: departments.key, name: departments.name, color: departments.color })
          .from(departments)
          .where(and(eq(departments.companyId, companyId), inArray(departments.id, routedRoomIds)))
        : [];
      const roomById = new Map<string, AgentWorkRoom>(
        routedRooms.map((room) => [room.id, { id: room.id, key: room.key, name: room.name, color: room.color ?? null }]),
      );
      const names = await userNames(
        [
          ...routeRows.flatMap((row) => row.deciderUserIds ?? []),
          ...[...todoItems, ...reviewItems, ...doneItems].map((row) => row.assigneeUserId),
          ...decisions.map((decision) => issueFacts.get(decision.issueId)?.assigneeUserId),
        ].filter((id): id is string => Boolean(id)),
      );
      const people = (ids: string[] | null | undefined): AgentWorkPerson[] =>
        (ids ?? []).map((userId) => ({ userId, name: names.get(userId) ?? null }));
      const userName = (userId: string | null | undefined) => (userId ? names.get(userId) ?? null : null);

      // The waiting stage and each agent's waits, from the pending decisions on readable tasks.
      const waitingIssueIds = new Set(decisions.map((decision) => decision.issueId));
      const waitingByAgent = new Map<string, AgentWorkWaitingItem[]>();
      const waitingItems: AgentWorkFlowItem[] = [];
      const listedWaitingIssues = new Set<string>();
      for (const decision of decisions) {
        const issue = issueFacts.get(decision.issueId);
        if (!issue?.readable) continue;
        const route = routes.get(`${decision.subjectKind}:${decision.subjectId}`);
        const cardQuestion = record(route?.card).question;
        const deciders = people(route?.deciderUserIds);
        if (issue.assigneeAgentId && agentIdSet.has(issue.assigneeAgentId)) {
          const list = waitingByAgent.get(issue.assigneeAgentId) ?? [];
          list.push({
            subjectKind: decision.subjectKind,
            subjectId: decision.subjectId,
            issue: issueRef(issue),
            question: typeof cardQuestion === "string" && cardQuestion.trim() ? cardQuestion : decision.title,
            room: route?.departmentId ? roomById.get(route.departmentId) ?? null : null,
            deciders,
            urgency: route?.urgency === "urgent" ? "urgent" : "normal",
            since: decision.since.toISOString(),
            deadlineAt: toIso(route?.deadlineAt),
          });
          waitingByAgent.set(issue.assigneeAgentId, list);
        }
        if (!listedWaitingIssues.has(issue.id) && waitingItems.length < AGENT_WORK_FLOW_PREVIEW_LIMIT) {
          listedWaitingIssues.add(issue.id);
          waitingItems.push({
            issue: issueRef(issue),
            run: null,
            assigneeAgentId: issue.assigneeAgentId,
            assigneeUserName: userName(issue.assigneeUserId),
            since: decision.since.toISOString(),
            deciders,
            waitingForSlot: false,
          });
        }
      }

      const roomByAgent = new Map<string, AgentWorkRoom>(
        roomRows.map((row) => [row.agentId, { id: row.id, key: row.key, name: row.name, color: row.color ?? null }]),
      );

      const runIssue = (issueId: string | null): { issue: AgentWorkIssueRef | null; restricted: boolean } => {
        if (!issueId) return { issue: null, restricted: false };
        const issue = issueFacts.get(issueId);
        return issue?.readable ? { issue: issueRef(issue), restricted: false } : { issue: null, restricted: true };
      };

      const activeByAgent = new Map<string, AgentWorkActiveRun[]>();
      for (const run of activeRunRows) {
        if (!agentIdSet.has(run.agentId)) continue;
        const list = activeByAgent.get(run.agentId) ?? [];
        list.push({
          id: run.id,
          status: run.status as AgentWorkActiveRunStatus,
          ...runIssue(run.issueId),
          invocationSource: run.invocationSource,
          createdAt: run.createdAt.toISOString(),
          startedAt: toIso(run.startedAt),
          lane: laneOf(run.id),
        });
        activeByAgent.set(run.agentId, list);
      }

      const timelineByAgent = new Map<string, AgentWorkTimelineRun[]>();
      const timelineSorted = timelineRows
        .filter((run): run is typeof run & { startedAt: Date } => Boolean(run.startedAt) && agentIdSet.has(run.agentId))
        .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
      for (const run of timelineSorted) {
        const active = ACTIVE_RUN_STATUSES.includes(run.status);
        // A settled run without a finish time ends at its last update, never at "now".
        const finishedAt = active ? null : toIso(run.finishedAt ?? run.updatedAt ?? run.startedAt);
        const list = timelineByAgent.get(run.agentId) ?? [];
        list.push({
          id: run.id,
          status: run.status,
          ...runIssue(run.issueId),
          invocationSource: run.invocationSource,
          startedAt: run.startedAt.toISOString(),
          finishedAt,
        });
        timelineByAgent.set(run.agentId, list);
      }

      const queueCounts = new Map(queueCountRows.map((row) => [row.agentId ?? "", Number(row.count)]));
      const queueItemsByAgent = new Map<string, AgentWorkQueuedTask[]>();
      for (const row of queueItemRows) {
        if (!row.assigneeAgentId) continue;
        const list = queueItemsByAgent.get(row.assigneeAgentId) ?? [];
        list.push({
          id: row.id,
          identifier: row.identifier ?? null,
          title: row.title,
          status: row.status,
          priority: row.priority,
          waitingDecision: waitingIssueIds.has(row.id),
        });
        queueItemsByAgent.set(row.assigneeAgentId, list);
      }

      const limitByAgent = new Map<string, AgentWorkLimitWait>();
      for (const row of limitRows) {
        const resumeAt = toDate(row.resumeAt);
        const existing = limitByAgent.get(row.agentId);
        if (!existing) {
          limitByAgent.set(row.agentId, {
            kind: row.kind === "device_login" ? "device_login" : "ai_account",
            reason: row.reason === "credit_balance" ? "credit_balance" : "usage_limit",
            since: row.since.toISOString(),
            resumeAt: resumeAt?.toISOString() ?? null,
          });
        } else if (resumeAt && (!existing.resumeAt || resumeAt.getTime() > Date.parse(existing.resumeAt))) {
          existing.resumeAt = resumeAt.toISOString();
        }
      }

      const agentsOut: AgentWorkAgent[] = agentRows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role,
        title: row.title ?? null,
        status: row.status,
        appearance: resolveAgentAppearance(row.appearance, row.id),
        room: roomByAgent.get(row.id) ?? null,
        maxConcurrentRuns: agentMaxConcurrentRuns(row),
        chatLaneSlots: chatSlotsByAgent.get(row.id) ?? 0,
        activeRuns: activeByAgent.get(row.id) ?? [],
        timelineRuns: timelineByAgent.get(row.id) ?? [],
        queued: { count: queueCounts.get(row.id) ?? 0, items: queueItemsByAgent.get(row.id) ?? [] },
        waiting: waitingByAgent.get(row.id) ?? [],
        limitWait: limitByAgent.get(row.id) ?? null,
        lastRunAt: toIso(row.lastRunAt),
      }));

      // Running stage: one unit per task with a running run, plus each running run without a task.
      // A queued run is not running yet; its task stays in the queued stage. Conversation threads
      // are not tasks, like in the other execution totals.
      const runningUnits = new Map<
        string,
        { since: Date; agentId: string; issueId: string | null; runId: string; invocationSource: string }
      >();
      for (const run of activeRunRows) {
        if (run.status !== "running" || !agentIdSet.has(run.agentId)) continue;
        const issue = run.issueId ? issueFacts.get(run.issueId) : undefined;
        if (issue && !issue.execution) continue;
        const key = run.issueId ? `issue:${run.issueId}` : `run:${run.id}`;
        const since = run.startedAt ?? run.createdAt;
        const existing = runningUnits.get(key);
        if (!existing || since.getTime() < existing.since.getTime()) {
          runningUnits.set(key, {
            since,
            agentId: run.agentId,
            issueId: run.issueId,
            runId: run.id,
            invocationSource: run.invocationSource,
          });
        }
      }
      const runningSorted = [...runningUnits.values()].sort((a, b) => a.since.getTime() - b.since.getTime());
      const runningItems: AgentWorkFlowItem[] = [];
      for (const unit of runningSorted) {
        if (runningItems.length >= AGENT_WORK_FLOW_PREVIEW_LIMIT) break;
        const base = {
          assigneeAgentId: unit.agentId,
          assigneeUserName: null,
          since: unit.since.toISOString(),
          deciders: [],
          waitingForSlot: false,
        };
        if (!unit.issueId) {
          // A run without a task is listed as the run itself, so it can be opened.
          runningItems.push({ ...base, issue: null, run: { id: unit.runId, invocationSource: unit.invocationSource } });
          continue;
        }
        const issue = issueFacts.get(unit.issueId);
        if (!issue?.readable) continue;
        runningItems.push({ ...base, issue: issueRef(issue), run: null });
      }

      // Tasks whose only active run is queued: they wait for a free slot.
      const runningIssueIds = new Set(
        activeRunRows.filter((run) => run.status === "running" && run.issueId).map((run) => run.issueId),
      );
      // Fork (chat lane, plan §7.13): a chat-lane run waits only while no slot of either lane is free for it.
      const runningByAgent = new Map<string, Array<{ id: string }>>();
      for (const run of activeRunRows) {
        if (run.status !== "running") continue;
        runningByAgent.set(run.agentId, [...(runningByAgent.get(run.agentId) ?? []), run]);
      }
      const laneSlotsFree = (agentId: string): number => {
        const agent = agentRows.find((row) => row.id === agentId);
        if (!agent) return 0;
        const capacity = laneCapacity({
          maxConcurrentRuns: agentMaxConcurrentRuns(agent),
          chatSlots: chatSlotsByAgent.get(agentId) ?? 0,
          ...countRunningLanes(runningByAgent.get(agentId) ?? [], runLanes),
        });
        return capacity.chatFree + capacity.normalFree;
      };
      const waitsForSlot = (run: { id: string; agentId: string }) =>
        laneOf(run.id) !== "chat" || laneSlotsFree(run.agentId) <= 0;
      const slotWaitIssueIds = new Set(
        activeRunRows
          .filter((run) => run.status === "queued" && run.issueId && !runningIssueIds.has(run.issueId) && waitsForSlot(run))
          .map((run) => run.issueId),
      );

      const toFlowItem = (row: {
        id: string;
        identifier: string | null;
        title: string;
        assigneeAgentId: string | null;
        assigneeUserId: string | null;
        since: Date | null;
      }): AgentWorkFlowItem => ({
        issue: issueRef(row),
        run: null,
        assigneeAgentId: row.assigneeAgentId ?? null,
        assigneeUserName: userName(row.assigneeUserId),
        since: toIso(row.since),
        deciders: [],
        waitingForSlot: false,
      });

      const flowStage = (
        count: number,
        oldestSince: Date | string | null | undefined,
        items: AgentWorkFlowItem[],
      ): AgentWorkFlowStage => ({ count, oldestSince: count > 0 ? toIso(oldestSince) : null, items });

      return {
        companyId,
        generatedAt: now.toISOString(),
        window: { start: windowStart.toISOString(), end: now.toISOString() },
        dayStart: dayStart.toISOString(),
        agents: agentsOut,
        flow: {
          queued: flowStage(
            Number(todoStats[0]?.count ?? 0),
            todoStats[0]?.oldest,
            todoItems.map((row) => ({ ...toFlowItem(row), waitingForSlot: slotWaitIssueIds.has(row.id) })),
          ),
          running: flowStage(runningUnits.size, runningSorted[0]?.since, runningItems),
          inReview: flowStage(Number(reviewStats[0]?.count ?? 0), reviewStats[0]?.oldest, reviewItems.map(toFlowItem)),
          waitingDecision: flowStage(waitingIssueIds.size, decisions[0]?.since, waitingItems),
          doneToday: flowStage(doneCount, null, doneItems.map(toFlowItem)),
        },
        flowWaits,
      };
    },
  };
}

export type AgentWorkService = ReturnType<typeof agentWorkService>;
