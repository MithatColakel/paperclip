import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  businessAttributionDays,
  businessDataSources,
  businessFinanceSettings,
  businessFxRates,
  businessLedgerEntries,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { BUSINESS_SOURCE_PROVIDES, type NormalizedBusinessBatch } from "@paperclipai/shared";
import { buildBusinessAttributionView } from "../services/business-finance/attribution.js";
import { ingestBusinessBatch } from "../services/business-finance/ingest.js";
import { planBatch } from "../services/business-finance/ingest-plan.js";
import { getBusinessMonthClose } from "../services/business-finance/month-close.js";
import { APPSFLYER_APPS_URL } from "../services/business-finance/providers/appsflyer.js";
import { businessFinancePullService } from "../services/business-finance/pull-service.js";
import { buildBusinessReturnsView } from "../services/business-finance/returns.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance) AppsFlyer (2026-11-30, doc/business-finance.md §8.9): the data side. The batch writer's attribution rows
 * (written, updated in place, zeroed, never money; refused from any other source), the pull with the real provider on a
 * fake AppsFlyer (UTC days, one app-list call and at most six report calls a claim, no window under three days), the
 * month close and Getiri leaving an AppsFlyer source out, and `GET /attribution`'s figures. Invented apps, campaigns and
 * figures only; the global `fetch` is a guard that fails the file if anything calls it.
 */

const FIXTURES = new URL("./fixtures/business-finance/", import.meta.url);
const REPORT_CSV = readFileSync(new URL("appsflyer-report.synthetic.csv", FIXTURES), "utf8");
const APPS_JSON = readFileSync(new URL("appsflyer-apps.synthetic.json", FIXTURES), "utf8");
// 22:30 UTC on 28 Nov is 01:30 on 29 Nov in Istanbul: the finance zone's yesterday is the 28th, UTC's the 27th.
const NOW = new Date("2026-11-28T22:30:00.000Z");
const UTC_YESTERDAY = "2026-11-27";

