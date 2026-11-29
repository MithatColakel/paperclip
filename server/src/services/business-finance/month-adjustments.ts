/**
 * Fork (finance, phase 3): prior-period adjustments for closed months (doc/business-finance.md §6.5, §6.6.6 step 6,
 * §3.5; §13.3 item 27). A closed month keeps its figures: a change that would touch one of its rows is booked as a
 * `prior_period_adjustment` row with the difference, dated the first day of the first open month after it, with
 * `adjusts_month` = the closed month and the key `ppa:<original key>:r<revision>` (`month-locks.ts`).
 *
 * Two writers book them, each under the company's month lock (shared) that `month-locks.ts` describes:
 *
 * - **The batch writer** (`ingest.ts`, a source's re-sent window). The value a source reported for a key is its row's
 *   amount plus every live (non-voided) adjustment a source batch wrote for that key (`booked`). A re-sent value that
 *   differs from it adds the difference; a key the window no longer carries is brought to zero the same way; a new key in
 *   a closed month is held by a zero row in that month (so the key, its links and its day stay with the month) and its
 *   whole amount is booked as an adjustment. The adjustment keeps the row's currency and links, is priced with the rate of
 *   its own booking day like any row of that open month, and stays estimated until its month closes. When a source's
 *   currency changed in between (the owner reset its locks), the old currency is brought to zero and the new one to the
 *   value, one adjustment each. An owner's void of an adjustment counts it out of `booked`, so the next re-send of the same
 *   value books it again: a closed month's row can be voided only after a reopen.
 * - **The exchange-rate recompute** (`fx.ts`, `PUT /fx-rates`). A row of a closed month whose rate a new rate replaces
 *   stays as it is; its USD difference (the amount at the applicable rate, less the row's USD and the live exchange-rate
 *   adjustments of it) is booked in USD (`currency` USD, rate 1), so no later recompute reprices it. These rows are written
 *   by the system with no `source_id`: the recompute holds the exchange-rate locks, and a row that references a source
 *   would wait for a batch that holds that source's row while it waits for those locks.
 *
 * The month close's reopen folds both kinds back into the reopened month's rows (`month-close.ts`).
 */
import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { businessLedgerEntries, type Db } from "@paperclipai/db";
import {
  BUSINESS_REPORTING_CURRENCY,
  businessMonthOfDay,
  centsToUnits,
  multiplyCentsByRate,
  normalizeCents,
  unitsToCents,
  type BusinessDay,
  type BusinessMonth,
} from "@paperclipai/shared";
import {
  loadClosedBusinessMonths,
  nextPriorPeriodRevision,
  parsePriorPeriodAdjustmentKey,
  priorPeriodAdjustmentKey,
  priorPeriodBookingDay,
} from "./month-locks.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | DbTransaction;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;

/** Writers whose adjustments carry a source's re-sent value; `system` writes the exchange-rate corrections. */
export const BUSINESS_VALUE_ADJUSTMENT_WRITERS: ReadonlySet<string> = new Set(["device", "pull"]);

/** The fields an adjustment copies from the row it corrects. */
export interface BusinessAdjustedRow {
  dedupeKey: string;
  day: BusinessDay;
  revision: number;
  direction: string;
  category: string;
  areaId: string | null;
  projectId: string | null;
  roadmapItemId: string | null;
  businessCampaignId: string | null;
  country: string | null;
  subscriptionKind: string | null;
  acquisition: string | null;
}

/** One adjustment amount in one currency (signed cents). */
export interface BusinessAdjustmentDelta {
  currency: string;
  amountCents: string;
}

/** What the batch writer needs to know about the closed months of its window (see the file comment). */
export interface BusinessClosedMonthLedger {
  /** Every closed month from the window's first month on (the booking day skips closed months after the window too). */
  closed: ReadonlySet<BusinessMonth>;
  /** Live adjustments of source batches per original key, summed by currency (units). */
  booked: Map<string, Map<string, bigint>>;
  /** Every adjustment key per original key (any writer, voided ones too). */
  keys: Map<string, string[]>;
}

