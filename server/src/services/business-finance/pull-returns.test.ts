import { describe, expect, it } from "vitest";
import { BUSINESS_INGEST_LIMITS, addDays, type BusinessSourceProvision, type NormalizedBusinessBatch } from "@paperclipai/shared";
import type { businessDataSources } from "@paperclipai/db";
import { planBatch } from "./ingest-plan.js";
import {
  BUSINESS_RETURNS_COHORT_REPLACES,
  BUSINESS_RETURNS_FUNNEL_REPLACES,
  businessReturnsBatches,
  createBusinessReturnsProgress,
} from "./pull-returns.js";
import {
  BUSINESS_COHORT_REREAD_DAYS,
  BUSINESS_FUNNEL_REREAD_DAYS,
  businessDayRuns,
  businessReturnsItemKey,
  businessReturnsItemReadAfter,
  businessReturnsPlan,
  businessReturnsRanges,
  businessReturnsReadAfter,
  type BusinessReturnsCampaign,
  type BusinessReturnsItem,
} from "./pull-schedule.js";

// Synthetic campaign ids and days only (doc/business-finance.md §8.8.2 phase 2, §4.4, §4.7, §6.6.4).
const AS_OF = "2026-11-27";
const C1: BusinessReturnsCampaign = { campaignId: "c1", key: "1500000001", firstSeenDay: "2026-09-01", lastSeenDay: "2026-11-27" };
const C2: BusinessReturnsCampaign = { campaignId: "c2", key: "1500000002", firstSeenDay: "2026-11-10", lastSeenDay: "2026-11-27" };

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}
const label = (item: BusinessReturnsItem) =>
  item.kind === "cohort"
    ? `cohort ${item.campaignKey} ${item.installFrom}..${item.installTo}${item.backfill ? " backfill" : ""}`
    : item.kind === "funnel"
      ? `funnel ${item.installDay}${item.backfill ? " backfill" : ""}`
      : item.kind === "insight"
        ? `insight ${businessReturnsItemKey(item)}`
        : `screen ${item.screenKey} ${item.from}..${item.to}${item.backfill ? " backfill" : ""}`;

