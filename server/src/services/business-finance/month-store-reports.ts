/**
 * Fork (finance, phase-3 integration, decision 4, 2026-11-29): a store payout report that arrives for a closed month
 * (doc/business-finance.md §6.6.6 steps 6 and 9, §6.5, §13.3 item 27). The month keeps its figures: the batch writer
 * stores the report on the month row as before (`ingest.ts`), and its difference is booked like a changed row's, as
 * prior-period adjustments in the first open month.
 *
 * Per line of the report's product (the close adjustment's line, `close:<month>:<category>:<project|->:-`, §6.6.5): the
 * report's figure in USD at the rate of the month's last day (as the close converts it) less what is booked for the
 * line: the month's own rows of that category and product without an area (the close's comparison rows,
 * `businessStoreReportComparedSql`), plus the line's close adjustment and the adjustments earlier late reports booked for
 * it. A line the report no longer names goes back to the month's rows (its close-kind rows to zero), as a new close
 * would write it. A line without a close adjustment gets a zero one in the month (final, the close's columns), so a
 * reopen folds the late adjustments into it (`month-close.ts`) and a new close recomputes it.
 *
 * Each adjustment is a `prior_period_adjustment` row in USD (rate 1), dated the first day of the first open month after
 * the month, `adjusts_month` = the month, key `ppa:<line key>:r<n>` (`BUSINESS_STORE_REPORT_ADJUSTMENT_PREFIX`),
 * estimated, written by the batch's writer with its source and key (a reopen folds writers `device` and `pull`). The
 * close of the month it is booked in leaves it out of its comparison with that month's own report: it corrects another
 * month, so the later close never cancels it. It runs inside the batch writer's transaction, under the source's lock
 * and the company's month lock taken shared (`month-locks.ts`). A report currency without a rate on or before the
 * month's last day refuses the batch with 422 `fx_rate_missing`, as the close refuses to close then.
 */
import { and, eq, gte, inArray, isNull, like, lte, sql, type SQL } from "drizzle-orm";
import { businessLedgerEntries, type Db } from "@paperclipai/db";
import {
  BUSINESS_REPORTING_CURRENCY,
  businessCategoryMeta,
  businessMonthFirstDay,
  businessMonthLastDay,
  centsToUnits,
  multiplyCentsByRate,
  unitsToCents,
  type BusinessLedgerCategory,
  type BusinessMonth,
} from "@paperclipai/shared";
import { ratesForDays } from "./fx.js";
import { ingestError } from "./ingest-plan.js";
import { monthCloseAdjustmentKey, storeReportLineTotals } from "./month-close-rules.js";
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

/** The ledger categories a store report's lines carry (§6.6.1 `storeReport`). */
const STORE_REPORT_CATEGORIES = ["customers_paid", "store_tax", "refunds", "store_commission"] as const satisfies readonly BusinessLedgerCategory[];

/** The key prefix of the adjustments late store reports book (`ppa:close:…`): close lines' prior-period adjustments. */
export const BUSINESS_STORE_REPORT_ADJUSTMENT_PREFIX = "ppa:close:";

/**
 * The rows a month's close compares with its store reports: every row of the month but its close adjustments and the
 * adjustments late store reports of earlier months booked in it (they correct another month, never this one's sales).
 * A SQL condition on `business_ledger_entries`; the month and the other filters are the caller's.
 */
export function businessStoreReportComparedSql(): SQL {
  const t = businessLedgerEntries;
  return sql`not (${t.entryKind} = 'close_adjustment' or (${t.entryKind} = 'prior_period_adjustment' and ${t.dedupeKey} like ${`${BUSINESS_STORE_REPORT_ADJUSTMENT_PREFIX}%`}))`;
}

/** One line's booked parts: the month's compared rows, its close adjustment and its late adjustments (USD units). */
interface StoreLine {
  key: string;
  category: BusinessLedgerCategory;
  base: bigint;
  close: { revision: number; units: bigint; voided: boolean } | null;
  late: bigint;
  keys: string[];
}

/**
 * Books a store report of a closed month (see the file comment) and returns how many adjustment rows it wrote (the
 * batch counts them `adjusted`). A month that is not closed books nothing: its close reads the stored report.
 */
