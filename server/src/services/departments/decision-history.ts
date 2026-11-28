/**
 * Fork (UI tour B5, history-and-integration): "Verdiğim kararlar" (the
 * decisions a person gave) and "Takipte" (what happened to the work since),
 * for `GET /companies/:companyId/decision-center?view=history&days=30`.
 *
 * Read-only. Sources, routed or not: the questions the person resolved
 * (`issue_thread_interactions.resolved_by_user_id`), the approvals they
 * decided (`approvals.decided_by_user_id`) in the window, and approvals whose
 * current state no longer names them although they decided them in the
 * window: an agent resubmitted after their request for changes (upstream's
 * resubmit sets the approval pending again and clears the decider, the note
 * and the routed outcome), someone decided it again after that, or the system
 * cancelled it. For those, the approval routes' own activity entries
 * (`approval.approved`, `approval.rejected`, `approval.revision_requested` by
 * the person) are the record of their choice; an approval that is pending
 * again reads "asked again" with itself as the next decision, and its note is
 * gone. A routed question adds its room, type and card question from
 * `decision_routes` (by its unique subject index), and its recorded outcome
 * refines a "no" into a request for changes, as every outcome reader does.
 * Cards that closed without the person's choice (replaced, withdrawn by a new
 * revision, expired) are not their decisions and stay out, and so do
 * questions in a direct chat (a chat is no work to follow up).
 *
 * Reads are bounded: at most DECISION_HISTORY_LIMIT (+1, to know the list was
 * cut) rows of each source, newest first. When a source is cut, the whole list
 * keeps only the answers after the latest cut-off, so "the oldest were left
 * out" holds. Questions are read through the company-leading interaction
 * index, filtered by resolver and time (no index on the resolver exists;
 * adding one needs a migration), approvals through (company, status, type),
 * and the person's activity entries by the approvals' ids (activity entity
 * index), never by scanning the company's activity. Then one query each for
 * the listed tasks only, by task id: the tasks; their newest comment and
 * newest run start since the window began (the answer starts the clock, so
 * older movement never changes it); what a blocked task waits for (unique by
 * task); the open questions on them (company, issue, status) and their open
 * approvals (issue_approvals by task); plus the company's rooms, the rooms of
 * the assignees and the names.
 *
 * Privacy: every task read carries the caller's issueReadSqlCondition (a
 * question on a task they may not read is left out; an approval's task they
 * may not read is shown as no task) and every approval read their
 * approvalReadSqlCondition (decided and open ones alike). No payload is
 * returned: questions come from the card, the question's own title or prompt,
 * or a board approval's title. Questions and notes are returned as written
 * (no run-secret redaction, as the Decision Center list; the decision's page
 * redacts).
 * Plan: doc/plans/2026-11-27-vpn-yapi/arayuz-turu.md §4 (B5).
 */
import { and, asc, desc, eq, gte, inArray, isNull, max, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  activityLog,
  agents,
  approvals,
  authUsers,
  decisionRoutes,
  departmentAgents,
  departments,
  heartbeatRuns,
  issueApprovals,
  issueComments,
  issueThreadInteractions,
  issueWaitReasons,
  issues,
} from "@paperclipai/db";
import {
  DECISION_CATEGORIES,
  DECISION_FOLLOW_UP_IDLE_HOURS,
  DECISION_HISTORY_DEFAULT_DAYS,
  DECISION_HISTORY_LIMIT,
  DECISION_HISTORY_MAX_DAYS,
  decisionCardSchema,
  decisionFollowUps,
  type DecisionCategory,
  type DecisionDetailRoom,
  type DecisionFollowUpState,
  type DecisionHistoryItem,
  type DecisionHistoryOutcome,
  type DecisionHistoryResponse,
  type DecisionHistoryTask,
  type DecisionRouteOutcome,
  type DecisionSubjectKind,
} from "@paperclipai/shared";
import { approvalOutcome, effectiveDecisionOutcome, interactionOutcome } from "./decision-outcome.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The window the route accepts (days): the default and the longest. */
export const DECISION_HISTORY_DAYS = { default: DECISION_HISTORY_DEFAULT_DAYS, max: DECISION_HISTORY_MAX_DAYS } as const;

/** Question statuses that are a person's choice: an answer, or a question they cancelled or skipped. */
const ANSWERED_INTERACTION_STATUSES = ["accepted", "rejected", "answered", "cancelled"];
/**
 * Endings that close a question without anyone's choice, even when a person's
 * action set them off (a new revision withdraws the old card, closing the task
 * expires it): they are not that person's decisions.
 */