describe("returns reads of a day (businessReturnsPlan)", () => {
  it("re-reads each campaign's install days from day 61 to day 7, then the funnel's last 30 days, then the older days once", () => {
    const ranges = businessReturnsRanges({ asOfDay: AS_OF });
    expect(ranges).toEqual({
      from: "2026-07-31", cohortRereadFrom: "2026-09-27", cohortRereadTo: "2026-11-20", cohortBackfillTo: "2026-09-26",
      funnelRereadFrom: "2026-10-29", funnelBackfillTo: "2026-10-28",
    });
    expect(BUSINESS_COHORT_REREAD_DAYS).toBe(61);
    expect(BUSINESS_FUNNEL_REREAD_DAYS).toBe(30);
    const items = businessReturnsPlan({ asOfDay: AS_OF, campaigns: [C2, C1], cohortDaysRead: new Map(), funnelDaysRead: new Set() });
    const labels = items.map(label);
    // 1. Cohort re-reads, by key; a young campaign starts at its first day.
    expect(labels.slice(0, 2)).toEqual(["cohort 1500000001 2026-09-27..2026-11-20", "cohort 1500000002 2026-11-10..2026-11-20"]);
    // 2. The funnel of the last 30 install days, newest first.
    expect(labels.slice(2, 32)).toEqual(daysBetween("2026-10-29", AS_OF).reverse().map((day) => `funnel ${day}`));
    // 3. The older install days of each campaign once (26 days fit one range), 4. the older funnel days once.
    expect(labels[32]).toBe("cohort 1500000001 2026-09-01..2026-09-26 backfill");
    expect(labels.slice(33)).toEqual(daysBetween("2026-09-01", "2026-10-28").reverse().map((day) => `funnel ${day} backfill`));
    expect(items).toHaveLength(2 + 30 + 1 + 58);
  });

  it("reads an older range again only while a day of it misses its day-60 row, in ranges of at most 31 days", () => {
    const old: BusinessReturnsCampaign = { campaignId: "c3", key: "1500000003", firstSeenDay: "2026-06-01", lastSeenDay: "2026-11-27" };
    const backfill = (read: Set<string>) => businessReturnsPlan({
      asOfDay: AS_OF, campaigns: [old], cohortDaysRead: new Map([["c3", read]]), funnelDaysRead: new Set(daysBetween("2026-07-31", "2026-10-28")),
    }).filter((item) => item.kind === "cohort" && item.backfill).map(label);
    // The look-back starts at 31 Jul (120 days); newest range first.
    expect(backfill(new Set())).toEqual([
      "cohort 1500000003 2026-08-27..2026-09-26 backfill",
      "cohort 1500000003 2026-07-31..2026-08-26 backfill",
    ]);
    const all = new Set(daysBetween("2026-07-31", "2026-09-26"));
    expect(backfill(all)).toEqual([]);
    all.delete("2026-08-10");
    expect(backfill(all)).toEqual(["cohort 1500000003 2026-07-31..2026-08-26 backfill"]);
  });

  it("clips every range to the days a campaign was seen, and the funnel to 30 days after the last one", () => {
    const stopped: BusinessReturnsCampaign = { campaignId: "c4", key: "1500000004", firstSeenDay: "2026-08-01", lastSeenDay: "2026-09-15" };
    const labels = businessReturnsPlan({ asOfDay: AS_OF, campaigns: [stopped], cohortDaysRead: new Map(), funnelDaysRead: new Set() }).map(label);
    // Seen until 15 Sep: no re-read (older than 61 days), its days read once; installs may follow a tap by 30 days.
    expect(labels.filter((entry) => entry.startsWith("cohort"))).toEqual([
      "cohort 1500000004 2026-08-16..2026-09-15 backfill", "cohort 1500000004 2026-08-01..2026-08-15 backfill",
    ]);
    expect(labels.filter((entry) => entry.startsWith("funnel"))).toEqual(daysBetween("2026-08-01", "2026-10-15").reverse().map((day) => `funnel ${day} backfill`));
    // A campaign seen for less than 7 days has no final cohort value yet; its funnel days are read.
    const fresh: BusinessReturnsCampaign = { campaignId: "c5", key: "1500000005", firstSeenDay: "2026-11-24", lastSeenDay: AS_OF };
    expect(businessReturnsPlan({ asOfDay: AS_OF, campaigns: [fresh], cohortDaysRead: new Map(), funnelDaysRead: new Set() }).map(label))
      .toEqual(["funnel 2026-11-27", "funnel 2026-11-26", "funnel 2026-11-25", "funnel 2026-11-24"]);
  });

  it("plans nothing without a campaign and skips funnel days already read", () => {
    expect(businessReturnsPlan({ asOfDay: AS_OF, campaigns: [], cohortDaysRead: new Map(), funnelDaysRead: new Set() })).toEqual([]);
    const read = new Set(daysBetween("2026-09-01", "2026-10-28"));
    read.delete("2026-10-01");
    const backfill = businessReturnsPlan({ asOfDay: AS_OF, campaigns: [C1], cohortDaysRead: new Map(), funnelDaysRead: read })
      .filter((item) => item.kind === "funnel" && item.backfill);
    expect(backfill.map(label)).toEqual(["funnel 2026-10-01 backfill"]);
  });

  it("never plans a day the batch writer would refuse", () => {
    const ranges = businessReturnsRanges({ asOfDay: AS_OF, oldestDay: "2026-09-10" });
    expect(ranges.from).toBe("2026-09-10");
    const items = businessReturnsPlan({ asOfDay: AS_OF, oldestDay: "2026-09-10", campaigns: [C1], cohortDaysRead: new Map(), funnelDaysRead: new Set() });
    for (const item of items) {
      if (item.kind === "cohort") expect(item.installFrom >= "2026-09-10").toBe(true);
      else if (item.kind === "funnel") expect(item.installDay >= "2026-09-10").toBe(true);
      else if (item.kind === "screen") expect(item.from >= "2026-09-10").toBe(true);
    }
  });

  it("groups consecutive install days in runs of at most 31", () => {
    expect(businessDayRuns(["2026-11-03", "2026-11-01", "2026-11-02", "2026-11-05"])).toEqual([
      { from: "2026-11-01", to: "2026-11-03" }, { from: "2026-11-05", to: "2026-11-05" },
    ]);
    expect(businessDayRuns(daysBetween("2026-09-01", "2026-11-27"))).toEqual([
      { from: "2026-09-01", to: "2026-10-01" }, { from: "2026-10-02", to: "2026-11-01" }, { from: "2026-11-02", to: "2026-11-27" },
    ]);
  });
});