export async function bookBusinessClosedStoreReport(
  tx: Executor,
  input: {
    companyId: string;
    source: { id: string; projectId: string | null };
    report: { month: BusinessMonth; lines: ReadonlyArray<{ category: string; amountCents: string }> };
    currency: string;
    writer: { kind: "device" | "pull"; sourceKeyId: string | null; batchKey: string };
    now: Date;
  },
): Promise<number> {
  const { companyId, source, report, now } = input;
  const month = report.month;
  // Every closed month from this one on: the booking day skips the closed months after it too.
  const closed = await loadClosedBusinessMonths(tx, companyId, month);
  if (!closed.has(month)) return 0;
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  const fx = (await ratesForDays(tx, companyId, input.currency, [lastDay])).get(lastDay) ?? null;
  if (!fx) throw ingestError("fx_rate_missing", "No exchange rate exists for the store report's currency on or before the month's last day.");

  const lines = new Map<string, StoreLine>(STORE_REPORT_CATEGORIES.map((category) => {
    const key = monthCloseAdjustmentKey(month, category, source.projectId, null);
    return [key, { key, category, base: 0n, close: null, late: 0n, keys: [] }];
  }));
  const byCategory = new Map([...lines.values()].map((line) => [line.category as string, line]));
  const t = businessLedgerEntries;
  const baseRows = await tx
    .select({ category: t.category, usdCents: sql<string>`coalesce(sum(${t.usdCents}), 0)::text` })
    .from(t)
    .where(and(
      eq(t.companyId, companyId),
      isNull(t.voidedAt),
      gte(t.day, firstDay),
      lte(t.day, lastDay),
      inArray(t.category, [...STORE_REPORT_CATEGORIES]),
      source.projectId === null ? isNull(t.projectId) : eq(t.projectId, source.projectId),
      isNull(t.areaId),
      businessStoreReportComparedSql(),
    ))
    .groupBy(t.category);
  for (const row of baseRows) {
    const line = byCategory.get(row.category);
    if (line) line.base = centsToUnits(row.usdCents);
  }
  const closeRows = await tx
    .select({ dedupeKey: t.dedupeKey, usdCents: t.usdCents, revision: t.revision, voidedAt: t.voidedAt })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.entryKind, "close_adjustment"), eq(t.adjustsMonth, month), inArray(t.dedupeKey, [...lines.keys()])));
  for (const row of closeRows) {
    const line = lines.get(row.dedupeKey);
    if (line) line.close = { revision: row.revision, units: centsToUnits(row.usdCents), voided: row.voidedAt !== null };
  }
  const lateRows = await tx
    .select({ dedupeKey: t.dedupeKey, usdCents: t.usdCents, voidedAt: t.voidedAt })
    .from(t)
    .where(and(
      eq(t.companyId, companyId),
      eq(t.entryKind, "prior_period_adjustment"),
      eq(t.adjustsMonth, month),
      like(t.dedupeKey, `${BUSINESS_STORE_REPORT_ADJUSTMENT_PREFIX}${month}:%`),
    ));
  for (const row of lateRows) {
    const parsed = parsePriorPeriodAdjustmentKey(row.dedupeKey);
    const line = parsed ? lines.get(parsed.originalKey) : undefined;
    if (!line) continue;
    // Voided ones keep their key in the unique index (the next revision skips it) but count as not booked.
    line.keys.push(row.dedupeKey);
    if (row.voidedAt === null) line.late += centsToUnits(row.usdCents);
  }

  const targets = new Map<string, bigint>();
  for (const [category, cents] of storeReportLineTotals(report.lines)) {
    targets.set(category, centsToUnits(multiplyCentsByRate(cents, fx.rate)));
  }
  const day = priorPeriodBookingDay(month, closed);
  const placeholders: LedgerInsert[] = [];
  const adjustments: LedgerInsert[] = [];
  for (const line of lines.values()) {
    const closeUnits = line.close && !line.close.voided ? line.close.units : 0n;
    const booked = line.base + closeUnits + line.late;
    // A line the report does not name goes back to the month's rows, as a new close would leave it.
    const target = targets.get(line.category) ?? line.base;
    const delta = target - booked;
    if (delta === 0n) continue;
    const direction = businessCategoryMeta(line.category).direction;
    if (!line.close) {
      // The zero close adjustment a reopen folds the late adjustments into (the close's own columns).
      placeholders.push({
        companyId,
        day: lastDay,
        direction,
        category: line.category,
        entryKind: "close_adjustment",
        areaId: null,
        projectId: source.projectId,
        sourceId: null,
        amountCents: unitsToCents(0n),
        currency: BUSINESS_REPORTING_CURRENCY,
        fxRate: "1",
        fxRateDay: null,
        fxEstimated: false,
        usdCents: unitsToCents(0n),
        certainty: "final",
        dedupeKey: line.key,
        writerKind: "system",
        adjustsMonth: month,
        revision: 1,
        revisionHistory: [],
        firstReceivedAt: now,
        createdAt: now,
        updatedAt: now,
      });
    }
    const revision = nextPriorPeriodRevision(line.close?.revision ?? 1, line.keys, line.key);
    const cents = unitsToCents(delta);
    adjustments.push({
      companyId,
      day,
      direction,
      category: line.category,
      entryKind: "prior_period_adjustment",
      areaId: null,
      projectId: source.projectId,
      sourceId: source.id,
      amountCents: cents,
      currency: BUSINESS_REPORTING_CURRENCY,
      fxRate: "1",
      fxRateDay: null,
      fxEstimated: false,
      usdCents: cents,
      // The booking month is open: estimated until it closes (H7).
      certainty: "estimated",
      dedupeKey: priorPeriodAdjustmentKey(line.key, revision),
      writerKind: input.writer.kind,
      sourceKeyId: input.writer.sourceKeyId,
      batchKey: input.writer.batchKey,
      adjustsMonth: month,
      revision: 1,
      revisionHistory: [],
      firstReceivedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (placeholders.length > 0) await tx.insert(t).values(placeholders);
  if (adjustments.length > 0) await tx.insert(t).values(adjustments);
  return adjustments.length;
}
