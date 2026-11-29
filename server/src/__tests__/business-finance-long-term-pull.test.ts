import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessFinanceSettings,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { addDays } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { businessFinancePullService } from "../services/business-finance/pull-service.js";
import { nextDailyPullAt, type BusinessPullProvider, type BusinessPullReturnsReader } from "../services/business-finance/pull-schedule.js";
import { loadBusinessLongTermReads } from "../services/business-finance/long-term-reads.js";
import { adaptyPullProvider, createAdaptyRequestSpacer, pullAdaptyWindow } from "../services/business-finance/providers/adapty.js";
import { adaptyReturnsReader } from "../services/business-finance/providers/adapty-returns.js";
import { requestBusinessSourceResend } from "../services/business-finance/source-actions.js";
import { syntheticAdaptyReturnsFetcher, type SyntheticReturnsCall } from "./fixtures/business-finance/adapty-returns-synthetic.js";

// Fork (finance, phase 3): the server pull reads cohort ages beyond 60 days (doc/business-finance.md §6.5, §8.8.2's
// phase-3 row, §13.3 item 27): per campaign and for the app's every install, in month chunks at least 120 days old, inside
// the claim's budget, once per age, and never for a source that is not connected. Synthetic data only ("Ornek sirket",
// made-up campaign ids, installs and amounts); no test calls Adapty.
const START = new Date("2026-11-28T05:00:00.000Z"); // 08:00 in Istanbul: asOfDay 2026-11-27; UTC today − 400 = 2025-10-24
const DAY_MS = 86_400_000;
const C1 = "1500000001";
const C2 = "1500000002";
const LONG_AGES = [60, 120, 180, 270, 365];
const support = await getEmbeddedPostgresTestSupport();

