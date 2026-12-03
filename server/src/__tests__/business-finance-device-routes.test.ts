import { createHash, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  businessAdKeywordDays,
  activityLog,
  agents,
  aiAccountHostEnvironments,
  aiAccountHosts,
  businessCampaigns,
  businessDataSources,
  businessDeviceSetups,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMeasures,
  businessSourceKeys,
  companies,
  createDb,
  environments,
  projects,
} from "@paperclipai/db";
import { addDays, buildBusinessDeviceCanonicalString, type BusinessDeviceCheckResponse, type BusinessDeviceIngestResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceDeviceRoutes } from "../routes/business-finance-device.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";
import { businessDeviceBodySha256 } from "../services/business-finance/device-auth.js";
import { buildDeviceSetupView } from "../services/business-finance/device-setup-view.js";
import { buildSourceView } from "../services/business-finance/source-views.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the signed device routes end to end (doc/business-finance.md §9.4–§9.8, §9.12) on embedded
 * Postgres, mounted like app.ts mounts them (at `/api`, behind the raw-body JSON parser, no actor middleware): check
 * codes with `keyState` (a failed read's 0/[]/null fields answer read_failed), the reuse path, the kit drift, ingest
 * into the batch writer (ad_spend rows and ad_* measures with ad_tap_installs), the currency and time-zone locks,
 * 413/415, the module switch, status (the earlier of the re-read day and the day after the last data, clamped to 88
 * days), rotation with its grace and the setup takeover, and a multi-chunk re-read that resumes from the `resend_from`
 * cursor. Re-checks of activated keys are in business-finance-device-recheck.test.ts.
 * Keys are generated here; the campaign id and amounts are made up.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance device route tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

const NOW = new Date("2026-11-28T09:00:00.000Z");
const KIT_SHA = "d".repeat(64);
const CAMPAIGN = "1500000001";

interface DeviceKey { id: string; privateKey: KeyObject; pem: string; fingerprint: string }

function generatedKey(): Omit<DeviceKey, "id"> {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = String(publicKey.export({ type: "spki", format: "pem" }));
  const fingerprint = createHash("sha256").update(createPublicKey(pem).export({ type: "spki", format: "der" })).digest("hex");
  return { privateKey, pem, fingerprint };
}

describeEmbeddedPostgres("finance signed device routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let clock = NOW;
  const company = randomUUID();
  const project = { a: randomUUID(), b: randomUUID() };
  const source = { a: randomUUID(), b: randomUUID() };
  const envId = randomUUID();
  const hostId = randomUUID();
  const agentId = randomUUID();
  const keys: { a?: DeviceKey; b?: DeviceKey } = {};
  const setups: { a?: string; b?: string } = {};
  const limiter = () => createInviteRateLimiter({ windowMs: 60_000, maxRequests: 100_000, now: () => clock.getTime() });
  let app!: express.Express;

  const path = (route: string) => `/api/companies/${company}/business-finance/device/${route}`;

  function headers(key: DeviceKey, method: "GET" | "POST", target: string, body = "", at = clock) {
    const timestamp = String(Math.floor(at.getTime() / 1000));
    const nonce = randomBytes(18).toString("base64url");
    const canonical = buildBusinessDeviceCanonicalString({ method, pathWithQuery: target, timestamp, nonce, bodySha256Hex: businessDeviceBodySha256(body) });
    return {
      "X-Paperclip-Source-Key": key.id,
      "X-Paperclip-Timestamp": timestamp,
      "X-Paperclip-Nonce": nonce,
      "X-Paperclip-Signature": sign("sha256", Buffer.from(canonical, "utf8"), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"),
    };
  }
  function post(key: DeviceKey, route: string, payload: unknown, contentType = "application/json") {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    return request(app).post(path(route)).set(headers(key, "POST", path(route), body)).set("Content-Type", contentType).send(body);
  }
  function status(key: DeviceKey) {
    return request(app).get(path("status")).set(headers(key, "GET", path("status")));
  }
  function checkBody(scope: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    return {
      kit: { name: "growth-pull", version: "1.1.0" },
      scope: { accountCount: 1, roles: ["API Account Read Only"], readOk: true, campaignsSeen: 2, currency: "USD", timeZone: "UTC", ...scope },
      credentialExpiresAt: null,
      ...extra,
    };
  }
  function ingestBody(overrides: Record<string, unknown> = {}) {
    return {
      batchKey: randomUUID(),
      window: { from: "2026-11-21", to: "2026-11-27" },
      currency: "USD",
      accountTimeZone: "UTC",
      rows: [
        { day: "2026-11-27", campaignId: CAMPAIGN, campaignName: "ABD genel arama", country: "US", spend: "44.10", impressions: 1830, taps: 21, installs: 9, tapInstalls: 7 },
        { day: "2026-11-26", campaignId: CAMPAIGN, country: null, spend: "12.5", taps: 3, installs: 2 },
      ],
      campaigns: [{ campaignId: CAMPAIGN, name: "ABD genel arama", status: "ENABLED" }],
      ...overrides,
    };
  }
  async function seedSetup(sourceId: string, reused: boolean): Promise<{ setupId: string; key: DeviceKey }> {
    const provider = generatedKey();
    const device = generatedKey();
    const setupId = randomUUID();
    await db.insert(businessDeviceSetups).values({
      id: setupId, companyId: company, sourceId, agentId, environmentId: envId, deviceId: hostId, status: "keys_reported",
      startedByUserId: "u-owner", providerPublicKeyPem: provider.pem, providerKeyFingerprint: provider.fingerprint, providerKeyReused: reused,
      kit: { name: "growth-pull", version: "1.1.0", sha256: KIT_SHA }, expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
    });
    const [key] = await db.insert(businessSourceKeys).values({
      companyId: company, sourceId, setupId, publicKeySpki: device.pem, fingerprint: device.fingerprint, state: "pending",
    }).returning({ id: businessSourceKeys.id });
    await db.update(businessDeviceSetups).set({ deviceKeyId: key!.id }).where(eq(businessDeviceSetups.id, setupId));
    return { setupId, key: { id: key!.id, ...device } };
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
  async function sourceActivity(sourceId: string) {
    return db
      .select({ action: activityLog.action, actorType: activityLog.actorType, actorId: activityLog.actorId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company), eq(activityLog.entityId, sourceId)));
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-device-routes-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: company, name: "Örnek şirket", issuePrefix: `S${company.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(projects).values([
      { id: project.a, companyId: company, name: "Örnek uygulama A" },
      { id: project.b, companyId: company, name: "Örnek uygulama B" },
    ]);
    await db.insert(environments).values({ id: envId, companyId: company, name: `Örnek Mac ${envId.slice(0, 6)}`, driver: "ssh", config: { host: "mac.example.test", port: 22 } });
    await db.insert(aiAccountHosts).values({ id: hostId, name: `Örnek Mac ${hostId.slice(0, 6)}`, kind: "mac" });
    await db.insert(aiAccountHostEnvironments).values({ environmentId: envId, hostId });
    await db.insert(agents).values({ id: agentId, companyId: company, name: "Örnek cihaz ajanı", role: "engineer", status: "idle", defaultEnvironmentId: envId });
    await db.insert(businessDataSources).values([
      { id: source.a, companyId: company, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "setting_up" },
      { id: source.b, companyId: company, key: "apple-ads-ornek-uygulama-b", name: "Apple Ads · Örnek uygulama B", mode: "device_push", service: "apple_ads", projectId: project.b, connectionStatus: "setting_up" },
    ]);
    await db.insert(businessFinanceSettings).values({ companyId: company, enabledAt: NOW, deviceKitVersion: "1.1.0", deviceKitSha256: KIT_SHA });
    const seededA = await seedSetup(source.a, true);
    const seededB = await seedSetup(source.b, false);
    setups.a = seededA.setupId;
    keys.a = seededA.key;
    setups.b = seededB.setupId;
    keys.b = seededB.key;
    app = express();
    app.use(express.json({ limit: "10mb", verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
    app.use("/api", businessFinanceDeviceRoutes(db, { now: () => clock, ipLimiter: limiter(), keyLimiter: limiter() }));
    app.use(errorHandler);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("refuses a strict-body violation and returns each check code in order, keeping the key pending", async () => {
    const key = keys.b!;
    const egress = await post(key, "check", checkBody({}, { egress: { checked: true, matched: true } }));
    expect(egress.status).toBe(400);
    expect(egress.headers["cache-control"]).toBe("no-store");
    // A scope that did read must say what it read.
    const unread = await post(key, "check", checkBody({ accountCount: null }));
    expect(unread.status).toBe(400);
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ readOk: false, accountCount: 2, roles: ["API Account Manager"] }, "read_failed"],
      // readOk comes first (board decision 2026-11-28): what a failed read did not read is 0, [] or null, never a 400.
      [{ readOk: false, accountCount: 0, roles: [], campaignsSeen: 0, currency: null, timeZone: null }, "read_failed"],
      [{ readOk: false, accountCount: null, roles: null, campaignsSeen: null }, "read_failed"],
      // Owner 2026-12-02: any role (read or write) and any number of ad accounts pass; only a list without roles fails.
      [{ roles: [] }, "scope_too_broad"],
    ];
    for (const [scope, code] of cases) {
      const res = await post(key, "check", checkBody(scope));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      // A key that never activated stays pending; the kit reads keyState from every fail answer.
      expect(res.body).toEqual({ activated: false, code, keyState: "pending" });
      expect(await setupRow(setups.b!)).toMatchObject({ status: "check_failed", lastCheckCode: code });
    }
    expect((await setupRow(setups.b!)).lastCheck).toMatchObject({ passed: false, code: "scope_too_broad", roles: [], accountCount: 1 });
    expect((await keyRow(key.id)).state).toBe("pending");
    // A setup that never activated does not touch its source: it stays "Kuruluyor" without a code.
    expect(await sourceRow(source.b)).toMatchObject({ connectionStatus: "setting_up", statusCode: null });
    const checked = (await sourceActivity(source.b)).filter((entry) => entry.action === "business_finance.device_checked");
    expect(checked).toHaveLength(4);
    expect(checked[0]).toMatchObject({ actorType: "system", actorId: "business-finance-device", details: { sourceId: source.b, passed: false, keyFingerprint: key.fingerprint, keyState: "pending" } });
    expect((await sourceActivity(source.b)).filter((entry) => entry.action === "business_finance.device_key_suspended")).toEqual([]);
    // A pending key may not push yet.
    const early = await post(key, "ingest", ingestBody());
    expect(early.status).toBe(403);
    expect(early.body.code).toBe("device_key_pending");
  });

  it("activates straight from keys_reported on the reuse path and marks steps 3–5 reused", async () => {
    const key = keys.a!;
    // Owner 2026-12-02: a role that can also write and a user who sees several ad accounts pass (the kit reads the one
    // chosen at configure).
    const res = await post(key, "check", checkBody({ accountCount: 3, roles: ["API Campaign Manager"] }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body as BusinessDeviceCheckResponse).toEqual({
      activated: true, keyState: "active", sourceId: source.a, schedule: { utcTime: "05:00" },
      backfillDays: 88, resendDays: 7, windowMaxDays: 31, currencyLocked: null, timeZoneLocked: null,
    });
    expect((await keyRow(key.id))).toMatchObject({ state: "active" });
    const setup = await setupRow(setups.a!);
    expect(setup).toMatchObject({ status: "active", lastCheckCode: null, providerDoneAt: null });
    const row = await sourceRow(source.a);
    expect(row).toMatchObject({ connectionStatus: "connected", statusCode: null, deviceAgentId: agentId, environmentId: envId, deviceId: hostId, expiresAt: null });
    expect(row.connectedAt?.toISOString()).toBe(NOW.toISOString());
    expect(row.scopeProof).toMatchObject({ passed: true, roles: ["API Campaign Manager"], accountCount: 3, readOk: true, checkedAt: NOW.toISOString() });
    expect(JSON.stringify(row.scopeProof)).not.toContain("egress");
    const actions = (await sourceActivity(source.a)).map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(["business_finance.device_checked", "business_finance.device_key_activated"]));

    const view = await buildDeviceSetupView(db, company, setup, { now: NOW, settings: { deviceKitVersion: "1.1.0", deviceKitSha256: KIT_SHA }, sourceKey: row.key });
    expect(view.steps.map((step) => [step.key, step.state, step.note])).toEqual([
      ["choose_device", "done", null], ["device_setup", "done", null], ["public_key", "done", "reused"], ["provider_user", "done", "reused"],
      ["device_ids", "done", "reused"], ["check", "done", null], ["schedule", "current", null],
    ]);
    expect(view.kitDrift).toEqual({ expectedVersion: "1.1.0", expectedSha256: KIT_SHA, reportedVersion: "1.1.0", reportedSha256: KIT_SHA, matches: true });
    expect(view.check).toMatchObject({ passed: true, code: null, campaignsSeen: 2 });
    expect(view.check).not.toHaveProperty("egressMatched");
    const drifted = await buildDeviceSetupView(db, company, setup, { now: NOW, settings: { deviceKitVersion: "1.2.0", deviceKitSha256: null }, sourceKey: row.key });
    expect(drifted.kitDrift).toMatchObject({ expectedVersion: "1.2.0", expectedSha256: null, matches: false });
    expect((await buildDeviceSetupView(db, company, setup, { now: NOW, settings: null, sourceKey: row.key })).kitDrift).toBeNull();

    // A setup that did not reuse its provider key passes without the reused marker.
    const second = await post(keys.b!, "check", checkBody({ accountCount: 1 }));
    expect(second.body.activated).toBe(true);
    const viewB = await buildDeviceSetupView(db, company, await setupRow(setups.b!), { now: NOW, settings: null, sourceKey: "apple-ads-ornek-uygulama-b" });
    expect(viewB.steps.filter((step) => step.note !== null)).toEqual([]);
  });

  it("reports the resume day before data, after a batch and with a re-send request", async () => {
    const before = await status(keys.b!);
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    expect(before.body).toMatchObject({
      sourceId: source.b, keyState: "active", connectionStatus: "connected", schedule: { utcTime: "05:00" },
      resumeFromDay: addDays("2026-11-27", -87), resendDays: 7, backfillDays: 88, windowMaxDays: 31, currencyLocked: null, timeZoneLocked: null,
      serverTime: NOW.toISOString(),
    });
    expect(before.body.resumeFromDay).toBe("2026-09-01");
    await db.update(businessDataSources).set({ lastDataDay: "2026-11-20" }).where(eq(businessDataSources.id, source.b));
    expect((await status(keys.b!)).body.resumeFromDay).toBe("2026-11-21");
    await db.update(businessDataSources).set({ resendFrom: "2026-11-10" }).where(eq(businessDataSources.id, source.b));
    expect((await status(keys.b!)).body.resumeFromDay).toBe("2026-11-10");
    // The earlier day wins: a re-read asked from after an outage still sends the outage's missing days first.
    await db.update(businessDataSources).set({ resendFrom: "2026-11-25" }).where(eq(businessDataSources.id, source.b));
    expect((await status(keys.b!)).body).toMatchObject({ resumeFromDay: "2026-11-21", keyState: "active" });
    // Never before yesterday − 87 in the report zone (Apple keeps 88 days): an older cursor or last day is clamped.
    await db.update(businessDataSources).set({ resendFrom: "2026-07-01" }).where(eq(businessDataSources.id, source.b));
    expect((await status(keys.b!)).body.resumeFromDay).toBe("2026-09-01");
    await db.update(businessDataSources).set({ resendFrom: null, lastDataDay: "2026-06-30" }).where(eq(businessDataSources.id, source.b));
    expect((await status(keys.b!)).body.resumeFromDay).toBe("2026-09-01");
    // The report zone, once locked, sets "yesterday": 09:00 UTC on 11-28 is 23:00 on 11-27 in Honolulu (yesterday 11-26).
    await db.update(businessDataSources).set({ providerTimeZone: "Pacific/Honolulu" }).where(eq(businessDataSources.id, source.b));
    expect((await status(keys.b!)).body.resumeFromDay).toBe("2026-08-31");
    await db.update(businessDataSources).set({ resendFrom: "2026-11-10", lastDataDay: "2026-11-20", providerTimeZone: null }).where(eq(businessDataSources.id, source.b));
  });

  it("writes a batch through the batch writer: ad_spend rows, ad_* measures with tap installs, the campaign", async () => {
    const body = ingestBody();
    const res = await post(keys.a!, "ingest", body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const answer = res.body as BusinessDeviceIngestResponse;
    expect(answer).toMatchObject({
      batchKey: body.batchKey, window: { from: "2026-11-21", to: "2026-11-27" },
      ledger: { inserted: 2, updated: 0, unchanged: 0, zeroed: 0 }, measures: { inserted: 6 }, campaigns: { inserted: 1 },
      // D1: the source's first batch started after the 88-day floor, so those days are still owed (from 2026-09-01).
      resumeFromDay: "2026-09-01",
    });
    // Go-live rule (kit contract revision 6, §9.6): growth-pull compares the answer's window with the one it sent
    // using isDeepStrictEqual; an extra key or a reformatted day makes it exit 40. Pin the exact echo.
    expect(answer.window).toStrictEqual(body.window);
    expect(answer).not.toHaveProperty("cohorts");
    const ledger = await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, source.a));
    expect(ledger.map((row) => [row.day, row.category, row.amountCents, row.country, row.writerKind, row.sourceKeyId]).sort()).toEqual([
      ["2026-11-26", "ad_spend", "1250.0000000", null, "device", keys.a!.id],
      ["2026-11-27", "ad_spend", "4410.0000000", "US", "device", keys.a!.id],
    ]);
    const measures = await db.select().from(businessMeasures).where(eq(businessMeasures.sourceId, source.a));
    expect(measures.map((row) => [row.day, row.metric, row.value]).sort()).toEqual([
      ["2026-11-26", "ad_installs", "2.0000000"], ["2026-11-26", "ad_taps", "3.0000000"],
      ["2026-11-27", "ad_impressions", "1830.0000000"], ["2026-11-27", "ad_installs", "9.0000000"],
      ["2026-11-27", "ad_tap_installs", "7.0000000"], ["2026-11-27", "ad_taps", "21.0000000"],
    ].sort());
    expect(measures).toHaveLength(6);
    const [campaign] = await db.select().from(businessCampaigns).where(eq(businessCampaigns.sourceId, source.a));
    expect(campaign).toMatchObject({ externalId: CAMPAIGN, name: "ABD genel arama", providerStatus: "ENABLED", projectId: project.a });
    expect(await setupRow(setups.a!)).toMatchObject({ status: "connected" });
    expect(await sourceRow(source.a)).toMatchObject({ providerCurrency: "USD", providerTimeZone: "UTC", lastDataDay: "2026-11-27" });
    const ingested = (await sourceActivity(source.a)).find((entry) => entry.action === "business_finance.device_ingested");
    expect(ingested).toMatchObject({ actorType: "system", actorId: "business-finance-device", details: { sourceId: source.a, keyFingerprint: keys.a!.fingerprint } });
    expect(JSON.stringify(ingested?.details)).not.toContain("ABD genel arama");
    expect(JSON.stringify(ingested?.details)).not.toContain("44.10");

    const again = await post(keys.a!, "ingest", { ...body, batchKey: randomUUID() });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ledger: { inserted: 0, unchanged: 2 }, measures: { inserted: 0, unchanged: 6 } });
    const afterBatch = await status(keys.a!);
    expect(afterBatch.body).toMatchObject({ resumeFromDay: "2026-09-01", currencyLocked: "USD", timeZoneLocked: "UTC" });
    expect((await sourceRow(source.a)).resendFrom).toBe("2026-09-01");
  });

  it("stores the keyword rows of a batch that carries them, replacing its window, and leaves them alone without the field", async () => {
    // Fork (finance campaign panel, 2026-12-03): `keywordRows` (growth-pull 1.3.0 or later).
    const keyword = (day: string, keywordId: string, keyword: string, spend: string, taps: number, installs: number, country: string | null = null) => ({
      day, campaignId: CAMPAIGN, adGroupId: "ag-1", adGroupName: "Genel", keywordId, keyword, matchType: "EXACT", country, spend, impressions: taps * 10, taps, installs,
    });
    const stored = async () =>
      (await db.select().from(businessAdKeywordDays).where(eq(businessAdKeywordDays.sourceId, source.a)))
        .map((row) => [row.day, row.keyword, row.country, row.spendCents, row.taps, row.installs, row.currency])
        .sort();
    const body = ingestBody({
      keywordRows: [
        keyword("2026-11-27", "kw-1", "vpn", "30.10", 15, 6, "US"),
        keyword("2026-11-27", "kw-2", "free vpn", "14.00", 6, 3, "US"),
        keyword("2026-11-26", "kw-1", "vpn", "12.5", 3, 2),
        // A campaign the source does not know is left out.
        { ...keyword("2026-11-26", "kw-9", "unknown", "1.00", 1, 1), campaignId: "9999999999" },
      ],
    });
    const res = await post(keys.a!, "ingest", body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // The answer keeps its shape: the kit compares `window` deep-equal and gets no new field.
    expect(res.body.window).toStrictEqual(body.window);
    expect(Object.keys(res.body).sort()).toEqual(["batchKey", "campaigns", "ledger", "measures", "resumeFromDay", "window"]);
    expect(await stored()).toEqual([
      ["2026-11-26", "vpn", null, "1250.0000000", 3, 2, "USD"],
      ["2026-11-27", "free vpn", "US", "1400.0000000", 6, 3, "USD"],
      ["2026-11-27", "vpn", "US", "3010.0000000", 15, 6, "USD"],
    ]);
    // A later batch with keywords replaces the window's keyword rows.
    expect((await post(keys.a!, "ingest", ingestBody({ keywordRows: [keyword("2026-11-27", "kw-1", "vpn", "31.00", 16, 7, "US")] }))).status).toBe(200);
    expect(await stored()).toEqual([["2026-11-27", "vpn", "US", "3100.0000000", 16, 7, "USD"]]);
    // A batch without the field (an older kit) leaves them alone.
    expect((await post(keys.a!, "ingest", ingestBody())).status).toBe(200);
    expect(await stored()).toHaveLength(1);
    // A day outside the window or a repeated (day, keyword, country) refuses the whole batch, nothing written.
    for (const keywordRows of [
      [keyword("2026-11-20", "kw-1", "vpn", "1.00", 1, 1)],
      [keyword("2026-11-27", "kw-1", "vpn", "1.00", 1, 1, "US"), keyword("2026-11-27", "kw-1", "vpn", "2.00", 1, 1, "US")],
    ]) {
      const refused = await post(keys.a!, "ingest", ingestBody({ keywordRows }));
      expect(refused.status, JSON.stringify(refused.body)).toBe(422);
      expect(refused.body.code).toBe("ingest_rows_invalid");
      expect(refused.body.details.invalid[0]).toMatchObject({ list: "keywordRows" });
    }
    expect(await stored()).toEqual([["2026-11-27", "vpn", "US", "3100.0000000", 16, 7, "USD"]]);
    // A malformed keyword row is a schema refusal.
    expect((await post(keys.a!, "ingest", ingestBody({ keywordRows: [{ ...keyword("2026-11-27", "kw-1", "vpn", "1.00", 1, 1), extra: true }] }))).status).toBe(400);
  });

  it("refuses a changed currency or time zone (409), repeated rows (422), a text body (415) and a big body (413)", async () => {
    const currency = await post(keys.a!, "ingest", ingestBody({ currency: "EUR" }));
    expect(currency.status).toBe(409);
    expect(currency.body.code).toBe("currency_changed");
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "error", statusCode: "currency_changed" });
    expect((await sourceActivity(source.a)).filter((entry) => entry.action === "business_finance.source_error")).toHaveLength(1);
    const zone = await post(keys.a!, "ingest", ingestBody({ accountTimeZone: "America/New_York" }));
    expect(zone.status).toBe(409);
    expect(zone.body.code).toBe("timezone_changed");
    expect((await sourceRow(source.a)).statusCode).toBe("timezone_changed");
    // An accepted batch clears the refusal.
    expect((await post(keys.a!, "ingest", ingestBody())).status).toBe(200);
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "connected", statusCode: null });

    const base = ingestBody();
    const repeated = await post(keys.a!, "ingest", { ...base, rows: [base.rows[0], base.rows[0]] });
    expect(repeated.status).toBe(422);
    expect(repeated.body.code).toBe("ingest_rows_invalid");
    expect(repeated.body.details.invalid[0]).toEqual({ list: "rows", index: 1, reason: "duplicate_row" });
    const outside = await post(keys.a!, "ingest", { ...base, rows: [{ ...base.rows[0], day: "2026-11-20" }] });
    expect(outside.body.details.invalid[0]).toEqual({ list: "rows", index: 0, reason: "day_outside_window" });
    expect(await sourceRow(source.a)).toMatchObject({ connectionStatus: "error", statusCode: "bad_request" });
    expect((await post(keys.a!, "ingest", ingestBody())).status).toBe(200);

    const text = await request(app).post(path("ingest")).set(headers(keys.a!, "POST", path("ingest"), "")).set("Content-Type", "text/plain").send("");
    expect(text.status).toBe(415);
    const big = JSON.stringify({ ...ingestBody(), padding: "x".repeat(2_000_000) });
    const tooLarge = await post(keys.a!, "ingest", big);
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.code).toBe("device_body_too_large");
  });

  it("refuses only batches while the module is off; the check activates a setup, a key rotates and status answers", async () => {
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company));
    try {
      const res = await post(keys.a!, "ingest", ingestBody());
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("business_finance_disabled");
      expect((await keyRow(keys.a!.id)).state).toBe("active");
      const read = await status(keys.a!);
      expect(read.status, JSON.stringify(read.body)).toBe(200);
      expect(read.body).toMatchObject({ sourceId: source.a, keyState: "active", connectionStatus: "connected" });

      // Review 1a #5: a device setup started during Kurulum activates with the kit's check (as a server-pull source
      // activates while the module is off); its batches wait for the switch.
      const projectC = randomUUID();
      const sourceC = randomUUID();
      await db.insert(projects).values({ id: projectC, companyId: company, name: "Örnek uygulama C" });
      await db.insert(businessDataSources).values({
        id: sourceC, companyId: company, key: "apple-ads-ornek-uygulama-c", name: "Apple Ads · Örnek uygulama C", mode: "device_push",
        service: "apple_ads", projectId: projectC, connectionStatus: "setting_up",
      });
      const seeded = await seedSetup(sourceC, true);
      const check = await post(seeded.key, "check", checkBody());
      expect(check.status, JSON.stringify(check.body)).toBe(200);
      expect(check.body).toMatchObject({ activated: true, keyState: "active", sourceId: sourceC });
      expect(await keyRow(seeded.key.id)).toMatchObject({ state: "active" });
      expect(await setupRow(seeded.setupId)).toMatchObject({ status: "active", lastCheckCode: null });
      expect(await sourceRow(sourceC)).toMatchObject({ connectionStatus: "connected", statusCode: null });
      // Review 1a decision 1: turning Finance off refuses device batches only (§6.2.3); a key rotation by hand goes
      // through, and the new key takes the setup over.
      const next = generatedKey();
      const rotate = await post(seeded.key, "rotate", { newPublicKeyPem: next.pem });
      expect(rotate.status, JSON.stringify(rotate.body)).toBe(200);
      expect(rotate.body).toMatchObject({ fingerprint: next.fingerprint });
      expect(await keyRow(seeded.key.id)).toMatchObject({ state: "revoked", revokedReason: "rotated", replacedByKeyId: rotate.body.keyId });
      expect(await keyRow(rotate.body.keyId)).toMatchObject({ state: "active", setupId: seeded.setupId });
      expect(await setupRow(seeded.setupId)).toMatchObject({ status: "active", deviceKeyId: rotate.body.keyId });
      const rotated = { id: rotate.body.keyId as string, ...next };
      const first = await post(rotated, "ingest", ingestBody());
      expect(first.status).toBe(409);
      expect(first.body.code).toBe("business_finance_disabled");
      expect(await setupRow(seeded.setupId)).toMatchObject({ status: "active" });
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company));
    }
  });

  it("rotates a key: the new key takes over the setup, the old one repeats the identical call for 10 minutes", async () => {
    const old = keys.a!;
    const next = generatedKey();
    const privatePem = String(generatedKey().privateKey.export({ type: "pkcs8", format: "pem" }));
    const leaked = await post(old, "rotate", { newPublicKeyPem: privatePem });
    expect(leaked.status).toBe(422);
    expect(leaked.body.code).toBe("device_report_invalid");
    const taken = await post(old, "rotate", { newPublicKeyPem: keys.b!.pem });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe("device_key_in_use");

    const rotated = await post(old, "rotate", { newPublicKeyPem: next.pem });
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
    expect(rotated.body.fingerprint).toBe(next.fingerprint);
    const newKey: DeviceKey = { id: rotated.body.keyId, ...next };
    expect(await keyRow(old.id)).toMatchObject({ state: "revoked", revokedReason: "rotated", replacedByKeyId: newKey.id });
    // The new key takes over the old key's setup (board decision 2026-11-28), both ways round.
    expect(await keyRow(newKey.id)).toMatchObject({ state: "active", setupId: setups.a, sourceId: source.a });
    expect(await setupRow(setups.a!)).toMatchObject({ deviceKeyId: newKey.id, status: "connected" });
    const rotatedActivity = (await sourceActivity(source.a)).find((entry) => entry.action === "business_finance.device_key_rotated");
    expect(rotatedActivity?.details).toEqual({ sourceId: source.a, setupId: setups.a, oldFingerprint: old.fingerprint, newFingerprint: next.fingerprint });

    expect((await status(newKey)).status).toBe(200);
    const repeat = await post(old, "rotate", { newPublicKeyPem: next.pem });
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(rotated.body);
    const otherKey = await post(old, "rotate", { newPublicKeyPem: generatedKey().pem });
    expect(otherKey.status).toBe(401);
    expect(otherKey.body.code).toBe("device_key_revoked");
    expect((await status(old)).body.code).toBe("device_key_revoked");
    // So the check (and "Tekrar kontrol et") keeps working after a rotation by hand; the old key's check is refused.
    const check = await post(newKey, "check", checkBody());
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body).toEqual({
      activated: true, keyState: "active", sourceId: source.a, schedule: { utcTime: "05:00" },
      backfillDays: 88, resendDays: 7, windowMaxDays: 31, currencyLocked: "USD", timeZoneLocked: "UTC",
    });
    expect(await setupRow(setups.a!)).toMatchObject({ status: "connected", lastCheckCode: null });
    expect((await post(old, "check", checkBody())).body.code).toBe("device_key_revoked");

    clock = new Date(NOW.getTime() + 11 * 60_000);
    const late = await post(old, "rotate", { newPublicKeyPem: next.pem });
    expect(late.status).toBe(401);
    expect(late.body.code).toBe("device_key_revoked");
    clock = NOW;
  });

  it("resumes a multi-chunk re-read from the cursor after a later chunk fails, then ends it at yesterday", async () => {
    const key = keys.b!;
    // The owner asked for a re-read from 2026-10-01 (what POST /sources/:id/resend stores and logs); the device already
    // holds data up to yesterday.
    await db.update(businessDataSources).set({ resendFrom: "2026-10-01", lastDataDay: "2026-11-27" }).where(eq(businessDataSources.id, source.b));
    await db.insert(activityLog).values({
      companyId: company, actorType: "user", actorId: "u-owner", action: "business_finance.resend_requested",
      entityType: "business_data_source", entityId: source.b, details: { sourceId: source.b, from: "2026-10-01" },
    });
    const progress = async () => (await buildSourceView(db, company, await sourceRow(source.b), { settings: null, month: "2026-11", now: clock })).resend;
    expect((await status(key)).body.resumeFromDay).toBe("2026-10-01");
    expect(await progress()).toEqual({ from: "2026-10-01", doneDays: 0, totalDays: 58 });
    const row = (day: string) => ({ day, campaignId: CAMPAIGN, country: "US", spend: "3.00", taps: 2, installs: 2, tapInstalls: 1 });

    // The kit sends oldest first in chunks of at most 31 days; the first chunk moves the cursor to the day after it.
    const first = await post(key, "ingest", ingestBody({ window: { from: "2026-10-01", to: "2026-10-31" }, rows: [row("2026-10-01"), row("2026-10-31")] }));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.resumeFromDay).toBe("2026-11-01");
    expect(await sourceRow(source.b)).toMatchObject({ resendFrom: "2026-11-01", lastDataDay: "2026-11-27" });
    // The source card's progress grows chunk by chunk (days before the cursor are done).
    expect(await progress()).toEqual({ from: "2026-10-01", doneDays: 31, totalDays: 58 });

    // The second chunk is refused (a repeated row): nothing of it is written, and the device resumes from the cursor
    // instead of last_data_day + 1, so the rest of the re-read is not lost.
    const second = ingestBody({ window: { from: "2026-11-01", to: "2026-11-27" }, rows: [row("2026-11-02"), row("2026-11-02")] });
    const refused = await post(key, "ingest", second);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("ingest_rows_invalid");
    expect((await sourceRow(source.b)).resendFrom).toBe("2026-11-01");
    expect((await status(key)).body.resumeFromDay).toBe("2026-11-01");

    // The retried chunk reaches the device's yesterday (UTC 2026-11-27): the re-read is done.
    const retried = await post(key, "ingest", { ...second, batchKey: randomUUID(), rows: [row("2026-11-02")] });
    expect(retried.status, JSON.stringify(retried.body)).toBe(200);
    expect(retried.body.resumeFromDay).toBe("2026-11-28");
    expect(await sourceRow(source.b)).toMatchObject({ resendFrom: null, connectionStatus: "connected", statusCode: null });
    expect((await status(key)).body.resumeFromDay).toBe("2026-11-28");
    expect(await progress()).toBeNull();
    const measures = await db.select().from(businessMeasures).where(eq(businessMeasures.sourceId, source.b));
    expect(measures.filter((entry) => entry.metric === "ad_tap_installs").map((entry) => entry.day).sort()).toEqual(["2026-10-01", "2026-10-31", "2026-11-02"]);
  });
});
