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
 * Fork (agent work UX, 2026-11-27; doc/plans/2026-11-27-vpn-yapi/ux-duzeltmeleri.md
 * §C–D): every agent comes in the owner's room order with a one-line state;
 * every active run says why the agent woke (the run's stored wake reason) and a
 * queued run its place in the agent's queue, in the order queue dispatch
 * starts runs (`dispatchOrder`, mirroring heartbeat/queue.ts without calling
 * it); each blocked task says what it waits for (its stated wait first,
 * departments/issue-waits.ts, else its unfinished blockers, else a decision,
 * limit or unblock owner, else its finished blockers: it waits for the
 * agent's turn, else "no reason written"); each agent says how many of its
 * tasks sit in the backlog, how long one of its runs takes (its average over
 * the last 24 hours without runs under a minute or over 6 hours, else the
 * company's, else a fixed guess) and what it does next (every queued run,
 * then open tasks).
 *
 * Privacy (doc/ISSUE-PRIVACY.md): a task's identifier and title appear only
 * when the viewer may read the task (`readCondition`, the viewer's
 * `issueReadSqlCondition`). Runs on other tasks keep only their timing (and a
 * wake code without its task or person), and counts are company-wide totals
 * that never name a task. Blocked tasks and blockers the viewer may not read
 * are counted, never named. The rooms' waits (`flowWaits`,
 * departments/flow-waits.ts) follow the room pages instead: tasks the viewer
 * may not read are neither counted nor listed there.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentWakeupRequests,
  agents,
  approvals,
  authUsers,
  decisionRoutes,
  departmentAgents,
  departments,
  heartbeatRuns,
  issueApprovals,
  issueComments,
  issueRelations,
  issueThreadInteractions,
  issues,
  projects,
  resourceWaitEpisodes,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  AGENT_DEFAULT_MAX_CONCURRENT_RUNS,
  AGENT_WORK_ACTIVE_RUN_STATUSES,
  AGENT_WORK_BLOCKED_LIST_LIMIT,
  AGENT_WORK_DEFAULT_RUN_MS,
  AGENT_WORK_ESTIMATE_MAX_RUN_MS,
  AGENT_WORK_ESTIMATE_MIN_RUN_MS,
  AGENT_WORK_ESTIMATE_WINDOW_HOURS,
  AGENT_WORK_FLOW_PREVIEW_LIMIT,
  AGENT_WORK_PLAN_LIMIT,
  AGENT_WORK_QUEUE_PREVIEW_LIMIT,
  AGENT_WORK_TIMELINE_HOURS,
  ROADMAP_TERMINAL_STATUSES,
  compareAgentWorkAgents,
  compareAgentWorkRooms,
  resolveAgentAppearance,
  type AgentWorkActiveRun,
  type AgentWorkActiveRunStatus,
  type AgentWorkAgent,
  type AgentWorkBlockedKind,
  type AgentWorkBlockedTask,
  type AgentWorkBlocker,
  type AgentWorkFlowItem,
  type AgentWorkFlowStage,
  type AgentWorkHolder,
  type AgentWorkIssueRef,
  type AgentWorkLimitWait,
  type AgentWorkPerson,
  type AgentWorkPlanItem,
  type AgentWorkQueuedTask,
  type AgentWorkReleaseRef,
  type AgentWorkResponse,
  type AgentWorkRoom,
  type AgentWorkRunEstimate,
  type AgentWorkState,
  type AgentWorkStateReason,
  type AgentWorkTimelineRun,
  type AgentWorkWaitingItem,
  type AgentWorkWake,
  type AgentWorkWakeActor,
  type AgentWorkWakeCode,
  type IssueUnblockDescriptor,
  type IssueWaitKind,
} from "@paperclipai/shared";
import { executionIssueCondition } from "./issue-visibility.js";
// Fork (flow-waits): the rooms' unassigned and coordinator-held tasks for the rail (plan §7.12).
import { flowWaitsService } from "./departments/flow-waits.js";
// Fork (chat lane, plan §7.13): the lanes and chat slots as queue dispatch applies them.
import { classifyRunLanes, countRunningLanes, laneCapacity, orderForLanes, type RunLane } from "./heartbeat/run-lanes.js";
import { effectiveChatLanePolicy, readChatLaneCompany } from "./departments/chat-lane.js";
// Fork (agent work UX §C3): what a blocked task waits for, read with the release-work rules that own it.
import { issueWaitService } from "./departments/issue-waits.js";
import { mirroredLabelNames, roadmapDisplayLabel } from "./departments/roadmap.js";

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
/** Agent statuses that cannot start a run (the run queue's invokability gate). */
const NOT_RUNNABLE_AGENT_STATUSES = ["paused", "error", "pending_approval", "terminated"];
/**
 * Finished runs that give an agent's run estimate: a cancelled run often stops at once. Runs outside
 * AGENT_WORK_ESTIMATE_MIN_RUN_MS–AGENT_WORK_ESTIMATE_MAX_RUN_MS are left out too.
 */
const ESTIMATE_RUN_STATUSES = ["succeeded", "failed", "timed_out"];
/** Tasks the agent work page lists as the agent's next work (its queue preview and its plan). */
const QUEUE_LIST_LIMIT = Math.max(AGENT_WORK_QUEUE_PREVIEW_LIMIT, AGENT_WORK_PLAN_LIMIT);

