import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMeasures,
  companies,
  createDb,
  projects,
  roadmapItems,
  type Db,
} from "@paperclipai/db";
import { BUSINESS_FINANCE_FEATURES, addDays, type NormalizedBusinessBatch } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { businessFinancePullService, type BusinessFinancePullServiceOptions } from "../services/business-finance/pull-service.js";
import { nextDailyPullAt, type BusinessPullProvider, type BusinessPullReturnsReader } from "../services/business-finance/pull-schedule.js";
import { adaptyPullProvider, createAdaptyRequestSpacer, pullAdaptyWindow } from "../services/business-finance/providers/adapty.js";
import { adaptyReturnsReader } from "../services/business-finance/providers/adapty-returns.js";
import { ingestBusinessBatch } from "../services/business-finance/ingest.js";
import { BUSINESS_RETURNS_COHORT_REPLACES, loadBusinessReturnsCampaigns } from "../services/business-finance/pull-returns.js";
import { computeBusinessCampaignMoney } from "../services/business-finance/campaign-money.js";
import { updateBusinessCampaignMoneySettings } from "../services/business-finance/campaign-money-settings.js";
import { requestBusinessSourceResend } from "../services/business-finance/source-actions.js";
import {
  syntheticAdaptyReturnsFetcher,
  type SyntheticFunnelCampaign,
  type SyntheticReturnsCall,
} from "./fixtures/business-finance/adapty-returns-synthetic.js";
import { syntheticAdaptyAnswer, type SyntheticAdaptyBody } from "./fixtures/business-finance/adapty-synthetic.js";

// Synthetic data only: "Ornek sirket", "Ornek uygulama A/B", made-up campaign ids, counts and amounts; no test calls
// Adapty (doc/business-finance.md §8.8.2 phase 2, §4.4, §4.7, §6.6.4).
const START = new Date("2026-11-28T05:00:00.000Z"); // 08:00 in Istanbul: yesterday is 2026-11-27
const MINUTE = 60_000;
const DAY_MS = 86_400_000;
const C1 = "1500000001";
const C2 = "1500000002";
const UNKNOWN = "1599999999";
const support = await getEmbeddedPostgresTestSupport();

type CampaignInsert = typeof businessCampaigns.$inferInsert;
type SourceRow = typeof businessDataSources.$inferSelect;

