/**
 * Fork (finance): exchange rates (doc/business-finance.md §3.5, §2.3.12, §6.3.3).
 *
 * Rates are typed by the owner (`business_fx_rates`); there is no outside FX service. A day uses its own
 * rate (`fx_estimated = false`), else the latest earlier rate (`fx_estimated = true`, "son bilinen kur"),
 * else there is no rate and the write is refused with `fx_rate_missing`. The read helpers are shared by the
 * batch writer (§6.6.6 step 1) and manual entries; the write side is `PUT /fx-rates` (`setBusinessFxRates`),
 * which stores rates and, in the same transaction, recomputes the non-voided rows of that currency whose
 * rate the new rates replace (§3.5), at most `BUSINESS_FX_RECOMPUTE_LIMIT` rows per call.
 *
 * One lock per company and currency keeps the recompute complete: every writer that prices a row takes it
 * shared (`rateFor`, `ratesForDays`; the batch writer and manual entries call them inside their transaction),
 * and `PUT /fx-rates` takes it exclusive before it reads the rows to recompute. So a row priced with an old
 * rate is either committed before the recompute reads (and is recomputed) or priced after the new rate
 * committed. Locks are transaction-scoped advisory locks; a caller that also locks ledger rows takes the
 * currency lock first (the void route does), so the two lock kinds always come in one order.
 *
 * Fork (finance, phase 3, §3.5): `PUT /fx-rates` takes the company's month lock (shared) before the currency locks, and a
 * row of a closed month is never repriced: its USD difference is booked as a prior-period adjustment in USD in the first
 * open month (`month-adjustments.ts`), counted `adjustedEntries` in the answer and the activity row when there are any.
 */
