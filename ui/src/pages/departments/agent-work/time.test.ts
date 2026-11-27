import { describe, expect, it } from "vitest";
import { i18n } from "../../../i18n";
import {
  durationParts,
  elapsedSince,
  formatClock,
  formatDayTime,
  formatDuration,
  HOUR_MS,
  localDayKey,
  localDayStart,
  localeOf,
  MINUTE_MS,
  type Translate,
} from "./time";

function translator(language: "tr" | "en"): Translate {
  const fixed = i18n.getFixedT(language, "fork");
  return (key, options) => String(fixed(key, options ?? {}));
}

describe("durationParts", () => {
  it("splits a duration into whole days, hours and minutes", () => {
    expect(durationParts(45 * MINUTE_MS)).toEqual({ days: 0, hours: 0, minutes: 45 });
    expect(durationParts(2 * HOUR_MS + 10 * MINUTE_MS + 59_000)).toEqual({ days: 0, hours: 2, minutes: 10 });
    expect(durationParts(27 * HOUR_MS)).toEqual({ days: 1, hours: 3, minutes: 0 });
  });

  it("treats negative or broken durations as zero", () => {
    expect(durationParts(-5 * MINUTE_MS)).toEqual({ days: 0, hours: 0, minutes: 0 });
    expect(durationParts(Number.NaN)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});

describe("formatDuration", () => {
  it("writes short Turkish durations with at most two units", () => {
    const t = translator("tr");
    expect(formatDuration(30_000, t)).toBe("1 dakikadan az");
    expect(formatDuration(45 * MINUTE_MS, t)).toBe("45 dk");
    expect(formatDuration(2 * HOUR_MS, t)).toBe("2 sa");
    expect(formatDuration(2 * HOUR_MS + 10 * MINUTE_MS, t)).toBe("2 sa 10 dk");
    expect(formatDuration(24 * HOUR_MS, t)).toBe("1 gün");
    expect(formatDuration(27 * HOUR_MS + 30 * MINUTE_MS, t)).toBe("1 gün 3 sa");
  });

  it("has natural English forms", () => {
    const t = translator("en");
    expect(formatDuration(45 * MINUTE_MS, t)).toBe("45 min");
    expect(formatDuration(2 * HOUR_MS + 10 * MINUTE_MS, t)).toBe("2 h 10 min");
    expect(formatDuration(3 * 24 * HOUR_MS, t)).toBe("3 d");
  });
});

describe("clock and day helpers", () => {
  it("measures time since an ISO moment, never negative", () => {
    const now = Date.parse("2026-11-26T09:40:00Z");
    expect(elapsedSince("2026-11-26T09:25:00Z", now)).toBe(15 * MINUTE_MS);
    expect(elapsedSince("2026-11-26T10:00:00Z", now)).toBe(0);
    expect(elapsedSince(null, now)).toBe(0);
    expect(elapsedSince("not a date", now)).toBe(0);
  });

  it("formats the clock in the viewer's language", () => {
    const morning = new Date(2026, 10, 26, 9, 25);
    expect(localeOf("tr")).toBe("tr-TR");
    expect(localeOf("en")).toBe("en-US");
    expect(formatClock(morning, "tr")).toBe("09:25");
    expect(formatClock(morning, "en")).toMatch(/^09:25\sAM$/);
  });

  it("adds the day only when the moment is not today", () => {
    const now = new Date(2026, 10, 26, 12, 0).getTime();
    expect(formatDayTime(new Date(2026, 10, 26, 9, 5), "tr", now)).toBe("09:05");
    expect(formatDayTime(new Date(2026, 10, 27, 9, 0), "tr", now)).toBe("27 Kas 09:00");
  });

  it("finds the local midnight and day key", () => {
    const now = new Date(2026, 10, 26, 0, 30).getTime();
    expect(localDayStart(now).getTime()).toBe(new Date(2026, 10, 26, 0, 0).getTime());
    expect(localDayKey(now)).toBe("2026-11-26");
    expect(localDayKey(new Date(2026, 0, 5, 23, 59).getTime())).toBe("2026-01-05");
  });
});
