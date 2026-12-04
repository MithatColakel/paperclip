import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  businessCampaigns,
  businessCohortCurves,
  businessCohortPredictions,
  businessDataSources,
  businessFinanceSettings,
  businessKeywordFunnelWeeks,
  businessMeasures,
  businessRetentionSnapshots,
  businessSubscriptionEventDays,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { businessFinancePullService, type BusinessFinancePullServiceOptions } from "../services/business-finance/pull-service.js";
import type { BusinessPullProvider, BusinessPullReturnsReader } from "../services/business-finance/pull-schedule.js";
import { adaptyPullProvider, createAdaptyRequestSpacer, pullAdaptyWindow } from "../services/business-finance/providers/adapty.js";
import { adaptyReturnsReader } from "../services/business-finance/providers/adapty-returns.js";
import { syntheticAdaptyReturnsFetcher, type SyntheticReturnsCall } from "./fixtures/business-finance/adapty-returns-synthetic.js";
import { syntheticInsightAnswer, syntheticInsightCalls } from "./fixtures/business-finance/adapty-insights-synthetic.js";

// Synthetic data only: "Ornek sirket", "Ornek uygulama A", made-up ids and numbers; no test calls Adapty
// (doc/business-finance.md §8.8.8; plan 2026-12-04 Faz 1).
const START = new Date("2026-11-28T05:00:00.000Z"); // 08:00 in Istanbul: yesterday is 2026-11-27 (a Friday)
const DAY_MS = 86_400_000;
const C1 = "1500000001";
const support = await getEmbeddedPostgresTestSupport();