const globalFetchGuard = vi.fn(async () => {
  throw new Error("the global fetch was called from an AppsFlyer test");
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres AppsFlyer data tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

type Row = NonNullable<NormalizedBusinessBatch["attribution"]>[number];
const row = (values: Partial<Row> & Pick<Row, "day">): Row => ({
  mediaSource: "Apple Search Ads", agency: null, campaign: "Örnek kampanya", channel: "apple_ads",
  installs: 10, clicks: 20, impressions: 300, costCents: "1500.0000000", ...values,
});

describe("the batch writer's plan of attribution rows (pure)", () => {
  const source = { id: randomUUID() } as Parameters<typeof planBatch>[0];
  const batch = (attribution: Row[], extra: Partial<NormalizedBusinessBatch> = {}): NormalizedBusinessBatch => ({
    batchKey: "pull:plan", window: { from: "2026-11-21", to: "2026-11-27" }, currency: "EUR", providerTimeZone: "UTC",
    ledger: [], measures: [], campaigns: [], cohorts: [], attribution, ...extra,
  });
  const codeOf = (run: () => unknown) => {
    try {
      run();
      return null;
    } catch (error) {
      return (error as { details?: { code?: string } }).details?.code ?? "other";
    }
  };

  it("keys rows by source, day and a hash of their names, and refuses them from Adapty and Apple Ads sources", () => {
    const plan = planBatch(source, BUSINESS_SOURCE_PROVIDES.appsflyer, batch([row({ day: "2026-11-26" }), row({ day: "2026-11-27", campaign: null })]), NOW);
    expect(plan.attribution.map((entry) => entry.key)).toEqual([
      expect.stringMatching(new RegExp(`^src:${source.id}:a:2026-11-26:[0-9a-f]{32}$`)),
      expect.stringMatching(new RegExp(`^src:${source.id}:a:2026-11-27:[0-9a-f]{32}$`)),
    ]);
    expect(plan.ledger).toEqual([]);
    for (const provision of [BUSINESS_SOURCE_PROVIDES.adapty, BUSINESS_SOURCE_PROVIDES.apple_ads]) {
      expect(codeOf(() => planBatch(source, provision, batch([row({ day: "2026-11-26" })]), NOW))).toBe("source_scope");
    }
    // An AppsFlyer batch may carry no money: a ledger row is refused.
    expect(codeOf(() => planBatch(source, BUSINESS_SOURCE_PROVIDES.appsflyer, batch([], {
      ledger: [{ day: "2026-11-26", category: "ad_spend", amountCents: "100.0000000", campaignExternalId: "c1" }],
    }), NOW))).toBe("source_scope");
  });

  it("checks each row: day in the window, names, channel, whole counts, a cost of canonical cents", () => {
    for (const bad of [
      row({ day: "2026-11-28" }),
      row({ day: "2026-11-26", mediaSource: "" }),
      row({ day: "2026-11-26", channel: "radio" as Row["channel"] }),
      row({ day: "2026-11-26", installs: -1 }),
      row({ day: "2026-11-26", clicks: 1.5 }),
      row({ day: "2026-11-26", costCents: "-1" }),
    ]) {
      expect(codeOf(() => planBatch(source, BUSINESS_SOURCE_PROVIDES.appsflyer, batch([bad]), NOW)), JSON.stringify(bad)).toBe("ingest_rows_invalid");
    }
    expect(codeOf(() => planBatch(source, BUSINESS_SOURCE_PROVIDES.appsflyer, batch([row({ day: "2026-11-26" }), row({ day: "2026-11-26" })]), NOW)))
      .toBe("ingest_rows_invalid");
  });
});

describeEmbeddedPostgres("AppsFlyer data (postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const companyId = randomUUID();
  const product = { a: randomUUID(), b: randomUUID() };

  async function appsflyerSource(values: Partial<typeof businessDataSources.$inferInsert> = {}) {
    const [source] = await db.insert(businessDataSources).values({
      companyId,
      key: `appsflyer-${randomUUID().slice(0, 8)}`,
      name: "AppsFlyer · Örnek uygulama",
      mode: "server_pull",
      service: "appsflyer",
      projectId: product.a,
      providerAppId: "id1000000001",
      connectionStatus: "connected",
      connectedAt: NOW,
      ...values,
    }).returning();
    return source!;
  }

  async function ingest(sourceId: string, attribution: Row[], window = { from: "2026-11-21", to: "2026-11-27" }) {
    const token = randomUUID();
    await db.update(businessDataSources).set({ leaseToken: token, leaseExpiresAt: new Date(NOW.getTime() + 600_000) }).where(eq(businessDataSources.id, sourceId));
    return db.transaction(async (tx) => ingestBusinessBatch(tx as unknown as Db, [], {
      companyId,
      source: { id: sourceId, companyId },
      writer: { kind: "pull", leaseToken: token },
      batch: { batchKey: `pull:${sourceId}:${token}`, window, currency: "EUR", providerTimeZone: "UTC", ledger: [], measures: [], campaigns: [], cohorts: [], attribution },
      now: NOW,
    }));
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-appsflyer-data-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: companyId, name: "Örnek şirket", issuePrefix: `F${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(projects).values([
      { id: product.a, companyId, name: "Örnek uygulama A" },
      { id: product.b, companyId, name: "Örnek uygulama B" },
    ]);
    await db.insert(businessFinanceSettings).values({ companyId, enabledAt: NOW, enabledByUserId: "u-owner" });
  }, 90_000);

  beforeEach(() => {
    vi.stubGlobal("fetch", globalFetchGuard);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    expect(globalFetchGuard).not.toHaveBeenCalled();
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("writes attribution rows, updates and zeroes them in place, locks the currency and UTC, and writes no ledger row", async () => {
    const source = await appsflyerSource({ connectionStatus: "connected" });
    const first = await ingest(source.id, [
      row({ day: "2026-11-26" }),
      row({ day: "2026-11-26", mediaSource: "Organic", channel: null, campaign: null, clicks: 0, impressions: 0, costCents: null, installs: 40 }),
    ]);
    expect(first.attribution).toEqual({ inserted: 2, updated: 0, unchanged: 0, zeroed: 0 });
    const second = await ingest(source.id, [row({ day: "2026-11-26", installs: 12 })]);
    expect(second.attribution).toEqual({ inserted: 0, updated: 1, unchanged: 0, zeroed: 1 });
    const rows = await db.select().from(businessAttributionDays).where(eq(businessAttributionDays.sourceId, source.id));
    expect(rows.map((entry) => [entry.mediaSource, entry.installs, entry.costCents, entry.revision, entry.currency, entry.projectId]).sort())
      .toEqual([["Apple Search Ads", 12, "1500.0000000", 2, "EUR", product.a], ["Organic", 0, null, 2, "EUR", product.a]]);
    expect(await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, source.id))).toEqual([]);
    const [locked] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, source.id));
    expect([locked!.providerCurrency, locked!.providerTimeZone, locked!.lastDataDay]).toEqual(["EUR", "UTC", "2026-11-27"]);
    const [activity] = await db.select({ details: activityLog.details }).from(activityLog)
      .where(and(eq(activityLog.entityId, source.id), eq(activityLog.action, "business_finance.source_pulled")));
    expect(JSON.stringify(activity?.details)).not.toMatch(/Örnek kampanya|Apple Search Ads|1500/);
    expect((activity?.details as { counts: Record<string, unknown> }).counts.attribution).toEqual({ inserted: 2, updated: 0, unchanged: 0, zeroed: 0 });
  });

  it("pulls with the real provider on a fake AppsFlyer: UTC days, one app list and six reports a claim, 3+ day windows", async () => {
    const source = await appsflyerSource({
      projectId: product.b,
      providerAppId: "id1000000002",
      nextPullAt: NOW,
      backfillFrom: "2026-06-01",
    });
    const calls: Array<{ url: string; authorization: string | null }> = [];
    const fetcher = async (url: string, init: RequestInit) => {
      calls.push({ url, authorization: ((init.headers ?? {}) as Record<string, string>).Authorization ?? null });
      if (url === APPSFLYER_APPS_URL) return new Response(APPS_JSON, { status: 200 });
      const range = /from=(\d{4}-\d{2}-\d{2})&to=(\d{4}-\d{2}-\d{2})/.exec(url);
      // Only the regular window's days carry rows in this fake.
      const body = range && range[2] === UTC_YESTERDAY ? REPORT_CSV : REPORT_CSV.split("\r\n").slice(0, 1).join("\r\n");
      return new Response(body, { status: 200, headers: { "content-type": "text/csv" } });
    };
    const service = businessFinancePullService(db, { now: () => NOW, fetcher, resolveKey: async () => ({ ok: true, value: "synthetic-token-not-secret" }) });
    const claimed = await service.claimNextDue(NOW, randomUUID());
    expect(claimed?.id).toBe(source.id);
    const outcome = await service.pullOne(claimed!, claimed!.leaseToken!, new AbortController().signal);
    expect(outcome).toEqual({ kind: "success", windows: 6, windowsLeft: true });
    const reports = calls.filter((call) => call.url !== APPSFLYER_APPS_URL);
    expect(calls.filter((call) => call.url === APPSFLYER_APPS_URL)).toHaveLength(1);
    expect(reports).toHaveLength(6);
    // The regular window ends at UTC's yesterday (the finance zone's yesterday is a day later at this instant).
    expect(reports[0]!.url).toContain(`from=2026-11-21&to=${UTC_YESTERDAY}`);
    for (const call of reports) {
      const [, from, to] = /from=(\d{4}-\d{2}-\d{2})&to=(\d{4}-\d{2}-\d{2})/.exec(call.url)!;
      expect((Date.parse(to!) - Date.parse(from!)) / 86_400_000 + 1, call.url).toBeGreaterThanOrEqual(3);
      expect(call.authorization).toBe("Bearer synthetic-token-not-secret");
    }
    const [after] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, source.id));
    expect([after!.connectionStatus, after!.providerCurrency, after!.providerTimeZone, after!.lastDataDay]).toEqual(["connected", "USD", "UTC", UTC_YESTERDAY]);
    expect(after!.nextPullAt?.toISOString()).toBe(NOW.toISOString());
    const stored = await db.select().from(businessAttributionDays).where(eq(businessAttributionDays.sourceId, source.id));
    expect(stored).toHaveLength(7);
    expect(await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, source.id))).toEqual([]);

    // The backfill's last chunk would be one day; it is read as three.
    calls.length = 0;
    await db.update(businessDataSources)
      .set({ backfillFrom: "2026-10-19", backfillCursor: "2026-10-20", nextPullAt: NOW, resendFrom: null })
      .where(eq(businessDataSources.id, source.id));
    const again = await service.claimNextDue(NOW, randomUUID());
    await service.pullOne(again!, again!.leaseToken!, new AbortController().signal);
    expect(calls.map((call) => call.url).filter((url) => url.includes("from=2026-10-19"))).toEqual([
      expect.stringContaining("from=2026-10-19&to=2026-10-21"),
    ]);
  });

  it("leaves AppsFlyer out of the month close's sources and Getiri's money sources", async () => {
    const source = await appsflyerSource({ projectId: null, providerAppId: "id1000000003", lastDataDay: "2026-10-15", lastSuccessAt: NOW, name: "AppsFlyer · ay kapanışı" });
    const settings = (await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, companyId)))[0]!;
    // Every source of this company is an AppsFlyer source: none is a money source, so none is owed for the close.
    const close = await getBusinessMonthClose(db, { companyId, settings, now: NOW }, "2026-10");
    expect(close.checklist.sources.map((line) => line.sourceId)).not.toContain(source.id);
    expect(close.checklist.sources).toEqual([]);
    const returns = await buildBusinessReturnsView(db, { companyId, settings, month: "2026-11", now: NOW });
    expect(returns.sources).toEqual([]);
  });

  it("reads the month per product and channel, cost in the app's currency and in USD only where a rate exists", async () => {
    const other = randomUUID();
    await db.insert(companies).values({ id: other, name: "Başka örnek şirket", issuePrefix: `G${other.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    const [project] = await db.insert(projects).values({ companyId: other, name: "Örnek okuma uygulaması" }).returning();
    await db.insert(businessFinanceSettings).values({ companyId: other, enabledAt: NOW, enabledByUserId: "u-owner" });
    const [source] = await db.insert(businessDataSources).values({
      companyId: other, key: "appsflyer-okuma", name: "AppsFlyer · Örnek okuma uygulaması", mode: "server_pull", service: "appsflyer",
      projectId: project!.id, providerAppId: "id1000000004", connectionStatus: "connected", connectedAt: NOW, lastDataDay: "2026-11-27", lastSuccessAt: NOW,
    }).returning();
    const insert = (values: Partial<typeof businessAttributionDays.$inferInsert> & { day: string; mediaSource: string }) => ({
      companyId: other, sourceId: source!.id, projectId: project!.id, currency: "EUR", installs: 0, clicks: 0, impressions: 0,
      dedupeKey: `src:${source!.id}:a:${values.day}:${randomUUID()}`, ...values,
    });
    await db.insert(businessAttributionDays).values([
      insert({ day: "2026-11-02", mediaSource: "Apple Search Ads", channel: "apple_ads", campaign: "Örnek A", installs: 10, clicks: 30, impressions: 900, costCents: "10000.0000000" }),
      insert({ day: "2026-11-03", mediaSource: "Apple Search Ads", channel: "apple_ads", campaign: "Örnek B", installs: 25, clicks: 40, impressions: 800, costCents: "5000.0000000" }),
      insert({ day: "2026-11-03", mediaSource: "Organic", channel: null, installs: 70 }),
      insert({ day: "2026-11-04", mediaSource: "Facebook Ads", channel: "meta", campaign: "Örnek C", installs: 5, clicks: 9, impressions: 400, costCents: null }),
      // October is outside the month.
      insert({ day: "2026-10-31", mediaSource: "Apple Search Ads", channel: "apple_ads", campaign: "Örnek A", installs: 999, costCents: "99900.0000000" }),
    ]);
    // A rate from 3 Nov only: the 2 Nov cost stays unconverted, so the channel's USD is unknown.
    await db.insert(businessFxRates).values({ companyId: other, currency: "EUR", day: "2026-11-03", usdPerUnit: "1.100000000000", source: "manual" });
    const view = await buildBusinessAttributionView(db, { companyId: other, month: "2026-11", now: NOW });
    expect(view).toMatchObject({ month: "2026-11", asOfDay: UTC_YESTERDAY, dayBoundary: "UTC" });
    expect(view.sources).toEqual([expect.objectContaining({ sourceId: source!.id, appId: "id1000000004", displayStatus: "connected", lastDataDay: "2026-11-27" })]);
    const [entry] = view.products;
    expect(entry).toMatchObject({ projectId: project!.id, projectName: "Örnek okuma uygulaması", currency: "EUR" });
    expect(entry!.totals).toEqual({ installs: 110, clicks: 79, impressions: 2100, cost: { amountCents: "15000.0000000", currency: "EUR", usdCents: null, unconverted: true } });
    expect(entry!.channels.map((channel) => channel.channel)).toEqual(["apple_ads", "meta", null]);
    const apple = entry!.channels[0]!;
    expect(apple.topCampaigns.map((campaign) => [campaign.campaign, campaign.installs, campaign.cost])).toEqual([
      ["Örnek B", 25, { amountCents: "5000.0000000", currency: "EUR", usdCents: "5500.0000000", unconverted: false }],
      ["Örnek A", 10, { amountCents: "10000.0000000", currency: "EUR", usdCents: null, unconverted: true }],
    ]);
    expect(entry!.channels[1]!.cost).toEqual({ amountCents: null, currency: null, usdCents: null, unconverted: false });
    expect(entry!.channels[2]).toMatchObject({ channel: null, installs: 70 });
    // Nothing of it is money: the company's ledger holds no row.
    expect(await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.companyId, other))).toEqual([]);
  });
});
