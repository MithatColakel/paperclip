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
  businessMonthCloses,
  businessSourceKeys,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { addDays, type BusinessIngestWriter, type NormalizedBusinessBatch } from "@paperclipai/shared";
import type { ActivityPublication } from "../services/activity-log.js";
import { updateBusinessArea } from "../services/business-finance/areas.js";
import { updateBusinessCampaign } from "../services/business-finance/campaigns.js";
import { setBusinessFxRates } from "../services/business-finance/fx.js";
import { ingestBusinessBatch, lockBusinessSourceForIngest } from "../services/business-finance/ingest.js";
import { BUSINESS_MONTH_REOPEN_VOID_REASON, closeBusinessMonth, reopenBusinessMonth } from "../services/business-finance/month-close.js";
import { lockBusinessMonths } from "../services/business-finance/month-locks.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 3): closed months for every writer of ledger rows (doc/business-finance.md §6.6.6 step 6, §3.5,
 * §6.5): a device batch and an Adapty re-pull into a closed month book prior-period adjustments in the first open month
 * (a changed value, a dropped key, a new key held by a zero row), counted `adjusted`, without touching the month; an
 * exchange rate typed for a closed day books a USD adjustment; a reopen folds every adjustment back into its row so a
 * later re-send counts nothing twice. And the lock order: a close waits for a writer in flight (the month lock), and
 * `PATCH /areas` takes the batch writer's source locks before the area row, so it never deadlocks a batch that writes
 * spend into that area. Synthetic data only.
 */

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SourceRow = typeof businessDataSources.$inferSelect;

// 3 Dec 2026 07:00 in Istanbul: December is open, the last complete day is 2 Dec.
const NOW = new Date("2026-12-03T04:00:00.000Z");
const LEASE = "6b2f3c1e-0d3a-4f1b-9a51-2f8f0c4e7d10";
const OWNER = "synthetic-owner";
const C1 = "1500000101";
const C2 = "1500000102";
const support = await getEmbeddedPostgresTestSupport();
const eur = (major: number) => `${Math.round(major * 100)}.0000000`;