describe.skipIf(!support.supported)("finance insight reads (doc/business-finance.md §8.8.8)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let clock = START;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-insights-pull");
    db = createDb(database.connectionString);
  }, 60_000);
  afterEach(async () => {
    clock = START;
    await db.execute(sql`truncate table companies restart identity cascade`);
  });
  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  const signal = () => new AbortController().signal;
  const zeroSpacer = createAdaptyRequestSpacer(0);

  /**
   * The synthetic account. `funnelExits`: the campaign funnel's trial step lists exit reasons (made up: 2 billing issues,
   * 1 grace period a day), as Adapty's live answers did on 2026-12-04.
   */
  function account(asOfDay = "2026-11-27", fail?: (call: SyntheticReturnsCall) => Response | undefined, extra: { funnelExits?: boolean } = {}) {
    const options = { asOfDay };
    const insights = syntheticInsightAnswer({ ...options, fail });
    const synthetic = syntheticAdaptyReturnsFetcher({
      analytics: { perDay: { gross: 10, proceeds: 8.5, net: 7 }, counts: { subscriptions_new: 4, trials_new: 3 } },
      cohort: { asOfDay, installs: (key, day) => (key === C1 && day >= "2026-11-01" ? 20 : 0) },
      funnel: { campaigns: (day) => (day >= "2026-11-01" ? [{ key: C1, installs: 20, trials: 5, paid: 2 }] : []) },
      answer: (call) => insights(call) ?? (extra.funnelExits ? campaignFunnelWithExits(call) : undefined),
    });
    return { ...synthetic, options };
  }

  function campaignFunnelWithExits(call: SyntheticReturnsCall): Response | undefined {
    if (call.kind !== "funnel" || call.body.segmentation !== "attribution_campaign") return undefined;
    const steps = (installs: number, trials: number, paid: number, billing: number, grace: number) => [
      { period: -2, title: "Install", value: installs, churn_reasons: [] },
      { period: -1, title: "Paywall displayed", value: Math.floor(installs / 2), churn_reasons: [] },
      {
        period: 0, title: "Trial", value: trials,
        churn_reasons: [
          { title: "Trial Expired", value: trials - paid - billing - grace },
          { title: "Billing Issue Detected", value: billing },
          { title: "Entered Grace Period", value: grace },
        ],
      },
      { period: 1, title: "Paid", value: paid, churn_reasons: [] },
    ];
    return new Response(JSON.stringify({
      data: [
        { title: "Total", type: "total", values: steps(20, 5, 2, 2, 1) },
        { title: C1, type: C1, values: steps(20, 5, 2, 2, 1) },
        { title: "No Data", type: "No Data", values: steps(0, 0, 0, 0, 0) },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }

  function service(
    fetcher: (url: string, init: RequestInit) => Promise<Response>,
    options: Partial<BusinessFinancePullServiceOptions> = {},
    returns: BusinessPullReturnsReader = adaptyReturnsReader({ spacer: zeroSpacer, insights: true }),
  ) {
    const provider: BusinessPullProvider = {
      ...adaptyPullProvider,
      pullWindow: (input) => pullAdaptyWindow({ ...input, spacer: zeroSpacer }),
      returns,
    };
    return businessFinancePullService(db, {
      now: () => clock,
      resolveKey: async () => ({ ok: true, value: "synthetic-adapty-key" }),
      providers: { adapty: provider },
      fetcher,
      returnsReads: true,
      requestBudget: 500,
      ...options,
    });
  }

  async function seed() {
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORN" }).returning();
    const [product] = await db.insert(projects).values({ companyId: company!.id, name: "Ornek uygulama A" }).returning();
    await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: clock, enabledByUserId: "synthetic-owner" });
    const [adapty, apple] = await db.insert(businessDataSources).values([
      {
        companyId: company!.id, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty",
        projectId: product!.id, connectionStatus: "connected", connectedAt: clock, nextPullAt: clock,
      },
      {
        companyId: company!.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads",
        projectId: product!.id, connectionStatus: "connected",
      },
    ]).returning();
    await db.insert(businessCampaigns).values({
      companyId: company!.id, sourceId: apple!.id, name: `Kampanya ${C1}`, externalId: C1, channel: "apple_ads", projectId: product!.id,
      firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27", countries: ["ae", "SA"],
    });
    return { company: company!, product: product!, adapty: adapty! };
  }

  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const activity = async (sourceId: string, action: string) =>
    (await db.select().from(activityLog).where(and(eq(activityLog.entityId, sourceId), eq(activityLog.action, action)))).map((row) => row.details);

  it("makes the insight reads after the returns reads and keeps what they answered, without touching the source's status", async () => {
    const { adapty, product, company } = await seed();
    const world = account();
    await service(world.fetcher).runDue(signal());

    const insightCalls = syntheticInsightCalls(world.calls);
    // The returns reads come first: every insight call follows the last campaign cohort and funnel call.
    const lastReturns = world.calls.map((call, index) => ({ call, index }))
      .filter(({ call }) => syntheticInsightCalls([call]).length === 0 && call.kind !== "analytics").map(({ index }) => index).pop()!;
    const firstInsight = world.calls.findIndex((call) => syntheticInsightCalls([call]).length > 0);
    expect(firstInsight).toBeGreaterThan(lastReturns);
    expect(insightCalls.slice(0, 7)).toEqual([
      "curves:all:month:2024-12-01:2026-11-27",
      "curves:all:week:2026-06-01:2026-11-27",
      "curves:Weekly:month:2024-12-01:2026-11-27",
      "curves:Monthly:month:2024-12-01:2026-11-27",
      "curves:Annual:month:2024-12-01:2026-11-27",
      "curves:AE:month:2024-12-01:2026-11-27",
      "curves:SA:month:2024-12-01:2026-11-27",
    ]);
    // Daily: 7 curves, 6 event reads, 3 keyword weeks; weekly: 24 retention months; once: 24 event ranges, 10 keyword weeks.
    expect(insightCalls).toHaveLength(74);
    expect(insightCalls.filter((call) => call.startsWith("retention:"))).toHaveLength(24);

    const curves = await db.select().from(businessCohortCurves).where(eq(businessCohortCurves.sourceId, adapty.id));
    expect(curves.length).toBeGreaterThan(0);
    expect(curves.every((row) => row.companyId === company.id && row.projectId === product.id)).toBe(true);
    // October's last install day is 31 Oct: its day-14 value is final on 27 Nov, its day-30 value is not.
    const october = curves.filter((row) => row.segmentKind === "all" && row.cohortUnit === "month" && row.cohortStart === "2026-10-01");
    expect(october.map((row) => row.ageDays).sort((a, b) => a - b)).toEqual([7, 14]);
    // 1000 installs × 0.10 $ per 10 days at day 14 = 140 $ gross, net 75 % (synthetic).
    expect(october.find((row) => row.ageDays === 14)).toMatchObject({ grossCents: "14000.0000000", netCents: "10500.0000000", installs: 1000 });

    const predictions = await db.select().from(businessCohortPredictions).where(eq(businessCohortPredictions.sourceId, adapty.id));
    expect(predictions.length).toBeGreaterThan(0);
    // The week of reading is the Monday of 27 Nov.
    expect(new Set(predictions.map((row) => row.measuredWeek))).toEqual(new Set(["2026-11-23"]));
    expect(predictions.find((row) => row.segmentKind === "all" && row.cohortUnit === "month" && row.cohortStart === "2026-10-01" && row.horizonMonths === 12))
      .toMatchObject({ netCents: "36000.0000000", grossCents: "48000.0000000", paidSubscribers: 40, installs: 1000 });

    const retention = await db.select().from(businessRetentionSnapshots).where(eq(businessRetentionSnapshots.sourceId, adapty.id));
    expect(retention.filter((row) => row.segmentValue === "weekly" && row.cohortMonth === "2026-08-01").map((row) => [row.step, row.subscribers]).sort())
      .toEqual([[1, 100], [2, 60], [3, 45]]);

    const events = await db.select().from(businessSubscriptionEventDays).where(eq(businessSubscriptionEventDays.sourceId, adapty.id));
    const day = (event: string, dimension: string, on: string) =>
      events.filter((row) => row.event === event && row.dimension === dimension && row.day === on).map((row) => [row.value, row.count]).sort();
    expect(day("billing_issue", "campaign", "2026-11-21")).toEqual([[C1, 1], ["SAUDI ARABIA AUTO", 1], ["none", 1], ["total", 3]]);
    expect(day("grace_period", "country", "2026-11-21")).toEqual([["AE", 1], ["none", 1], ["total", 3]]);
    // Every day of the last 120 has its total row (zero kept).
    const totals = events.filter((row) => row.event === "grace_period" && row.dimension === "duration" && row.value === "total");
    expect(totals).toHaveLength(120);

    const keywords = await db.select().from(businessKeywordFunnelWeeks).where(eq(businessKeywordFunnelWeeks.sourceId, adapty.id));
    expect(keywords.filter((row) => row.weekStart === "2026-11-23").map((row) => [row.keyword, row.installs, row.trialBillingExits]).sort())
      .toEqual([["2200000001", 150, 2], ["2200000002", 50, 1], ["none", 300, 3], ["total", 500, 6]]);
    expect(new Set(keywords.map((row) => row.weekStart)).size).toBe(13);

    // The campaign funnel's trial exits: the synthetic campaign funnel lists no exit reasons, so none are written.
    expect(await db.select().from(businessMeasures).where(eq(businessMeasures.metric, "trial_billing_exits_by_install"))).toEqual([]);

    const pulled = await activity(adapty.id, "business_finance.insights_pulled");
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toMatchObject({ sourceId: adapty.id, asOfDay: "2026-11-27", reads: 74 });
    // Days and counts only (H11).
    expect(Object.keys(pulled[0]!).sort()).toEqual(["asOfDay", "counts", "reads", "sourceId"]);
    expect(await sourceRow(adapty.id)).toMatchObject({ statusCode: null, failureCount: 0, connectionStatus: "connected", leaseToken: null });
  });

  it("reads retention once a week, the daily reads every day, and the top keywords' curves once their weeks are on record", async () => {
    const { adapty } = await seed();
    await service(account().fetcher).runDue(signal());

    // Saturday: the same week of reading (Monday 23 Nov).
    clock = new Date(START.getTime() + DAY_MS);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const saturday = account("2026-11-28");
    await service(saturday.fetcher).runDue(signal());
    const calls = syntheticInsightCalls(saturday.calls);
    expect(calls.filter((call) => call.startsWith("retention:"))).toEqual([]);
    expect(calls.filter((call) => call.startsWith("curves:all:month"))).toEqual(["curves:all:month:2024-12-01:2026-11-28"]);
    // Yesterday's events are re-read daily; the older days are on record and stay.
    expect(calls.filter((call) => call.startsWith("events:grace_period:attribution_campaign"))).toEqual(["events:grace_period:attribution_campaign:2026-11-22:2026-11-28"]);
    // 2200000001 has 150 installs a week (synthetic): its weekly curves are read; 2200000002 (50 a week) too, ≥ 100 over 4 weeks.
    expect(calls.filter((call) => call.startsWith("curves:22"))).toEqual([
      "curves:2200000001:week:2026-08-31:2026-11-28",
      "curves:2200000002:week:2026-08-31:2026-11-28",
    ]);
    const keywordCurves = await db.select().from(businessCohortCurves).where(and(eq(businessCohortCurves.sourceId, adapty.id), eq(businessCohortCurves.segmentKind, "keyword")));
    expect(new Set(keywordCurves.map((row) => row.segmentValue))).toEqual(new Set(["2200000001", "2200000002"]));

    // Monday 30 Nov: a new week of reading, retention is due again.
    clock = new Date(START.getTime() + 3 * DAY_MS);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const monday = account("2026-11-30");
    await service(monday.fetcher).runDue(signal());
    expect(syntheticInsightCalls(monday.calls).filter((call) => call.startsWith("retention:"))).toHaveLength(24);
    const weeks = await db.select({ week: businessRetentionSnapshots.measuredWeek }).from(businessRetentionSnapshots).where(eq(businessRetentionSnapshots.sourceId, adapty.id));
    expect(new Set(weeks.map((row) => row.week))).toEqual(new Set(["2026-11-23", "2026-11-30"]));
  });

  it("an insight read that fails is the insight data's: the source stays healthy and the day's other insight reads wait", async () => {
    const { adapty } = await seed();
    const world = account("2026-11-27", (call) => (call.kind === "cohort" && call.body.period_unit === "week"
      ? new Response("<h1>Server Error (500)</h1>", { status: 500 })
      : undefined));
    await service(world.fetcher).runDue(signal());

    // The second insight read (the weekly cohorts) failed: no further insight read this claim.
    expect(syntheticInsightCalls(world.calls)).toEqual(["curves:all:month:2024-12-01:2026-11-27", "curves:all:week:2026-06-01:2026-11-27"]);
    // What answered before the failure is kept.
    expect((await db.select().from(businessCohortCurves).where(eq(businessCohortCurves.sourceId, adapty.id))).length).toBeGreaterThan(0);
    expect(await activity(adapty.id, "business_finance.insight_read_failed")).toEqual([
      { sourceId: adapty.id, count: 1, failures: [{ key: "insight:curves:all::week:2026-06-01:2026-11-27", code: "provider_unavailable" }] },
    ]);
    const row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ statusCode: null, failureCount: 0, connectionStatus: "connected", leaseToken: null });
    // The claim does not loop: the next pull is the daily one.
    expect(row.nextPullAt!.getTime()).toBeGreaterThan(clock.getTime());
  });

  it("writes the campaign funnel's trial billing and grace exits with the funnel, and the source stays healthy", async () => {
    const { adapty } = await seed();
    const campaignId = (await db.select().from(businessCampaigns).where(eq(businessCampaigns.externalId, C1)))[0]!.id;
    await service(account("2026-11-27", undefined, { funnelExits: true }).fetcher).runDue(signal());

    const exits = await db.select().from(businessMeasures).where(and(eq(businessMeasures.sourceId, adapty.id), eq(businessMeasures.metric, "trial_billing_exits_by_install")));
    // One row per install day read (1–27 Nov), linked to the campaign.
    expect(exits).toHaveLength(27);
    expect(exits.every((row) => row.businessCampaignId === campaignId && row.value === "2.0000000")).toBe(true);
    const grace = await db.select().from(businessMeasures).where(and(eq(businessMeasures.sourceId, adapty.id), eq(businessMeasures.metric, "trial_grace_exits_by_install")));
    expect(grace.map((row) => row.value)).toEqual(Array.from({ length: 27 }, () => "1.0000000"));
    // The funnel's own rows are written next to them, and nothing failed.
    expect(await db.select().from(businessMeasures).where(and(eq(businessMeasures.sourceId, adapty.id), eq(businessMeasures.metric, "installs")))).toHaveLength(27);
    expect(await activity(adapty.id, "business_finance.source_error")).toEqual([]);
    expect(await sourceRow(adapty.id)).toMatchObject({ statusCode: null, failureCount: 0, connectionStatus: "connected", leaseToken: null });
  });

  it("a read the insight writer refuses is rolled back alone; the source makes no insight read again that day", async () => {
    const { adapty } = await seed();
    const base = adaptyReturnsReader({ spacer: zeroSpacer, insights: true });
    // A reader bug (made up): a retention read that also returns a curve row.
    const buggy: BusinessPullReturnsReader = {
      ...base,
      insight: async (input) => {
        const rows = await base.insight!(input);
        if (input.read.read === "retention") {
          rows.curves.push({
            segment: { kind: "all", value: "" }, unit: "month", cohortStart: "2026-08-01", ageDays: 7,
            grossCents: "1.0000000", proceedsCents: "1.0000000", netCents: "1.0000000", paidSubscribers: 1, installs: 1,
          });
        }
        return rows;
      },
    };
    const world = account();
    const pulls = service(world.fetcher, {}, buggy);
    await pulls.runDue(signal());

    // The 24 retention reads are refused one by one; every other insight read is kept.
    expect(await db.select().from(businessRetentionSnapshots).where(eq(businessRetentionSnapshots.sourceId, adapty.id))).toEqual([]);
    expect((await db.select().from(businessCohortCurves).where(eq(businessCohortCurves.sourceId, adapty.id))).length).toBeGreaterThan(0);
    expect((await db.select().from(businessSubscriptionEventDays).where(eq(businessSubscriptionEventDays.sourceId, adapty.id))).length).toBeGreaterThan(0);
    expect(await activity(adapty.id, "business_finance.insights_pulled")).toEqual([
      expect.objectContaining({ reads: 50, counts: expect.objectContaining({ retention: 0 }) }),
    ]);
    const failed = await activity(adapty.id, "business_finance.insight_read_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ sourceId: adapty.id, count: 24 });
    const failures = (failed[0] as { failures: Array<{ key: string; code: string }> }).failures;
    expect(failures).toHaveLength(20);
    expect(failures.every((entry) => entry.key.startsWith("insight:retention:") && entry.code === "row_mismatch")).toBe(true);
    // The campaign funnel and cohorts of the same claim are written; the source is healthy and waits for tomorrow's pull.
    expect((await db.select().from(businessMeasures).where(and(eq(businessMeasures.sourceId, adapty.id), eq(businessMeasures.metric, "installs")))).length).toBeGreaterThan(0);
    const row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ statusCode: null, failureCount: 0, leaseToken: null });
    expect(row.nextPullAt!.getTime()).toBeGreaterThan(clock.getTime());

    // Another claim the same day (an owner's re-pull, made up) makes no insight read.
    const before = syntheticInsightCalls(world.calls).length;
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    await pulls.runDue(signal());
    expect(syntheticInsightCalls(world.calls)).toHaveLength(before);
  });

  it("a read kind the provider refuses stops only that kind for the day; the other insight reads go on", async () => {
    const { adapty } = await seed();
    const world = account("2026-11-27", (call) => (call.url.endsWith("/metrics/retention/")
      ? new Response(JSON.stringify({ errors: [{ source: "filters", errors: ["synthetic refusal"] }] }), { status: 400, headers: { "content-type": "application/json" } })
      : undefined));
    await service(world.fetcher).runDue(signal());

    const calls = syntheticInsightCalls(world.calls);
    expect(calls.filter((call) => call.startsWith("retention:"))).toHaveLength(1);
    // The once-only reads after the retention month still run: every event range and keyword week.
    expect(calls.filter((call) => call.startsWith("events:"))).toHaveLength(30);
    expect(calls.filter((call) => call.startsWith("keywords:"))).toHaveLength(13);
    expect(await activity(adapty.id, "business_finance.insight_read_failed")).toEqual([
      { sourceId: adapty.id, count: 1, failures: [{ key: "insight:retention:duration:weekly:paid:2026-11-01:2026-11-27", code: "bad_request" }] },
    ]);
    const row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ statusCode: null, failureCount: 0, connectionStatus: "connected" });
    expect(row.nextPullAt!.getTime()).toBeGreaterThan(clock.getTime());
  });

  it("an event re-read replaces its days: a series gone from the answer is gone", async () => {
    const { adapty } = await seed();
    await service(account().fetcher).runDue(signal());
    const before = await db.select().from(businessSubscriptionEventDays).where(and(
      eq(businessSubscriptionEventDays.sourceId, adapty.id), eq(businessSubscriptionEventDays.event, "billing_issue"),
      eq(businessSubscriptionEventDays.dimension, "campaign"), eq(businessSubscriptionEventDays.day, "2026-11-27"),
    ));
    expect(before.map((row) => row.value).sort()).toEqual([C1, "SAUDI ARABIA AUTO", "none", "total"].sort());

    clock = new Date(START.getTime() + DAY_MS);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    // Saturday's answer: only the total series (nobody had a billing issue, made up).
    const world = account("2026-11-28", (call) => {
      if (call.kind !== "analytics" || call.body.chart_id !== "billing_issue" || call.body.segmentation !== "attribution_campaign") return undefined;
      const [from, to] = call.body.filters.date as [string, string];
      const values: Array<{ x: string; y: number }> = [];
      for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) {
        values.push({ x: `${new Date(at).toISOString().slice(0, 10)}T00:00:00.000000+0300`, y: 0 });
      }
      return new Response(JSON.stringify({ data: { common: { data: [{ title: "Total", type: "total", values }], value: 0 } } }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    });
    await service(world.fetcher).runDue(signal());
    const after = await db.select().from(businessSubscriptionEventDays).where(and(
      eq(businessSubscriptionEventDays.sourceId, adapty.id), eq(businessSubscriptionEventDays.event, "billing_issue"),
      eq(businessSubscriptionEventDays.dimension, "campaign"), eq(businessSubscriptionEventDays.day, "2026-11-27"),
    ));
    expect(after.map((row) => [row.value, row.count])).toEqual([["total", 0]]);
  });
});