describe.skipIf(!support.supported)("finance returns pull: cohorts and the funnel (doc/business-finance.md §8.8.2 phase 2)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let clock = START;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-returns-pull");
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
  const later = (minutes: number) => new Date(clock.getTime() + minutes * MINUTE);
  const dayOfMonth = (day: string) => Number(day.slice(8, 10));

  /** The synthetic Adapty account: who installed when (made-up numbers), and what Adapty answers. */
  function world(asOfDay = "2026-11-27") {
    const seen: Record<string, [string, string]> = { [C1]: ["2026-09-01", "2026-11-27"], [C2]: ["2026-11-10", "2026-11-27"] };
    const state = {
      seen,
      revenueBump: new Map<string, number>(),
      funnelDrop: new Set<string>(),
      unknownDays: new Set<string>(["2026-11-27"]),
      fail: null as ((call: SyntheticReturnsCall) => Response | undefined) | null,
    };
    const installs = (key: string, day: string) => {
      const span = state.seen[key];
      if (!span || day < span[0] || day > span[1]) return 0;
      if (key === C1) return dayOfMonth(day) % 5 === 0 ? 0 : 20 + (dayOfMonth(day) % 7);
      return 12;
    };
    const cohort = {
      asOfDay,
      installs,
      revenuePerInstall: (period: number, key: string, day: string) => Math.min(period, 60) / 10 + (state.revenueBump.get(`${key}:${day}`) ?? 0),
    };
    const funnel = {
      campaigns: (day: string): SyntheticFunnelCampaign[] => {
        const listed: SyntheticFunnelCampaign[] = [];
        for (const key of [C1, C2]) {
          const count = installs(key, day);
          if (count > 0 && !state.funnelDrop.has(`${key}:${day}`)) {
            listed.push({ key, installs: count, trials: Math.floor(count / 4), paid: Math.floor(count / 10) });
          }
        }
        if (state.unknownDays.has(day)) listed.push({ key: UNKNOWN, installs: 5, trials: 1, paid: 0 });
        return listed;
      },
      noData: () => ({ installs: 50, trials: 6, paid: 1 }),
    };
    const synthetic = syntheticAdaptyReturnsFetcher({
      analytics: { perDay: { gross: 10, proceeds: 8.5, net: 7 }, counts: { subscriptions_new: 4, trials_new: 3 } },
      cohort,
      funnel,
      answer: (call) => state.fail?.(call),
    });
    return { state, cohort, ...synthetic };
  }

  const zeroSpacer = createAdaptyRequestSpacer(0);
  const provider = (returns: BusinessPullReturnsReader = adaptyReturnsReader({ spacer: zeroSpacer })): BusinessPullProvider => ({
    ...adaptyPullProvider,
    pullWindow: (input) => pullAdaptyWindow({ ...input, spacer: zeroSpacer }),
    returns,
  });
  function service(fetcher: (url: string, init: RequestInit) => Promise<Response>, options: Partial<BusinessFinancePullServiceOptions> = {}) {
    return businessFinancePullService(db, {
      now: () => clock,
      resolveKey: async () => ({ ok: true, value: "synthetic-adapty-key" }),
      providers: { adapty: provider() },
      fetcher,
      returnsReads: true,
      requestBudget: 500,
      ...options,
    });
  }

  async function seed(options: { adapty?: Partial<typeof businessDataSources.$inferInsert>; campaigns?: Array<Omit<CampaignInsert, "companyId" | "sourceId" | "name"> & { projectId?: string | null }> } = {}) {
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORN" }).returning();
    const [productA, productB] = await db.insert(projects).values([
      { companyId: company!.id, name: "Ornek uygulama A" },
      { companyId: company!.id, name: "Ornek uygulama B" },
    ]).returning();
    await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: clock, enabledByUserId: "synthetic-owner" });
    const [adapty, apple] = await db.insert(businessDataSources).values([
      {
        companyId: company!.id, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty",
        projectId: productA!.id, connectionStatus: "connected", connectedAt: clock, nextPullAt: clock, ...options.adapty,
      },
      {
        companyId: company!.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads",
        projectId: productA!.id, connectionStatus: "connected",
      },
    ]).returning();
    const campaigns = options.campaigns ?? [
      { externalId: C1, channel: "apple_ads", firstSeenDay: "2026-09-01", lastSeenDay: "2026-11-27" },
      { externalId: C2, channel: "apple_ads", firstSeenDay: "2026-11-10", lastSeenDay: "2026-11-27" },
    ];
    const rows = campaigns.length === 0 ? [] : await db.insert(businessCampaigns).values(campaigns.map((campaign) => ({
      companyId: company!.id, sourceId: apple!.id, name: `Kampanya ${campaign.externalId}`, ...campaign,
      projectId: campaign.projectId === undefined ? productA!.id : campaign.projectId,
    }))).returning();
    const byKey = new Map(rows.map((row) => [row.externalId, row.id]));
    return { company: company!, productA: productA!, productB: productB!, adapty: adapty!, apple: apple!, campaignId: (externalId: string) => byKey.get(externalId)! };
  }

  const sourceRow = async (id: string): Promise<SourceRow> => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const cohorts = (sourceId: string) => db.select().from(businessCohortReturns).where(eq(businessCohortReturns.sourceId, sourceId));
  const measures = (sourceId: string, metric: string) =>
    db.select().from(businessMeasures).where(and(eq(businessMeasures.sourceId, sourceId), eq(businessMeasures.metric, metric)));
  const readKey = (call: SyntheticReturnsCall) => {
    const date = call.body.filters.date as [string, string];
    return call.kind === "cohort" ? `cohort:${(call.body.filters.attribution_campaign as string[])[0]}:${date[0]}:${date[1]}` : `funnel:${date[0]}`;
  };
  const returnsReads = (calls: SyntheticReturnsCall[]) => calls.filter((call) => call.kind !== "analytics").map(readKey);
  const tomorrowSeven = () => nextDailyPullAt("Europe/Istanbul", "07:00", clock).toISOString();
  type PulledDetails = {
    batchKey: string;
    window: { from: string; to: string };
    cohortWindow?: { from: string; to: string };
    counts: { cohorts: Record<string, number>; measures: Record<string, number> };
  } & Record<string, unknown>;
  const pulledDetails = async (sourceId: string) =>
    (await db.select().from(activityLog).where(and(eq(activityLog.entityId, sourceId), eq(activityLog.action, "business_finance.source_pulled"))))
      .map((entry) => entry.details as PulledDetails);
  /** The batch's kind from its key: a window's first day, `cohorts<n>` or `funnel`. */
  const batchKind = (details: PulledDetails) => details.batchKey.split(":")[2]!;

  it("reads each campaign's cohorts with one request and the funnel per install day, and writes them through the batch writer", async () => {
    const { adapty, productA, campaignId } = await seed();
    const account = world();
    await service(account.fetcher).runDue(signal());

    // One cohort request per campaign and install range, with the attribution_campaign filter: the re-read of days 61
    // to 7, then the older days once; the funnel of every install day since the first campaign day, newest first.
    const cohortCalls = account.calls.filter((call) => call.kind === "cohort");
    expect(cohortCalls.map((call) => [call.body.filters.attribution_campaign, call.body.filters.date])).toEqual([
      [[C1], ["2026-09-27", "2026-11-20"]],
      [[C2], ["2026-11-10", "2026-11-20"]],
      [[C1], ["2026-09-01", "2026-09-26"]],
    ]);
    expect(cohortCalls[0]!.body).toMatchObject({ period_unit: "day", period_type: "days", renewal_days: [7, 14, 21, 30, 45, 60], accounting_type: "net_revenue" });
    const funnelCalls = account.calls.filter((call) => call.kind === "funnel");
    expect(funnelCalls).toHaveLength(88);
    expect(funnelCalls[0]!.body).toEqual({ filters: { date: ["2026-11-27", "2026-11-27"] }, show_value_as: "absolute", segmentation: "attribution_campaign", format: "json" });
    expect(new Set(funnelCalls.map((call) => (call.body.filters.date as string[])[0])).size).toBe(88);
    expect(account.calls.filter((call) => call.kind === "analytics")).toHaveLength(10);
    for (const call of account.calls) {
      expect(call.headers["Adapty-Tz"]).toBe("Europe/Istanbul");
      expect(call.headers.Authorization).toBe("Api-Key synthetic-adapty-key");
    }

    // Cohort rows: the three money fields of the final ages, linked to the campaign through its attribution key.
    const rows = await cohorts(adapty.id);
    expect(rows.every((row) => row.scope === "campaign" && row.businessCampaignId !== null && row.projectId === productA.id)).toBe(true);
    const at = (key: string, day: string, age: number) => rows.find((row) => row.dedupeKey === `src:${adapty.id}:c:campaign:${key}:${day}:${age}`);
    // 27 Sep: 26 installs × 6.00 $ at day 60 (synthetic), proceeds 85 %, net revenue 75 %.
    expect(at(C1, "2026-09-27", 60)).toMatchObject({
      businessCampaignId: campaignId(C1), grossCents: "15600.0000000", proceedsCents: "13260.0000000", netCents: "11700.0000000",
      installs: 26, paidSubscribers: 2, revision: 1,
    });
    expect(at(C1, "2026-09-27", 60)!.measuredAt.toISOString()).toBe(clock.toISOString());
    // 5 Oct had no install from the campaign: zero rows for its final ages (day 60 is not final yet).
    expect(rows.filter((row) => row.businessCampaignId === campaignId(C1) && row.installDay === "2026-10-05").map((row) => [row.ageDays, row.grossCents, row.installs]))
      .toEqual(expect.arrayContaining([[7, "0.0000000", 0], [45, "0.0000000", 0]]));
    expect(at(C1, "2026-10-05", 60)).toBeUndefined();
    // The young campaign: day 14 of 10 Nov is final, day 7 only of 20 Nov; 21 Nov has no final value yet.
    expect(rows.filter((row) => row.businessCampaignId === campaignId(C2) && row.installDay === "2026-11-10").map((row) => row.ageDays).sort((a, b) => a - b)).toEqual([7, 14]);
    expect(rows.filter((row) => row.installDay === "2026-11-21")).toHaveLength(0);

    // Funnel rows per campaign and install day (zeros kept), the app's installs, an unknown campaign's row unlinked.
    const trials = await measures(adapty.id, "trials_started_by_install");
    const onDay = (list: typeof trials, day: string) => list.filter((row) => row.day === day).map((row) => [row.businessCampaignId, row.value]);
    expect(onDay(trials, "2026-11-27")).toEqual(expect.arrayContaining([
      [campaignId(C1), "6.0000000"], [campaignId(C2), "3.0000000"], [null, "1.0000000"],
    ]));
    const paid = await measures(adapty.id, "new_paid_by_install");
    expect(onDay(paid, "2026-11-27")).toEqual(expect.arrayContaining([[campaignId(C1), "2.0000000"], [campaignId(C2), "1.0000000"], [null, "0.0000000"]]));
    const installs = await measures(adapty.id, "installs");
    expect(installs).toHaveLength(88);
    expect(installs.find((row) => row.day === "2026-11-27")).toMatchObject({ value: "93.0000000", businessCampaignId: null });

    // The phase-1a rows of the same days stay: the funnel batches replace only their own metrics.
    for (const metric of ["new_paid_subscribers", "trials_started"]) {
      const window = await measures(adapty.id, metric);
      expect(window.length).toBeGreaterThan(0);
      expect(window.every((row) => Number(row.value) > 0)).toBe(true);
    }
    const ledger = await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, adapty.id));
    expect(ledger).toHaveLength(21);
    expect(ledger.every((row) => row.revision === 1)).toBe(true);

    // One activity row per batch: the window, one cohort batch and three runs of funnel days; days and counts only.
    const pulled = (await pulledDetails(adapty.id)).filter((details) => details.batchKey.endsWith(`:${clock.toISOString()}`));
    expect(pulled.map(batchKind).sort()).toEqual(["2026-11-21", "cohorts1", "funnel", "funnel", "funnel"]);
    for (const details of pulled) {
      expect(Object.keys(details).every((key) => ["sourceId", "batchKey", "window", "cohortWindow", "counts"].includes(key))).toBe(true);
    }
    expect(pulled.find((details) => batchKind(details) === "cohorts1")!.cohortWindow).toEqual({ from: "2026-09-01", to: "2026-11-20" });
    expect(pulled.filter((details) => batchKind(details) === "funnel").map((details) => details.window).sort((a, b) => (a.from < b.from ? -1 : 1))).toEqual([
      { from: "2026-09-01", to: "2026-10-01" }, { from: "2026-10-02", to: "2026-11-01" }, { from: "2026-11-02", to: "2026-11-27" },
    ]);

    // Every read of the day is done: the next pull is tomorrow's.
    const row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ failureCount: 0, statusCode: null, connectionStatus: "connected", lastDataDay: "2026-11-27", leaseToken: null });
    expect(row.nextPullAt?.toISOString()).toBe(tomorrowSeven());
  });

  it("re-reads only the recent days after a restart, updates a changed value in place and zeroes a campaign the funnel drops", async () => {
    const { adapty, campaignId } = await seed();
    const first = world();
    await service(first.fetcher).runDue(signal());

    // The same day, a restarted server (no memory of the day's reads): the stored deadline brings the source back, and the
    // markers keep the older days from being read again.
    clock = later(10);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const second = world();
    second.state.revenueBump.set(`${C1}:2026-11-13`, 1);
    second.state.funnelDrop.add(`${C2}:2026-11-20`);
    await service(second.fetcher).runDue(signal());
    expect(returnsReads(second.calls).filter((key) => key.startsWith("cohort"))).toEqual([
      `cohort:${C1}:2026-09-27:2026-11-20`, `cohort:${C2}:2026-11-10:2026-11-20`,
    ]);
    expect(returnsReads(second.calls).filter((key) => key.startsWith("funnel"))).toHaveLength(30);

    const rows = await cohorts(adapty.id);
    const changed = rows.filter((row) => row.businessCampaignId === campaignId(C1) && row.installDay === "2026-11-13");
    // 13 Nov: 26 installs; days 7 and 14 are final, each 26 $ higher now (synthetic), updated in place.
    expect(changed.map((row) => [row.ageDays, row.grossCents, row.revision]).sort()).toEqual([[14, "6240.0000000", 2], [7, "4420.0000000", 2]].sort());
    expect(rows.filter((row) => row.revision > 1)).toHaveLength(2);
    const trials = await measures(adapty.id, "trials_started_by_install");
    expect(trials.find((row) => row.day === "2026-11-20" && row.businessCampaignId === campaignId(C2))).toMatchObject({ value: "0.0000000", revision: 2 });
    expect(trials.find((row) => row.day === "2026-11-21" && row.businessCampaignId === campaignId(C2))).toMatchObject({ value: "3.0000000", revision: 1 });

    // The second claim's batches (their keys end with its attempt time; rows of one transaction share created_at).
    const secondClaim = (await pulledDetails(adapty.id)).filter((details) => details.batchKey.endsWith(`:${clock.toISOString()}`));
    expect(secondClaim.map(batchKind).sort()).toEqual(["2026-11-21", "cohorts1", "funnel"]);
    expect(secondClaim.find((details) => batchKind(details) === "cohorts1")!.counts.cohorts).toMatchObject({ inserted: 0, updated: 2 });
    // The window re-read leaves the funnel's rows of its days alone; the funnel run zeroes one dropped campaign-day pair.
    expect(secondClaim.find((details) => batchKind(details) === "2026-11-21")!.counts.measures).toMatchObject({ zeroed: 0 });
    expect(secondClaim.find((details) => batchKind(details) === "funnel")!.counts.measures).toMatchObject({ zeroed: 2 });
  });

  it("re-reads recent install days until day 61, reads older days once, and again only for a lost day-60 row", async () => {
    const { adapty, campaignId } = await seed();
    const account = world();
    const s = service(account.fetcher);
    await s.runDue(signal());
    const firstDay = account.calls.length;

    // The next day: the re-read window moved by one day; the older days hold their day-60 rows, so none is read again.
    clock = new Date(START.getTime() + DAY_MS);
    account.cohort.asOfDay = "2026-11-28";
    await s.runDue(signal());
    const nextDay = returnsReads(account.calls.slice(firstDay));
    expect(nextDay.filter((key) => key.startsWith("cohort"))).toEqual([`cohort:${C1}:2026-09-28:2026-11-21`, `cohort:${C2}:2026-11-10:2026-11-21`]);
    expect(nextDay.filter((key) => key.startsWith("funnel"))).toEqual(
      Array.from({ length: 30 }, (_unused, index) => `funnel:${addDays("2026-11-28", -index)}`),
    );
    // 28 Sep reached day 60 (final on the 27th) and day 61 today: its day-60 row was read on both days.
    expect((await cohorts(adapty.id)).find((row) => row.dedupeKey === `src:${adapty.id}:c:campaign:${C1}:2026-09-28:60`)).toBeDefined();

    // A lost day-60 row of an older day: the range that holds it is read once more, nothing else.
    await db.delete(businessCohortReturns).where(and(
      eq(businessCohortReturns.businessCampaignId, campaignId(C1)), eq(businessCohortReturns.installDay, "2026-09-10"), eq(businessCohortReturns.ageDays, 60),
    ));
    const before = account.calls.length;
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    await s.runDue(signal());
    expect(returnsReads(account.calls.slice(before))).toEqual([`cohort:${C1}:2026-09-01:2026-09-27`]);
    expect((await cohorts(adapty.id)).filter((row) => row.installDay === "2026-09-10" && row.ageDays === 60)).toHaveLength(1);
  });

  it("spreads a day's reads over passes within the request budget, never repeats one, then waits for tomorrow", async () => {
    const { adapty } = await seed();
    const account = world();
    // The window costs 10 requests, so each claim has 20 for the 91 reads of the day: five claims.
    const s = service(account.fetcher, { requestBudget: 30 });
    for (let pass = 1; pass <= 5; pass += 1) {
      await s.runDue(signal());
      const row = await sourceRow(adapty.id);
      if (pass < 5) expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());
      else expect(row.nextPullAt?.toISOString()).toBe(tomorrowSeven());
      expect(row.leaseToken).toBeNull();
    }
    const reads = returnsReads(account.calls);
    expect(reads).toHaveLength(91);
    expect(new Set(reads).size).toBe(91);
    // Every claim reads its window first (the 7-day re-send of phase 1a stays as it was).
    expect(account.calls.filter((call) => call.kind === "analytics")).toHaveLength(50);
    expect(account.calls.slice(0, 10).every((call) => call.kind === "analytics")).toBe(true);
    // Nothing is due before tomorrow.
    await s.runDue(signal());
    expect(account.calls).toHaveLength(141);
    expect(await s.nextDeadline()).toBe(Date.parse(tomorrowSeven()));
  });

  it("starts no read past the claim's time budget, and never loops on a claim whose windows used the whole budget", async () => {
    const { adapty } = await seed();
    const account = world();
    // Each returns request takes 20 s (synthetic clock): with a 60-second budget the claim makes three reads.
    account.state.fail = (call) => {
      if (call.kind !== "analytics") clock = new Date(clock.getTime() + 20_000);
      return undefined;
    };
    await service(account.fetcher, { returnsTimeBudgetMs: 60_000 }).runDue(signal());
    expect(returnsReads(account.calls)).toHaveLength(3);
    let row = await sourceRow(adapty.id);
    expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());
    expect(row.failureCount).toBe(0);

    // The window takes the whole budget: no read fits, so the day's reads wait for the next pull instead of a 5-second loop.
    account.state.fail = null;
    const before = account.calls.length;
    await service(account.fetcher, { requestBudget: 10 }).runDue(signal());
    expect(account.calls.slice(before).every((call) => call.kind === "analytics")).toBe(true);
    row = await sourceRow(adapty.id);
    expect(row.nextPullAt?.toISOString()).toBe(tomorrowSeven());
  });

  it("continues a day's reads after a restart without reading an older day twice", async () => {
    const { adapty } = await seed();
    const account = world();
    const options = { requestBudget: 30 };
    const before = service(account.fetcher, options);
    await before.runDue(signal());
    await before.runDue(signal());
    const firstTwo = returnsReads(account.calls);
    expect(firstTwo).toHaveLength(40);
    // A new process: the day's recent re-reads run again, the older days already written are not read again.
    const after = service(account.fetcher, options);
    for (let pass = 0; pass < 10 && (await sourceRow(adapty.id)).nextPullAt?.toISOString() === clock.toISOString(); pass += 1) {
      await after.runDue(signal());
    }
    const all = returnsReads(account.calls);
    const repeated = all.filter((key, index) => all.indexOf(key) !== index);
    expect(repeated.every((key) => key === `cohort:${C1}:2026-09-27:2026-11-20` || key === `cohort:${C2}:2026-11-10:2026-11-20` || key >= "funnel:2026-10-29")).toBe(true);
    expect(repeated).toHaveLength(32);
    expect(new Set(all).size).toBe(91);
    expect((await sourceRow(adapty.id)).nextPullAt?.toISOString()).toBe(tomorrowSeven());
  });

  it("keeps the window and the earlier reads when a read fails, and retries the failed read last", async () => {
    const { adapty, campaignId } = await seed();
    const account = world();
    let failed = false;
    account.state.fail = (call) => {
      if (!failed && call.kind === "cohort" && (call.body.filters.attribution_campaign as string[])[0] === C2) {
        failed = true;
        return new Response("{}", { status: 503 });
      }
      return undefined;
    };
    const s = service(account.fetcher);
    await s.runDue(signal());
    let row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ failureCount: 1, statusCode: "provider_unavailable", connectionStatus: "connected", leaseToken: null });
    expect(row.nextPullAt?.toISOString()).toBe(later(5).toISOString());
    expect(await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, adapty.id))).toHaveLength(21);
    const written = await cohorts(adapty.id);
    expect(written.some((entry) => entry.businessCampaignId === campaignId(C1))).toBe(true);
    expect(written.some((entry) => entry.businessCampaignId === campaignId(C2))).toBe(false);

    const firstClaim = account.calls.length;
    clock = later(5);
    await s.runDue(signal());
    const retry = returnsReads(account.calls.slice(firstClaim));
    expect(retry).not.toContain(`cohort:${C1}:2026-09-27:2026-11-20`);
    expect(retry[retry.length - 1]).toBe(`cohort:${C2}:2026-11-10:2026-11-20`);
    expect(retry).toHaveLength(90);
    row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ failureCount: 0, statusCode: null });
    expect(row.nextPullAt?.toISOString()).toBe(tomorrowSeven());
    expect((await cohorts(adapty.id)).some((entry) => entry.businessCampaignId === campaignId(C2))).toBe(true);
  });

  it("goes on with the day's other reads when one answers in an unknown shape, shows Hata, and retries that read last (2026-12-04)", async () => {
    const { adapty, campaignId } = await seed();
    const account = world();
    let broken = true;
    account.state.fail = (call) => {
      if (broken && call.kind === "cohort" && (call.body.filters.attribution_campaign as string[])[0] === C2) {
        return new Response(JSON.stringify({ data: "not a list" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return undefined;
    };
    const s = service(account.fetcher);
    await s.runDue(signal());
    let row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ connectionStatus: "error", statusCode: "response_shape", failureCount: 1, leaseToken: null });
    // Every planned read was made: the broken answer stopped neither the funnel reads nor the older install days.
    expect(new Set(returnsReads(account.calls)).size).toBe(91);
    const written = await cohorts(adapty.id);
    expect(written.some((entry) => entry.businessCampaignId === campaignId(C1))).toBe(true);
    expect(written.some((entry) => entry.businessCampaignId === campaignId(C2))).toBe(false);
    expect(await measures(adapty.id, "installs")).toHaveLength(88);

    // The next claim makes only the failed read (the day's others are done); it answers now, and the source recovers.
    broken = false;
    const firstClaim = account.calls.length;
    clock = new Date(row.nextPullAt!.getTime());
    await s.runDue(signal());
    expect(returnsReads(account.calls.slice(firstClaim))).toEqual([`cohort:${C2}:2026-11-10:2026-11-20`]);
    row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ connectionStatus: "connected", statusCode: null, failureCount: 0 });
    expect((await cohorts(adapty.id)).some((entry) => entry.businessCampaignId === campaignId(C2))).toBe(true);
  });

  it("writes the window and the other reads when the writer refuses a returns batch, and shows Hata", async () => {
    const { adapty } = await seed();
    const account = world();
    const real = adaptyReturnsReader({ spacer: zeroSpacer });
    // A provider bug: a cohort row at an age that does not exist. The writer refuses that batch, and only that batch.
    const broken: BusinessPullReturnsReader = {
      ...real,
      async campaignCohorts(input) {
        const rows = await real.campaignCohorts(input);
        return rows.map((entry, index): NormalizedBusinessBatch["cohorts"][number] => (index === 0 ? { ...entry, ageDays: 8 } : entry));
      },
    };
    const s = service(account.fetcher, { providers: { adapty: provider(broken) } });
    await s.runDue(signal());
    const row = await sourceRow(adapty.id);
    expect(row).toMatchObject({ connectionStatus: "error", statusCode: "response_shape", failureCount: 1 });
    expect(row.nextPullAt?.toISOString()).toBe(later(360).toISOString());
    expect(await cohorts(adapty.id)).toHaveLength(0);
    expect(await measures(adapty.id, "installs")).toHaveLength(88);
    expect(await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, adapty.id))).toHaveLength(21);
    const errors = await db.select().from(activityLog).where(and(eq(activityLog.entityId, adapty.id), eq(activityLog.action, "business_finance.source_error")));
    expect(errors.map((entry) => entry.details)).toEqual([{ sourceId: adapty.id, code: "response_shape" }]);
  });

  it("reads nothing without a connected Adapty source, and no returns while the phase is off", async () => {
    const { adapty } = await seed({ adapty: { connectionStatus: "not_connected", connectedAt: null, nextPullAt: null } });
    const account = world();
    const s = service(account.fetcher);
    await s.runDue(signal());
    expect(account.calls).toHaveLength(0);
    expect(await s.nextDeadline()).toBeNull();

    // Connected: with the returns reads off only the window is read; by default they follow the phase flag.
    await db.update(businessDataSources).set({ connectionStatus: "connected", connectedAt: clock, nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    await service(account.fetcher, { returnsReads: false }).runDue(signal());
    expect(account.calls).toHaveLength(10);
    expect(await cohorts(adapty.id)).toHaveLength(0);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const byDefault = businessFinancePullService(db, {
      now: () => clock,
      resolveKey: async () => ({ ok: true, value: "synthetic-adapty-key" }),
      providers: { adapty: provider() },
      fetcher: account.fetcher,
    });
    await byDefault.runDue(signal());
    expect(returnsReads(account.calls).length > 0).toBe(BUSINESS_FINANCE_FEATURES.returns);
  });

  it("links a cohort row written before its campaign once the campaign arrives, without touching its amounts", async () => {
    const { adapty, apple } = await seed({ campaigns: [] });
    const lease = "6b2f3c1e-0d3a-4f1b-9a51-2f8f0c4e7d10";
    await db.update(businessDataSources).set({ leaseToken: lease, leaseExpiresAt: later(10) }).where(eq(businessDataSources.id, adapty.id));
    const batch: NormalizedBusinessBatch = {
      batchKey: `pull:${adapty.id}:cohorts1:2026-10-01:2026-10-01:${clock.toISOString()}`,
      window: { from: "2026-10-01", to: "2026-10-01" }, currency: "USD", providerTimeZone: null, ledger: [], measures: [], campaigns: [],
      cohorts: [{ scope: "campaign", campaignKey: UNKNOWN, installDay: "2026-10-01", ageDays: 7, grossCents: "1000.0000000", proceedsCents: "850.0000000", netCents: "750.0000000" }],
      cohortWindow: { from: "2026-10-01", to: "2026-10-01" },
    };
    const write = () => db.transaction(async (tx) => ingestBusinessBatch(tx as unknown as Db, [], {
      companyId: adapty.companyId, source: adapty, writer: { kind: "pull", leaseToken: lease }, batch, now: clock, replaces: BUSINESS_RETURNS_COHORT_REPLACES,
    }));
    expect((await write()).cohorts).toEqual({ inserted: 1, updated: 0, unchanged: 0 });
    expect((await cohorts(adapty.id))[0]).toMatchObject({ businessCampaignId: null, revision: 1 });
    const [arrived] = await db.insert(businessCampaigns).values({
      companyId: adapty.companyId, sourceId: apple.id, externalId: UNKNOWN, name: `Kampanya ${UNKNOWN}`, channel: "apple_ads",
      projectId: adapty.projectId, firstSeenDay: "2026-10-01", lastSeenDay: "2026-10-01",
    }).returning();
    expect((await write()).cohorts).toEqual({ inserted: 0, updated: 1, unchanged: 0 });
    expect((await cohorts(adapty.id))[0]).toMatchObject({ businessCampaignId: arrived!.id, grossCents: "1000.0000000", revision: 2 });
    expect((await write()).cohorts).toEqual({ inserted: 0, updated: 0, unchanged: 1 });
  });

  it("reads Apple campaigns of the source's product by their attribution key and links a funnel row once its campaign arrives", async () => {
    const { adapty, apple, productB } = await seed({
      campaigns: [
        { externalId: C1, channel: "apple_ads", firstSeenDay: "2026-09-01", lastSeenDay: "2026-11-27" },
        { externalId: "1500000006", channel: "apple_ads", attributionKey: "AK-6", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "2500000001", channel: "meta", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "2500000002", channel: "meta", attributionKey: "AK-9", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "1500000011", channel: "apple_ads", projectId: null, firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "1234567890", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "1500000021", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "1500000022", channel: "apple_ads", attributionKey: "1500000021", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
        { externalId: "1500000031", channel: "apple_ads", firstSeenDay: "2026-02-01", lastSeenDay: "2026-03-01" },
      ],
    });
    await db.update(businessCampaigns).set({ projectId: productB.id }).where(eq(businessCampaigns.externalId, "1500000011"));
    const campaigns = await loadBusinessReturnsCampaigns(db, adapty, { asOfDay: "2026-11-27", reader: adaptyReturnsReader() });
    // The owner's attribution key wins; a meta campaign needs one; another product, Apple's test id, a key two campaigns
    // share and a campaign that stopped long ago are left out.
    expect(campaigns.map((campaign) => campaign.key).sort()).toEqual([C1, "AK-6", "AK-9"]);

    const account = world();
    await service(account.fetcher).runDue(signal());
    expect(account.calls.filter((call) => call.kind === "cohort").map((call) => (call.body.filters.attribution_campaign as string[])[0]))
      .toEqual(expect.arrayContaining([C1, "AK-6", "AK-9"]));
    const unknownRow = async () => (await measures(adapty.id, "trials_started_by_install"))
      .find((row) => row.day === "2026-11-27" && row.dedupeKey.includes(`:${UNKNOWN}:`));
    expect(await unknownRow()).toMatchObject({ businessCampaignId: null, value: "1.0000000" });

    // The campaign arrives with the next device batch; the next read of that day links the row it wrote before.
    const [arrived] = await db.insert(businessCampaigns).values({
      companyId: adapty.companyId, sourceId: apple.id, externalId: UNKNOWN, name: `Kampanya ${UNKNOWN}`, channel: "apple_ads",
      projectId: adapty.projectId, firstSeenDay: "2026-11-27", lastSeenDay: "2026-11-27",
    }).returning();
    clock = later(10);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    await service(world().fetcher).runDue(signal());
    expect(await unknownRow()).toMatchObject({ businessCampaignId: arrived!.id, value: "1.0000000", revision: 2 });
  });

  // Phase-2 integration, decision 2 (2026-11-29): the screen revenue reads of the campaign money view.
  async function seedScreens(company: { id: string }, adaptyId: string, productId: string, startDate: string | null = "2026-11-01") {
    const [item] = await db.insert(roadmapItems).values({ companyId: company.id, kind: "campaign", title: "Ornek kampanya", status: "live", startDate }).returning();
    const screen = (externalId: string, screenFilter: string, roadmapItemId: string | null) => ({
      companyId: company.id, sourceId: adaptyId, kind: "adapty_screen", screenFilter, externalId, name: `Ekran ${externalId}`, channel: "adapty",
      projectId: productId, roadmapItemId,
    });
    const [placement, paywall, loose] = await db.insert(businessCampaigns).values([
      screen("ornek_yerlesim", "placement_id", item!.id),
      screen("ornek-paywall-1", "paywall_id", item!.id),
      // Taken off its campaign (the money settings unlink a removed screen): never read.
      screen("ornek-akis", "flow_id", null),
    ]).returning();
    return { item: item!, placement: placement!, paywall: paywall!, loose: loose! };
  }
  const screenOf = (call: SyntheticReturnsCall) => {
    const filters = call.body.filters as Record<string, unknown>;
    const id = (filters.placement_id ?? filters.paywall_id ?? filters.flow_id) as string[] | undefined;
    return call.kind === "analytics" && id ? `${id[0]}:${(filters.date as string[]).join("..")}` : null;
  };

  it("reads the screens a campaign's money settings name inside the claim, and writes their revenue on the screens", async () => {
    const { adapty, company, productA } = await seed();
    const { item, placement, paywall, loose } = await seedScreens(company, adapty.id, productA.id);
    const account = world();
    await service(account.fetcher).runDue(signal());

    // One analytics request per screen and range: the last 7 days right after the window, the campaign's older days last.
    const screenCalls = account.calls.map(screenOf);
    expect(screenCalls.filter((call): call is string => call !== null)).toEqual([
      "ornek-paywall-1:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-21..2026-11-27",
      "ornek-paywall-1:2026-11-01..2026-11-20", "ornek_yerlesim:2026-11-01..2026-11-20",
    ]);
    expect(screenCalls.slice(10, 12).every((call) => call !== null)).toBe(true);
    expect(screenCalls.slice(-2).every((call) => call !== null)).toBe(true);
    const first = account.calls.find((call) => screenOf(call) !== null)!;
    expect(first.body).toEqual({ chart_id: "revenue", filters: { date: ["2026-11-21", "2026-11-27"], paywall_id: ["ornek-paywall-1"] }, period_unit: "day", format: "json" });
    expect(first.headers).toMatchObject({ Authorization: "Api-Key synthetic-adapty-key", "Adapty-Tz": "Europe/Istanbul" });

    // Every campaign day of both screens (0 kept), on the screen rows, never on the unlinked screen.
    const net = await measures(adapty.id, "screen_revenue_net");
    expect(net).toHaveLength(54);
    expect(net.every((row) => row.value === "700.0000000" && row.unit === "usd_cents" && row.projectId === productA.id)).toBe(true);
    expect(new Set(net.map((row) => row.businessCampaignId))).toEqual(new Set([placement.id, paywall.id]));
    expect(net.some((row) => row.businessCampaignId === loose.id)).toBe(false);
    expect((await measures(adapty.id, "screen_revenue_gross")).every((row) => row.value === "1000.0000000")).toBe(true);
    const screens = (await pulledDetails(adapty.id)).filter((details) => batchKind(details) === "screens");
    expect(screens.map((details) => details.window)).toEqual(expect.arrayContaining([{ from: "2026-11-21", to: "2026-11-27" }, { from: "2026-11-01", to: "2026-11-20" }]));
    expect((await sourceRow(adapty.id)).nextPullAt?.toISOString()).toBe(tomorrowSeven());

    // The campaign money view reads them: both screens on every day of the campaign so far.
    const [settings] = await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, company.id));
    const money = await computeBusinessCampaignMoney(db, { companyId: company.id, settings: settings!, item, now: clock });
    expect([money.revenueFirstDay, money.revenueThroughDay, money.revenueDays.length]).toEqual(["2026-11-01", "2026-11-27", 27]);
    expect(money.revenueDays.every((day) => day.cents === "1400.0000000")).toBe(true);

    // The next day only the last 7 days are read again; the older days hold their rows.
    const before = account.calls.length;
    clock = new Date(START.getTime() + DAY_MS);
    account.cohort.asOfDay = "2026-11-28";
    await service(account.fetcher).runDue(signal());
    expect(account.calls.slice(before).map(screenOf).filter((call) => call !== null)).toEqual([
      "ornek-paywall-1:2026-11-22..2026-11-28", "ornek_yerlesim:2026-11-22..2026-11-28",
    ]);
  });

  it("replaces only the screens a batch read, reads a refund-heavy day as 0, and reads no screen without a connected source", async () => {
    const { adapty, company, productA } = await seed({ campaigns: [] });
    const { placement, paywall } = await seedScreens(company, adapty.id, productA.id);
    const account = world();
    await service(account.fetcher).runDue(signal());
    expect(await measures(adapty.id, "screen_revenue_net")).toHaveLength(54);

    // The paywall leaves the campaign; the placement's days come back refund-heavy (synthetic negative amounts).
    await db.update(businessCampaigns).set({ roadmapItemId: null }).where(eq(businessCampaigns.id, paywall.id));
    account.state.fail = (call) => {
      if (!screenOf(call)?.startsWith("ornek_yerlesim")) return undefined;
      const answer = syntheticAdaptyAnswer(call.body as unknown as SyntheticAdaptyBody, { perDay: { gross: -5, proceeds: -4, net: -3 } });
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    };
    clock = later(10);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const before = account.calls.length;
    await service(account.fetcher).runDue(signal());
    expect(account.calls.slice(before).map(screenOf).filter((call) => call !== null)).toEqual(["ornek_yerlesim:2026-11-21..2026-11-27"]);
    const net = await measures(adapty.id, "screen_revenue_net");
    const recent = (screenId: string) => net.filter((row) => row.businessCampaignId === screenId && row.day >= "2026-11-21");
    expect(recent(placement.id).map((row) => [row.value, row.revision])).toEqual(Array.from({ length: 7 }, () => ["0.0000000", 2]));
    // The placement's batch covered the same days, but the paywall's rows stay as they were (never zeroed).
    expect(recent(paywall.id).map((row) => [row.value, row.revision])).toEqual(Array.from({ length: 7 }, () => ["700.0000000", 1]));

    // A source that is not connected is never claimed, so its screens are never read.
    account.state.fail = null;
    await db.update(businessDataSources).set({ connectionStatus: "not_connected", nextPullAt: null }).where(eq(businessDataSources.id, adapty.id));
    const idle = account.calls.length;
    await service(account.fetcher).runDue(signal());
    expect(account.calls).toHaveLength(idle);
  });

  // Review 2, decision D (2026-11-29): the owner's re-pull and a corrected screen filter reach the returns data.
  const screenCalls = (calls: SyntheticReturnsCall[]) => calls.map(screenOf).filter((call): call is string => call !== null);
  /** Screen reads (analytics with a screen filter) answered with other made-up daily amounts, as a recalculation would. */
  const screensAnswer = (perDay: { gross: number; proceeds: number; net: number }, only?: (filters: Record<string, unknown>) => boolean) =>
    (call: SyntheticReturnsCall) => {
      if (screenOf(call) === null || (only && !only(call.body.filters as Record<string, unknown>))) return undefined;
      const answer = syntheticAdaptyAnswer(call.body as unknown as SyntheticAdaptyBody, { perDay });
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    };
  const moneyOf = async (companyId: string, item: typeof roadmapItems.$inferSelect) => {
    const [settings] = await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, companyId));
    return computeBusinessCampaignMoney(db, { companyId, settings: settings!, item, now: clock });
  };

  it("re-reads the returns data of the owner's re-pull days once: the cohorts 60 days back, the funnel and the screens", async () => {
    const { adapty, company, productA, campaignId } = await seed();
    const { item } = await seedScreens(company, adapty.id, productA.id);
    const account = world();
    const s = service(account.fetcher);
    await s.runDue(signal());
    const sep16 = async () => (await cohorts(adapty.id)).find((row) => row.dedupeKey === `src:${adapty.id}:c:campaign:${C1}:2026-09-16:60`)!;
    expect(await sep16()).toMatchObject({ grossCents: "13200.0000000", revision: 1 });

    // Adapty recalculated past days (synthetic: one install day's cohort and every screen day) and the owner re-pulls from
    // 20 Oct, later the same day, in the same process.
    account.state.revenueBump.set(`${C1}:2026-09-16`, 1);
    account.state.fail = screensAnswer({ gross: 10, proceeds: 9, net: 8 });
    clock = later(10);
    await requestBusinessSourceResend(db, { companyId: company.id, sourceId: adapty.id, userId: "synthetic-owner", settings: null, from: "2026-10-20", now: clock });
    const before = account.calls.length;
    await s.runDue(signal());
    const repull = account.calls.slice(before);
    // The ledger days first (the regular window and two re-read windows), then the returns reads of the asked days: the
    // cohorts of the install days from 21 Aug (their day-60 values hold purchases from 20 Oct on), the funnel and the
    // screens from 20 Oct, the recent re-reads this process already made today included.
    expect(repull.filter((call) => call.kind === "analytics" && screenOf(call) === null)).toHaveLength(30);
    expect(returnsReads(repull).filter((key) => key.startsWith("cohort"))).toEqual([
      `cohort:${C1}:2026-09-27:2026-11-20`, `cohort:${C2}:2026-11-10:2026-11-20`, `cohort:${C1}:2026-09-01:2026-09-26`,
    ]);
    expect(returnsReads(repull).filter((key) => key.startsWith("funnel"))).toEqual([
      ...Array.from({ length: 30 }, (_unused, index) => `funnel:${addDays("2026-11-27", -index)}`),
      ...Array.from({ length: 9 }, (_unused, index) => `funnel:${addDays("2026-10-28", -index)}`),
    ]);
    expect(screenCalls(repull)).toEqual([
      "ornek-paywall-1:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-21..2026-11-27",
      "ornek-paywall-1:2026-11-01..2026-11-20", "ornek_yerlesim:2026-11-01..2026-11-20",
    ]);
    // The recalculated values reach the rows in place: 22 installs × 7,00 $ at day 60, and 8 $ net a screen-day.
    expect(await sep16()).toMatchObject({ businessCampaignId: campaignId(C1), grossCents: "15400.0000000", netCents: "11550.0000000", revision: 2 });
    const money = await moneyOf(company.id, item);
    expect(money.revenueDays).toHaveLength(27);
    expect(money.revenueDays.every((day) => day.cents === "1600.0000000")).toBe(true);
    expect((await sourceRow(adapty.id)).resendFrom).toBeNull();

    // A restarted server: every asked day counts as read now (the writer marked the rows it read again, changed or not),
    // so only the recent days are read, as on any day.
    clock = later(20);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const restartAt = account.calls.length;
    await service(account.fetcher).runDue(signal());
    const restarted = account.calls.slice(restartAt);
    expect(returnsReads(restarted).filter((key) => key.startsWith("cohort"))).toEqual([`cohort:${C1}:2026-09-27:2026-11-20`, `cohort:${C2}:2026-11-10:2026-11-20`]);
    expect(returnsReads(restarted).filter((key) => key.startsWith("funnel"))).toHaveLength(30);
    expect(screenCalls(restarted)).toEqual(["ornek-paywall-1:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-21..2026-11-27"]);
  });

  it("reads a screen's older days again under its corrected filter, and no other screen's", async () => {
    const { adapty, company, productA } = await seed({ campaigns: [] });
    const { item, placement, paywall } = await seedScreens(company, adapty.id, productA.id);
    const account = world();
    const s = service(account.fetcher);
    await s.runDue(signal());

    // The placement's id was saved under the wrong filter; a marketing decider corrects it (the flow answers 9 $ a day).
    clock = later(10);
    const saved = await updateBusinessCampaignMoneySettings(db, {
      companyId: company.id, roadmapItemId: item.id, userId: "synthetic-decider", now: clock,
      body: {
        screens: [
          { sourceId: adapty.id, filter: "paywall_id", externalId: "ornek-paywall-1", label: "Ekran ornek-paywall-1" },
          { sourceId: adapty.id, filter: "flow_id", externalId: "ornek_yerlesim", label: "Ekran ornek_yerlesim" },
        ],
      },
    });
    expect(saved).toEqual({ changed: ["screens"], screenCount: 2 });
    account.state.fail = screensAnswer({ gross: 12, proceeds: 10, net: 9 }, (filters) => filters.flow_id !== undefined);
    clock = later(20);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const before = account.calls.length;
    await s.runDue(signal());
    const corrected = account.calls.slice(before);
    // The same day and process: the corrected screen's recent days and every older campaign day, with the new filter.
    expect(screenCalls(corrected)).toEqual(["ornek_yerlesim:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-01..2026-11-20"]);
    expect(corrected.filter((call) => screenOf(call) !== null).every((call) => (call.body.filters as Record<string, unknown>).flow_id !== undefined)).toBe(true);
    const net = await measures(adapty.id, "screen_revenue_net");
    expect(net.filter((row) => row.businessCampaignId === placement.id).map((row) => row.value)).toEqual(Array(27).fill("900.0000000"));
    expect(net.filter((row) => row.businessCampaignId === paywall.id).map((row) => row.value)).toEqual(Array(27).fill("700.0000000"));
    expect((await moneyOf(company.id, item)).revenueDays.every((day) => day.cents === "1600.0000000")).toBe(true);

    // A restarted server reads the recent days only: every older day was read under the new filter.
    clock = later(30);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    const restartAt = account.calls.length;
    await service(account.fetcher).runDue(signal());
    expect(screenCalls(account.calls.slice(restartAt))).toEqual(["ornek-paywall-1:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-21..2026-11-27"]);
  });

  it("reads the older days a screen of a campaign without a start holds again after its filter changes", async () => {
    // Six days earlier the campaign's screens were read for the first time (their last 7 days), and again today.
    clock = new Date(START.getTime() - 6 * DAY_MS);
    const { adapty, company, productA } = await seed({ campaigns: [] });
    const { item, placement } = await seedScreens(company, adapty.id, productA.id, null);
    const account = world("2026-11-21");
    const s = service(account.fetcher);
    await s.runDue(signal());
    clock = START;
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    let before = account.calls.length;
    await s.runDue(signal());
    // The days it holds (15–27 Nov) are read: only the last 7 days, as before.
    expect(screenCalls(account.calls.slice(before))).toEqual(["ornek-paywall-1:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-21..2026-11-27"]);

    clock = later(10);
    await updateBusinessCampaignMoneySettings(db, {
      companyId: company.id, roadmapItemId: item.id, userId: "synthetic-decider", now: clock,
      body: {
        screens: [
          { sourceId: adapty.id, filter: "paywall_id", externalId: "ornek-paywall-1", label: "Ekran ornek-paywall-1" },
          { sourceId: adapty.id, filter: "paywall_id", externalId: "ornek_yerlesim", label: "Ekran ornek_yerlesim" },
        ],
      },
    });
    account.state.fail = screensAnswer({ gross: 12, proceeds: 10, net: 9 }, (filters) => (filters.paywall_id as string[] | undefined)?.[0] === "ornek_yerlesim");
    clock = later(20);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    before = account.calls.length;
    await s.runDue(signal());
    // No start date, so no campaign days before them, but the days the screen already holds are read again.
    expect(screenCalls(account.calls.slice(before))).toEqual(["ornek_yerlesim:2026-11-21..2026-11-27", "ornek_yerlesim:2026-11-15..2026-11-20"]);
    const net = (await measures(adapty.id, "screen_revenue_net")).filter((row) => row.businessCampaignId === placement.id);
    expect(net.map((row) => row.day).sort()).toEqual(Array.from({ length: 13 }, (_unused, index) => addDays("2026-11-15", index)));
    expect(net.every((row) => row.value === "900.0000000")).toBe(true);
  });
});
