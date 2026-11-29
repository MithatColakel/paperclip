import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  businessAreas,
  businessCampaigns,
  businessDataSources,
  businessFinanceSettings,
  businessFxRates,
  businessLedgerEntries,
  businessMeasures,
  businessSourceKeys,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_INGEST_LIMITS,
  addDays,
  businessSourceProvision,
  dayDiff,
  type BusinessDeviceIngestBody,
  type BusinessIngestWriter,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import type { ActivityPublication } from "../services/activity-log.js";
import type { BusinessDeviceAuthResult } from "../services/business-finance/device-auth.js";
import { ingestDeviceBatch } from "../services/business-finance/device-channel.js";
import {
  businessIngestErrorCode,
  deviceIngestBatch,
  deviceOwedDayBefore,
  ingestBusinessBatch,
  nextDeviceResendFrom,
} from "../services/business-finance/ingest.js";
import { planBatch } from "../services/business-finance/ingest-plan.js";
import { BUSINESS_SOURCE_ERROR_MESSAGES } from "../services/business-finance/pull-schedule.js";
import { buildSourceView } from "../services/business-finance/source-views.js";

// Synthetic data only: "Ornek sirket", "Ornek uygulama A/B", made-up campaign ids and amounts.
const NOW = new Date("2026-11-28T04:00:00.000Z");
const LEASE = "6b2f3c1e-0d3a-4f1b-9a51-2f8f0c4e7d10";
const support = await getEmbeddedPostgresTestSupport();

type SourceRow = typeof businessDataSources.$inferSelect;
type DayWindow = { from: string; to: string };
type ChunkOrder = "oldest_first" | "newest_first";

const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);

/**
 * The device kit's push (doc §9.8; growth-pull 1.1.0): from min(resumeFromDay, yesterday − 6) to yesterday, never older
 * than yesterday − 87 (Apple keeps 88 days), in chunks of at most 31 days. The kit contract does not fix the chunk order,
 * so the tests run both. (No scenario below leaves a one-day chunk, which Apple refuses.)
 */
function kitWindows(resumeFromDay: string, yesterday: string, order: ChunkOrder): DayWindow[] {
  const start = later(earlier(resumeFromDay, addDays(yesterday, -6)), addDays(yesterday, -87));
  const windows: DayWindow[] = [];
  if (order === "oldest_first") {
    for (let from = start; from <= yesterday;) {
      const to = earlier(addDays(from, 30), yesterday);
      windows.push({ from, to });
      from = addDays(to, 1);
    }
  } else {
    for (let to = yesterday; to >= start;) {
      const from = later(addDays(to, -30), start);
      windows.push({ from, to });
      to = addDays(from, -1);
    }
  }
  return windows;
}

