/**
 * Fork: "Ajanların işleri" (agent work). A read-only company view of what each
 * agent is doing now, what waits for it, and where work waits in the flow
 * (queued → running → in review → waiting for a decision → done today).
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import type { AgentAppearance } from "./agent-appearance.js";
import type { CompanyFlowWaits } from "./departments.js";

/** The timeline shows the runs of the last this many hours. */
export const AGENT_WORK_TIMELINE_HOURS = 12;
/** Queued tasks listed per agent (the count covers all of them). */
export const AGENT_WORK_QUEUE_PREVIEW_LIMIT = 5;
/** Tasks listed per flow stage (the count covers all of them). */
export const AGENT_WORK_FLOW_PREVIEW_LIMIT = 5;
/** Run statuses that count as active work: waiting for a slot, or running. */
export const AGENT_WORK_ACTIVE_RUN_STATUSES = ["queued", "running"] as const;
export type AgentWorkActiveRunStatus = (typeof AGENT_WORK_ACTIVE_RUN_STATUSES)[number];

export interface AgentWorkIssueRef {
  id: string;
  identifier: string | null;
  title: string;
}

export interface AgentWorkRoom {
  id: string;
  key: string;
  name: string;
  color: string | null;
  /**
   * Fork (agent work UX, 2026-11-27): the room's own sort order. Pages that
   * group agents by room put the owner's rooms first (AGENT_WORK_ROOM_ORDER),
   * then the other rooms by this order.
   */
  sortOrder: number;
}

export interface AgentWorkActiveRun {
  id: string;
  status: AgentWorkActiveRunStatus;
  /** The task the run works on; null for a run without a task or on a task the viewer cannot read. */
  issue: AgentWorkIssueRef | null;
  /** True when the run works on a task the viewer cannot read: only its timing is shown. */
  restricted: boolean;
  /** How the run was started: timer, assignment, on_demand or automation. */
  invocationSource: string;
  /** When the run was queued. */
  createdAt: string;
  startedAt: string | null;
  /**
   * Fork (chat lane, plan §7.13): `chat` when a person waits for this run (a chat
   * turn, or a person's comment on a design or creative piece the agent holds);
   * it goes first in the agent's queue and may use a chat slot.
   */
  lane: AgentWorkRunLane;
  /**
   * Fork (agent work UX §C2): why the agent woke for this run. On a task the
   * viewer cannot read only the code is kept (no task, no person).
   */
  wake: AgentWorkWake;
  /**
   * Fork (agent work UX §C2): a queued run's place in the agent's queue
   * (1 = it starts next), in the order queue dispatch starts runs; null for a
   * running run.
   */
  queuePosition: number | null;
}

/** Fork (chat lane, plan §7.13): the dispatch lane of an active run. */
export type AgentWorkRunLane = "chat" | "normal";

export interface AgentWorkTimelineRun {
  id: string;
  status: string;
  issue: AgentWorkIssueRef | null;
  restricted: boolean;
  invocationSource: string;
  startedAt: string;
  /** Null while the run is still going. */
  finishedAt: string | null;
}

export interface AgentWorkQueuedTask extends AgentWorkIssueRef {
  status: string;
  priority: string;
  /** The task also waits for a decision; it continues after the answer. */
  waitingDecision: boolean;
}

export interface AgentWorkPerson {
  userId: string;
  name: string | null;
}

export interface AgentWorkWaitingItem {
  subjectKind: "interaction" | "approval";
  subjectId: string;
  issue: AgentWorkIssueRef;
  /** The decision card's question, else the question's title. */
  question: string | null;
  /** The room the decision is routed to; null when it is not routed. */
  room: AgentWorkRoom | null;
  deciders: AgentWorkPerson[];
  urgency: "normal" | "urgent";
  /** When the question was asked. */
  since: string;
  deadlineAt: string | null;
}

/** The agent's tasks wait for a usage limit to reset (pool account or a device's own login). */
export interface AgentWorkLimitWait {
  kind: "ai_account" | "device_login";
  reason: "usage_limit" | "credit_balance";
  since: string;
  /** When the limit resets, when known. */
  resumeAt: string | null;
}

