import type { AgentLifecycleState } from "@paperclipai/shared";

export type LifecycleCommand = "reconcile" | "approve" | "reject" | "pause" | "resume" | "terminate" | "complete" | "retry";
export class AgentLifecycleConflict extends Error {
  constructor(message: string) { super(message); this.name = "AgentLifecycleConflict"; }
}

export function canConfigureAgentConnection(agent: { lifecycleState: string; status: string }): boolean {
  return agent.lifecycleState === "preparing" || agent.lifecycleState === "verifying"
    || (agent.lifecycleState === "ready" && !["paused", "terminated", "pending_approval"].includes(agent.status));
}

export function isAgentAwaitingSetup(agent: { lifecycleState: string; lifecycleHolds: readonly string[] }): boolean {
  return ["preparing", "verifying", "resuming"].includes(agent.lifecycleState) && agent.lifecycleHolds.length === 0;
}

export function transition(state: AgentLifecycleState, command: LifecycleCommand,
  resumeState: "preparing" | "verifying" | "ready" = "ready"): AgentLifecycleState {
  if (command === "retry") {
    if (["preparing", "verifying", "pausing", "resuming", "terminating", "cleaning_up"].includes(state)) return state;
  } else if (command === "terminate") {
    if (["terminated", "rejected", "terminating", "cleaning_up"].includes(state)) return state;
    return "terminating";
  } else if (command === "approve") {
    if (state === "pending_approval") return "preparing";
  } else if (command === "reject") {
    if (state === "pending_approval") return "rejected";
    if (state === "rejected") return state;
  } else if (command === "pause") {
    if (state === "paused" || state === "pausing") return state;
    if (["ready", "preparing", "verifying", "resuming"].includes(state)) return "pausing";
  } else if (command === "resume") {
    if (state === "ready" || state === "resuming") return state;
    if (state === "paused") return "resuming";
  } else if (command === "complete") {
    switch (state) {
      case "preparing": return "verifying";
      case "verifying": return "ready";
      case "pausing": return "paused";
      case "resuming": return resumeState;
      case "terminating": return "cleaning_up";
      case "cleaning_up": return "terminated";
    }
  }
  throw new AgentLifecycleConflict(`Cannot ${command} an agent in state ${state}`);
}

export function compatibilityStatus(state: AgentLifecycleState, executionStatus = "idle"): string {
  if (state === "ready") return ["active", "idle", "running", "error"].includes(executionStatus) ? executionStatus : "idle";
  if (state === "pending_approval") return "pending_approval";
  if (["terminating", "cleaning_up", "terminated", "rejected"].includes(state)) return "terminated";
  return "paused";
}

/**
 * Fork: when a lifecycle step runs again. A step that only waits (a plugin or
 * a stop that is not done yet) is tried again after 2 s, as before. A failed
 * setup step (`preparing`, `verifying`, `resuming`) is tried again after 1
 * minute, then 2, 4, 8 … up to 6 hours, counted per operation. Before this,
 * every failure was retried after 60 s for as long as it failed: an agent
 * whose check could not pass ran it about 1,400 times a day on its execution
 * device. A failed stop step (`pausing`, `terminating`, `cleaning_up`) keeps
 * the 60 s retry: a stop must finish soon after its cause is repaired.
 */
export const LIFECYCLE_RETRY = {
  pendingMs: 2_000,
  failureBaseMs: 60_000,
  failureMaxMs: 6 * 60 * 60_000,
} as const;

/** Whether a failure in this state counts toward the back-off. */
export function lifecycleFailureBacksOff(state: AgentLifecycleState): boolean {
  return state === "preparing" || state === "verifying" || state === "resuming";
}

/** The delay after the `failures`-th failed setup attempt in a row (1 = the first failure). */
export function lifecycleRetryDelayMs(failures: number): number {
  const count = Number.isFinite(failures) ? Math.max(1, Math.trunc(failures)) : 1;
  // 2^9 minutes is already past the cap; a larger exponent would only overflow.
  const exponent = Math.min(count - 1, 9);
  return Math.min(LIFECYCLE_RETRY.failureBaseMs * 2 ** exponent, LIFECYCLE_RETRY.failureMaxMs);
}

export function isLifecycleWorkPending(state: AgentLifecycleState): boolean {
  return ["preparing", "verifying", "pausing", "resuming", "terminating", "cleaning_up"].includes(state);
}

export function assertAgentPurgeAllowed(agent: { lifecycleState: string }) {
  if (!["terminated", "rejected"].includes(agent.lifecycleState)) {
    throw new AgentLifecycleConflict("Complete termination before deleting the agent");
  }
}
