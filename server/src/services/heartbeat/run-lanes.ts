/**
 * Fork (chat lane, plan §7.13, decision 28): dispatch lanes for one agent's runs.
 *
 * A person who writes in an agent's chat, or comments on a design or creative
 * piece the agent holds, waits for the answer. Such a run is a chat-lane run:
 * it goes to the front of the agent's queue and may use a few "chat slots" on
 * top of the agent's "at most N runs at once" limit, so it does not wait
 * behind the agent's normal work. Everything else is normal and keeps today's
 * order and limit.
 *
 * This module belongs to queue dispatch (`queue.ts`, startNextQueuedRunForAgent).
 * It owns the lane rule and the slot math only; claimQueuedRun stays the single
 * gate for every run (invokability, budget, daily cap, holds, waits,
 * dependencies, the Agent Chat flag and the issue execution lock). Which agents
 * get lanes, and how many chat slots, is the fork policy's decision
 * (`departments/chat-lane.ts`); without a policy the lanes are off.
 *
 * The lane rule, derived on the server from stored rows on every dispatch pass,
 * never from wake payloads or context flags a caller supplies. A queued or
 * running run is a chat-lane run when both hold:
 * 1. its wake request (the `agent_wakeup_requests` row named by
 *    `heartbeat_runs.wakeup_request_id`) was requested by a person:
 *    `requested_by_actor_type = 'user'`;
 * 2. its task (`heartbeat_runs.issue_id`, else the UUID in
 *    `context_snapshot.issueId`), read in the run's own company, is either
 *    a. the agent's chat: `issues.conversation_agent_id` is the run's agent and
 *       `conversation_user_id` is set; or
 *    b. a design or creative piece the agent holds: a `creative_items` row has
 *       `issue_id` = the task, and `issues.assignee_agent_id` is the run's agent.
 *       Pieces are matched by `creative_items.issue_id` only; or
 *    c. a request (Talepler) the agent holds: `issues.origin_kind` is
 *       `human_request` and `issues.assignee_agent_id` is the run's agent. The
 *       person who entered it waits for the answer (doc/plans/2026-12-04-talepler.md).
 * Timer runs, assignments and comments by agents, system or automatic retries,
 * chat_task_completed deliveries and the review and approval wakes of build
 * tasks are normal. A promoted deferred message keeps its original wake row, so
 * it stays in the lane.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agentWakeupRequests, creativeItems, heartbeatRuns, issues } from "@paperclipai/db";
import { REQUEST_ORIGIN_KIND } from "@paperclipai/shared";

export type RunLane = "chat" | "normal";

/** The lanes of one agent: off, or on with this many chat slots. */
export interface RunLanePolicy {
  enabled: boolean;
  /** Extra slots for chat-lane runs on top of maxConcurrentRuns; 0 keeps the agent's limit. */
  chatSlots: number;
}

export const RUN_LANES_DISABLED: RunLanePolicy = Object.freeze({ enabled: false, chatSlots: 0 });

/** The run-log note of a run that started on a chat slot. */
export const CHAT_LANE_RUN_EVENT = Object.freeze({
  eventType: "lifecycle",
  stream: "system",
  level: "info",
  message: "Started in the chat lane: a person is waiting for this turn.",
} as const);

/** What the lane rule reads of a run. */
export interface LaneRunRef {
  id: string;
  companyId: string;
  agentId: string;
  issueId: string | null;
  contextSnapshot?: unknown;
  wakeupRequestId: string | null;
}

export interface LaneCapacity {
  chatFree: number;
  normalFree: number;
}

/** Postgres accepts any 8-4-4-4-12 hex string as a uuid; anything else is skipped, never sent. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function nonNegativeInteger(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/**
 * Free slots per lane. A chat-lane run above the chat slots uses a normal slot,
 * so it counts against the normal lane. The mirror term only matters when the
 * agent's limit was lowered under running work (more normal runs than the
 * limit): then the chat slots shrink too, so dispatch never brings an agent
 * above maxConcurrentRuns + chatSlots running runs.
 */
export function laneCapacity(input: {
  maxConcurrentRuns: number;
  chatSlots: number;
  runningChat: number;
  runningNormal: number;
}): LaneCapacity {
  const maxConcurrentRuns = nonNegativeInteger(input.maxConcurrentRuns);
  const chatSlots = nonNegativeInteger(input.chatSlots);
  const runningChat = nonNegativeInteger(input.runningChat);
  const runningNormal = nonNegativeInteger(input.runningNormal);
  return {
    chatFree: Math.max(0, chatSlots - runningChat - Math.max(0, runningNormal - maxConcurrentRuns)),
    normalFree: Math.max(0, maxConcurrentRuns - runningNormal - Math.max(0, runningChat - chatSlots)),
  };
}

