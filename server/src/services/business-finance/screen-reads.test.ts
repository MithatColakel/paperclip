import { describe, expect, it } from "vitest";
import { businessSourceProvision, type NormalizedBusinessBatch } from "@paperclipai/shared";
import { planBatch } from "./ingest-plan.js";
import { BusinessPullError, businessReturnsItemKey, businessScreenReturnsPlan, type BusinessReturnsScreen } from "./pull-schedule.js";
import { businessReturnsBatches, type BusinessReturnsRead } from "./pull-returns.js";
import { adaptyScreenRevenueBody, createAdaptyRequestSpacer, parseAdaptyScreenRevenue } from "./providers/adapty.js";
import { adaptyReturnsReader, adaptyScreenMeasures } from "./providers/adapty-returns.js";

/**
 * Fork (finance) phase-2 integration, decision 2 (2026-11-29): the screen revenue reads of the server pull. Which days a
 * campaign's screens are read on (the last 7 daily, older campaign days once), how a screen's analytics answer becomes
 * `screen_revenue_net` / `_gross` rows, and the batches that carry them (one per day range, scoped to the screens read).
 * Synthetic ids and amounts only; the fake fetcher never reaches Adapty.
 */

const AS_OF = "2026-11-27";
const ZONE = "Europe/Istanbul";
const screen = (key: string, startDay: string | null, endDay: string | null = null): BusinessReturnsScreen => ({
  screenId: `id-${key}`,
  key,
  filter: "placement_id",
  startDay,
  endDay,
});
const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
};
/** A synthetic revenue answer: per day the gross and net revenue in dollars (null = no point that day). */
function revenueAnswer(points: Array<[string, number | null, number | null]>) {
  const metric = (pick: (point: [string, number | null, number | null]) => number | null) => ({
    value: 0,
    unit: "USD",
    data: [{ type: "total", title: "Total", values: points.filter((point) => pick(point) !== null).map((point) => ({ x: `${point[0]}T00:00:00+0300`, y: pick(point) })) }],
  });
  return { data: { revenue: metric((point) => point[1]), proceeds: metric((point) => point[2]), net_revenue: metric((point) => point[2]) } };
}

describe("screen reads of a day (businessScreenReturnsPlan)", () => {
  it("re-reads a screen's last 7 campaign days daily and its older campaign days once, in ranges of at most 31 days", () => {
    const { rereads, backfill } = businessScreenReturnsPlan({
      asOfDay: AS_OF,
      screens: [
        screen("b-no-start", null),
        screen("a-started", "2026-11-01"),
        screen("c-ended", "2026-08-01", "2026-09-15"),
        screen("d-future", "2026-12-05"),
        screen("e-ending", "2026-11-15", "2026-11-24"),
      ],
      screenDaysRead: new Map(),
    });
    expect(rereads.map(businessReturnsItemKey)).toEqual([
      "screen:a-started:2026-11-21:2026-11-27",
      // No start date: only the last 7 days, never older ones.
      "screen:b-no-start:2026-11-21:2026-11-27",
      // The campaign ended on the 24th: its last days are re-read until it ends, never after.
      "screen:e-ending:2026-11-21:2026-11-24",
    ]);
    expect(rereads.every((item) => item.kind === "screen" && item.filter === "placement_id" && !item.backfill)).toBe(true);
    expect(backfill.map(businessReturnsItemKey)).toEqual([
      "screen:a-started:2026-11-01:2026-11-20",
      "screen:c-ended:2026-08-16:2026-09-15",
      "screen:c-ended:2026-08-01:2026-08-15",
      "screen:e-ending:2026-11-15:2026-11-20",
    ]);
  });

  it("reads an older range again only while one of its days lacks the screen's row, and never before the writer's oldest day", () => {
    const read = new Map([["id-a", new Set(days("2026-11-01", "2026-11-20"))], ["id-c", new Set(days("2026-08-16", "2026-09-15").filter((day) => day !== "2026-09-01"))]]);
    const { backfill } = businessScreenReturnsPlan({
      asOfDay: AS_OF,
      screens: [screen("a", "2026-11-01"), screen("c", "2026-08-01", "2026-09-15")],
      screenDaysRead: read,
      oldestDay: "2026-08-10",
    });
    expect(backfill.map(businessReturnsItemKey)).toEqual(["screen:c:2026-08-16:2026-09-15", "screen:c:2026-08-10:2026-08-15"]);
  });

  it("reads a campaign without a start again from the oldest day its screen holds, only while a day of it is unread (review 2, decision D)", () => {
    const held = { ...screen("n", null), heldFrom: "2026-10-01" };
    // Every held day still counts as read: only the last 7 days, as before.
    const fresh = businessScreenReturnsPlan({ asOfDay: AS_OF, screens: [held], screenDaysRead: new Map([["id-n", new Set(days("2026-10-01", "2026-11-20"))]]) });
    expect(fresh.rereads.map(businessReturnsItemKey)).toEqual(["screen:n:2026-11-21:2026-11-27"]);
    expect(fresh.backfill).toEqual([]);
    // A new filter (or a re-pull) made the held days unread: they are read again, never before the oldest held day.
    const unread = businessScreenReturnsPlan({ asOfDay: AS_OF, screens: [held], screenDaysRead: new Map() });
    expect(unread.rereads.map(businessReturnsItemKey)).toEqual(["screen:n:2026-11-21:2026-11-27"]);
    expect(unread.backfill.map(businessReturnsItemKey)).toEqual(["screen:n:2026-10-21:2026-11-20", "screen:n:2026-10-01:2026-10-20"]);
    // Without held days a campaign with no start still reads its last 7 days only.
    expect(businessScreenReturnsPlan({ asOfDay: AS_OF, screens: [{ ...held, heldFrom: null }], screenDaysRead: new Map() }).backfill).toEqual([]);
  });
});

