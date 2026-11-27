import { describe, expect, it } from "vitest";
import { formatClock, formatCount, formatShortDate, formatWhen } from "./format";

const NOW = new Date(2026, 10, 26, 9, 41);
const today = (time: string) => `bugün ${time}`;

describe("permission dates", () => {
  it("shows day and month, and the year only when it is not this year", () => {
    expect(formatShortDate(new Date(2026, 10, 2, 12).toISOString(), "tr", NOW)).toBe("2 Kas");
    expect(formatShortDate(new Date(2026, 10, 2, 12).toISOString(), "en", NOW)).toBe("Nov 2");
    expect(formatShortDate(new Date(2027, 1, 24, 12).toISOString(), "tr", NOW)).toBe("24 Şub 2027");
    expect(formatShortDate(null, "tr", NOW)).toBe("");
    expect(formatShortDate("not a date", "tr", NOW)).toBe("");
  });

  it("says today with the time, otherwise the date and the time", () => {
    const sameDay = new Date(2026, 10, 26, 9, 5).toISOString();
    expect(formatWhen(sameDay, "tr", today, NOW)).toBe(`bugün ${formatClock(sameDay, "tr")}`);
    expect(formatClock(sameDay, "tr")).toBe("09:05");
    const earlier = new Date(2026, 10, 2, 17, 30).toISOString();
    expect(formatWhen(earlier, "tr", today, NOW)).toBe("2 Kas 17:30");
    expect(formatWhen(undefined, "tr", today, NOW)).toBe("");
  });

  it("formats counts for the person's language", () => {
    expect(formatCount(20000, "tr")).toBe("20.000");
    expect(formatCount(20000, "en")).toBe("20,000");
  });
});