describe.skipIf(!support.supported)("finance closed months and lock order (postgres)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-month-locks");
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
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORM" }).returning();
    const [productA, productB] = await db.insert(projects).values([
      { companyId: company!.id, name: "Ornek uygulama A" },
      { companyId: company!.id, name: "Ornek uygulama B" },
    ]).returning();
    const [settings] = await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: NOW, enabledByUserId: OWNER }).returning();
    const [adapty, apple] = await db.insert(businessDataSources).values([
      {
        companyId: company!.id, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty", projectId: productA!.id,
        connectionStatus: "connected", nextPullAt: NOW, leaseToken: LEASE, leaseExpiresAt: new Date(NOW.getTime() + 600_000),
      },
      { companyId: company!.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads", projectId: productA!.id, connectionStatus: "connected" },
    ]).returning();
    const [key] = await db.insert(businessSourceKeys).values({
      companyId: company!.id, sourceId: apple!.id, publicKeySpki: "synthetic-public-key", fingerprint: "b".repeat(64), state: "active", activatedAt: NOW,
    }).returning();
    await db.insert(businessFxRates).values([
      { companyId: company!.id, day: "2026-11-01", currency: "EUR", usdPerUnit: "1.050000000000", enteredByUserId: OWNER },
      { companyId: company!.id, day: "2026-12-01", currency: "EUR", usdPerUnit: "1.100000000000", enteredByUserId: OWNER },
    ]);
    return { companyId: company!.id, settings: settings!, productA: productA!, productB: productB!, adapty: adapty!, apple: apple!, key: key! };
  }

  async function ingest(source: SourceRow, batch: NormalizedBusinessBatch, writer: BusinessIngestWriter) {
    const publications: ActivityPublication[] = [];
    return db.transaction(async (tx) => ingestBusinessBatch(tx as unknown as Db, publications, { companyId: source.companyId, source, writer, batch, now: NOW }));
  }
  const device = (key: { id: string; fingerprint: string }): BusinessIngestWriter => ({ kind: "device", keyId: key.id, keyFingerprint: key.fingerprint });
  const pull: BusinessIngestWriter = { kind: "pull", leaseToken: LEASE };

  /** Apple spend in EUR for 24–25 Nov: `rows` as [day, campaign, country, euros]. */
  function appleBatch(batchKey: string, rows: Array<[string, string, string, number]>): NormalizedBusinessBatch {
    return {
      batchKey,
      window: { from: "2026-11-24", to: "2026-11-25" },
      currency: "EUR",
      providerTimeZone: "UTC",
      ledger: rows.map(([day, campaign, country, euros]) => ({ day, category: "ad_spend", amountCents: eur(euros), campaignExternalId: campaign, country })),
      measures: [],
      campaigns: [{ externalId: C1, name: "Ornek kampanya 1" }, { externalId: C2, name: "Ornek kampanya 2" }],
      cohorts: [],
    };
  }
  const closeMonth = (companyId: string, month: string) =>
    db.insert(businessMonthCloses).values({ companyId, month, state: "closed", closedAt: NOW, closedByUserId: OWNER });
  const key = (sourceId: string, day: string, campaign: string, country: string) => `src:${sourceId}:l:${day}:ad_spend:${campaign}:${country}`;
  const ledger = (companyId: string) => db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.companyId, companyId)).orderBy(asc(businessLedgerEntries.dedupeKey));

  it("books a device batch's changes to a closed month as adjustments in the first open month, never touching the month", async () => {
    const { companyId, apple, key: deviceKey, productA } = await seed();
    const first = await ingest(apple, appleBatch("dev:1", [["2026-11-24", C1, "TR", 100], ["2026-11-24", C2, "US", 50], ["2026-11-25", C1, "TR", 30]]), device(deviceKey));
    expect(first.ledger).toMatchObject({ inserted: 3, adjusted: 0 });
    await closeMonth(companyId, "2026-11");
    const before = new Map((await ledger(companyId)).map((row) => [row.dedupeKey, row]));

    // 24 Nov C1 changed, 24 Nov C2 the same, 25 Nov C1 dropped, 25 Nov C2 new.
    const second = await ingest(apple, appleBatch("dev:2", [["2026-11-24", C1, "TR", 110], ["2026-11-24", C2, "US", 50], ["2026-11-25", C2, "US", 20]]), device(deviceKey));
    expect(second.ledger).toEqual({ inserted: 0, updated: 0, unchanged: 1, zeroed: 0, skippedVoided: 0, adjusted: 3 });
    const rows = await ledger(companyId);
    for (const [dedupeKey, row] of before) {
      expect(rows.find((entry) => entry.dedupeKey === dedupeKey)).toMatchObject({ amountCents: row.amountCents, usdCents: row.usdCents, revision: 1, batchKey: "dev:1" });
    }
    // The new key is held by a zero row in November, final like the closed month's rows.
    expect(rows.find((row) => row.dedupeKey === key(apple.id, "2026-11-25", C2, "US"))).toMatchObject({
      day: "2026-11-25", entryKind: "source", amountCents: "0.0000000", usdCents: "0.0000000", certainty: "final",
    });
    const [campaign1] = await db.select().from(businessCampaigns).where(and(eq(businessCampaigns.sourceId, apple.id), eq(businessCampaigns.externalId, C1)));
    const adjustments = rows.filter((row) => row.entryKind === "prior_period_adjustment");
    expect(adjustments.map((row) => [row.dedupeKey, row.amountCents])).toEqual([
      [`ppa:${key(apple.id, "2026-11-24", C1, "TR")}:r2`, eur(10)],
      [`ppa:${key(apple.id, "2026-11-25", C1, "TR")}:r2`, eur(-30)],
      [`ppa:${key(apple.id, "2026-11-25", C2, "US")}:r2`, eur(20)],
    ]);
    // Each adjustment keeps the row's currency and links, priced with its booking day's rate (1 Dec), estimated.
    expect(adjustments[0]).toMatchObject({
      day: "2026-12-01", adjustsMonth: "2026-11", category: "ad_spend", direction: "expense", currency: "EUR", fxRate: "1.100000000000",
      fxRateDay: "2026-12-01", fxEstimated: false, usdCents: "1100.0000000", certainty: "estimated", writerKind: "device", sourceId: apple.id,
      sourceKeyId: deviceKey.id, batchKey: "dev:2", projectId: productA.id, businessCampaignId: campaign1!.id, country: "TR", voidedAt: null,
    });

    // The same window again books nothing: the adjustments count as booked.
    const again = await ingest(apple, appleBatch("dev:3", [["2026-11-24", C1, "TR", 110], ["2026-11-24", C2, "US", 50], ["2026-11-25", C2, "US", 20]]), device(deviceKey));
    expect(again.ledger).toMatchObject({ inserted: 0, updated: 0, unchanged: 3, zeroed: 0, adjusted: 0 });
    // Another change books only the difference to what is booked, with the next revision.
    const third = await ingest(apple, appleBatch("dev:4", [["2026-11-24", C1, "TR", 105], ["2026-11-24", C2, "US", 50], ["2026-11-25", C2, "US", 20]]), device(deviceKey));
    expect(third.ledger).toMatchObject({ unchanged: 2, adjusted: 1 });
    expect((await ledger(companyId)).find((row) => row.dedupeKey === `ppa:${key(apple.id, "2026-11-24", C1, "TR")}:r3`)).toMatchObject({ amountCents: eur(-5) });
    // The batch's activity row carries counts only (H11).
    const activity = await db.select({ details: activityLog.details }).from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "business_finance.device_ingested"))).orderBy(asc(activityLog.createdAt));
    expect(activity[1]!.details).toMatchObject({ counts: { ledger: { adjusted: 3, unchanged: 1 } } });
    expect(JSON.stringify(activity)).not.toMatch(/10000\.|1100\.|2000\.|500\./);
  });

  it("books an Adapty re-pull of a closed month in the first open month after every closed one, and writes open days as before", async () => {
    const { companyId, adapty } = await seed();
    const batch = (batchKey: string, from: string, to: string, values: Record<string, number>): NormalizedBusinessBatch => ({
      batchKey,
      window: { from, to },
      currency: "USD",
      providerTimeZone: null,
      ledger: Object.entries(values).map(([day, dollars]) => ({ day, category: "customers_paid" as const, amountCents: eur(dollars), subscriptionKind: "renewal" as const, acquisition: "organic" as const })),
      measures: [],
      campaigns: [],
      cohorts: [],
    });
    await ingest(adapty, batch("pull:1", "2026-10-30", "2026-11-02", { "2026-10-30": 100, "2026-10-31": 100, "2026-11-01": 80, "2026-11-02": 90 }), pull);
    await closeMonth(companyId, "2026-10");
    await closeMonth(companyId, "2026-11");
    // 31 Oct and 1 Nov changed (both months closed); then 1 Dec arrives in an open month.
    const result = await ingest(adapty, batch("pull:2", "2026-10-30", "2026-11-02", { "2026-10-30": 100, "2026-10-31": 120, "2026-11-01": 85, "2026-11-02": 90 }), pull);
    expect(result.ledger).toMatchObject({ inserted: 0, updated: 0, unchanged: 2, adjusted: 2 });
    const open = await ingest(adapty, batch("pull:3", "2026-11-30", "2026-12-01", { "2026-12-01": 70 }), pull);
    expect(open.ledger).toMatchObject({ inserted: 1, updated: 0, adjusted: 0 });
    const rows = await ledger(companyId);
    const october = rows.find((row) => row.dedupeKey === `ppa:src:${adapty.id}:l:2026-10-31:customers_paid:renewal:organic:-:r2`);
    expect(october).toMatchObject({
      day: "2026-12-01", adjustsMonth: "2026-10", amountCents: eur(20), usdCents: eur(20), currency: "USD", writerKind: "pull", subscriptionKind: "renewal",
      acquisition: "organic", certainty: "estimated",
    });
    expect(rows.find((row) => row.dedupeKey === `ppa:src:${adapty.id}:l:2026-11-01:customers_paid:renewal:organic:-:r2`)).toMatchObject({ day: "2026-12-01", adjustsMonth: "2026-11", amountCents: eur(5) });
    expect(rows.find((row) => row.dedupeKey === `src:${adapty.id}:l:2026-12-01:customers_paid:renewal:organic:-`)).toMatchObject({ amountCents: eur(70), entryKind: "source", certainty: "estimated" });
    expect(rows.find((row) => row.dedupeKey === `src:${adapty.id}:l:2026-10-31:customers_paid:renewal:organic:-`)).toMatchObject({ amountCents: eur(100), revision: 1 });
  });

  it("books a rate typed for a closed day as a USD adjustment, and a reopen folds every adjustment back into its row", async () => {
    const { companyId, settings, apple, key: deviceKey } = await seed();
    await ingest(apple, appleBatch("dev:1", [["2026-11-24", C1, "TR", 100], ["2026-11-24", C2, "US", 50], ["2026-11-25", C1, "TR", 30]]), device(deviceKey));
    await closeMonth(companyId, "2026-11");
    await ingest(apple, appleBatch("dev:2", [["2026-11-24", C1, "TR", 110], ["2026-11-24", C2, "US", 50], ["2026-11-25", C1, "TR", 30]]), device(deviceKey));

    // The owner types the rate of 20 Nov: the closed rows keep their rate; their USD difference is booked in USD.
    const rate = await setBusinessFxRates(db, { companyId, userId: OWNER, body: { rates: [{ day: "2026-11-20", currency: "EUR", usdPerUnit: "1.2" }] }, now: NOW });
    expect(rate).toEqual({ saved: 1, recomputedEntries: 0, adjustedEntries: 3 });
    let rows = await ledger(companyId);
    const fx = rows.filter((row) => row.entryKind === "prior_period_adjustment" && row.writerKind === "system");
    expect(fx.map((row) => [row.dedupeKey, row.usdCents])).toEqual([
      [`ppa:${key(apple.id, "2026-11-24", C1, "TR")}:r3`, "1500.0000000"],
      [`ppa:${key(apple.id, "2026-11-24", C2, "US")}:r2`, "750.0000000"],
      [`ppa:${key(apple.id, "2026-11-25", C1, "TR")}:r2`, "450.0000000"],
    ]);
    expect(fx[0]).toMatchObject({ day: "2026-12-01", adjustsMonth: "2026-11", currency: "USD", fxRate: "1.000000000000", sourceId: null, certainty: "estimated" });
    expect(rows.find((row) => row.dedupeKey === key(apple.id, "2026-11-24", C1, "TR"))).toMatchObject({ fxRateDay: "2026-11-01", usdCents: "10500.0000000", revision: 1 });

    // Reopen: the month reads as if it had stayed open; the adjustments are voided with a fixed reason.
    const reopened = await reopenBusinessMonth(db, { companyId, settings, now: NOW, userId: OWNER, month: "2026-11", reason: "Kur düzeltmesi" });
    expect(reopened.state).toBe("open");
    rows = await ledger(companyId);
    expect(rows.find((row) => row.dedupeKey === key(apple.id, "2026-11-24", C1, "TR"))).toMatchObject({
      amountCents: eur(110), fxRate: "1.200000000000", fxRateDay: "2026-11-20", fxEstimated: true, usdCents: "13200.0000000", revision: 2, certainty: "estimated",
    });
    expect(rows.find((row) => row.dedupeKey === key(apple.id, "2026-11-24", C2, "US"))).toMatchObject({ amountCents: eur(50), usdCents: "6000.0000000", revision: 2 });
    const voided = rows.filter((row) => row.entryKind === "prior_period_adjustment");
    expect(voided).toHaveLength(4);
    expect(voided.every((row) => row.voidedAt !== null && row.voidedByUserId === OWNER && row.voidReason === BUSINESS_MONTH_REOPEN_VOID_REASON)).toBe(true);
    const [reopenRow] = await db.select({ details: activityLog.details }).from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "business_finance.month_reopened")));
    expect(reopenRow!.details).toEqual({ month: "2026-11", foldedAdjustments: 4 });

    // The same values re-sent into the open month change nothing: no correction counts twice.
    const resent = await ingest(apple, appleBatch("dev:3", [["2026-11-24", C1, "TR", 110], ["2026-11-24", C2, "US", 50], ["2026-11-25", C1, "TR", 30]]), device(deviceKey));
    expect(resent.ledger).toMatchObject({ inserted: 0, updated: 0, unchanged: 3, adjusted: 0 });
    const live = (await ledger(companyId)).filter((row) => row.voidedAt === null);
    const total = live.reduce((sum, row) => sum + Number(row.usdCents), 0);
    expect(total).toBe((110 + 50 + 30) * 1.2 * 100);
  });

  it("makes a close wait for a writer that holds the month lock", async () => {
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORW" }).returning();
    const [settings] = await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: NOW, enabledByUserId: OWNER }).returning();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let ready!: (pid: number) => void;
    const held = new Promise<number>((resolve) => { ready = resolve; });
    const writer = db.transaction(async (tx) => {
      await lockBusinessMonths(tx as unknown as DbTransaction, company!.id, "read");
      ready((await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`))[0]!.pid);
      await gate;
    });
    const pid = await held;
    let closed = false;
    const closing = closeBusinessMonth(db, { companyId: company!.id, settings: settings!, now: NOW, userId: OWNER, month: "2026-10" }).then((result) => {
      closed = true;
      return result;
    });
    try {
      await expect.poll(async () => (await db.execute<{ waiting: boolean }>(sql`select exists(
        select 1 from pg_stat_activity where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))) as waiting`))[0]!.waiting,
      { timeout: 5_000 }).toBe(true);
      expect(closed).toBe(false);
    } finally {
      release();
    }
    await writer;
    expect((await closing).state).toBe("closed");
  });

  it("never deadlocks PATCH /areas with a device batch that writes spend into that area under its source lock", async () => {
    const { companyId, apple, productA, productB } = await seed();
    const [area] = await db.insert(businessAreas).values({
      companyId, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", channel: "apple_ads", projectId: productA.id, returnMeasure: "campaign", status: "active",
    }).returning();
    let ready!: (pid: number) => void;
    let release!: () => void;
    const held = new Promise<number>((resolve) => { ready = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // The device's batch holds its source and then inserts a spend row of the area (its foreign key checks the area row).
    const writer = db.transaction(async (tx) => {
      await lockBusinessSourceForIngest(tx as unknown as DbTransaction, apple.id);
      ready((await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`))[0]!.pid);
      await gate;
      // Bounded, so a regression fails here at once instead of waiting for the deadlock detector.
      await tx.execute(sql`set local lock_timeout = '3s'`);
      await tx.insert(businessLedgerEntries).values({
        companyId, day: "2026-12-02", direction: "expense", category: "ad_spend", entryKind: "source", areaId: area!.id, projectId: productA.id,
        sourceId: apple.id, amountCents: eur(40), currency: "USD", fxRate: "1", usdCents: eur(40), dedupeKey: key(apple.id, "2026-12-02", C1, "TR"), writerKind: "device",
      });
    }).then(() => null, (error: unknown) => error);
    const pid = await held;
    // The owner moves the area to another product (the attach then takes the channel's source locks).
    const change = updateBusinessArea(db, { companyId, areaId: area!.id, userId: OWNER, body: { projectId: productB.id }, now: NOW })
      .then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
    try {
      await expect.poll(async () => (await db.execute<{ waiting: boolean }>(sql`select exists(
        select 1 from pg_stat_activity where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))) as waiting`))[0]!.waiting,
      { timeout: 5_000 }).toBe(true);
    } finally {
      release();
    }
    expect(await writer).toBeNull();
    const result = await change;
    expect(result.error).toBeNull();
    expect(result.value).toMatchObject({ changed: ["projectId"] });
    const [row] = await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.companyId, companyId));
    expect(row).toMatchObject({ areaId: area!.id, day: addDays("2026-12-01", 1) });
  });

  it("makes PATCH /campaigns wait for a close in flight before it moves spend rows, so the closed month's rows stay (integration decision 3)", async () => {
    const { companyId, apple, productA } = await seed();
    const [area] = await db.insert(businessAreas).values({
      companyId, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", channel: "apple_ads", projectId: productA.id, returnMeasure: "campaign", status: "active",
    }).returning();
    const [campaign] = await db.insert(businessCampaigns).values({
      companyId, sourceId: apple.id, externalId: C1, name: "Ornek kampanya 1", channel: "apple_ads", projectId: productA.id, firstSeenDay: "2026-11-20", lastSeenDay: "2026-12-02",
    }).returning();
    // Spend written before the area existed: no area yet, in November (about to close) and in December (open).
    const spendRow = (day: string) => ({
      companyId, day, direction: "expense", category: "ad_spend", entryKind: "source", areaId: null, projectId: productA.id, businessCampaignId: campaign!.id,
      sourceId: apple.id, amountCents: eur(40), currency: "USD", fxRate: "1", usdCents: eur(40), dedupeKey: key(apple.id, day, C1, "TR"), writerKind: "device",
    });
    await db.insert(businessLedgerEntries).values([spendRow("2026-11-20"), spendRow("2026-12-02")]);
    let ready!: (pid: number) => void;
    let release!: () => void;
    const held = new Promise<number>((resolve) => { ready = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // A close in flight: the month lock taken exclusive and November marked closed, not committed yet.
    const closing = db.transaction(async (tx) => {
      await lockBusinessMonths(tx as unknown as DbTransaction, companyId, "write");
      await tx.insert(businessMonthCloses).values({ companyId, month: "2026-11", state: "closed", closedAt: NOW, closedByUserId: OWNER });
      ready((await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`))[0]!.pid);
      await gate;
    });
    const pid = await held;
    let moved = false;
    const mapping = updateBusinessCampaign(db, { companyId, campaignId: campaign!.id, userId: OWNER, body: { areaId: area!.id }, settings: null, now: NOW })
      .then((value) => { moved = true; return value; });
    try {
      // The mapping waits on the month lock the close holds, before it moves any row.
      await expect.poll(async () => (await db.execute<{ waiting: boolean }>(sql`select exists(
        select 1 from pg_stat_activity where datname = current_database() and ${pid} = any(pg_blocking_pids(pid))) as waiting`))[0]!.waiting,
      { timeout: 5_000 }).toBe(true);
      expect(moved).toBe(false);
    } finally {
      release();
    }
    await closing;
    const result = await mapping;
    // Only December's row moved: November closed before the move read the closed months.
    expect(result).toMatchObject({ changed: ["areaId"], movedEntries: 1 });
    const rows = await ledger(companyId);
    expect(rows.find((row) => row.day === "2026-11-20")).toMatchObject({ areaId: null });
    expect(rows.find((row) => row.day === "2026-12-02")).toMatchObject({ areaId: area!.id });
  });
});
