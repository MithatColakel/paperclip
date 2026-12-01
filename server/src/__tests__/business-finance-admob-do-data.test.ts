import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  businessDataSources,
  businessFinanceSettings,
  businessFxRates,
  businessLedgerEntries,
  businessMonthCloses,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { BUSINESS_ADMOB_OAUTH_SCOPE } from "@paperclipai/shared";
import { buildBusinessCashView } from "../services/business-finance/cash.js";
import { createBusinessEntry, voidBusinessEntry } from "../services/business-finance/ledger-write.js";
import { getBusinessMonthClose } from "../services/business-finance/month-close.js";
import { digitaloceanPreviewMisses } from "../services/business-finance/providers/digitalocean.js";
import { GOOGLE_TOKEN_URL, admobCredentialsValue } from "../services/business-finance/providers/google-oauth.js";
import { businessFinancePullService } from "../services/business-finance/pull-service.js";
import { buildBusinessReturnsView } from "../services/business-finance/returns.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance) AdMob and DigitalOcean (2026-12-01, doc/business-finance.md §8.10, §8.11): the data side, with the real
 * providers on a fake Google and a fake DigitalOcean through the pull service. AdMob writes one `in_app_ads` row per Los
 * Angeles day; DigitalOcean one `servers` row per UTC month of the chosen projects, an estimate from the daily preview
 * that its invoice updates in place, a month without either left alone, a closed month's late invoice booked as a
 * prior-period adjustment. A refused Google grant stops the source. The month close counts both, the in-app check counts
 * only rows a person typed, the replaced invoice is not asked for, cash pays in-app income on the 21st of the next month,
 * and Getiri lists neither. Invented apps, projects and figures; the global `fetch` fails the file if anything calls it.
 */

const APP = "ca-app-pub-1234567890123456~2000000001";
const APP_EUR = "ca-app-pub-1234567890123456~2000000002";
const PUBLISHER = "pub-1234567890123456";
const CREDENTIALS = admobCredentialsValue({ clientId: "123456789012-synthetic.apps.googleusercontent.com", clientSecret: "synthetic-secret", refreshToken: "synthetic-refresh" });
const DO_TOKEN = "dop_v1_synthetic_token_not_secret";
const OWNER = "u-owner";

