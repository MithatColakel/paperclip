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
