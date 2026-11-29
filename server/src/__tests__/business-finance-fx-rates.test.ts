import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  authUsers,
  businessFxRates,
  businessLedgerEntries,
  businessMonthCloses,
  companies,
  createDb,
} from "@paperclipai/db";
import { multiplyCentsByRate, type BusinessFxRatesResponse, type BusinessLedgerEntryDetail, type BusinessLedgerEntryView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceLedgerRoutes, type BusinessFinanceLedgerRoutesOptions } from "../routes/business-finance-ledger.js";
import { lockBusinessFxRates, normalizeBusinessRate, rateFor } from "../services/business-finance/fx.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): exchange rates (doc/business-finance.md §3.5, §6.3.3): manual entries in another currency keep their
 * amount and use the day's rate or the last known one (estimated) or are refused (`fx_rate_missing`); `PUT /fx-rates`
 * validates, stores only new or changed rates and recomputes, in the same transaction, the rows those rates now price
 * (voided rows, closed months, other currencies and other companies untouched), up to a cap (422
 * `fx_recompute_too_large`, nothing saved); the currency lock makes a pricing read wait for a running recompute.
 */

type Actor = Record<string, unknown>;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance exchange-rate tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const NOW = new Date("2026-11-28T09:00:00.000Z");

describe("rate text (pure)", () => {
  it("drops the trailing zeros of numeric(24,12) text", () => {
    expect(normalizeBusinessRate("32.150000000000")).toBe("32.15");
    expect(normalizeBusinessRate("1.000000000000")).toBe("1");
    expect(normalizeBusinessRate("0.000000000001")).toBe("0.000000000001");
    expect(normalizeBusinessRate("7")).toBe("7");
  });
});

