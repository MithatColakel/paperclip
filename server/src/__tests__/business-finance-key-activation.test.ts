import { mkdtemp, realpath, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  companySecretBindings,
  companySecrets,
  createDb,
  projects,
  secretAccessEvents,
  type Db,
} from "@paperclipai/db";
import type { BusinessSourceView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceKeyEntryRoutes } from "../routes/business-finance-key-entry.js";
import * as pullNotifications from "../services/business-finance/pull-notifications.js";
import { createAdaptyRequestSpacer } from "../services/business-finance/providers/adapty.js";
import { createBusinessSourceTestLimiter } from "../services/business-finance/source-actions.js";
import { buildSourceView } from "../services/business-finance/source-views.js";
import { secretService } from "../services/secrets.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): activation and the source card against the designated key's vault state (doc/business-finance.md
 * §7.3 steps 4–5; decisions D5, D7 and 7 of the phase 1a review). A key archived, disabled or deleted on the vault page
 * after its passing "Dene" is refused with 409 `secret_missing`, a key bound elsewhere too or no longer bound to the
 * source with 409 `business_finance_secret_shared` or `binding_missing`; the card's `secret.testedVersionMatches` tells
 * the key flow whether the stored pass is of the key's current version. Synthetic data only; the provider `fetch` is a
 * fake.
 */

// 2026-11-28 12:00 in Istanbul.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const FAKE_VALUE = "test-value-not-secret-activation";
const ROTATED_VALUE = "test-value-not-secret-activation-rotated";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance key activation tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

/** "Dene" reads yesterday's revenue chart and its refund chart (made-up figures). */
function okAdapty(body: Record<string, unknown>): Response {
  const metric = (value: number) => ({ value, unit: "USD", data: [] });
  const figures = body.chart_id === "refund_money" ? [0, 0, 0] : [350, 297, 245];
  return json({ data: { revenue: metric(figures[0]!), proceeds: metric(figures[1]!), net_revenue: metric(figures[2]!) } });
}

