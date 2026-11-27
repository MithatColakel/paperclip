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