function addUnits(map: Map<string, bigint>, currency: string, units: bigint): void {
  map.set(currency, (map.get(currency) ?? 0n) + units);
}

/** True when `day` lies in a month the state knows as closed. */
export function businessDayInClosedMonth(state: Pick<BusinessClosedMonthLedger, "closed"> | null, day: BusinessDay): boolean {
  return state !== null && state.closed.has(businessMonthOfDay(day));
}

/**
 * The closed months of a source batch's window, with the adjustments its keys already have (one query, only when a month
 * of the window is closed). Run under the month lock, after the source lock.
 */
export async function loadBusinessClosedMonthLedger(
  executor: Executor,
  input: { companyId: string; sourceId: string; window: { from: BusinessDay; to: BusinessDay } },
): Promise<BusinessClosedMonthLedger> {
  const lastMonth = businessMonthOfDay(input.window.to);
  const closed = await loadClosedBusinessMonths(executor, input.companyId, businessMonthOfDay(input.window.from));
  const state: BusinessClosedMonthLedger = { closed, booked: new Map(), keys: new Map() };
  const windowMonths = [...closed].filter((month) => month <= lastMonth);
  if (windowMonths.length === 0) return state;
  const t = businessLedgerEntries;
  const rows = await executor
    .select({ dedupeKey: t.dedupeKey, amountCents: t.amountCents, currency: t.currency, writerKind: t.writerKind, voidedAt: t.voidedAt })
    .from(t)
    .where(and(
      eq(t.companyId, input.companyId),
      eq(t.entryKind, "prior_period_adjustment"),
      inArray(t.adjustsMonth, windowMonths),
      or(eq(t.sourceId, input.sourceId), isNull(t.sourceId)),
    ));
  const prefix = `src:${input.sourceId}:l:`;
  for (const row of rows) {
    const parsed = parsePriorPeriodAdjustmentKey(row.dedupeKey);
    if (!parsed || !parsed.originalKey.startsWith(prefix)) continue;
    state.keys.set(parsed.originalKey, [...(state.keys.get(parsed.originalKey) ?? []), row.dedupeKey]);
    if (row.voidedAt || !BUSINESS_VALUE_ADJUSTMENT_WRITERS.has(row.writerKind)) continue;
    const booked = state.booked.get(parsed.originalKey) ?? new Map<string, bigint>();
    addUnits(booked, row.currency, centsToUnits(row.amountCents));
    state.booked.set(parsed.originalKey, booked);
  }
  return state;
}

/**
 * The adjustments that bring a closed month's key from what is booked (the row's amount plus its live source
 * adjustments) to `target` (null = zero: the window no longer carries the key). Pure; one delta per currency whose
 * booked value differs, sorted by currency so the revisions come in one order. Empty when nothing changed.
 */
export function businessClosedMonthDeltas(input: {
  original: { amountCents: string; currency: string };
  booked: ReadonlyMap<string, bigint> | undefined;
  target: { amountCents: string; currency: string } | null;
}): BusinessAdjustmentDelta[] {
  const current = new Map<string, bigint>(input.booked ?? []);
  addUnits(current, input.original.currency, centsToUnits(input.original.amountCents));
  const wanted = new Map<string, bigint>();
  if (input.target) wanted.set(input.target.currency, centsToUnits(input.target.amountCents));
  const currencies = [...new Set([...current.keys(), ...wanted.keys()])].sort();
  const deltas: BusinessAdjustmentDelta[] = [];
  for (const currency of currencies) {
    const delta = (wanted.get(currency) ?? 0n) - (current.get(currency) ?? 0n);
    if (delta !== 0n) deltas.push({ currency, amountCents: unitsToCents(delta) });
  }
  return deltas;
}

/** An adjustment the batch writer decided on: the row it corrects and the deltas. */
export interface BusinessPendingAdjustment {
  original: BusinessAdjustedRow;
  deltas: BusinessAdjustmentDelta[];
}

