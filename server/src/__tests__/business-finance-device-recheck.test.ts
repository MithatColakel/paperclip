import { createHash, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  aiAccountHostEnvironments,
  aiAccountHosts,
  businessDataSources,
  businessDeviceSetups,
  businessFinanceSettings,
  businessSourceKeys,
  companies,
  createDb,
  environmentLeases,
  environments,
  heartbeatRuns,
  issues,
  projects,
} from "@paperclipai/db";
import { buildBusinessDeviceCanonicalString, type BusinessDeviceSetupView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceDeviceRoutes } from "../routes/business-finance-device.js";
import { businessFinanceDeviceSetupRoutes } from "../routes/business-finance-device-setup.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";
import { businessDeviceBodySha256 } from "../services/business-finance/device-auth.js";
import { buildDeviceSetupView } from "../services/business-finance/device-setup-view.js";
import { buildSourceView } from "../services/business-finance/source-views.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the server side of the growth-pull 1.1.0 decisions of 2026-11-28 (doc/business-finance.md §9.3,
 * §9.5, §9.7, §9.8) on embedded Postgres, with the signed device router mounted before the actor middleware and the
 * setup router after it, as app.ts does: re-checks of an activated key (a pass refreshes the proof; read_failed is a
 * warning; scope_too_broad, a list without roles, stops the key until a check passes; since 2026-12-02 any role and any
 * number of ad accounts pass), "Tekrar kontrol et" on a connected
 * setup, a new setup superseding a stopped key, the rotation's setup takeover, 409 device_provider_key_in_use and the
 * 88-day clamp of the re-read cursor. Keys are generated here; names, ids and amounts are made up.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance device re-check tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

const NOW = new Date("2026-11-28T09:00:00.000Z");
const KIT_SHA = "e".repeat(64);
const CAMPAIGN = "1500000002";

interface DeviceKey { id: string; privateKey: KeyObject; pem: string; fingerprint: string }
type PublicKey = Omit<DeviceKey, "id">;

function generatedKey(): PublicKey {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = String(publicKey.export({ type: "spki", format: "pem" }));
  const fingerprint = createHash("sha256").update(createPublicKey(pem).export({ type: "spki", format: "der" })).digest("hex");
  return { privateKey, pem, fingerprint };
}