export interface AgentWorkAgent {
  id: string;
  name: string;
  role: string;
  title: string | null;
  status: string;
  appearance: AgentAppearance;
  room: AgentWorkRoom | null;
  /** The agent's "at most N runs at once" setting. */
  maxConcurrentRuns: number;
  /**
   * Fork (chat lane, plan §7.13): extra places for chat-lane runs on top of
   * `maxConcurrentRuns`, as dispatch applies them: 0 when the lane is off for the
   * agent or the company has no rooms; by default 1 for a coordinator (role `pm`
   * or a room's lead) and 0 for every other agent.
   */
  chatLaneSlots: number;
  activeRuns: AgentWorkActiveRun[];
  /** Runs that overlap the timeline window, oldest first. */
  timelineRuns: AgentWorkTimelineRun[];
  /** Open tasks assigned to the agent with no active run (a queued run shows in `activeRuns`). */
  queued: { count: number; items: AgentWorkQueuedTask[] };
  /** Decisions the agent's open tasks wait for, oldest first. */
  waiting: AgentWorkWaitingItem[];
  limitWait: AgentWorkLimitWait | null;
  /** When the agent's latest run started. */
  lastRunAt: string | null;
  /** Fork (agent work UX §C1): the agent's one-line state and what it rests on. */
  state: AgentWorkState;
  stateReason: AgentWorkStateReason;
  /** Fork (agent work UX): the agent leads its room (the room's coordinator). */
  roomLead: boolean;
  /** Fork (agent work UX §C3): the agent's blocked tasks and what each one waits for. */
  blocked: AgentWorkBlockedTasks;
  /**
   * Fork (agent work UX §C4): the agent's tasks in the backlog, assigned to it
   * and not started yet. A company-wide total that never names a task.
   */
  notStarted: { count: number };
  /** Fork (agent work UX §D): how long one of the agent's runs is expected to take. */
  estimate: AgentWorkRunEstimate;
  /**
   * Fork (agent work UX §D): the agent's next work in order: every queued run
   * (in queue order), then at most AGENT_WORK_PLAN_LIMIT of its open tasks
   * without a run that the viewer may read (by priority).
   */
  plan: AgentWorkPlanItem[];
  /**
   * Fork (agent work UX §D): all of the agent's next work: its queued runs plus
   * its open tasks without a run, also those the plan does not list (beyond
   * the limit, or tasks the viewer may not read; counted, never named).
   */
  planTotal: number;
}

/** A run listed in the flow on its own: a run without a task. */
export interface AgentWorkFlowRunRef {
  id: string;
  /** How the run was started: timer, assignment, on_demand or automation. */
  invocationSource: string;
}

export interface AgentWorkFlowItem {
  /** The task; null only for a run without a task (running stage). */
  issue: AgentWorkIssueRef | null;
  /** Running stage, a run without a task: the run to open. Null for tasks. */
  run: AgentWorkFlowRunRef | null;
  /** The task's assignee, or the agent of a run without a task. */
  assigneeAgentId: string | null;
  assigneeUserName: string | null;
  /** When the task reached this stage (queued: created; running: run start; in review: last change; decision: asked; done: finished). */
  since: string | null;
  /** Decision stage only: who decides. */
  deciders: AgentWorkPerson[];
  /**
   * Queued stage: the task's run is queued and waits for a free slot. Fork (chat
   * lane): a chat-lane run waits only when both its chat slots and the normal
   * slots are taken.
   */
  waitingForSlot: boolean;
}

export interface AgentWorkFlowStage {
  /** Every task in the stage, including tasks the viewer cannot read (their titles are never listed). */
  count: number;
  /** When the longest-waiting task entered the stage; null when the stage is empty (or for done). */
  oldestSince: string | null;
  items: AgentWorkFlowItem[];
}

export interface AgentWorkFlow {
  /**
   * Open tasks to do (todo, or in progress between runs) with no running run.
   * A task whose run is queued for a free slot counts here (`waitingForSlot`).
   */
  queued: AgentWorkFlowStage;
  /** Tasks with a running run, plus running runs without a task (listed with `run`). */
  running: AgentWorkFlowStage;
  inReview: AgentWorkFlowStage;
  /** Open tasks with a pending decision or board question. */
  waitingDecision: AgentWorkFlowStage;
  doneToday: AgentWorkFlowStage;
}

export interface AgentWorkResponse {
  companyId: string;
  generatedAt: string;
  /** The timeline window: the last AGENT_WORK_TIMELINE_HOURS hours. */
  window: { start: string; end: string };
  /** "Done today" counts tasks finished since this moment (the viewer's local midnight). */
  dayStart: string;
  agents: AgentWorkAgent[];
  flow: AgentWorkFlow;
  /**
   * Fork (flow-waits): the rooms' unassigned tasks and the build tasks that sit
   * with a room's coordinator, for the whole company (plan §7.12). Unlike the
   * flow stages, tasks the viewer may not read are neither counted nor listed.
   */
  flowWaits: CompanyFlowWaits;
}

// ---------------------------------------------------------------------------
// Fork (agent work UX, 2026-11-27): every agent with a one-line state, why
// each queued run woke and its place in line, what each blocked task waits
// for, the work not started yet, and the estimated next work on today's
// timeline. Plan: doc/plans/2026-11-27-vpn-yapi/ux-duzeltmeleri.md §C–D.
// ---------------------------------------------------------------------------