/**
 * A new key in a closed month (pure): the zero row that holds it in that month (final, like the month's other rows) and
 * the adjustment of its amount, null when nothing is to book (a zero amount, or adjustments already booked to it).
 */
export function businessClosedMonthNewKey(
  state: BusinessClosedMonthLedger,
  insert: LedgerInsert & { amountCents: string; currency: string; dedupeKey: string; day: BusinessDay; direction: string; category: string },
): { placeholder: LedgerInsert; pending: BusinessPendingAdjustment | null } {
  const zero = unitsToCents(0n);
  const placeholder: LedgerInsert = { ...insert, amountCents: zero, usdCents: zero, certainty: "final" };
  const deltas = businessClosedMonthDeltas({
    original: { amountCents: zero, currency: insert.currency },
    booked: state.booked.get(insert.dedupeKey),
    target: { amountCents: insert.amountCents, currency: insert.currency },
  });
  if (deltas.length === 0) return { placeholder, pending: null };
  return {
    placeholder,
    pending: {
      original: {
        dedupeKey: insert.dedupeKey,
        day: insert.day,
        revision: 1,
        direction: insert.direction,
        category: insert.category,
        areaId: insert.areaId ?? null,
        projectId: insert.projectId ?? null,
        roadmapItemId: insert.roadmapItemId ?? null,
        businessCampaignId: insert.businessCampaignId ?? null,
        country: insert.country ?? null,
        subscriptionKind: insert.subscriptionKind ?? null,
        acquisition: insert.acquisition ?? null,
      },
      deltas,
    },
  };
}

/** The booking days each currency of the pending adjustments needs a rate for (the batch writer reads them, §3.5). */
export function businessAdjustmentRateNeeds(
  state: BusinessClosedMonthLedger,
  pending: readonly BusinessPendingAdjustment[],
): Map<string, BusinessDay[]> {
  const needs = new Map<string, Set<BusinessDay>>();
  for (const entry of pending) {
    const day = priorPeriodBookingDay(businessMonthOfDay(entry.original.day), state.closed);
    for (const delta of entry.deltas) needs.set(delta.currency, (needs.get(delta.currency) ?? new Set()).add(day));
  }
  return new Map([...needs].map(([currency, days]) => [currency, [...days].sort()]));
}

