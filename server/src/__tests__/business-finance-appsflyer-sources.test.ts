import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agents,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  companySecretBindings,
  companySecrets,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import type { BusinessSourceView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceKeyEntryRoutes } from "../routes/business-finance-key-entry.js";
import { APPSFLYER_APPS_URL } from "../services/business-finance/providers/appsflyer.js";
import { createBusinessSourceTestLimiter } from "../services/business-finance/source-actions.js";
import { businessSourceBindingProblem, resolveBusinessSourceKey } from "../services/business-finance/source-credentials.js";
import { createBusinessSource } from "../services/business-finance/sources.js";
import { secretService } from "../services/secrets.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance) AppsFlyer (2026-11-30, doc/business-finance.md §8.9): the source side. Migration 0390's checks, adding
 * an AppsFlyer source with its app id, the one narrow exception to "one key per source" (the AppsFlyer sources of a
 * company may share the one Finance token; every other sharing stays refused), and "Dene" as the first real contact
 * (the app list, yesterday's UTC report, only header names on an unexpected answer, one test a minute). Invented apps,
 * campaigns, figures and key values; the global `fetch` is a guard that fails the file if anything calls it.
 */

const FIXTURES = new URL("./fixtures/business-finance/", import.meta.url);
const REPORT_CSV = readFileSync(new URL("appsflyer-report.synthetic.csv", FIXTURES), "utf8");
const APPS_JSON = readFileSync(new URL("appsflyer-apps.synthetic.json", FIXTURES), "utf8");
// 01:30 on 29 Nov in Istanbul is 22:30 on 28 Nov in UTC: AppsFlyer's yesterday is the 27th.
const NOW = new Date("2026-11-28T22:30:00.000Z");
const TOKEN = "synthetic-appsflyer-token-not-secret";
const TOKEN_2 = "synthetic-appsflyer-token-not-secret-2";

/** The synthetic report cut to the asked days (the header always), as AppsFlyer answers a range. */
function reportFor(url: string): Response {
  const [, from, to] = /from=(\d{4}-\d{2}-\d{2})&to=(\d{4}-\d{2}-\d{2})/.exec(url) ?? [];
  const lines = REPORT_CSV.split("\r\n").filter((line, index) => index === 0 || (line.slice(0, 10) >= from! && line.slice(0, 10) <= to!));
  return new Response(lines.join("\r\n"), { status: 200, headers: { "content-type": "text/csv" } });
}

const globalFetchGuard = vi.fn(async () => {
  throw new Error("the global fetch was called from an AppsFlyer test");
});

describe("the binding rule with AppsFlyer siblings (pure)", () => {
  const own = "business-finance-source:own";
  const sibling = "business-finance-source:sibling";
  const binding = (targetType: string, targetId: string, configPath = "business_finance.api_key") => ({ targetType, targetId, configPath });

  it("lets a sibling AppsFlyer source's own binding share the key, and nothing else", () => {
    const bindings = [binding("system", own), binding("system", sibling)];
    expect(businessSourceBindingProblem(bindings, "own")).toBe("secret_shared");
    expect(businessSourceBindingProblem(bindings, "own", new Set([sibling]))).toBeNull();
    // An agent next to the sibling, or the sibling's id at another config path, stays foreign.
    expect(businessSourceBindingProblem([...bindings, binding("agent", "a1", "env.KEY")], "own", new Set([sibling]))).toBe("secret_shared");
    expect(businessSourceBindingProblem([binding("system", own), binding("system", sibling, "env.KEY")], "own", new Set([sibling]))).toBe("secret_shared");
    expect(businessSourceBindingProblem([binding("system", sibling)], "own", new Set([sibling]))).toBe("binding_missing");
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres AppsFlyer source tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("AppsFlyer sources, keys and Dene (routes + postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let home = "";
  const company = { a: randomUUID(), b: randomUUID() };
  const owner = `u-${randomUUID()}`;
  const agentId = randomUUID();
  const products = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID(), e: randomUUID() };
  const actor = {
    type: "board", source: "session", userId: owner, companyIds: [company.a, company.b], isInstanceAdmin: false,
    memberships: [
      { companyId: company.a, membershipRole: "owner", status: "active" },
      { companyId: company.b, membershipRole: "owner", status: "active" },
    ],
  };
  let report: (url: string) => Response = reportFor;
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, authorization: ((init.headers ?? {}) as Record<string, string>).Authorization ?? null });
    if (url === APPSFLYER_APPS_URL) return new Response(APPS_JSON, { status: 200, headers: { "content-type": "application/json" } });
    return report(url);
  };

  function app(options: { appsflyerTestLimiter?: ReturnType<typeof createBusinessSourceTestLimiter> } = {}) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as unknown as { actor: unknown }).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceKeyEntryRoutes(db, {
      now: () => NOW,
      fetcher,
      appsflyerTestLimiter: options.appsflyerTestLimiter ?? createBusinessSourceTestLimiter(1_000),
    }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;
  const create = (body: Record<string, unknown>, companyId = company.a) => request(app()).post(`${base(companyId)}/sources`).send(body);
  const post = (sourceId: string, action: string, body: unknown = {}, testApp = app()) =>
    request(testApp).post(`${base()}/sources/${sourceId}/${action}`).send(body);
  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;

  beforeAll(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), "paperclip-finance-appsflyer-")));
    vi.stubEnv("PAPERCLIP_HOME", home);
    vi.stubEnv("PAPERCLIP_INSTANCE_ID", "finance-appsflyer-test");
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY_FILE", join(home, "master.key"));
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-appsflyer-sources-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `A${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values({ id: owner, name: "Örnek sahip", email: "sahip@example.test", createdAt: NOW, updatedAt: NOW });
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
      { companyId: company.b, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values({ id: agentId, companyId: company.a, name: "Örnek ajan", role: "engineer", status: "idle" });
    await db.insert(projects).values([
      { id: products.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: products.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: products.c, companyId: company.a, name: "Örnek uygulama C" },
      { id: products.d, companyId: company.b, name: "Başka uygulama" },
      { id: products.e, companyId: company.a, name: "Örnek uygulama E" },
    ]);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: owner },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: owner },
    ]);
  }, 90_000);

  beforeEach(() => {
    vi.stubGlobal("fetch", globalFetchGuard);
    calls.length = 0;
    report = reportFor;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    expect(globalFetchGuard).not.toHaveBeenCalled();
    await db?.$client.end();
    await tempDb?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  it("checks the app id in the database: required for AppsFlyer only, `id` and digits, one live source per app", async () => {
    const insert = (values: Partial<typeof businessDataSources.$inferInsert>) => db.insert(businessDataSources).values({
      companyId: company.b, key: `db-${randomUUID().slice(0, 8)}`, name: "Örnek", mode: "server_pull", service: "appsflyer", ...values,
    });
    const refused = async (values: Partial<typeof businessDataSources.$inferInsert>) => {
      const error = await insert(values).then(() => null, (caught: unknown) => caught);
      expect(error, JSON.stringify(values)).not.toBeNull();
    };
    await refused({});
    await refused({ providerAppId: "1000000001" });
    await refused({ providerAppId: `id${"1".repeat(31)}` });
    await refused({ service: "adapty", providerAppId: "id1000000001" });
    await insert({ providerAppId: "id2000000001", archivedAt: NOW });
    await insert({ providerAppId: "id2000000001" });
    await refused({ providerAppId: "id2000000001" });
  });

  it("adds an AppsFlyer source with its app id, once per app, and never changes the id", async () => {
    const created = await create({ service: "appsflyer", projectId: products.a, appId: "id1000000001" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body as BusinessSourceView).toMatchObject({
      key: "appsflyer-ornek-uygulama-a",
      name: "AppsFlyer · Örnek uygulama A",
      mode: "server_pull",
      service: "appsflyer",
      displayStatus: "not_connected",
      providerApp: { appId: "id1000000001", appName: null, currency: null },
    });
    expect((await sourceRow(created.body.id)).providerAppId).toBe("id1000000001");
    const taken = await create({ service: "appsflyer", projectId: products.b, appId: "id1000000001" });
    expect([taken.status, taken.body.code, taken.body.details?.field]).toEqual([409, "source_app_taken", "appId"]);
    // The id is required for AppsFlyer, refused for others and refused malformed (the strict schema: 400).
    for (const body of [
      { service: "appsflyer", projectId: products.b },
      { service: "appsflyer", projectId: products.b, appId: "1000000002" },
      { service: "adapty", projectId: products.b, appId: "id1000000002" },
    ]) {
      expect((await create(body)).status, JSON.stringify(body)).toBe(400);
    }
    // A caller without the route's schema (a connection approval) gets the same rule from the service.
    const direct = await createBusinessSource(db, { companyId: company.a, userId: owner, body: { service: "appsflyer", projectId: products.c }, now: NOW })
      .then(() => null, (error: { details?: { code?: string; field?: string } }) => error.details);
    expect(direct).toEqual({ code: "invalid_body", field: "appId" });
    const patched = await request(app()).patch(`${base()}/sources/${created.body.id}`).send({ appId: "id1000000009" });
    expect(patched.status).toBe(400);
    expect((await sourceRow(created.body.id)).providerAppId).toBe("id1000000001");
    // Another company may read the same app.
    expect((await create({ service: "appsflyer", projectId: products.d, appId: "id1000000001" }, company.b)).status).toBe(201);
    // An Adapty card names no app.
    const adapty = await create({ service: "adapty", projectId: products.a });
    expect(adapty.body.providerApp).toBeNull();
  });

  it("lets the company's AppsFlyer sources share one Finance token, and refuses every other sharing", async () => {
    const first = (await db.select().from(businessDataSources).where(and(eq(businessDataSources.companyId, company.a), eq(businessDataSources.service, "appsflyer"))))[0]!;
    expect((await post(first.id, "connect", { credentials: { value: TOKEN } })).status).toBe(200);
    const secretId = (await sourceRow(first.id)).secretId!;
    const second = (await create({ service: "appsflyer", projectId: products.b, appId: "id1000000002" })).body as BusinessSourceView;

    // The second app's source may pick the token the first one uses; it counts as no other use.
    const options = await request(app()).get(`${base()}/sources/${second.id}/secret-options`);
    expect(options.body.options.find((option: { secretId: string }) => option.secretId === secretId)).toMatchObject({ selectable: true, reason: null, usedElsewhere: 0 });
    const picked = await post(second.id, "connect", { secretId });
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    for (const id of [first.id, second.id]) {
      expect(await resolveBusinessSourceKey(db, await sourceRow(id))).toEqual({ ok: true, value: TOKEN });
    }
    // Both pass Dene and activate with the shared key.
    for (const id of [first.id, second.id]) {
      expect((await post(id, "test")).body).toMatchObject({ ok: true, kind: "attribution" });
      const activated = await post(id, "activate", { backfill: "month" });
      expect(activated.status, JSON.stringify(activated.body)).toBe(200);
    }

    // An Adapty source of the company may not pick it, nor may a source of another company.
    const adapty = (await create({ service: "adapty", projectId: products.c })).body as BusinessSourceView;
    const adaptyOptions = await request(app()).get(`${base()}/sources/${adapty.id}/secret-options`);
    expect(adaptyOptions.body.options.find((option: { secretId: string }) => option.secretId === secretId)).toMatchObject({ selectable: false, reason: "in_use" });
    expect((await post(adapty.id, "connect", { secretId })).body.code).toBe("business_finance_secret_shared");
    const elsewhere = (await db.select().from(businessDataSources).where(and(eq(businessDataSources.companyId, company.b), eq(businessDataSources.service, "appsflyer"))))[0]!;
    const foreign = await request(app()).post(`${base(company.b)}/sources/${elsewhere.id}/connect`).send({ secretId });
    expect([foreign.status, foreign.body.code]).toEqual([404, "not_found"]);

    // Typed again on the first source, the token is rotated in place: the second app's source reads the new value.
    const rotated = await post(first.id, "connect", { credentials: { value: TOKEN_2 } });
    expect(rotated.status).toBe(200);
    expect((await sourceRow(first.id)).secretId).toBe(secretId);
    expect(await resolveBusinessSourceKey(db, await sourceRow(second.id))).toEqual({ ok: true, value: TOKEN_2 });

    // An agent bound to the token makes it shared for every source: no agent ever holds the AppsFlyer token.
    await db.insert(companySecretBindings).values({ companyId: company.a, secretId, targetType: "agent", targetId: agentId, configPath: "env.APPSFLYER_TOKEN" });
    expect(await resolveBusinessSourceKey(db, await sourceRow(second.id))).toEqual({ ok: false, code: "secret_shared" });
    expect((await post(second.id, "activate", { backfill: "month" })).body.code).toBe("business_finance_secret_shared");
    await db.delete(companySecretBindings).where(and(eq(companySecretBindings.secretId, secretId), eq(companySecretBindings.targetType, "agent")));

    // Disconnecting the first source keeps the token its sibling still reads; the last one lets it go.
    const disconnected = await post(first.id, "disconnect");
    expect(disconnected.status).toBe(200);
    expect((await db.select().from(companySecrets).where(eq(companySecrets.id, secretId)))[0]!.status).toBe("active");
    expect(await resolveBusinessSourceKey(db, await sourceRow(second.id))).toEqual({ ok: true, value: TOKEN_2 });
    expect((await secretService(db).listBindings(company.a, secretId)).map((binding) => binding.targetId)).toEqual([`business-finance-source:${second.id}`]);
  });

  it("makes Dene the first real contact: the app list, yesterday's UTC report, header names only, one test a minute", async () => {
    // The first source of this app was disconnected, not archived: the app stays taken.
    expect((await create({ service: "appsflyer", projectId: products.e, appId: "id1000000001" })).body.code).toBe("source_app_taken");
    const [row] = await db.select().from(businessDataSources)
      .where(and(eq(businessDataSources.companyId, company.a), eq(businessDataSources.providerAppId, "id1000000001")));
    expect((await post(row!.id, "connect", { credentials: { value: TOKEN } })).status).toBe(200);
    const passed = await post(row!.id, "test");
    expect(passed.body).toEqual({
      ok: true, kind: "attribution", day: "2026-11-27", appId: "id1000000001", appName: "Örnek uygulama A", currency: "EUR",
      installs: 120, clicks: 470, impressions: 20000, costCents: "25760.0000000",
    });
    expect(calls.map((call) => call.url)).toEqual([
      APPSFLYER_APPS_URL,
      "https://hq1.appsflyer.com/api/agg-data/export/app/id1000000001/partners_by_date_report/v5?from=2026-11-27&to=2026-11-27",
    ]);
    const view = (await request(app()).get(`${base()}/sources`)).body.sources.find((entry: BusinessSourceView) => entry.id === row!.id) as BusinessSourceView;
    expect(view.providerApp).toEqual({ appId: "id1000000001", appName: "Örnek uygulama A", currency: "EUR" });

    // A header the parser does not know: only its names come back, never a value or the URL.
    report = () => new Response("Date,Media Source,Kampanya,Installs\r\n2026-11-27,Gizli Ağ,Gizli kampanya,7\r\n", { status: 200 });
    const odd = await post(row!.id, "test");
    expect(odd.body).toEqual({
      ok: false, code: "response_shape", message: expect.any(String), seen: { part: "report", names: ["Date", "Media Source", "Kampanya", "Installs"] },
    });
    expect(JSON.stringify(odd.body)).not.toMatch(/Gizli|hq1\.appsflyer|7"/);

    // One test a minute per AppsFlyer source.
    const limited = app({ appsflyerTestLimiter: createBusinessSourceTestLimiter(1) });
    expect((await post(row!.id, "test", {}, limited)).status).toBe(200);
    const second = await post(row!.id, "test", {}, limited);
    expect([second.status, second.body.code, second.headers["retry-after"]]).toEqual([429, undefined, "60"]);
  });

  it("answers app_not_found when the token's account has no such app, and starts AppsFlyer's history from UTC's yesterday", async () => {
    const source = (await create({ service: "appsflyer", projectId: products.c, appId: "id1000000009" })).body as BusinessSourceView;
    expect((await post(source.id, "connect", { credentials: { value: TOKEN } })).status).toBe(200);
    expect((await post(source.id, "test")).body).toMatchObject({ ok: false, code: "app_not_found" });
    expect(calls.map((call) => call.url)).toEqual([APPSFLYER_APPS_URL]);
    // The pull's own yesterday is UTC's (27 Nov), the finance zone's is 28 Nov: on the 1st of a month they differ.
    const december = new Date("2026-12-01T22:30:00.000Z");
    const late = express();
    late.use(express.json());
    late.use((req, _res, next) => {
      (req as unknown as { actor: unknown }).actor = actor;
      next();
    });
    late.use("/api", businessFinanceKeyEntryRoutes(db, { now: () => december, fetcher }));
    late.use(errorHandler);
    const second = (await db.select().from(businessDataSources).where(and(eq(businessDataSources.companyId, company.a), eq(businessDataSources.providerAppId, "id1000000002"))))[0]!;
    // Its key was rotated since its last test (one token for both apps), so it is tested again first.
    expect((await request(late).post(`${base()}/sources/${second.id}/test`).send({})).body).toMatchObject({ ok: true, day: "2026-11-30", installs: 0 });
    const activated = await request(late).post(`${base()}/sources/${second.id}/activate`).send({ backfill: "month" });
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);
    expect((await sourceRow(second.id)).backfillFrom).toBe("2026-11-01");
  });
});