/**
 * The owner's room order (agent structure of 2026-11-27,
 * doc/plans/2026-11-27-vpn-yapi/ajan-semasi.md): Yönetim, Teknoloji, Kreatif
 * Stüdyo, Pazarlama ve Büyüme. Wherever agents are grouped by room these
 * rooms come first in this order, then any other room by its sort order, and
 * agents without a room last.
 */
export const AGENT_WORK_ROOM_ORDER = ["yonetim", "teknoloji", "kreatif", "pazarlama"] as const;

/** Orders rooms the owner's way; `null` (no room) goes last. */
export function compareAgentWorkRooms(
  a: Pick<AgentWorkRoom, "key" | "sortOrder" | "name"> | null,
  b: Pick<AgentWorkRoom, "key" | "sortOrder" | "name"> | null,
): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const rank = (room: Pick<AgentWorkRoom, "key">) => {
    const index = (AGENT_WORK_ROOM_ORDER as readonly string[]).indexOf(room.key);
    return index === -1 ? AGENT_WORK_ROOM_ORDER.length : index;
  };
  return rank(a) - rank(b) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);
}

/** Agents grouped the owner's way: by room, the room's lead first, then by name. */
export function compareAgentWorkAgents(
  a: Pick<AgentWorkAgent, "name" | "room" | "roomLead">,
  b: Pick<AgentWorkAgent, "name" | "room" | "roomLead">,
): number {
  return (
    compareAgentWorkRooms(a.room, b.room)
    || Number(b.roomLead) - Number(a.roomLead)
    || a.name.localeCompare(b.name)
  );
}

/** §C1: what an agent is doing, in one word: working, in line, waiting, or idle. */
export const AGENT_WORK_STATES = ["running", "queued", "waiting", "idle"] as const;
export type AgentWorkState = (typeof AGENT_WORK_STATES)[number];

/**
 * What the state rests on, the first that applies: a run is going; its work
 * waits for a usage limit to reset; the agent is paused, in error or waits
 * for approval while work waits for it; runs wait in its queue; open tasks
 * wait with no run yet; a task waits for a decision; tasks are blocked;
 * nothing waits.
 */
export const AGENT_WORK_STATE_REASONS = [
  "running",
  "limit",
  "agent_status",
  "queued_runs",
  "queued_tasks",
  "decision",
  "blocked",
  "idle",
] as const;
export type AgentWorkStateReason = (typeof AGENT_WORK_STATE_REASONS)[number];

/**
 * §C2: why an agent woke for a run, read from the run's stored wake reason
 * (the run's context, else its wake request). `other` is the neutral
 * fallback for a reason the page does not word.
 */
export const AGENT_WORK_WAKE_CODES = [
  /** A task it waited for finished ("TST-12 bitti, devam ediyor"). */
  "blockers_resolved",
  /** A task was assigned to it. */
  "assigned",
  /** Someone wrote a comment on its task. */
  "commented",
  /** A person wrote in the agent's chat. */
  "chat_message",
  /** Someone mentioned the agent. */
  "mentioned",
  /** A person answered its question or approval. */
  "decision_answered",
  /** The subtasks of its task finished. */
  "children_completed",
  "review_requested",
  "approval_requested",
  "changes_requested",
  "approval_approved",
  "reopened",
  "status_changed",
  "unblock_requested",
  /** An earlier run failed or stopped and is tried again. */
  "retry",
  /** It continues unfinished work. */
  "continuation",
  /** A usage limit reset; the work continues on the same account. */
  "limit_reset",
  /** A follow-up it set came due. */
  "monitor",
  /** The system restarted stuck work. */
  "recovery",
  "timer",
  "manual",
  "other",
] as const;
export type AgentWorkWakeCode = (typeof AGENT_WORK_WAKE_CODES)[number];

export interface AgentWorkWakeActor {
  kind: "user" | "agent";
  name: string | null;
}

export interface AgentWorkWake {
  code: AgentWorkWakeCode;
  /** `blockers_resolved`: the task that finished; null when the viewer may not read it. */
  issue: AgentWorkIssueRef | null;
  /** `blockers_resolved`: that task's status (`done` or `cancelled`) when known. */
  issueStatus: string | null;
  /**
   * Who caused the wake (a comment's author, else who asked for it); null for
   * the system, and always for `blockers_resolved` (who finished the task is
   * not shown, and the task may be one the viewer cannot read).
   */
  actor: AgentWorkWakeActor | null;
}

/** §C3: blocked tasks listed per agent (the count covers all of them). */
export const AGENT_WORK_BLOCKED_LIST_LIMIT = 50;

/**
 * What a blocked task waits for, from its stated wait (`issue_wait_reasons`:
 * task, person, device, date, other) first, else its unfinished blockers (a
 * task; a release when every blocker is in one release that waits for the
 * store), else a pending decision, an account limit or an unblock owner
 * (person), else `unblocked`: every blocker finished and the task waits for
 * the agent's turn; `missing` when nothing says why.
 */