/** The common columns of an adjustment row: the corrected row's links, the booking day, the month and the key. */
function adjustmentBase(
  original: BusinessAdjustedRow,
  closed: ReadonlySet<BusinessMonth>,
  revision: number,
  companyId: string,
  now: Date,
): Omit<LedgerInsert, "amountCents" | "currency" | "fxRate" | "usdCents" | "writerKind"> {
  const month = businessMonthOfDay(original.day);
  return {
    companyId,
    day: priorPeriodBookingDay(month, closed),
    direction: original.direction,
    category: original.category,
    entryKind: "prior_period_adjustment",
    areaId: original.areaId,
    projectId: original.projectId,
    roadmapItemId: original.roadmapItemId,
    businessCampaignId: original.businessCampaignId,
    country: original.country,
    subscriptionKind: original.subscriptionKind,
    acquisition: original.acquisition,
    // The booking month is open: estimated until it closes (H7).
    certainty: "estimated",
    dedupeKey: priorPeriodAdjustmentKey(original.dedupeKey, revision),
    revision: 1,
    revisionHistory: [],
    firstReceivedAt: now,
    adjustsMonth: month,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * The adjustment rows of a source batch, priced with each booking day's rate (`rates`: currency → day → rate, read by
 * the caller through `ratesForDays`). Returns null when a rate is missing (the caller refuses the batch with
 * `fx_rate_missing`, as for any row of it). The keys take the next free revision of each original row.
 */
export function businessSourceAdjustmentRows(
  state: BusinessClosedMonthLedger,
  pending: readonly BusinessPendingAdjustment[],
  rates: ReadonlyMap<string, ReadonlyMap<BusinessDay, { rate: string; rateDay: BusinessDay | null; estimated: boolean } | null>>,
  meta: { companyId: string; sourceId: string; writerKind: string; sourceKeyId: string | null; batchKey: string; now: Date },
): LedgerInsert[] | null {
  const rows: LedgerInsert[] = [];
  for (const entry of pending) {
    const keys = [...(state.keys.get(entry.original.dedupeKey) ?? [])];
    for (const delta of entry.deltas) {
      const revision = nextPriorPeriodRevision(entry.original.revision, keys, entry.original.dedupeKey);
      const base = adjustmentBase(entry.original, state.closed, revision, meta.companyId, meta.now);
      const fx = rates.get(delta.currency)?.get(base.day) ?? null;
      if (!fx) return null;
      keys.push(base.dedupeKey);
      rows.push({
        ...base,
        sourceId: meta.sourceId,
        amountCents: delta.amountCents,
        currency: delta.currency,
        fxRate: fx.rate,
        fxRateDay: fx.rateDay,
        fxEstimated: fx.estimated,
        usdCents: multiplyCentsByRate(delta.amountCents, fx.rate),
        writerKind: meta.writerKind,
        sourceKeyId: meta.sourceKeyId,
        batchKey: meta.batchKey,
      });
    }
    state.keys.set(entry.original.dedupeKey, keys);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The exchange-rate recompute (§3.5)
// ---------------------------------------------------------------------------

/** A closed month's row of one currency whose USD may need an exchange-rate adjustment. */
export interface BusinessClosedFxCandidate extends BusinessAdjustedRow {
  id: string;
  amountCents: string;
  usdCents: string;
  /** The rate §3.5 gives the row's day now (the latest on or before it). */
  rate: string;
}

/** The closed months from `from`'s month on, and every closed month after them (for the booking day). */
export interface BusinessClosedFxPlan {
  closed: Set<BusinessMonth>;
  candidates: BusinessClosedFxCandidate[];
  /** Live exchange-rate adjustments per original key (USD units) and every adjustment key per original key. */
  fxBooked: Map<string, bigint>;
  keys: Map<string, string[]>;
}

function trimRate(value: string): string {
  const text = String(value).trim();
  if (!text.includes(".")) return text;
  const trimmed = text.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed === "" ? "0" : trimmed;
}

/**
 * The rows of `currency` in closed months from `from` on that a recompute would have repriced (their stored rate is no
 * longer the rate of their day) or that carry a live exchange-rate adjustment (the rate may have gone back), at most
 * `take`; with the adjustments already booked for them. Run under the month lock and the currency's write lock.
 */
export async function loadBusinessClosedFxPlan(
  tx: DbTransaction,
  input: { companyId: string; currency: string; from: BusinessDay; take: number },
): Promise<BusinessClosedFxPlan> {
  const { companyId, currency, from } = input;
  const closed = await loadClosedBusinessMonths(tx, companyId, businessMonthOfDay(from));
  const plan: BusinessClosedFxPlan = { closed, candidates: [], fxBooked: new Map(), keys: new Map() };
  if (closed.size === 0 || currency === BUSINESS_REPORTING_CURRENCY || input.take <= 0) return plan;
  const months = [...closed];
  const t = businessLedgerEntries;
  const adjustments = await tx
    .select({ dedupeKey: t.dedupeKey, usdCents: t.usdCents, writerKind: t.writerKind, voidedAt: t.voidedAt })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.entryKind, "prior_period_adjustment"), inArray(t.adjustsMonth, months)));
  const adjustedKeys = new Set<string>();
  for (const row of adjustments) {
    const parsed = parsePriorPeriodAdjustmentKey(row.dedupeKey);
    if (!parsed) continue;
    plan.keys.set(parsed.originalKey, [...(plan.keys.get(parsed.originalKey) ?? []), row.dedupeKey]);
    if (row.voidedAt || row.writerKind !== "system") continue;
    plan.fxBooked.set(parsed.originalKey, (plan.fxBooked.get(parsed.originalKey) ?? 0n) + centsToUnits(row.usdCents));
    adjustedKeys.add(parsed.originalKey);
  }
  const monthList = sql.join(months.map((month) => sql`${month}`), sql`, `);
  const withAdjustment: SQL = adjustedKeys.size === 0
    ? sql`false`
    : sql`e.dedupe_key in (${sql.join([...adjustedKeys].map((key) => sql`${key}`), sql`, `)})`;
  const rows = await tx.execute<{
    id: string; dedupe_key: string; day: string; revision: number; amount_cents: string; usd_cents: string; rate: string;
    direction: string; category: string; area_id: string | null; project_id: string | null; roadmap_item_id: string | null;
    business_campaign_id: string | null; country: string | null; subscription_kind: string | null; acquisition: string | null;
  }>(sql`
    select e.id, e.dedupe_key, e.day::text as day, e.revision, e.amount_cents::text as amount_cents, e.usd_cents::text as usd_cents,
      r.usd_per_unit::text as rate, e.direction, e.category, e.area_id, e.project_id, e.roadmap_item_id, e.business_campaign_id,
      e.country, e.subscription_kind, e.acquisition
    from business_ledger_entries e
    join lateral (
      select fr.day, fr.usd_per_unit from business_fx_rates fr
      where fr.company_id = e.company_id and fr.currency = e.currency and fr.day <= e.day
      order by fr.day desc
      limit 1
    ) r on true
    where e.company_id = ${companyId} and e.currency = ${currency} and e.voided_at is null and e.day >= ${from}::date
      and to_char(e.day, 'YYYY-MM') in (${monthList})
      and (e.fx_rate_day is distinct from r.day or e.fx_rate <> r.usd_per_unit or ${withAdjustment})
    order by e.day, e.id
    limit ${input.take}`);
  plan.candidates = Array.from(rows, (row) => ({
    id: row.id,
    dedupeKey: row.dedupe_key,
    day: row.day,
    revision: Number(row.revision),
    amountCents: normalizeCents(row.amount_cents),
    usdCents: normalizeCents(row.usd_cents),
    rate: trimRate(row.rate),
    direction: row.direction,
    category: row.category,
    areaId: row.area_id,
    projectId: row.project_id,
    roadmapItemId: row.roadmap_item_id,
    businessCampaignId: row.business_campaign_id,
    country: row.country,
    subscriptionKind: row.subscription_kind,
    acquisition: row.acquisition,
  }));
  return plan;
}