describe.skipIf(!support.supported)("finance long-term pull (doc/business-finance.md §6.5, §8.8.2 phase 3)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let clock = START;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-long-term-pull");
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
  const seen: Record<string, [string, string]> = { [C1]: ["2026-04-01", "2026-11-27"], [C2]: ["2026-11-10", "2026-11-27"] };

  /**
   * The synthetic account: C1 installs 20 a day on its seen days, C2 12, the app 100 a day (none on the 10th); revenue per
   * install 0,60 $ at day 60 and 0,10 $ more every 60 days. `cohort.asOfDay` moves with the test's clock.
   */
  function world(answer?: (call: SyntheticReturnsCall, index: number) => Response | undefined) {
    const installs = (key: string, day: string) => {
      if (key === "") return Number(day.slice(8, 10)) === 10 ? 0 : 100;
      const span = seen[key];
      return span && day >= span[0] && day <= span[1] ? (key === C1 ? 20 : 12) : 0;
    };
    const cohort = { asOfDay: "2026-11-27", installs, revenuePerInstall: (period: number) => 0.6 + Math.floor(Math.max(0, period - 60) / 60) * 0.1 };
    const synthetic = syntheticAdaptyReturnsFetcher({
      analytics: { perDay: { gross: 10, proceeds: 8.5, net: 7 }, counts: { subscriptions_new: 4, trials_new: 3 } },
      cohort,
      funnel: { campaigns: () => [] },
      ...(answer ? { answer } : {}),
    });
    return { ...synthetic, cohort };
  }

  const zeroSpacer = createAdaptyRequestSpacer(0);
  const provider = (returns: BusinessPullReturnsReader): BusinessPullProvider => ({
    ...adaptyPullProvider,
    pullWindow: (input) => pullAdaptyWindow({ ...input, spacer: zeroSpacer }),
    returns,
  });
  const service = (fetcher: (url: string, init: RequestInit) => Promise<Response>, longTerm = true) =>
    businessFinancePullService(db, {
      now: () => clock,
      resolveKey: async () => ({ ok: true, value: "synthetic-adapty-key" }),
      providers: { adapty: provider(adaptyReturnsReader({ spacer: zeroSpacer, longTerm })) },
      fetcher,
      returnsReads: true,
      requestBudget: 500,
    });

  async function seed(adaptyFields: Partial<typeof businessDataSources.$inferInsert> = {}) {
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORN" }).returning();
    const [productA] = await db.insert(projects).values({ companyId: company!.id, name: "Ornek uygulama A" }).returning();
    await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: clock, enabledByUserId: "synthetic-owner" });
    const [adapty, apple] = await db.insert(businessDataSources).values([
      {
        companyId: company!.id, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty",
        projectId: productA!.id, connectionStatus: "connected", connectedAt: clock, nextPullAt: clock, lastDataDay: "2026-11-26", ...adaptyFields,
      },
      {
        companyId: company!.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads",
        projectId: productA!.id, connectionStatus: "connected",
      },
    ]).returning();
    const campaigns = await db.insert(businessCampaigns).values([C1, C2].map((externalId) => ({
      companyId: company!.id, sourceId: apple!.id, name: `Kampanya ${externalId}`, externalId, channel: "apple_ads", projectId: productA!.id,
      firstSeenDay: seen[externalId]![0], lastSeenDay: seen[externalId]![1],
    }))).returning();
    return { company: company!, productA: productA!, adapty: adapty!, campaignId: (key: string) => campaigns.find((row) => row.externalId === key)!.id };
  }

  const isLong = (call: SyntheticReturnsCall) => call.kind === "cohort" && JSON.stringify(call.body.renewal_days) === JSON.stringify(LONG_AGES);
  const longReads = (calls: SyntheticReturnsCall[]) =>
    calls.filter(isLong).map((call) => {
      const date = call.body.filters.date as [string, string];
      const campaign = (call.body.filters.attribution_campaign as string[] | undefined)?.[0] ?? "app";
      return `${campaign} ${date[0]}..${date[1]}`;
    });
  const rowsOf = (sourceId: string) => db.select().from(businessCohortReturns).where(eq(businessCohortReturns.sourceId, sourceId));
  const nextDay = async (sourceId: string, account: ReturnType<typeof world>) => {
    clock = new Date(clock.getTime() + DAY_MS);
    account.cohort.asOfDay = addDays(account.cohort.asOfDay, 1);
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, sourceId));
  };

  it("reads every month at least 120 days old for the app and each campaign, after the day's phase-2 reads, and writes final ages only", async () => {
    const { adapty, productA, campaignId } = await seed();
    const account = world();
    await service(account.fetcher).runDue(signal());

    // The app's chunk then C1's per month, newest first, from June 2026 (July's last day turns 120 days old on 28 Nov)
    // back to the writer's oldest day plus the margin (26 Oct 2025). C2 is too young for any long read.
    expect(longReads(account.calls)).toEqual([
      "app 2026-06-01..2026-06-30", `${C1} 2026-06-01..2026-06-30`,
      "app 2026-05-01..2026-05-31", `${C1} 2026-05-01..2026-05-31`,
      "app 2026-04-01..2026-04-30", `${C1} 2026-04-01..2026-04-30`,
      "app 2026-03-01..2026-03-31", "app 2026-02-01..2026-02-28", "app 2026-01-01..2026-01-31",
      "app 2025-12-01..2025-12-31", "app 2025-11-01..2025-11-30", "app 2025-10-26..2025-10-31",
    ]);
    // They come after every phase-2 read of the day.
    const firstLong = account.calls.findIndex(isLong);
    const lastPhase2 = account.calls.map((call, index) => (call.kind !== "analytics" && !isLong(call) ? index : -1)).reduce((a, b) => Math.max(a, b));
    expect(firstLong).toBeGreaterThan(lastPhase2);

    const rows = await rowsOf(adapty.id);
    const app = rows.filter((row) => row.scope === "all");
    expect(app.every((row) => row.projectId === productA.id && row.businessCampaignId === null && LONG_AGES.includes(row.ageDays))).toBe(true);
    // Finality: 27 Nov 2025 is 365 days old on 27 Nov 2026, 28 Nov 2025 is not; a day without installs gets zero rows.
    const ages = (day: string, list = app) => list.filter((row) => row.installDay === day).map((row) => row.ageDays).sort((a, b) => a - b);
    expect(ages("2025-11-27")).toEqual(LONG_AGES);
    expect(ages("2025-11-28")).toEqual([60, 120, 180, 270]);
    expect(app.filter((row) => row.installDay === "2025-12-10").every((row) => row.netCents === "0.0000000" && row.installs === 0)).toBe(true);
    // C1's long rows link to the campaign: 15 Apr has its 60-, 120- and 180-day values (270 days come in January).
    const c1 = rows.filter((row) => row.scope === "campaign" && row.businessCampaignId === campaignId(C1));
    expect(ages("2026-04-15", c1)).toEqual([60, 120, 180]);
    expect(c1.find((row) => row.installDay === "2026-04-15" && row.ageDays === 180)?.grossCents).toBe("1600.0000000");

    // One batch per install month, each with its own cohort window (days only in the activity row, H11).
    const pulled = await db.select().from(activityLog).where(and(eq(activityLog.entityId, adapty.id), eq(activityLog.action, "business_finance.source_pulled")));
    const longBatches = pulled.map((entry) => entry.details as { batchKey: string; cohortWindow?: { from: string; to: string } }).filter((details) => details.batchKey.split(":")[2]!.startsWith("long"));
    expect(longBatches.map((details) => details.cohortWindow)).toEqual(expect.arrayContaining([
      { from: "2026-06-01", to: "2026-06-30" }, { from: "2025-10-26", to: "2025-10-31" },
    ]));
    expect(longBatches).toHaveLength(9);
  });

  it("reads a month again only when it reaches its next age, and again after an owner's re-pull that reaches it", async () => {
    const { company, adapty } = await seed();
    const account = world();
    const pull = service(account.fetcher);
    await pull.runDue(signal());
    const firstDay = account.calls.length;

    // Next morning: only July enters (its last day is now 120 days old); every other month already holds its final ages.
    await nextDay(adapty.id, account);
    await pull.runDue(signal());
    expect(longReads(account.calls.slice(firstDay))).toEqual(["app 2026-07-01..2026-07-31", `${C1} 2026-07-01..2026-07-31`]);
    const secondDay = account.calls.length;
    await nextDay(adapty.id, account);
    await pull.runDue(signal());
    expect(longReads(account.calls.slice(secondDay))).toEqual([]);

    // The owner re-pulls from 1 Aug: rows those days changed (60-day values from 2 Jun, 365-day values from 1 Aug 2025 …)
    // are read again, then nothing. The oldest chunk now starts on 28 Oct 2025 (the writer's limit moved with the days).
    await requestBusinessSourceResend(db, { companyId: company.id, sourceId: adapty.id, userId: "synthetic-owner", settings: null, from: "2026-08-01", now: clock });
    const beforeRepull = account.calls.length;
    await pull.runDue(signal());
    const repull = longReads(account.calls.slice(beforeRepull));
    expect(repull).toEqual(expect.arrayContaining(["app 2026-07-01..2026-07-31", `${C1} 2026-06-01..2026-06-30`, "app 2025-10-28..2025-10-31"]));
    const afterRepull = account.calls.length;
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    await pull.runDue(signal());
    expect(longReads(account.calls.slice(afterRepull))).toEqual([]);
  });

  it("never counts another company's rows as read: each source plans from its own company's cohorts", async () => {
    const { adapty } = await seed();
    // Company B (its source not connected) holds every June row of the same campaign key and of its own app.
    const [companyB] = await db.insert(companies).values({ name: "Baska ornek sirket", issuePrefix: "BSK" }).returning();
    const [productB] = await db.insert(projects).values({ companyId: companyB!.id, name: "Baska uygulama" }).returning();
    const [adaptyB, appleB] = await db.insert(businessDataSources).values([
      { companyId: companyB!.id, key: "adapty-baska", name: "Adapty · Baska", mode: "server_pull", service: "adapty", projectId: productB!.id, connectionStatus: "not_connected" },
      { companyId: companyB!.id, key: "apple-baska", name: "Apple Ads · Baska", mode: "device_push", service: "apple_ads", projectId: productB!.id, connectionStatus: "connected" },
    ]).returning();
    const [campaignB] = await db.insert(businessCampaigns).values({
      companyId: companyB!.id, sourceId: appleB!.id, name: "Baska kampanya", externalId: C1, channel: "apple_ads", projectId: productB!.id,
      firstSeenDay: "2026-04-01", lastSeenDay: "2026-11-27",
    }).returning();
    const rowsB = [];
    for (let day = "2026-06-01"; day <= "2026-06-30"; day = addDays(day, 1)) {
      for (const ageDays of [60, 120]) {
        for (const scope of ["campaign", "all"] as const) {
          rowsB.push({
            companyId: companyB!.id, sourceId: adaptyB!.id, projectId: productB!.id, scope, businessCampaignId: scope === "campaign" ? campaignB!.id : null,
            installDay: day, ageDays, grossCents: "100.0000000", proceedsCents: "90.0000000", netCents: "80.0000000", measuredAt: clock,
            dedupeKey: `src:${adaptyB!.id}:c:${scope}:${scope === "campaign" ? C1 : "-"}:${day}:${ageDays}`,
          });
        }
      }
    }
    await db.insert(businessCohortReturns).values(rowsB);
    const account = world();
    await service(account.fetcher).runDue(signal());
    expect(longReads(account.calls).slice(0, 2)).toEqual(["app 2026-06-01..2026-06-30", `${C1} 2026-06-01..2026-06-30`]);
    // Company A's rows are its own; company B's stay as they were.
    expect((await rowsOf(adapty.id)).every((row) => row.companyId === adapty.companyId)).toBe(true);
    expect(await rowsOf(adaptyB!.id)).toHaveLength(rowsB.length);
  });

  it("makes no long-term read without the reader's long-term option, and no read at all for a source that is not connected", async () => {
    const { adapty } = await seed();
    const account = world();
    await service(account.fetcher, false).runDue(signal());
    expect(account.calls.length).toBeGreaterThan(0);
    expect(longReads(account.calls)).toEqual([]);
    expect((await rowsOf(adapty.id)).some((row) => row.scope === "all" || row.ageDays > 60)).toBe(false);

    await db.execute(sql`truncate table companies restart identity cascade`);
    const disconnected = await seed({ connectionStatus: "not_connected", connectedAt: null, nextPullAt: null });
    const quiet = world();
    await service(quiet.fetcher).runDue(signal());
    expect(quiet.calls).toEqual([]);
    expect(await rowsOf(disconnected.adapty.id)).toEqual([]);
  });

  // Phase-3 integration, decision 2: the long-term request bodies are not verified against the account yet, so their
  // failure never reaches the source (status, failure count, next pull); the long-term view alone shows it.
  const sourceRow = async (sourceId: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, sourceId)))[0]!;
  const sourceActions = (sourceId: string, action: string) =>
    db.select({ details: activityLog.details }).from(activityLog).where(and(eq(activityLog.entityId, sourceId), eq(activityLog.action, action)));
  const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

  it("keeps a failed long-term read off the source, makes no other one that day, and shows it in the long-term view only", async () => {
    const { company, adapty, productA } = await seed();
    let mode: "refused" | "unknown_shape" | "answered" = "refused";
    const account = world((call) => {
      if (!isLong(call) || mode === "answered") return undefined;
      return mode === "refused" ? json(400, { errors: [{ detail: "synthetic refusal" }] }) : json(200, { data: { unexpected: true } });
    });
    const pull = service(account.fetcher);
    const failures = () => sourceActions(adapty.id, "business_finance.long_term_read_failed");

    await pull.runDue(signal());
    // The day's P&L windows and phase-2 reads went in; the first long-term request was refused and no other was made.
    expect(longReads(account.calls)).toEqual(["app 2026-06-01..2026-06-30"]);
    expect(await sourceRow(adapty.id)).toMatchObject({
      connectionStatus: "connected", failureCount: 0, statusCode: null, lastError: null, lastDataDay: "2026-11-27",
      nextPullAt: nextDailyPullAt("Europe/Istanbul", "07:00", clock),
    });
    const rows = await rowsOf(adapty.id);
    expect(rows.some((row) => row.scope === "campaign" && row.ageDays <= 60)).toBe(true);
    expect(rows.some((row) => row.ageDays > 60 || row.scope === "all")).toBe(false);
    expect(await sourceActions(adapty.id, "business_finance.source_error")).toEqual([]);
    const firstFailure = clock.toISOString();
    expect((await failures()).map((row) => row.details)).toEqual([{ sourceId: adapty.id, code: "bad_request", failedAt: firstFailure }]);
    expect(await loadBusinessLongTermReads(db, company.id)).toEqual([
      { sourceId: adapty.id, projectId: productA.id, state: "failed", code: "bad_request", failedAt: firstFailure, readAt: null },
    ]);

    // Claimed again the same day (an owner's action, say): no long-term request, nothing more recorded.
    const sameDay = account.calls.length;
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, adapty.id));
    await pull.runDue(signal());
    expect(longReads(account.calls.slice(sameDay))).toEqual([]);
    expect(await failures()).toHaveLength(1);

    // Next day the account answers in a shape the parser does not know: a new code is recorded, the source stays.
    mode = "unknown_shape";
    await nextDay(adapty.id, account);
    const secondDay = account.calls.length;
    await pull.runDue(signal());
    expect(longReads(account.calls.slice(secondDay))).toHaveLength(1);
    expect(await sourceRow(adapty.id)).toMatchObject({ connectionStatus: "connected", failureCount: 0, statusCode: null });
    const secondFailure = clock.toISOString();
    expect((await failures()).map((row) => (row.details as { code?: string }).code)).toEqual(["bad_request", "response_shape"]);

    // The day after, the long-term reads succeed: the view says so, and keeps when they last failed.
    mode = "answered";
    await nextDay(adapty.id, account);
    await pull.runDue(signal());
    expect(await sourceRow(adapty.id)).toMatchObject({ connectionStatus: "connected", failureCount: 0, statusCode: null });
    expect((await rowsOf(adapty.id)).some((row) => row.scope === "all" && row.ageDays >= 120)).toBe(true);
    expect(await loadBusinessLongTermReads(db, company.id)).toEqual([
      { sourceId: adapty.id, projectId: productA.id, state: "ok", code: null, failedAt: secondFailure, readAt: clock.toISOString() },
    ]);
    expect(await failures()).toHaveLength(2);
  });

  it("records a long-term batch the writer refuses for the long-term view only, and keeps the claim's other rows", async () => {
    const { company, adapty } = await seed();
    const account = world();
    const reader = adaptyReturnsReader({ spacer: zeroSpacer, longTerm: true });
    // An answer the batch writer refuses: every app row names an install day outside its month's batch.
    const broken: BusinessPullReturnsReader = {
      ...reader,
      appCohorts: async (input) => (await reader.appCohorts!(input)).map((row) => ({ ...row, installDay: "2026-11-20" })),
    };
    const pull = businessFinancePullService(db, {
      now: () => clock,
      resolveKey: async () => ({ ok: true, value: "synthetic-adapty-key" }),
      providers: { adapty: provider(broken) },
      fetcher: account.fetcher,
      returnsReads: true,
      requestBudget: 500,
    });
    await pull.runDue(signal());
    expect(longReads(account.calls).length).toBeGreaterThan(1);
    expect(await sourceRow(adapty.id)).toMatchObject({
      connectionStatus: "connected", failureCount: 0, statusCode: null, nextPullAt: nextDailyPullAt("Europe/Istanbul", "07:00", clock),
    });
    expect((await sourceActions(adapty.id, "business_finance.long_term_read_failed")).map((row) => row.details))
      .toEqual([{ sourceId: adapty.id, code: "response_shape", failedAt: clock.toISOString() }]);
    expect(await sourceActions(adapty.id, "business_finance.source_error")).toEqual([]);
    const rows = await rowsOf(adapty.id);
    expect(rows.some((row) => row.scope === "campaign" && row.ageDays <= 60)).toBe(true);
    expect(rows.some((row) => row.scope === "all" || row.ageDays > 60)).toBe(false);
    expect((await loadBusinessLongTermReads(db, company.id))[0]).toMatchObject({ state: "failed", code: "response_shape", readAt: null });
  });
});