describe("returns progress of a day", () => {
  const items = businessReturnsPlan({ asOfDay: AS_OF, campaigns: [C1, C2], cohortDaysRead: new Map(), funnelDaysRead: new Set() }).slice(0, 4);
  const keys = items.map(businessReturnsItemKey);

  it("skips the reads written today, puts a failed read last and starts over on a new day", () => {
    const progress = createBusinessReturnsProgress();
    expect(progress.pending("s1", AS_OF, items).map(businessReturnsItemKey)).toEqual(keys);
    progress.record("s1", AS_OF, { done: [keys[0]!], failed: [keys[1]!] });
    expect(progress.pending("s1", AS_OF, items).map(businessReturnsItemKey)).toEqual([keys[2], keys[3], keys[1]]);
    // Another source keeps its own list.
    expect(progress.pending("s2", AS_OF, items).map(businessReturnsItemKey)).toEqual(keys);
    // A read that succeeds later leaves the failed list.
    progress.record("s1", AS_OF, { done: [keys[1]!], failed: [] });
    expect(progress.pending("s1", AS_OF, items).map(businessReturnsItemKey)).toEqual([keys[2], keys[3]]);
    // A new day plans every read again.
    expect(progress.pending("s1", "2026-11-28", items).map(businessReturnsItemKey)).toEqual(keys);
    progress.record("s1", "2026-11-28", { done: [keys[3]!], failed: [] });
    expect(progress.pending("s1", AS_OF, items)).toHaveLength(4);
  });

  it("makes a read written before an owner's later re-pull of its days due again, and keeps one written after (review 2, decision D)", () => {
    const progress = createBusinessReturnsProgress();
    const at = (iso: string) => Date.parse(iso);
    progress.record("s1", AS_OF, { done: keys, failed: [], at: at("2026-11-28T04:00:00Z") });
    expect(progress.pending("s1", AS_OF, items)).toEqual([]);
    // A re-pull asked at 07:00 for the cohorts' days and the newest funnel day: those reads written at 04:00 are due again.
    const since = (item: BusinessReturnsItem) =>
      (item.kind === "cohort" || (item.kind === "funnel" && item.installDay === AS_OF) ? at("2026-11-28T07:00:00Z") : null);
    expect(progress.pending("s1", AS_OF, items, since).map(businessReturnsItemKey)).toEqual(keys.slice(0, 3));
    progress.record("s1", AS_OF, { done: [keys[0]!], failed: [keys[1]!], at: at("2026-11-28T07:00:00Z") });
    // Written at the request's instant counts as read after it; the read that failed now goes last, whatever 04:00 wrote.
    expect(progress.pending("s1", AS_OF, items, since).map(businessReturnsItemKey)).toEqual([keys[2], keys[1]]);
  });

  it("keeps the insight reads behind every returns read, a failed returns read included (plan 2026-12-04 Faz 1)", () => {
    const progress = createBusinessReturnsProgress();
    const insight = (from: string): BusinessReturnsItem => ({
      kind: "insight", insight: { read: "events", event: "grace_period", dimension: "campaign", from, to: from }, backfill: false,
    });
    const withInsights = [...items, insight("2026-11-26"), insight("2026-11-27")];
    const all = withInsights.map(businessReturnsItemKey);
    progress.record("s1", AS_OF, { done: [], failed: [all[0]!, all[4]!] });
    expect(progress.pending("s1", AS_OF, withInsights).map(businessReturnsItemKey)).toEqual([all[1], all[2], all[3], all[0], all[5], all[4]]);
  });
});