/**
 * The USD adjustment rows of a recompute's closed-month candidates: for each row, its amount at the applicable rate less
 * its USD and its live exchange-rate adjustments; nothing when that is zero. Pure.
 */
export function businessClosedFxRows(plan: BusinessClosedFxPlan, companyId: string, now: Date): LedgerInsert[] {
  const rows: LedgerInsert[] = [];
  for (const candidate of plan.candidates) {
    const target = centsToUnits(multiplyCentsByRate(candidate.amountCents, candidate.rate));
    const current = centsToUnits(candidate.usdCents) + (plan.fxBooked.get(candidate.dedupeKey) ?? 0n);
    const delta = target - current;
    if (delta === 0n) continue;
    const keys = plan.keys.get(candidate.dedupeKey) ?? [];
    const revision = nextPriorPeriodRevision(candidate.revision, keys, candidate.dedupeKey);
    const base = adjustmentBase(candidate, plan.closed, revision, companyId, now);
    plan.keys.set(candidate.dedupeKey, [...keys, base.dedupeKey]);
    plan.fxBooked.set(candidate.dedupeKey, (plan.fxBooked.get(candidate.dedupeKey) ?? 0n) + delta);
    const cents = unitsToCents(delta);
    rows.push({
      ...base,
      sourceId: null,
      amountCents: cents,
      currency: BUSINESS_REPORTING_CURRENCY,
      fxRate: "1",
      fxRateDay: null,
      fxEstimated: false,
      usdCents: cents,
      writerKind: "system",
      sourceKeyId: null,
      batchKey: null,
    });
  }
  return rows;
}
