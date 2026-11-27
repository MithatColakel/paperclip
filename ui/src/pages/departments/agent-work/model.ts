/**
 * View model for "Ajanların işleri" (fork): which agents are working, which
 * wait, which are idle, the header counts and the facts of the right rail.
 * Pure functions over the server's AgentWorkResponse.
 */
import type {
  AgentWorkAgent,
  AgentWorkFlowItem,
  AgentWorkFlowStage,
  AgentWorkIssueRef,
  AgentWorkResponse,
  CompanyFlowWaitList,
} from "@paperclipai/shared";
import { runningCount } from "./slots";
import type { Translate } from "./time";

export const AGENT_WORK_VIEWS = ["agents", "timeline", "flow"] as const;
export type AgentWorkView = (typeof AGENT_WORK_VIEWS)[number];

/** Room filter values besides a room key. */
export const ALL_ROOMS = "__all__";
export const NO_ROOM = "__none__";

export function filterByRoom(agents: readonly AgentWorkAgent[], roomKey: string): AgentWorkAgent[] {
  if (roomKey === ALL_ROOMS) return [...agents];
  if (roomKey === NO_ROOM) return agents.filter((agent) => !agent.room);
  return agents.filter((agent) => agent.room?.key === roomKey);
}

/** Fork (chat lane, plan §7.13): a run a person waits for (a chat turn, or a comment on a piece). */
export function isChatLaneRun(run: { lane?: string }): boolean {
  return run.lane === "chat";
}

/** An agent with a run going or waiting for a place. */
export function isWorking(agent: AgentWorkAgent): boolean {
  return agent.activeRuns.length > 0;
}

/** Not working, but its work waits: for a decision, a usage limit, or its turn in the queue. */
export function isWaiting(agent: AgentWorkAgent): boolean {
  return !isWorking(agent) && (agent.waiting.length > 0 || agent.limitWait !== null || agent.queued.count > 0);
}

export interface AgentGroups {
  working: AgentWorkAgent[];
  waiting: AgentWorkAgent[];
  idle: AgentWorkAgent[];
}

function oldestWaitTime(agent: AgentWorkAgent): number {
  const times = agent.waiting.map((item) => Date.parse(item.since)).filter(Number.isFinite);
  return times.length > 0 ? Math.min(...times) : Number.POSITIVE_INFINITY;
}

/**
 * Working agents keep the server's order (by name). Waiting agents show a
 * usage limit first, then the oldest decision, then the longest queue.
 */
export function groupAgents(agents: readonly AgentWorkAgent[]): AgentGroups {
  const working = agents.filter(isWorking);
  const waiting = agents.filter(isWaiting).sort((a, b) => {
    const limitOrder = Number(b.limitWait !== null) - Number(a.limitWait !== null);
    if (limitOrder !== 0) return limitOrder;
    const waitOrder = oldestWaitTime(a) - oldestWaitTime(b);
    if (Number.isFinite(waitOrder) && waitOrder !== 0) return waitOrder;
    const hasWaitOrder = Number(b.waiting.length > 0) - Number(a.waiting.length > 0);
    if (hasWaitOrder !== 0) return hasWaitOrder;
    return b.queued.count - a.queued.count;
  });
  const idle = agents.filter((agent) => !isWorking(agent) && !isWaiting(agent));
  return { working, waiting, idle };
}

export interface HeaderCounts {
  /** Runs going now. */
  runs: number;
  /** Runs queued for a free place. */
  queuedRuns: number;
  workingAgents: number;
  /** Tasks waiting for a decision (company-wide). */
  decisions: number;
  /** Agents waiting for a usage limit to reset. */
  limits: number;
}

export function headerCounts(data: Pick<AgentWorkResponse, "agents" | "flow">): HeaderCounts {
  const { running, queued } = runCounts(data.agents);
  return {
    runs: running,
    queuedRuns: queued,
    workingAgents: data.agents.filter((agent) => runningCount(agent.activeRuns) > 0).length,
    decisions: data.flow.waitingDecision.count,
    limits: data.agents.filter((agent) => agent.limitWait).length,
  };
}

/** The header line: "Şu an 3 çalışma sürüyor · 2 ajan çalışıyor · 1 iş karar bekliyor". */
export function summaryLine(counts: HeaderCounts, t: Translate): string {
  const parts = [counts.runs > 0 ? t("agentWork.summary.runs", { count: counts.runs }) : t("agentWork.summary.noRuns")];
  if (counts.workingAgents > 0) parts.push(t("agentWork.summary.agents", { count: counts.workingAgents }));
  if (counts.queuedRuns > 0) parts.push(t("agentWork.summary.queuedRuns", { count: counts.queuedRuns }));
  if (counts.decisions > 0) parts.push(t("agentWork.summary.decisions", { count: counts.decisions }));
  if (counts.limits > 0) parts.push(t("agentWork.summary.limits", { count: counts.limits }));
  return parts.join(" · ");
}

export interface QueueLeader {
  id: string;
  name: string;
  count: number;
}

