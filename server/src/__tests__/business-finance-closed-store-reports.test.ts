import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMonthCloses,
  businessSourceKeys,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import type { BusinessIngestWriter, NormalizedBusinessBatch } from "@paperclipai/shared";
import type { ActivityPublication } from "../services/activity-log.js";
import { ingestBusinessBatch } from "../services/business-finance/ingest.js";
import { BUSINESS_MONTH_REOPEN_VOID_REASON, closeBusinessMonth, reopenBusinessMonth } from "../services/business-finance/month-close.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase-3 integration, decision 4): a store payout report that arrives for a closed month books its
 * difference as prior-period adjustments in the first open month, like a changed row (doc/business-finance.md §6.6.6
 * steps 6 and 9, §6.5): the closed month's rows and close adjustments stay; a line without a close adjustment gets a zero
 * one; the same report again books nothing; a reopen folds the adjustments into their lines and a new close finds
 * nothing left to adjust; and the close of the month they are booked in leaves them out of its own store report
 * comparison, so it never cancels them. Synthetic company, product and amounts only.
 */

type SourceRow = typeof businessDataSources.$inferSelect;

// 3 Dec 2026 07:00 in Istanbul: November is past (and closed here), December is open.
const NOW = new Date("2026-12-03T04:00:00.000Z");
const OWNER = "synthetic-owner";
const usd = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;
const support = await getEmbeddedPostgresTestSupport();

