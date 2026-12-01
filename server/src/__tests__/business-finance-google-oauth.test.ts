import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { BUSINESS_ADMOB_OAUTH_SCOPE } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { isSecretSensitiveHttpRequest } from "../middleware/http-log-policy.js";
import { businessFinanceOauthRoutes } from "../routes/business-finance-oauth.js";
import { createGoogleOauthStateStore } from "../services/business-finance/google-oauth-flow.js";
import { GOOGLE_TOKEN_URL } from "../services/business-finance/providers/google-oauth.js";
import { resolveBusinessSourceKey } from "../services/business-finance/source-credentials.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance) AdMob (2026-12-01, doc/business-finance.md §8.10.2): "Google'a bağlan", Finance's own Google OAuth. The
 * routes are owner-only, the state is single use and expires after 10 minutes, PKCE S256 binds the code to the start, the
 * callback needs the same user still owning the company and refuses an answer without a refresh token or the AdMob
 * scope, and only `{"v":1,"clientId","clientSecret","refreshToken"}` reaches the vault, never an access token. A fake
 * Google token endpoint (injected fetcher); the global `fetch` fails the file if anything calls it. Invented ids and
 * synthetic secrets only.
 */

const NOW = new Date("2026-12-01T10:00:00.000Z");
const PUBLIC = "https://paperclip.test";
const CALLBACK = "/api/business-finance/oauth/google/callback";
const CLIENT = { clientId: "123456789012-synthetic.apps.googleusercontent.com", clientSecret: "synthetic-client-secret" };
const ACCESS_TOKEN = "synthetic-access-token-never-stored";
const REFRESH_TOKEN = "synthetic-refresh-token";