export const AGENT_WORK_BLOCKED_KINDS = [
  "task",
  "unblocked",
  "release",
  "decision",
  "person",
  "device",
  "date",
  "limit",
  "other",
  "missing",
] as const;
export type AgentWorkBlockedKind = (typeof AGENT_WORK_BLOCKED_KINDS)[number];

export interface AgentWorkHolder {
  kind: "agent" | "user";
  id: string;
  name: string | null;
}

export interface AgentWorkReleaseRef {
  id: string;
  /** The release's one name ("Product A iOS 2.0"). */
  label: string;
  status: string;
}

export interface AgentWorkBlocker extends AgentWorkIssueRef {
  status: string;
  /** Who holds it: its assignee; null when nobody does. */
  holder: AgentWorkHolder | null;
  /** The open release it is in, if any (not read for a finished blocker). */
  release: AgentWorkReleaseRef | null;
}

export interface AgentWorkBlockedTask extends AgentWorkIssueRef {
  priority: string;
  /** When the task was set blocked, when known. */
  since: string | null;
  kind: AgentWorkBlockedKind;
  /** The stated wait's sentence, or the unblock owner's action. */
  note: string | null;
  /** `person`: who it waits for, when known. */
  person: string | null;
  /** `date`: when the wait ends. */
  untilAt: string | null;
  /** `release`: the release it waits for. */
  release: AgentWorkReleaseRef | null;
  /** `limit`: when the account limit resets, when known. */
  resumeAt: string | null;
  /** Unfinished tasks that block it and that the viewer may read. */
  blockers: AgentWorkBlocker[];
  /** Unfinished blockers the viewer may not read (counted, never named). */
  hiddenBlockerCount: number;
  /**
   * Blockers that already finished (done or cancelled) and the viewer may
   * read; read only when no wait is written and no blocker is unfinished.
   */
  resolvedBlockers: AgentWorkBlocker[];
  /** Finished blockers the viewer may not read (counted, never named). */
  hiddenResolvedBlockerCount: number;
  /** A pending question or approval on the task. */
  pendingDecision: boolean;
  /** The place of the agent's queued run on this task (1 = it starts next), when it has one. */
  queuePosition: number | null;
}

export interface AgentWorkBlockedTasks {
  /** Every blocked task assigned to the agent, also tasks the viewer cannot read (never named). */
  count: number;
  /** Blocked tasks of the agent the viewer may not read: counted, never listed. */
  hiddenCount: number;
  /** The readable ones, the longest-blocked first, at most AGENT_WORK_BLOCKED_LIST_LIMIT. */
  items: AgentWorkBlockedTask[];
  /** How many listed tasks wait for each kind. */
  byKind: Partial<Record<AgentWorkBlockedKind, number>>;
}

/** §D: runs that started in the last this many hours give an agent's run estimate. */
export const AGENT_WORK_ESTIMATE_WINDOW_HOURS = 24;
/**
 * §D: finished runs shorter than this or longer than the maximum are left out
 * of the estimate: a run that ends within seconds (a failed start, a limit
 * hit) or one that was stuck for hours says nothing about a normal run.
 */
export const AGENT_WORK_ESTIMATE_MIN_RUN_MS = 60 * 1000;
export const AGENT_WORK_ESTIMATE_MAX_RUN_MS = 6 * 60 * 60 * 1000;
/** §D: the estimate when no run of the company finished in that window. */
export const AGENT_WORK_DEFAULT_RUN_MS = 30 * 60 * 1000;
/** §D: open tasks without a run listed per agent in its plan (every queued run is listed). */
export const AGENT_WORK_PLAN_LIMIT = 10;

export interface AgentWorkRunEstimate {
  /** Expected length of one run (an estimate: always shown as "tahmini"). */
  runMs: number;
  /**
   * `agent`: the agent's average run in the window; `company`: the company's
   * average (the agent has no finished run there); `default`: a fixed guess.
   * Runs outside AGENT_WORK_ESTIMATE_MIN_RUN_MS–AGENT_WORK_ESTIMATE_MAX_RUN_MS
   * are not counted.
   */
  basis: "agent" | "company" | "default";
  /** Finished runs the average is taken from (0 for `default`). */
  sampleCount: number;
}

export interface AgentWorkPlanItem {
  /** `run`: a queued run; `task`: an open task with no run yet. */
  kind: "run" | "task";
  runId: string | null;
  issue: AgentWorkIssueRef | null;
  /** A queued run on a task the viewer cannot read: only its place is shown. */
  restricted: boolean;
  /** `run`: its place in the agent's queue. */
  queuePosition: number | null;
  lane: AgentWorkRunLane;
  /** `task`: its priority. */
  priority: string | null;
}