const ADMINISTRATIVE_ENDINGS = [
  "withdrawn",
  "issue_closed",
  "addressee_deleted",
  "superseded_by_comment",
  "superseded_by_newer_request",
  "superseded_by_newer_interaction",
  "stale_target",
];
/** Approval statuses that hold a person's decision (the system's cancel is nobody's choice). */
const DECIDED_APPROVAL_STATUSES = ["approved", "rejected", "revision_requested"];
/** Approval statuses that close or decide an approval, by anyone. */
const CLOSED_APPROVAL_STATUSES = [...DECIDED_APPROVAL_STATUSES, "cancelled"];
/**
 * The approval routes' activity entries of a person's decision. They outlive
 * the approval's own decider columns, which a resubmit clears and a later
 * decision replaces.
 */
const APPROVAL_DECISION_ACTIONS: Readonly<Record<string, DecisionHistoryOutcome>> = {
  "approval.approved": "approved",
  "approval.rejected": "rejected",
  "approval.revision_requested": "changes_requested",
};
/** Task statuses in which the work has started. */
const STARTED_STATUSES: ReadonlySet<string> = new Set(["in_progress", "in_review"]);
/** A longer question or note is cut; the decision's page holds the full text. */
const TEXT_MAX = 500;
/** The keys of a question's result that hold a note the person typed (never the answers' summary). */
const NOTE_KEYS = ["reason", "rejectionReason", "cancellationReason"] as const;