describe.skipIf(!support.supported)("finance batch writer (doc/business-finance.md §6.6)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-ingest");
    db = createDb(database.connectionString);
  }, 60_000);
  afterEach(async () => {
    await db.execute(sql`truncate table companies restart identity cascade`);
  });
  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  async function seed() {
    const [company, other] = await db.insert(companies).values([
      { name: "Ornek sirket", issuePrefix: "ORN" },
      { name: "Ornek sirket B", issuePrefix: "ORB" },
    ]).returning();
    const [productA, productB] = await db.insert(projects).values([
      { companyId: company!.id, name: "Ornek uygulama A" },
      { companyId: company!.id, name: "Ornek uygulama B" },
    ]).returning();
    await db.insert(businessFinanceSettings).values([
      { companyId: company!.id, enabledAt: NOW, enabledByUserId: "synthetic-owner" },
      { companyId: other!.id, enabledAt: NOW, enabledByUserId: "synthetic-owner" },
    ]);
    const [adapty, adaptyB, apple] = await db.insert(businessDataSources).values([
      {
        companyId: company!.id, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty",
        projectId: productA!.id, connectionStatus: "connected", nextPullAt: NOW, leaseToken: LEASE,
        leaseExpiresAt: new Date(NOW.getTime() + 600_000),
      },
      {
        companyId: company!.id, key: "adapty-ornek-b", name: "Adapty · Ornek uygulama B", mode: "server_pull", service: "adapty",
        projectId: productB!.id, connectionStatus: "connected", nextPullAt: NOW, leaseToken: LEASE,
        leaseExpiresAt: new Date(NOW.getTime() + 600_000),
      },
      {
        companyId: company!.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads",
        projectId: productA!.id, connectionStatus: "connected",
      },
    ]).returning();
    const [key] = await db.insert(businessSourceKeys).values({
      companyId: company!.id, sourceId: apple!.id, publicKeySpki: "synthetic-public-key", fingerprint: "a".repeat(64), state: "active", activatedAt: NOW,
    }).returning();
    return { company: company!, other: other!, productA: productA!, productB: productB!, adapty: adapty!, adaptyB: adaptyB!, apple: apple!, key: key! };
  }

  async function ingest(source: SourceRow, batch: NormalizedBusinessBatch, writer: BusinessIngestWriter = { kind: "pull", leaseToken: LEASE }, companyId = source.companyId) {
    const publications: ActivityPublication[] = [];
    const result = await db.transaction(async (tx) =>
      ingestBusinessBatch(tx as unknown as Db, publications, { companyId, source, writer, batch, now: NOW }));
    return { result, publications };
  }

  async function refusal(promise: Promise<unknown>) {
    const error = await promise.then(() => null, (caught: unknown) => caught);
    expect(error).not.toBeNull();
    return { code: businessIngestErrorCode(error), status: (error as { status?: number }).status, details: (error as { details?: unknown }).details };
  }

  /** Seven days of Adapty rows (customers paid and commission, renewal × organic) plus two measures a day. */
  function adaptyBatch(batchKey: string, edit: (batch: NormalizedBusinessBatch) => void = () => {}): NormalizedBusinessBatch {
    const batch: NormalizedBusinessBatch = {
      batchKey,
      window: { from: "2026-11-21", to: "2026-11-27" },
      currency: "USD",
      providerTimeZone: null,
      ledger: [],
      measures: [],
      campaigns: [],
      cohorts: [],
    };
    for (let index = 0; index < 7; index++) {
      const day = addDays("2026-11-21", index);
      batch.ledger.push(
        { day, category: "customers_paid", amountCents: "10000.0000000", subscriptionKind: "renewal", acquisition: "organic" },
        { day, category: "store_commission", amountCents: "-1500.0000000", subscriptionKind: "renewal", acquisition: "organic" },
      );
      batch.measures.push(
        { day, metric: "new_paid_subscribers", value: "3", acquisition: "organic" },
        { day, metric: "active_paid_subscribers", value: String(100 + index) },
      );
    }
    edit(batch);
    return batch;
  }

  function appleBatch(batchKey: string, currency = "EUR", timeZone = "America/Los_Angeles"): NormalizedBusinessBatch {
    return {
      batchKey,
      window: { from: "2026-11-26", to: "2026-11-27" },
      currency,
      providerTimeZone: timeZone,
      ledger: [
        { day: "2026-11-26", category: "ad_spend", amountCents: "4410.0000000", campaignExternalId: "1001", country: "TR" },
        { day: "2026-11-27", category: "ad_spend", amountCents: "2000.0000000", campaignExternalId: "1001", country: "TR" },
        { day: "2026-11-27", category: "ad_spend", amountCents: "1500.0000000", campaignExternalId: "1002", country: "US" },
      ],
      measures: [
        { day: "2026-11-26", metric: "ad_taps", value: "40", campaignExternalId: "1001", country: "TR" },
        { day: "2026-11-26", metric: "ad_installs", value: "12", campaignExternalId: "1001", country: "TR" },
      ],
      campaigns: [{ externalId: "1001", name: "Ornek kampanya 1", providerStatus: "ENABLED" }],
      cohorts: [],
    };
  }

  const ledgerOf = (sourceId: string) =>
    db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, sourceId)).orderBy(asc(businessLedgerEntries.dedupeKey));
  const measuresOf = (sourceId: string) =>
    db.select().from(businessMeasures).where(eq(businessMeasures.sourceId, sourceId)).orderBy(asc(businessMeasures.dedupeKey));

  it("writes a batch once and leaves a re-sent 7-day window unchanged", async () => {
    const { adapty, company, productA } = await seed();
    const first = await ingest(adapty, adaptyBatch("pull:a:1"));
    expect(first.result).toEqual({
      batchKey: "pull:a:1",
      window: { from: "2026-11-21", to: "2026-11-27" },
      ledger: { inserted: 14, updated: 0, unchanged: 0, zeroed: 0, skippedVoided: 0, adjusted: 0 },
      measures: { inserted: 14, updated: 0, unchanged: 0, zeroed: 0 },
      campaigns: { inserted: 0, updated: 0 },
      cohorts: { inserted: 0, updated: 0, unchanged: 0 },
    });
    const second = await ingest(adapty, adaptyBatch("pull:a:2"));
    expect(second.result.ledger).toMatchObject({ inserted: 0, unchanged: 14, updated: 0, zeroed: 0 });
    expect(second.result.measures).toMatchObject({ inserted: 0, unchanged: 14, updated: 0, zeroed: 0 });

    const rows = await ledgerOf(adapty.id);
    expect(rows).toHaveLength(14);
    for (const row of rows) {
      expect(row).toMatchObject({
        companyId: company.id, entryKind: "source", certainty: "estimated", writerKind: "pull", currency: "USD",
        fxEstimated: false, fxRateDay: null, projectId: productA.id, sourceKeyId: null, batchKey: "pull:a:1", revision: 1,
        direction: "income", subscriptionKind: "renewal", acquisition: "organic",
      });
      expect(Number(row.fxRate)).toBe(1);
      expect(row.usdCents).toBe(row.amountCents);
      expect(row.dedupeKey.startsWith(`src:${adapty.id}:l:`)).toBe(true);
    }
    expect(rows.find((row) => row.day === "2026-11-21" && row.category === "customers_paid")!.dedupeKey)
      .toBe(`src:${adapty.id}:l:2026-11-21:customers_paid:renewal:organic:-`);
    expect((await measuresOf(adapty.id)).find((row) => row.metric === "new_paid_subscribers")!.dedupeKey)
      .toBe(`src:${adapty.id}:m:2026-11-21:new_paid_subscribers:-:-:organic`);

    const [source] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, adapty.id));
    expect(source).toMatchObject({ lastDataDay: "2026-11-27", providerCurrency: "USD", providerTimeZone: null });
    expect(source!.lastSuccessAt?.toISOString()).toBe(NOW.toISOString());

    const activity = await db.select().from(activityLog).where(eq(activityLog.entityId, adapty.id)).orderBy(asc(activityLog.createdAt));
    expect(activity.map((row) => [row.action, row.actorType, row.actorId])).toEqual([
      ["business_finance.source_pulled", "system", "business-finance-pull"],
      ["business_finance.source_pulled", "system", "business-finance-pull"],
    ]);
    expect(activity[0]!.details).toMatchObject({ sourceId: adapty.id, batchKey: "pull:a:1", window: { from: "2026-11-21", to: "2026-11-27" } });
    // H11: counts only, never an amount.
    expect(JSON.stringify(activity.map((row) => row.details))).not.toMatch(/10000|1500/);
    expect(first.publications).toHaveLength(1);
  });

  it("updates a changed value in place with its history and zeroes rows the window no longer carries", async () => {
    const { adapty } = await seed();
    await ingest(adapty, adaptyBatch("pull:a:1"));
    const changed = adaptyBatch("pull:a:2", (batch) => {
      batch.ledger.find((row) => row.day === "2026-11-25" && row.category === "customers_paid")!.amountCents = "12000.0000000";
      batch.ledger = batch.ledger.filter((row) => !(row.day === "2026-11-26" && row.category === "store_commission"));
      batch.measures.find((row) => row.day === "2026-11-24" && row.metric === "active_paid_subscribers")!.value = "150";
      batch.measures = batch.measures.filter((row) => !(row.day === "2026-11-27" && row.metric === "new_paid_subscribers"));
    });
    const { result } = await ingest(adapty, changed);
    expect(result.ledger).toMatchObject({ inserted: 0, updated: 1, unchanged: 12, zeroed: 1 });
    expect(result.measures).toMatchObject({ inserted: 0, updated: 1, unchanged: 12, zeroed: 1 });

    const rows = await ledgerOf(adapty.id);
    expect(rows).toHaveLength(14);
    const updated = rows.find((row) => row.day === "2026-11-25" && row.category === "customers_paid")!;
    expect(updated).toMatchObject({ amountCents: "12000.0000000", usdCents: "12000.0000000", revision: 2, batchKey: "pull:a:2" });
    expect(updated.revisionHistory).toEqual([
      { at: NOW.toISOString(), amountCents: "10000.0000000", usdCents: "10000.0000000", batchKey: "pull:a:1" },
    ]);
    const zeroed = rows.find((row) => row.day === "2026-11-26" && row.category === "store_commission")!;
    expect(zeroed).toMatchObject({ amountCents: "0.0000000", usdCents: "0.0000000", revision: 2, voidedAt: null });
    expect(zeroed.revisionHistory[0]).toMatchObject({ amountCents: "-1500.0000000", batchKey: "pull:a:1" });

    const measures = await measuresOf(adapty.id);
    expect(measures).toHaveLength(14);
    expect(measures.find((row) => row.day === "2026-11-24" && row.metric === "active_paid_subscribers")).toMatchObject({ value: "150.0000000", revision: 2 });
    expect(measures.find((row) => row.day === "2026-11-27" && row.metric === "new_paid_subscribers")).toMatchObject({ value: "0.0000000", revision: 2 });

    // The same corrected window again changes nothing (the zeroed row is already zero).
    const again = await ingest(adapty, { ...changed, batchKey: "pull:a:3" });
    expect(again.result.ledger).toMatchObject({ inserted: 0, updated: 0, unchanged: 13, zeroed: 0 });
    expect(again.result.measures).toMatchObject({ inserted: 0, updated: 0, unchanged: 13, zeroed: 0 });
  });

  it("lets the owner's void win over a re-sent value", async () => {
    const { adapty } = await seed();
    await ingest(adapty, adaptyBatch("pull:a:1"));
    const [target] = await db.select().from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.sourceId, adapty.id), eq(businessLedgerEntries.day, "2026-11-22"), eq(businessLedgerEntries.category, "customers_paid")));
    await db.update(businessLedgerEntries).set({ voidedAt: NOW, voidedByUserId: "synthetic-owner", voidReason: "synthetic" })
      .where(eq(businessLedgerEntries.id, target!.id));
    const { result } = await ingest(adapty, adaptyBatch("pull:a:2", (batch) => {
      batch.ledger.find((row) => row.day === "2026-11-22" && row.category === "customers_paid")!.amountCents = "99900.0000000";
    }));
    expect(result.ledger).toMatchObject({ skippedVoided: 1, updated: 0, unchanged: 13 });
    const [after] = await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.id, target!.id));
    expect(after).toMatchObject({ amountCents: "10000.0000000", revision: 1 });
  });

  it("keeps the company and source boundaries", async () => {
    const { adapty, adaptyB, apple, other, key } = await seed();
    // A source of one company can never be written under another company.
    const crossCompany = await refusal(ingest(adapty, adaptyBatch("pull:x"), { kind: "pull", leaseToken: LEASE }, other.id));
    expect(crossCompany).toMatchObject({ code: "source_scope", status: 403 });
    // Keys start with the source id: the same rows through another source never overwrite the first.
    await ingest(adapty, adaptyBatch("pull:a:1"));
    const throughB = await ingest(adaptyB, adaptyBatch("pull:b:1", (batch) => { batch.ledger[0]!.amountCents = "77700.0000000"; }));
    expect(throughB.result.ledger.inserted).toBe(14);
    expect((await ledgerOf(adapty.id)).every((row) => row.batchKey === "pull:a:1")).toBe(true);
    expect((await ledgerOf(adapty.id)).find((row) => row.amountCents === "77700.0000000")).toBeUndefined();
    // An Apple device key can never write income (§6.6.3).
    const appleIncome = appleBatch("dev:1", "USD");
    appleIncome.ledger.push({ day: "2026-11-26", category: "customers_paid", amountCents: "100.0000000" });
    const scope = await refusal(ingest(apple, appleIncome, { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint }));
    expect(scope).toMatchObject({ code: "source_scope", status: 403 });
    expect(await ledgerOf(apple.id)).toHaveLength(0);
    // A pull that lost its lease, and a revoked device key, are refused.
    expect(await refusal(ingest(adapty, adaptyBatch("pull:a:9"), { kind: "pull", leaseToken: randomUUID() })))
      .toMatchObject({ code: "source_not_accepting", status: 409 });
    await db.update(businessSourceKeys).set({ state: "revoked", revokedAt: NOW, revokedReason: "leak_suspected" }).where(eq(businessSourceKeys.id, key.id));
    expect(await refusal(ingest(apple, appleBatch("dev:2", "USD"), { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint })))
      .toMatchObject({ code: "source_not_accepting", status: 409 });
  });

  it("refuses windows and rows outside the rules with the offending indexes", async () => {
    const { adapty } = await seed();
    const tooLong = await refusal(ingest(adapty, adaptyBatch("pull:a:1", (batch) => { batch.window = { from: "2026-10-27", to: "2026-11-27" }; })));
    expect(tooLong).toMatchObject({ code: "ingest_rows_invalid", status: 422 });
    expect(tooLong.details).toMatchObject({ invalid: [{ list: "window", index: null, reason: "window_too_long" }] });
    const outside = await refusal(ingest(adapty, adaptyBatch("pull:a:2", (batch) => {
      batch.ledger[3]!.day = "2026-11-28";
      batch.ledger[5]!.amountCents = "1500.0000000";
    })));
    expect(outside.details).toMatchObject({
      invalidCount: 2,
      invalid: [
        { list: "ledger", index: 3, reason: "day_outside_window" },
        { list: "ledger", index: 5, reason: "amount_sign" },
      ],
    });
    expect(await ledgerOf(adapty.id)).toHaveLength(0);
  });

  it("writes an Apple batch with campaigns, areas and last-known exchange rates, then locks its currency", async () => {
    const { apple, company, productA, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    expect(await refusal(ingest(apple, appleBatch("dev:1"), device))).toMatchObject({ code: "fx_rate_missing", status: 422 });

    await db.insert(businessFxRates).values({ companyId: company.id, day: "2026-11-20", currency: "EUR", usdPerUnit: "1.050000000000", enteredByUserId: "synthetic-owner" });
    const [area] = await db.insert(businessAreas).values({
      companyId: company.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", channel: "apple_ads", projectId: productA.id, returnMeasure: "campaign",
    }).returning();
    const { result, publications } = await ingest(apple, appleBatch("dev:1"), device);
    expect(result.ledger.inserted).toBe(3);
    expect(result.measures.inserted).toBe(2);
    expect(result.campaigns).toEqual({ inserted: 2, updated: 0 });

    const campaigns = await db.select().from(businessCampaigns).where(eq(businessCampaigns.sourceId, apple.id)).orderBy(asc(businessCampaigns.externalId));
    expect(campaigns.map((row) => [row.externalId, row.name, row.channel, row.providerStatus, row.countries, row.firstSeenDay, row.lastSeenDay])).toEqual([
      ["1001", "Ornek kampanya 1", "apple_ads", "ENABLED", ["TR"], "2026-11-26", "2026-11-27"],
      ["1002", "1002", "apple_ads", null, ["US"], "2026-11-27", "2026-11-27"],
    ]);
    const rows = await ledgerOf(apple.id);
    const first = rows.find((row) => row.day === "2026-11-26")!;
    expect(first).toMatchObject({
      direction: "expense", category: "ad_spend", currency: "EUR", amountCents: "4410.0000000", usdCents: "4630.5000000",
      fxRateDay: "2026-11-20", fxEstimated: true, writerKind: "device", sourceKeyId: key.id, areaId: area!.id,
      businessCampaignId: campaigns[0]!.id, country: "TR", projectId: productA.id,
    });
    expect(first.dedupeKey).toBe(`src:${apple.id}:l:2026-11-26:ad_spend:1001:TR`);
    expect((await measuresOf(apple.id)).every((row) => row.businessCampaignId === campaigns[0]!.id)).toBe(true);

    const [source] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, apple.id));
    expect(source).toMatchObject({ providerCurrency: "EUR", providerTimeZone: "America/Los_Angeles", lastDataDay: "2026-11-27" });
    const [usedKey] = await db.select().from(businessSourceKeys).where(eq(businessSourceKeys.id, key.id));
    expect(usedKey!.lastUsedAt?.toISOString()).toBe(NOW.toISOString());
    const activity = await db.select().from(activityLog).where(eq(activityLog.entityId, apple.id));
    const ingested = activity.find((row) => row.action === "business_finance.device_ingested");
    expect(ingested).toMatchObject({ actorType: "system", actorId: "business-finance-device" });
    expect(ingested!.details).toMatchObject({ sourceId: apple.id, batchKey: "dev:1", keyFingerprint: key.fingerprint });
    expect(JSON.stringify(activity.map((row) => row.details))).not.toContain("Ornek kampanya");
    // D1: this first batch started after Apple's 88 days (from 2026-08-31 in Los Angeles), so it opened the re-read there;
    // the row names the last skipped day too (decision 6).
    expect(activity.filter((row) => row.action === "business_finance.resend_requested").map((row) => [row.actorType, row.actorId, row.details]))
      .toEqual([["system", "business-finance-device", { sourceId: apple.id, from: "2026-08-31", to: "2026-11-25" }]]);
    expect(source!.resendFrom).toBe("2026-08-31");
    expect(publications).toHaveLength(2);

    expect(await refusal(ingest(apple, appleBatch("dev:2", "USD"), device))).toMatchObject({ code: "currency_changed", status: 409 });
    expect(await refusal(ingest(apple, appleBatch("dev:3", "EUR", "Europe/Istanbul"), device))).toMatchObject({ code: "timezone_changed", status: 409 });
  });

  it("accepts nothing while Finance is off or the source is archived", async () => {
    const { adapty, company } = await seed();
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.id));
    expect(await refusal(ingest(adapty, adaptyBatch("pull:a:1")))).toMatchObject({ code: "business_finance_disabled", status: 409 });
    await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.id));
    await db.update(businessDataSources).set({ archivedAt: NOW }).where(eq(businessDataSources.id, adapty.id));
    expect(await refusal(ingest(adapty, adaptyBatch("pull:a:2")))).toMatchObject({ code: "source_not_accepting", status: 409 });
    expect(await ledgerOf(adapty.id)).toHaveLength(0);
  });

  it("accepts Apple tap installs from a device and refuses them from Adapty (§6.6.3)", async () => {
    const { apple, adapty, key } = await seed();
    const batch = appleBatch("dev:taps", "USD", "UTC");
    batch.measures.push({ day: "2026-11-26", metric: "ad_tap_installs", value: "9", campaignExternalId: "1001", country: "TR" });
    const { result } = await ingest(apple, batch, { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint });
    expect(result.measures.inserted).toBe(3);
    expect((await measuresOf(apple.id)).find((row) => row.metric === "ad_tap_installs"))
      .toMatchObject({ day: "2026-11-26", value: "9.0000000", country: "TR", sourceKeyId: key.id });
    const adaptyTaps = adaptyBatch("pull:taps", (edit) => { edit.measures.push({ day: "2026-11-27", metric: "ad_tap_installs", value: "1" }); });
    expect(await refusal(ingest(adapty, adaptyTaps))).toMatchObject({ code: "source_scope", status: 403, details: { lists: ["measures"] } });
  });

  it("moves a device's re-read cursor past each covering chunk, ends it at the device's yesterday and leaves a pull's cursor alone", async () => {
    const { apple, adapty, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    const chunk = (batchKey: string, from: string, to: string, providerTimeZone = "UTC"): NormalizedBusinessBatch => ({
      batchKey, window: { from, to }, currency: "USD", providerTimeZone,
      ledger: [{ day: from, category: "ad_spend", amountCents: "100.0000000", campaignExternalId: "1001", country: "TR" }],
      measures: [], campaigns: [], cohorts: [],
    });
    const cursor = async (id: string) =>
      (await db.select({ resendFrom: businessDataSources.resendFrom }).from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!.resendFrom;
    // The owner asked for a re-read from 2026-10-20 (POST /sources/:id/resend); the device already holds data up to yesterday.
    await db.update(businessDataSources).set({ resendFrom: "2026-10-20", lastDataDay: "2026-11-27" }).where(eq(businessDataSources.id, apple.id));
    // A window that ends before the cursor or starts after it (the regular 7-day push) leaves it.
    await ingest(apple, chunk("dev:old", "2026-10-01", "2026-10-19"), device);
    await ingest(apple, chunk("dev:recent", "2026-11-21", "2026-11-27"), device);
    expect(await cursor(apple.id)).toBe("2026-10-20");
    // A covering chunk that ends before the device's yesterday (UTC: 2026-11-27) moves the cursor to the day after it.
    await ingest(apple, chunk("dev:1", "2026-10-20", "2026-11-19"), device);
    expect(await cursor(apple.id)).toBe("2026-11-20");
    // The covering chunk that reaches the device's yesterday ends the re-read.
    await ingest(apple, chunk("dev:2", "2026-11-20", "2026-11-27"), device);
    expect(await cursor(apple.id)).toBeNull();
    // Yesterday is the report days' zone: at 04:00 UTC it is still 2026-11-27 in Los Angeles, so a chunk ending 2026-11-26 ends it.
    await db.update(businessDataSources).set({ providerTimeZone: null, resendFrom: "2026-11-20" }).where(eq(businessDataSources.id, apple.id));
    await ingest(apple, chunk("dev:3", "2026-11-20", "2026-11-26", "America/Los_Angeles"), device);
    expect(await cursor(apple.id)).toBeNull();

    // A pull keeps its own cursor (its outcome write stores it, §8.4): a covering pull batch leaves `resend_from` alone.
    await db.update(businessDataSources).set({ resendFrom: "2026-11-22" }).where(eq(businessDataSources.id, adapty.id));
    await ingest(adapty, adaptyBatch("pull:a:1"));
    expect(await cursor(adapty.id)).toBe("2026-11-22");
  });

  /**
   * A device re-read through the batch writer, with the kit's push modelled by `kitWindows`. The device holds an earlier
   * value (100) for every day from 2026-09-01 to its yesterday (2026-11-27, UTC) when the owner asks for a re-read from
   * 2026-09-20; each re-read chunk carries the corrected value (150) for every day of its window. The first run's middle
   * chunk is refused (a repeated row, 422) and the kit ends that run there. After every chunk, every day from the asked
   * day up to the cursor holds the corrected value: the cursor never passes a day that was not sent again.
   */
  async function deviceReRead(order: ChunkOrder) {
    const { apple, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    const asked = "2026-09-20";
    const yesterday = "2026-11-27";
    const chunk = (batchKey: string, window: DayWindow, amountCents: string, refused = false): NormalizedBusinessBatch => {
      const ledger: NormalizedBusinessBatch["ledger"] = [];
      for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
        ledger.push({ day, category: "ad_spend", amountCents, campaignExternalId: "1001", country: "TR" });
      }
      if (refused) ledger.push({ ...ledger[0]! });
      return { batchKey, window, currency: "USD", providerTimeZone: "UTC", ledger, measures: [], campaigns: [], cohorts: [] };
    };
    const state = async () => {
      const [source] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, apple.id));
      const ledger = await ledgerOf(apple.id);
      const corrected = new Set(ledger.filter((entry) => entry.amountCents === "150.0000000").map((entry) => entry.day));
      return { cursor: source!.resendFrom, ledger, corrected };
    };
    const notReReadBefore = (end: string, corrected: Set<string>) => {
      const missing: string[] = [];
      for (let day = asked; day < end; day = addDays(day, 1)) if (!corrected.has(day)) missing.push(day);
      return missing;
    };
    for (const window of [{ from: "2026-09-01", to: "2026-10-01" }, { from: "2026-10-02", to: "2026-11-01" }, { from: "2026-11-02", to: yesterday }]) {
      await ingest(apple, chunk(`dev:before:${window.from}`, window, "100.0000000"), device);
    }
    await db.update(businessDataSources).set({ resendFrom: asked }).where(eq(businessDataSources.id, apple.id));

    const cursors: Array<string | null> = [];
    const refusedWindows: DayWindow[] = [];
    let runs = 0;
    for (let resumeFromDay = (await state()).cursor; resumeFromDay !== null && runs < 6; resumeFromDay = (await state()).cursor) {
      runs++;
      for (const [index, window] of kitWindows(resumeFromDay, yesterday, order).entries()) {
        const refused = runs === 1 && index === 1;
        const batch = chunk(`dev:${order}:${runs}:${index}`, window, "150.0000000", refused);
        if (refused) {
          expect(await refusal(ingest(apple, batch, device))).toMatchObject({ code: "ingest_rows_invalid", status: 422 });
          refusedWindows.push(window);
        } else {
          await ingest(apple, batch, device);
        }
        const after = await state();
        expect(notReReadBefore(after.cursor ?? addDays(yesterday, 1), after.corrected), `after ${window.from}…${window.to}`).toEqual([]);
        cursors.push(after.cursor);
        if (refused) {
          // Nothing of the refused chunk was written.
          expect(after.ledger.filter((entry) => entry.day >= window.from && entry.day <= window.to && entry.amountCents !== "100.0000000")).toEqual([]);
          break;
        }
      }
    }
    // No day is lost: the cursor is cleared, every day from the asked day to yesterday holds the corrected value, the
    // days before the asked day keep theirs and no day has a second row.
    const end = await state();
    expect(end.cursor).toBeNull();
    expect(notReReadBefore(addDays(yesterday, 1), end.corrected)).toEqual([]);
    expect(end.ledger).toHaveLength(dayDiff(yesterday, "2026-09-01") + 1);
    expect(end.ledger.filter((entry) => entry.day < asked).map((entry) => entry.amountCents)).toEqual(Array(19).fill("100.0000000"));
    return { runs, cursors, refusedWindows };
  }

  it("re-reads oldest-first device chunks after a refused middle chunk without losing a day", async () => {
    const { runs, cursors, refusedWindows } = await deviceReRead("oldest_first");
    expect(refusedWindows).toEqual([{ from: "2026-10-21", to: "2026-11-20" }]);
    // Run 1: the first chunk moves the cursor to the day after it, the refused chunk leaves it; run 2 resumes there.
    expect(cursors).toEqual(["2026-10-21", "2026-10-21", "2026-11-21", null]);
    expect(runs).toBe(2);
  });

  it("re-reads newest-first device chunks after a refused middle chunk without losing a day", async () => {
    const { runs, cursors, refusedWindows } = await deviceReRead("newest_first");
    expect(refusedWindows).toEqual([{ from: "2026-09-27", to: "2026-10-27" }]);
    // A chunk that starts after the cursor never moves it, though its days were written: the refused chunk's days lie
    // between. Each later run moves the cursor past its oldest chunk and sends the newer days again (four runs in all).
    expect(cursors).toEqual([
      "2026-09-20", "2026-09-20",
      "2026-09-20", "2026-09-20", "2026-09-27",
      "2026-09-27", "2026-10-28",
      null,
    ]);
    expect(runs).toBe(4);
  });

  it("treats a device cursor older than Apple's 88 days as yesterday − 87 in the report days' zone, and leaves a pull's", async () => {
    const { apple, adapty, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    const chunk = (batchKey: string, from: string, to: string, providerTimeZone = "UTC"): NormalizedBusinessBatch => ({
      batchKey, window: { from, to }, currency: "USD", providerTimeZone,
      ledger: [{ day: from, category: "ad_spend", amountCents: "100.0000000", campaignExternalId: "1001", country: "TR" }],
      measures: [], campaigns: [], cohorts: [],
    });
    const cursor = async (id: string) =>
      (await db.select({ resendFrom: businessDataSources.resendFrom }).from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!.resendFrom;
    // The owner asked for a re-read from 2026-08-01 and the device stayed offline. At 04:00 UTC on 2026-11-28 its
    // yesterday is 2026-11-27, so Apple's oldest day is 2026-09-01: the days before it can never come.
    await db.update(businessDataSources).set({ resendFrom: "2026-08-01", lastDataDay: "2026-07-31" }).where(eq(businessDataSources.id, apple.id));
    // A chunk that starts after the oldest day leaves the cursor: 2026-09-01 can still come.
    await ingest(apple, chunk("dev:late", "2026-09-02", "2026-10-02"), device);
    expect(await cursor(apple.id)).toBe("2026-08-01");
    // A chunk from the oldest day moves it to the day after the chunk.
    await ingest(apple, chunk("dev:oldest", "2026-09-01", "2026-10-01"), device);
    expect(await cursor(apple.id)).toBe("2026-10-02");
    // In the report days' zone: at 04:00 UTC it is still 2026-11-27 in Los Angeles, so the oldest day is 2026-08-31.
    await db.update(businessDataSources).set({ providerTimeZone: null, resendFrom: "2026-08-01" }).where(eq(businessDataSources.id, apple.id));
    await ingest(apple, chunk("dev:la-late", "2026-09-01", "2026-09-30", "America/Los_Angeles"), device);
    expect(await cursor(apple.id)).toBe("2026-08-01");
    await ingest(apple, chunk("dev:la-oldest", "2026-08-31", "2026-09-30", "America/Los_Angeles"), device);
    expect(await cursor(apple.id)).toBe("2026-10-01");

    // The batch writer never moves a pull's cursor, however old (the pull's outcome write owns it, §8.4).
    await db.update(businessDataSources).set({ resendFrom: "2026-08-01" }).where(eq(businessDataSources.id, adapty.id));
    await ingest(adapty, adaptyBatch("pull:a:old"));
    expect(await cursor(adapty.id)).toBe("2026-08-01");
  });

  it("opens a device's re-read cursor at the first owed day a window skips (D1), and never for a pull", async () => {
    const { apple, adapty, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    const chunk = (batchKey: string, from: string, to: string): NormalizedBusinessBatch => ({
      batchKey, window: { from, to }, currency: "USD", providerTimeZone: "UTC",
      ledger: [{ day: from, category: "ad_spend", amountCents: "100.0000000", campaignExternalId: "1001", country: "TR" }],
      measures: [], campaigns: [], cohorts: [],
    });
    const state = async (id: string) => (await db
      .select({ resendFrom: businessDataSources.resendFrom, lastDataDay: businessDataSources.lastDataDay })
      .from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
    const reset = (values: Partial<typeof businessDataSources.$inferInsert>) =>
      db.update(businessDataSources).set(values).where(eq(businessDataSources.id, apple.id));
    // Before any data the device owes Apple's 88 days (at 04:00 UTC on 11-28: from 2026-09-01). A first chunk that
    // starts later opens the cursor there; the oldest-first chunks that follow move it on and end it.
    await ingest(apple, chunk("dev:first", "2026-11-21", "2026-11-27"), device);
    expect(await state(apple.id)).toEqual({ resendFrom: "2026-09-01", lastDataDay: "2026-11-27" });
    await ingest(apple, chunk("dev:floor", "2026-09-01", "2026-10-01"), device);
    expect(await state(apple.id)).toEqual({ resendFrom: "2026-10-02", lastDataDay: "2026-11-27" });
    await ingest(apple, chunk("dev:middle", "2026-10-02", "2026-11-01"), device);
    expect((await state(apple.id)).resendFrom).toBe("2026-11-02");
    await ingest(apple, chunk("dev:rest", "2026-11-02", "2026-11-27"), device);
    expect((await state(apple.id)).resendFrom).toBeNull();
    // An outage after 2026-11-10 sent newest first: the newer chunk opens the cursor at 2026-11-11, so the older days
    // are not skipped although last_data_day moved to yesterday.
    await reset({ resendFrom: null, lastDataDay: "2026-11-10" });
    await ingest(apple, chunk("dev:newest", "2026-11-20", "2026-11-27"), device);
    expect(await state(apple.id)).toEqual({ resendFrom: "2026-11-11", lastDataDay: "2026-11-27" });
    await ingest(apple, chunk("dev:older", "2026-11-11", "2026-11-19"), device);
    expect((await state(apple.id)).resendFrom).toBe("2026-11-20");
    await ingest(apple, chunk("dev:again", "2026-11-20", "2026-11-27"), device);
    expect((await state(apple.id)).resendFrom).toBeNull();
    // A window that starts at the owed day opens nothing; an earlier cursor (the owner's day) is kept.
    await reset({ resendFrom: null, lastDataDay: "2026-11-10" });
    await ingest(apple, chunk("dev:owed", "2026-11-11", "2026-11-26"), device);
    expect(await state(apple.id)).toEqual({ resendFrom: null, lastDataDay: "2026-11-26" });
    await reset({ resendFrom: "2026-09-05", lastDataDay: "2026-11-10" });
    await ingest(apple, chunk("dev:kept", "2026-11-20", "2026-11-27"), device);
    expect((await state(apple.id)).resendFrom).toBe("2026-09-05");
    // A last day older than Apple's 88 days owes from the floor only (older days can never come).
    await reset({ resendFrom: null, lastDataDay: "2026-06-30" });
    await ingest(apple, chunk("dev:late", "2026-09-02", "2026-10-02"), device);
    expect((await state(apple.id)).resendFrom).toBe("2026-09-01");
    // Each opening is logged like a request (system, an id and days: the first and the last skipped day), so the card's
    // re-send progress starts there and its coverage leaves out the skipped days until they come (decision 6).
    const opened = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, apple.id), eq(activityLog.action, "business_finance.resend_requested")))
      .orderBy(asc(activityLog.createdAt));
    expect(opened.map((row) => [row.actorType, row.actorId, row.details])).toEqual([["2026-09-01", "2026-11-20"], ["2026-11-11", "2026-11-19"], ["2026-09-01", "2026-09-01"]]
      .map(([from, to]) => ["system", "business-finance-device", { sourceId: apple.id, from, to }]));

    // A pull batch never opens it: the pull plans an outage's days itself (§8.4, `pullOutageGapFrom`).
    await db.update(businessDataSources).set({ lastDataDay: "2026-11-01" }).where(eq(businessDataSources.id, adapty.id));
    await ingest(adapty, adaptyBatch("pull:a:gap"));
    expect(await state(adapty.id)).toEqual({ resendFrom: null, lastDataDay: "2026-11-27" });
  });

  it("clears a device source's read_failed warning when a batch is accepted (D3), and leaves a pull's status alone", async () => {
    const { apple, adapty, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    const status = async (id: string) => (await db
      .select({ connectionStatus: businessDataSources.connectionStatus, statusCode: businessDataSources.statusCode, lastError: businessDataSources.lastError })
      .from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
    // A failed read of a working key (§9.5) left a warning on the connected source; an accepted batch shows the read works.
    await db.update(businessDataSources).set({ statusCode: "read_failed", lastError: BUSINESS_SOURCE_ERROR_MESSAGES.read_failed })
      .where(eq(businessDataSources.id, apple.id));
    await ingest(apple, appleBatch("dev:read", "USD", "UTC"), device);
    expect(await status(apple.id)).toEqual({ connectionStatus: "connected", statusCode: null, lastError: null });
    // The pull's outcome write owns a pulled source's status: the batch writer leaves it.
    await db.update(businessDataSources).set({ statusCode: "provider_unavailable", lastError: BUSINESS_SOURCE_ERROR_MESSAGES.provider_unavailable })
      .where(eq(businessDataSources.id, adapty.id));
    await ingest(adapty, adaptyBatch("pull:a:status"));
    expect(await status(adapty.id)).toEqual({ connectionStatus: "connected", statusCode: "provider_unavailable", lastError: BUSINESS_SOURCE_ERROR_MESSAGES.provider_unavailable });
  });

  /** The signed request's result as `device-auth.ts` hands it to the device routes (the key and source of `seed`). */
  function deviceAuth(seeded: Awaited<ReturnType<typeof seed>>): BusinessDeviceAuthResult {
    const { company, apple, key } = seeded;
    return {
      companyId: company.id,
      route: "ingest",
      key: {
        id: key.id, companyId: company.id, sourceId: apple.id, setupId: null, publicKeySpki: key.publicKeySpki,
        fingerprint: key.fingerprint, state: "active", revokedAt: null, revokedReason: null, replacedByKeyId: null,
      },
      source: { id: apple.id, companyId: company.id, mode: "device_push", archivedAt: null, moduleEnabled: true },
      rotateRepeat: false,
      rawBody: Buffer.alloc(0),
    };
  }

  it("takes a device batch over the old 5,000-row and 20,000-measure caps through the device path (review1a #3)", async () => {
    const seeded = await seed();
    const window = { from: "2026-10-28", to: "2026-11-27" };
    const rows: BusinessDeviceIngestBody["rows"] = [];
    // 31 days × 162 campaigns: 5,022 rows (about 0.6 MB as JSON), each with four measures (20,088).
    for (let day = window.from; day <= window.to; day = addDays(day, 1)) {
      for (let campaign = 0; campaign < 162; campaign++) {
        rows.push({ day, campaignId: String(1_600_000_000 + campaign), country: "US", spend: "1.25", impressions: 40, taps: 3, installs: 2, tapInstalls: 1 });
      }
    }
    const body: BusinessDeviceIngestBody = { batchKey: randomUUID(), window, currency: "USD", accountTimeZone: "UTC", rows, campaigns: [] };
    const answer = await ingestDeviceBatch(db, { auth: deviceAuth(seeded), body, now: NOW });
    expect(answer.window).toStrictEqual(window);
    expect(answer.ledger).toMatchObject({ inserted: 5_022 });
    expect(answer.measures).toMatchObject({ inserted: 20_088 });
    expect(answer.campaigns).toEqual({ inserted: 162, updated: 0 });
    // D1 on the device path: the first batch started after the 88-day floor, so the device resumes from it.
    expect(answer.resumeFromDay).toBe("2026-09-01");
    expect((await ledgerOf(seeded.apple.id)).length).toBe(5_022);
  });

  it("refuses more rows than a device batch may carry with a coded 422 and shows the source as Hata (review1a #3)", async () => {
    const seeded = await seed();
    const row = { day: "2026-11-27", campaignId: "1", country: null, spend: "0", taps: 1, installs: 0 };
    const rows = Array.from({ length: BUSINESS_INGEST_LIMITS.deviceRows + 1 }, () => row);
    const body: BusinessDeviceIngestBody = {
      batchKey: randomUUID(), window: { from: "2026-11-21", to: "2026-11-27" }, currency: "USD", accountTimeZone: "UTC", rows, campaigns: [],
    };
    // The device mapping refuses it before anything is written, with the code (never a 400 without one).
    const mapped = await refusal(Promise.resolve().then(() => deviceIngestBatch(body, NOW)));
    expect(mapped).toMatchObject({
      code: "ingest_rows_invalid", status: 422,
      details: { code: "ingest_rows_invalid", invalid: [{ list: "rows", index: null, reason: "too_many_rows" }], invalidCount: 1 },
    });
    const refused = await refusal(ingestDeviceBatch(db, { auth: deviceAuth(seeded), body, now: NOW }));
    expect(refused).toMatchObject({ code: "ingest_rows_invalid", status: 422 });
    const [source] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, seeded.apple.id));
    expect(source).toMatchObject({ connectionStatus: "error", statusCode: "bad_request", lastError: BUSINESS_SOURCE_ERROR_MESSAGES.bad_request, lastDataDay: null });
    expect(await ledgerOf(seeded.apple.id)).toHaveLength(0);
    const errors = await db.select().from(activityLog).where(and(eq(activityLog.entityId, seeded.apple.id), eq(activityLog.action, "business_finance.source_error")));
    expect(errors.map((entry) => [entry.actorId, entry.details])).toEqual([["business-finance-device", { sourceId: seeded.apple.id, code: "bad_request" }]]);
    // The batch writer's own limits: a device batch may carry `deviceRows` ad_spend rows and four measures a row.
    const measure = (index: number) => ({ day: "2026-11-27", metric: "ad_taps" as const, value: "1", campaignExternalId: String(index) });
    const tooManyMeasures = await refusal(ingest(seeded.apple, {
      batchKey: "dev:measures", window: { from: "2026-11-21", to: "2026-11-27" }, currency: "USD", providerTimeZone: "UTC",
      ledger: [], measures: Array.from({ length: BUSINESS_INGEST_LIMITS.deviceRows * 4 + 1 }, (_, index) => measure(index)),
      campaigns: [], cohorts: [],
    }, { kind: "device", keyId: seeded.key.id, keyFingerprint: seeded.key.fingerprint }));
    expect(tooManyMeasures).toMatchObject({
      code: "ingest_rows_invalid", status: 422, details: { invalid: [{ list: "measures", index: null, reason: "too_many_rows" }] },
    });
  });

  it("takes up to 5,000 campaigns in a device batch and refuses more with a coded 422 (review1a decision 4)", async () => {
    const seeded = await seed();
    const named = (count: number) => Array.from({ length: count }, (_, index) => ({ campaignId: String(1_500_000_000 + index), name: `Ornek kampanya ${index}` }));
    const window = { from: "2026-11-21", to: "2026-11-27" };
    // More campaigns than the old cap of 500 go through the device path and the batch writer.
    const body: BusinessDeviceIngestBody = { batchKey: randomUUID(), window, currency: "USD", accountTimeZone: "UTC", rows: [], campaigns: named(600) };
    expect((await ingestDeviceBatch(db, { auth: deviceAuth(seeded), body, now: NOW })).campaigns).toEqual({ inserted: 600, updated: 0 });
    // Exactly 5,000 pass the device mapping and the batch writer's plan.
    const most = deviceIngestBatch({ ...body, campaigns: named(BUSINESS_INGEST_LIMITS.campaignRows) }, NOW);
    expect(planBatch(seeded.apple, businessSourceProvision("apple_ads")!, most, NOW).campaigns).toHaveLength(5_000);
    // One more is refused with the code (never a 400 without one) before anything is written, and the source shows Hata.
    const tooMany: BusinessDeviceIngestBody = { ...body, batchKey: randomUUID(), campaigns: named(BUSINESS_INGEST_LIMITS.campaignRows + 1) };
    expect(await refusal(Promise.resolve().then(() => deviceIngestBatch(tooMany, NOW)))).toMatchObject({
      code: "ingest_rows_invalid", status: 422, details: { invalid: [{ list: "campaigns", index: null, reason: "too_many_rows" }], invalidCount: 1 },
    });
    expect(await refusal(ingestDeviceBatch(db, { auth: deviceAuth(seeded), body: tooMany, now: NOW }))).toMatchObject({ code: "ingest_rows_invalid", status: 422 });
    const [source] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, seeded.apple.id));
    expect(source).toMatchObject({ connectionStatus: "error", statusCode: "bad_request" });
    expect(await db.select().from(businessCampaigns).where(eq(businessCampaigns.sourceId, seeded.apple.id))).toHaveLength(600);
    // The batch writer's own cap is the same 5,000 (campaigns named only in rows count too).
    const plan = await refusal(ingest(seeded.apple, {
      batchKey: "dev:campaigns", window, currency: "USD", providerTimeZone: "UTC", ledger: [], measures: [], cohorts: [],
      campaigns: named(BUSINESS_INGEST_LIMITS.campaignRows + 1).map((campaign) => ({ externalId: campaign.campaignId, name: campaign.name })),
    }, { kind: "device", keyId: seeded.key.id, keyFingerprint: seeded.key.fingerprint }));
    expect(plan).toMatchObject({ code: "ingest_rows_invalid", status: 422, details: { invalid: [{ list: "campaigns", index: null, reason: "too_many_rows" }] } });
  });

  it("leaves the days a device batch skipped out of the card's coverage until the device sends them (review 1a decision 6)", async () => {
    const { apple, company, key } = await seed();
    const device: BusinessIngestWriter = { kind: "device", keyId: key.id, keyFingerprint: key.fingerprint };
    // One ad_spend row on every day of the window: a day the device sent holds a row.
    const daily = (batchKey: string, from: string, to: string): NormalizedBusinessBatch => {
      const ledger: NormalizedBusinessBatch["ledger"] = [];
      for (let day = from; day <= to; day = addDays(day, 1)) ledger.push({ day, category: "ad_spend", amountCents: "100.0000000", campaignExternalId: "1001", country: "TR" });
      return { batchKey, window: { from, to }, currency: "USD", providerTimeZone: "UTC", ledger, measures: [], campaigns: [], cohorts: [] };
    };
    const card = async () => {
      const [row] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, apple.id));
      return buildSourceView(db, company.id, row!, { settings: null, month: "2026-11", now: NOW });
    };
    const novemberDays = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => `2026-11-${String(from + index).padStart(2, "0")}`);
    // Data through 2026-11-10, then an outage; the device sends the newest days first, so the batch skips 11-11..11-19.
    await db.update(businessDataSources).set({ lastDataDay: "2026-10-31" }).where(eq(businessDataSources.id, apple.id));
    await ingest(apple, daily("dev:early", "2026-11-01", "2026-11-10"), device);
    await ingest(apple, daily("dev:newest", "2026-11-20", "2026-11-27"), device);
    const waiting = await card();
    expect(waiting.resend).toMatchObject({ from: "2026-11-11" });
    expect(waiting.coverage).toEqual({ daysSoFar: 27, daysWithData: 18, missingDays: novemberDays(11, 19) });
    // The skipped days come: they count again, while the re-send runs on to yesterday.
    await ingest(apple, daily("dev:older", "2026-11-11", "2026-11-19"), device);
    const sent = await card();
    expect(sent.resend).toMatchObject({ from: "2026-11-11" });
    expect(sent.coverage).toEqual({ daysSoFar: 27, daysWithData: 27, missingDays: [] });
  });
});

