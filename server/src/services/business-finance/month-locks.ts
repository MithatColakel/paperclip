/**
 * Fork (finance, phase 3): the company's month lock and the closed-month lookups every writer of ledger rows shares
 * (doc/business-finance.md §6.5, §6.6.6 step 6, §2.3.13). A light file on purpose: the batch writer (`ingest.ts`), the
 * manual entries and voids (`ledger-write.ts`), the exchange-rate recompute (`fx.ts`), decision B's attach
 * (`ledger-default-area.ts`), the campaign mapping's spend move (`campaigns.ts`, phase-3 integration decision 3), the
 * late store report's adjustments (`month-store-reports.ts`, decision 4) and the month close itself (`month-close.ts`)
 * import it without an import cycle.
 *
 * **The month lock.** `paperclip:business-finance:months:<companyId>`, a transaction-scoped advisory lock. Every writer
 * that decides by "is this day's month closed?" takes it shared (`read`) before it reads the closed months and holds it
 * to commit; the close, the reopen and a reminder dismissal take it exclusive (`write`). So a month never closes between
 * a writer's check and its write: the close waits for writers in flight, and a writer that starts later sees the close.
 * Lock order (one order for every writer): the company's area lock and the batch writer's source locks first, then this
 * lock, then the exchange-rate locks (`fx.ts`), then row locks. The close takes nothing before it and never inserts a row
 * that references a source, so a batch that holds its source row while it waits here never blocks the close.
 *
 * **Closed months.** `business_month_closes.state = 'closed'`. Closes run oldest first and a reopen undoes only the
 * newest closed month (§6.5), so the closed months are one run; "the first open month after M" still skips every closed
 * month after M, whatever the run looks like (§13.3 item 27: prior-period adjustments are dated the first day of the
 * first open month).
 *
 * **Prior-period adjustment keys.** `ppa:<original dedupe key>:r<revision>` (§6.6.5). The revision numbers the original
 * row's values: the original's own revision, then each adjustment (an ingest re-send and an exchange-rate correction
 * alike) takes the next one, so two adjustments of one row never share a key.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { businessMonthCloses, type Db } from "@paperclipai/db";
import { businessAddMonths, businessMonthFirstDay, type BusinessDay, type BusinessMonth } from "@paperclipai/shared";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type MonthLocker = Pick<Db | DbTransaction, "execute">;
type MonthReader = Pick<Db | DbTransaction, "select">;

/** The advisory key of a company's month lock (see the file comment). */
export function businessMonthsLockKey(companyId: string): string {
  return `paperclip:business-finance:months:${companyId}`;
}

/**
 * The company's month lock: `read` (shared) for every writer that books by a day's month, `write` (exclusive) for the
 * close, the reopen and a reminder dismissal. Transaction-scoped; outside a transaction it lasts one statement.
 */
export async function lockBusinessMonths(db: MonthLocker, companyId: string, mode: "read" | "write"): Promise<void> {
  const key = businessMonthsLockKey(companyId);
  if (mode === "write") await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  else await db.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`);
}

/** The company's closed months, every one or (with `fromMonth`) from that month on. */
export async function loadClosedBusinessMonths(
  executor: MonthReader,
  companyId: string,
  fromMonth?: BusinessMonth,
): Promise<Set<BusinessMonth>> {
  const rows = await executor
    .select({ month: businessMonthCloses.month })
    .from(businessMonthCloses)
    .where(and(
      eq(businessMonthCloses.companyId, companyId),
      eq(businessMonthCloses.state, "closed"),
      fromMonth === undefined ? undefined : gte(businessMonthCloses.month, fromMonth),
    ));
  return new Set(rows.map((row) => row.month));
}

/** Which of `months` are closed (one query; an empty list reads nothing). */
export async function closedBusinessMonthsAmong(
  executor: MonthReader,
  companyId: string,
  months: Iterable<BusinessMonth>,
): Promise<Set<BusinessMonth>> {
  const wanted = [...new Set(months)];
  if (wanted.length === 0) return new Set();
  const rows = await executor
    .select({ month: businessMonthCloses.month })
    .from(businessMonthCloses)
    .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.state, "closed"), inArray(businessMonthCloses.month, wanted)));
  return new Set(rows.map((row) => row.month));
}

/** The first month after `month` that is not closed (pure; at most 1,200 months are skipped). */
export function firstOpenBusinessMonthAfter(month: BusinessMonth, closed: ReadonlySet<BusinessMonth>): BusinessMonth {
  let target = businessAddMonths(month, 1);
  for (let guard = 0; closed.has(target) && guard < 1200; guard++) target = businessAddMonths(target, 1);
  return target;
}

/** The day a prior-period adjustment of a closed month is booked on: the first day of the first open month after it. */
export function priorPeriodBookingDay(month: BusinessMonth, closed: ReadonlySet<BusinessMonth>): BusinessDay {
  return businessMonthFirstDay(firstOpenBusinessMonthAfter(month, closed));
}

const PPA_KEY = /^ppa:(.+):r([1-9]\d{0,8})$/;

/** `ppa:<original dedupe key>:r<revision>` (§6.6.5). */
export function priorPeriodAdjustmentKey(originalKey: string, revision: number): string {
  return `ppa:${originalKey}:r${revision}`;
}

/** The original key and revision of a prior-period adjustment key; null for any other key. */
export function parsePriorPeriodAdjustmentKey(key: string): { originalKey: string; revision: number } | null {
  const match = PPA_KEY.exec(key);
  return match ? { originalKey: match[1]!, revision: Number(match[2]) } : null;
}

/**
 * The next free revision of an original row's values: one past its own revision and past every adjustment key of it
 * (voided ones too: a voided row keeps its key in the unique index).
 */
export function nextPriorPeriodRevision(originalRevision: number, adjustmentKeys: Iterable<string>, originalKey: string): number {
  let highest = originalRevision;
  for (const key of adjustmentKeys) {
    const parsed = parsePriorPeriodAdjustmentKey(key);
    if (parsed && parsed.originalKey === originalKey && parsed.revision > highest) highest = parsed.revision;
  }
  return highest + 1;
}