const globalFetchGuard = vi.fn(async () => {
  throw new Error("the global fetch was called from a Google sign-in test");
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres Google sign-in tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("Google sign-in for an AdMob source (routes + postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let home = "";
  const companyId = randomUUID();
  const owner = `u-${randomUUID()}`;
  const other = `u-${randomUUID()}`;
  const productId = randomUUID();
  const agentId = randomUUID();
  let prefix = "";
  const ids = { admob: "", adapty: "" };
  const ownerActor = (role = "owner") => ({
    type: "board", source: "session", userId: owner, companyIds: [companyId], isInstanceAdmin: false,
    memberships: [{ companyId, membershipRole: role, status: "active" }],
  });
  let actor: Record<string, unknown> = ownerActor();
  let clock = NOW;
  let store = createGoogleOauthStateStore();
  // The fake token endpoint: checks the PKCE verifier against the challenge of the start and answers `tokenAnswer`.
  const challenges: string[] = [];
  const exchanges: Array<Record<string, string>> = [];
  let tokenAnswer: () => Record<string, unknown> = () => ({ access_token: ACCESS_TOKEN, refresh_token: REFRESH_TOKEN, scope: BUSINESS_ADMOB_OAUTH_SCOPE, expires_in: 3599 });
  const fetcher = async (url: string, init: RequestInit) => {
    if (url !== GOOGLE_TOKEN_URL) throw new Error(`unexpected request to ${url}`);
    const form = Object.fromEntries(new URLSearchParams(String(init.body)));
    exchanges.push(form);
    const challenge = createHash("sha256").update(form.code_verifier ?? "").digest("base64url");
    if (!challenges.includes(challenge)) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    return new Response(JSON.stringify(tokenAnswer()), { status: 200, headers: { "content-type": "application/json" } });
  };

  function app(publicBaseUrl: string | null = PUBLIC) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as unknown as { actor: unknown }).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceOauthRoutes(db, { authPublicBaseUrl: publicBaseUrl ?? undefined, now: () => clock, fetcher, store }));
    testApp.use(errorHandler);
    return testApp;
  }
  const google = (sourceId: string) => `/api/companies/${companyId}/business-finance/sources/${sourceId}/oauth/google`;
  async function start(testApp = app()) {
    const response = await request(testApp).post(`${google(ids.admob)}/start`).send(CLIENT);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const url = new URL(response.body.authorizationUrl);
    challenges.push(url.searchParams.get("code_challenge")!);
    return { state: url.searchParams.get("state")!, url, body: response.body };
  }
  const callback = (query: Record<string, string>, headers: Record<string, string> = {}) =>
    request(app()).get(`${CALLBACK}?${new URLSearchParams(query).toString()}`).set(headers);
  const sourceRow = async () => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, ids.admob)))[0]!;
  const keyPage = (result: string) => `/${prefix}/finance/sources/${ids.admob}/connect?google=${result}`;

  beforeAll(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), "paperclip-finance-google-")));
    vi.stubEnv("PAPERCLIP_HOME", home);
    vi.stubEnv("PAPERCLIP_INSTANCE_ID", "finance-google-test");
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY_FILE", join(home, "master.key"));
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-google-oauth-");
    db = createDb(tempDb.connectionString);
    prefix = `G${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values({ id: companyId, name: "Örnek şirket", issuePrefix: prefix });
    await db.insert(authUsers).values([
      { id: owner, name: "Örnek sahip", email: "sahip@example.test", createdAt: NOW, updatedAt: NOW },
      { id: other, name: "Örnek üye", email: "uye@example.test", createdAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: other, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(projects).values({ id: productId, companyId, name: "Örnek uygulama" });
    await db.insert(agents).values({ id: agentId, companyId, name: "Örnek ajan", role: "engineer", status: "idle" });
    await db.insert(businessFinanceSettings).values({ companyId, enabledAt: NOW, enabledByUserId: owner });
    const [admob] = await db.insert(businessDataSources).values({
      companyId, key: "admob-ornek", name: "AdMob · Örnek uygulama", mode: "server_pull", service: "admob", projectId: productId,
      providerAppId: "ca-app-pub-1234567890123456~1000000001", connectionStatus: "not_connected",
    }).returning();
    const [adapty] = await db.insert(businessDataSources).values({
      companyId, key: "adapty-ornek", name: "Adapty · Örnek uygulama", mode: "server_pull", service: "adapty", projectId: productId, connectionStatus: "not_connected",
    }).returning();
    ids.admob = admob!.id;
    ids.adapty = adapty!.id;
  }, 90_000);

  beforeEach(() => {
    vi.stubGlobal("fetch", globalFetchGuard);
    actor = ownerActor();
    clock = NOW;
    store = createGoogleOauthStateStore();
    exchanges.length = 0;
    tokenAnswer = () => ({ access_token: ACCESS_TOKEN, refresh_token: REFRESH_TOKEN, scope: BUSINESS_ADMOB_OAUTH_SCOPE, expires_in: 3599 });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    expect(globalFetchGuard).not.toHaveBeenCalled();
    await db?.$client.end();
    await tempDb?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  it("names the redirect URI under the https public address only, and says why there is none", async () => {
    const info = await request(app()).get(google(ids.admob));
    expect(info.status).toBe(200);
    expect(info.body).toEqual({ available: true, redirectUri: `${PUBLIC}${CALLBACK}`, code: null, scope: BUSINESS_ADMOB_OAUTH_SCOPE });
    expect(info.headers["cache-control"]).toBe("no-store");
    for (const base of [null, "http://paperclip.test"]) {
      const none = await request(app(base)).get(google(ids.admob)).set("x-forwarded-proto", "https").set("host", "spoofed.test");
      expect(none.body, String(base)).toEqual({ available: false, redirectUri: null, code: "oauth_public_url_missing", scope: BUSINESS_ADMOB_OAUTH_SCOPE });
    }
    expect((await request(app()).get(google(ids.adapty))).body.code).toBe("source_wrong_mode");
  });

  it("starts for an owner only, needs an https address, and asks Google for admob.report, offline, consent and S256", async () => {
    actor = { type: "agent", source: "agent_key", companyId, agentId };
    const agentCall = await request(app()).post(`${google(ids.admob)}/start`).send(CLIENT);
    expect([agentCall.status, agentCall.body.code]).toEqual([403, "business_finance_agent_forbidden"]);
    expect((await request(app()).get(google(ids.admob))).body.code).toBe("business_finance_agent_forbidden");
    actor = ownerActor("member");
    const member = await request(app()).post(`${google(ids.admob)}/start`).send(CLIENT);
    expect([member.status, member.body.code]).toEqual([403, "business_finance_owner_required"]);
    actor = ownerActor();
    expect((await request(app()).post(`${google(ids.adapty)}/start`).send(CLIENT)).body.code).toBe("source_wrong_mode");
    expect((await request(app()).post(`${google(ids.admob)}/start`).send({ clientId: CLIENT.clientId })).status).toBe(400);
    const plain = await request(app("http://paperclip.test")).post(`${google(ids.admob)}/start`).send(CLIENT);
    expect([plain.status, plain.body.code]).toEqual([409, "oauth_public_url_missing"]);
    expect(store.size()).toBe(0);

    const { url, body } = await start();
    expect(body).toEqual({ authorizationUrl: expect.any(String), redirectUri: `${PUBLIC}${CALLBACK}`, expiresAt: "2026-12-01T10:10:00.000Z" });
    expect(JSON.stringify(body)).not.toContain(CLIENT.clientSecret);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries([...url.searchParams].filter(([key]) => !["state", "code_challenge"].includes(key)))).toEqual({
      client_id: CLIENT.clientId, redirect_uri: `${PUBLIC}${CALLBACK}`, response_type: "code", scope: BUSINESS_ADMOB_OAUTH_SCOPE,
      access_type: "offline", prompt: "consent", code_challenge_method: "S256",
    });
    expect(url.searchParams.get("state")!.length).toBeGreaterThanOrEqual(43);
    expect(store.size()).toBe(1);
    // Nothing is stored before Google answers.
    expect((await sourceRow()).secretId).toBeNull();
  });

  it("saves only the credentials JSON through connect when Google answers, and sends the owner back to the key page", async () => {
    const { state } = await start();
    const back = await callback({ state, code: "c0de", scope: BUSINESS_ADMOB_OAUTH_SCOPE });
    expect(back.status).toBe(303);
    expect(back.headers.location).toBe(keyPage("connected"));
    expect(back.headers["cache-control"]).toBe("no-store");
    expect(back.headers["referrer-policy"]).toBe("no-referrer");
    // The code was exchanged with the verifier whose S256 is the start's challenge (the fake refuses any other).
    expect(exchanges).toHaveLength(1);
    expect(exchanges[0]).toMatchObject({ grant_type: "authorization_code", code: "c0de", client_id: CLIENT.clientId, redirect_uri: `${PUBLIC}${CALLBACK}` });
    const row = await sourceRow();
    expect([row.connectionStatus, row.secretOrigin]).toEqual(["setting_up", "created"]);
    const key = await resolveBusinessSourceKey(db, row);
    expect(key.ok && JSON.parse(key.value)).toEqual({ v: 1, clientId: CLIENT.clientId, clientSecret: CLIENT.clientSecret, refreshToken: REFRESH_TOKEN });
    expect(key.ok && key.value).not.toContain(ACCESS_TOKEN);
    const [saved] = await db.select({ details: activityLog.details }).from(activityLog)
      .where(and(eq(activityLog.entityId, ids.admob), eq(activityLog.action, "business_finance.source_key_saved")));
    expect(saved?.details).toMatchObject({ sourceId: ids.admob, mode: "created" });
    expect(JSON.stringify(saved?.details)).not.toMatch(/synthetic/);
    // Single use: the same state again is unknown.
    expect((await callback({ state, code: "c0de" })).headers.location).toBe("/finance/sources?google=state_invalid");
  });

  it("refuses an unknown, used or expired state, another person, a lost ownership and Google's error", async () => {
    expect((await callback({})).headers.location).toBe("/finance/sources?google=state_invalid");
    expect((await callback({ state: "nope", code: "c" })).headers.location).toBe("/finance/sources?google=state_invalid");
    const expired = await start();
    clock = new Date(NOW.getTime() + 11 * 60_000);
    expect((await callback({ state: expired.state, code: "c" })).headers.location).toBe("/finance/sources?google=state_invalid");
    clock = NOW;
    const someoneElse = await start();
    actor = { ...ownerActor(), userId: other };
    expect((await callback({ state: someoneElse.state, code: "c" })).headers.location).toBe(keyPage("owner_required"));
    const demoted = await start();
    actor = ownerActor("member");
    expect((await callback({ state: demoted.state, code: "c" })).headers.location).toBe(keyPage("owner_required"));
    actor = ownerActor();
    const denied = await start();
    expect((await callback({ state: denied.state, error: "access_denied" })).headers.location).toBe(keyPage("denied"));
    expect(exchanges).toEqual([]);
  });

  it("refuses an answer without a refresh token or the AdMob scope, and a code Google refuses", async () => {
    const before = (await sourceRow()).secretId;
    tokenAnswer = () => ({ access_token: ACCESS_TOKEN, scope: BUSINESS_ADMOB_OAUTH_SCOPE });
    expect((await callback({ state: (await start()).state, code: "c" })).headers.location).toBe(keyPage("refresh_token_missing"));
    tokenAnswer = () => ({ access_token: ACCESS_TOKEN, refresh_token: REFRESH_TOKEN, scope: "openid" });
    expect((await callback({ state: (await start()).state, code: "c" })).headers.location).toBe(keyPage("scope_missing"));
    // A verifier that is not the start's (the fake token endpoint refuses it).
    const { state } = await start();
    challenges.length = 0;
    expect((await callback({ state, code: "c" })).headers.location).toBe(keyPage("exchange_failed"));
    expect((await sourceRow()).secretId).toBe(before);
  });

  it("keeps at most three pending sign-ins per person, and asks Google nothing for a source gone meanwhile", async () => {
    const first = await start();
    for (let index = 0; index < 3; index++) await start();
    expect(store.size()).toBe(3);
    expect((await callback({ state: first.state, code: "c" })).headers.location).toBe("/finance/sources?google=state_invalid");
    const gone = await start();
    await db.update(businessDataSources).set({ archivedAt: NOW }).where(eq(businessDataSources.id, ids.admob));
    try {
      expect((await callback({ state: gone.state, code: "c" })).headers.location).toBe(keyPage("save_failed"));
      expect(exchanges).toEqual([]);
    } finally {
      await db.update(businessDataSources).set({ archivedAt: null }).where(eq(businessDataSources.id, ids.admob));
    }
  });

  it("repeats a cross-site navigation same-origin before taking the state, and keeps the callback out of logs", async () => {
    const { state } = await start();
    const crossSite = await callback({ state, code: "c" }, { accept: "text/html", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" });
    expect(crossSite.status).toBe(200);
    expect(crossSite.text).toContain('http-equiv="refresh"');
    expect(store.size()).toBe(1);
    expect((await callback({ state, code: "c" }, { accept: "text/html", "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" })).headers.location).toBe(keyPage("connected"));
    for (const method of ["GET", "POST", "PUT"]) {
      expect(isSecretSensitiveHttpRequest(method, `${CALLBACK}?state=${state}&code=c`)).toBe(true);
      expect(isSecretSensitiveHttpRequest(method, `${google(ids.admob)}/start`)).toBe(true);
    }
  });
});
