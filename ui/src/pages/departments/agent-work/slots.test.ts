import { describe, expect, it } from "vitest";
import { laneSlotUse, runningCount, slotMeter } from "./slots";

describe("slotMeter", () => {
  it("fills one pill per running run and leaves the rest free", () => {
    expect(slotMeter(1, 2)).toEqual({ used: 1, max: 2, free: 1, over: 0, full: false, pills: ["used", "free"] });
    expect(slotMeter(0, 1)).toEqual({ used: 0, max: 1, free: 1, over: 0, full: false, pills: ["free"] });
  });

  it("is full when every place is taken", () => {
    expect(slotMeter(2, 2)).toMatchObject({ free: 0, over: 0, full: true, pills: ["used", "used"] });
  });

  it("shows runs above a lowered limit as extra pills", () => {
    expect(slotMeter(3, 2)).toEqual({ used: 3, max: 2, free: 0, over: 1, full: true, pills: ["used", "used", "over"] });
  });

  it("keeps at least one place and ignores broken numbers", () => {
    expect(slotMeter(0, 0)).toMatchObject({ max: 1, pills: ["free"] });
    expect(slotMeter(Number.NaN, 2.9)).toMatchObject({ used: 0, max: 2, pills: ["free", "free"] });
    expect(slotMeter(-1, 1)).toMatchObject({ used: 0, free: 1 });
  });
});

describe("runningCount", () => {
  it("counts only running runs; a queued run waits for a place", () => {
    expect(runningCount([{ status: "running" }, { status: "queued" }, { status: "running" }])).toBe(2);
    expect(runningCount([])).toBe(0);
  });
});

// Fork (chat lane, plan §7.13): the normal meter and the chat meter.
describe("laneSlotUse", () => {
  const run = (status: "running" | "queued", lane: "chat" | "normal") => ({ status, lane });

  it("keeps chat turns in the chat slots off the normal meter", () => {
    const use = laneSlotUse({
      chatLaneSlots: 1,
      activeRuns: [run("running", "normal"), run("running", "normal"), run("running", "normal"), run("running", "chat")],
    });
    // Three normal places of three and the chat slot: never "4/3".
    expect(use).toEqual({ normalUsed: 3, chatUsed: 1, chatTotal: 1, showChat: true });
    expect(slotMeter(use.normalUsed, 3)).toMatchObject({ used: 3, over: 0, full: true });
  });

  it("counts chat turns beyond the chat slots on the normal meter", () => {
    expect(laneSlotUse({ chatLaneSlots: 1, activeRuns: [run("running", "chat"), run("running", "chat"), run("running", "normal")] }))
      .toEqual({ normalUsed: 2, chatUsed: 1, chatTotal: 1, showChat: true });
    // Override 0: a chat turn goes first but uses a normal place.
    expect(laneSlotUse({ chatLaneSlots: 0, activeRuns: [run("running", "chat")] }))
      .toEqual({ normalUsed: 1, chatUsed: 0, chatTotal: 0, showChat: true });
  });

  it("shows the chat meter only with chat slots or an active chat turn", () => {
    expect(laneSlotUse({ chatLaneSlots: 2, activeRuns: [] })).toEqual({ normalUsed: 0, chatUsed: 0, chatTotal: 2, showChat: true });
    expect(laneSlotUse({ chatLaneSlots: 0, activeRuns: [run("running", "normal")] }).showChat).toBe(false);
    // A queued chat turn takes no place yet, but the meter shows that one waits.
    expect(laneSlotUse({ chatLaneSlots: 0, activeRuns: [run("queued", "chat")] })).toEqual({ normalUsed: 0, chatUsed: 0, chatTotal: 0, showChat: true });
  });

  it("reads runs from before the lane existed as normal and a broken slot count as none", () => {
    expect(laneSlotUse({ activeRuns: [{ status: "running" }] })).toEqual({ normalUsed: 1, chatUsed: 0, chatTotal: 0, showChat: false });
    expect(laneSlotUse({ chatLaneSlots: Number.NaN, activeRuns: [] }).chatTotal).toBe(0);
  });
});