type IssueFacts = {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  priority: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  /** The agent's chat (a conversation thread), not a task. */
  conversation: boolean;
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

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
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

// ---------------------------------------------------------------------------
// Fork (agent work UX §C–D): pure rules, tested on their own
// ---------------------------------------------------------------------------

/** Stored wake reasons (`context_snapshot.wakeReason`, else the wake request's `reason`) and how the page words them. */
const WAKE_CODE_BY_REASON: Readonly<Record<string, AgentWorkWakeCode>> = {
  issue_blockers_resolved: "blockers_resolved",
  issue_assigned: "assigned",
  issue_checked_out: "assigned",
  issue_comment_mentioned: "mentioned",
  issue_mention: "mentioned",
  issue_interaction_resolved: "decision_answered",
  "ask_user_questions.answered": "decision_answered",
  issue_children_completed: "children_completed",
  chat_task_completed: "children_completed",
  execution_review_requested: "review_requested",
  native_completion_review: "review_requested",
  execution_approval_requested: "approval_requested",
  execution_changes_requested: "changes_requested",
  approval_approved: "approval_approved",
  issue_reopened_via_comment: "reopened",
  issue_status_changed: "status_changed",
  issue_unblock_requested: "unblock_requested",
  retry_failed_run: "retry",
  transient_failure_retry: "retry",
  process_lost_retry: "retry",
  task_retry: "retry",
  ai_connection_pool_retry: "retry",
  ai_connection_busy_retry: "retry",
  workspace_busy_retry: "retry",
  environment_wait_retry: "retry",
  interaction_continuation_infra_retry: "retry",
  max_turns_continuation_retry: "retry",
  native_safe_replacement: "retry",
  run_liveness_continuation: "continuation",
  issue_continuation_needed: "continuation",
  finish_successful_run_handoff: "continuation",
  missing_issue_comment: "continuation",
  execution_resumed: "continuation",
  provider_quota_recovery: "limit_reset",
  issue_monitor_due: "monitor",
  issue_monitor_recovery: "monitor",
  issue_monitor_recovery_issue: "monitor",
  scheduled_maintenance: "monitor",
  issue_recovery_action_restored: "recovery",
  source_scoped_recovery_action: "recovery",
  execution_review_participant_recovery: "recovery",
  issue_review_path_lost: "recovery",
  issue_disposition_repair: "recovery",
  issue_tree_restored: "recovery",
  issue_tree_resumed: "recovery",
  task_watchdog_stopped_subtree: "recovery",
  heartbeat_timer: "timer",
  timer: "timer",
  manual: "manual",
  gateway_chat_message: "chat_message",
};

/**
 * Why the agent woke for a run (plan §C2). A comment wake that answered a
 * question or approval (an interaction in its context) is a decision answer;
 * one on the agent's chat is a chat message. A reason the page does not word
 * is `other`, except a timer run; a run without a reason is named by how it
 * started.
 */
export function wakeCodeFor(input: {
  reason: string | null;
  invocationSource: string;
  interactionResolved: boolean;
  conversation: boolean;
}): AgentWorkWakeCode {
  const reason = text(input.reason);
  if (reason === "issue_commented") {
    if (input.interactionResolved) return "decision_answered";
    return input.conversation ? "chat_message" : "commented";
  }
  if (reason) return WAKE_CODE_BY_REASON[reason] ?? (input.invocationSource === "timer" ? "timer" : "other");
  switch (input.invocationSource) {
    case "timer":
      return "timer";
    case "assignment":
      return "assigned";
    case "on_demand":
      return "manual";
    default:
      return "other";
  }
}

/**
 * The agent's one-line state (plan §C1), the first rule that applies: a run
 * is going; its work waits for a usage limit; it cannot run (paused, error,
 * waiting for approval) while work waits for it; runs wait in its queue; open
 * tasks wait with no run; a task waits for a decision; tasks are blocked;
 * otherwise idle.
 */
export function agentWorkState(input: {
  status: string;
  runningCount: number;
  queuedRunCount: number;
  queuedTaskCount: number;
  limitWait: boolean;
  decisionCount: number;
  blockedCount: number;
}): { state: AgentWorkState; reason: AgentWorkStateReason } {
  if (input.runningCount > 0) return { state: "running", reason: "running" };
  if (input.limitWait) return { state: "waiting", reason: "limit" };
  const queuedWork = input.queuedRunCount + input.queuedTaskCount;
  if (queuedWork > 0 && NOT_RUNNABLE_AGENT_STATUSES.includes(input.status)) {
    return { state: "waiting", reason: "agent_status" };
  }
  if (input.queuedRunCount > 0) return { state: "queued", reason: "queued_runs" };
  if (input.queuedTaskCount > 0) return { state: "queued", reason: "queued_tasks" };
  if (input.decisionCount > 0) return { state: "waiting", reason: "decision" };
  if (input.blockedCount > 0) return { state: "waiting", reason: "blocked" };
  return { state: "idle", reason: "idle" };
}

export interface DispatchOrderRun {
  id: string;
  createdAt: Date;
  /** The task the run works on (the run's issue, else the task in its context). */
  issueId: string | null;
}

/**
 * Queued runs in the order queue dispatch starts them (heartbeat/queue.ts,
 * startNextQueuedRunForAgent): an in-progress task whose blockers are done
 * first, then other tasks whose blockers are done, then runs without a task,
 * then tasks still blocked; within each, by the task's priority and then the
 * oldest run first. Chat-lane runs go before all of them, oldest first
 * (heartbeat/run-lanes.ts, orderForLanes). Read-only: it never claims a run.
 */
export function dispatchOrder<T extends DispatchOrderRun>(
  runs: readonly T[],
  facts: {
    issue(id: string): { status: string; priority: string } | null;
    /** Every blocker of the task is done or cancelled. */
    dependencyReady(id: string): boolean;
  },
  lanes: ReadonlyMap<string, RunLane>,
): T[] {
  const priorityRank = (priority: string | null | undefined) => {
    const ranks: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    return priority && priority in ranks ? ranks[priority]! : 4;
  };
  const rank = (run: T) => {
    if (!run.issueId) return 2;
    if (!facts.dependencyReady(run.issueId)) return 3;
    return facts.issue(run.issueId)?.status === "in_progress" ? 0 : 1;
  };
  const prioritized = [...runs].sort((left, right) => {
    const rankOrder = rank(left) - rank(right);
    if (rankOrder !== 0) return rankOrder;
    const leftPriority = priorityRank(left.issueId ? facts.issue(left.issueId)?.priority : null);
    const rightPriority = priorityRank(right.issueId ? facts.issue(right.issueId)?.priority : null);
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    return left.createdAt.getTime() - right.createdAt.getTime();
  });
  return orderForLanes(prioritized, lanes);
}

/**
 * What a blocked task waits for (plan §C3): its stated wait
 * (`issue_wait_reasons`) first; else its unfinished blockers (a release when
 * every blocker the viewer may read is in the same open release and none is
 * hidden, else a task); else a pending decision, an account limit or an
 * unblock owner; else `unblocked` when its blockers all finished (it waits
 * for the agent's turn); else `missing` ("no reason written").
 */
export function blockedKindFor(input: {
  reasonKind: IssueWaitKind | null;
  blockerReleases: Array<AgentWorkReleaseRef | null>;
  hiddenBlockerCount: number;
  pendingDecision: boolean;
  limit: boolean;
  unblockOwner: boolean;
  /** Finished (done or cancelled) blockers, also those the viewer may not read. */
  resolvedBlockerCount: number;
}): { kind: AgentWorkBlockedKind; release: AgentWorkReleaseRef | null } {
  if (input.reasonKind) return { kind: input.reasonKind, release: null };
  if (input.blockerReleases.length > 0 || input.hiddenBlockerCount > 0) {
    const [first] = input.blockerReleases;
    const oneRelease =
      input.hiddenBlockerCount === 0
      && first
      && input.blockerReleases.every((release) => release?.id === first.id);
    return oneRelease ? { kind: "release", release: first } : { kind: "task", release: null };
  }
  if (input.pendingDecision) return { kind: "decision", release: null };
  if (input.limit) return { kind: "limit", release: null };
  if (input.unblockOwner) return { kind: "person", release: null };
  if (input.resolvedBlockerCount > 0) return { kind: "unblocked", release: null };
  return { kind: "missing", release: null };
}

/**
 * An agent's run estimate (plan §D): its own average over the window when it
 * finished a run there, else the company's average, else the fixed default.
 */
export function runEstimateFor(
  agent: { samples: number; totalMs: number } | null | undefined,
  company: { samples: number; totalMs: number },
): AgentWorkRunEstimate {
  const average = (stats: { samples: number; totalMs: number }) =>
    Math.max(60_000, Math.round(stats.totalMs / stats.samples / 60_000) * 60_000);
  if (agent && agent.samples > 0) return { runMs: average(agent), basis: "agent", sampleCount: agent.samples };
  if (company.samples > 0) return { runMs: average(company), basis: "company", sampleCount: company.samples };
  return { runMs: AGENT_WORK_DEFAULT_RUN_MS, basis: "default", sampleCount: 0 };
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
  // Fork (agent work UX §C3): the stated waits and blockers of blocked tasks.
  const issueWaits = issueWaitService(db);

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
          priority: issues.priority,
          assigneeAgentId: issues.assigneeAgentId,
          assigneeUserId: issues.assigneeUserId,
          conversationAgentId: issues.conversationAgentId,
        })
        .from(issues)
        .where(scope),
      db.select({ id: issues.id }).from(issues).where(and(scope, readCondition)),
      db.select({ id: issues.id }).from(issues).where(and(scope, executionIssueCondition())),
    ]);
    const readable = new Set(readableRows.map((row) => row.id));
    const execution = new Set(executionRows.map((row) => row.id));
    return new Map(
      rows.map(({ conversationAgentId, ...row }) => [
        row.id,
        {
          ...row,
          conversation: Boolean(conversationAgentId),
          readable: readable.has(row.id),
          execution: execution.has(row.id),
        },
      ]),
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

  /**
   * Fork (agent work UX §C3): the open release each task is in (one release
   * per task), named as on every screen (roadmapDisplayLabel).
   */
  async function openReleases(companyId: string, issueIds: string[]): Promise<Map<string, AgentWorkReleaseRef>> {
    if (issueIds.length === 0) return new Map();
    const rows = await db
      .select({
        issueId: roadmapItemIssues.issueId,
        id: roadmapItems.id,
        kind: roadmapItems.kind,
        title: roadmapItems.title,
        label: roadmapItems.label,
        status: roadmapItems.status,
        metadata: roadmapItems.metadata,
        projectId: roadmapItems.projectId,
        issueLabelId: roadmapItems.issueLabelId,
      })
      .from(roadmapItemIssues)
      .innerJoin(
        roadmapItems,
        and(eq(roadmapItems.id, roadmapItemIssues.roadmapItemId), eq(roadmapItems.companyId, companyId)),
      )
      .where(
        and(
          eq(roadmapItemIssues.companyId, companyId),
          inArray(roadmapItemIssues.issueId, issueIds),
          eq(roadmapItemIssues.kind, "release"),
          eq(roadmapItems.kind, "release"),
          isNull(roadmapItems.archivedAt),
          notInArray(roadmapItems.status, [...ROADMAP_TERMINAL_STATUSES]),
        ),
      );
    if (rows.length === 0) return new Map();
    const projectIds = Array.from(new Set(rows.map((row) => row.projectId).filter((id): id is string => Boolean(id))));
    const [projectRows, labelNames] = await Promise.all([
      projectIds.length
        ? db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)))
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      mirroredLabelNames(db, rows.map((row) => row.issueLabelId)),
    ]);
    const projectNames = new Map(projectRows.map((row) => [row.id, row.name]));
    return new Map(
      rows.map((row) => [
        row.issueId,
        {
          id: row.id,
          label: roadmapDisplayLabel(
            row,
            row.projectId ? projectNames.get(row.projectId) ?? null : null,
            row.issueLabelId ? labelNames.get(row.issueLabelId) ?? null : null,
          ),
          status: row.status,
        },
      ]),
    );
  }

  return {
    async overview(companyId: string, options: AgentWorkOverviewOptions = {}): Promise<AgentWorkResponse> {
      const now = options.now ?? new Date();
      const readCondition = options.readCondition ?? sql<boolean>`true`;
      const windowStart = new Date(now.getTime() - AGENT_WORK_TIMELINE_HOURS * HOUR_MS);
      // A run up to a day long that ended inside the window still shows; a longer one shows while active.
      const timelineLookback = new Date(windowStart.getTime() - AGENT_WORK_TIMELINE_HOURS * HOUR_MS);
      const dayStart = resolveDayStart(options.dayStart ?? null, now);
      const estimateStart = new Date(now.getTime() - AGENT_WORK_ESTIMATE_WINDOW_HOURS * HOUR_MS);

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
      const agentNames = new Map(agentRows.map((row) => [row.id, row.name]));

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
      // Fork (agent work UX §C3, §C4): the agent's blocked tasks, and its tasks not started yet.
      const blockedCondition = and(
        eq(issues.companyId, companyId),
        eq(issues.status, "blocked"),
        isNotNull(issues.assigneeAgentId),
        executionIssueCondition(),
      );
      const notStartedCondition = and(
        eq(issues.companyId, companyId),
        eq(issues.status, "backlog"),
        isNotNull(issues.assigneeAgentId),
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
      // The longest-blocked first; a task never set blocked through the API (no transition time) last.
      const rankedBlocked = db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          priority: issues.priority,
          assigneeAgentId: issues.assigneeAgentId,
          blockedTransitionAt: issues.blockedTransitionAt,
          unblockDescriptor: issues.unblockDescriptor,
          position: sql<number>`row_number() over (
            partition by ${issues.assigneeAgentId}
            order by ${issues.blockedTransitionAt} asc nulls last, ${issues.createdAt}, ${issues.id}
          )`.as("position"),
          // The agent's blocked tasks the viewer may read, also those beyond the list limit.
          readableTotal: sql<number>`count(*) over (partition by ${issues.assigneeAgentId})`.as("readable_total"),
        })
        .from(issues)
        .where(and(blockedCondition, readCondition))
        .as("ranked_blocked");

      const [
        membershipRows,
        companyRoomRows,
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
        blockedCountRows,
        blockedItemRows,
        notStartedRows,
        estimateRows,
      ] = await Promise.all([
        db
          .select({ agentId: departmentAgents.agentId, departmentId: departmentAgents.departmentId })
          .from(departmentAgents)
          .where(eq(departmentAgents.companyId, companyId)),
        // Fork (agent work UX): every active room, for the agents' rooms, leads and the room order.
        db
          .select({
            id: departments.id,
            key: departments.key,
            name: departments.name,
            color: departments.color,
            sortOrder: departments.sortOrder,
            leadAgentId: departments.leadAgentId,
          })
          .from(departments)
          .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt))),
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
            // Fork (agent work UX §C2): only the wake fields of the context snapshot.
            contextWakeReason: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'wakeReason'`,
            contextCommentId: sql<string | null>`coalesce(
              ${heartbeatRuns.contextSnapshot}->>'wakeCommentId', ${heartbeatRuns.contextSnapshot}->>'commentId'
            )`,
            contextInteractionId: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'interactionId'`,
            contextResolvedBlockerId: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'resolvedBlockerIssueId'`,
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
          .where(lte(rankedQueue.position, QUEUE_LIST_LIMIT))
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
            issueId: resourceWaitEpisodes.issueId,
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
        // Fork (agent work UX §C3): every blocked task per agent (a total), and the readable ones listed.
        db
          .select({ agentId: issues.assigneeAgentId, count: sql<number>`count(*)::int` })
          .from(issues)
          .where(blockedCondition)
          .groupBy(issues.assigneeAgentId),
        db
          .select()
          .from(rankedBlocked)
          .where(lte(rankedBlocked.position, AGENT_WORK_BLOCKED_LIST_LIMIT))
          .orderBy(asc(rankedBlocked.assigneeAgentId), asc(rankedBlocked.position)),
        // Fork (agent work UX §C4): tasks in the backlog per agent (a total that never names a task).
        db
          .select({ agentId: issues.assigneeAgentId, count: sql<number>`count(*)::int` })
          .from(issues)
          .where(notStartedCondition)
          .groupBy(issues.assigneeAgentId),
        // Fork (agent work UX §D): the agents' finished runs of the last day, for the run estimate. The
        // (company_id, agent_id, started_at) index answers it. Runs that ended within seconds (a failed
        // start, a limit hit) or that were stuck for hours are left out, so they cannot skew the average.
        agentIds.length === 0
          ? Promise.resolve([] as Array<{ agentId: string; samples: number; totalMs: number }>)
          : db
            .select({
              agentId: heartbeatRuns.agentId,
              samples: sql<number>`count(*)::int`,
              totalMs: sql<number>`coalesce(sum(
                extract(epoch from (${heartbeatRuns.finishedAt} - ${heartbeatRuns.startedAt}))
              ), 0) * 1000`.mapWith(Number),
            })
            .from(heartbeatRuns)
            .where(
              and(
                eq(heartbeatRuns.companyId, companyId),
                inArray(heartbeatRuns.agentId, agentIds),
                gte(heartbeatRuns.startedAt, estimateStart),
                isNotNull(heartbeatRuns.finishedAt),
                inArray(heartbeatRuns.status, ESTIMATE_RUN_STATUSES),
                sql<boolean>`extract(epoch from (${heartbeatRuns.finishedAt} - ${heartbeatRuns.startedAt}))
                  between ${AGENT_WORK_ESTIMATE_MIN_RUN_MS / 1000} and ${AGENT_WORK_ESTIMATE_MAX_RUN_MS / 1000}`,
              ),
            )
            .groupBy(heartbeatRuns.agentId),
      ]);

      // Fork (agent work UX): an agent's room is the room it belongs to, else the room it leads.
      const roomRowById = new Map(companyRoomRows.map((row) => [row.id, row]));
      const toRoom = (row: (typeof companyRoomRows)[number]): AgentWorkRoom => ({
        id: row.id,
        key: row.key,
        name: row.name,
        color: row.color ?? null,
        sortOrder: row.sortOrder,
      });
      const roomByAgent = new Map<string, AgentWorkRoom>();
      for (const row of membershipRows) {
        const room = roomRowById.get(row.departmentId);
        if (room) roomByAgent.set(row.agentId, toRoom(room));
      }
      for (const room of [...companyRoomRows].sort((a, b) => compareAgentWorkRooms(toRoom(a), toRoom(b)))) {
        if (room.leadAgentId && !roomByAgent.has(room.leadAgentId)) roomByAgent.set(room.leadAgentId, toRoom(room));
      }
      const leadsRoom = (agentId: string) => {
        const room = roomByAgent.get(agentId);
        return Boolean(room && roomRowById.get(room.id)?.leadAgentId === agentId);
      };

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

      // Fork (agent work UX §C2): the wake request of each active run (reason, who asked) and the task
      // that finished for a "blockers resolved" wake.
      const wakeRequestIds = Array.from(
        new Set(activeRunRows.map((run) => run.wakeupRequestId).filter((id): id is string => Boolean(id))),
      );
      const wakeRows = wakeRequestIds.length
        ? await db
          .select({
            id: agentWakeupRequests.id,
            reason: agentWakeupRequests.reason,
            requestedByActorType: agentWakeupRequests.requestedByActorType,
            requestedByActorId: agentWakeupRequests.requestedByActorId,
            interactionId: sql<string | null>`${agentWakeupRequests.payload}->>'interactionId'`,
            resolvedBlockerId: sql<string | null>`${agentWakeupRequests.payload}->>'resolvedBlockerIssueId'`,
          })
          .from(agentWakeupRequests)
          .where(and(eq(agentWakeupRequests.companyId, companyId), inArray(agentWakeupRequests.id, wakeRequestIds)))
        : [];
      const wakeById = new Map(wakeRows.map((row) => [row.id, row]));
      const resolvedBlockerOf = (run: (typeof activeRunRows)[number]) =>
        text(run.contextResolvedBlockerId) ?? text(run.wakeupRequestId ? wakeById.get(run.wakeupRequestId)?.resolvedBlockerId : null);
      const isUuid = (value: string | null): value is string =>
        Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value));

      const issueFacts = await loadIssueFacts(
        companyId,
        [
          ...activeRunRows.map((run) => run.issueId),
          ...timelineRows.map((run) => run.issueId),
          ...decisions.map((decision) => decision.issueId),
          ...activeRunRows.map(resolvedBlockerOf),
        ].filter(isUuid),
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
      // A decision may be routed to an archived room: it is still named (the active rooms are already loaded).
      const missingRoomIds = Array.from(
        new Set(
          routeRows
            .map((row) => row.departmentId)
            .filter((id): id is string => Boolean(id) && !roomRowById.has(id!)),
        ),
      );
      const archivedRooms = missingRoomIds.length
        ? await db
          .select({
            id: departments.id,
            key: departments.key,
            name: departments.name,
            color: departments.color,
            sortOrder: departments.sortOrder,
            leadAgentId: departments.leadAgentId,
          })
          .from(departments)
          .where(and(eq(departments.companyId, companyId), inArray(departments.id, missingRoomIds)))
        : [];
      const roomById = new Map<string, AgentWorkRoom>(
        [...companyRoomRows, ...archivedRooms].map((room) => [room.id, toRoom(room)]),
      );

      // Fork (agent work UX §C2): who caused each readable run's wake: the comment's author, else who asked.
      // Only comments on a task the viewer may read are looked at.
      const commentIds = Array.from(
        new Set(
          activeRunRows
            .filter((run) => Boolean(run.issueId && issueFacts.get(run.issueId)?.readable))
            .map((run) => text(run.contextCommentId))
            .filter(isUuid),
        ),
      );
      const commentRows = commentIds.length
        ? await db
          .select({ id: issueComments.id, authorUserId: issueComments.authorUserId, authorAgentId: issueComments.authorAgentId })
          .from(issueComments)
          .where(and(eq(issueComments.companyId, companyId), inArray(issueComments.id, commentIds)))
        : [];
      const commentById = new Map(commentRows.map((row) => [row.id, row]));

      // Fork (agent work UX §C3): what each listed blocked task waits for (its stated wait, blockers,
      // pending decision), read by the release-work module that owns those rules.
      const blockedIds = blockedItemRows.map((row) => row.id);
      const waitTags = blockedIds.length ? await issueWaits.tags(companyId, blockedIds, readCondition) : [];
      const waitByIssue = new Map(waitTags.map((tag) => [tag.issueId, tag.wait]));
      const blockerIds = Array.from(
        new Set(waitTags.flatMap((tag) => tag.wait?.blockers.map((blocker) => blocker.id) ?? [])),
      );
      // A blocked task that states no wait and has no unfinished blocker: if its blockers finished, it waits
      // for the agent's turn ("unblocked") rather than for nothing ("missing").
      const unexplainedBlockedIds = blockedItemRows
        .filter((row) => {
          const wait = waitByIssue.get(row.id);
          return !wait?.reason && (wait?.blockers.length ?? 0) === 0 && (wait?.hiddenBlockerCount ?? 0) === 0;
        })
        .map((row) => row.id);
      const [blockerRows, blockerReleases, resolvedEdges] = await Promise.all([
        blockerIds.length
          ? db
            .select({ id: issues.id, assigneeAgentId: issues.assigneeAgentId, assigneeUserId: issues.assigneeUserId })
            .from(issues)
            .where(and(eq(issues.companyId, companyId), inArray(issues.id, blockerIds)))
          : Promise.resolve([] as Array<{ id: string; assigneeAgentId: string | null; assigneeUserId: string | null }>),
        openReleases(companyId, blockerIds),
        unexplainedBlockedIds.length
          ? db
            .select({
              blockedId: issueRelations.relatedIssueId,
              id: issues.id,
              identifier: issues.identifier,
              title: issues.title,
              status: issues.status,
              assigneeAgentId: issues.assigneeAgentId,
              assigneeUserId: issues.assigneeUserId,
            })
            .from(issueRelations)
            .innerJoin(issues, and(eq(issues.id, issueRelations.issueId), eq(issues.companyId, companyId)))
            .where(
              and(
                eq(issueRelations.companyId, companyId),
                eq(issueRelations.type, "blocks"),
                inArray(issueRelations.relatedIssueId, unexplainedBlockedIds),
                inArray(issues.status, CLOSED_ISSUE_STATUSES),
              ),
            )
            .orderBy(desc(issues.updatedAt), asc(issues.id))
          : Promise.resolve(
            [] as Array<{
              blockedId: string;
              id: string;
              identifier: string | null;
              title: string;
              status: string;
              assigneeAgentId: string | null;
              assigneeUserId: string | null;
            }>,
          ),
      ]);
      const blockerRowById = new Map(blockerRows.map((row) => [row.id, row]));
      // Finished blockers the viewer may not read are counted, never named.
      const resolvedBlockerIds = Array.from(new Set(resolvedEdges.map((edge) => edge.id)));
      const readableResolvedBlockers = resolvedBlockerIds.length
        ? new Set(
          (
            await db
              .select({ id: issues.id })
              .from(issues)
              .where(and(eq(issues.companyId, companyId), inArray(issues.id, resolvedBlockerIds), readCondition))
          ).map((row) => row.id),
        )
        : new Set<string>();
      const unblockOwners = blockedItemRows.map((row) => record(row.unblockDescriptor as IssueUnblockDescriptor | null));

      const actorOf = (run: (typeof activeRunRows)[number]): { kind: "user" | "agent"; id: string } | null => {
        const comment = commentById.get(text(run.contextCommentId) ?? "");
        if (comment?.authorUserId) return { kind: "user", id: comment.authorUserId };
        if (comment?.authorAgentId) return { kind: "agent", id: comment.authorAgentId };
        const wake = run.wakeupRequestId ? wakeById.get(run.wakeupRequestId) : undefined;
        const actorId = text(wake?.requestedByActorId);
        if (!actorId) return null;
        if (wake?.requestedByActorType === "user") return { kind: "user", id: actorId };
        if (wake?.requestedByActorType === "agent") return { kind: "agent", id: actorId };
        return null;
      };

      const names = await userNames(
        [
          ...routeRows.flatMap((row) => row.deciderUserIds ?? []),
          ...[...todoItems, ...reviewItems, ...doneItems].map((row) => row.assigneeUserId),
          ...decisions.map((decision) => issueFacts.get(decision.issueId)?.assigneeUserId),
          ...activeRunRows.map((run) => {
            const actor = actorOf(run);
            return actor?.kind === "user" ? actor.id : null;
          }),
          ...blockerRows.map((row) => row.assigneeUserId),
          ...resolvedEdges.filter((edge) => readableResolvedBlockers.has(edge.id)).map((edge) => edge.assigneeUserId),
          ...unblockOwners.map((descriptor) => text(record(descriptor.owner).userId)),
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

      const runIssue = (issueId: string | null): { issue: AgentWorkIssueRef | null; restricted: boolean } => {
        if (!issueId) return { issue: null, restricted: false };
        const issue = issueFacts.get(issueId);
        return issue?.readable ? { issue: issueRef(issue), restricted: false } : { issue: null, restricted: true };
      };

      /** Fork (agent work UX §C2): why the agent woke; on a task the viewer cannot read, only the code. */
      const wakeOf = (run: (typeof activeRunRows)[number]): AgentWorkWake => {
        const wake = run.wakeupRequestId ? wakeById.get(run.wakeupRequestId) : undefined;
        const issue = run.issueId ? issueFacts.get(run.issueId) : undefined;
        const code = wakeCodeFor({
          reason: text(run.contextWakeReason) ?? text(wake?.reason),
          invocationSource: run.invocationSource,
          interactionResolved: Boolean(text(run.contextInteractionId) ?? text(wake?.interactionId)),
          conversation: Boolean(issue?.conversation),
        });
        if (run.issueId && !issue?.readable) return { code, issue: null, issueStatus: null, actor: null };
        if (code === "blockers_resolved") {
          // No actor: the wake request names whoever finished the blocker, which may be a task the viewer
          // cannot read, and the page never shows who it was.
          const blockerId = resolvedBlockerOf(run);
          const blocker = blockerId ? issueFacts.get(blockerId) : undefined;
          return {
            code,
            issue: blocker?.readable ? issueRef(blocker) : null,
            issueStatus: blocker?.readable ? blocker.status : null,
            actor: null,
          };
        }
        const actorRef = actorOf(run);
        const actor: AgentWorkWakeActor | null = actorRef
          ? {
            kind: actorRef.kind,
            name: actorRef.kind === "user" ? names.get(actorRef.id) ?? null : agentNames.get(actorRef.id) ?? null,
          }
          : null;
        return { code, issue: null, issueStatus: null, actor };
      };

      // Fork (agent work UX §C2): each agent's queued runs in the order queue dispatch starts them.
      const queuedRunIssueIds = Array.from(
        new Set(
          activeRunRows
            .filter((run) => run.status === "queued")
            .map((run) => run.issueId ?? text(run.contextIssueId))
            .filter(isUuid),
        ),
      );
      const [notReadyRows, queuedIssueRows] = queuedRunIssueIds.length
        ? await Promise.all([
          db
            .select({ issueId: issueRelations.relatedIssueId })
            .from(issueRelations)
            .innerJoin(issues, and(eq(issues.id, issueRelations.issueId), eq(issues.companyId, companyId)))
            .where(
              and(
                eq(issueRelations.companyId, companyId),
                eq(issueRelations.type, "blocks"),
                inArray(issueRelations.relatedIssueId, queuedRunIssueIds),
                notInArray(issues.status, CLOSED_ISSUE_STATUSES),
              ),
            ),
          db
            .select({ id: issues.id, status: issues.status, priority: issues.priority })
            .from(issues)
            .where(and(eq(issues.companyId, companyId), inArray(issues.id, queuedRunIssueIds))),
        ])
        : [[], []];
      const notReady = new Set(notReadyRows.map((row) => row.issueId));
      const queuedIssueById = new Map(queuedIssueRows.map((row) => [row.id, row]));
      const queuePositions = new Map<string, number>();
      const queuedByAgent = new Map<string, Array<(typeof activeRunRows)[number] & DispatchOrderRun>>();
      for (const run of activeRunRows) {
        if (run.status !== "queued") continue;
        const list = queuedByAgent.get(run.agentId) ?? [];
        list.push({ ...run, issueId: run.issueId ?? (isUuid(text(run.contextIssueId)) ? text(run.contextIssueId) : null) });
        queuedByAgent.set(run.agentId, list);
      }
      for (const runs of queuedByAgent.values()) {
        const ordered = dispatchOrder(
          runs,
          {
            issue: (id) => queuedIssueById.get(id) ?? null,
            dependencyReady: (id) => !notReady.has(id),
          },
          runLanes,
        );
        ordered.forEach((run, index) => queuePositions.set(run.id, index + 1));
      }
      // Fork (agent work UX §C3): the place of each agent's first queued run on a task, for its blocked tasks.
      const queuePositionByTask = new Map<string, number>();
      for (const [agentId, runs] of queuedByAgent) {
        for (const run of runs) {
          const position = queuePositions.get(run.id);
          if (!run.issueId || position === undefined) continue;
          const key = `${agentId}:${run.issueId}`;
          const known = queuePositionByTask.get(key);
          if (known === undefined || position < known) queuePositionByTask.set(key, position);
        }
      }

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
          wake: wakeOf(run),
          queuePosition: run.status === "queued" ? queuePositions.get(run.id) ?? null : null,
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
      const limitByIssue = new Map<string, string | null>();
      for (const row of limitRows) {
        const resumeAt = toDate(row.resumeAt);
        if (row.issueId) {
          const known = limitByIssue.get(row.issueId);
          if (known === undefined || (resumeAt && (!known || resumeAt.getTime() > Date.parse(known)))) {
            limitByIssue.set(row.issueId, resumeAt?.toISOString() ?? known ?? null);
          }
        }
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

      // Fork (agent work UX §C3): each listed blocked task with what it waits for.
      const holderFrom = (
        row: { assigneeAgentId: string | null; assigneeUserId: string | null } | undefined,
      ): AgentWorkHolder | null => {
        if (row?.assigneeAgentId) return { kind: "agent", id: row.assigneeAgentId, name: agentNames.get(row.assigneeAgentId) ?? null };
        if (row?.assigneeUserId) return { kind: "user", id: row.assigneeUserId, name: names.get(row.assigneeUserId) ?? null };
        return null;
      };
      const holderOf = (blockerId: string) => holderFrom(blockerRowById.get(blockerId));
      // The finished blockers of each unexplained blocked task: the readable ones named, the others counted.
      const resolvedByTask = new Map<string, { readable: AgentWorkBlocker[]; hidden: number }>();
      const seenResolvedEdges = new Set<string>();
      for (const edge of resolvedEdges) {
        const edgeKey = `${edge.blockedId}:${edge.id}`;
        if (seenResolvedEdges.has(edgeKey)) continue;
        seenResolvedEdges.add(edgeKey);
        const entry = resolvedByTask.get(edge.blockedId) ?? { readable: [], hidden: 0 };
        if (readableResolvedBlockers.has(edge.id)) {
          entry.readable.push({
            id: edge.id,
            identifier: edge.identifier ?? null,
            title: edge.title,
            status: edge.status,
            holder: holderFrom(edge),
            release: null,
          });
        } else {
          entry.hidden += 1;
        }
        resolvedByTask.set(edge.blockedId, entry);
      }
      const blockedByAgent = new Map<string, AgentWorkBlockedTask[]>();
      blockedItemRows.forEach((row, index) => {
        if (!row.assigneeAgentId) return;
        const wait = waitByIssue.get(row.id) ?? null;
        const blockers: AgentWorkBlocker[] = (wait?.blockers ?? []).map((blocker) => ({
          id: blocker.id,
          identifier: blocker.identifier ?? null,
          title: blocker.title,
          status: blocker.status,
          holder: holderOf(blocker.id),
          release: blockerReleases.get(blocker.id) ?? null,
        }));
        const descriptor = unblockOwners[index]!;
        const owner = record(descriptor.owner);
        const ownerName =
          text(owner.agentId) ? agentNames.get(String(owner.agentId)) ?? null
          : text(owner.userId) ? names.get(String(owner.userId)) ?? null
          : null;
        const hasOwner = Boolean(text(owner.agentId) || text(owner.userId) || descriptor.owner === "board");
        const reason = wait?.reason ?? null;
        const limit = limitByIssue.has(row.id);
        const resolved = resolvedByTask.get(row.id) ?? { readable: [], hidden: 0 };
        const { kind, release } = blockedKindFor({
          reasonKind: reason?.kind ?? null,
          blockerReleases: blockers.map((blocker) => blocker.release),
          hiddenBlockerCount: wait?.hiddenBlockerCount ?? 0,
          pendingDecision: wait?.pendingDecision ?? false,
          limit,
          unblockOwner: hasOwner,
          resolvedBlockerCount: resolved.readable.length + resolved.hidden,
        });
        const viaOwner = !reason && kind === "person";
        const list = blockedByAgent.get(row.assigneeAgentId) ?? [];
        list.push({
          id: row.id,
          identifier: row.identifier ?? null,
          title: row.title,
          priority: row.priority,
          since: toIso(row.blockedTransitionAt),
          kind,
          note: reason?.note ?? (viaOwner ? text(descriptor.action) : null),
          person: reason?.waitingOnUserName ?? (viaOwner ? ownerName : null),
          untilAt: reason?.untilAt ?? null,
          release,
          resumeAt: kind === "limit" ? limitByIssue.get(row.id) ?? null : null,
          blockers,
          hiddenBlockerCount: wait?.hiddenBlockerCount ?? 0,
          resolvedBlockers: resolved.readable,
          hiddenResolvedBlockerCount: resolved.hidden,
          pendingDecision: wait?.pendingDecision ?? false,
          queuePosition: queuePositionByTask.get(`${row.assigneeAgentId}:${row.id}`) ?? null,
        });
        blockedByAgent.set(row.assigneeAgentId, list);
      });
      const blockedCounts = new Map(blockedCountRows.map((row) => [row.agentId ?? "", Number(row.count)]));
      const readableBlockedCounts = new Map<string, number>();
      for (const row of blockedItemRows) {
        if (row.assigneeAgentId) readableBlockedCounts.set(row.assigneeAgentId, Number(row.readableTotal));
      }
      const notStartedCounts = new Map(notStartedRows.map((row) => [row.agentId ?? "", Number(row.count)]));

      // Fork (agent work UX §D): the run estimate per agent, and the company's for agents without history.
      const estimateByAgent = new Map(estimateRows.map((row) => [row.agentId, { samples: Number(row.samples), totalMs: Number(row.totalMs) }]));
      const companyStats = [...estimateByAgent.values()].reduce(
        (total, stats) => ({ samples: total.samples + stats.samples, totalMs: total.totalMs + stats.totalMs }),
        { samples: 0, totalMs: 0 },
      );

      const agentsOut: AgentWorkAgent[] = agentRows.map((row) => {
        const activeRuns = activeByAgent.get(row.id) ?? [];
        const queuedRuns = activeRuns
          .filter((run) => run.status === "queued")
          .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER));
        const queueItems = queueItemsByAgent.get(row.id) ?? [];
        const queuedCount = queueCounts.get(row.id) ?? 0;
        const waiting = waitingByAgent.get(row.id) ?? [];
        const limitWait = limitByAgent.get(row.id) ?? null;
        const blockedItems = blockedByAgent.get(row.id) ?? [];
        const blockedCount = blockedCounts.get(row.id) ?? 0;
        const byKind: Partial<Record<AgentWorkBlockedKind, number>> = {};
        for (const item of blockedItems) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1;
        const { state, reason } = agentWorkState({
          status: row.status,
          runningCount: activeRuns.filter((run) => run.status === "running").length,
          queuedRunCount: activeRuns.filter((run) => run.status === "queued").length,
          queuedTaskCount: queuedCount,
          limitWait: limitWait !== null,
          decisionCount: waiting.length,
          blockedCount,
        });
        // Every queued run in queue order (they are all in `activeRuns` already), then its open tasks without
        // a run by priority, at most AGENT_WORK_PLAN_LIMIT; `planTotal` counts the rest, never naming them.
        const plan: AgentWorkPlanItem[] = [
          ...queuedRuns.map((run): AgentWorkPlanItem => ({
            kind: "run",
            runId: run.id,
            issue: run.issue,
            restricted: run.restricted,
            queuePosition: run.queuePosition,
            lane: run.lane,
            priority: null,
          })),
          ...queueItems.slice(0, AGENT_WORK_PLAN_LIMIT).map((item): AgentWorkPlanItem => ({
            kind: "task",
            runId: null,
            issue: issueRef(item),
            restricted: false,
            queuePosition: null,
            lane: "normal",
            priority: item.priority,
          })),
        ];
        return {
          id: row.id,
          name: row.name,
          role: row.role,
          title: row.title ?? null,
          status: row.status,
          appearance: resolveAgentAppearance(row.appearance, row.id),
          room: roomByAgent.get(row.id) ?? null,
          maxConcurrentRuns: agentMaxConcurrentRuns(row),
          chatLaneSlots: chatSlotsByAgent.get(row.id) ?? 0,
          activeRuns,
          timelineRuns: timelineByAgent.get(row.id) ?? [],
          queued: { count: queuedCount, items: queueItems.slice(0, AGENT_WORK_QUEUE_PREVIEW_LIMIT) },
          waiting,
          limitWait,
          lastRunAt: toIso(row.lastRunAt),
          state,
          stateReason: reason,
          roomLead: leadsRoom(row.id),
          blocked: {
            count: blockedCount,
            hiddenCount: Math.max(0, blockedCount - (readableBlockedCounts.get(row.id) ?? 0)),
            items: blockedItems,
            byKind,
          },
          notStarted: { count: notStartedCounts.get(row.id) ?? 0 },
          estimate: runEstimateFor(estimateByAgent.get(row.id), companyStats),
          plan,
          planTotal: queuedRuns.length + queuedCount,
        };
      });
      // Fork (agent work UX): the owner's room order, each room's lead first, then by name.
      agentsOut.sort(compareAgentWorkAgents);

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
