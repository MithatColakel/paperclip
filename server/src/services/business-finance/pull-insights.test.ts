import { describe, expect, it } from "vitest";
import { addDays, businessInsightReadKey, businessWeekStart } from "@paperclipai/shared";
import { businessInsightPlan, type BusinessInsightPlanInput } from "./pull-insights.js";
import type { BusinessReturnsItem } from "./pull-schedule.js";

// doc/business-finance.md §8.8.8; plan 2026-12-04 §5.6. 3 Dec 2026 is a Thursday: its week starts on Monday 30 Nov.
const AS_OF = "2026-12-03";
const base: BusinessInsightPlanInput = {
  asOfDay: AS_OF,
  countries: [],
  topKeywords: [],
  retentionReadWeeks: new Map(),
  eventDaysRead: new Map(),
  keywordWeeksRead: new Set(),
};
const keys = (items: BusinessReturnsItem[]) => items.map((item) => (item.kind === "insight" ? businessInsightReadKey(item.insight) : item.kind));
const backfills = (items: BusinessReturnsItem[]) => items.filter((item) => item.backfill).map((item) => (item.kind === "insight" ? businessInsightReadKey(item.insight) : ""));

describe("the day's insight reads (businessInsightPlan)", () => {
  it("starts with the daily reads: curves, events of the last week, keyword weeks, then the top keywords' curves", () => {
    const items = businessInsightPlan({ ...base, countries: ["SA", "AE", "AE", "xx", "Q1"], topKeywords: ["2200000001", "bad keyword"] });
    expect(keys(items).slice(0, 18)).toEqual([
      "curves:all::month:2025-01-01:2026-12-03",
      "curves:all::week:2026-06-08:2026-12-03",
      "curves:duration:weekly:month:2025-01-01:2026-12-03",
      "curves:duration:monthly:month:2025-01-01:2026-12-03",
      "curves:duration:annual:month:2025-01-01:2026-12-03",
      "curves:country:AE:month:2025-01-01:2026-12-03",
      "curves:country:SA:month:2025-01-01:2026-12-03",
      "events:grace_period:campaign:2026-11-27:2026-12-03",
      "events:grace_period:country:2026-11-27:2026-12-03",
      "events:grace_period:duration:2026-11-27:2026-12-03",
      "events:billing_issue:campaign:2026-11-27:2026-12-03",
      "events:billing_issue:country:2026-11-27:2026-12-03",
      "events:billing_issue:duration:2026-11-27:2026-12-03",
      "keywords:2026-11-30:2026-12-03",
      "keywords:2026-11-23:2026-11-29",
      "keywords:2026-11-16:2026-11-22",
      "curves:keyword:2200000001:week:2026-09-07:2026-12-03",
      "retention:duration:weekly:paid:2026-12-01:2026-12-03",
    ]);
    expect(businessWeekStart("2026-06-08")).toBe("2026-06-08");
    expect(items.every((item) => item.kind === "insight")).toBe(true);
  });

  it("reads each retained plan type's last twelve cohort months once a week", () => {
    const items = businessInsightPlan(base);
    const retention = keys(items).filter((key) => key.startsWith("retention:"));
    expect(retention).toHaveLength(24);
    expect(retention.slice(0, 3)).toEqual([
      "retention:duration:weekly:paid:2026-12-01:2026-12-03",
      "retention:duration:weekly:paid:2026-11-01:2026-11-30",
      "retention:duration:weekly:paid:2026-10-01:2026-10-31",
    ]);
    expect(retention[11]).toBe("retention:duration:weekly:paid:2026-01-01:2026-01-31");
    expect(retention[12]).toBe("retention:duration:monthly:paid:2026-12-01:2026-12-03");

    // A month read this week (Monday 30 Nov or later) waits for next Monday; one read last week is due again.
    const read = businessInsightPlan({
      ...base,
      retentionReadWeeks: new Map([["weekly:2026-11-01", "2026-11-30"], ["weekly:2026-10-01", "2026-11-23"]]),
    });
    const due = keys(read).filter((key) => key.startsWith("retention:duration:weekly"));
    expect(due).toHaveLength(11);
    expect(due).not.toContain("retention:duration:weekly:paid:2026-11-01:2026-11-30");
    expect(due).toContain("retention:duration:weekly:paid:2026-10-01:2026-10-31");
  });

  it("reads the older event days and keyword weeks once, only where no total row is on record", () => {
    const fresh = businessInsightPlan(base);
    expect(backfills(fresh).filter((key) => key.startsWith("events:grace_period:campaign"))).toEqual([
      "events:grace_period:campaign:2026-10-27:2026-11-26",
      "events:grace_period:campaign:2026-09-26:2026-10-26",
      "events:grace_period:campaign:2026-08-26:2026-09-25",
      "events:grace_period:campaign:2026-08-06:2026-08-25",
    ]);
    expect(backfills(fresh).filter((key) => key.startsWith("keywords:"))).toHaveLength(10);
    expect(backfills(fresh).filter((key) => key.startsWith("keywords:"))[0]).toBe("keywords:2026-11-09:2026-11-15");

    const days = new Set<string>();
    for (let day = "2026-08-06"; day <= "2026-11-26"; day = addDays(day, 1)) if (day !== "2026-09-30") days.add(day);
    const weeks = new Set<string>();
    for (let week = "2026-09-07"; week <= "2026-11-09"; week = addDays(week, 7)) weeks.add(week);
    const read = businessInsightPlan({ ...base, eventDaysRead: new Map([["grace_period:campaign", days]]), keywordWeeksRead: weeks });
    // Only the range with the one missing day is read again; every keyword week is on record.
    expect(backfills(read).filter((key) => key.startsWith("events:grace_period:campaign"))).toEqual(["events:grace_period:campaign:2026-09-26:2026-10-26"]);
    expect(backfills(read).filter((key) => key.startsWith("keywords:"))).toEqual([]);
    // The daily reads stay whatever is on record.
    expect(keys(read)).toContain("events:grace_period:campaign:2026-11-27:2026-12-03");
  });

  it("gives at most twelve countries and six keywords their own reads", () => {
    const countries = ["AE", "SA", "QA", "KW", "JO", "JP", "BH", "OM", "EG", "TR", "DE", "FR", "GB", "US"];
    const keywords = ["2200000001", "2200000002", "2200000003", "2200000004", "2200000005", "2200000006", "2200000007"];
    const items = businessInsightPlan({ ...base, countries, topKeywords: keywords });
    expect(keys(items).filter((key) => key.startsWith("curves:country"))).toHaveLength(12);
    expect(keys(items).filter((key) => key.startsWith("curves:keyword"))).toHaveLength(6);
    expect(keys(items).filter((key) => key.startsWith("curves:keyword"))[0]).toBe("curves:keyword:2200000001:week:2026-09-07:2026-12-03");
  });
});