const globalFetchGuard = vi.fn(async () => {
  throw new Error("the global fetch was called from an AdMob or DigitalOcean data test");
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres AdMob and DigitalOcean data tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("AdMob and DigitalOcean pulls, month close, cash and Getiri (postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const companyId = randomUUID();
  const product = { a: randomUUID(), b: randomUUID() };
  let now = new Date("2026-11-28T10:00:00.000Z");

  // The fake Google: one report row per asked Los Angeles day (2.50 a day in the app's currency), or a refused grant.
  let googleToken: () => Response = () => json({ access_token: "synthetic-access", expires_in: 3599, scope: BUSINESS_ADMOB_OAUTH_SCOPE });
  // The fake DigitalOcean account, changed day by day.
  const account = {
    invoices: [] as Array<{ invoice_uuid: string; invoice_period: string; amount: string }>,
    preview: { invoice_uuid: "inv-preview", invoice_period: "2026-11", amount: "9.00" } as { invoice_uuid: string; invoice_period: string; amount: string } | null,
    items: {} as Record<string, Array<{ project_name: string; amount: string }>>,
  };
  const calls: string[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url === GOOGLE_TOKEN_URL) return googleToken();
    if (url === `https://admob.googleapis.com/v1/accounts/${PUBLISHER}/networkReport:generate`) {
      const spec = (JSON.parse(String(init.body)) as { reportSpec: { dateRange: { startDate: Record<string, number>; endDate: Record<string, number> }; dimensionFilters: Array<{ matchesAny: { values: string[] } }> } }).reportSpec;
      const app = spec.dimensionFilters[0]!.matchesAny.values[0]!;
      const day = (date: Record<string, number>) => `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
      const rows = [];
      for (let at = Date.parse(day(spec.dateRange.startDate)); at <= Date.parse(day(spec.dateRange.endDate)); at += 86_400_000) {
        const date = new Date(at).toISOString().slice(0, 10).replace(/-/g, "");
        rows.push({ row: { dimensionValues: { DATE: { value: date }, APP: { value: app } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: "2500000" } } } });
      }
      return json([{ header: { localizationSettings: { currencyCode: app === APP_EUR ? "EUR" : "USD" } } }, ...rows, { footer: {} }]);
    }
    const parsed = new URL(url);
    if (parsed.pathname === "/v2/customers/my/invoices") return json({ invoices: account.invoices, invoice_preview: account.preview, links: {} });
    const match = /^\/v2\/customers\/my\/invoices\/([^/]+)$/.exec(parsed.pathname);
    if (match) {
      const items = account.items[decodeURIComponent(match[1]!)];
      return items ? json({ invoice_items: items, links: {} }) : json({ id: "not_found", message: "no invoice" }, 404);
    }
    throw new Error(`unexpected request to ${url}`);
  };
  const service = () => businessFinancePullService(db, {
    now: () => now,
    fetcher,
    resolveKey: async (_db: unknown, source: { service?: string | null }) => ({ ok: true as const, value: source.service === "admob" ? CREDENTIALS : DO_TOKEN }),
  });
  async function pull(sourceId: string) {
    // Only this source is due: the others wait (their daily deadline would come due as the clock moves on).
    await db.update(businessDataSources).set({ nextPullAt: null }).where(and(eq(businessDataSources.companyId, companyId), ne(businessDataSources.id, sourceId)));
    await db.update(businessDataSources).set({ nextPullAt: now }).where(eq(businessDataSources.id, sourceId));
    const pullService = service();
    const claimed = await pullService.claimNextDue(now, randomUUID());
    expect(claimed?.id).toBe(sourceId);
    return pullService.pullOne(claimed!, claimed!.leaseToken!, new AbortController().signal);
  }
  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const rowsOf = (sourceId: string) => db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, sourceId));
  const settings = async () => (await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, companyId)))[0]!;
  const source = async (values: Partial<typeof businessDataSources.$inferInsert>) => {
    const [row] = await db.insert(businessDataSources).values({
      companyId, key: `src-${randomUUID().slice(0, 8)}`, name: "Örnek kaynak", mode: "server_pull", service: "admob",
      connectionStatus: "connected", connectedAt: now, secretId: null, ...values,
    }).returning();
    return row!;
  };
  const ids = { admob: "", digitalocean: "" };

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-admob-do-data-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: companyId, name: "Örnek şirket", issuePrefix: `F${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(projects).values([
      { id: product.a, companyId, name: "Örnek uygulama A" },
      { id: product.b, companyId, name: "Örnek uygulama B" },
    ]);
    await db.insert(businessFinanceSettings).values({ companyId, enabledAt: now, enabledByUserId: OWNER });
  }, 90_000);

  beforeEach(() => {
    vi.stubGlobal("fetch", globalFetchGuard);
    calls.length = 0;
    digitaloceanPreviewMisses.clear();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    expect(globalFetchGuard).not.toHaveBeenCalled();
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("pulls AdMob into one in_app_ads row per Los Angeles day of the app's product, locked to USD and Los Angeles", async () => {
    // 10:00 UTC on 28 Nov is 02:00 on 28 Nov in Los Angeles: AdMob's yesterday is 27 Nov.
    now = new Date("2026-11-28T10:00:00.000Z");
    const admob = await source({ service: "admob", projectId: product.a, providerAppId: APP, backfillFrom: "2026-11-01" });
    ids.admob = admob.id;
    const outcome = await pull(admob.id);
    expect(outcome).toMatchObject({ kind: "success", windowsLeft: false });
    // One token refresh, then a report per window: the regular week and the backfill to 1 Nov.
    expect(calls.filter((url) => url === GOOGLE_TOKEN_URL)).toHaveLength(1);
    const rows = await rowsOf(admob.id);
    expect(rows).toHaveLength(27);
    const days = rows.map((row) => row.day).sort();
    expect([days[0], days.at(-1)]).toEqual(["2026-11-01", "2026-11-27"]);
    for (const row of rows) {
      expect(row).toMatchObject({
        category: "in_app_ads", direction: "income", entryKind: "source", projectId: product.a, areaId: null, amountCents: "250.0000000",
        currency: "USD", usdCents: "250.0000000", certainty: "estimated", dedupeKey: `src:${admob.id}:l:${row.day}:in_app_ads:-:-:-`,
      });
    }
    const after = await sourceRow(admob.id);
    expect([after.providerCurrency, after.providerTimeZone, after.lastDataDay, after.connectionStatus]).toEqual(["USD", "America/Los_Angeles", "2026-11-27", "connected"]);
  });

  it("prices a non-USD AdMob account with the owner's rates, and stops on a refused Google grant without leaking it", async () => {
    await db.insert(businessFxRates).values({ companyId, currency: "EUR", day: "2026-11-01", usdPerUnit: "1.100000000000", source: "manual" });
    const euro = await source({ service: "admob", projectId: product.b, providerAppId: APP_EUR });
    expect(await pull(euro.id)).toMatchObject({ kind: "success" });
    const [row] = (await rowsOf(euro.id)).filter((entry) => entry.day === "2026-11-27");
    expect(row).toMatchObject({ amountCents: "250.0000000", currency: "EUR", usdCents: "275.0000000" });

    googleToken = () => json({ error: "invalid_grant", error_description: "Token synthetic-refresh has been expired or revoked." }, 400);
    expect(await pull(euro.id)).toMatchObject({ kind: "failure", code: "auth_rejected", permanent: true });
    const failed = await sourceRow(euro.id);
    expect([failed.connectionStatus, failed.statusCode, failed.nextPullAt]).toEqual(["error", "auth_rejected", null]);
    expect(`${failed.lastError}`).not.toMatch(/synthetic|revoked/);
    const activity = await db.select({ details: activityLog.details }).from(activityLog).where(eq(activityLog.entityId, euro.id));
    expect(JSON.stringify(activity)).not.toMatch(/synthetic-refresh|synthetic-secret|synthetic-access/);
    googleToken = () => json({ access_token: "synthetic-access", expires_in: 3599, scope: BUSINESS_ADMOB_OAUTH_SCOPE });
  });

  it("books DigitalOcean's chosen projects per month: an estimate, left alone on the 1st, replaced in place by the invoice", async () => {
    // 20 Nov: October is invoiced; November's estimate comes from the daily preview.
    now = new Date("2026-11-20T08:00:00.000Z");
    account.invoices = [{ invoice_uuid: "inv-oct", invoice_period: "2026-10", amount: "60.00" }];
    account.preview = { invoice_uuid: "inv-preview", invoice_period: "2026-11", amount: "30.00" };
    account.items = {
      "inv-oct": [{ project_name: "ornek-sunucular", amount: "21.00" }, { project_name: "baska-sirket", amount: "39.00" }],
      preview: [{ project_name: "ornek-sunucular", amount: "12.34" }, { project_name: "baska-sirket", amount: "17.66" }],
    };
    const server = await source({ service: "digitalocean", providerProjectNames: ["ornek-sunucular"], replacesRecurringKey: "servers:digitalocean", backfillFrom: "2026-10-01" });
    ids.digitalocean = server.id;
    expect(await pull(server.id)).toMatchObject({ kind: "success", windowsLeft: false });
    const byMonth = async () => Object.fromEntries((await rowsOf(server.id)).filter((row) => row.entryKind === "source").map((row) => [row.day, row]));
    let rows = await byMonth();
    expect(Object.keys(rows).sort()).toEqual(["2026-10-01", "2026-11-01"]);
    expect(rows["2026-10-01"]).toMatchObject({ category: "servers", direction: "expense", amountCents: "2100.0000000", currency: "USD", projectId: null, revision: 1 });
    expect(rows["2026-11-01"]).toMatchObject({ amountCents: "1234.0000000", revision: 1, dedupeKey: `src:${server.id}:l:2026-11-01:servers:-:-:-` });
    expect(calls.some((url) => url.includes("/balance"))).toBe(false);
    const locked = await sourceRow(server.id);
    expect([locked.providerCurrency, locked.providerTimeZone, locked.lastDataDay, locked.backfillCursor]).toEqual(["USD", "UTC", "2026-11-19", "2026-10-01"]);
    expect(locked.scopeProof).toMatchObject({ kind: "digitalocean_projects", invoicedMonth: "2026-10", estimateAvailable: true });

    // 1 Dec: November's invoice is not issued yet and the preview reads December. November is left as it is.
    now = new Date("2026-12-01T03:00:00.000Z");
    account.preview = { invoice_uuid: "inv-preview", invoice_period: "2026-12", amount: "1.00" };
    account.items.preview = [{ project_name: "ornek-sunucular", amount: "0.40" }];
    expect(await pull(server.id)).toMatchObject({ kind: "success" });
    rows = await byMonth();
    expect(rows["2026-11-01"]).toMatchObject({ amountCents: "1234.0000000", revision: 1 });
    expect(rows["2026-12-01"]).toBeUndefined();

    // 2 Dec: the invoice of November is there (with a top-up invoice of the same period): it replaces the estimate.
    now = new Date("2026-12-02T03:00:00.000Z");
    account.invoices = [
      ...account.invoices,
      { invoice_uuid: "inv-nov", invoice_period: "2026-11", amount: "80.00" },
      { invoice_uuid: "inv-nov-topup", invoice_period: "2026-11", amount: "10.00" },
    ];
    account.items["inv-nov"] = [{ project_name: "ornek-sunucular", amount: "45.50" }, { project_name: "baska-sirket", amount: "34.50" }];
    account.items["inv-nov-topup"] = [{ project_name: "ornek-sunucular", amount: "2.25" }];
    expect(await pull(server.id)).toMatchObject({ kind: "success" });
    rows = await byMonth();
    expect(rows["2026-11-01"]).toMatchObject({ amountCents: "4775.0000000", usdCents: "4775.0000000", revision: 2, dedupeKey: `src:${server.id}:l:2026-11-01:servers:-:-:-` });
    expect(JSON.stringify(rows["2026-11-01"]!.revisionHistory)).toContain("1234");
    expect(rows["2026-12-01"]).toMatchObject({ amountCents: "40.0000000" });
    expect((await rowsOf(server.id)).filter((row) => row.day === "2026-11-01")).toHaveLength(1);
    expect((await sourceRow(server.id)).scopeProof).toMatchObject({ invoicedMonth: "2026-11" });
  });

  it("books a closed month's late invoice change as a prior-period adjustment in the first open month", async () => {
    await db.insert(businessMonthCloses).values({ companyId, month: "2026-11", state: "closed", closedAt: now, closedByUserId: OWNER });
    // DigitalOcean corrects November's invoice upward by 2.25 for the chosen project.
    account.items["inv-nov-topup"] = [{ project_name: "ornek-sunucular", amount: "4.50" }];
    now = new Date("2026-12-03T03:00:00.000Z");
    expect(await pull(ids.digitalocean)).toMatchObject({ kind: "success" });
    const rows = await rowsOf(ids.digitalocean);
    expect(rows.find((row) => row.day === "2026-11-01" && row.entryKind === "source")).toMatchObject({ amountCents: "4775.0000000" });
    const adjustment = rows.find((row) => row.entryKind === "prior_period_adjustment");
    expect(adjustment).toMatchObject({ category: "servers", amountCents: "225.0000000", adjustsMonth: "2026-11" });
    expect(adjustment!.day >= "2026-12-01").toBe(true);
    await db.delete(businessMonthCloses).where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.month, "2026-11")));
  });

  it("reads nothing before a source's history start: neither AdMob's week nor DigitalOcean's previous month", async () => {
    // 10:00 UTC on 3 Dec is 02:00 on 3 Dec in Los Angeles: AdMob's yesterday is 2 Dec, its regular week 26 Nov–2 Dec.
    now = new Date("2026-12-03T10:00:00.000Z");
    const late = await source({ service: "admob", projectId: null, providerAppId: "ca-app-pub-1234567890123456~2000000003", backfillFrom: "2026-12-01" });
    expect(await pull(late.id)).toMatchObject({ kind: "success" });
    expect((await rowsOf(late.id)).map((row) => row.day).sort()).toEqual(["2026-12-01", "2026-12-02"]);
    // A DigitalOcean source that owns its money from 1 Dec never reads November, not even as the previous month.
    await db.update(businessDataSources).set({ backfillFrom: "2026-12-01" }).where(eq(businessDataSources.id, ids.digitalocean));
    calls.length = 0;
    expect(await pull(ids.digitalocean)).toMatchObject({ kind: "success" });
    expect(calls.map((url) => new URL(url).pathname).filter((path) => path.startsWith("/v2/customers/my/invoices/"))).toEqual(["/v2/customers/my/invoices/preview"]);
    await db.update(businessDataSources).set({ backfillFrom: "2026-10-01" }).where(eq(businessDataSources.id, ids.digitalocean));
  });

  it("lets the month close count both sources, ask in-app finality only of typed rows, and not ask for the replaced invoice", async () => {
    now = new Date("2026-12-03T09:00:00.000Z");
    const context = { companyId, settings: await settings(), now };
    let close = await getBusinessMonthClose(db, context, "2026-11");
    const sourceIds = close.checklist.sources.map((line) => line.sourceId);
    expect(sourceIds).toEqual(expect.arrayContaining([ids.admob, ids.digitalocean]));
    // AdMob's November rows are estimated source rows: the close turns them final, so they do not hold up the in-app check.
    expect(close.checklist.inAppAds.final).toBe(true);
    const typed = await createBusinessEntry(db, {
      companyId, userId: OWNER, now,
      body: { day: "2026-11-10", direction: "income", category: "in_app_ads", amount: "5.00", currency: "USD", certainty: "estimated", projectId: null },
    });
    close = await getBusinessMonthClose(db, context, "2026-11");
    expect(close.checklist.inAppAds.final).toBe(false);
    await voidBusinessEntry(db, { companyId, userId: OWNER, entryId: typed.id, body: { reason: "test" }, now });
    // October's recurring DigitalOcean invoice: typed for October, not asked for in December, which the source covers.
    await createBusinessEntry(db, {
      companyId, userId: OWNER, now,
      body: { day: "2026-09-28", direction: "expense", category: "servers", amount: "30.00", currency: "USD", certainty: "final", vendor: "DigitalOcean", recurring: true },
    });
    const december = await getBusinessMonthClose(db, { ...context, now: new Date("2027-01-05T09:00:00.000Z") }, "2026-12");
    // The pure checklist rule is unchanged: the covered key joins the dismissed ones, so it never blocks the close.
    expect(december.checklist.invoices.find((invoice) => invoice.recurringKey === "servers:digitalocean")).toMatchObject({ entered: false, dismissed: true });
  });

  it("corrects a source's row with a void and a replacement on a covered day", async () => {
    now = new Date("2026-12-03T09:00:00.000Z");
    const [row] = (await rowsOf(ids.admob)).filter((entry) => entry.day === "2026-11-20");
    const result = await voidBusinessEntry(db, {
      companyId, userId: OWNER, entryId: row!.id, now,
      body: { reason: "AdMob düzeltmesi", replacement: { day: "2026-11-20", direction: "income", category: "in_app_ads", amount: "2.40", currency: "USD", certainty: "final", projectId: product.a } },
    });
    expect(result.replacement).toMatchObject({ category: "in_app_ads", entryKind: "replacement" });
    // A new manual entry the same day is refused: the source owns it.
    const refused = await createBusinessEntry(db, {
      companyId, userId: OWNER, now,
      body: { day: "2026-11-21", direction: "income", category: "in_app_ads", amount: "2.40", currency: "USD", certainty: "estimated", projectId: product.a },
    }).then(() => null, (error: { details?: { code?: string } }) => error.details?.code);
    expect(refused).toBe("source_covers_entry");
  });

  it("pays November's AdMob income on 21 December (one month later by default) and lists neither source in Getiri", async () => {
    now = new Date("2026-12-03T09:00:00.000Z");
    await db.update(businessFinanceSettings).set({ cashBalanceCents: "1000000.0000000", cashBalanceDay: "2026-12-01", cashBalanceEnteredByUserId: OWNER }).where(eq(businessFinanceSettings.companyId, companyId));
    const view = await buildBusinessCashView(db, { companyId, settings: await settings(), month: "2026-12", scenario: "approved", now });
    const inApp = view.inflows.filter((inflow) => inflow.kind === "in_app_ads");
    expect(inApp.map((inflow) => [inflow.sourceMonth, inflow.day])).toEqual([["2026-11", "2026-12-21"]]);
    expect(Number(inApp[0]!.cents)).toBeGreaterThan(0);
    const returns = await buildBusinessReturnsView(db, { companyId, settings: await settings(), month: "2026-11", now });
    expect(returns.sources.map((entry) => entry.sourceId)).not.toEqual(expect.arrayContaining([ids.admob]));
    expect(returns.sources.map((entry) => entry.sourceId)).not.toContain(ids.digitalocean);
  });
});