export interface DecisionHistoryViewer {
  days: number;
  /** The caller's task read predicate (issueReadSqlCondition). */
  readCondition: SQL<boolean>;
  /** The caller's approval read predicate (approvalReadSqlCondition). */
  approvalReadCondition: SQL<boolean>;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function text(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > TEXT_MAX ? `${trimmed.slice(0, TEXT_MAX)}…` : trimmed;
}

function cardQuestion(card: unknown): string | null {
  if (!card) return null;
  const parsed = decisionCardSchema.safeParse(card);
  return parsed.success ? text(parsed.data.question) : null;
}

/**
 * The note the person gave with an answer: a reason, a rejection reason or a
 * cancellation reason. An answer's summary (`summaryMarkdown`) is not a note
 * and is Markdown; the decision's page shows what was chosen.
 */
export function historyNote(result: unknown): string | null {
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  for (const key of NOTE_KEYS) {
    const value = record[key];
    const note = typeof value === "string" ? text(value) : null;
    if (note) return note;
  }
  return null;
}

function asCategory(value: string | null | undefined): DecisionCategory | null {
  return value && (DECISION_CATEGORIES as readonly string[]).includes(value) ? (value as DecisionCategory) : null;
}

/** A person's choice as the history names it: a card closed without one reads as cancelled. */
export function historyOutcome(outcome: DecisionRouteOutcome | null): DecisionHistoryOutcome | null {
  if (!outcome) return null;
  return outcome === "expired" ? "cancelled" : outcome;
}

function latest(...dates: Array<Date | null | undefined>): Date | null {
  let best: Date | null = null;
  for (const date of dates) if (date && (!best || date.getTime() > best.getTime())) best = date;
  return best;
}

/**
 * "Sonra ne oldu" of one decision, in the order DECISION_FOLLOW_UP_STATES
 * names. Hours count from the task's newest movement (an update, a comment, a
 * run start), or from the answer when the task has not moved since: the
 * answer starts the clock. Idle is more than DECISION_FOLLOW_UP_IDLE_HOURS
 * without movement on an open task that no open card waits on and that does
 * not wait for a date still to come.
 *
 * `openDecision`: an open card on the task (or the approval itself, open
 * again) waits for a person — one asked after the answer ("asked again") or
 * one asked before it, the older card or one asked in parallel ("waiting for a
 * decision"). Either way the next move is a person's, so the work is not idle.
 */
export function followUpOf(input: {
  task: { status: string } | null;
  answeredAt: Date;
  lastActivityAt: Date | null;
  lastRunAt: Date | null;
  openDecision: "after" | "before" | null;
  /** When a blocked task's wait ends (a date wait); no movement is expected before it. */
  waitUntil?: Date | null;
  now: Date;
}): { state: DecisionFollowUpState; idleHours: number | null; idle: boolean } {
  const { task } = input;
  if (!task) {
    // An approval open again after a request for changes is asked again, task or not.
    return input.openDecision === "after"
      ? { state: "asked_again", idleHours: null, idle: false }
      : { state: "no_task", idleHours: null, idle: false };
  }
  const since = latest(input.lastActivityAt, input.answeredAt) ?? input.answeredAt;
  const idleMs = Math.max(0, input.now.getTime() - since.getTime());
  const idleHours = Math.floor(idleMs / HOUR_MS);
  if (task.status === "done") return { state: "done", idleHours, idle: false };
  if (task.status === "cancelled") return { state: "cancelled", idleHours, idle: false };
  if (input.openDecision === "after") return { state: "asked_again", idleHours, idle: false };
  if (input.openDecision === "before") return { state: "waiting_decision", idleHours, idle: false };
  const unmoved = idleMs > DECISION_FOLLOW_UP_IDLE_HOURS * HOUR_MS;
  if (task.status === "blocked") {
    const datePending = Boolean(input.waitUntil && input.waitUntil.getTime() > input.now.getTime());
    return { state: "waiting", idleHours, idle: unmoved && !datePending };
  }
  if (unmoved) return { state: "idle", idleHours, idle: true };
  const ranSince = Boolean(input.lastRunAt && input.lastRunAt.getTime() > input.answeredAt.getTime());
  if (STARTED_STATUSES.has(task.status) || ranSince) return { state: "started", idleHours, idle: false };
  return { state: "not_started", idleHours, idle: false };
}

/** One decision the person gave, before the task's follow-up is read. */
interface AnsweredRow {
  subjectKind: DecisionSubjectKind;
  subjectId: string;
  kind: string;
  question: string | null;
  outcome: DecisionHistoryOutcome;
  answeredAt: Date;
  note: string | null;
  departmentId: string | null;
  category: DecisionCategory | null;
  taskId: string | null;
  /** The subject itself waits for a person again (an approval resubmitted after a request for changes). */
  reopened: boolean;
}

interface OpenCard {
  subjectKind: DecisionSubjectKind;
  subjectId: string;
  question: string | null;
  createdAt: Date;
}

function newestCard(cards: readonly OpenCard[]): OpenCard | undefined {
  let best: OpenCard | undefined;
  for (const card of cards) if (!best || card.createdAt.getTime() > best.createdAt.getTime()) best = card;
  return best;
}

/**
 * The open card the work waits on, other than the decision itself: the newest
 * asked after the answer ("after"), else the newest older one ("before"). A
 * decision whose own subject is open again (a resubmitted approval) waits on
 * itself, as asked again.
 */
export function nextOpenDecision<C extends OpenCard>(
  row: { subjectId: string; answeredAt: Date; reopened: boolean },
  cards: readonly C[],
  self: C,
): { card: C; asked: "after" | "before" } | null {
  if (row.reopened) return { card: cards.find((card) => card.subjectId === row.subjectId) ?? self, asked: "after" };
  const others = cards.filter((card) => card.subjectId !== row.subjectId);
  const after = newestCard(others.filter((card) => card.createdAt.getTime() > row.answeredAt.getTime())) as C | undefined;
  if (after) return { card: after, asked: "after" };
  const before = newestCard(others) as C | undefined;
  return before ? { card: before, asked: "before" } : null;
}

/** The time of the last row a source kept when it was cut (it read one row more than it keeps), else null. */
function cutOff<T>(rows: readonly T[], at: (row: T) => Date | string | null): Date | null {
  return rows.length > DECISION_HISTORY_LIMIT ? toDate(at(rows[DECISION_HISTORY_LIMIT - 1]!)) : null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decisionHistoryService(db: Db) {
  /** The questions the person answered (or cancelled) in the window, on tasks they may read. */
  async function answeredQuestions(companyId: string, userId: string, since: Date, readCondition: SQL<boolean>) {
    return db
      .select({
        id: issueThreadInteractions.id,
        issueId: issueThreadInteractions.issueId,
        kind: issueThreadInteractions.kind,
        status: issueThreadInteractions.status,
        title: issueThreadInteractions.title,
        prompt: sql<string | null>`${issueThreadInteractions.payload}->>'prompt'`,
        payloadTitle: sql<string | null>`${issueThreadInteractions.payload}->>'title'`,
        firstQuestion: sql<string | null>`${issueThreadInteractions.payload}->'questions'->0->>'prompt'`,
        result: issueThreadInteractions.result,
        resolvedAt: issueThreadInteractions.resolvedAt,
        routeDepartmentId: decisionRoutes.departmentId,
        routeCategory: decisionRoutes.category,
        routeCard: decisionRoutes.card,
        routeOutcome: decisionRoutes.outcome,
      })
      .from(issueThreadInteractions)
      .innerJoin(issues, and(eq(issues.id, issueThreadInteractions.issueId), eq(issues.companyId, issueThreadInteractions.companyId)))
      .leftJoin(
        decisionRoutes,
        and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, issueThreadInteractions.id)),
      )
      .where(
        and(
          eq(issueThreadInteractions.companyId, companyId),
          eq(issueThreadInteractions.resolvedByUserId, userId),
          gte(issueThreadInteractions.resolvedAt, since),
          inArray(issueThreadInteractions.status, ANSWERED_INTERACTION_STATUSES),
          notInArray(sql<string>`coalesce(${issueThreadInteractions.result}->>'outcome', '')`, ADMINISTRATIVE_ENDINGS),
          // A question in a direct chat stays in the chat; a chat is no work to follow up.
          isNull(issues.conversationAgentId),
          readCondition,
        ),
      )
      .orderBy(desc(issueThreadInteractions.resolvedAt))
      .limit(DECISION_HISTORY_LIMIT + 1);
  }