import { and, asc, desc, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import { authUsers, businessFxRates, businessLedgerEntries, type Db } from "@paperclipai/db";
import {
  BUSINESS_REPORTING_CURRENCY,
  compareDecimal,
  multiplyCentsByRate,
  normalizeCents,
  type BusinessDay,
  type BusinessFxRatesQuery,
  type BusinessFxRatesResponse,
  type BusinessFxRatesSetBody,
  type BusinessFxRatesSetResult,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError } from "./access.js";
import { businessClosedFxRows, loadBusinessClosedFxPlan, type BusinessClosedFxPlan } from "./month-adjustments.js";
import { lockBusinessMonths } from "./month-locks.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type FxReader = Pick<Db | DbTransaction, "select" | "execute">;
type FxLocker = Pick<Db | DbTransaction, "execute">;

/** USD per one unit of the currency, the day of that rate (null for USD) and whether it was the last known one. */
export interface BusinessFxRate {
  rate: string;
  rateDay: BusinessDay | null;
  estimated: boolean;
}

export const BUSINESS_USD_FX_RATE: BusinessFxRate = Object.freeze({ rate: "1", rateDay: null, estimated: false });

/** Rows one `PUT /fx-rates` may recompute (§3.5); more answer 422 `fx_recompute_too_large` (split the range). */
export const BUSINESS_FX_RECOMPUTE_LIMIT = 20_000;
/** Rows `GET /fx-rates` returns at most, newest day first. */
export const BUSINESS_FX_RATES_LIST_LIMIT = 1_000;
const MAX_HISTORY = 20;
const UPDATE_CHUNK = 500;
const UPSERT_CHUNK = 200;

/**
 * `numeric(24,12)` text without trailing zeros ("32.150000000000" → "32.15", "1.000000000000" → "1"), the form
 * `multiplyCentsByRate` reads and the responses carry.
 */
export function normalizeBusinessRate(value: string): string {
  const text = String(value).trim();
  if (!text.includes(".")) return text;
  const trimmed = text.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed === "" ? "0" : trimmed;
}

/**
 * The company and currency lock (see the file comment): `read` is taken by every writer that prices a row,
 * `write` by `PUT /fx-rates`. Transaction-scoped; outside a transaction it lasts one statement.
 */
export async function lockBusinessFxRates(db: FxLocker, companyId: string, currency: string, mode: "read" | "write"): Promise<void> {
  const key = `paperclip:business-finance:fx:${companyId}:${currency}`;
  if (mode === "write") await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  else await db.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`);
}

/** The rate for one currency and day (§3.5 `rateFor`); null when no rate exists on or before the day. */
export async function rateFor(db: FxReader, companyId: string, currency: string, day: BusinessDay): Promise<BusinessFxRate | null> {
  if (currency === BUSINESS_REPORTING_CURRENCY) return BUSINESS_USD_FX_RATE;
  await lockBusinessFxRates(db, companyId, currency, "read");
  const [row] = await db
    .select({ day: businessFxRates.day, usdPerUnit: businessFxRates.usdPerUnit })
    .from(businessFxRates)
    .where(and(eq(businessFxRates.companyId, companyId), eq(businessFxRates.currency, currency), lte(businessFxRates.day, day)))
    .orderBy(desc(businessFxRates.day))
    .limit(1);
  if (!row) return null;
  return { rate: normalizeBusinessRate(row.usdPerUnit), rateDay: row.day, estimated: row.day !== day };
}

/**
 * Rates for many days of one currency with two queries (the batch writer converts a whole window): the
 * latest rate on or before the first day, then every rate up to the last day. A day without any rate on or
 * before it maps to null.
 */
export async function ratesForDays(
  db: FxReader,
  companyId: string,
  currency: string,
  days: Iterable<BusinessDay>,
): Promise<Map<BusinessDay, BusinessFxRate | null>> {
  const sorted = Array.from(new Set(days)).sort();
  const result = new Map<BusinessDay, BusinessFxRate | null>();
  if (sorted.length === 0) return result;
  if (currency === BUSINESS_REPORTING_CURRENCY) {
    for (const day of sorted) result.set(day, BUSINESS_USD_FX_RATE);
    return result;
  }
  await lockBusinessFxRates(db, companyId, currency, "read");
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const scope = and(eq(businessFxRates.companyId, companyId), eq(businessFxRates.currency, currency));
  const [before] = await db
    .select({ day: businessFxRates.day, usdPerUnit: businessFxRates.usdPerUnit })
    .from(businessFxRates)
    .where(and(scope, lte(businessFxRates.day, first)))
    .orderBy(desc(businessFxRates.day))
    .limit(1);
  const later = await db
    .select({ day: businessFxRates.day, usdPerUnit: businessFxRates.usdPerUnit })
    .from(businessFxRates)
    .where(and(scope, gt(businessFxRates.day, first), lte(businessFxRates.day, last)))
    .orderBy(asc(businessFxRates.day));
  const rows = before ? [before, ...later] : later;
  let index = -1;
  for (const day of sorted) {
    while (index + 1 < rows.length && rows[index + 1]!.day <= day) index++;
    const row = index >= 0 ? rows[index]! : null;
    result.set(day, row ? { rate: normalizeBusinessRate(row.usdPerUnit), rateDay: row.day, estimated: row.day !== day } : null);
  }
  return result;
}

// ---------------------------------------------------------------------------
// §6.3.3 GET /fx-rates
// ---------------------------------------------------------------------------

/**
 * `GET /fx-rates?currency=&from=&to=` (owner): the typed rates, newest day first (then by currency), at most
 * `BUSINESS_FX_RATES_LIST_LIMIT` rows. 400 `invalid_query` when `from` is after `to`.
 */
export async function listBusinessFxRates(db: Db, companyId: string, query: BusinessFxRatesQuery): Promise<BusinessFxRatesResponse> {
  if (query.from && query.to && query.from > query.to) throw financeError("invalid_query", "from must not be after to");
  const conditions = [eq(businessFxRates.companyId, companyId)];
  if (query.currency) conditions.push(eq(businessFxRates.currency, query.currency));
  if (query.from) conditions.push(gte(businessFxRates.day, query.from));
  if (query.to) conditions.push(lte(businessFxRates.day, query.to));
  const rows = await db
    .select({
      day: businessFxRates.day,
      currency: businessFxRates.currency,
      usdPerUnit: businessFxRates.usdPerUnit,
      enteredByName: authUsers.name,
      updatedAt: businessFxRates.updatedAt,
    })
    .from(businessFxRates)
    .leftJoin(authUsers, eq(authUsers.id, businessFxRates.enteredByUserId))
    .where(and(...conditions))
    .orderBy(desc(businessFxRates.day), asc(businessFxRates.currency))
    .limit(BUSINESS_FX_RATES_LIST_LIMIT);
  return {
    rates: rows.map((row) => ({
      day: row.day,
      currency: row.currency,
      usdPerUnit: normalizeBusinessRate(row.usdPerUnit),
      enteredByName: row.enteredByName ?? null,
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

// ---------------------------------------------------------------------------
// §6.3.3 PUT /fx-rates and the §3.5 recompute
// ---------------------------------------------------------------------------

type RevisionEntry = { at: string; amountCents: string; usdCents: string; batchKey: string | null };

interface RecomputeCandidate {
  id: string;
  amountCents: string;
  usdCents: string;
  day: BusinessDay;
  revision: number;
  revisionHistory: RevisionEntry[];
  batchKey: string | null;
  rateDay: BusinessDay;
  rate: string;
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

function parseHistory(value: unknown): RevisionEntry[] {
  const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
  return Array.isArray(parsed) ? (parsed as RevisionEntry[]) : [];
}

/**
 * The rows of one currency, from `from` on, whose stored rate is no longer the rate §3.5 gives their day (the
 * latest rate on or before it, which this transaction just stored): rows that used an older or estimated rate,
 * and rows priced with a rate whose value changed. Voided rows and rows of a closed month are left as they are
 * (phase 3 books a prior-period adjustment for the latter). Reads `take` rows at most.
 */
async function recomputeCandidates(
  tx: DbTransaction,
  companyId: string,
  currency: string,
  from: BusinessDay,
  take: number,
): Promise<RecomputeCandidate[]> {
  const rows = await tx.execute<{
    id: string;
    amount_cents: string;
    usd_cents: string;
    day: string;
    revision: number;
    revision_history: string;
    batch_key: string | null;
    rate_day: string;
    rate: string;
  }>(sql`
    select e.id, e.amount_cents::text as amount_cents, e.usd_cents::text as usd_cents, e.day::text as day,
      e.revision, e.revision_history::text as revision_history, e.batch_key,
      r.day::text as rate_day, r.usd_per_unit::text as rate
    from business_ledger_entries e
    join lateral (
      select fr.day, fr.usd_per_unit from business_fx_rates fr
      where fr.company_id = e.company_id and fr.currency = e.currency and fr.day <= e.day
      order by fr.day desc
      limit 1
    ) r on true
    where e.company_id = ${companyId} and e.currency = ${currency} and e.voided_at is null and e.day >= ${from}::date
      and (e.fx_rate_day is distinct from r.day or e.fx_rate <> r.usd_per_unit)
      and not exists (
        select 1 from business_month_closes c
        where c.company_id = e.company_id and c.state = 'closed' and c.month = to_char(e.day, 'YYYY-MM')
      )
    order by e.day, e.id
    limit ${take}`);
  return Array.from(rows, (row) => ({
    id: row.id,
    amountCents: normalizeCents(row.amount_cents),
    usdCents: normalizeCents(row.usd_cents),
    day: row.day,
    revision: Number(row.revision),
    revisionHistory: parseHistory(row.revision_history),
    batchKey: row.batch_key ?? null,
    rateDay: row.rate_day,
    rate: normalizeBusinessRate(row.rate),
  }));
}

/**
 * Writes the new rate, rate day, estimated flag and USD amount of each candidate, with `revision + 1` and a
 * history entry of the previous value (newest last, at most 20), as the batch writer does. A row that changed
 * since it was read (another revision, or voided meanwhile) is skipped. Returns the number of rows written.
 */
async function applyRecompute(tx: DbTransaction, companyId: string, candidates: readonly RecomputeCandidate[], now: Date): Promise<number> {
  const at = now.toISOString();
  let written = 0;
  for (const part of chunked(candidates, UPDATE_CHUNK)) {
    const values = part.map((row) => {
      const history = [...row.revisionHistory, { at, amountCents: row.amountCents, usdCents: row.usdCents, batchKey: row.batchKey }];
      const kept = history.slice(Math.max(0, history.length - MAX_HISTORY));
      const usdCents = multiplyCentsByRate(row.amountCents, row.rate);
      return sql`(${row.id}::uuid, ${row.rate}::numeric, ${row.rateDay}::date, ${row.rateDay !== row.day}::boolean, ${usdCents}::numeric, ${JSON.stringify(kept)}::jsonb, ${row.revision}::integer)`;
    });
    const result = await tx.execute<{ id: string }>(sql`
      update business_ledger_entries as e set
        fx_rate = v.fx_rate, fx_rate_day = v.fx_rate_day, fx_estimated = v.fx_estimated, usd_cents = v.usd_cents,
        revision = e.revision + 1, revision_history = v.revision_history, updated_at = ${at}::timestamptz
      from (values ${sql.join(values, sql`, `)})
        as v(id, fx_rate, fx_rate_day, fx_estimated, usd_cents, revision_history, expected_revision)
      where e.id = v.id and e.company_id = ${companyId} and e.revision = v.expected_revision and e.voided_at is null
      returning e.id`);
    written += Array.from(result).length;
  }
  return written;
}

export interface SetBusinessFxRatesInput {
  companyId: string;
  userId: string;
  body: BusinessFxRatesSetBody;
  now: Date;
  /** Tests lower it; `BUSINESS_FX_RECOMPUTE_LIMIT` otherwise. */
  recomputeLimit?: number;
}

/**
 * `PUT /fx-rates` (owner, §6.3.3): stores the rates that are new or changed (an equal rate is left as it is) and,
 * in the same transaction, recomputes every non-voided row of each changed currency from its first changed day on
 * whose rate the new rates replace (§3.5): new `fx_rate`, `fx_rate_day`, `fx_estimated` and `usd_cents`, with a
 * revision and a history entry. More than the limit of rows to recompute refuses the whole call with 422
 * `fx_recompute_too_large` (nothing is saved; split the range). One activity row
 * `business_finance.fx_rates_set { count, currencies, from, to, recomputedEntries }` (no rates or amounts, H11)
 * unless nothing changed.
 */
export async function setBusinessFxRates(db: Db, input: SetBusinessFxRatesInput): Promise<BusinessFxRatesSetResult> {
  const { companyId, userId, body, now } = input;
  const limit = input.recomputeLimit ?? BUSINESS_FX_RECOMPUTE_LIMIT;
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    const currencies = [...new Set(body.rates.map((rate) => rate.currency))].sort();
    // Fork (finance, phase 3): the month lock (shared) before the currency locks, the one order of every writer.
    await lockBusinessMonths(tx, companyId, "read");
    // One order for every caller that takes several currency locks.
    for (const currency of currencies) await lockBusinessFxRates(tx, companyId, currency, "write");
    const days = [...new Set(body.rates.map((rate) => rate.day))];
    const existing = await tx
      .select({ day: businessFxRates.day, currency: businessFxRates.currency, usdPerUnit: businessFxRates.usdPerUnit })
      .from(businessFxRates)
      .where(and(eq(businessFxRates.companyId, companyId), inArray(businessFxRates.currency, currencies), inArray(businessFxRates.day, days)));
    const stored = new Map(existing.map((row) => [`${row.currency}:${row.day}`, row.usdPerUnit]));
    const changed = body.rates.filter((rate) => {
      const previous = stored.get(`${rate.currency}:${rate.day}`);
      return previous === undefined || compareDecimal(previous, rate.usdPerUnit) !== 0;
    });
    if (changed.length === 0) return { saved: 0, recomputedEntries: 0 };

    for (const part of chunked(changed, UPSERT_CHUNK)) {
      await tx
        .insert(businessFxRates)
        .values(part.map((rate) => ({
          companyId,
          day: rate.day,
          currency: rate.currency,
          usdPerUnit: rate.usdPerUnit,
          source: "manual",
          enteredByUserId: userId,
          createdAt: now,
          updatedAt: now,
        })))
        .onConflictDoUpdate({
          target: [businessFxRates.companyId, businessFxRates.currency, businessFxRates.day],
          set: {
            usdPerUnit: sql`excluded.usd_per_unit`,
            source: "manual",
            enteredByUserId: sql`excluded.entered_by_user_id`,
            updatedAt: now,
          },
        });
    }

    const firstChangedDay = new Map<string, BusinessDay>();
    for (const rate of changed) {
      const first = firstChangedDay.get(rate.currency);
      if (first === undefined || rate.day < first) firstChangedDay.set(rate.currency, rate.day);
    }
    const changedCurrencies = [...firstChangedDay.keys()].sort();
    const candidates: RecomputeCandidate[] = [];
    for (const currency of changedCurrencies) {
      candidates.push(...await recomputeCandidates(tx, companyId, currency, firstChangedDay.get(currency)!, limit - candidates.length + 1));
      if (candidates.length > limit) {
        throw financeError(
          "fx_recompute_too_large",
          `Bu kurlar ${limit.toLocaleString("tr-TR")} kayıttan fazlasını yeniden hesaplatır; aralığı bölerek gir`,
          { limit },
        );
      }
    }
    // Fork (finance, phase 3): rows of closed months get a USD adjustment instead; they count against the same limit.
    const closedPlans: BusinessClosedFxPlan[] = [];
    let closedCount = 0;
    for (const currency of changedCurrencies) {
      const plan = await loadBusinessClosedFxPlan(tx, { companyId, currency, from: firstChangedDay.get(currency)!, take: limit - candidates.length - closedCount + 1 });
      closedCount += plan.candidates.length;
      if (candidates.length + closedCount > limit) {
        throw financeError(
          "fx_recompute_too_large",
          `Bu kurlar ${limit.toLocaleString("tr-TR")} kayıttan fazlasını yeniden hesaplatır; aralığı bölerek gir`,
          { limit },
        );
      }
      closedPlans.push(plan);
    }
    const recomputedEntries = await applyRecompute(tx, companyId, candidates, now);
    const adjustmentRows = closedPlans.flatMap((plan) => businessClosedFxRows(plan, companyId, now));
    for (const part of chunked(adjustmentRows, UPSERT_CHUNK)) await tx.insert(businessLedgerEntries).values(part);
    const adjusted = adjustmentRows.length > 0 ? { adjustedEntries: adjustmentRows.length } : {};
    const changedDays = changed.map((rate) => rate.day).sort();
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.fx_rates_set",
        entityType: "business_ledger_entry",
        entityId: companyId,
        details: {
          count: changed.length,
          currencies: changedCurrencies,
          from: changedDays[0]!,
          to: changedDays[changedDays.length - 1]!,
          recomputedEntries,
          ...adjusted,
        },
      },
      publications,
    );
    return { saved: changed.length, recomputedEntries, ...adjusted };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}