describe("screen revenue answers and rows", () => {
  it("asks for the revenue chart filtered by the screen, daily", () => {
    expect(adaptyScreenRevenueBody({ filter: "paywall_id", externalId: "ornek-paywall-1", from: "2026-11-21", to: "2026-11-27" })).toEqual({
      chart_id: "revenue",
      filters: { date: ["2026-11-21", "2026-11-27"], paywall_id: ["ornek-paywall-1"] },
      period_unit: "day",
      format: "json",
    });
  });

  it("gives every day of the range, 0 without a point, and 0 for a day whose refunds outweigh its revenue", () => {
    const rows = parseAdaptyScreenRevenue(revenueAnswer([["2026-11-21", 12.5, 9], ["2026-11-23", -3.5, -2.75]]), { from: "2026-11-21", to: "2026-11-23", timeZone: ZONE });
    expect(rows).toEqual([
      { day: "2026-11-21", grossCents: "1250.0000000", netCents: "900.0000000" },
      { day: "2026-11-22", grossCents: "0.0000000", netCents: "0.0000000" },
      { day: "2026-11-23", grossCents: "0.0000000", netCents: "0.0000000" },
    ]);
    expect(adaptyScreenMeasures("ornek-ekran", rows.slice(0, 1))).toEqual([
      { day: "2026-11-21", metric: "screen_revenue_net", value: "900.0000000", campaignExternalId: "ornek-ekran" },
      { day: "2026-11-21", metric: "screen_revenue_gross", value: "1250.0000000", campaignExternalId: "ornek-ekran" },
    ]);
    // A point outside the range is an answer we did not ask for.
    expect(() => parseAdaptyScreenRevenue(revenueAnswer([["2026-11-25", 1, 1]]), { from: "2026-11-21", to: "2026-11-23", timeZone: ZONE })).toThrow(BusinessPullError);
  });

  it("reads one screen with one request through the reader, and refuses a range or id it cannot ask for", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const fetcher = async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return new Response(JSON.stringify(revenueAnswer([["2026-11-26", 20, 14], ["2026-11-27", 10, 7]])), { status: 200, headers: { "content-type": "application/json" } });
    };
    const reader = adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0) });
    const call = { apiKey: "synthetic-adapty-key", timeZone: ZONE, signal: new AbortController().signal, fetcher, claimState: { shortRetryUsed: false } };
    const rows = await reader.screenRevenue!({ ...call, filter: "flow_id", externalId: "ornek-akis", from: "2026-11-26", to: "2026-11-27" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api-admin.adapty.io/api/v1/client-api/metrics/analytics/");
    expect(calls[0]!.headers).toMatchObject({ Authorization: "Api-Key synthetic-adapty-key", "Adapty-Tz": ZONE });
    expect(calls[0]!.body).toEqual({ chart_id: "revenue", filters: { date: ["2026-11-26", "2026-11-27"], flow_id: ["ornek-akis"] }, period_unit: "day", format: "json" });
    expect(rows).toEqual([
      { day: "2026-11-26", metric: "screen_revenue_net", value: "1400.0000000", campaignExternalId: "ornek-akis" },
      { day: "2026-11-26", metric: "screen_revenue_gross", value: "2000.0000000", campaignExternalId: "ornek-akis" },
      { day: "2026-11-27", metric: "screen_revenue_net", value: "700.0000000", campaignExternalId: "ornek-akis" },
      { day: "2026-11-27", metric: "screen_revenue_gross", value: "1000.0000000", campaignExternalId: "ornek-akis" },
    ]);
    for (const bad of [
      { filter: "flow_id" as const, externalId: "ornek-akis", from: "2026-10-01", to: "2026-11-27" },
      { filter: "unknown_id" as never, externalId: "ornek-akis", from: "2026-11-26", to: "2026-11-27" },
      { filter: "flow_id" as const, externalId: "boşluklu ekran", from: "2026-11-26", to: "2026-11-27" },
    ]) {
      await expect(reader.screenRevenue!({ ...call, ...bad })).rejects.toMatchObject({ failure: { code: "bad_request" } });
    }
    expect(calls).toHaveLength(1);
  });
});