describe("returns re-reads after an owner's re-pull or a screen's new filter (review 2, decision D)", () => {
  const request = (from: string, iso: string) => ({ from, at: new Date(iso) });

  it("asks a row of a day to be read after the newest re-pull that reaches the day, a cohort's 60 days back", () => {
    const requests = [request("2026-11-01", "2026-11-20T08:00:00Z"), request("2026-10-01", "2026-11-10T08:00:00Z")];
    // 15 Oct: only the older request (from 1 Oct) reaches it; 5 Nov: both, the newer one wins; 20 Sep: none.
    expect(businessReturnsReadAfter(requests, "2026-10-15")).toBe(Date.parse("2026-11-10T08:00:00Z"));
    expect(businessReturnsReadAfter(requests, "2026-11-05")).toBe(Date.parse("2026-11-20T08:00:00Z"));
    expect(businessReturnsReadAfter(requests, "2026-09-20")).toBeNull();
    // A cohort row of 20 Sep holds the purchases up to day 60 (19 Nov): the 1 Nov re-pull reaches it.
    expect(businessReturnsReadAfter(requests, "2026-09-20", { reachDays: 60 })).toBe(Date.parse("2026-11-20T08:00:00Z"));
    expect(businessReturnsReadAfter(requests, "2026-08-05", { reachDays: 60 })).toBe(Date.parse("2026-11-10T08:00:00Z"));
    expect(businessReturnsReadAfter(requests, "2026-08-01", { reachDays: 60 })).toBeNull();
    // A screen's new mapping counts for every day, the newer of the two instants wins.
    expect(businessReturnsReadAfter([], "2026-09-20", { floor: new Date("2026-11-25T08:00:00Z") })).toBe(Date.parse("2026-11-25T08:00:00Z"));
    expect(businessReturnsReadAfter(requests, "2026-11-05", { floor: new Date("2026-11-01T08:00:00Z") })).toBe(Date.parse("2026-11-20T08:00:00Z"));
    expect(businessReturnsReadAfter([], "2026-11-05")).toBeNull();
  });

  it("takes each read's newest day: a cohort range reaches 60 days back, a funnel day and a screen range their own days", () => {
    const requests = [request("2026-11-15", "2026-11-28T07:00:00Z")];
    const cohort: BusinessReturnsItem = { kind: "cohort", campaignKey: C1.key, installFrom: "2026-09-01", installTo: "2026-09-26", backfill: true };
    const oldCohort: BusinessReturnsItem = { ...cohort, installFrom: "2026-08-01", installTo: "2026-09-15" };
    const funnel: BusinessReturnsItem = { kind: "funnel", installDay: "2026-11-14", backfill: true };
    const screen: BusinessReturnsItem = { kind: "screen", screenKey: "ornek", filter: "placement_id", from: "2026-11-01", to: "2026-11-20", backfill: true };
    const instant = Date.parse("2026-11-28T07:00:00Z");
    expect(businessReturnsItemReadAfter(requests, cohort)).toBe(instant);
    expect(businessReturnsItemReadAfter(requests, oldCohort)).toBeNull();
    expect(businessReturnsItemReadAfter(requests, funnel)).toBeNull();
    expect(businessReturnsItemReadAfter(requests, screen)).toBe(instant);
    const mapped = new Map([["ornek", new Date("2026-11-28T09:00:00Z")]]);
    expect(businessReturnsItemReadAfter([], { ...screen, to: "2026-10-01" }, mapped)).toBe(Date.parse("2026-11-28T09:00:00Z"));
    expect(businessReturnsItemReadAfter([], { ...screen, screenKey: "other" }, mapped)).toBeNull();
  });
});

describe("returns batches", () => {
  const stamp = new Date("2026-11-28T04:00:00.000Z");
  const cohortRow = (installDay: string, ageDays: number, campaignKey = "1500000001"): NormalizedBusinessBatch["cohorts"][number] => ({
    scope: "campaign", campaignKey, installDay, ageDays, grossCents: "100.0000000", proceedsCents: "85.0000000", netCents: "75.0000000",
  });

  it("puts cohorts in batches that replace nothing and each run of funnel days in one batch that replaces the funnel's metrics", () => {
    const batches = businessReturnsBatches("source-1", stamp, [
      { item: { kind: "cohort", campaignKey: "1500000001", installFrom: "2026-09-27", installTo: "2026-11-20", backfill: false }, cohorts: [cohortRow("2026-09-27", 60)] },
      { item: { kind: "funnel", installDay: "2026-11-27", backfill: false }, measures: [{ day: "2026-11-27", metric: "installs", value: "5" }] },
      { item: { kind: "funnel", installDay: "2026-11-26", backfill: false }, measures: [] },
      { item: { kind: "cohort", campaignKey: "1500000002", installFrom: "2026-11-10", installTo: "2026-11-20", backfill: false }, cohorts: [cohortRow("2026-11-10", 7, "1500000002")] },
      { item: { kind: "funnel", installDay: "2026-10-01", backfill: true }, measures: [{ day: "2026-10-01", metric: "installs", value: "0" }] },
    ]);
    expect(batches.map((entry) => [entry.batch.batchKey, entry.batch.window, entry.batch.cohortWindow ?? null, entry.replaces, entry.itemKeys])).toEqual([
      [
        "pull:source-1:cohorts1:2026-09-27:2026-11-20:2026-11-28T04:00:00.000Z", { from: "2026-11-20", to: "2026-11-20" },
        { from: "2026-09-27", to: "2026-11-20" }, BUSINESS_RETURNS_COHORT_REPLACES,
        ["cohort:1500000001:2026-09-27:2026-11-20", "cohort:1500000002:2026-11-10:2026-11-20"],
      ],
      [
        "pull:source-1:funnel:2026-10-01:2026-10-01:2026-11-28T04:00:00.000Z", { from: "2026-10-01", to: "2026-10-01" }, null,
        BUSINESS_RETURNS_FUNNEL_REPLACES, ["funnel:2026-10-01"],
      ],
      [
        "pull:source-1:funnel:2026-11-26:2026-11-27:2026-11-28T04:00:00.000Z", { from: "2026-11-26", to: "2026-11-27" }, null,
        BUSINESS_RETURNS_FUNNEL_REPLACES, ["funnel:2026-11-26", "funnel:2026-11-27"],
      ],
    ]);
    expect(batches[0]!.batch.cohorts).toHaveLength(2);
    expect(batches[0]!.batch).toMatchObject({ currency: "USD", providerTimeZone: null, ledger: [], measures: [], campaigns: [] });
    expect(BUSINESS_RETURNS_FUNNEL_REPLACES).toEqual({
      ledger: false,
      measures: ["trials_started_by_install", "new_paid_by_install", "installs", "trial_billing_exits_by_install", "trial_grace_exits_by_install"],
    });
  });

  it("splits cohort rows at the batch writer's row limit", () => {
    const rows = (key: string, count: number) => Array.from({ length: count }, (_unused, index) => cohortRow(addDays("2026-08-01", index % 100), 7, `${key}${Math.floor(index / 100)}`));
    const big = Math.ceil(BUSINESS_INGEST_LIMITS.cohortRows * 0.6);
    const batches = businessReturnsBatches("source-1", stamp, [
      { item: { kind: "cohort", campaignKey: "a", installFrom: "2026-08-01", installTo: "2026-11-08", backfill: true }, cohorts: rows("a", big) },
      { item: { kind: "cohort", campaignKey: "b", installFrom: "2026-08-01", installTo: "2026-11-08", backfill: true }, cohorts: rows("b", big) },
    ]);
    expect(batches.map((entry) => entry.batch.cohorts.length)).toEqual([big, big]);
    expect(batches.map((entry) => entry.batch.batchKey.split(":")[2])).toEqual(["cohorts1", "cohorts2"]);
  });
});

