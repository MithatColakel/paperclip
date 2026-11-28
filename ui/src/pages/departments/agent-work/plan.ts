/**
 * The estimated next work of an agent on today's timeline (fork, UX fixes of
 * 2026-11-27 §D). Pure: the server sends the agent's next work in order (its
 * queued runs, then its open tasks by priority) and how long one of its runs
 * takes; this lays the work out from now on the agent's places. Every time
 * here is an estimate and the page labels it "tahmini".
 */
import type { AgentWorkAgent, AgentWorkPlanItem } from "@paperclipai/shared";
import { HOUR_MS } from "./time";

/** The timeline shows planned work at most this far after now. */
export const PLAN_HORIZON_MS = 6 * HOUR_MS;

/** Agent statuses that cannot start a run: their work gets no planned times. */
const NOT_RUNNABLE_STATUSES = ["paused", "error", "pending_approval", "terminated"];

export interface PlannedWork {
  item: AgentWorkPlanItem;
  /** Estimated start and end (ms). */
  start: number;
  end: number;
}

export type PlanState =
  /** The work is laid out from now (or from when the limit opens). */
  | "planned"
  /** Nothing waits for the agent. */
  | "empty"
  /** The agent cannot run (paused, error, waiting for approval): no times are guessed. */
  | "not_runnable"
  /** Its account limit has no known opening time: no times are guessed. */
  | "limit_unknown";

export interface AgentPlan {
  state: PlanState;
  items: PlannedWork[];
}

/** The index of the place that frees first. */
function firstFree(free: readonly number[]): number {
  let index = 0;
  for (let place = 1; place < free.length; place += 1) {
    if (free[place]! < free[index]!) index = place;
  }
  return index;
}

/**
 * When each of `slots` places frees, given the estimated ends of the runs on
 * them: with more runs than places, a place frees only when the run before
 * the last `slots` ends; an empty place is free at `earliest`.
 */
function freeTimes(ends: number[], slots: number, earliest: number): number[] {
  const sorted = [...ends].sort((a, b) => a - b);
  const free = sorted.length > slots ? sorted.slice(sorted.length - slots) : sorted;
  while (free.length < slots) free.push(earliest);
  return free;
}

/**
 * Lays the agent's next work out on its places ("at most N runs at once"):
 * each item takes the place that frees first and lasts one estimated run. A
 * running run frees its place at its estimated end (its start plus one run),
 * or now when it has already run longer; when the agent runs more than its
 * limit, a place frees only once enough runs ended. A usage limit holds every
 * start until it opens. Chat turns use the chat slots first, as dispatch
 * fills them: a running one in a chat slot takes no normal place, and a
 * queued one starts on a chat slot when that frees no later than a normal
 * place.
 */
export function planAgentWork(
  agent: Pick<AgentWorkAgent, "status" | "maxConcurrentRuns" | "activeRuns" | "plan" | "estimate" | "limitWait" | "chatLaneSlots">,
  now: number,
): AgentPlan {
  if (agent.plan.length === 0) return { state: "empty", items: [] };
  if (NOT_RUNNABLE_STATUSES.includes(agent.status)) return { state: "not_runnable", items: [] };
  let earliest = now;
  if (agent.limitWait) {
    const opens = agent.limitWait.resumeAt ? Date.parse(agent.limitWait.resumeAt) : Number.NaN;
    if (!Number.isFinite(opens)) return { state: "limit_unknown", items: [] };
    earliest = Math.max(now, opens);
  }
  const length = Math.max(60_000, Number.isFinite(agent.estimate.runMs) ? agent.estimate.runMs : 0);
  const places = Math.max(1, Math.floor(Number.isFinite(agent.maxConcurrentRuns) ? agent.maxConcurrentRuns : 1));
  const chatSlots = Math.max(0, Math.floor(Number(agent.chatLaneSlots) || 0));

  // Running runs: chat turns fill the chat slots first, every other run takes a normal place.
  const estimatedEnd = (run: { startedAt: string | null }) => {
    const started = run.startedAt ? Date.parse(run.startedAt) : Number.NaN;
    return Math.max(earliest, Number.isFinite(started) ? started + length : earliest);
  };
  const chatEnds: number[] = [];
  const normalEnds: number[] = [];
  for (const run of agent.activeRuns) {
    if (run.status !== "running") continue;
    if (run.lane === "chat" && chatEnds.length < chatSlots) chatEnds.push(estimatedEnd(run));
    else normalEnds.push(estimatedEnd(run));
  }
  const normalFree = freeTimes(normalEnds, places, earliest);
  const chatFree = freeTimes(chatEnds, chatSlots, earliest);

  const items = agent.plan.map((item) => {
    const normal = firstFree(normalFree);
    let free = normalFree;
    let index = normal;
    // A chat turn takes a chat slot when one frees no later than a normal place (dispatch prefers the chat slot).
    if (item.lane === "chat" && chatFree.length > 0) {
      const chat = firstFree(chatFree);
      if (chatFree[chat]! <= normalFree[normal]!) {
        free = chatFree;
        index = chat;
      }
    }
    const start = free[index]!;
    const end = start + length;
    free[index] = end;
    return { item, start, end };
  });
  return { state: "planned", items };
}

/**
 * Next work the server counted but did not list (its open tasks beyond the
 * plan's limit, or tasks the viewer may not read): it comes after everything
 * listed, so the timeline adds it to the "+N more" note. Zero without a plan.
 */
export function unlistedPlanCount(agent: Pick<AgentWorkAgent, "plan" | "planTotal">, plan: Pick<AgentPlan, "state">): number {
  if (plan.state !== "planned") return 0;
  const total = Number.isFinite(agent.planTotal) ? agent.planTotal : agent.plan.length;
  return Math.max(0, total - agent.plan.length);
}

/** The latest planned end inside the horizon; null when nothing is planned. */
export function planReach(plans: ReadonlyArray<AgentPlan>, now: number): number | null {
  let reach: number | null = null;
  for (const plan of plans) {
    for (const work of plan.items) {
      const end = Math.min(work.end, now + PLAN_HORIZON_MS);
      if (reach === null || end > reach) reach = end;
    }
  }
  return reach;
}

/** Planned work that starts inside the axis, and how many start after it. */
export function splitByAxisEnd(items: readonly PlannedWork[], axisEnd: number): { shown: PlannedWork[]; later: number } {
  const shown = items.filter((work) => work.start < axisEnd);
  return { shown, later: items.length - shown.length };
}