/** The agents with the longest queues, longest first. */
export function queueLeaders(agents: readonly AgentWorkAgent[], limit = 3): QueueLeader[] {
  return agents
    .filter((agent) => agent.queued.count > 0)
    .sort((a, b) => b.queued.count - a.queued.count || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((agent) => ({ id: agent.id, name: agent.name, count: agent.queued.count }));
}

export interface RailFacts {
  decisions: {
    count: number;
    oldestSince: string | null;
    /** The task of the oldest decision; null when the viewer cannot read it. */
    oldestTask: AgentWorkIssueRef | null;
    /** Who decides the oldest decision; empty when its task is not named. */
    deciders: string[];
  };
  queue: { count: number; leaders: QueueLeader[] };
  review: { count: number; oldestSince: string | null; oldestTask: AgentWorkIssueRef | null };
  limits: { count: number; agents: Array<{ id: string; name: string; resumeAt: string | null }> };
  doneToday: number;
}

/**
 * The listed item that is also the stage's oldest. The stage's age covers
 * every task, also those the viewer cannot read, so the first listed item may
 * be a younger one: then no task is named next to the age.
 */
export function oldestListedItem(stage: Pick<AgentWorkFlowStage, "oldestSince" | "items">): AgentWorkFlowItem | null {
  const first = stage.items[0];
  if (!first?.since || !stage.oldestSince) return null;
  return Date.parse(first.since) === Date.parse(stage.oldestSince) ? first : null;
}

/** "Where are we waiting in the flow?": real numbers from the response, never examples. */
export function railFacts(data: Pick<AgentWorkResponse, "agents" | "flow">): RailFacts {
  const { flow } = data;
  const oldestDecision = oldestListedItem(flow.waitingDecision);
  const limited = data.agents
    .filter((agent) => agent.limitWait)
    .map((agent) => ({ id: agent.id, name: agent.name, resumeAt: agent.limitWait?.resumeAt ?? null }))
    .sort((a, b) => (a.resumeAt ? Date.parse(a.resumeAt) : Infinity) - (b.resumeAt ? Date.parse(b.resumeAt) : Infinity));
  return {
    decisions: {
      count: flow.waitingDecision.count,
      oldestSince: flow.waitingDecision.oldestSince,
      oldestTask: oldestDecision?.issue ?? null,
      deciders: (oldestDecision?.deciders ?? []).map((person) => person.name).filter((name): name is string => Boolean(name)),
    },
    queue: { count: flow.queued.count, leaders: queueLeaders(data.agents) },
    review: {
      count: flow.inReview.count,
      oldestSince: flow.inReview.oldestSince,
      oldestTask: oldestListedItem(flow.inReview)?.issue ?? null,
    },
    limits: { count: limited.length, agents: limited },
    doneToday: flow.doneToday.count,
  };
}

// ---------------------------------------------------------------------------
// Fork (flow-waits): the rooms' unassigned and coordinator-held tasks (plan §7.12)
// ---------------------------------------------------------------------------

/** One rail row of the rooms' waits: the company total, the oldest and the rooms to open. */
export interface FlowWaitFact {
  count: number;
  oldestSince: string | null;
  oldestTask: AgentWorkIssueRef | null;
  /** Rooms with such a task, the longest wait first. */
  rooms: Array<{ key: string; name: string; count: number; href: string }>;
}

function flowWaitFact(list: CompanyFlowWaitList | null | undefined): FlowWaitFact | null {
  if (!list || list.count <= 0) return null;
  return {
    count: list.count,
    oldestSince: list.oldestSince,
    oldestTask: list.oldestTask,
    rooms: list.rooms.map((entry) => ({
      key: entry.room.key,
      name: entry.room.name,
      count: entry.count,
      href: `/rooms/${encodeURIComponent(entry.room.key)}`,
    })),
  };
}

/** The rail's wait rows; null for a list with nothing in it, so the rail stays quiet. */
export function flowWaitFacts(data: Partial<Pick<AgentWorkResponse, "flowWaits">>): {
  unassigned: FlowWaitFact | null;
  coordinator: FlowWaitFact | null;
} {
  return {
    unassigned: flowWaitFact(data.flowWaits?.unassigned),
    coordinator: flowWaitFact(data.flowWaits?.coordinator),
  };
}

/** Agents that get a lane on the timeline: they ran in the window or wait for a limit. */
export function timelineAgents(agents: readonly AgentWorkAgent[]): AgentWorkAgent[] {
  return agents.filter((agent) => agent.timelineRuns.length > 0 || agent.limitWait !== null);
}

const RUN_SOURCES = ["timer", "assignment", "on_demand", "automation"] as const;
export type RunSourceKey = (typeof RUN_SOURCES)[number] | "other";

/** Copy key for how a run started, for runs shown without a task. */
export function runSourceKey(invocationSource: string): RunSourceKey {
  return (RUN_SOURCES as readonly string[]).includes(invocationSource) ? (invocationSource as RunSourceKey) : "other";
}

/** "VPN-12 · Title", or the title alone when the task has no identifier. */
export function issueLabel(issue: AgentWorkIssueRef): string {
  return issue.identifier ? `${issue.identifier} · ${issue.title}` : issue.title;
}

export function issueHref(issue: AgentWorkIssueRef): string {
  return `/issues/${issue.identifier ?? issue.id}`;
}

export function agentHref(agent: { id: string }): string {
  return `/agents/${agent.id}`;
}

export function runHref(agentId: string, runId: string): string {
  return `/agents/${agentId}/runs/${runId}`;
}

/** A flow chip opens its task, or the run itself for a run without a task. */
export function flowItemHref(item: AgentWorkFlowItem): string | null {
  if (item.issue) return issueHref(item.issue);
  if (item.run && item.assigneeAgentId) return runHref(item.assigneeAgentId, item.run.id);
  return null;
}

export function flowItemKey(item: AgentWorkFlowItem): string {
  return item.issue ? `issue:${item.issue.id}` : `run:${item.run?.id ?? ""}`;
}

export interface RunCounts {
  /** Runs going now. */
  running: number;
  /** Runs queued for a free place. */
  queued: number;
}

/** Running and queued runs of the given agents, counted apart like in the page header. */
export function runCounts(agents: readonly AgentWorkAgent[]): RunCounts {
  let running = 0;
  let queued = 0;
  for (const agent of agents) {
    const agentRunning = runningCount(agent.activeRuns);
    running += agentRunning;
    queued += agent.activeRuns.length - agentRunning;
  }
  return { running, queued };
}
