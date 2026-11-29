import { describe, expect, it } from "vitest";
import {
  addDays, asOfDay, businessAddMonths, businessDayStartUtc, businessDaysInMonth, businessMonthDays,
  businessMonthLastDay, businessMonthOfDay, businessMonthProgress, businessMonthReadWindow, dayDiff, isBusinessDay,
  isBusinessMonth, isBusinessTimeZone, isCurrentBusinessMonth, localDay, monthWindow,
} from "../business-finance.js";
import { AS_OF, MONTH } from "./test-fixtures.js";

describe("business finance days and time zones", () => {
  it("validates and moves calendar days and months", () => {
    expect(isBusinessDay("2026-02-29")).toBe(false);
    expect(isBusinessDay("2028-02-29")).toBe(true);
    expect(isBusinessDay("2026-13-01")).toBe(false);
    expect(isBusinessDay("2026-11-31")).toBe(false);
    expect(isBusinessDay(20261127)).toBe(false);
    expect(isBusinessMonth("2026-11")).toBe(true);
    expect(isBusinessMonth("2026-00")).toBe(false);
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(() => addDays("2026-11-31", 1)).toThrow();
    expect(dayDiff("2027-01-18", "2026-11-19")).toBe(60);
    expect(dayDiff("2026-11-27", "2026-11-27")).toBe(0);
    expect(businessDaysInMonth("2028-02")).toBe(29);
    expect(businessAddMonths("2026-11", -5)).toBe("2026-06");
    expect(businessAddMonths("2026-11", 2)).toBe("2027-01");
    expect(businessAddMonths("2026-01", -1)).toBe("2025-12");
    expect(businessMonthOfDay("2026-11-27")).toBe("2026-11");
    expect(businessMonthLastDay("2026-02")).toBe("2026-02-28");
    expect(isCurrentBusinessMonth("2026-11", "2026-11-27")).toBe(true);
    expect(isCurrentBusinessMonth("2026-11", "2026-11-30")).toBe(false);
  });

  it("finds local days and asOfDay in Istanbul and New York", () => {
    expect(localDay(Date.parse("2026-11-27T20:59:00Z"), "Europe/Istanbul")).toBe("2026-11-27");
    expect(localDay(new Date("2026-11-27T21:30:00Z"), "Europe/Istanbul")).toBe("2026-11-28");
    expect(asOfDay(new Date("2026-11-28T09:00:00Z"), "Europe/Istanbul")).toBe("2026-11-27");
    expect(asOfDay(new Date("2026-11-28T03:00:00Z"), "America/New_York")).toBe("2026-11-26");
    expect(() => localDay(new Date(), "Mars/Olympus")).toThrow(RangeError);
    expect(isBusinessTimeZone("Europe/Istanbul")).toBe(true);
    expect(isBusinessTimeZone("Mars/Olympus")).toBe(false);
    expect(isBusinessTimeZone("")).toBe(false);
  });

  it("builds DST-safe month windows", () => {
    const istanbul = monthWindow("2026-11", "Europe/Istanbul");
    expect(istanbul).toMatchObject({ firstDay: "2026-11-01", lastDay: "2026-11-30", daysInMonth: 30 });
    expect(istanbul.startUtc.toISOString()).toBe("2026-10-31T21:00:00.000Z");
    expect(istanbul.endUtc.toISOString()).toBe("2026-11-30T21:00:00.000Z");
    const march = monthWindow("2026-03", "America/New_York");
    expect(march.startUtc.toISOString()).toBe("2026-03-01T05:00:00.000Z");
    expect(march.endUtc.toISOString()).toBe("2026-04-01T04:00:00.000Z");
    const november = monthWindow("2026-11", "America/New_York");
    expect(november.startUtc.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(november.endUtc.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    // Midnight did not exist on 4 Nov 2018 in São Paulo: the day started at 01:00 local.
    expect(businessDayStartUtc("2018-11-04", "America/Sao_Paulo").toISOString()).toBe("2018-11-04T03:00:00.000Z");
  });

  it("ends the current month's reading window at local midnight after asOfDay", () => {
    const current = businessMonthReadWindow("2026-11", "2026-11-27", "Europe/Istanbul");
    expect(current).toMatchObject({ throughDay: "2026-11-27", daysCovered: 27, partial: true });
    expect(current.endUtc.toISOString()).toBe("2026-11-27T21:00:00.000Z");
    const past = businessMonthReadWindow("2026-10", "2026-11-27", "Europe/Istanbul");
    expect(past).toMatchObject({ throughDay: "2026-10-31", daysCovered: 31, partial: false });
    expect(past.endUtc.toISOString()).toBe("2026-10-31T21:00:00.000Z");
    const future = businessMonthReadWindow("2026-12", "2026-11-27", "Europe/Istanbul");
    expect(future).toMatchObject({ throughDay: null, daysCovered: 0, partial: false });
    expect(future.endUtc.toISOString()).toBe(future.startUtc.toISOString());
    expect(businessMonthDays("2026-11", "2026-10-31").throughDay).toBeNull();
    expect(businessMonthProgress(MONTH, AS_OF)).toEqual({ daysInMonth: 30, daysElapsed: 27, monthElapsedPercent: "90" });
  });
});