describe("batch writer: a batch carries only what it replaces (§6.6.4, phase 2)", () => {
  const source = { id: "6b2f3c1e-0d3a-4f1b-9a51-2f8f0c4e7d10", service: "adapty" } as typeof businessDataSources.$inferSelect;
  const provision: BusinessSourceProvision = {
    ledger: ["customers_paid"], measures: ["trials_started", "trials_started_by_install", "installs"], campaigns: false, cohorts: true, storeReport: false,
  };
  const now = new Date("2026-11-28T04:00:00.000Z");
  const batch = (rows: Partial<NormalizedBusinessBatch>): NormalizedBusinessBatch => ({
    batchKey: "pull:test", window: { from: "2026-11-27", to: "2026-11-27" }, currency: "USD", providerTimeZone: null,
    ledger: [], measures: [], campaigns: [], cohorts: [], ...rows,
  });
  const reasons = (run: () => unknown) => {
    try {
      run();
      return null;
    } catch (error) {
      return ((error as { details?: { invalid?: Array<{ list: string; reason: string }> } }).details?.invalid ?? []).map((entry) => `${entry.list}:${entry.reason}`);
    }
  };

  it("refuses a scoped metric in a window that names nothing, and rows outside what a phase-2 batch replaces", () => {
    const funnelRow = { day: "2026-11-27", metric: "trials_started_by_install" as const, value: "3", campaignExternalId: "1500000001" };
    expect(reasons(() => planBatch(source, provision, batch({ measures: [funnelRow] }), now))).toEqual(["measures:not_replaced"]);
    expect(reasons(() => planBatch(source, provision, batch({ measures: [funnelRow] }), now, undefined, BUSINESS_RETURNS_FUNNEL_REPLACES))).toBeNull();
    const windowRow = { day: "2026-11-27", metric: "trials_started" as const, value: "3" };
    expect(reasons(() => planBatch(source, provision, batch({ measures: [windowRow] }), now, undefined, BUSINESS_RETURNS_FUNNEL_REPLACES))).toEqual(["measures:not_replaced"]);
    const ledgerRow = { day: "2026-11-27", category: "customers_paid" as const, amountCents: "100.0000000", subscriptionKind: "new" as const, acquisition: "ad" as const };
    expect(reasons(() => planBatch(source, provision, batch({ ledger: [ledgerRow] }), now, undefined, BUSINESS_RETURNS_COHORT_REPLACES))).toEqual(["ledger:not_replaced"]);
    expect(reasons(() => planBatch(source, provision, batch({ ledger: [ledgerRow], measures: [windowRow] }), now))).toBeNull();
  });
});
