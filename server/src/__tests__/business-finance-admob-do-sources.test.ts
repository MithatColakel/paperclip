import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  companySecrets,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { BUSINESS_ADMOB_OAUTH_SCOPE, type BusinessSourceView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceKeyEntryRoutes } from "../routes/business-finance-key-entry.js";
import { businessFinanceLedgerRoutes } from "../routes/business-finance-ledger.js";
import { GOOGLE_TOKEN_URL, admobCredentialsValue } from "../services/business-finance/providers/google-oauth.js";
import { digitaloceanPreviewMisses } from "../services/business-finance/providers/digitalocean.js";
import { createBusinessSourceTestLimiter } from "../services/business-finance/source-actions.js";
import { resolveBusinessSourceKey } from "../services/business-finance/source-credentials.js";
import { createBusinessSource } from "../services/business-finance/sources.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance) AdMob and DigitalOcean (2026-12-01, doc/business-finance.md §8.10, §8.11): the source side. Migration
 * 0391's checks, adding each source (an AdMob app id; DigitalOcean project names, an optional product, one per company),
 * the connect rules (a DigitalOcean expiry, Finance's AdMob credentials JSON), "Dene" on a fake Google and a fake
 * DigitalOcean (the scope probe, the project names seen, never another project's amount), the AdMob sibling-token rule,
 * activation in each provider's zone, and one record per money: the overlap refusal, the covered-day refusal of manual
 * entries and the replaced invoice's reminder. Invented apps, projects, figures and key values; the global `fetch` is a
 * guard that fails the file if anything calls it.
 */

// 05:00 UTC on 2 Dec is 21:00 on 1 Dec in Los Angeles and 08:00 on 2 Dec in Istanbul: AdMob's yesterday is 30 Nov,
// DigitalOcean's (UTC) and the finance zone's 1 Dec.
const NOW = new Date("2026-12-02T05:00:00.000Z");
const APP_A = "ca-app-pub-1234567890123456~1000000001";
const APP_B = "ca-app-pub-1234567890123456~1000000002";
const PUBLISHER = "pub-1234567890123456";
const CLIENT_ID = "123456789012-synthetic.apps.googleusercontent.com";
const CREDENTIALS = admobCredentialsValue({ clientId: CLIENT_ID, clientSecret: "synthetic-client-secret", refreshToken: "synthetic-refresh-token" });
const DO_TOKEN = "dop_v1_synthetic_token_not_secret";
const OUR_PROJECT = "ornek-sunucular";

const globalFetchGuard = vi.fn(async () => {
  throw new Error("the global fetch was called from an AdMob or DigitalOcean test");
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres AdMob and DigitalOcean source tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("AdMob and DigitalOcean sources, keys, Dene and one record per money (routes + postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let home = "";
  const company = { a: randomUUID(), b: randomUUID(), c: randomUUID() };
  const owner = `u-${randomUUID()}`;
  const products = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID() };
  const actor = {
    type: "board", source: "session", userId: owner, companyIds: [company.a, company.b], isInstanceAdmin: false,
    memberships: [
      { companyId: company.a, membershipRole: "owner", status: "active" },
      { companyId: company.b, membershipRole: "owner", status: "active" },
    ],
  };
  // The fake providers: the AdMob account's report rows, DigitalOcean's invoices and the scope probe's answer.
  let dropletsStatus = 403;
  const calls: string[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push(url);
    if (url === GOOGLE_TOKEN_URL) return json({ access_token: "synthetic-access-token", expires_in: 3599, scope: BUSINESS_ADMOB_OAUTH_SCOPE });
    if (url === `https://admob.googleapis.com/v1/accounts/${PUBLISHER}`) return json({ name: `accounts/${PUBLISHER}`, publisherId: PUBLISHER, currencyCode: "USD" });
    if (url.endsWith("networkReport:generate")) {
      const app = (JSON.parse(String(init.body)) as { reportSpec: { dimensionFilters: Array<{ matchesAny: { values: string[] } }> } }).reportSpec.dimensionFilters[0]!.matchesAny.values[0];
      return json([
        { header: { localizationSettings: { currencyCode: "USD" }, reportingTimeZone: "America/Los_Angeles" } },
        { row: { dimensionValues: { DATE: { value: "20261130" }, APP: { value: app, displayLabel: "Örnek reklam uygulaması" } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: "3500000" } } } },
        { footer: {} },
      ]);
    }
    const parsed = new URL(url);
    if (parsed.pathname === "/v2/droplets") return json({ droplets: [] }, dropletsStatus);
    if (parsed.pathname === "/v2/customers/my/invoices") {
      return json({
        invoices: [{ invoice_uuid: "inv-nov", invoice_period: "2026-11", amount: "95.00" }],
        invoice_preview: { invoice_uuid: "inv-dec", invoice_period: "2026-12", amount: "4.00" },
        links: {},
      });
    }
    if (parsed.pathname === "/v2/customers/my/invoices/inv-nov") {
      return json({ invoice_items: [{ project_name: OUR_PROJECT, amount: "45.50" }, { project_name: "baska-sirket", amount: "44.50" }, { project_name: "", amount: "5.00" }], links: {} });
    }
    if (parsed.pathname === "/v2/customers/my/invoices/preview") return json({ invoice_items: [{ project_name: OUR_PROJECT, amount: "1.50" }], links: {} });
    throw new Error(`unexpected request to ${url}`);
  };

  function app(now = NOW) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as unknown as { actor: unknown }).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceRoutes(db, { now: () => now }));
    testApp.use("/api", businessFinanceKeyEntryRoutes(db, { now: () => now, fetcher, testLimiter: createBusinessSourceTestLimiter(1_000) }));
    testApp.use("/api", businessFinanceLedgerRoutes(db, { now: () => now }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;
  const create = (body: Record<string, unknown>, companyId = company.a) => request(app()).post(`${base(companyId)}/sources`).send(body);
  const post = (sourceId: string, action: string, body: unknown = {}) => request(app()).post(`${base()}/sources/${sourceId}/${action}`).send(body);
  const patch = (sourceId: string, body: unknown) => request(app()).patch(`${base()}/sources/${sourceId}`).send(body);
  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const card = async (id: string, month = "2026-12") =>
    ((await request(app()).get(`${base()}/sources?month=${month}`)).body.sources as BusinessSourceView[]).find((view) => view.id === id)!;
  const entry = (body: Record<string, unknown>) => request(app()).post(`${base()}/entries`).send({ currency: "USD", certainty: "estimated", ...body });
  const ids = { admobA: "", admobB: "", digitalocean: "" };

  beforeAll(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), "paperclip-finance-admob-do-")));
    vi.stubEnv("PAPERCLIP_HOME", home);
    vi.stubEnv("PAPERCLIP_INSTANCE_ID", "finance-admob-do-test");
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY_FILE", join(home, "master.key"));
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-admob-do-sources-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `D${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
      { id: company.c, name: "Kontrol şirketi", issuePrefix: prefix(company.c) },
    ]);
    await db.insert(authUsers).values({ id: owner, name: "Örnek sahip", email: "sahip@example.test", createdAt: NOW, updatedAt: NOW });
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
      { companyId: company.b, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(projects).values([
      { id: products.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: products.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: products.c, companyId: company.a, name: "Örnek uygulama C" },
      { id: products.d, companyId: company.b, name: "Başka uygulama" },
    ]);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: owner },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: owner },
    ]);
    // The manual expenses card carries the recurring invoice reminders (POST /enable creates it).
    await db.insert(businessDataSources).values({
      companyId: company.b, key: "manual-expenses", name: "Sunucu, araç ve abonelik giderleri", mode: "manual", service: "manual_expenses",
      connectionStatus: "connected", connectedAt: NOW,
    });
  }, 90_000);

  beforeEach(() => {
    vi.stubGlobal("fetch", globalFetchGuard);
    calls.length = 0;
    dropletsStatus = 403;
    digitaloceanPreviewMisses.clear();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    expect(globalFetchGuard).not.toHaveBeenCalled();
    await db?.$client.end();
    await tempDb?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  it("checks migration 0391 in the database: the AdMob app id, the DigitalOcean projects, one per company, the replaced key", async () => {
    const insert = (values: Partial<typeof businessDataSources.$inferInsert>) => db.insert(businessDataSources).values({
      companyId: company.c, key: `db-${randomUUID().slice(0, 8)}`, name: "Örnek", mode: "server_pull", service: "admob", ...values,
    });
    const refused = async (values: Partial<typeof businessDataSources.$inferInsert>) => {
      const error = await insert(values).then(() => null, (caught: unknown) => caught);
      expect(error, JSON.stringify(values)).not.toBeNull();
    };
    await refused({});
    await refused({ providerAppId: "id1000000001" });
    await refused({ service: "appsflyer", providerAppId: APP_A });
    await insert({ providerAppId: APP_A });
    await refused({ service: "digitalocean" });
    await refused({ service: "digitalocean", providerProjectNames: [] });
    await refused({ service: "digitalocean", providerProjectNames: [""] });
    await refused({ service: "digitalocean", providerProjectNames: Array.from({ length: 11 }, (_, index) => `p${index}`) });
    await refused({ service: "adapty", providerProjectNames: ["x"] });
    await refused({ service: "digitalocean", providerProjectNames: ["x"], replacesRecurringKey: "Servers:Digital Ocean" });
    await refused({ service: "manual_expenses", mode: "manual", replacesRecurringKey: "servers:digitalocean" });
    await insert({ service: "digitalocean", providerProjectNames: ["x"], archivedAt: NOW });
    await insert({ service: "digitalocean", providerProjectNames: ["x", "y"], replacesRecurringKey: "servers:digitalocean" });
    // One live DigitalOcean source per company (the archived one does not count).
    await refused({ service: "digitalocean", providerProjectNames: ["z"] });
  });

  it("adds an AdMob source with its app id once per app, and a DigitalOcean source per company with its projects", async () => {
    const admob = await create({ service: "admob", projectId: products.a, appId: APP_A });
    expect(admob.status, JSON.stringify(admob.body)).toBe(201);
    expect(admob.body as BusinessSourceView).toMatchObject({
      key: "admob-ornek-uygulama-a", name: "AdMob · Örnek uygulama A", service: "admob", mode: "server_pull", displayStatus: "not_connected",
      providerApp: { appId: APP_A, appName: null, currency: null }, digitalocean: null,
    });
    ids.admobA = admob.body.id;
    expect((await sourceRow(ids.admobA)).providerAppId).toBe(APP_A);
    const taken = await create({ service: "admob", projectId: products.b, appId: APP_A });
    expect([taken.status, taken.body.code, taken.body.details?.field]).toEqual([409, "source_app_taken", "appId"]);
    for (const body of [{ service: "admob", projectId: products.b }, { service: "admob", projectId: products.b, appId: "id1000000002" }]) {
      expect((await create(body)).status, JSON.stringify(body)).toBe(400);
    }
    // Another company may read the same app (its own source, its own vault).
    expect((await create({ service: "admob", projectId: products.d, appId: APP_A }, company.b)).status).toBe(201);

    const server = await create({ service: "digitalocean", projectNames: [` ${OUR_PROJECT} `] });
    expect(server.status, JSON.stringify(server.body)).toBe(201);
    expect(server.body as BusinessSourceView).toMatchObject({
      key: "digitalocean", name: "DigitalOcean", service: "digitalocean", projectId: null, projectName: null, providerApp: null,
      digitalocean: {
        projectNames: [OUR_PROJECT], replacesRecurringKey: "servers:digitalocean", estimateAvailable: null, invoicedMonth: null,
        currentMonth: { month: "2026-12", usdCents: null }, previousMonth: { month: "2026-11", usdCents: null },
      },
    });
    ids.digitalocean = server.body.id;
    const second = await create({ service: "digitalocean", projectId: products.b, projectNames: ["baska-proje"] });
    expect([second.status, second.body.code]).toEqual([409, "source_exists"]);
    // A caller without the route's schema (a connection approval) gets the same rule from the service.
    const direct = await createBusinessSource(db, { companyId: company.b, userId: owner, body: { service: "digitalocean" }, now: NOW })
      .then(() => null, (error: { details?: { code?: string; field?: string } }) => error.details);
    expect(direct).toEqual({ code: "invalid_body", field: "projectNames" });
    // Project names and the replaced invoice change on a DigitalOcean source only.
    expect((await patch(ids.admobA, { projectNames: ["x"] })).body.code).toBe("source_wrong_mode");
    const renamed = await patch(ids.digitalocean, { projectNames: ["yanlis-ad"], replacesRecurringKey: null });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(renamed.body.digitalocean).toMatchObject({ projectNames: ["yanlis-ad"], replacesRecurringKey: null });
    expect((await patch(ids.digitalocean, { replacesRecurringKey: "tools:x" })).status).toBe(400);
    expect((await patch(ids.digitalocean, { replacesRecurringKey: "servers:digitalocean" })).status).toBe(200);
  });

  it("connects a DigitalOcean token with its expiry and Finance's AdMob credentials JSON only, never echoing a value", async () => {
    const noExpiry = await post(ids.digitalocean, "connect", { credentials: { value: DO_TOKEN } });
    expect([noExpiry.status, noExpiry.body.code, noExpiry.body.details?.field]).toEqual([400, "invalid_body", "expiresAt"]);
    const connected = await post(ids.digitalocean, "connect", { credentials: { value: DO_TOKEN }, expiresAt: "2027-03-01T00:00:00.000Z" });
    expect(connected.status, JSON.stringify(connected.body)).toBe(200);
    expect(connected.body).toMatchObject({ displayStatus: "setting_up", expiresAt: "2027-03-01T00:00:00.000Z" });
    expect(JSON.stringify(connected.body)).not.toContain(DO_TOKEN);

    const pasted = await post(ids.admobA, "connect", { credentials: { value: '{"v":1,"clientId":"nope","refreshToken":"PASTED-NOT-ECHOED"}' } });
    expect([pasted.status, pasted.body.code, pasted.body.details?.field]).toEqual([400, "invalid_body", "credentials"]);
    expect(JSON.stringify(pasted.body)).not.toContain("PASTED-NOT-ECHOED");
    expect((await post(ids.admobA, "connect", { credentials: { value: CREDENTIALS } })).status).toBe(200);
    expect(await resolveBusinessSourceKey(db, await sourceRow(ids.admobA))).toEqual({ ok: true, value: CREDENTIALS });
  });

  it("runs AdMob's Dene on a fake Google and shows the app and its currency on the card", async () => {
    const tested = await post(ids.admobA, "test");
    expect(tested.body).toEqual({
      ok: true, kind: "admob", day: "2026-11-30", appId: APP_A, appName: "Örnek reklam uygulaması", currency: "USD",
      earningsCents: "350.0000000", daysWithData: 1, timeZone: "America/Los_Angeles",
    });
    expect(calls).toEqual([GOOGLE_TOKEN_URL, `https://admob.googleapis.com/v1/accounts/${PUBLISHER}`, `https://admob.googleapis.com/v1/accounts/${PUBLISHER}/networkReport:generate`]);
    expect((await card(ids.admobA)).providerApp).toEqual({ appId: APP_A, appName: "Örnek reklam uygulaması", currency: "USD" });
    expect((await sourceRow(ids.admobA)).lastTestOkAt?.toISOString()).toBe(NOW.toISOString());
  });

  it("runs DigitalOcean's Dene: refuses a wide token, names the projects seen, and shows only the chosen project's money", async () => {
    dropletsStatus = 200;
    const wide = await post(ids.digitalocean, "test");
    expect(wide.body).toMatchObject({ ok: false, code: "scope_too_broad" });
    expect(calls.map((url) => new URL(url).pathname)).toEqual(["/v2/droplets"]);
    dropletsStatus = 403;
    // The name was changed to a wrong one above: Dene names the projects the invoice carried.
    const wrong = await post(ids.digitalocean, "test");
    expect(wrong.body).toEqual({ ok: false, code: "project_not_found", message: expect.any(String), seen: { part: "projects", names: ["baska-sirket", OUR_PROJECT] } });
    expect((await patch(ids.digitalocean, { projectNames: [OUR_PROJECT] })).status).toBe(200);
    const passed = await post(ids.digitalocean, "test");
    expect(passed.body).toEqual({
      ok: true, kind: "digitalocean", projects: [{ name: OUR_PROJECT, seen: true }], namesSeen: ["baska-sirket", OUR_PROJECT], unassignedItems: 1,
      invoice: { month: "2026-11", cents: "4550.0000000" }, estimate: { month: "2026-12", cents: "150.0000000" }, previewReadable: true,
    });
    expect(JSON.stringify(passed.body)).not.toMatch(/4450/);
    expect(calls.some((url) => url.includes("/balance"))).toBe(false);
    expect((await card(ids.digitalocean)).digitalocean).toMatchObject({ estimateAvailable: true, invoicedMonth: "2026-11" });
    // New names clear the stored pass: activation waits for a new Dene.
    expect((await patch(ids.digitalocean, { projectNames: [OUR_PROJECT, "ikinci-proje"] })).status).toBe(200);
    expect((await sourceRow(ids.digitalocean)).lastTestOkAt).toBeNull();
    expect((await post(ids.digitalocean, "activate", { backfill: "month" })).body.code).toBe("source_not_tested");
    expect((await patch(ids.digitalocean, { projectNames: [OUR_PROJECT] })).status).toBe(200);
    expect((await post(ids.digitalocean, "test")).body).toMatchObject({ ok: true, kind: "digitalocean" });
    // The token never shows in a response, an activity row or the source's stored error.
    const activity = await db.select({ details: activityLog.details }).from(activityLog).where(eq(activityLog.entityId, ids.digitalocean));
    expect(JSON.stringify(activity)).not.toContain(DO_TOKEN);
  });

  it("lets the company's AdMob sources share one Google sign-in, and nothing else", async () => {
    const second = await create({ service: "admob", projectId: products.b, appId: APP_B });
    ids.admobB = second.body.id;
    const secretId = (await sourceRow(ids.admobA)).secretId!;
    const options = await request(app()).get(`${base()}/sources/${ids.admobB}/secret-options`);
    expect(options.body.options.find((option: { secretId: string }) => option.secretId === secretId)).toMatchObject({ selectable: true, reason: null, usedElsewhere: 0 });
    expect((await post(ids.admobB, "connect", { secretId })).status).toBe(200);
    expect(await resolveBusinessSourceKey(db, await sourceRow(ids.admobB))).toEqual({ ok: true, value: CREDENTIALS });
    expect(await resolveBusinessSourceKey(db, await sourceRow(ids.admobA))).toEqual({ ok: true, value: CREDENTIALS });
    // Neither an Adapty source nor the DigitalOcean source may pick it.
    const adapty = (await create({ service: "adapty", projectId: products.c })).body as BusinessSourceView;
    expect((await post(adapty.id, "connect", { secretId })).body.code).toBe("business_finance_secret_shared");
    expect((await post(ids.digitalocean, "connect", { secretId, expiresAt: "2027-03-01T00:00:00.000Z" })).body.code).toBe("business_finance_secret_shared");
  });

  it("activates in each provider's zone, but only after the overlapping manual rows are voided", async () => {
    const created: Record<string, string> = {};
    for (const [label, body] of Object.entries({
      admobDay: { day: "2026-11-15", direction: "income", category: "in_app_ads", amount: "12.00", projectId: products.a },
      noProduct: { day: "2026-11-20", direction: "income", category: "in_app_ads", amount: "3.00", projectId: null },
      otherProduct: { day: "2026-11-16", direction: "income", category: "in_app_ads", amount: "4.00", projectId: products.c },
      before: { day: "2026-10-20", direction: "income", category: "in_app_ads", amount: "5.00", projectId: products.a },
      doOld: { day: "2026-11-28", direction: "expense", category: "servers", amount: "40.00", vendor: "DigitalOcean", recurring: true },
      hetznerOld: { day: "2026-11-27", direction: "expense", category: "servers", amount: "20.00", vendor: "Hetzner", recurring: true },
      doNew: { day: "2026-12-01", direction: "expense", category: "servers", amount: "41.00", vendor: "Digital Ocean" },
      doSlug: { day: "2026-12-01", direction: "expense", category: "servers", amount: "42.00", vendor: "DigitalOcean" },
    })) {
      const response = await entry(body);
      expect(response.status, `${label} ${JSON.stringify(response.body)}`).toBe(201);
      created[label] = response.body.id;
    }
    // AdMob owns its product's in-app income from 1 Nov (its yesterday, 30 Nov in Los Angeles, starts the month), and
    // the in-app rows without a product too: both are listed, nothing changes, the pull is not woken.
    const overlap = await post(ids.admobA, "activate", { backfill: "month" });
    expect([overlap.status, overlap.body.code]).toEqual([409, "manual_overlap"]);
    expect(overlap.body.details).toMatchObject({ sourceId: ids.admobA, from: "2026-11-01", total: 2 });
    expect(overlap.body.details.entries.map((row: { entryId: string }) => row.entryId)).toEqual([created.admobDay, created.noProduct]);
    expect(overlap.body.details.entries[0]).toEqual({ entryId: created.admobDay, day: "2026-11-15", category: "in_app_ads", projectId: products.a, vendor: null, usdCents: "1200.0000000" });
    expect((await sourceRow(ids.admobA)).connectionStatus).toBe("setting_up");
    for (const id of [created.admobDay, created.noProduct]) {
      expect((await request(app()).post(`${base()}/entries/${id}/void`).send({ reason: "Yerini AdMob kaynağı aldı" })).status).toBe(200);
    }
    const activated = await post(ids.admobA, "activate", { backfill: "month" });
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);
    expect((await sourceRow(ids.admobA)).backfillFrom).toBe("2026-11-01");

    // DigitalOcean owns its replaced invoice (`servers:digitalocean`) from 1 Dec (UTC's yesterday is 1 Dec).
    const doOverlap = await post(ids.digitalocean, "activate", { backfill: "month" });
    expect([doOverlap.status, doOverlap.body.code, doOverlap.body.details?.from]).toEqual([409, "manual_overlap", "2026-12-01"]);
    expect(doOverlap.body.details.entries.map((row: { entryId: string }) => row.entryId)).toEqual([created.doSlug]);
    expect((await request(app()).post(`${base()}/entries/${created.doSlug}/void`).send({ reason: "Yerini DigitalOcean kaynağı aldı" })).status).toBe(200);
    const doActivated = await post(ids.digitalocean, "activate", { backfill: "month" });
    expect(doActivated.status, JSON.stringify(doActivated.body)).toBe(200);
    expect((await sourceRow(ids.digitalocean)).backfillFrom).toBe("2026-12-01");
  });

  it("refuses a manual entry on a day a connected source owns, and keeps every other entry", async () => {
    const covered = await entry({ day: "2026-11-25", direction: "income", category: "in_app_ads", amount: "9.00", projectId: products.a });
    expect([covered.status, covered.body.code]).toEqual([409, "source_covers_entry"]);
    expect(covered.body.details).toMatchObject({ sourceId: ids.admobA, service: "admob", from: "2026-11-01" });
    for (const body of [
      { day: "2026-10-31", direction: "income", category: "in_app_ads", amount: "9.00", projectId: products.a },
      { day: "2026-11-25", direction: "income", category: "in_app_ads", amount: "9.00", projectId: products.c },
      { day: "2026-11-25", direction: "income", category: "in_app_ads", amount: "9.00", projectId: null },
      { day: "2026-12-01", direction: "expense", category: "servers", amount: "20.00", vendor: "Hetzner" },
      { day: "2026-11-30", direction: "expense", category: "servers", amount: "40.00", vendor: "DigitalOcean" },
    ]) {
      expect((await entry(body)).status, JSON.stringify(body)).toBe(201);
    }
    const server = await entry({ day: "2026-12-01", direction: "expense", category: "servers", amount: "43.00", vendor: "digitalocean " });
    expect([server.status, server.body.code, server.body.details?.service]).toEqual([409, "source_covers_entry", "digitalocean"]);
  });

  it("keeps one record per money through later changes: keys, replacements, names, re-consent and disconnects", async () => {
    // A DigitalOcean token is one printable word.
    const spaced = await post(ids.digitalocean, "connect", { credentials: { value: "not a token\nat all, two lines" }, expiresAt: "2027-03-01T00:00:00.000Z" });
    expect([spaced.status, spaced.body.code, spaced.body.details?.reason]).toEqual([400, "invalid_body", "digitalocean_token"]);

    // Another server invoice may become the replaced one only once its manual rows on the owned days are voided.
    const other = await entry({ day: "2026-12-01", direction: "expense", category: "servers", amount: "15.00", vendor: "OneProvider" });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const switched = await patch(ids.digitalocean, { replacesRecurringKey: "servers:oneprovider" });
    expect([switched.status, switched.body.code]).toEqual([409, "manual_overlap"]);
    expect(switched.body.details.entries.map((row: { entryId: string }) => row.entryId)).toEqual([other.body.id]);
    expect((await sourceRow(ids.digitalocean)).replacesRecurringKey).toBe("servers:digitalocean");

    // A replacement is new money unless it corrects the covering source's own row.
    const voided = (body: Record<string, unknown>) => request(app()).post(`${base()}/entries/${other.body.id}/void`).send({
      reason: "Düzeltme", replacement: { day: "2026-12-01", direction: "expense", category: "servers", amount: "15.00", currency: "USD", certainty: "final", ...body },
    });
    const intoCovered = await voided({ vendor: "DigitalOcean" });
    expect([intoCovered.status, intoCovered.body.code]).toEqual([409, "source_covers_entry"]);
    expect((await voided({ vendor: "Hetzner" })).status).toBe(200);

    // New project names pause a working source and read its whole history again once "Dene" and activation pass.
    expect((await patch(ids.digitalocean, { projectNames: [OUR_PROJECT, "ikinci-proje"] })).status).toBe(200);
    let server = await sourceRow(ids.digitalocean);
    expect([server.connectionStatus, server.nextPullAt, server.lastTestOkAt, server.resendFrom]).toEqual(["setting_up", null, null, "2026-12-01"]);
    expect((await patch(ids.digitalocean, { projectNames: [OUR_PROJECT] })).status).toBe(200);
    expect((await post(ids.digitalocean, "test")).body).toMatchObject({ ok: true });
    expect((await post(ids.digitalocean, "activate", { backfill: "month" })).status).toBe(200);
    server = await sourceRow(ids.digitalocean);
    expect([server.connectionStatus, server.resendFrom]).toEqual(["connected", "2026-12-01"]);

    // Once AdMob holds data, a new Google consent activates again without asking to void the in-app rows typed without
    // a product since (another network's income the owner was allowed to type).
    await db.update(businessDataSources).set({ lastDataDay: "2026-11-30" }).where(eq(businessDataSources.id, ids.admobA));
    expect((await post(ids.admobA, "connect", { credentials: { value: CREDENTIALS } })).status).toBe(200);
    expect((await post(ids.admobA, "test")).body).toMatchObject({ ok: true });
    const again = await post(ids.admobA, "activate", { backfill: "month" });
    expect(again.status, JSON.stringify(again.body)).toBe(200);

    // Disconnected, AdMob still owns the days it holds (to its last data day); later days are the owner's again. Its
    // Finance key stays while the sibling app's source reads it, and the last source to leave archives it.
    const secretId = (await sourceRow(ids.admobA)).secretId!;
    expect((await post(ids.admobA, "disconnect")).status).toBe(200);
    const held = await entry({ day: "2026-11-20", direction: "income", category: "in_app_ads", amount: "2.00", projectId: products.a });
    expect([held.status, held.body.code]).toEqual([409, "source_covers_entry"]);
    expect((await entry({ day: "2026-12-01", direction: "income", category: "in_app_ads", amount: "2.00", projectId: products.a })).status).toBe(201);
    const secretStatus = async () => (await db.select({ status: companySecrets.status }).from(companySecrets).where(eq(companySecrets.id, secretId)))[0]!.status;
    expect(await secretStatus()).toBe("active");
    expect((await post(ids.admobB, "disconnect")).status).toBe(200);
    expect(await secretStatus()).toBe("archived");
  });

  it("stops reminding the replaced invoice while the DigitalOcean source covers the month; Hetzner keeps reminding", async () => {
    // Company b: October's two recurring server invoices, and a DigitalOcean source that owns its invoice from 1 Dec.
    const late = app(new Date("2026-12-26T09:00:00.000Z"));
    const server = await request(late).post(`${base(company.b)}/sources`).send({ service: "digitalocean", projectNames: ["baska-sunucular"] });
    expect(server.status, JSON.stringify(server.body)).toBe(201);
    await db.update(businessDataSources).set({ connectionStatus: "connected", connectedAt: NOW, backfillFrom: "2026-12-01" }).where(eq(businessDataSources.id, server.body.id));
    for (const vendor of ["DigitalOcean", "Hetzner"]) {
      const typed = await request(late).post(`${base(company.b)}/entries`).send({
        day: "2026-10-28", direction: "expense", category: "servers", amount: "30.00", vendor, recurring: true, currency: "USD", certainty: "final",
      });
      expect(typed.status, JSON.stringify(typed.body)).toBe(201);
    }
    const reminders = async (month: string) => {
      const views = (await request(late).get(`${base(company.b)}/sources?month=${month}`)).body.sources as BusinessSourceView[];
      return (views.find((view) => view.service === "manual_expenses")?.reminders ?? []).map((reminder) => reminder.recurringKey).sort();
    };
    // Before the source's history the invoice is still the owner's to type; from it on only Hetzner reminds.
    expect(await reminders("2026-11")).toEqual(["servers:digitalocean", "servers:hetzner"]);
    expect(await reminders("2026-12")).toEqual(["servers:hetzner"]);
    // Turned off on the card, the invoice reminds again.
    expect((await request(late).patch(`${base(company.b)}/sources/${server.body.id}`).send({ replacesRecurringKey: null })).status).toBe(200);
    expect(await reminders("2026-12")).toEqual(["servers:digitalocean", "servers:hetzner"]);
  });
});