describe("device re-read cursor (doc §6.6.8) for any chunking, order and refusal", () => {
  it("never passes a day that was not sent again, never moves back and always ends", () => {
    // mulberry32 with a fixed seed: the scenarios are the same on every run.
    let state = 0x2026_1128;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
    };
    const problems: string[] = [];
    for (let scenario = 0; scenario < 300 && problems.length === 0; scenario++) {
      let yesterday = addDays("2026-11-27", Math.floor(random() * 60));
      // Up to 120 days back, so some re-reads start before Apple's 88 days.
      const asked = addDays(yesterday, -Math.floor(random() * 121));
      const sent = new Set<string>();
      let cursor: string | null = asked;
      for (let runs = 1; cursor !== null && problems.length === 0; runs++) {
        if (runs > 60) {
          problems.push(`scenario ${scenario}: not done after 60 runs (cursor ${cursor})`);
          break;
        }
        // The next run is the next day's push or a retry on the same day.
        if (random() < 0.5) yesterday = addDays(yesterday, 1);
        // The kit's days (§9.8) in chunks of 2 to 31 days (Apple refuses one-day reports), in any order.
        const start = later(earlier(cursor, addDays(yesterday, -6)), addDays(yesterday, -87));
        const windows: DayWindow[] = [];
        for (let from = start; from <= yesterday;) {
          const left = dayDiff(yesterday, from) + 1;
          let size = Math.min(left, 2 + Math.floor(random() * 30));
          if (left - size === 1) size = left <= 31 ? left : size - 1;
          windows.push({ from, to: addDays(from, size - 1) });
          from = addDays(from, size);
        }
        const order = random();
        if (order < 1 / 3) windows.reverse();
        else if (order < 2 / 3) {
          for (let index = windows.length - 1; index > 0; index--) {
            const other = Math.floor(random() * (index + 1));
            [windows[index], windows[other]] = [windows[other]!, windows[index]!];
          }
        }
        const endsRunAtRefusal = random() < 0.5;
        for (const window of windows) {
          const refused = random() < 0.2;
          const before: string | null = cursor;
          if (!refused) {
            for (let day = window.from; day <= window.to; day = addDays(day, 1)) sent.add(day);
            cursor = nextDeviceResendFrom(cursor, window, yesterday);
          }
          if (before !== null && cursor !== null && cursor < before) problems.push(`scenario ${scenario}: cursor moved back to ${cursor}`);
          for (let day = later(asked, addDays(yesterday, -87)); day < (cursor ?? addDays(yesterday, 1)); day = addDays(day, 1)) {
            if (!sent.has(day)) {
              problems.push(`scenario ${scenario}: cursor ${cursor} passed ${day}, which was not sent again`);
              break;
            }
          }
          if (cursor === null || (refused && endsRunAtRefusal)) break;
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("names the first owed day a window skips: after the last data, or the 88-day floor before any (D1)", () => {
    const yesterday = "2026-11-27"; // floor 2026-09-01
    expect(deviceOwedDayBefore(null, { from: "2026-11-21", to: yesterday }, yesterday)).toBe("2026-09-01");
    expect(deviceOwedDayBefore(null, { from: "2026-09-01", to: "2026-10-01" }, yesterday)).toBeNull();
    expect(deviceOwedDayBefore("2026-11-10", { from: "2026-11-20", to: yesterday }, yesterday)).toBe("2026-11-11");
    expect(deviceOwedDayBefore("2026-11-10", { from: "2026-11-11", to: yesterday }, yesterday)).toBeNull();
    // The regular 7-day push starts before the owed day; a re-read chunk ends before it.
    expect(deviceOwedDayBefore("2026-11-26", { from: "2026-11-21", to: yesterday }, yesterday)).toBeNull();
    expect(deviceOwedDayBefore("2026-11-27", { from: "2026-10-01", to: "2026-10-31" }, yesterday)).toBeNull();
    // Never before the floor; nothing is owed after yesterday.
    expect(deviceOwedDayBefore("2026-06-30", { from: "2026-09-02", to: "2026-10-02" }, yesterday)).toBe("2026-09-01");
    expect(deviceOwedDayBefore("2026-06-30", { from: "2026-09-01", to: "2026-10-01" }, yesterday)).toBeNull();
    expect(deviceOwedDayBefore(yesterday, { from: "2026-11-28", to: "2026-11-29" }, yesterday)).toBeNull();
  });

  it("re-sends every day of an outage or a first history the device skipped (D1), for any chunking, order and refusal", () => {
    // mulberry32 with a fixed seed: the scenarios are the same on every run.
    let state = 0x2026_1129;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
    };
    const floorOf = (day: string) => addDays(day, -87);
    /** §9.8 `resumeFromDay`: the earlier of the cursor and the day after the last data, else the floor; never before it. */
    const resumeFrom = (cursor: string | null, lastDataDay: string | null, yesterday: string) => {
      let resume = cursor;
      const afterLast = lastDataDay === null ? null : addDays(lastDataDay, 1);
      if (afterLast !== null && (resume === null || afterLast < resume)) resume = afterLast;
      return resume === null || resume < floorOf(yesterday) ? floorOf(yesterday) : resume;
    };
    const problems: string[] = [];
    for (let scenario = 0; scenario < 300 && problems.length === 0; scenario++) {
      let yesterday = addDays("2026-11-27", Math.floor(random() * 60));
      // A new source (no data: it owes Apple's 88 days) or one offline for up to 120 days.
      let lastDataDay: string | null = random() < 0.25 ? null : addDays(yesterday, -1 - Math.floor(random() * 120));
      let cursor: string | null = null;
      const owedFrom = later(lastDataDay === null ? floorOf(yesterday) : addDays(lastDataDay, 1), floorOf(yesterday));
      const sent = new Set<string>();
      for (let runs = 1; problems.length === 0; runs++) {
        if (runs > 60) {
          problems.push(`scenario ${scenario}: not done after 60 runs (cursor ${cursor}, last ${lastDataDay})`);
          break;
        }
        if (random() < 0.5) yesterday = addDays(yesterday, 1);
        // Done: nothing is owed any more (the next push only re-sends the regular 7 days).
        if (resumeFrom(cursor, lastDataDay, yesterday) > yesterday) break;
        // The kit's days (§9.8) in chunks of 2 to 31 days (Apple refuses one-day reports), in any order.
        const start = later(earlier(resumeFrom(cursor, lastDataDay, yesterday), addDays(yesterday, -6)), floorOf(yesterday));
        const windows: DayWindow[] = [];
        for (let from = start; from <= yesterday;) {
          const left = dayDiff(yesterday, from) + 1;
          let size = Math.min(left, 2 + Math.floor(random() * 30));
          if (left - size === 1) size = left <= 31 ? left : size - 1;
          windows.push({ from, to: addDays(from, size - 1) });
          from = addDays(from, size);
        }
        const order = random();
        if (order < 1 / 3) windows.reverse();
        else if (order < 2 / 3) {
          for (let index = windows.length - 1; index > 0; index--) {
            const other = Math.floor(random() * (index + 1));
            [windows[index], windows[other]] = [windows[other]!, windows[index]!];
          }
        }
        const endsRunAtRefusal = random() < 0.5;
        for (const window of windows) {
          const refused = random() < 0.2;
          if (!refused) {
            for (let day = window.from; day <= window.to; day = addDays(day, 1)) sent.add(day);
            // The batch writer's bookkeeping for an accepted device batch (`nextResendFromAfter`).
            const owed = deviceOwedDayBefore(lastDataDay, window, yesterday);
            const opened = owed !== null && (cursor === null || owed < cursor) ? owed : cursor;
            cursor = nextDeviceResendFrom(opened, window, yesterday);
            lastDataDay = lastDataDay === null || window.to > lastDataDay ? window.to : lastDataDay;
          }
          // Every day the server counts as held (from the first owed day that can still come up to the resume day) was sent.
          const resume = resumeFrom(cursor, lastDataDay, yesterday);
          for (let day = later(owedFrom, floorOf(yesterday)); day < resume; day = addDays(day, 1)) {
            if (!sent.has(day)) {
              problems.push(`scenario ${scenario}: day ${day} counts as held (resume ${resume}) but was never sent`);
              break;
            }
          }
          if (problems.length > 0 || (refused && endsRunAtRefusal)) break;
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