/** The slots one dispatch pass may still fill; each claimed run takes one. */
export interface LaneSlots {
  /** Slots left in both lanes. */
  readonly left: number;
  /** A normal run fits only a normal slot; a chat-lane run fits any free slot. */
  fits(lane: RunLane): boolean;
  /** Takes the slot a claimed run uses (a chat slot first for a chat-lane run) and says which. */
  take(lane: RunLane): RunLane;
}

export function laneSlots(capacity: LaneCapacity): LaneSlots {
  let chatFree = capacity.chatFree;
  let normalFree = capacity.normalFree;
  return {
    get left() {
      return chatFree + normalFree;
    },
    fits(lane) {
      return lane === "chat" ? chatFree + normalFree > 0 : normalFree > 0;
    },
    take(lane) {
      if (lane === "chat" && chatFree > 0) {
        chatFree -= 1;
        return "chat";
      }
      normalFree = Math.max(0, normalFree - 1);
      return "normal";
    },
  };
}

/**
 * Whether a dispatch pass can start any of the queued runs: a free normal slot
 * fits every run, a free chat slot only a chat-lane run. When none fits, the
 * pass returns before its readiness, issue and agent reads, as today's pass
 * does for an agent whose slots are all taken.
 */
export function canStartAnyQueued(
  slots: Pick<LaneSlots, "fits">,
  queued: readonly { id: string }[],
  lanes: ReadonlyMap<string, RunLane>,
): boolean {
  if (queued.length === 0) return false;
  if (slots.fits("normal")) return true;
  return slots.fits("chat") && queued.some((run) => lanes.get(run.id) === "chat");
}

/** Lane policy from an optional resolver: off without one, on an error, and with a bad slot count read as 0. */
export async function readRunLanePolicy<A>(
  resolver: ((agent: A) => Promise<RunLanePolicy>) | undefined,
  agent: A,
): Promise<RunLanePolicy> {
  if (!resolver) return RUN_LANES_DISABLED;
  try {
    const policy = await resolver(agent);
    if (!policy?.enabled) return RUN_LANES_DISABLED;
    return { enabled: true, chatSlots: nonNegativeInteger(Number(policy.chatSlots)) };
  } catch {
    return RUN_LANES_DISABLED;
  }
}

/**
 * Chat-lane runs first, the oldest first; then every other run in the order it
 * was given (the queue's own priority order).
 */
export function orderForLanes<T extends { id: string; createdAt: Date }>(
  runs: readonly T[],
  lanes: ReadonlyMap<string, RunLane>,
): T[] {
  const chat = runs
    .map((run, index) => ({ run, index }))
    .filter(({ run }) => lanes.get(run.id) === "chat")
    .sort((a, b) => a.run.createdAt.getTime() - b.run.createdAt.getTime() || a.index - b.index)
    .map(({ run }) => run);
  return [...chat, ...runs.filter((run) => lanes.get(run.id) !== "chat")];
}

/** The task a run works on: its issue, else a UUID in its context snapshot. */
export function laneTaskId(run: Pick<LaneRunRef, "issueId" | "contextSnapshot">): string | null {
  if (isUuid(run.issueId)) return run.issueId;
  const snapshot = run.contextSnapshot;
  const issueId = snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
    ? (snapshot as Record<string, unknown>).issueId
    : null;
  return isUuid(issueId) ? issueId : null;
}

/** The stored facts the lane rule reads, keyed by wake, issue and piece task id. */
export interface LaneFacts {
  wakes: ReadonlyMap<string, { companyId: string; requestedByActorType: string | null }>;
  issues: ReadonlyMap<string, {
    companyId: string;
    conversationAgentId: string | null;
    conversationUserId: string | null;
    assigneeAgentId: string | null;
    /** Fork (Talepler): the task's origin kind; optional so older fact builders keep working. */
    originKind?: string | null;
  }>;
  /** creative_items by issue_id. */
  pieces: ReadonlyMap<string, { companyId: string; kind: string }>;
}

const PIECE_KINDS = new Set(["creative", "design"]);

