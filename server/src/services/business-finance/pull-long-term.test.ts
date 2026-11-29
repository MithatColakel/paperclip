import { describe, expect, it } from "vitest";
import {
  BUSINESS_LONG_TERM_APP_KEY,
  BUSINESS_LONG_TERM_COHORT_AGES,
  BUSINESS_LONG_TERM_FLOOR_MARGIN_DAYS,
  businessLongTermFloor,
  businessLongTermHeldKey,
  businessLongTermReturnsPlan,
  type BusinessLongTermHeld,
} from "./pull-long-term.js";
import { businessReturnsItemKey, businessReturnsItemReadAfter, type BusinessReturnsCampaign, type BusinessReturnsItem } from "./pull-schedule.js";

// Fork (finance, phase 3): the long-term cohort reads of a claim (doc/business-finance.md §6.5, §8.8.2, §13.3 item 27).
// Synthetic campaigns and days only; no database and no Adapty.
const AS_OF = "2026-11-27"; // install days up to 2026-07-30 are 120 days old
const FLOOR = "2025-10-25"; // the writer's oldest day (2025-10-23) plus the margin
const C1: BusinessReturnsCampaign = { campaignId: "c1", key: "1500000001", firstSeenDay: "2025-06-01", lastSeenDay: AS_OF };
const C2: BusinessReturnsCampaign = { campaignId: "c2", key: "1500000002", firstSeenDay: "2026-05-10", lastSeenDay: "2026-06-20" };

const label = (item: BusinessReturnsItem) =>
  item.kind === "cohort" ? `${item.campaignKey ?? "app"} ${item.installFrom}..${item.installTo}` : businessReturnsItemKey(item);

/** `held` from `[owner, month, age, days, readAt?]` entries. */
function held(entries: Array<[string, string, number, number, number?]>): Map<string, BusinessLongTermHeld> {
  return new Map(entries.map(([owner, month, age, days, readAt]) => [businessLongTermHeldKey(owner, month, age), { days, readAt: readAt ?? 1 }]));
}
/** Every age a chunk ending on `to` has reached by `asOfDay`, fully held. */
function complete(owner: string, month: string, days: number, ages: number[], readAt = 1): Array<[string, string, number, number, number]> {
  return ages.map((age) => [owner, month, age, days, readAt]);
}