describe("screen batches (businessReturnsBatches)", () => {
  it("puts the screens read over one day range into one batch that replaces only their rows", () => {
    const at = new Date("2026-11-28T05:00:00.000Z");
    const row = (key: string, day: string) => adaptyScreenMeasures(key, [{ day, grossCents: "100.0000000", netCents: "70.0000000" }]);
    const reads: BusinessReturnsRead[] = [
      { item: { kind: "screen", screenKey: "a", filter: "placement_id", from: "2026-11-21", to: "2026-11-27", backfill: false }, measures: row("a", "2026-11-27") },
      { item: { kind: "screen", screenKey: "b", filter: "paywall_id", from: "2026-11-21", to: "2026-11-27", backfill: false }, measures: row("b", "2026-11-27") },
      { item: { kind: "screen", screenKey: "a", filter: "placement_id", from: "2026-11-01", to: "2026-11-20", backfill: true }, measures: row("a", "2026-11-05") },
    ];
    const batches = businessReturnsBatches("source-1", at, reads);
    expect(batches.map((entry) => [entry.batch.batchKey, entry.batch.window, entry.replaces, entry.itemKeys])).toEqual([
      [
        `pull:source-1:screens:2026-11-21:2026-11-27:${at.toISOString()}`,
        { from: "2026-11-21", to: "2026-11-27" },
        { ledger: false, measures: ["screen_revenue_net", "screen_revenue_gross"], campaignKeys: ["a", "b"] },
        ["screen:a:2026-11-21:2026-11-27", "screen:b:2026-11-21:2026-11-27"],
      ],
      [
        `pull:source-1:screens:2026-11-01:2026-11-20:${at.toISOString()}`,
        { from: "2026-11-01", to: "2026-11-20" },
        { ledger: false, measures: ["screen_revenue_net", "screen_revenue_gross"], campaignKeys: ["a"] },
        ["screen:a:2026-11-01:2026-11-20"],
      ],
    ]);
    expect(batches[0]!.batch.measures).toHaveLength(4);
  });

  it("refuses a screen batch row of a screen it does not replace (the writer's guard)", () => {
    const source = { id: "8a6b4c2d-1e3f-4a5b-9c7d-0e1f2a3b4c5d" } as Parameters<typeof planBatch>[0];
    const provision = businessSourceProvision("adapty")!;
    const batch = (measures: NormalizedBusinessBatch["measures"]): NormalizedBusinessBatch => ({
      batchKey: "pull:screens:test", window: { from: "2026-11-27", to: "2026-11-27" }, currency: "USD", providerTimeZone: null,
      ledger: [], measures, campaigns: [], cohorts: [],
    });
    const replaces = { ledger: false, measures: ["screen_revenue_net", "screen_revenue_gross"] as const, campaignKeys: ["a"] };
    const now = new Date("2026-11-28T05:00:00.000Z");
    expect(planBatch(source, provision, batch(adaptyScreenMeasures("a", [{ day: "2026-11-27", grossCents: "1", netCents: "1" }])), now, undefined, replaces).measures).toHaveLength(2);
    for (const other of [{ campaignExternalId: "b" }, {}]) {
      const refused = (() => {
        try {
          planBatch(source, provision, batch([{ day: "2026-11-27", metric: "screen_revenue_net", value: "1", ...other }]), now, undefined, replaces);
          return null;
        } catch (error) {
          return (error as { details?: { code?: string; invalid?: Array<{ reason: string }> } }).details;
        }
      })();
      expect(refused).toMatchObject({ code: "ingest_rows_invalid", invalid: [{ reason: "not_replaced" }] });
    }
  });
});