/** The lane rule for one run over already loaded facts. */
export function laneForRun(run: LaneRunRef, facts: LaneFacts): RunLane {
  const wake = run.wakeupRequestId ? facts.wakes.get(run.wakeupRequestId) : undefined;
  if (!wake || wake.companyId !== run.companyId || wake.requestedByActorType !== "user") return "normal";
  const taskId = laneTaskId(run);
  const issue = taskId ? facts.issues.get(taskId) : undefined;
  if (!taskId || !issue || issue.companyId !== run.companyId) return "normal";
  if (issue.conversationAgentId === run.agentId && issue.conversationUserId) return "chat";
  const piece = facts.pieces.get(taskId);
  if (piece && piece.companyId === run.companyId && PIECE_KINDS.has(piece.kind) && issue.assigneeAgentId === run.agentId) {
    return "chat";
  }
  if (issue.originKind === REQUEST_ORIGIN_KIND && issue.assigneeAgentId === run.agentId) return "chat";
  return "normal";
}

/**
 * Lanes of the given runs (any agents, any companies) with at most three
 * indexed reads: the wake rows by id, then the issues by id and the pieces by
 * issue id, each within the runs' companies. Only runs a person woke need the
 * last two. Invalid ids are skipped.
 */
export async function classifyRunLanes(
  db: Pick<Db, "select">,
  runs: readonly LaneRunRef[],
): Promise<Map<string, RunLane>> {
  const lanes = new Map<string, RunLane>(runs.map((run) => [run.id, "normal"]));
  const companyIds = [...new Set(runs.map((run) => run.companyId).filter(isUuid))];
  const wakeIds = [...new Set(runs.map((run) => run.wakeupRequestId).filter(isUuid))];
  if (companyIds.length === 0 || wakeIds.length === 0) return lanes;

  const wakeRows = await db
    .select({
      id: agentWakeupRequests.id,
      companyId: agentWakeupRequests.companyId,
      requestedByActorType: agentWakeupRequests.requestedByActorType,
    })
    .from(agentWakeupRequests)
    .where(and(inArray(agentWakeupRequests.id, wakeIds), inArray(agentWakeupRequests.companyId, companyIds)));
  const wakes = new Map(wakeRows.map((row) => [row.id, row]));
  const personRuns = runs.filter((run) => {
    const wake = run.wakeupRequestId ? wakes.get(run.wakeupRequestId) : undefined;
    return wake?.companyId === run.companyId && wake.requestedByActorType === "user";
  });
  const taskIds = [...new Set(personRuns.map(laneTaskId).filter((id): id is string => id !== null))];
  if (taskIds.length === 0) return lanes;

  const [issueRows, pieceRows] = await Promise.all([
    db
      .select({
        id: issues.id,
        companyId: issues.companyId,
        conversationAgentId: issues.conversationAgentId,
        conversationUserId: issues.conversationUserId,
        assigneeAgentId: issues.assigneeAgentId,
        originKind: issues.originKind,
      })
      .from(issues)
      .where(and(inArray(issues.id, taskIds), inArray(issues.companyId, companyIds))),
    db
      .select({ issueId: creativeItems.issueId, companyId: creativeItems.companyId, kind: creativeItems.kind })
      .from(creativeItems)
      .where(and(inArray(creativeItems.issueId, taskIds), inArray(creativeItems.companyId, companyIds))),
  ]);
  const facts: LaneFacts = {
    wakes,
    issues: new Map(issueRows.map((row) => [row.id, row])),
    pieces: new Map(pieceRows.map((row) => [row.issueId, row])),
  };
  for (const run of personRuns) lanes.set(run.id, laneForRun(run, facts));
  return lanes;
}

/**
 * The agent's running runs with what the lane rule reads. Only `issueId` of the
 * context snapshot is read, so large snapshots are not loaded.
 */
export async function listRunningRunsForLanes(db: Pick<Db, "select">, agentId: string): Promise<LaneRunRef[]> {
  const rows = await db
    .select({
      id: heartbeatRuns.id,
      companyId: heartbeatRuns.companyId,
      agentId: heartbeatRuns.agentId,
      issueId: heartbeatRuns.issueId,
      contextIssueId: sql<string | null>`${heartbeatRuns.contextSnapshot}->>'issueId'`,
      wakeupRequestId: heartbeatRuns.wakeupRequestId,
    })
    .from(heartbeatRuns)
    .where(and(eq(heartbeatRuns.agentId, agentId), eq(heartbeatRuns.status, "running")));
  return rows.map(({ contextIssueId, ...row }) => ({
    ...row,
    contextSnapshot: contextIssueId ? { issueId: contextIssueId } : null,
  }));
}

/** Running runs per lane. */
export function countRunningLanes(
  running: readonly Pick<LaneRunRef, "id">[],
  lanes: ReadonlyMap<string, RunLane>,
): { runningChat: number; runningNormal: number } {
  let runningChat = 0;
  for (const run of running) if (lanes.get(run.id) === "chat") runningChat += 1;
  return { runningChat, runningNormal: running.length - runningChat };
}
