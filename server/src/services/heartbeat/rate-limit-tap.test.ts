import { describe, expect, it, vi } from "vitest";
import { createClaudeRateLimitTap } from "./rate-limit-tap.js";

const event = (usedPercent: number, status = "allowed") => JSON.stringify({
  type: "rate_limit_event",
  rate_limit_info: { status, rateLimitType: "seven_day", utilization: usedPercent / 100, resetsAt: 1_800_000_000 },
});

describe("Claude usage tap (fork, 2026-12-02)", () => {
  it("reads a usage line split across chunks and saves the reading", async () => {
    const save = vi.fn(async (_reading: unknown) => undefined);
    const tap = createClaudeRateLimitTap({ save, now: () => 0 });
    const line = `${event(42)}\n`;
    tap.observe(`{"type":"assistant","message":"hello"}\n${line.slice(0, 30)}`);
    expect(save).not.toHaveBeenCalled();
    tap.observe(line.slice(30));
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toMatchObject({ status: "allowed", windows: [expect.objectContaining({ id: "seven_day" })] });
    expect(tap.current()?.windows[0]?.usedPercent).toBeGreaterThan(0);
  });

  it("spaces saves out and skips an unchanged reading", async () => {
    let clock = 0;
    const save = vi.fn(async () => undefined);
    const tap = createClaudeRateLimitTap({ save, now: () => clock, minSaveIntervalMs: 30_000 });
    tap.observe(`${event(40)}\n`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    tap.observe(`${event(41)}\n`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(save).toHaveBeenCalledTimes(1);
    clock = 31_000;
    tap.observe(`{"type":"assistant"}\n`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(save).toHaveBeenCalledTimes(2);
    clock = 70_000;
    tap.observe(`{"type":"assistant"}\n`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("ignores other lines, bad JSON and a failing save without throwing", async () => {
    const save = vi.fn(async () => {
      throw new Error("db down");
    });
    const tap = createClaudeRateLimitTap({ save, now: () => 0 });
    expect(() => tap.observe("not json mentioning rate_limit_event\n")).not.toThrow();
    expect(() => tap.observe(`${JSON.stringify({ type: "assistant", text: "rate_limit_event" })}\n`)).not.toThrow();
    expect(tap.current()).toBeNull();
    expect(() => tap.observe(`${event(50)}\n`)).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(save).toHaveBeenCalledTimes(1);
  });
});