describeEmbeddedPostgres("finance exchange rates (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const ownerId = `u-${randomUUID()}`;
  const owner: Actor = {
    type: "board",
    source: "session",
    userId: ownerId,
    companyIds: [company.a],
    memberships: [{ companyId: company.a, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  };
  const row = { ad: randomUUID(), voided: randomUUID(), lira: randomUUID(), october: randomUUID(), b: randomUUID() };
  const posted: { onDay?: string; later?: string } = {};

  function app(actor: Actor = owner, options: BusinessFinanceLedgerRoutesOptions = {}) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceLedgerRoutes(db, { now: () => NOW, ...options }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = `/api/companies/${company.a}/business-finance`;
  const put = (rates: unknown, options: BusinessFinanceLedgerRoutesOptions = {}) => request(app(owner, options)).put(`${base}/fx-rates`).send({ rates });
  const stored = async (id: string) => (await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.id, id)))[0]!;
  const setActivities = () => db
    .select({ entityType: activityLog.entityType, entityId: activityLog.entityId, actorId: activityLog.actorId, details: activityLog.details })
    .from(activityLog)
    .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "business_finance.fx_rates_set")))
    .orderBy(asc(activityLog.createdAt));
  function sourceRow(input: Partial<LedgerInsert> & Pick<LedgerInsert, "day" | "amountCents" | "currency" | "fxRate" | "usdCents">): LedgerInsert {
    return {
      companyId: company.a,
      direction: "expense",
      category: "ad_spend",
      entryKind: "source",
      writerKind: "device",
      dedupeKey: `test:${randomUUID()}`,
      ...input,
    };
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-fx-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `X${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values({ id: ownerId, name: "Sahip", email: "sahip@example.test", createdAt: now, updatedAt: now });
    await db.insert(businessFxRates).values([
      { companyId: company.a, day: "2026-09-01", currency: "EUR", usdPerUnit: "1.000000000000", enteredByUserId: ownerId },
      { companyId: company.a, day: "2026-11-01", currency: "EUR", usdPerUnit: "1.050000000000", enteredByUserId: ownerId },
      { companyId: company.a, day: "2026-11-01", currency: "TRY", usdPerUnit: "0.029000000000", enteredByUserId: ownerId },
      { companyId: company.b, day: "2026-11-01", currency: "EUR", usdPerUnit: "1.050000000000" },
    ]);
    await db.insert(businessLedgerEntries).values([
      // Device rows priced with the last known rate (1 Nov) while 12 Nov had none.
      sourceRow({ id: row.ad, day: "2026-11-12", amountCents: "5000.0000000", currency: "EUR", fxRate: "1.05", fxRateDay: "2026-11-01", fxEstimated: true, usdCents: "5250.0000000", batchKey: "batch-1" }),
      sourceRow({
        id: row.voided, day: "2026-11-12", amountCents: "7000.0000000", currency: "EUR", fxRate: "1.05", fxRateDay: "2026-11-01", fxEstimated: true, usdCents: "7350.0000000",
        voidedAt: now, voidedByUserId: ownerId, voidReason: "sızıntı",
      }),
      sourceRow({ id: row.lira, day: "2026-11-12", amountCents: "100000.0000000", currency: "TRY", fxRate: "0.029", fxRateDay: "2026-11-01", fxEstimated: true, usdCents: "2900.0000000" }),
      // October is closed: its rows keep their rate (phase 3 books a prior-period adjustment instead).
      sourceRow({ id: row.october, day: "2026-10-20", amountCents: "1000.0000000", currency: "EUR", fxRate: "1", fxRateDay: "2026-09-01", fxEstimated: true, usdCents: "1000.0000000" }),
      sourceRow({ id: row.b, companyId: company.b, day: "2026-11-12", amountCents: "5000.0000000", currency: "EUR", fxRate: "1.05", fxRateDay: "2026-11-01", fxEstimated: true, usdCents: "5250.0000000" }),
    ]);
    await db.insert(businessMonthCloses).values({ companyId: company.a, month: "2026-10", state: "closed", closedAt: now, closedByUserId: ownerId });
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("keeps a manual entry's currency and uses the day's rate, else the last known one as an estimate, else refuses", async () => {
    const entry = (extra: Record<string, unknown>) => ({ direction: "expense", category: "servers", currency: "EUR", certainty: "final", ...extra });
    const onDay = await request(app()).post(`${base}/entries`).send(entry({ day: "2026-11-01", amount: "100.00" }));
    expect(onDay.status, JSON.stringify(onDay.body)).toBe(201);
    expect(onDay.body as BusinessLedgerEntryView).toMatchObject({
      amountCents: "10000.0000000", currency: "EUR", fxRate: "1.05", fxEstimated: false, usdCents: "10500.0000000", certainty: "final", effectiveCertainty: "final",
    });
    posted.onDay = onDay.body.id;
    expect((await stored(posted.onDay!)).fxRateDay).toBe("2026-11-01");

    const later = await request(app()).post(`${base}/entries`).send(entry({ day: "2026-11-10", amount: "200.00" }));
    expect(later.status, JSON.stringify(later.body)).toBe(201);
    // "Kesin" typed by the owner still shows "Tahmini" while the rate is the last known one (§3.5).
    expect(later.body).toMatchObject({ fxRate: "1.05", fxEstimated: true, usdCents: "21000.0000000", certainty: "final", effectiveCertainty: "estimated" });
    posted.later = later.body.id;
    expect((await stored(posted.later!)).fxRateDay).toBe("2026-11-01");

    for (const body of [entry({ day: "2026-11-10", amount: "5", currency: "GBP" }), entry({ day: "2026-08-31", amount: "5" })]) {
      const res = await request(app()).post(`${base}/entries`).send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.code).toBe("fx_rate_missing");
    }
  });

  it("validates the rates and lists them newest first with who typed them, inside the company", async () => {
    const good = { day: "2026-11-20", currency: "EUR", usdPerUnit: "1.07" };
    const bad: unknown[] = [
      [],
      [{ ...good, currency: "USD" }],
      [{ ...good, usdPerUnit: "0" }],
      [{ ...good, usdPerUnit: "-1" }],
      [{ ...good, usdPerUnit: "0.1234567890123" }],
      [{ ...good, day: "2026-02-30" }],
      [good, { ...good }],
      [{ ...good, source: "ecb" }],
      Array.from({ length: 401 }, (_, index) => ({ ...good, day: `2025-${String((index % 12) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`, currency: `E${String.fromCharCode(65 + Math.floor(index / 26) % 26)}${String.fromCharCode(65 + (index % 26))}` })),
    ];
    for (const rates of bad) expect((await put(rates)).status, JSON.stringify(rates).slice(0, 120)).toBe(400);
    const res = await request(app()).get(`${base}/fx-rates`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.body as BusinessFxRatesResponse;
    expect(body.rates.map((rate) => `${rate.day} ${rate.currency} ${rate.usdPerUnit} ${rate.enteredByName}`)).toEqual([
      "2026-11-01 EUR 1.05 Sahip",
      "2026-11-01 TRY 0.029 Sahip",
      "2026-09-01 EUR 1 Sahip",
    ]);
    expect((await request(app()).get(`${base}/fx-rates?currency=try`)).body.rates).toHaveLength(1);
    expect((await request(app()).get(`${base}/fx-rates?from=2026-10-01&to=2026-12-31`)).body.rates).toHaveLength(2);
    const reversed = await request(app()).get(`${base}/fx-rates?from=2026-12-01&to=2026-11-01`);
    expect(reversed.status).toBe(400);
    expect(reversed.body.code).toBe("invalid_query");
    expect((await request(app()).get(`${base}/fx-rates?from=yesterday`)).body.code).toBe("invalid_query");
    expect(await setActivities()).toEqual([]);
  });

  it("refuses a call that would recompute more rows than the cap and saves nothing", async () => {
    const res = await put([{ day: "2026-11-02", currency: "EUR", usdPerUnit: "1.06" }], { fxRecomputeLimit: 1 });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("fx_recompute_too_large");
    expect((await db.select().from(businessFxRates).where(and(eq(businessFxRates.companyId, company.a), eq(businessFxRates.day, "2026-11-02"))))).toEqual([]);
    expect((await stored(row.ad)).revision).toBe(1);
    expect(await setActivities()).toEqual([]);
  });

  it("stores a day's rate and recomputes the rows it now prices, with a revision and a history entry", async () => {
    const res = await put([{ day: "2026-11-10", currency: "EUR", usdPerUnit: "1.08" }]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ saved: 1, recomputedEntries: 2 });
    // The entry of 10 Nov now has its own day's rate: no longer estimated, "Kesin" again.
    const later = await stored(posted.later!);
    expect(later).toMatchObject({ fxRate: "1.080000000000", fxRateDay: "2026-11-10", fxEstimated: false, usdCents: "21600.0000000", revision: 2 });
    expect(later.revisionHistory).toEqual([{ at: NOW.toISOString(), amountCents: "20000.0000000", usdCents: "21000.0000000", batchKey: null }]);
    const detail = (await request(app()).get(`${base}/entries/${posted.later}`)).body as BusinessLedgerEntryDetail;
    expect(detail).toMatchObject({ fxEstimated: false, effectiveCertainty: "final", revision: 2, history: [{ usdCents: "21000.0000000" }] });
    // The device row of 12 Nov takes the latest rate on or before its day (10 Nov), still estimated.
    expect(await stored(row.ad)).toMatchObject({ fxRate: "1.080000000000", fxRateDay: "2026-11-10", fxEstimated: true, usdCents: "5400.0000000", revision: 2, batchKey: "batch-1" });
    expect((await stored(row.ad)).revisionHistory).toEqual([{ at: NOW.toISOString(), amountCents: "5000.0000000", usdCents: "5250.0000000", batchKey: "batch-1" }]);
    // Untouched: the row of 1 Nov (its own rate), the voided row, another currency, a closed month, another company.
    expect(await stored(posted.onDay!)).toMatchObject({ usdCents: "10500.0000000", revision: 1 });
    expect(await stored(row.voided)).toMatchObject({ usdCents: "7350.0000000", revision: 1 });
    expect(await stored(row.lira)).toMatchObject({ usdCents: "2900.0000000", revision: 1 });
    expect(await stored(row.october)).toMatchObject({ usdCents: "1000.0000000", revision: 1 });
    expect(await stored(row.b)).toMatchObject({ usdCents: "5250.0000000", revision: 1 });
    expect(await setActivities()).toEqual([
      { entityType: "business_ledger_entry", entityId: company.a, actorId: ownerId, details: { count: 1, currencies: ["EUR"], from: "2026-11-10", to: "2026-11-10", recomputedEntries: 2 } },
    ]);
  });

  it("changes nothing for an equal rate, recomputes the rows of a changed one and leaves a closed month as it is", async () => {
    expect((await put([{ day: "2026-11-10", currency: "EUR", usdPerUnit: "1.080" }])).body).toEqual({ saved: 0, recomputedEntries: 0 });
    expect(await setActivities()).toHaveLength(1);
    expect((await put([{ day: "2026-11-10", currency: "EUR", usdPerUnit: "1.1" }])).body).toEqual({ saved: 1, recomputedEntries: 2 });
    expect(await stored(posted.later!)).toMatchObject({ usdCents: "22000.0000000", revision: 3 });
    expect(await stored(row.ad)).toMatchObject({ usdCents: "5500.0000000", revision: 3 });
    // A rate inside the closed October: its row keeps the old rate; November rows keep their later rates. Fork (finance,
    // phase 3, §3.5): the row's USD difference is a prior-period adjustment in USD on the first day of the first open month.
    expect((await put([{ day: "2026-10-10", currency: "EUR", usdPerUnit: "1.2" }])).body).toEqual({ saved: 1, recomputedEntries: 0, adjustedEntries: 1 });
    expect(await stored(row.october)).toMatchObject({ fxRateDay: "2026-09-01", usdCents: "1000.0000000", revision: 1 });
    const october = await stored(row.october);
    const adjustments = await db.select().from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.companyId, company.a), eq(businessLedgerEntries.entryKind, "prior_period_adjustment")));
    expect(adjustments).toEqual([expect.objectContaining({
      day: "2026-11-01", adjustsMonth: "2026-10", currency: "USD", amountCents: "200.0000000", usdCents: "200.0000000", writerKind: "system",
      sourceId: null, certainty: "estimated", category: "ad_spend", dedupeKey: `ppa:${october.dedupeKey}:r2`,
    })]);
    // A second change books only the difference to what is booked, and going back reverses it (keys r3 and r4).
    expect((await put([{ day: "2026-10-10", currency: "EUR", usdPerUnit: "1.25" }])).body).toEqual({ saved: 1, recomputedEntries: 0, adjustedEntries: 1 });
    expect((await put([{ day: "2026-10-10", currency: "EUR", usdPerUnit: "1.2" }])).body).toEqual({ saved: 1, recomputedEntries: 0, adjustedEntries: 1 });
    const booked = await db.select({ dedupeKey: businessLedgerEntries.dedupeKey, usdCents: businessLedgerEntries.usdCents }).from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.companyId, company.a), eq(businessLedgerEntries.entryKind, "prior_period_adjustment")))
      .orderBy(asc(businessLedgerEntries.dedupeKey));
    expect(booked).toEqual([
      { dedupeKey: `ppa:${october.dedupeKey}:r2`, usdCents: "200.0000000" },
      { dedupeKey: `ppa:${october.dedupeKey}:r3`, usdCents: "50.0000000" },
      { dedupeKey: `ppa:${october.dedupeKey}:r4`, usdCents: "-50.0000000" },
    ]);
    expect(await stored(row.october)).toMatchObject({ usdCents: "1000.0000000", revision: 1 });
  });

  it("stores several currencies in one call and recomputes each with the shared conversion", async () => {
    const res = await put([
      { day: "2026-11-12", currency: "TRY", usdPerUnit: "0.0305" },
      { day: "2026-11-12", currency: "EUR", usdPerUnit: "1.2" },
    ]);
    expect(res.body).toEqual({ saved: 2, recomputedEntries: 2 });
    expect(await stored(row.lira)).toMatchObject({ fxRateDay: "2026-11-12", fxEstimated: false, usdCents: multiplyCentsByRate("100000.0000000", "0.0305"), revision: 2 });
    expect(await stored(row.ad)).toMatchObject({ fxRateDay: "2026-11-12", fxEstimated: false, usdCents: "6000.0000000", revision: 4 });
    const last = (await setActivities()).at(-1)!;
    expect(last.details).toEqual({ count: 2, currencies: ["EUR", "TRY"], from: "2026-11-12", to: "2026-11-12", recomputedEntries: 2 });
    expect(JSON.stringify(last)).not.toMatch(/0\.0305|1\.2\b/);
    // Another company's rates are neither listed nor changed.
    const listed = (await request(app()).get(`${base}/fx-rates?currency=EUR`)).body as BusinessFxRatesResponse;
    expect(listed.rates.map((rate) => rate.day)).toEqual(["2026-11-12", "2026-11-10", "2026-11-01", "2026-10-10", "2026-09-01"]);
    expect(await db.select().from(businessFxRates).where(eq(businessFxRates.companyId, company.b))).toHaveLength(1);
  });

  it("makes a pricing read wait while a rate change holds the currency lock", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let markLocked!: () => void;
    const locked = new Promise<void>((resolve) => { markLocked = resolve; });
    const writer = db.transaction(async (tx) => {
      await lockBusinessFxRates(tx, company.a, "EUR", "write");
      markLocked();
      await held;
    });
    await locked;
    let read = false;
    const reader = db.transaction(async (tx) => {
      const rate = await rateFor(tx, company.a, "EUR", "2026-11-15");
      read = true;
      return rate;
    });
    // USD never waits: it needs no rate.
    expect(await rateFor(db, company.a, "USD", "2026-11-15")).toEqual({ rate: "1", rateDay: null, estimated: false });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(read).toBe(false);
    release();
    await writer;
    expect(await reader).toEqual({ rate: "1.2", rateDay: "2026-11-12", estimated: true });
    expect(read).toBe(true);
  });

  it("makes a void with a replacement in that currency wait for the lock before it locks the row", async () => {
    const id = randomUUID();
    await db.insert(businessLedgerEntries).values({
      id, companyId: company.a, day: "2026-11-14", direction: "expense", category: "servers", entryKind: "manual", writerKind: "user",
      amountCents: "1000.0000000", currency: "EUR", fxRate: "1.2", fxRateDay: "2026-11-12", fxEstimated: true, usdCents: "1200.0000000",
      enteredByUserId: ownerId, dedupeKey: `manual:${id}`,
    });
    let allowUpdate!: () => void;
    const updateAllowed = new Promise<void>((resolve) => { allowUpdate = resolve; });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let markLocked!: () => void;
    const locked = new Promise<void>((resolve) => { markLocked = resolve; });
    let updated = false;
    // Like a running recompute: the currency lock first, then an update of the row.
    const writer = db.transaction(async (tx) => {
      await lockBusinessFxRates(tx, company.a, "EUR", "write");
      markLocked();
      await updateAllowed;
      await tx.update(businessLedgerEntries).set({ updatedAt: new Date() }).where(eq(businessLedgerEntries.id, id));
      updated = true;
      await held;
    });
    await locked;
    const voiding = request(app()).post(`${base}/entries/${id}/void`).send({
      reason: "Fatura geldi",
      replacement: { day: "2026-11-14", direction: "expense", category: "servers", amount: "11.00", currency: "EUR", certainty: "final" },
    }).then((res) => res);
    await new Promise((resolve) => setTimeout(resolve, 200));
    allowUpdate();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // The void waits on the currency lock without holding the row, so the update went through.
    expect(updated).toBe(true);
    release();
    await writer;
    const res = await voiding;
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.replacement).toMatchObject({ entryKind: "replacement", amountCents: "1100.0000000", fxRate: "1.2", fxEstimated: true, usdCents: "1320.0000000" });
  });
});