describeEmbeddedPostgres("finance key activation against the vault (routes + postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let home = "";
  const bodies: string[] = [];
  const company = randomUUID();
  const ownerId = `u-${randomUUID()}`;
  const owner = {
    type: "board",
    source: "session",
    userId: ownerId,
    companyIds: [company],
    memberships: [{ companyId: company, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  };

  function buildApp() {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = owner;
      next();
    });
    testApp.use(
      "/api",
      businessFinanceKeyEntryRoutes(db, {
        now: () => NOW,
        fetcher: async (_url: string, init: RequestInit) => okAdapty(JSON.parse(String(init.body)) as Record<string, unknown>),
        adaptySpacer: createAdaptyRequestSpacer(0),
        testLimiter: createBusinessSourceTestLimiter(1_000),
      }),
    );
    testApp.use(errorHandler);
    return testApp;
  }
  let app!: ReturnType<typeof buildApp>;

  async function post(sourceId: string, action: string, body: object = {}) {
    const res = await request(app).post(`/api/companies/${company}/business-finance/sources/${sourceId}/${action}`).send(body);
    bodies.push(JSON.stringify(res.body));
    return res;
  }

  let productCount = 0;
  async function newSource() {
    productCount += 1;
    const [project] = await db.insert(projects).values({ companyId: company, name: `Örnek uygulama ${productCount}` }).returning();
    const [row] = await db
      .insert(businessDataSources)
      .values({
        companyId: company,
        key: `adapty-ornek-uygulama-${productCount}`,
        name: `Adapty · Örnek uygulama ${productCount}`,
        mode: "server_pull",
        service: "adapty",
        projectId: project!.id,
      })
      .returning();
    return row!;
  }
  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const card = async (id: string): Promise<BusinessSourceView> =>
    buildSourceView(db, company, await sourceRow(id), { settings: null, month: "2026-11", now: NOW });
  const activations = (sourceId: string) =>
    db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, sourceId), eq(activityLog.action, "business_finance.source_activated")));

  /** A source with a saved Finance key and a passing "Dene" of its first version. */
  async function testedSource() {
    const source = await newSource();
    expect((await post(source.id, "connect", { credentials: { value: FAKE_VALUE } })).status).toBe(200);
    expect((await post(source.id, "test")).body).toMatchObject({ ok: true });
    const row = await sourceRow(source.id);
    expect(row).toMatchObject({ connectionStatus: "setting_up", lastTestOkAt: NOW, lastTestSecretVersion: 1 });
    return row;
  }

  beforeAll(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), "paperclip-finance-key-activation-")));
    // The account-home secret lock and the local vault key live under this test's own home.
    vi.stubEnv("PAPERCLIP_HOME", home);
    vi.stubEnv("PAPERCLIP_INSTANCE_ID", "finance-key-activation-test");
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY_FILE", join(home, "master.key"));
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-key-activation-");
    db = createDb(tempDb.connectionString);
    app = buildApp();
    await db.insert(companies).values({ id: company, name: "Örnek şirket", issuePrefix: `A${company.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(authUsers).values({ id: ownerId, name: "owner kişi", email: "owner@example.test", createdAt: NOW, updatedAt: NOW });
    await db.insert(companyMemberships).values({ companyId: company, principalType: "user", principalId: ownerId, status: "active", membershipRole: "owner" });
    await db.insert(businessFinanceSettings).values({ companyId: company, enabledAt: NOW, enabledByUserId: ownerId });
  }, 90_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  // Decision D5.
  it("refuses activation with 409 secret_missing when the tested key was archived or disabled on the vault page", async () => {
    for (const status of ["archived", "disabled"] as const) {
      const source = await testedSource();
      await secretService(db).update(source.secretId!, { status });
      const notify = vi.spyOn(pullNotifications, "notifyBusinessPullSchedule");
      try {
        const refused = await post(source.id, "activate", { backfill: "month" });
        expect(refused.status, `${status} ${JSON.stringify(refused.body)}`).toBe(409);
        expect(refused.body, status).toMatchObject({ code: "secret_missing", details: { code: "secret_missing", reason: "inactive" } });
        // Refused before the pull queue hears of anything; nothing changed and no activation row.
        expect(notify, status).not.toHaveBeenCalled();
      } finally {
        notify.mockRestore();
      }
      expect(await sourceRow(source.id), status).toMatchObject({ connectionStatus: "setting_up", nextPullAt: null, backfillFrom: null });
      expect(await activations(source.id), status).toEqual([]);
      // The card already says the key is not usable, so the key flow starts again at the key step.
      expect((await card(source.id)).secret, status).toMatchObject({ configured: false, testedVersionMatches: true });

      // Active again (same version, still tested): activation goes through.
      await secretService(db).update(source.secretId!, { status: "active" });
      const activated = await post(source.id, "activate", { backfill: "month" });
      expect(activated.status, `${status} ${JSON.stringify(activated.body)}`).toBe(200);
      expect(activated.body, status).toMatchObject({ displayStatus: "connected", nextPullAt: NOW.toISOString() });
      expect(await activations(source.id), status).toHaveLength(1);
    }
  });

  it("refuses activation with 409 secret_missing when the tested key was deleted", async () => {
    const source = await testedSource();
    await db.update(companySecrets).set({ status: "deleted", deletedAt: NOW }).where(eq(companySecrets.id, source.secretId!));
    const refused = await post(source.id, "activate", { backfill: "month" });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body).toMatchObject({ code: "secret_missing", details: { reason: "missing" } });
    expect(await sourceRow(source.id)).toMatchObject({ connectionStatus: "setting_up", nextPullAt: null });
    // A source with no key at all still answers source_not_tested (unchanged).
    const bare = await newSource();
    expect((await post(bare.id, "activate", { backfill: "month" })).body.code).toBe("source_not_tested");
  });

  // Review 1a decision 7.
  it("refuses activation of a key bound elsewhere too (secret_shared) or no longer bound to the source (binding_missing)", async () => {
    const source = await testedSource();
    const secretId = source.secretId!;
    const reads = async () => (await db.select({ id: secretAccessEvents.id }).from(secretAccessEvents).where(eq(secretAccessEvents.secretId, secretId))).length;
    const readsBefore = await reads();
    const notify = vi.spyOn(pullNotifications, "notifyBusinessPullSchedule");
    try {
      // Bound to an agent's configuration after the test (the vault does not stop that): the pull would refuse the key.
      const [foreign] = await db.insert(companySecretBindings)
        .values({ companyId: company, secretId, targetType: "agent", targetId: randomUUID(), configPath: "env.ORNEK_KEY" })
        .returning({ id: companySecretBindings.id });
      const shared = await post(source.id, "activate", { backfill: "month" });
      expect(shared.status, JSON.stringify(shared.body)).toBe(409);
      expect(shared.body).toMatchObject({ code: "business_finance_secret_shared" });
      await db.delete(companySecretBindings).where(eq(companySecretBindings.id, foreign!.id));
      // The source's own binding is gone: the key can no longer be read for it.
      await db.delete(companySecretBindings).where(eq(companySecretBindings.targetId, `business-finance-source:${source.id}`));
      const unbound = await post(source.id, "activate", { backfill: "month" });
      expect(unbound.status, JSON.stringify(unbound.body)).toBe(409);
      expect(unbound.body).toMatchObject({ code: "binding_missing" });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      notify.mockRestore();
    }
    // Nothing changed, no activation row, and the key value was never read (the vault logs every read).
    expect(await sourceRow(source.id)).toMatchObject({ connectionStatus: "setting_up", nextPullAt: null, backfillFrom: null });
    expect(await activations(source.id)).toEqual([]);
    expect(await reads()).toBe(readsBefore);
    // Bound to the source again: activation goes through (the stored test still holds the key's version).
    await db.insert(companySecretBindings).values({
      companyId: company, secretId, targetType: "system", targetId: `business-finance-source:${source.id}`, configPath: "business_finance.api_key",
    });
    const activated = await post(source.id, "activate", { backfill: "month" });
    expect(activated.status, JSON.stringify(activated.body)).toBe(200);
    expect(await reads()).toBe(readsBefore);
  });

  // Decision D7.
  it("tells the key flow whether the stored passing Dene is of the key's current vault version", async () => {
    const source = await newSource();
    expect((await card(source.id)).secret?.testedVersionMatches).toBeNull();
    const connected = await post(source.id, "connect", { credentials: { value: FAKE_VALUE } });
    expect((connected.body as BusinessSourceView).secret).toMatchObject({ configured: true, latestVersion: 1, testedVersionMatches: null });
    expect((await post(source.id, "test")).body).toMatchObject({ ok: true });
    expect((await card(source.id)).secret).toMatchObject({ latestVersion: 1, testedVersionMatches: true });

    // Rotated on the vault page after the test: the pass no longer counts, and activation says so.
    await secretService(db).rotate((await sourceRow(source.id)).secretId!, { value: ROTATED_VALUE }, { userId: ownerId });
    const rotated = await card(source.id);
    expect(rotated.lastTestOkAt).toBe(NOW.toISOString());
    expect(rotated.secret).toMatchObject({ configured: true, latestVersion: 2, testedVersionMatches: false });
    expect((await post(source.id, "activate", { backfill: "month" })).body.code).toBe("source_not_tested");

    // A new Dene of version 2 matches again; saving a key clears the stored pass.
    expect((await post(source.id, "test")).body).toMatchObject({ ok: true });
    expect((await card(source.id)).secret?.testedVersionMatches).toBe(true);
    const saved = await post(source.id, "connect", { credentials: { value: FAKE_VALUE } });
    expect((saved.body as BusinessSourceView).secret).toMatchObject({ latestVersion: 3, testedVersionMatches: null });
  });

  it("never puts a key value in a response", () => {
    expect(bodies.length).toBeGreaterThan(10);
    for (const body of bodies) {
      expect(body).not.toContain(FAKE_VALUE);
      expect(body).not.toContain(ROTATED_VALUE);
    }
  });
});