describe("long-term reads of a day (businessLongTermReturnsPlan)", () => {
  it("reads each month at least 120 days old, the app's chunk first, then each campaign's seen days, at 60 to 365 days", () => {
    const items = businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: FLOOR, campaigns: [C2, C1], held: new Map(), requests: [] });
    // July 2026 is not in: its last day (31 Jul) turns 120 days old on 28 Nov.
    expect(items.slice(0, 6).map(label)).toEqual([
      "app 2026-06-01..2026-06-30",
      "1500000001 2026-06-01..2026-06-30",
      "1500000002 2026-06-01..2026-06-20",
      "app 2026-05-01..2026-05-31",
      "1500000001 2026-05-01..2026-05-31",
      "1500000002 2026-05-10..2026-05-31",
    ]);
    // Back to the floor's month, whose chunk starts at the floor (never a day the batch writer would refuse).
    expect(items.slice(-2).map(label)).toEqual(["app 2025-10-25..2025-10-31", "1500000001 2025-10-25..2025-10-31"]);
    expect(items).toHaveLength(2 * 9 + 2);
    for (const item of items) {
      expect(item).toMatchObject({ kind: "cohort", backfill: true, ages: [60, 120, 180, 270, 365] });
      if (item.kind === "cohort") expect(item.installFrom >= FLOOR && item.installTo <= "2026-07-30").toBe(true);
    }
    // A long read's key never equals a phase-2 cohort read's, and the app's has no campaign.
    expect(items.map(businessReturnsItemKey).slice(0, 2)).toEqual(["app:2026-06-01:2026-06-30", "cohort:1500000001:2026-06-01:2026-06-30:long"]);
    expect(BUSINESS_LONG_TERM_COHORT_AGES).toEqual([60, 120, 180, 270, 365]);
  });

  it("takes a month in once its last day is 120 days old", () => {
    const items = businessLongTermReturnsPlan({ asOfDay: "2026-11-28", floor: FLOOR, campaigns: [C1], held: new Map(), requests: [] });
    expect(items.slice(0, 2).map(label)).toEqual(["app 2026-07-01..2026-07-31", "1500000001 2026-07-01..2026-07-31"]);
  });

  it("reads a held month again only when its last day reaches the next age (finality: once per age)", () => {
    // June 2026 holds every final 60- and 120-day row (180 days come on 27 Dec): nothing to read.
    const juneHeld = held([
      ...complete(BUSINESS_LONG_TERM_APP_KEY, "2026-06", 30, [60, 120]),
      ...complete("c1", "2026-06", 30, [60, 120]),
    ]);
    const today = businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: FLOOR, campaigns: [C1], held: juneHeld, requests: [] });
    expect(today.map(label)).not.toContain("1500000001 2026-06-01..2026-06-30");
    expect(today.map(label)).not.toContain("app 2026-06-01..2026-06-30");
    // On 10 Dec the month's first days are 180 days old but its last day is not: no read yet (one read per age, when the
    // whole month has reached it, not one a day).
    const midway = businessLongTermReturnsPlan({ asOfDay: "2026-12-10", floor: FLOOR, campaigns: [C1], held: juneHeld, requests: [] });
    expect(midway.map(label)).not.toContain("1500000001 2026-06-01..2026-06-30");
    expect(midway.map(label)).not.toContain("app 2026-06-01..2026-06-30");
    // On 27 Dec the month's last day is 180 days old: the month is read once more for its 180-day values.
    const later = businessLongTermReturnsPlan({ asOfDay: "2026-12-27", floor: FLOOR, campaigns: [C1], held: juneHeld, requests: [] });
    expect(later.map(label)).toEqual(expect.arrayContaining(["app 2026-06-01..2026-06-30", "1500000001 2026-06-01..2026-06-30"]));
    // A day of the month still without its final row (Adapty kept it open, or it was never read) brings the month back.
    const gap = held([...complete("c1", "2026-06", 30, [60]), ["c1", "2026-06", 120, 29, 1]]);
    expect(businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: FLOOR, campaigns: [C1], held: gap, requests: [] }).map(label))
      .toContain("1500000001 2026-06-01..2026-06-30");
    // A stopped campaign's chunk counts only its seen days (1–20 Jun).
    const c2Held = held(complete("c2", "2026-06", 20, [60, 120]));
    expect(businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: FLOOR, campaigns: [C2], held: c2Held, requests: [] }).map(label))
      .not.toContain("1500000002 2026-06-01..2026-06-20");
  });

  it("reads a month again after an owner's re-pull that reaches its rows (a re-pull from F reaches age-A rows from F − A)", () => {
    const readAt = Date.parse("2026-11-20T05:00:00Z");
    const juneHeld = held([...complete("c1", "2026-06", 30, [60, 120], readAt), ...complete(BUSINESS_LONG_TERM_APP_KEY, "2026-06", 30, [60, 120], readAt)]);
    const plan = (from: string, at: string) =>
      businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: FLOOR, campaigns: [C1], held: juneHeld, requests: [{ from, at: new Date(at) }] }).map(label);
    // From 1 Aug: the 60-day values of install days from 2 Jun changed, so June is read again.
    expect(plan("2026-08-01", "2026-11-25T08:00:00Z")).toContain("1500000001 2026-06-01..2026-06-30");
    // From 1 Nov: June's 60-day values end in August and its 120-day values in October: nothing changed.
    expect(plan("2026-11-01", "2026-11-25T08:00:00Z")).not.toContain("1500000001 2026-06-01..2026-06-30");
    // A re-pull asked before the month was read counts as done.
    expect(plan("2026-08-01", "2026-11-19T08:00:00Z")).not.toContain("1500000001 2026-06-01..2026-06-30");
    // The day's progress redoes a long read made before such a request (it reaches 365 days back).
    const item: BusinessReturnsItem = { kind: "cohort", campaignKey: "1500000001", installFrom: "2025-11-01", installTo: "2025-11-30", backfill: true, ages: BUSINESS_LONG_TERM_COHORT_AGES };
    const at = Date.parse("2026-11-25T08:00:00Z");
    expect(businessReturnsItemReadAfter([{ from: "2026-11-01", at: new Date(at) }], item)).toBe(at);
    expect(businessReturnsItemReadAfter([{ from: "2026-11-01", at: new Date(at) }], { ...item, ages: undefined })).toBeNull();
  });

  it("reads nothing without a campaign or without an install day 120 days old inside the writer's range", () => {
    expect(businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: FLOOR, campaigns: [], held: new Map(), requests: [] })).toEqual([]);
    expect(businessLongTermReturnsPlan({ asOfDay: AS_OF, floor: "2026-08-01", campaigns: [C1], held: new Map(), requests: [] })).toEqual([]);
  });

  it("starts at the batch writer's oldest day plus a margin, so a claim past midnight UTC is never refused", () => {
    expect(BUSINESS_LONG_TERM_FLOOR_MARGIN_DAYS).toBe(2);
    expect(businessLongTermFloor({ asOfDay: AS_OF, oldestDay: "2025-10-23" })).toBe(FLOOR);
    expect(businessLongTermFloor({ asOfDay: AS_OF })).toBe("2025-10-25");
  });
});
