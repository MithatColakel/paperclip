import { describe, expect, it } from "vitest";
import { runningCount, slotMeter } from "./slots";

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