  /** What every approval read of the history selects: no payload but a board approval's title. */
  const approvalColumns = {
    id: approvals.id,
    type: approvals.type,
    status: approvals.status,
    // Only a board approval's title names the decision; other payloads (hires) stay out.
    title: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'title' end`,
    decisionNote: approvals.decisionNote,
    decidedAt: approvals.decidedAt,
    updatedAt: approvals.updatedAt,
    routeDepartmentId: decisionRoutes.departmentId,
    routeCategory: decisionRoutes.category,
    routeCard: decisionRoutes.card,
    routeIssueId: decisionRoutes.issueId,
  };

  /** The approvals whose current decision is the person's, decided in the window, of those they may read. */
  async function decidedApprovals(companyId: string, userId: string, since: Date, approvalReadCondition: SQL<boolean>) {
    return db
      .select(approvalColumns)
      .from(approvals)
      .leftJoin(decisionRoutes, and(eq(decisionRoutes.subjectKind, "approval"), eq(decisionRoutes.subjectId, approvals.id)))
      .where(
        and(
          eq(approvals.companyId, companyId),
          inArray(approvals.status, DECIDED_APPROVAL_STATUSES),
          eq(approvals.decidedByUserId, userId),
          gte(approvals.decidedAt, since),
          approvalReadCondition,
        ),
      )
      .orderBy(desc(approvals.decidedAt))
      .limit(DECISION_HISTORY_LIMIT + 1);
  }

  /**
   * The approvals that may hold the person's decision of the window although
   * their current state does not name them: open again (resubmitted after a
   * request for changes), decided by someone else since, or cancelled. Each
   * changed after the person's decision, so after the window began.
   */
  async function laterApprovals(companyId: string, userId: string, since: Date, approvalReadCondition: SQL<boolean>) {
    return db
      .select(approvalColumns)
      .from(approvals)
      .leftJoin(decisionRoutes, and(eq(decisionRoutes.subjectKind, "approval"), eq(decisionRoutes.subjectId, approvals.id)))
      .where(
        and(
          eq(approvals.companyId, companyId),
          or(
            eq(approvals.status, "pending"),
            and(
              inArray(approvals.status, CLOSED_APPROVAL_STATUSES),
              gte(approvals.decidedAt, since),
              or(sql`${approvals.decidedByUserId} is distinct from ${userId}`, eq(approvals.status, "cancelled")),
            ),
          ),
          gte(approvals.updatedAt, since),
          approvalReadCondition,
        ),
      )
      .orderBy(desc(approvals.updatedAt))
      .limit(DECISION_HISTORY_LIMIT + 1);
  }

  /**
   * The person's newest decision of the window on each of these approvals, from
   * the approval routes' activity entries (read by the approvals' ids).
   */
  async function loggedApprovalDecisions(
    companyId: string,
    userId: string,
    since: Date,
    approvalIds: string[],
  ): Promise<Map<string, { outcome: DecisionHistoryOutcome; at: Date }>> {
    const ids = approvalIds.filter((id) => UUID_PATTERN.test(id));
    const decisions = new Map<string, { outcome: DecisionHistoryOutcome; at: Date }>();
    if (ids.length === 0) return decisions;
    const rows = await db
      .select({ approvalId: activityLog.entityId, action: activityLog.action, createdAt: activityLog.createdAt })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "approval"),
          inArray(activityLog.entityId, ids),
          eq(activityLog.companyId, companyId),
          eq(activityLog.actorType, "user"),
          eq(activityLog.actorId, userId),
          inArray(activityLog.action, Object.keys(APPROVAL_DECISION_ACTIONS)),
          gte(activityLog.createdAt, since),
        ),
      )
      .orderBy(desc(activityLog.createdAt));
    for (const row of rows) {
      const outcome = APPROVAL_DECISION_ACTIONS[row.action];
      const at = toDate(row.createdAt);
      if (!outcome || !at || decisions.has(row.approvalId)) continue;
      decisions.set(row.approvalId, { outcome, at });
    }
    return decisions;
  }

  /** The first task each approval is linked to (when its route names none), oldest link first. */
  async function approvalTasks(companyId: string, approvalIds: string[]): Promise<Map<string, string>> {
    if (approvalIds.length === 0) return new Map();
    const rows = await db
      .select({ approvalId: issueApprovals.approvalId, issueId: issueApprovals.issueId })
      .from(issueApprovals)
      .where(and(inArray(issueApprovals.approvalId, approvalIds), eq(issueApprovals.companyId, companyId)))
      .orderBy(asc(issueApprovals.createdAt));
    const first = new Map<string, string>();
    for (const row of rows) if (!first.has(row.approvalId)) first.set(row.approvalId, row.issueId);
    return first;
  }

  /**
   * Everything the follow-up reads of the listed tasks, one query each.
   * Comments and runs count from the window's start: every answer is in the
   * window and starts the clock itself, so older movement never matters.
   */
  async function taskFacts(companyId: string, taskIds: string[], since: Date, viewer: DecisionHistoryViewer) {
    if (taskIds.length === 0) {
      return { tasks: [], comments: [], runs: [], waits: [], openQuestions: [], openApprovals: [] };
    }
    const [tasks, comments, runs, waits, openQuestions, openApprovals] = await Promise.all([
      db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          assigneeAgentId: issues.assigneeAgentId,
          assigneeUserId: issues.assigneeUserId,
          updatedAt: issues.updatedAt,
        })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), inArray(issues.id, taskIds), viewer.readCondition)),
      // A comment deleted later was still movement when it was written (and the read stays on the index).
      db
        .select({ issueId: issueComments.issueId, at: max(issueComments.createdAt) })
        .from(issueComments)
        .where(
          and(
            eq(issueComments.companyId, companyId),
            inArray(issueComments.issueId, taskIds),
            gte(issueComments.createdAt, since),
          ),
        )
        .groupBy(issueComments.issueId),
      // Only a run that started counts; a queued run that never started is no movement. `issue_id`
      // names every run's task: the run scope trigger (migration 0313) fills it on insert from
      // `native_issue_id` or the context's `issueId` (a promoted deferred wake carries only that).
      db
        .select({ issueId: heartbeatRuns.issueId, at: max(heartbeatRuns.startedAt) })
        .from(heartbeatRuns)
        .where(
          and(
            eq(heartbeatRuns.companyId, companyId),
            inArray(heartbeatRuns.issueId, taskIds),
            gte(heartbeatRuns.createdAt, since),
          ),
        )
        .groupBy(heartbeatRuns.issueId),
      db
        .select({
          issueId: issueWaitReasons.issueId,
          kind: issueWaitReasons.kind,
          note: issueWaitReasons.note,
          untilAt: issueWaitReasons.untilAt,
        })
        .from(issueWaitReasons)
        .where(and(eq(issueWaitReasons.companyId, companyId), inArray(issueWaitReasons.issueId, taskIds))),
      // Open questions that ask people (an agent-addressed one is agent work).
      db
        .select({
          id: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          title: issueThreadInteractions.title,
          prompt: sql<string | null>`${issueThreadInteractions.payload}->>'prompt'`,
          payloadTitle: sql<string | null>`${issueThreadInteractions.payload}->>'title'`,
          firstQuestion: sql<string | null>`${issueThreadInteractions.payload}->'questions'->0->>'prompt'`,
          createdAt: issueThreadInteractions.createdAt,
          routeCard: decisionRoutes.card,
        })
        .from(issueThreadInteractions)
        .leftJoin(
          decisionRoutes,
          and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, issueThreadInteractions.id)),
        )
        .where(
          and(
            eq(issueThreadInteractions.companyId, companyId),
            inArray(issueThreadInteractions.issueId, taskIds),
            eq(issueThreadInteractions.status, "pending"),
            isNull(issueThreadInteractions.addresseeAgentId),
          ),
        ),
      db
        .select({
          id: approvals.id,
          issueId: issueApprovals.issueId,
          title: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'title' end`,
          createdAt: approvals.createdAt,
          routeCard: decisionRoutes.card,
        })
        .from(issueApprovals)
        .innerJoin(approvals, and(eq(approvals.id, issueApprovals.approvalId), eq(approvals.companyId, issueApprovals.companyId)))
        .leftJoin(decisionRoutes, and(eq(decisionRoutes.subjectKind, "approval"), eq(decisionRoutes.subjectId, approvals.id)))
        .where(
          and(
            eq(issueApprovals.companyId, companyId),
            inArray(issueApprovals.issueId, taskIds),
            eq(approvals.status, "pending"),
            viewer.approvalReadCondition,
          ),
        ),
    ]);
    return { tasks, comments, runs, waits, openQuestions, openApprovals };
  }

  return {
    /**
     * The decisions `userId` gave in the last `days` days, newest answer first,
     * each with what happened to its task since, and the "Takipte" summary.
     */
    async history(
      companyId: string,
      userId: string,
      viewer: DecisionHistoryViewer,
      now = new Date(),
    ): Promise<DecisionHistoryResponse> {
      const since = new Date(now.getTime() - viewer.days * DAY_MS);
      const [questionRows, approvalRows, laterRows] = await Promise.all([
        answeredQuestions(companyId, userId, since, viewer.readCondition),
        decidedApprovals(companyId, userId, since, viewer.approvalReadCondition),
        laterApprovals(companyId, userId, since, viewer.approvalReadCondition),
      ]);
      // A source cut at its limit leaves a gap before its last kept row; keep only the answers after
      // the latest such cut-off, so the list is whole from there on and only the oldest are missing.
      const cutoff = latest(
        cutOff(questionRows, (row) => row.resolvedAt),
        cutOff(approvalRows, (row) => row.decidedAt),
        cutOff(laterRows, (row) => row.updatedAt),
      );
      const questions = questionRows.slice(0, DECISION_HISTORY_LIMIT);
      const decided = approvalRows.slice(0, DECISION_HISTORY_LIMIT);
      const later = laterRows.slice(0, DECISION_HISTORY_LIMIT);
      const logged = await loggedApprovalDecisions(companyId, userId, since, later.map((row) => row.id));
      const relogged = later.filter((row) => logged.has(row.id));
      const linked = await approvalTasks(
        companyId,
        [...decided, ...relogged].filter((row) => !row.routeIssueId).map((row) => row.id),
      );

      const answered: AnsweredRow[] = [];
      for (const row of questions) {
        const outcome = historyOutcome(
          effectiveDecisionOutcome(row.routeOutcome, interactionOutcome({ kind: row.kind, status: row.status, result: row.result })),
        );
        const answeredAt = toDate(row.resolvedAt);
        if (!outcome || !answeredAt) continue;
        answered.push({
          subjectKind: "interaction",
          subjectId: row.id,
          kind: row.kind,
          question:
            cardQuestion(row.routeCard)
            ?? text(row.title)
            ?? text(row.prompt)
            ?? text(row.payloadTitle)
            ?? text(row.firstQuestion),
          outcome,
          answeredAt,
          note: historyNote(row.result),
          departmentId: row.routeDepartmentId ?? null,
          category: asCategory(row.routeCategory),
          taskId: row.issueId,
          reopened: false,
        });
      }
      const approvalRow = (
        row: (typeof decided)[number],
        decision: { outcome: DecisionHistoryOutcome; at: Date; note: string | null; reopened: boolean },
      ): AnsweredRow => ({
        subjectKind: "approval",
        subjectId: row.id,
        kind: row.type,
        question: cardQuestion(row.routeCard) ?? text(row.title),
        outcome: decision.outcome,
        answeredAt: decision.at,
        note: decision.note,
        departmentId: row.routeDepartmentId ?? null,
        category: asCategory(row.routeCategory),
        taskId: row.routeIssueId ?? linked.get(row.id) ?? null,
        reopened: decision.reopened,
      });
      for (const row of decided) {
        const outcome = historyOutcome(approvalOutcome(row.status));
        const answeredAt = toDate(row.decidedAt);
        if (!outcome || !answeredAt) continue;
        answered.push(approvalRow(row, { outcome, at: answeredAt, note: text(row.decisionNote), reopened: false }));
      }
      for (const row of relogged) {
        const decision = logged.get(row.id)!;
        // The note left with that decision (a resubmit clears it; a later decision has its own).
        answered.push(approvalRow(row, { ...decision, note: null, reopened: row.status === "pending" }));
      }
      answered.sort((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime());
      const kept = cutoff ? answered.filter((row) => row.answeredAt.getTime() >= cutoff.getTime()) : answered;

      const taskIds = Array.from(new Set(kept.map((row) => row.taskId).filter((id): id is string => Boolean(id))));
      const facts = await taskFacts(companyId, taskIds, since, viewer);
      const taskMap = new Map(facts.tasks.map((task) => [task.id, task]));
      const lastComment = new Map(facts.comments.map((row) => [row.issueId, toDate(row.at)]));
      const lastRun = new Map(
        facts.runs.filter((row) => row.issueId).map((row) => [row.issueId as string, toDate(row.at)]),
      );
      const waitMap = new Map(facts.waits.map((row) => [row.issueId, row]));
      const openCards = new Map<string, OpenCard[]>();
      const addOpen = (issueId: string, card: OpenCard) => openCards.set(issueId, [...(openCards.get(issueId) ?? []), card]);
      for (const row of facts.openQuestions) {
        addOpen(row.issueId, {
          subjectKind: "interaction",
          subjectId: row.id,
          question:
            cardQuestion(row.routeCard)
            ?? text(row.title)
            ?? text(row.prompt)
            ?? text(row.payloadTitle)
            ?? text(row.firstQuestion),
          createdAt: toDate(row.createdAt) ?? new Date(0),
        });
      }
      for (const row of facts.openApprovals) {
        addOpen(row.issueId, {
          subjectKind: "approval",
          subjectId: row.id,
          question: cardQuestion(row.routeCard) ?? text(row.title),
          createdAt: toDate(row.createdAt) ?? new Date(0),
        });
      }

      // Rooms: the decision's room, and the room each assignee works in for "Oda yöneticisine sor".
      const assigneeAgentIds = Array.from(
        new Set(facts.tasks.map((task) => task.assigneeAgentId).filter((id): id is string => Boolean(id))),
      );
      const [roomRows, agentRoomRows] = await Promise.all([
        db
          .select({
            id: departments.id,
            key: departments.key,
            name: departments.name,
            color: departments.color,
            leadAgentId: departments.leadAgentId,
            archivedAt: departments.archivedAt,
          })
          .from(departments)
          .where(eq(departments.companyId, companyId)),
        assigneeAgentIds.length
          ? db
            .select({ agentId: departmentAgents.agentId, departmentId: departmentAgents.departmentId })
            .from(departmentAgents)
            .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
            .where(
              and(
                inArray(departmentAgents.agentId, assigneeAgentIds),
                eq(departments.companyId, companyId),
                isNull(departments.archivedAt),
              ),
            )
          : Promise.resolve([]),
      ]);
      const roomMap = new Map(roomRows.map((row) => [row.id, row]));
      const agentRoom = new Map<string, string>();
      for (const row of agentRoomRows) if (!agentRoom.has(row.agentId)) agentRoom.set(row.agentId, row.departmentId);

      const leadIds = roomRows.map((row) => row.leadAgentId).filter((id): id is string => Boolean(id));
      const agentIds = Array.from(new Set([...assigneeAgentIds, ...leadIds]));
      const userIds = Array.from(
        new Set(facts.tasks.map((task) => task.assigneeUserId).filter((id): id is string => Boolean(id))),
      );
      const [agentRows, userRows] = await Promise.all([
        agentIds.length
          ? db
            .select({ id: agents.id, name: agents.name })
            .from(agents)
            .where(and(inArray(agents.id, agentIds), eq(agents.companyId, companyId)))
          : Promise.resolve([]),
        userIds.length
          ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds))
          : Promise.resolve([]),
      ]);
      const agentNames = new Map(agentRows.map((row) => [row.id, row.name]));
      const userNames = new Map(userRows.map((row) => [row.id, row.name ?? null]));

      const leadOf = (departmentId: string | null | undefined): DecisionHistoryItem["roomLead"] => {
        const room = departmentId ? roomMap.get(departmentId) : undefined;
        const name = room?.leadAgentId ? agentNames.get(room.leadAgentId) : undefined;
        return room?.leadAgentId && name ? { id: room.leadAgentId, name, roomName: room.name } : null;
      };

      const items: DecisionHistoryItem[] = kept.map((row) => {
        const taskRow = row.taskId ? taskMap.get(row.taskId) : undefined;
        const room = row.departmentId ? roomMap.get(row.departmentId) : undefined;
        const roomRef: DecisionDetailRoom | null = room
          ? { id: room.id, key: room.key, name: room.name, color: room.color ?? null }
          : null;
        const self: OpenCard = {
          subjectKind: row.subjectKind,
          subjectId: row.subjectId,
          question: row.question,
          createdAt: row.answeredAt,
        };
        // Open cards are read only on tasks the viewer may read; a task-less approval open again waits on itself.
        const next = nextOpenDecision(row, taskRow ? (openCards.get(taskRow.id) ?? []) : [], self);
        const nextDecision = next
          ? { subjectKind: next.card.subjectKind, subjectId: next.card.subjectId, question: next.card.question }
          : null;
        if (!taskRow) {
          const followUp = followUpOf({
            task: null,
            answeredAt: row.answeredAt,
            lastActivityAt: null,
            lastRunAt: null,
            openDecision: next?.asked ?? null,
            now,
          });
          return {
            subjectKind: row.subjectKind,
            subjectId: row.subjectId,
            kind: row.kind,
            question: row.question,
            outcome: row.outcome,
            answeredAt: row.answeredAt.toISOString(),
            note: row.note,
            room: roomRef,
            category: row.category,
            task: null,
            roomLead: leadOf(row.departmentId),
            lastActivityAt: null,
            idleHours: null,
            idle: false,
            waitReason: null,
            nextDecision,
            followUp: followUp.state,
          };
        }
        const lastActivityAt = latest(
          toDate(taskRow.updatedAt),
          lastComment.get(taskRow.id) ?? null,
          lastRun.get(taskRow.id) ?? null,
        );
        const wait = taskRow.status === "blocked" ? waitMap.get(taskRow.id) : undefined;
        const followUp = followUpOf({
          task: taskRow,
          answeredAt: row.answeredAt,
          lastActivityAt,
          lastRunAt: lastRun.get(taskRow.id) ?? null,
          openDecision: next?.asked ?? null,
          waitUntil: toDate(wait?.untilAt),
          now,
        });
        const assignee: DecisionHistoryTask["assignee"] = taskRow.assigneeAgentId
          ? { kind: "agent", id: taskRow.assigneeAgentId, name: agentNames.get(taskRow.assigneeAgentId) ?? null }
          : taskRow.assigneeUserId
            ? { kind: "user", id: taskRow.assigneeUserId, name: userNames.get(taskRow.assigneeUserId) ?? null }
            : null;
        const workRoom = taskRow.assigneeAgentId ? agentRoom.get(taskRow.assigneeAgentId) : undefined;
        return {
          subjectKind: row.subjectKind,
          subjectId: row.subjectId,
          kind: row.kind,
          question: row.question,
          outcome: row.outcome,
          answeredAt: row.answeredAt.toISOString(),
          note: row.note,
          room: roomRef,
          category: row.category,
          task: {
            id: taskRow.id,
            identifier: taskRow.identifier ?? null,
            title: taskRow.title,
            status: taskRow.status,
            assignee,
          },
          roomLead: leadOf(workRoom) ?? leadOf(row.departmentId),
          lastActivityAt: lastActivityAt?.toISOString() ?? null,
          idleHours: followUp.idleHours,
          idle: followUp.idle,
          waitReason: wait ? { kind: wait.kind, note: text(wait.note) ?? "" } : null,
          nextDecision,
          followUp: followUp.state,
        };
      });

      const followUps = decisionFollowUps(items);
      return {
        companyId,
        view: "history",
        days: viewer.days,
        since: since.toISOString(),
        items,
        summary: { openApproved: followUps.length, idleOver24h: followUps.filter((item) => item.idle).length },
        truncated: cutoff !== null,
      };
    },
  };
}

export type DecisionHistoryService = ReturnType<typeof decisionHistoryService>;