describe.skipIf(!support.supported)("finance store reports of closed months (postgres)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-closed-store-reports");
    db = createDb(database.connectionString);
  }, 60_000);
  afterEach(async () => {
    await db.execute(sql`truncate table companies restart identity cascade`);
  });
  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  /**
   * One product with an Adapty source (not connected, so the close does not wait for its days) and a store payout source
   * (a device key). November holds the sample month's subscription lines and is closed with a close adjustment of +160 $
   * on the store commission (an earlier report said −5.320 $).
   */
  async function seed() {
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORP" }).returning();
    const companyId = company!.id;
    const [product] = await db.insert(projects).values({ companyId, name: "Ornek uygulama A" }).returning();
    const [settings] = await db.insert(businessFinanceSettings).values({ companyId, enabledAt: NOW, enabledByUserId: OWNER }).returning();
    const [adapty, payout] = await db.insert(businessDataSources).values([
      { companyId, key: "adapty-ornek-a", name: "Adapty · Ornek uygulama A", mode: "server_pull", service: "adapty", projectId: product!.id, connectionStatus: "not_connected" },
      {
        companyId, key: "magaza-ornek-a", name: "Magaza odeme raporu · Ornek uygulama A", mode: "device_push", service: "app_store_payouts",
        projectId: product!.id, connectionStatus: "connected", connectedAt: NOW,
      },
    ]).returning();
    const [key] = await db.insert(businessSourceKeys).values({
      companyId, sourceId: payout!.id, publicKeySpki: "synthetic-public-key", fingerprint: "c".repeat(64), state: "active", activatedAt: NOW,
    }).returning();
    const sourceRow = (day: string, category: string, dollars: number) => ({
      companyId, day, direction: "income", category, entryKind: "source", projectId: product!.id, sourceId: adapty!.id, amountCents: usd(dollars),
      currency: "USD", fxRate: "1", usdCents: usd(dollars), certainty: "final", dedupeKey: `src:${adapty!.id}:l:${day}:${category}:-:-:-`, writerKind: "pull",
    });
    await db.insert(businessLedgerEntries).values([
      sourceRow("2026-11-10", "customers_paid", 33600),
      sourceRow("2026-11-10", "store_tax", -2400),
      sourceRow("2026-11-10", "refunds", -740),
      sourceRow("2026-11-10", "store_commission", -5480),
      {
        companyId, day: "2026-11-30", direction: "income", category: "store_commission", entryKind: "close_adjustment", projectId: product!.id,
        amountCents: usd(160), currency: "USD", fxRate: "1", usdCents: usd(160), certainty: "final", dedupeKey: `close:2026-11:store_commission:${product!.id}:-`,
        writerKind: "system", adjustsMonth: "2026-11",
      },
    ]);
    await db.insert(businessMonthCloses).values({ companyId, month: "2026-11", state: "closed", closedAt: NOW, closedByUserId: OWNER });
    return { companyId, settings: settings!, product: product!, adapty: adapty!, payout: payout!, key: key! };
  }

  const NOVEMBER = (lines: Partial<Record<string, number>> = {}): Array<[string, number]> =>
    Object.entries({ customers_paid: 33600, store_tax: -2400, refunds: -740, store_commission: -5320, ...lines })
      .filter((entry): entry is [string, number] => entry[1] !== undefined);

  function reportBatch(batchKey: string, month: string, lines: Array<[string, number]>): NormalizedBusinessBatch {
    return {
      batchKey,
      window: { from: "2026-12-01", to: "2026-12-02" },
      currency: "USD",
      providerTimeZone: "UTC",
      ledger: [],
      measures: [],
      campaigns: [],
      cohorts: [],
      storeReport: {
        month,
        lines: lines.map(([category, dollars]) => ({ category: category as "customers_paid", amountCents: usd(dollars) })),
      },
    };
  }
  async function ingest(source: SourceRow, batch: NormalizedBusinessBatch, writer: BusinessIngestWriter) {
    const publications: ActivityPublication[] = [];
    return db.transaction(async (tx) => ingestBusinessBatch(tx as unknown as Db, publications, { companyId: source.companyId, source, writer, batch, now: NOW }));
  }
  const device = (key: { id: string; fingerprint: string }): BusinessIngestWriter => ({ kind: "device", keyId: key.id, keyFingerprint: key.fingerprint });
  const ledger = (companyId: string) =>
    db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.companyId, companyId)).orderBy(asc(businessLedgerEntries.dedupeKey));
  const lineKey = (month: string, category: string, projectId: string) => `close:${month}:${category}:${projectId}:-`;
  const live = <T extends { voidedAt: Date | null }>(rows: T[]) => rows.filter((row) => row.voidedAt === null);
  const sum = (rows: Array<{ usdCents: string }>) => rows.reduce((total, row) => total + Number(row.usdCents), 0);

  it("books a corrected report of a closed month in December, never touching November, and nothing for the same report again", async () => {
    const { companyId, product, payout, key } = await seed();
    const before = new Map((await ledger(companyId)).map((row) => [row.id, row]));

    const result = await ingest(payout, reportBatch("store:1", "2026-11", NOVEMBER({ store_commission: -5300 })), device(key));
    expect(result.ledger.adjusted).toBe(1);
    const rows = await ledger(companyId);
    // November keeps its rows and its close adjustment as they were.
    for (const [id, row] of before) {
      expect(rows.find((entry) => entry.id === id)).toMatchObject({ amountCents: row.amountCents, usdCents: row.usdCents, revision: row.revision, voidedAt: null });
    }
    const adjustments = rows.filter((row) => row.entryKind === "prior_period_adjustment");
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0]).toMatchObject({
      dedupeKey: `ppa:${lineKey("2026-11", "store_commission", product.id)}:r2`, day: "2026-12-01", adjustsMonth: "2026-11",
      category: "store_commission", direction: "income", projectId: product.id, areaId: null, currency: "USD", amountCents: usd(20), usdCents: usd(20),
      certainty: "estimated", writerKind: "device", sourceId: payout.id, sourceKeyId: key.id, batchKey: "store:1", voidedAt: null,
    });
    // The report is kept on the month row as before.
    const [month] = await db.select().from(businessMonthCloses).where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.month, "2026-11")));
    expect((month!.storeReports as Record<string, { lines: unknown[] }>)[payout.id]?.lines).toHaveLength(4);

    // The same report again books nothing: the adjustment counts as booked.
    expect((await ingest(payout, reportBatch("store:2", "2026-11", NOVEMBER({ store_commission: -5300 })), device(key))).ledger.adjusted).toBe(0);
    // A report without the commission line takes the line back to November's own rows (as a new close would).
    expect((await ingest(payout, reportBatch("store:3", "2026-11", NOVEMBER({ store_commission: undefined })), device(key))).ledger.adjusted).toBe(1);
    const commission = live((await ledger(companyId)).filter((row) => row.category === "store_commission"));
    expect(commission.find((row) => row.dedupeKey === `ppa:${lineKey("2026-11", "store_commission", product.id)}:r3`)).toMatchObject({ amountCents: usd(-180) });
    expect(sum(commission)).toBe(-548000);
    // An open month's report books nothing: its close reads the stored report.
    expect((await ingest(payout, reportBatch("store:4", "2026-12", [["customers_paid", 1000]]), device(key))).ledger.adjusted).toBe(0);
  });

  it("gives a line without a close adjustment a zero one, and a reopen folds the late adjustments into the lines", async () => {
    const { companyId, settings, product, payout, key } = await seed();
    const result = await ingest(payout, reportBatch("store:1", "2026-11", NOVEMBER({ refunds: -800, store_commission: -5300 })), device(key));
    expect(result.ledger.adjusted).toBe(2);
    let rows = await ledger(companyId);
    expect(rows.find((row) => row.dedupeKey === lineKey("2026-11", "refunds", product.id))).toMatchObject({
      entryKind: "close_adjustment", day: "2026-11-30", amountCents: usd(0), certainty: "final", writerKind: "system", sourceId: null, adjustsMonth: "2026-11", revision: 1,
    });
    expect(rows.find((row) => row.dedupeKey === `ppa:${lineKey("2026-11", "refunds", product.id)}:r2`)).toMatchObject({ day: "2026-12-01", amountCents: usd(-60) });

    // Reopen: each late adjustment is folded into its line and voided; the month reads as if the report came in time.
    const reopened = await reopenBusinessMonth(db, { companyId, settings, now: NOW, userId: OWNER, month: "2026-11", reason: "Magaza raporu duzeldi" });
    expect(reopened.state).toBe("open");
    rows = await ledger(companyId);
    expect(rows.find((row) => row.dedupeKey === lineKey("2026-11", "refunds", product.id))).toMatchObject({ amountCents: usd(-60), revision: 2 });
    expect(rows.find((row) => row.dedupeKey === lineKey("2026-11", "store_commission", product.id))).toMatchObject({ amountCents: usd(180), revision: 2 });
    const late = rows.filter((row) => row.entryKind === "prior_period_adjustment");
    expect(late).toHaveLength(2);
    expect(late.every((row) => row.voidedAt !== null && row.voidReason === BUSINESS_MONTH_REOPEN_VOID_REASON)).toBe(true);

    // A new close finds nothing left to adjust: each line already holds the report's figure.
    const closed = await closeBusinessMonth(db, { companyId, settings, now: NOW, userId: OWNER, month: "2026-11" });
    expect(closed.state).toBe("closed");
    rows = await ledger(companyId);
    expect(live(rows).filter((row) => row.entryKind === "prior_period_adjustment")).toEqual([]);
    const november = live(rows).filter((row) => row.day >= "2026-11-01" && row.day <= "2026-11-30");
    expect(sum(november.filter((row) => row.category === "refunds"))).toBe(-80000);
    expect(sum(november.filter((row) => row.category === "store_commission"))).toBe(-530000);
    expect(rows.find((row) => row.dedupeKey === lineKey("2026-11", "store_commission", product.id))).toMatchObject({ amountCents: usd(180), revision: 2 });
  });

  it("leaves a late report's adjustment out of the comparison when the month it is booked in closes", async () => {
    const { companyId, settings, product, payout, key } = await seed();
    await ingest(payout, reportBatch("store:1", "2026-11", NOVEMBER({ store_commission: -5300 })), device(key));
    // December's own lines and its own store report agree.
    await db.insert(businessLedgerEntries).values(["customers_paid", "store_commission"].map((category) => ({
      companyId, day: "2026-12-10", direction: "income", category, entryKind: "manual", projectId: product.id,
      amountCents: usd(category === "customers_paid" ? 1000 : -150), currency: "USD", fxRate: "1", usdCents: usd(category === "customers_paid" ? 1000 : -150),
      dedupeKey: `test:${category}:2026-12`, writerKind: "user",
    })));
    await ingest(payout, reportBatch("store:2", "2026-12", [["customers_paid", 1000], ["store_commission", -150]]), device(key));

    const january = new Date("2027-01-05T09:00:00.000Z");
    const closed = await closeBusinessMonth(db, { companyId, settings, now: january, userId: OWNER, month: "2026-12" });
    expect(closed.state).toBe("closed");
    const rows = await ledger(companyId);
    // No December close adjustment cancels November's correction, which stays booked in December.
    expect(rows.filter((row) => row.entryKind === "close_adjustment" && row.adjustsMonth === "2026-12" && Number(row.amountCents) !== 0)).toEqual([]);
    expect(rows.find((row) => row.dedupeKey === `ppa:${lineKey("2026-11", "store_commission", product.id)}:r2`)).toMatchObject({ amountCents: usd(20), voidedAt: null, certainty: "final" });
    expect(closed.checklist.storeReports).toEqual([expect.objectContaining({ sourceId: payout.id, received: true, diffPercent: "0.0" })]);
  });
});
