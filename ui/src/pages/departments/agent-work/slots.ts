/**
 * The slot meter of an agent (fork): how many of its "at most N runs at once"
 * places are taken. Only running runs take a place; a queued run waits for one.
 */

export type SlotPill = "used" | "free" | "over";

export interface SlotMeter {
  used: number;
  max: number;
  free: number;
  /** Runs above the limit (the limit was lowered while they ran). */
  over: number;
  full: boolean;
  /** One pill per place, plus one per run above the limit. */
  pills: SlotPill[];
}

export function slotMeter(used: number, max: number): SlotMeter {
  const safeMax = Math.max(1, Math.floor(Number.isFinite(max) ? max : 1));
  const safeUsed = Math.max(0, Math.floor(Number.isFinite(used) ? used : 0));
  const inside = Math.min(safeUsed, safeMax);
  const over = Math.max(0, safeUsed - safeMax);
  const free = safeMax - inside;
  const pills: SlotPill[] = [
    ...Array<SlotPill>(inside).fill("used"),
    ...Array<SlotPill>(free).fill("free"),
    ...Array<SlotPill>(over).fill("over"),
  ];
  return { used: safeUsed, max: safeMax, free, over, full: free === 0, pills };
}

export function runningCount(runs: ReadonlyArray<{ status: string }>): number {
  return runs.filter((run) => run.status === "running").length;
}

/**
 * Fork (chat lane, plan §7.13): an agent's places split by lane, as queue
 * dispatch fills them. A chat-lane run takes a chat slot first; one above the
 * chat slots takes a normal place, so it counts on the normal meter (which
 * therefore never reads above its limit because of chat turns).
 */
export interface LaneSlotUse {
  /** Running normal runs plus chat-lane runs beyond the chat slots. */
  normalUsed: number;
  /** Running chat-lane runs in the chat slots. */
  chatUsed: number;
  /** The agent's chat slots (0 when the lane is off). */
  chatTotal: number;
  /** Show the chat meter: the agent has chat slots, or a chat-lane run is active. */
  showChat: boolean;
}

export function laneSlotUse(agent: {
  activeRuns: ReadonlyArray<{ status: string; lane?: string }>;
  chatLaneSlots?: number;
}): LaneSlotUse {
  const slots = Number(agent.chatLaneSlots);
  const chatTotal = Number.isFinite(slots) ? Math.max(0, Math.floor(slots)) : 0;
  let runningChat = 0;
  let runningNormal = 0;
  let activeChat = 0;
  for (const run of agent.activeRuns) {
    const chat = run.lane === "chat";
    if (chat) activeChat += 1;
    if (run.status !== "running") continue;
    if (chat) runningChat += 1;
    else runningNormal += 1;
  }
  const chatUsed = Math.min(runningChat, chatTotal);
  return {
    normalUsed: runningNormal + (runningChat - chatUsed),
    chatUsed,
    chatTotal,
    showChat: chatTotal > 0 || activeChat > 0,
  };
}