describeEmbeddedPostgres("finance device re-check, provider key and cursor decisions (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let clock = NOW;
  const wakeup = vi.fn(async (..._args: unknown[]) => null);
  const company = randomUUID();
  const otherCompany = randomUUID();
  const ownerId = `u-${randomUUID()}`;
  const project = { a: randomUUID(), b: randomUUID(), d: randomUUID(), e: randomUUID(), other: randomUUID() };
  const source = { a: randomUUID(), b: randomUUID(), d: randomUUID(), archived: randomUUID(), other: randomUUID() };
  const envId = randomUUID();
  const hostId = randomUUID();
  const agentId = randomUUID();
  const keys: { a?: DeviceKey; b?: DeviceKey } = {};
  const setups: { a?: string; b?: string } = {};
  const providers: { a?: PublicKey; b?: PublicKey } = {};
  const owner = {
    type: "board",
    source: "session",
    userId: ownerId,
    companyIds: [company],
    memberships: [{ companyId: company, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  };
  let actor: Record<string, unknown> = owner;
  const limiter = () => createInviteRateLimiter({ windowMs: 60_000, maxRequests: 100_000, now: () => clock.getTime() });
  let app!: express.Express;

  const base = `/api/companies/${company}/business-finance`;
  const path = (route: string) => `${base}/device/${route}`;

  function headers(key: DeviceKey, method: "GET" | "POST", target: string, body = "") {
    const timestamp = String(Math.floor(clock.getTime() / 1000));
    const nonce = randomBytes(18).toString("base64url");
    const canonical = buildBusinessDeviceCanonicalString({ method, pathWithQuery: target, timestamp, nonce, bodySha256Hex: businessDeviceBodySha256(body) });
    return {
      "X-Paperclip-Source-Key": key.id,
      "X-Paperclip-Timestamp": timestamp,
      "X-Paperclip-Nonce": nonce,
      "X-Paperclip-Signature": sign("sha256", Buffer.from(canonical, "utf8"), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"),
    };
  }
  function post(key: DeviceKey, route: string, payload: unknown) {
    const body = JSON.stringify(payload);
    return request(app).post(path(route)).set(headers(key, "POST", path(route), body)).set("Content-Type", "application/json").send(body);
  }
  function status(key: DeviceKey) {
    return request(app).get(path("status")).set(headers(key, "GET", path("status")));
  }
  function checkBody(scope: Record<string, unknown> = {}) {
    return {
      kit: { name: "growth-pull", version: "1.1.0" },
      scope: { accountCount: 1, roles: ["API Account Read Only"], readOk: true, campaignsSeen: 2, currency: "USD", timeZone: "America/New_York", ...scope },
      credentialExpiresAt: null,
    };
  }
  function ingestBody(overrides: Record<string, unknown> = {}) {
    return {
      batchKey: randomUUID(),
      window: { from: "2026-11-21", to: "2026-11-27" },
      currency: "USD",
      accountTimeZone: "UTC",
      rows: [{ day: "2026-11-27", campaignId: CAMPAIGN, campaignName: "Örnek kampanya", country: "DE", spend: "7.25", taps: 4, installs: 2, tapInstalls: 1 }],
      campaigns: [],
      ...overrides,
    };
  }
  /** A setup whose keys were reported (what the kit's report stores), with its pending device key. */
  async function seedSetup(sourceId: string, input: { reused?: boolean; provider?: PublicKey } = {}) {
    const provider = input.provider ?? generatedKey();
    const device = generatedKey();
    const setupId = randomUUID();
    await db.insert(businessDeviceSetups).values({
      id: setupId, companyId: company, sourceId, agentId, environmentId: envId, deviceId: hostId, status: "keys_reported",
      startedByUserId: ownerId, providerPublicKeyPem: provider.pem, providerKeyFingerprint: provider.fingerprint,
      providerKeyReused: input.reused ?? false, kit: { name: "growth-pull", version: "1.1.0", sha256: KIT_SHA },
      expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
    });
    const [key] = await db.insert(businessSourceKeys).values({
      companyId: company, sourceId, setupId, publicKeySpki: device.pem, fingerprint: device.fingerprint, state: "pending",
    }).returning({ id: businessSourceKeys.id });
    await db.update(businessDeviceSetups).set({ deviceKeyId: key!.id }).where(eq(businessDeviceSetups.id, setupId));
    return { setupId, key: { id: key!.id, ...device }, provider };
  }
  /** A setup waiting for the kit's report, its task and the setup agent's running run with a lease on the device. */
  async function boundSetup(sourceId: string, projectId: string) {
    const [task] = await db.insert(issues).values({ companyId: company, title: "Finans kurulumu: örnek", status: "todo", projectId, assigneeAgentId: agentId })
      .returning({ id: issues.id });
    const setupId = randomUUID();
    await db.insert(businessDeviceSetups).values({
      id: setupId, companyId: company, sourceId, agentId, environmentId: envId, deviceId: hostId, projectId, status: "task_queued",
      issueId: task!.id, startedByUserId: ownerId, expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
    });
    const [run] = await db.insert(heartbeatRuns)
      .values({ companyId: company, agentId, scopeKind: "issue", issueId: task!.id, status: "running", contextSnapshot: { issueId: task!.id } })
      .returning({ id: heartbeatRuns.id });
    await db.insert(environmentLeases).values({ companyId: company, environmentId: envId, issueId: task!.id, heartbeatRunId: run!.id, status: "active", provider: "ssh" });
    return { setupId, runActor: { type: "agent", source: "agent_jwt", agentId, companyId: company, runId: run!.id } };
  }
  function report(setupId: string, who: Record<string, unknown>, provider: PublicKey) {
    actor = who;
    return request(app).post(`${base}/device-setups/${setupId}/report`).send({
      kind: "keys",
      kit: { name: "growth-pull", version: "1.1.0", sha256: KIT_SHA },
      providerPublicKeyPem: provider.pem,
      providerKeyReused: true,
      devicePublicKeyPem: generatedKey().pem,
    });
  }
  async function sourceRow(id: string) {
    const [row] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, id));
    return row!;
  }
  async function keyRow(id: string) {
    const [row] = await db.select().from(businessSourceKeys).where(eq(businessSourceKeys.id, id));
    return row!;
  }
  async function setupRow(id: string) {
    const [row] = await db.select().from(businessDeviceSetups).where(eq(businessDeviceSetups.id, id));
    return row!;
  }
  async function activity(entityId: string, action: string) {
    return db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company), eq(activityLog.entityId, entityId), eq(activityLog.action, action)));
  }
  async function setupView(setupId: string, sourceKey: string): Promise<BusinessDeviceSetupView> {
    return buildDeviceSetupView(db, company, await setupRow(setupId), { now: clock, settings: null, sourceKey });
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-device-recheck-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `R${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company, name: "Örnek şirket", issuePrefix: prefix(company) },
      { id: otherCompany, name: "Başka örnek şirket", issuePrefix: prefix(otherCompany) },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company, name: "Örnek uygulama A" },
      { id: project.b, companyId: company, name: "Örnek uygulama B" },
      { id: project.d, companyId: company, name: "Örnek uygulama D" },
      { id: project.e, companyId: company, name: "Örnek uygulama E" },
      { id: project.other, companyId: otherCompany, name: "Başka ürün" },
    ]);
    await db.insert(environments).values({ id: envId, companyId: company, name: `Örnek Mac ${envId.slice(0, 6)}`, driver: "ssh", config: { host: "mac.example.test", port: 22 } });
    await db.insert(aiAccountHosts).values({ id: hostId, name: `Örnek Mac ${hostId.slice(0, 6)}`, kind: "mac" });
    await db.insert(aiAccountHostEnvironments).values({ environmentId: envId, hostId });
    await db.insert(agents).values({ id: agentId, companyId: company, name: "Örnek cihaz ajanı", role: "engineer", status: "idle", defaultEnvironmentId: envId });
    await db.insert(businessDataSources).values([
      { id: source.a, companyId: company, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "setting_up" },
      { id: source.b, companyId: company, key: "apple-ads-ornek-uygulama-b", name: "Apple Ads · Örnek uygulama B", mode: "device_push", service: "apple_ads", projectId: project.b, connectionStatus: "setting_up" },
      { id: source.d, companyId: company, key: "apple-ads-ornek-uygulama-d", name: "Apple Ads · Örnek uygulama D", mode: "device_push", service: "apple_ads", projectId: project.d, connectionStatus: "setting_up" },
      { id: source.archived, companyId: company, key: "apple-ads-ornek-uygulama-e", name: "Apple Ads · Örnek uygulama E", mode: "device_push", service: "apple_ads", projectId: project.e, archivedAt: NOW },
      { id: source.other, companyId: otherCompany, key: "apple-ads-baska-urun", name: "Apple Ads · Başka ürün", mode: "device_push", service: "apple_ads", projectId: project.other },
    ]);
    await db.insert(businessFinanceSettings).values({ companyId: company, enabledAt: NOW });
    app = express();
    app.use(express.json({ limit: "10mb", verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
    app.use("/api", businessFinanceDeviceRoutes(db, { now: () => clock, ipLimiter: limiter(), keyLimiter: limiter() }));
    app.use((req, _res, next) => {
      (req as unknown as { actor: unknown }).actor = actor;
      next();
    });
    app.use("/api", businessFinanceDeviceSetupRoutes(db, { now: () => clock, heartbeat: { wakeup }, authPublicBaseUrl: "https://paperclip.example.test" }));
    app.use(errorHandler);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("re-checks a connected source: a pass refreshes the proof and leaves the setup connected", async () => {
    const seeded = await seedSetup(source.a, { reused: true });
    setups.a = seeded.setupId;
    keys.a = seeded.key;
    providers.a = seeded.provider;
    expect((await post(keys.a, "check", checkBody())).body).toMatchObject({ activated: true, keyState: "active", sourceId: source.a });
    expect((await post(keys.a, "ingest", ingestBody())).status).toBe(200);
    expect(await setupRow(setups.a)).toMatchObject({ status: "connected" });
    const connectedAt = (await sourceRow(source.a)).connectedAt?.toISOString();

    clock = new Date(NOW.getTime() + 3_600_000);
    const again = await post(keys.a, "check", checkBody({ campaignsSeen: 3 }));
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    // The kit needs activated, keyState and sourceId on every pass (it then rewrites its timer).
    expect(again.body).toEqual({
      activated: true, keyState: "active", sourceId: source.a, schedule: { utcTime: "05:00" },
      backfillDays: 88, resendDays: 7, windowMaxDays: 31, currencyLocked: "USD", timeZoneLocked: "UTC",
    });
    const setup = await setupRow(setups.a);
    expect(setup).toMatchObject({ status: "connected", lastCheckCode: null });
    expect(setup.lastCheckAt?.toISOString()).toBe(clock.toISOString());
    const row = await sourceRow(source.a);
    expect(row).toMatchObject({ connectionStatus: "connected", statusCode: null });
    expect(row.connectedAt?.toISOString()).toBe(connectedAt);
    expect(row.scopeProof).toMatchObject({ passed: true, campaignsSeen: 3, timeZone: "America/New_York", checkedAt: clock.toISOString() });
    expect(await activity(source.a, "business_finance.device_checked")).toHaveLength(2);
    expect(await activity(source.a, "business_finance.device_key_activated")).toHaveLength(1);
  });

  it("keeps an active key working after read_failed: a warning on the card, the pushes go on", async () => {
    // What a failed read did read is kept; what it did not read is 0, [] or null; credentialExpiresAt may be left out.
    const partial = await post(keys.a!, "check", checkBody({ readOk: false, campaignsSeen: 0 }));
    expect(partial.status, JSON.stringify(partial.body)).toBe(200);
    expect(partial.body).toEqual({ activated: false, code: "read_failed", keyState: "active" });
    const empty = await post(keys.a!, "check", {
      kit: { name: "growth-pull", version: "1.1.0" },
      scope: { readOk: false, accountCount: 0, roles: [], campaignsSeen: 0, currency: null, timeZone: null },
    });
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body).toEqual({ activated: false, code: "read_failed", keyState: "active" });

    expect(await keyRow(keys.a!.id)).toMatchObject({ state: "active" });
    expect(await setupRow(setups.a!)).toMatchObject({ status: "connected", lastCheckCode: "read_failed" });
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "connected", statusCode: "read_failed", lastError: "Cihaz sağlayıcıdan okuyamadı." });
    expect(await activity(source.a, "business_finance.device_key_suspended")).toEqual([]);
    const readFailed = (await activity(source.a, "business_finance.device_checked")).filter((entry) => (entry.details as { code?: string }).code === "read_failed");
    expect(readFailed).toHaveLength(2);
    for (const entry of readFailed) expect(entry.details).toMatchObject({ passed: false, keyState: "active" });
    expect((await status(keys.a!)).body).toMatchObject({ keyState: "active", connectionStatus: "connected" });

    // The card keeps "Bağlı" and carries the code for the warning; the setup screen shows the last check on step 6.
    const card = await buildSourceView(db, company, await sourceRow(source.a), { settings: null, month: "2026-11", now: clock });
    expect(card).toMatchObject({ displayStatus: "connected", statusCode: "read_failed", device: { keyState: "active" } });
    const view = await setupView(setups.a!, "apple-ads-ornek-uygulama-a");
    expect(view.check).toMatchObject({ passed: false, code: "read_failed", readOk: false, accountCount: 0, roles: [], currency: null, timeZone: null });
    expect(view.steps.slice(5).map((step) => [step.key, step.state, step.detail])).toEqual([["check", "done", "read_failed"], ["schedule", "done", null]]);
    expect(view.steps.slice(2, 5).map((step) => step.note)).toEqual(["reused", "reused", "reused"]);

    // A passing check clears the warning.
    expect((await sourceRow(source.a)).statusCode).toBe("read_failed");
    expect((await post(keys.a!, "check", checkBody())).body).toMatchObject({ activated: true, keyState: "active" });
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "connected", statusCode: null, lastError: null });
    // The pushes go on after a failed read, and an accepted batch clears the warning too (D3): the device read its
    // provider again.
    expect((await post(keys.a!, "check", checkBody({ readOk: false }))).body).toEqual({ activated: false, code: "read_failed", keyState: "active" });
    expect((await sourceRow(source.a)).statusCode).toBe("read_failed");
    expect((await post(keys.a!, "ingest", ingestBody())).status).toBe(200);
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "connected", statusCode: null, lastError: null });
  });

  it("stops an active key on scope_too_broad (no role) until a check passes; the re-check task works on it", async () => {
    // Owner 2026-12-02: a write role and several ad accounts pass and keep the key active.
    expect((await post(keys.a!, "check", checkBody({ accountCount: 3, roles: ["API Account Manager"] }))).body).toMatchObject({ activated: true, keyState: "active" });
    const broad = await post(keys.a!, "check", checkBody({ roles: [] }));
    expect(broad.status, JSON.stringify(broad.body)).toBe(200);
    expect(broad.body).toEqual({ activated: false, code: "scope_too_broad", keyState: "pending" });
    expect(await keyRow(keys.a!.id)).toMatchObject({ state: "pending", activatedAt: null });
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "setting_up", statusCode: "scope_too_broad" });
    expect(await setupRow(setups.a!)).toMatchObject({ status: "connected", lastCheckCode: "scope_too_broad" });
    expect((await activity(source.a, "business_finance.device_key_suspended")).map((entry) => entry.details)).toEqual([
      { sourceId: source.a, setupId: setups.a, keyFingerprint: keys.a!.fingerprint, code: "scope_too_broad" },
    ]);

    // The kit's next daily run: one refused status read (it exits 20 and calls no provider), which is no leak signal.
    const refused = await status(keys.a!);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("device_key_pending");
    expect((await post(keys.a!, "ingest", ingestBody())).body.code).toBe("device_key_pending");
    expect(await activity(source.a, "business_finance.device_request_rejected")).toEqual([]);
    const view = await setupView(setups.a!, "apple-ads-ornek-uygulama-a");
    expect(view.steps.slice(5).map((step) => [step.key, step.state, step.detail])).toEqual([["check", "blocked", "scope_too_broad"], ["schedule", "waiting", null]]);

    // "Tekrar kontrol et" on the connected setup: the fixed check task for the device agent.
    actor = owner;
    const recheck = await request(app).post(`${base}/device-setups/${setups.a}/recheck`).send({});
    expect(recheck.status, JSON.stringify(recheck.body)).toBe(200);
    expect((recheck.body as BusinessDeviceSetupView).status).toBe("connected");
    const [task] = await db.select().from(issues).where(eq(issues.id, (await setupRow(setups.a!)).recheckIssueId!));
    expect(task).toMatchObject({ title: "Finans kontrolü: apple-ads-ornek-uygulama-a", assigneeAgentId: agentId, originKind: "business_finance_device_recheck" });
    expect(task!.description!.split("\n").filter((line) => line.includes("growth-pull.mjs"))).toEqual(["    node ~/growth-pull/growth-pull.mjs check --source apple-ads-ornek-uygulama-a"]);
    expect(wakeup).toHaveBeenCalledWith(agentId, expect.objectContaining({ contextSnapshot: expect.objectContaining({ source: "business_finance.device_recheck" }) }));

    // Another failure keeps it stopped with the latest code; only the move from active logged a suspension.
    const again = await post(keys.a!, "check", checkBody({ readOk: false }));
    expect(again.body).toEqual({ activated: false, code: "read_failed", keyState: "pending" });
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "setting_up", statusCode: "read_failed" });
    expect(await activity(source.a, "business_finance.device_key_suspended")).toHaveLength(1);

    const back = await post(keys.a!, "check", checkBody());
    expect(back.body).toMatchObject({ activated: true, keyState: "active", sourceId: source.a });
    expect(await keyRow(keys.a!.id)).toMatchObject({ state: "active" });
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "connected", statusCode: null });
    expect(await setupRow(setups.a!)).toMatchObject({ status: "connected", lastCheckCode: null });
    expect((await status(keys.a!)).status).toBe(200);
    expect(await activity(source.a, "business_finance.device_key_activated")).toHaveLength(2);
  });

  it("stops the key of an active setup (no batch yet) the same way and keeps the setup active", async () => {
    const seeded = await seedSetup(source.b);
    setups.b = seeded.setupId;
    keys.b = seeded.key;
    providers.b = seeded.provider;
    expect((await post(keys.b, "check", checkBody())).body).toMatchObject({ activated: true });
    expect(await setupRow(setups.b)).toMatchObject({ status: "active" });
    const fail = await post(keys.b, "check", checkBody({ roles: [] }));
    expect(fail.body).toEqual({ activated: false, code: "scope_too_broad", keyState: "pending" });
    expect(await setupRow(setups.b)).toMatchObject({ status: "active", lastCheckCode: "scope_too_broad" });
    expect(await sourceRow(source.b)).toMatchObject({ connectionStatus: "setting_up", statusCode: "scope_too_broad" });
    // A failed read on the stopped key keeps it stopped.
    expect((await post(keys.b, "check", checkBody({ readOk: false }))).body).toEqual({ activated: false, code: "read_failed", keyState: "pending" });
    expect((await sourceRow(source.b)).statusCode).toBe("read_failed");
    expect((await post(keys.b, "check", checkBody())).body).toMatchObject({ activated: true, keyState: "active" });
    expect(await setupRow(setups.b)).toMatchObject({ status: "active", lastCheckCode: null });
    expect(await sourceRow(source.b)).toMatchObject({ connectionStatus: "connected", statusCode: null });
  });

  it("supersedes a key a failed re-check left pending when a new setup activates; another open setup's key stays", async () => {
    const oldSetup = setups.a!;
    const oldKey = keys.a!;
    expect((await post(oldKey, "check", checkBody({ roles: [] }))).body).toMatchObject({ keyState: "pending" });
    // The owner set the source up again (same device, same provider key): the new setup's key is pending.
    const fresh = await seedSetup(source.a, { provider: providers.a });
    // While it is open, the old key's passing re-check brings the old key back and leaves the new pending key alone.
    expect((await post(oldKey, "check", checkBody())).body).toMatchObject({ activated: true, keyState: "active" });
    expect(await keyRow(fresh.key.id)).toMatchObject({ state: "pending" });
    // Stopped again, then the new setup passes: the old pending key is superseded and can no longer come back.
    expect((await post(oldKey, "check", checkBody({ roles: [] }))).body).toMatchObject({ keyState: "pending" });
    expect((await post(fresh.key, "check", checkBody())).body).toMatchObject({ activated: true, keyState: "active" });
    expect(await keyRow(oldKey.id)).toMatchObject({ state: "revoked", revokedReason: "superseded" });
    expect(await setupRow(oldSetup)).toMatchObject({ status: "connected" });
    expect((await post(oldKey, "check", checkBody())).body.code).toBe("device_key_revoked");
    // "Tekrar kontrol et" named on the old setup never reaches it now that its key is revoked: it goes to the setup
    // that holds the live key (review 1a #6), and the old setup gets no task.
    actor = owner;
    const oldRecheckIssueId = (await setupRow(oldSetup)).recheckIssueId;
    const stale = await request(app).post(`${base}/device-setups/${oldSetup}/recheck`).send({});
    expect(stale.status, JSON.stringify(stale.body)).toBe(200);
    expect((stale.body as BusinessDeviceSetupView).id).toBe(fresh.setupId);
    expect((await setupRow(oldSetup)).recheckIssueId).toBe(oldRecheckIssueId);
    const redirected = (await setupRow(fresh.setupId)).recheckIssueId!;
    expect(await activity(fresh.setupId, "business_finance.device_recheck_requested")).toEqual([
      { action: "business_finance.device_recheck_requested", details: { setupId: fresh.setupId, sourceId: source.a, issueId: redirected, requestedSetupId: oldSetup } },
    ]);
    // The device agent closes it, as it closes every check task.
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, redirected));
    setups.a = fresh.setupId;
    keys.a = fresh.key;
  });

  it("hands the setup to a rotated key, so the check and the re-check keep working after a rotation by hand", async () => {
    expect((await post(keys.a!, "ingest", ingestBody())).status).toBe(200);
    expect(await setupRow(setups.a!)).toMatchObject({ status: "connected" });
    const next = generatedKey();
    const rotated = await post(keys.a!, "rotate", { newPublicKeyPem: next.pem });
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
    const newKey: DeviceKey = { id: rotated.body.keyId, ...next };
    expect(await keyRow(newKey.id)).toMatchObject({ state: "active", setupId: setups.a });
    expect(await setupRow(setups.a!)).toMatchObject({ deviceKeyId: newKey.id, status: "connected" });
    const check = await post(newKey, "check", checkBody());
    expect(check.body).toMatchObject({ activated: true, keyState: "active", sourceId: source.a });
    actor = owner;
    const recheck = await request(app).post(`${base}/device-setups/${setups.a}/recheck`).send({});
    expect(recheck.status, JSON.stringify(recheck.body)).toBe(200);
    // The 10-minute repeat grace of the old key is unchanged.
    expect((await post(keys.a!, "rotate", { newPublicKeyPem: next.pem })).body).toEqual(rotated.body);
    keys.a = newKey;
  });

  it("refuses a provider key that another source of the company uses (409 device_provider_key_in_use) and ends that setup", async () => {
    const refuse = async (provider: PublicKey) => {
      const d = await boundSetup(source.d, project.d);
      const res = await report(d.setupId, d.runActor, provider);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.code).toBe("device_provider_key_in_use");
      // Nothing of the report is stored; the setup ends failed with the code, so the screen can name the reason.
      expect(await setupRow(d.setupId)).toMatchObject({ status: "failed", failureCode: "device_provider_key_in_use", deviceKeyId: null, providerKeyFingerprint: null });
      expect((await activity(d.setupId, "business_finance.device_setup_failed")).map((entry) => entry.details)).toEqual([
        { setupId: d.setupId, sourceId: source.d, failureCode: "device_provider_key_in_use" },
      ]);
      // The kit run again on it finds the setup closed.
      expect((await report(d.setupId, d.runActor, provider)).body.code).toBe("device_setup_closed");
      return d;
    };
    // Source A's setup holds its active key (a rotated one: it took the setup over).
    const first = await refuse(providers.a!);
    const view = await setupView(first.setupId, "apple-ads-ornek-uygulama-d");
    expect(view).toMatchObject({ status: "failed", failureCode: "device_provider_key_in_use" });
    expect(view.steps[1]).toMatchObject({ key: "device_setup", state: "blocked", detail: "device_provider_key_in_use" });
    expect((await sourceRow(source.d)).connectionStatus).toBe("not_connected");
    // Source B's key stopped by a failed re-check on its connected setup still holds the provider key (it comes back
    // with a passing check).
    expect((await post(keys.b!, "ingest", ingestBody())).status).toBe(200);
    expect(await setupRow(setups.b!)).toMatchObject({ status: "connected" });
    expect((await post(keys.b!, "check", checkBody({ roles: [] }))).body).toMatchObject({ keyState: "pending" });
    await refuse(providers.b!);
    // An open setup of another source counts too.
    const openProvider = generatedKey();
    const openSetup = await boundSetup(source.a, project.a);
    await db.update(businessDeviceSetups).set({ providerKeyFingerprint: openProvider.fingerprint, providerPublicKeyPem: openProvider.pem, status: "keys_reported" })
      .where(eq(businessDeviceSetups.id, openSetup.setupId));
    await refuse(openProvider);
    expect(await db.select().from(businessSourceKeys).where(eq(businessSourceKeys.sourceId, source.d))).toEqual([]);

    // Company-local and non-archived only: another company's source and an archived source with the key do not count.
    const shared = generatedKey();
    for (const [companyId, sourceId] of [[otherCompany, source.other], [company, source.archived]] as const) {
      const setupId = randomUUID();
      await db.insert(businessDeviceSetups).values({
        id: setupId, companyId, sourceId, status: "keys_reported", startedByUserId: ownerId, providerPublicKeyPem: shared.pem,
        providerKeyFingerprint: shared.fingerprint, expiresAt: new Date(NOW.getTime() + 86_400_000),
      });
    }
    const d = await boundSetup(source.d, project.d);
    const accepted = await report(d.setupId, d.runActor, shared);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect(accepted.body).toMatchObject({ setupId: d.setupId, sourceId: source.d, providerKeyFingerprint: shared.fingerprint });

    // A new setup of the same source may reuse its own provider key.
    await db.update(businessDeviceSetups).set({ status: "cancelled", finishedAt: clock }).where(eq(businessDeviceSetups.id, openSetup.setupId));
    const again = await boundSetup(source.a, project.a);
    const reused = await report(again.setupId, again.runActor, providers.a!);
    expect(reused.status, JSON.stringify(reused.body)).toBe(200);
    expect(reused.body).toMatchObject({ sourceId: source.a, providerKeyFingerprint: providers.a!.fingerprint });
  });

  it("clamps a re-read cursor older than 88 days, so the device's first chunk moves it and a refused chunk does not", async () => {
    await db.update(businessDataSources).set({ resendFrom: "2026-07-01", lastDataDay: "2026-11-27" }).where(eq(businessDataSources.id, source.a));
    // yesterday − 87 at 10:00 UTC on 11-28: 2026-09-01 (report zone UTC).
    expect((await status(keys.a!)).body).toMatchObject({ resumeFromDay: "2026-09-01", keyState: "active" });
    const row = (day: string) => ({ day, campaignId: CAMPAIGN, country: "DE", spend: "1.00", taps: 1, installs: 1 });
    // A batch refused inside the write (another currency) leaves the cursor as it was: the clamp is rolled back too.
    const refused = await post(keys.a!, "ingest", ingestBody({ window: { from: "2026-09-01", to: "2026-10-01" }, currency: "EUR", rows: [row("2026-09-02")] }));
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("currency_changed");
    expect((await sourceRow(source.a)).resendFrom).toBe("2026-07-01");
    const first = await post(keys.a!, "ingest", ingestBody({ window: { from: "2026-09-01", to: "2026-10-01" }, rows: [row("2026-09-02")] }));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.window).toStrictEqual({ from: "2026-09-01", to: "2026-10-01" });
    expect(first.body.resumeFromDay).toBe("2026-10-02");
    expect(await sourceRow(source.a)).toMatchObject({ resendFrom: "2026-10-02", connectionStatus: "connected", statusCode: null });
    expect((await status(keys.a!)).body.resumeFromDay).toBe("2026-10-02");
  });

  /** A source of its own (a product of its own), so these tests do not depend on the ones above. */
  async function freshSource(letter: string) {
    const projectId = randomUUID();
    const sourceId = randomUUID();
    await db.insert(projects).values({ id: projectId, companyId: company, name: `Örnek uygulama ${letter.toUpperCase()}` });
    await db.insert(businessDataSources).values({
      id: sourceId, companyId: company, key: `apple-ads-ornek-uygulama-${letter}`, name: `Apple Ads · Örnek uygulama ${letter.toUpperCase()}`,
      mode: "device_push", service: "apple_ads", projectId, connectionStatus: "setting_up",
    });
    return { projectId, sourceId, sourceKey: `apple-ads-ornek-uygulama-${letter}` };
  }
  async function shownSetup(sourceId: string) {
    actor = owner;
    const res = await request(app).get(`${base}/sources/${sourceId}/setup`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body as { setup: BusinessDeviceSetupView | null }).setup;
  }
  async function recheckOn(setupId: string) {
    actor = owner;
    const res = await request(app).post(`${base}/device-setups/${setupId}/recheck`).send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const view = res.body as BusinessDeviceSetupView;
    // Close the task, as the device agent does, so the next "Tekrar kontrol et" may open one.
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, (await setupRow(view.id)).recheckIssueId!));
    return view;
  }

  it("re-checks and shows the setup that holds the live key, whatever a newer re-setup did (review 1a #6)", async () => {
    const f = await freshSource("f");
    const working = await seedSetup(f.sourceId);
    expect((await post(working.key, "check", checkBody())).body).toMatchObject({ activated: true });
    expect((await post(working.key, "ingest", ingestBody())).status).toBe(200);
    expect(await setupRow(working.setupId)).toMatchObject({ status: "connected" });

    // The owner starts again on a device: the new setup waits for its keys. The screen follows the open setup.
    const waiting = await boundSetup(f.sourceId, f.projectId);
    expect((await shownSetup(f.sourceId))?.id).toBe(waiting.setupId);
    // The card's "Tekrar kontrol et" names the open setup; it cannot be checked yet, so the working setup is.
    const first = await recheckOn(waiting.setupId);
    expect(first).toMatchObject({ id: working.setupId, status: "connected" });
    expect(first.recheckTask).toMatchObject({ status: "todo" });
    const requested = await activity(working.setupId, "business_finance.device_recheck_requested");
    expect(requested.map((entry) => (entry.details as { requestedSetupId?: string }).requestedSetupId)).toEqual([waiting.setupId]);

    // The new setup is cancelled: it is the newest setup, but the screen shows the connection that still works, and
    // the re-check keeps going to it.
    actor = owner;
    expect((await request(app).post(`${base}/device-setups/${waiting.setupId}/cancel`).send({})).status).toBe(200);
    expect(await shownSetup(f.sourceId)).toMatchObject({ id: working.setupId, status: "connected" });
    expect((await recheckOn(waiting.setupId)).id).toBe(working.setupId);

    // A key a failed re-check stopped (pending on the connected setup) still holds it.
    expect((await post(working.key, "check", checkBody({ roles: [] }))).body).toMatchObject({ keyState: "pending" });
    expect((await shownSetup(f.sourceId))?.id).toBe(working.setupId);
    expect((await recheckOn(waiting.setupId)).id).toBe(working.setupId);
    expect((await post(working.key, "check", checkBody())).body).toMatchObject({ activated: true });

    // A re-setup that reported its keys is the open setup the owner works on: it is shown and re-checked.
    const again = await seedSetup(f.sourceId);
    expect((await shownSetup(f.sourceId))?.id).toBe(again.setupId);
    expect((await recheckOn(working.setupId)).id).toBe(again.setupId);
    const [task] = await db.select().from(issues).where(eq(issues.id, (await setupRow(again.setupId)).recheckIssueId!));
    expect(task).toMatchObject({ title: `Finans kontrolü: ${f.sourceKey}`, originId: again.setupId });

    // No setup of the source can be checked: 409 as before.
    actor = owner;
    const g = await freshSource("g");
    const early = await boundSetup(g.sourceId, g.projectId);
    const refused = await request(app).post(`${base}/device-setups/${early.setupId}/recheck`).send({});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("device_setup_wrong_state");
  });

  it("never expires an activated setup that waits for its first batch (review 1a D6)", async () => {
    const h = await freshSource("h");
    const seeded = await seedSetup(h.sourceId);
    expect((await post(seeded.key, "check", checkBody())).body).toMatchObject({ activated: true });
    expect(await setupRow(seeded.setupId)).toMatchObject({ status: "active" });
    // Eight days on (7 is the setup's expiry) and still no batch, e.g. while the module was off.
    clock = new Date(NOW.getTime() + 8 * 86_400_000);
    try {
      expect(await shownSetup(h.sourceId)).toMatchObject({ id: seeded.setupId, status: "active" });
      const again = await post(seeded.key, "check", checkBody());
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(again.body).toMatchObject({ activated: true, keyState: "active" });
      expect((await recheckOn(seeded.setupId)).id).toBe(seeded.setupId);
      expect(await setupRow(seeded.setupId)).toMatchObject({ status: "active" });
      const batch = await post(seeded.key, "ingest", ingestBody({
        window: { from: "2026-11-28", to: "2026-12-05" },
        rows: [{ day: "2026-12-05", campaignId: CAMPAIGN, country: "DE", spend: "1.00", taps: 1, installs: 1 }],
      }));
      expect(batch.status, JSON.stringify(batch.body)).toBe(200);
      expect(await setupRow(seeded.setupId)).toMatchObject({ status: "connected" });
    } finally {
      clock = NOW;
    }
    // A setup that never activated still expires after 7 days.
    const stale = await seedSetup((await freshSource("i")).sourceId);
    clock = new Date(NOW.getTime() + 8 * 86_400_000);
    try {
      expect((await post(stale.key, "check", checkBody())).body.code).toBe("device_setup_closed");
      expect(await setupRow(stale.setupId)).toMatchObject({ status: "expired" });
    } finally {
      clock = NOW;
    }
  });

  it("refuses to cancel an activated setup: its key keeps working until the source is disconnected (review 1a decision 3)", async () => {
    const j = await freshSource("j");
    const seeded = await seedSetup(j.sourceId);
    expect((await post(seeded.key, "check", checkBody())).body).toMatchObject({ activated: true });
    actor = owner;
    const refused = await request(app).post(`${base}/device-setups/${seeded.setupId}/cancel`).send({});
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body).toMatchObject({ code: "device_setup_wrong_state", details: { status: "active" } });
    // Nothing changed: the setup stays active, its key works, the source stays connected and no cancel row is written.
    expect(await setupRow(seeded.setupId)).toMatchObject({ status: "active", finishedAt: null });
    expect(await keyRow(seeded.key.id)).toMatchObject({ state: "active", revokedAt: null });
    expect(await sourceRow(j.sourceId)).toMatchObject({ connectionStatus: "connected" });
    expect(await activity(seeded.setupId, "business_finance.device_setup_cancelled")).toEqual([]);
    // A setup that has not activated is still cancelled, and a closed one still answers device_setup_closed.
    const k = await freshSource("k");
    const waiting = await seedSetup(k.sourceId);
    const cancelled = await request(app).post(`${base}/device-setups/${waiting.setupId}/cancel`).send({});
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await keyRow(waiting.key.id)).toMatchObject({ state: "revoked", revokedReason: "setup_cancelled" });
    expect((await request(app).post(`${base}/device-setups/${waiting.setupId}/cancel`).send({})).body.code).toBe("device_setup_closed");
  });
});
