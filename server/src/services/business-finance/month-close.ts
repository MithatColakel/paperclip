/**
 * Fork (finance, phase 3): the month close, Ay kapanışı (doc/business-finance.md §6.5, §2.3.13; draft FinansAyKapanisi).
 * Owner only; the routes are in `routes/business-finance-month-close.ts`.
 *
 * - `GET /month-closes/:month` (`getBusinessMonthClose`): a closed month answers what its close stored (the checklist,
 *   the estimated-against-final lines and the summary); any other month is computed now, in one read-only snapshot,
 *   from the rules of `month-close-rules.ts`: the connected automatic sources' days, the recurring invoices, the store
 *   payout reports, the in-app ad income, the two P&Ls (shared `computeProfitAndLoss`) and the summary, with the code the
 *   close or the reopen would refuse with now (`closeBlocker`, `reopenBlocker`).
 * - `POST …/close` (`closeBusinessMonth`): under the company's month lock taken exclusive (`month-locks.ts`), so no batch,
 *   entry, void or rate write is in flight. Refusals in this order: 422 `month_not_past` (only a month before the current
 *   one of the finance time zone), 409 `month_closed` (closed already), 409 `previous_month_open` (the month before is
 *   open and holds rows: closes run oldest first), 409 `month_not_ready` with `details.missing` (ids and keys only), 422
 *   `fx_rate_missing` (a store report in a currency without a rate). It writes one `close_adjustment` row per line where a
 *   store report's figure differs from the month's own rows (in USD, dated the month's last day, final, no source: it never
 *   waits for a batch's source row; the adjustments late store reports of earlier months booked in the month are left out
 *   of that comparison: phase-3 integration decision 4, `month-store-reports.ts`, where a report that arrives after the
 *   close books its difference, which a reopen folds into its line), recomputes the adjustments of an earlier close of
 *   the month (revision update; a line without evidence any more goes to zero), turns every estimated row of the month final, and stores the checklist, the
 *   lines and the summary. Activity `business_finance.month_closed { month, adjustments }` (a count).
 * - `POST …/reopen` (`reopenBusinessMonth`): only while the next month is open (409 `next_month_closed`); an open month
 *   changes nothing. The prior-period adjustments that sources and rate changes wrote for the month's rows are folded back
 *   into those rows (amount, rate of the day, revision and history) and voided with a fixed reason, so the month reads as
 *   if it had stayed open and a later re-send never counts a correction twice; an owner's own adjustment entries stay. The
 *   rows the close made final read estimated again: every source row and system adjustment of the month, and the rows a
 *   person typed that the close turned final (their ids are kept in the stored checklist, never sent). Activity
 *   `business_finance.month_reopened { month }` (plus `foldedAdjustments`, a count, when any were folded).
 * - `POST …/reminders/:recurringKey/dismiss` (`dismissBusinessMonthReminder`): "Girildi say" for one recurring invoice of
 *   the month (404 for a key the month does not expect, 409 `month_closed`); a second dismissal changes nothing. Activity
 *   `business_finance.reminder_dismissed { month, category }`: the recurring key holds the vendor's slug, and activity
 *   rows carry no names (H11), so only its category is logged.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { authUsers, businessLedgerEntries, businessMonthCloses, type Db } from "@paperclipai/db";
import {
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_REPORTING_CURRENCY,
  addDays,
  asOfDay as financeAsOfDay,
  businessAddMonths,
  businessCategoryMeta,
  businessMonthDays,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  businessSourceCarriesMoney,
  businessSourceProvision,
  centsToUnits,
  compareCents,
  computeProfitAndLoss,
  computeSubscriberMovement,
  effectiveCertainty,
  localDay,
  multiplyCentsByRate,
  normalizeCents,
  unitsToCents,
  type BusinessAcquisition,
  type BusinessCertainty,
  type BusinessDay,
  type BusinessLedgerCategory,
  type BusinessLedgerDirection,
  type BusinessMonth,
  type BusinessMonthClose,
  type BusinessMonthCloseSummary,
  type BusinessPnlRow,
  type BusinessSourceService,
  type BusinessSubscriptionKind,
  type PnlResult,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { loadBusinessBudgetMonth } from "./budgets.js";
import { rateFor, ratesForDays } from "./fx.js";
import { notReplacingSourceRowSql } from "./ledger-provenance.js";
import { BUSINESS_VALUE_ADJUSTMENT_WRITERS } from "./month-adjustments.js";
import {
  monthCloseAdjustmentKey,
  monthCloseAdjustments,
  monthCloseDiff,
  monthCloseEstimateRows,
  monthCloseEvidence,
  monthCloseInvoices,
  monthCloseMissing,
  monthCloseReady,
  monthCloseSourceCheck,
  monthCloseSummary,
  storeReportDiffPercent,
  storeReportLineTotals,
  type BusinessMonthCloseChecklist,
  type MonthCloseTarget,
} from "./month-close-rules.js";
import { closedBusinessMonthsAmong, lockBusinessMonths, parsePriorPeriodAdjustmentKey } from "./month-locks.js";
import { businessStoreReportComparedSql } from "./month-store-reports.js";
import { regularPullFrom } from "./pull-schedule.js";
import { businessReturnsViewOf, loadBusinessReturnsData } from "./returns.js";
import { loadBusinessCoveredRecurringKeys } from "./source-coverage.js";
import { buildSourceViews } from "./source-views.js";
import { financeTimeZone, listBusinessSources, type FinanceDbExecutor, type FinanceTx } from "./sources.js";
import { inFinanceReadSnapshot, loadFinanceAgentCost, loadFinanceLedgerAggregates, loadSubscriberMeasures, pnlSwitches } from "./summary.js";

type MonthRow = typeof businessMonthCloses.$inferSelect;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;
type HistoryEntry = { at: string; amountCents: string; usdCents: string; batchKey: string | null };

/** Recurring invoices older than this are not expected (the reminders' bound, `source-views.ts`). */
const INVOICE_HISTORY_DAYS = 400;
const MAX_HISTORY = 20;
const CHAIN_DEPTH = 50;
/** Sources that were connected owe their days (Hata included: its gap is real); a first setup or a disconnected one does not. */
const COUNTED_SOURCE_STATUSES: ReadonlySet<string> = new Set(["connected", "late", "expiring", "error"]);
/** The void reason of an adjustment a reopen folded back into its row (shown in Kayıtlar). */
export const BUSINESS_MONTH_REOPEN_VOID_REASON = "Ay yeniden açıldı; düzeltme asıl kayda işlendi";

/** What every month close call needs: the company, its settings row (null reads as the defaults) and the clock. */
export interface BusinessMonthCloseContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  now: Date;
}

interface MonthCloseClock {
  timeZone: string;
  /** Yesterday in the finance time zone (§3.4). */
  asOf: BusinessDay;
  /** Today's month in the finance time zone: only months before it may close. */
  currentMonth: BusinessMonth;
}

function monthCloseClock(context: BusinessMonthCloseContext): MonthCloseClock {
  const timeZone = financeTimeZone(context.settings);
  return { timeZone, asOf: financeAsOfDay(context.now, timeZone), currentMonth: businessMonthOfDay(localDay(context.now, timeZone)) };
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

function historyWith(history: readonly HistoryEntry[] | null, previous: { amountCents: string; usdCents: string; batchKey: string | null }, now: Date): HistoryEntry[] {
  const next = [...(history ?? []), { at: now.toISOString(), amountCents: previous.amountCents, usdCents: previous.usdCents, batchKey: previous.batchKey }];
  return next.slice(Math.max(0, next.length - MAX_HISTORY));
}

// ---------------------------------------------------------------------------
// Loaders (every query filters by company_id, H5)
// ---------------------------------------------------------------------------

/** The month's ledger as the close reads it (see `loadMonthLedger`). */
interface MonthLedger {
  /** Non-voided rows of the month, close adjustments left out, summed by the P&L's dimensions. */
  base: BusinessPnlRow[];
  /**
   * `base` without the adjustments late store reports of earlier months booked in this month (phase-3 integration,
   * decision 4, `month-store-reports.ts`): what the month's own store reports are compared with. Those adjustments
   * correct another month, so this month's close never cancels them.
   */
  compared: BusinessPnlRow[];
  /**
   * Non-voided in-app ad rows of the month a person typed (`writer_kind = 'user'`) not marked final yet. Fork (finance)
   * AdMob: an AdMob source's rows are not counted; the close turns them final (H7).
   */
  inAppEstimated: number;
  /** Final replacements of the month and the estimated rows they replaced (the estimate view, `monthCloseEstimateRows`). */
  swaps: Array<{ replacement: BusinessPnlRow; root: BusinessPnlRow }>;
}

type ChainRow = {
  id: string;
  replacesEntryId: string | null;
  day: string;
  direction: string;
  category: string;
  projectId: string | null;
  areaId: string | null;
  subscriptionKind: string | null;
  acquisition: string | null;
  certainty: string;
  fxEstimated: boolean;
  usdCents: string;
};

function pnlRowOf(row: Omit<ChainRow, "id" | "replacesEntryId">): BusinessPnlRow {
  return {
    day: row.day,
    direction: row.direction as BusinessLedgerDirection,
    category: row.category as BusinessLedgerCategory,
    usdCents: normalizeCents(row.usdCents),
    projectId: row.projectId,
    areaId: row.areaId,
    subscriptionKind: (row.subscriptionKind as BusinessSubscriptionKind | null) ?? null,
    acquisition: (row.acquisition as BusinessAcquisition | null) ?? null,
    effectiveCertainty: effectiveCertainty({ fxEstimated: row.fxEstimated, certainty: row.certainty as BusinessCertainty }),
  };
}

const CHAIN_COLUMNS = {
  id: businessLedgerEntries.id,
  replacesEntryId: businessLedgerEntries.replacesEntryId,
  day: businessLedgerEntries.day,
  direction: businessLedgerEntries.direction,
  category: businessLedgerEntries.category,
  projectId: businessLedgerEntries.projectId,
  areaId: businessLedgerEntries.areaId,
  subscriptionKind: businessLedgerEntries.subscriptionKind,
  acquisition: businessLedgerEntries.acquisition,
  certainty: businessLedgerEntries.certainty,
  fxEstimated: businessLedgerEntries.fxEstimated,
  usdCents: businessLedgerEntries.usdCents,
};

async function loadMonthLedger(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth): Promise<MonthLedger> {
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  const t = businessLedgerEntries;
  // `compared` is a FILTER sum of the same groups, never a GROUP BY key: the condition carries a bound LIKE pattern, and
  // Postgres matches a selected expression to a grouped one by its text, where the select's placeholder and the GROUP BY's
  // differ ($1 against $5), so grouping by it answered 500 (phase-3 integration, 2026-11-30).
  const rows = await executor
    .select({
      day: t.day,
      direction: t.direction,
      category: t.category,
      projectId: t.projectId,
      areaId: t.areaId,
      subscriptionKind: t.subscriptionKind,
      acquisition: t.acquisition,
      certainty: t.certainty,
      fxEstimated: t.fxEstimated,
      usdCents: sql<string>`sum(${t.usdCents})::text`,
      comparedCents: sql<string | null>`(sum(${t.usdCents}) filter (where ${businessStoreReportComparedSql()}))::text`,
      entryCount: sql<number>`count(*)::int`,
      // Fork (finance) AdMob (design note §2.5): the in-app check counts only rows a person typed (manual entries,
      // replacements and a person's prior-period corrections); source rows (AdMob) stay estimated until the close turns
      // them final, so they never hold it up.
      typedCount: sql<number>`(count(*) filter (where ${t.writerKind} = 'user'))::int`,
    })
    .from(t)
    .where(and(eq(t.companyId, companyId), isNull(t.voidedAt), gte(t.day, firstDay), lte(t.day, lastDay), ne(t.entryKind, "close_adjustment")))
    .groupBy(t.day, t.direction, t.category, t.projectId, t.areaId, t.subscriptionKind, t.acquisition, t.certainty, t.fxEstimated);
  const ledger: MonthLedger = { base: [], compared: [], inAppEstimated: 0, swaps: [] };
  for (const row of rows) {
    const entry = pnlRowOf(row);
    ledger.base.push(entry);
    if (row.comparedCents !== null) ledger.compared.push({ ...entry, usdCents: normalizeCents(row.comparedCents) });
    if (row.category === "in_app_ads" && row.certainty !== "final") ledger.inAppEstimated += Number(row.typedCount);
  }

  const finals = await executor
    .select(CHAIN_COLUMNS)
    .from(t)
    .where(and(
      eq(t.companyId, companyId),
      eq(t.entryKind, "replacement"),
      eq(t.certainty, "final"),
      isNull(t.voidedAt),
      isNotNull(t.replacesEntryId),
      gte(t.day, firstDay),
      lte(t.day, lastDay),
    ));
  if (finals.length === 0) return ledger;
  const chain = new Map<string, ChainRow>();
  let frontier = [...new Set(finals.map((row) => row.replacesEntryId as string))];
  for (let depth = 0; frontier.length > 0 && depth < CHAIN_DEPTH; depth++) {
    const found = await executor.select(CHAIN_COLUMNS).from(t).where(and(eq(t.companyId, companyId), inArray(t.id, frontier)));
    frontier = [];
    for (const row of found) {
      chain.set(row.id, row);
      if (row.replacesEntryId && !chain.has(row.replacesEntryId)) frontier.push(row.replacesEntryId);
    }
  }
  for (const replacement of finals) {
    let root = chain.get(replacement.replacesEntryId as string);
    for (let depth = 0; root?.replacesEntryId && chain.has(root.replacesEntryId) && depth < CHAIN_DEPTH; depth++) root = chain.get(root.replacesEntryId);
    if (root && root.certainty === "estimated" && root.day >= firstDay && root.day <= lastDay) {
      ledger.swaps.push({ replacement: pnlRowOf(replacement), root: pnlRowOf(root) });
    }
  }
  return ledger;
}

/** The checklist's sources and the connected store payout sources (`monthCloseSourceCheck`, file comment of the rules). */
async function loadSourceChecks(
  executor: FinanceDbExecutor,
  context: BusinessMonthCloseContext,
  month: BusinessMonth,
  clock: MonthCloseClock,
): Promise<{ sources: BusinessMonthCloseChecklist["sources"]; payouts: Array<{ id: string; name: string; projectId: string | null }> }> {
  // Fork (finance) AppsFlyer (doc §8.9): only sources that carry money; an attribution source never holds up a close.
  const rows = (await listBusinessSources(executor, context.companyId))
    .filter((row) => (row.mode === "server_pull" || row.mode === "device_push") && businessSourceCarriesMoney(row.service as BusinessSourceService));
  if (rows.length === 0) return { sources: [], payouts: [] };
  // The source cards' coverage carries the outage days not read again yet (one copy of that rule, `source-views.ts`).
  const views = await buildSourceViews(executor, context.companyId, rows, { settings: context.settings, month, now: context.now });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const counted = views.filter((view) => COUNTED_SOURCE_STATUSES.has(view.displayStatus));
  const dailyIds = counted.filter((view) => !businessSourceProvision(view.service)?.storeReport).map((view) => view.id);
  const firstDays = new Map<string, BusinessDay>();
  if (dailyIds.length > 0) {
    const t = businessLedgerEntries;
    const found = await executor
      .select({ sourceId: t.sourceId, firstDay: sql<string>`min(${t.day})::text` })
      .from(t)
      .where(and(eq(t.companyId, context.companyId), inArray(t.sourceId, dailyIds), eq(t.entryKind, "source")))
      .groupBy(t.sourceId);
    for (const entry of found) if (entry.sourceId && entry.firstDay) firstDays.set(entry.sourceId, entry.firstDay);
  }
  const sources: BusinessMonthCloseChecklist["sources"] = [];
  const payouts: Array<{ id: string; name: string; projectId: string | null }> = [];
  for (const view of counted) {
    const row = byId.get(view.id)!;
    if (businessSourceProvision(view.service)?.storeReport) {
      payouts.push({ id: row.id, name: view.name, projectId: row.projectId });
      continue;
    }
    let firstDataDay = firstDays.get(row.id) ?? null;
    if (row.backfillCursor && (firstDataDay === null || row.backfillCursor < firstDataDay)) firstDataDay = row.backfillCursor;
    const lastDataDay = row.lastDataDay;
    const pull = row.mode === "server_pull" && row.backfillFrom !== null;
    const check = monthCloseSourceCheck(month, {
      lastDataDay,
      firstDataDay,
      backfillFrom: pull ? row.backfillFrom : null,
      backfillReached: !pull ? null : row.backfillCursor ?? (lastDataDay === null ? null : regularPullFrom({ asOfDay: clock.asOf, lastDataDay })),
      resendFrom: row.resendFrom,
      unreadDays: lastDataDay === null ? [] : (view.coverage?.missingDays ?? []).filter((day) => day <= lastDataDay),
    });
    if (check) sources.push({ sourceId: row.id, name: view.name, ...check });
  }
  return { sources, payouts };
}

/** The checklist's recurring invoices from the manual expense entries (corrected source figures left out). */
async function loadInvoiceChecks(
  executor: FinanceDbExecutor,
  companyId: string,
  month: BusinessMonth,
  dismissed: readonly string[],
): Promise<BusinessMonthCloseChecklist["invoices"]> {
  const t = businessLedgerEntries;
  const entries = await executor
    .select({ recurringKey: t.recurringKey, recurring: t.recurring, vendor: t.vendor, category: t.category, day: t.day, usdCents: t.usdCents, createdAt: t.createdAt })
    .from(t)
    .where(and(
      eq(t.companyId, companyId),
      inArray(t.entryKind, ["manual", "replacement"]),
      notReplacingSourceRowSql(),
      eq(t.direction, "expense"),
      isNull(t.voidedAt),
      isNotNull(t.vendor),
      gte(t.day, addDays(businessMonthFirstDay(month), -INVOICE_HISTORY_DAYS)),
      lte(t.day, businessMonthLastDay(month)),
    ));
  // Fork (finance) DigitalOcean (design note §2.4): the invoice a connected DigitalOcean source replaces is not asked for.
  const covered = await loadBusinessCoveredRecurringKeys(executor, companyId, month);
  return monthCloseInvoices(
    month,
    entries.map((entry) => ({
      recurringKey: entry.recurringKey,
      recurring: entry.recurring,
      vendor: entry.vendor,
      category: entry.category as BusinessLedgerCategory,
      day: entry.day,
      usdCents: entry.usdCents,
      createdAt: entry.createdAt.toISOString(),
    })),
    covered.length > 0 ? [...dismissed, ...covered] : dismissed,
  );
}

/**
 * The store payout reports of the month (stored on the month row by the batch writer, §6.6.6 step 9): each connected
 * payout source's line, and the reports' figures per subscription category and product in USD (the targets of the close
 * adjustments), converted with the rate of the month's last day. `unpriced` names a report in a currency without a rate.
 */
async function loadStoreReportEvidence(
  executor: FinanceDbExecutor,
  companyId: string,
  month: BusinessMonth,
  row: MonthRow | null,
  payouts: ReadonlyArray<{ id: string; name: string; projectId: string | null }>,
  base: readonly BusinessPnlRow[],
): Promise<{ checks: BusinessMonthCloseChecklist["storeReports"]; targets: MonthCloseTarget[]; unpriced: { currency: string; day: BusinessDay } | null }> {
  const reports = (row?.storeReports ?? {}) as MonthRow["storeReports"];
  const lastDay = businessMonthLastDay(month);
  const checks: BusinessMonthCloseChecklist["storeReports"] = [];
  const targets: MonthCloseTarget[] = [];
  let unpriced: { currency: string; day: BusinessDay } | null = null;
  for (const payout of payouts) {
    const report = reports[payout.id];
    if (!report) {
      checks.push({ sourceId: payout.id, name: payout.name, received: false, diffPercent: null });
      continue;
    }
    const currency = typeof report.currency === "string" ? report.currency : BUSINESS_REPORTING_CURRENCY;
    const fx = (await ratesForDays(executor, companyId, currency, [lastDay])).get(lastDay) ?? null;
    if (!fx) {
      unpriced ??= { currency, day: lastDay };
      checks.push({ sourceId: payout.id, name: payout.name, received: true, diffPercent: null });
      continue;
    }
    let reportUnits = 0n;
    let estimateUnits = 0n;
    for (const [category, cents] of storeReportLineTotals(Array.isArray(report.lines) ? report.lines : [])) {
      const usdCents = multiplyCentsByRate(cents, fx.rate);
      targets.push({ category, projectId: payout.projectId, areaId: null, usdCents });
      reportUnits += centsToUnits(usdCents);
      for (const entry of base) {
        if (entry.category === category && entry.projectId === payout.projectId && entry.areaId === null) estimateUnits += centsToUnits(entry.usdCents);
      }
    }
    checks.push({ sourceId: payout.id, name: payout.name, received: true, diffPercent: storeReportDiffPercent(unitsToCents(reportUnits), unitsToCents(estimateUnits)) });
  }
  return { checks, targets, unpriced };
}

/** "Aylık özet": the month after the close, the previous month's profit, marketing, verdicts and subscribers. */
async function loadMonthCloseSummary(
  executor: FinanceDbExecutor,
  context: BusinessMonthCloseContext,
  month: BusinessMonth,
  clock: MonthCloseClock,
  final: PnlResult,
): Promise<BusinessMonthCloseSummary> {
  const { companyId, settings, now } = context;
  const previous = businessAddMonths(month, -1);
  const previousView = businessMonthDays(previous, clock.asOf);
  const previousRows = previousView.throughDay === null
    ? []
    : await loadFinanceLedgerAggregates(executor, companyId, previousView.firstDay, previousView.throughDay);
  const previousCost = previousView.throughDay === null
    ? new Map<string, string>()
    : await loadFinanceAgentCost(executor, companyId, clock.timeZone, [{ key: previous, firstDay: previousView.firstDay, lastDay: previousView.throughDay }]);
  const previousAi = previousCost.get(previous) ?? "0";
  const previousProfitCents = previousRows.length === 0 && compareCents(previousAi, 0) === 0
    ? null
    : computeProfitAndLoss({ month: previous, asOfDay: clock.asOf, ...pnlSwitches(settings), rows: previousRows, aiCostCents: previousAi }).profitCents;
  const budget = await loadBusinessBudgetMonth(executor, { companyId, settings, month, now });
  const verdicts = BUSINESS_FINANCE_FEATURES.returns
    ? businessReturnsViewOf(await loadBusinessReturnsData(executor, { companyId, settings, month, now })).summary.verdictCounts
    : null;
  const movement = computeSubscriberMovement({ month, asOfDay: clock.asOf, ...(await loadSubscriberMeasures(executor, companyId, businessMonthDays(month, clock.asOf))) });
  return monthCloseSummary({
    final,
    previousProfitCents,
    budget: { areaCount: budget.totals.areaCount, areasOver: budget.totals.areasOver },
    verdicts,
    subscribers: movement ? { start: movement.start, end: movement.end } : null,
  });
}

/** Closes run oldest first: the month before is closed, or no row of the company lies on or before its last day. */
async function previousMonthAllowsClose(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth): Promise<boolean> {
  const previous = businessAddMonths(month, -1);
  if ((await closedBusinessMonthsAmong(executor, companyId, [previous])).has(previous)) return true;
  const t = businessLedgerEntries;
  const [held] = await executor
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.companyId, companyId), isNull(t.voidedAt), lte(t.day, businessMonthLastDay(previous))))
    .limit(1);
  return !held;
}

async function reopenBlockerOf(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth): Promise<"next_month_closed" | null> {
  const next = businessAddMonths(month, 1);
  return (await closedBusinessMonthsAmong(executor, companyId, [next])).has(next) ? "next_month_closed" : null;
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

/** An open month computed now, with what the close would write. */
interface LiveMonthClose {
  view: BusinessMonthClose;
  adjustments: ReturnType<typeof monthCloseAdjustments>;
  unpriced: { currency: string; day: BusinessDay } | null;
}

async function buildLiveMonthClose(
  executor: FinanceDbExecutor,
  context: BusinessMonthCloseContext,
  month: BusinessMonth,
  row: MonthRow | null,
): Promise<LiveMonthClose> {
  const clock = monthCloseClock(context);
  const { sources, payouts } = await loadSourceChecks(executor, context, month, clock);
  const invoices = await loadInvoiceChecks(executor, context.companyId, month, row?.dismissedReminders ?? []);
  const ledger = await loadMonthLedger(executor, context.companyId, month);
  // Decision 4 of the phase-3 integration: the store reports meet the month's own rows (`compared`); the P&L keeps them all.
  const store = await loadStoreReportEvidence(executor, context.companyId, month, row, payouts, ledger.compared);
  const adjustments = monthCloseAdjustments(store.targets, ledger.compared);
  const lastDay = businessMonthLastDay(month);
  const pending: BusinessPnlRow[] = adjustments
    .filter((adjustment) => compareCents(adjustment.deltaCents, 0) !== 0)
    .map((adjustment) => ({
      day: lastDay,
      direction: businessCategoryMeta(adjustment.category).direction,
      category: adjustment.category,
      usdCents: adjustment.deltaCents,
      projectId: adjustment.projectId,
      areaId: adjustment.areaId,
      subscriptionKind: null,
      acquisition: null,
      effectiveCertainty: "final",
    }));
  const view = businessMonthDays(month, clock.asOf);
  const cost = view.throughDay === null
    ? new Map<string, string>()
    : await loadFinanceAgentCost(executor, context.companyId, clock.timeZone, [{ key: month, firstDay: view.firstDay, lastDay: view.throughDay }]);
  const input = { month, asOfDay: clock.asOf, ...pnlSwitches(context.settings), aiCostCents: cost.get(month) ?? "0" };
  const final = computeProfitAndLoss({ ...input, rows: [...ledger.base, ...pending] });
  const estimated = computeProfitAndLoss({ ...input, rows: monthCloseEstimateRows(ledger.base, ledger.swaps) });
  const inAppFinal = ledger.inAppEstimated === 0;
  const checklist: BusinessMonthCloseChecklist = {
    sources,
    invoices,
    storeReports: store.checks,
    inAppAds: { final: inAppFinal, estimatedCents: estimated.income.inAppAdsCents, finalCents: inAppFinal ? final.income.inAppAdsCents : null },
  };
  const ready = monthCloseReady(checklist);
  const closeBlocker = !(month < clock.currentMonth)
    ? "month_not_past"
    : !(await previousMonthAllowsClose(executor, context.companyId, month))
      ? "previous_month_open"
      : ready ? null : "month_not_ready";
  return {
    view: {
      month,
      state: "open",
      ready,
      checklist,
      diff: monthCloseDiff(estimated, final, monthCloseEvidence(checklist)),
      summary: await loadMonthCloseSummary(executor, context, month, clock, final),
      closedAt: null,
      closedByName: null,
      reopenedAt: iso(row?.reopenedAt),
      closeBlocker,
      reopenBlocker: null,
    },
    adjustments,
    unpriced: store.unpriced,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The public parts of a stored checklist (its finalized entry ids stay on the server). */
function storedChecklist(value: unknown): BusinessMonthCloseChecklist {
  const stored = isRecord(value) ? value : {};
  const list = <T>(entry: unknown): T[] => (Array.isArray(entry) ? (entry as T[]) : []);
  const inAppAds = isRecord(stored.inAppAds) ? stored.inAppAds : {};
  return {
    sources: list(stored.sources),
    invoices: list(stored.invoices),
    storeReports: list(stored.storeReports),
    inAppAds: {
      final: inAppAds.final !== false,
      estimatedCents: typeof inAppAds.estimatedCents === "string" ? inAppAds.estimatedCents : normalizeCents("0"),
      finalCents: typeof inAppAds.finalCents === "string" ? inAppAds.finalCents : null,
    },
  };
}

function storedFinalizedIds(value: unknown): string[] {
  const ids = isRecord(value) ? value.finalizedEntryIds : null;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

async function userName(executor: FinanceDbExecutor, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [user] = await executor.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId));
  return user?.name ?? null;
}

async function storedMonthClose(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth, row: MonthRow): Promise<BusinessMonthClose> {
  const summary = isRecord(row.summary) && Object.keys(row.summary).length > 0 ? row.summary : null;
  return {
    month,
    state: "closed",
    ready: true,
    checklist: storedChecklist(row.checklist),
    diff: (Array.isArray(row.diff) ? row.diff : []) as BusinessMonthClose["diff"],
    summary,
    closedAt: iso(row.closedAt),
    closedByName: await userName(executor, row.closedByUserId),
    reopenedAt: iso(row.reopenedAt),
    closeBlocker: null,
    reopenBlocker: await reopenBlockerOf(executor, companyId, month),
  };
}

/** `GET /month-closes/:month` (owner): the stored close of a closed month, else the month computed now (one snapshot). */
export async function getBusinessMonthClose(db: Db, context: BusinessMonthCloseContext, month: BusinessMonth): Promise<BusinessMonthClose> {
  return inFinanceReadSnapshot(db, async (tx) => {
    const [row] = await tx
      .select()
      .from(businessMonthCloses)
      .where(and(eq(businessMonthCloses.companyId, context.companyId), eq(businessMonthCloses.month, month)));
    if (row?.state === "closed") return storedMonthClose(tx, context.companyId, month, row);
    return (await buildLiveMonthClose(tx, context, month, row ?? null)).view;
  });
}

// ---------------------------------------------------------------------------
// Writes (each under the company's month lock taken exclusive)
// ---------------------------------------------------------------------------

/** The month's row, created open when missing, locked for update. */
async function lockMonthRow(tx: FinanceTx, companyId: string, month: BusinessMonth, now: Date): Promise<MonthRow> {
  await tx
    .insert(businessMonthCloses)
    .values({ companyId, month, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: [businessMonthCloses.companyId, businessMonthCloses.month] });
  const [row] = await tx
    .select()
    .from(businessMonthCloses)
    .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.month, month)))
    .for("update");
  if (!row) throw new Error("Month close row missing after insert");
  return row;
}

/**
 * Writes the close adjustments (`close:<month>:<category>:<project|->:<area|->`, USD, final, the month's last day): a new
 * line inserts, a line of an earlier close of the month is updated with a revision (a voided one is left as the owner
 * left it), and an earlier line no evidence names any more goes to zero. Returns the rows inserted or changed.
 */
async function writeCloseAdjustments(
  tx: FinanceTx,
  companyId: string,
  month: BusinessMonth,
  adjustments: LiveMonthClose["adjustments"],
  now: Date,
): Promise<number> {
  const t = businessLedgerEntries;
  const existing = await tx
    .select({ id: t.id, dedupeKey: t.dedupeKey, amountCents: t.amountCents, usdCents: t.usdCents, revision: t.revision, revisionHistory: t.revisionHistory, batchKey: t.batchKey, voidedAt: t.voidedAt })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.entryKind, "close_adjustment"), eq(t.adjustsMonth, month)));
  const byKey = new Map(existing.map((row) => [row.dedupeKey, row]));
  const planned = new Set<string>();
  const inserts: LedgerInsert[] = [];
  let written = 0;
  const rewrite = async (row: (typeof existing)[number], cents: string) => {
    await tx
      .update(t)
      .set({ amountCents: cents, usdCents: cents, certainty: "final", revision: row.revision + 1, revisionHistory: historyWith(row.revisionHistory, row, now), updatedAt: now })
      .where(and(eq(t.companyId, companyId), eq(t.id, row.id)));
    written += 1;
  };
  for (const adjustment of adjustments) {
    const key = monthCloseAdjustmentKey(month, adjustment.category, adjustment.projectId, adjustment.areaId);
    planned.add(key);
    const current = byKey.get(key);
    if (current) {
      if (!current.voidedAt && compareCents(current.amountCents, adjustment.deltaCents) !== 0) await rewrite(current, adjustment.deltaCents);
      continue;
    }
    if (compareCents(adjustment.deltaCents, 0) === 0) continue;
    inserts.push({
      companyId,
      day: businessMonthLastDay(month),
      direction: businessCategoryMeta(adjustment.category).direction,
      category: adjustment.category,
      entryKind: "close_adjustment",
      areaId: adjustment.areaId,
      projectId: adjustment.projectId,
      sourceId: null,
      amountCents: adjustment.deltaCents,
      currency: BUSINESS_REPORTING_CURRENCY,
      fxRate: "1",
      fxRateDay: null,
      fxEstimated: false,
      usdCents: adjustment.deltaCents,
      certainty: "final",
      dedupeKey: key,
      writerKind: "system",
      adjustsMonth: month,
      revision: 1,
      revisionHistory: [],
      firstReceivedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    written += 1;
  }
  for (const current of existing) {
    if (planned.has(current.dedupeKey) || current.voidedAt || compareCents(current.amountCents, 0) === 0) continue;
    await rewrite(current, normalizeCents("0"));
  }
  for (const part of chunked(inserts, 500)) await tx.insert(t).values(part);
  return written;
}

/** `POST /month-closes/:month/close` (owner): see the file comment for the refusals and what it writes. */
export async function closeBusinessMonth(
  db: Db,
  input: BusinessMonthCloseContext & { userId: string; month: BusinessMonth },
): Promise<BusinessMonthClose> {
  const { companyId, userId, month, now } = input;
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    await lockBusinessMonths(tx, companyId, "write");
    const clock = monthCloseClock(input);
    if (!(month < clock.currentMonth)) throw financeError("month_not_past", "Ay bitmeden kapatılamaz; yalnız geçmiş bir ay kapatılır", { month });
    const row = await lockMonthRow(tx, companyId, month, now);
    if (row.state === "closed") throw financeError("month_closed", "Bu ay zaten kapandı", { month });
    if (!(await previousMonthAllowsClose(tx, companyId, month))) {
      throw financeError("previous_month_open", "Önce bir önceki ay kapatılır", { month, previousMonth: businessAddMonths(month, -1) });
    }
    const live = await buildLiveMonthClose(tx, input, month, row);
    if (!live.view.ready) {
      throw financeError("month_not_ready", "Kontrol listesi tamamlanmadan ay kapatılamaz", { month, missing: monthCloseMissing(live.view.checklist) });
    }
    if (live.unpriced) {
      throw financeError("fx_rate_missing", "Mağaza raporunun para birimi için ayın son günü ya da öncesinde kur yok; önce kur gir", live.unpriced);
    }
    const adjustments = await writeCloseAdjustments(tx, companyId, month, live.adjustments, now);
    const t = businessLedgerEntries;
    const finalized = await tx
      .update(t)
      .set({ certainty: "final", updatedAt: now })
      .where(and(eq(t.companyId, companyId), isNull(t.voidedAt), eq(t.certainty, "estimated"), gte(t.day, businessMonthFirstDay(month)), lte(t.day, businessMonthLastDay(month))))
      .returning({ id: t.id, writerKind: t.writerKind });
    // A reopen turns the rows a person typed back only when this close made them final (§2.3.13: kept, never sent).
    const finalizedEntryIds = finalized.filter((entry) => entry.writerKind === "user").map((entry) => entry.id);
    await tx
      .update(businessMonthCloses)
      .set({
        state: "closed",
        checklist: { ...live.view.checklist, finalizedEntryIds },
        diff: live.view.diff,
        summary: live.view.summary ?? {},
        closedAt: now,
        closedByUserId: userId,
        updatedAt: now,
      })
      .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.id, row.id)));
    await logActivity(tx as unknown as Db, {
      companyId,
      actorType: "user",
      actorId: userId,
      action: "business_finance.month_closed",
      entityType: "business_month_close",
      entityId: row.id,
      details: { month, adjustments },
    }, publications);
  });
  for (const publication of publications) publishActivity(publication);
  return getBusinessMonthClose(db, input, month);
}

/**
 * Folds the system adjustments of the month's rows back into them (see the file comment) and returns how many adjustment
 * rows were folded. A key whose source changed its currency in between is left as booked.
 */
async function foldMonthAdjustments(tx: FinanceTx, companyId: string, month: BusinessMonth, userId: string, now: Date): Promise<number> {
  const t = businessLedgerEntries;
  const adjustments = await tx
    .select({ id: t.id, dedupeKey: t.dedupeKey, amountCents: t.amountCents, currency: t.currency, writerKind: t.writerKind })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.entryKind, "prior_period_adjustment"), eq(t.adjustsMonth, month), isNull(t.voidedAt), ne(t.writerKind, "user")));
  const byOriginal = new Map<string, typeof adjustments>();
  for (const adjustment of adjustments) {
    const parsed = parsePriorPeriodAdjustmentKey(adjustment.dedupeKey);
    if (parsed) byOriginal.set(parsed.originalKey, [...(byOriginal.get(parsed.originalKey) ?? []), adjustment]);
  }
  if (byOriginal.size === 0) return 0;
  let folded = 0;
  for (const keys of chunked([...byOriginal.keys()], 1000)) {
    const originals = await tx
      .select()
      .from(t)
      .where(and(
        eq(t.companyId, companyId),
        inArray(t.dedupeKey, keys),
        isNull(t.voidedAt),
        gte(t.day, businessMonthFirstDay(month)),
        lte(t.day, businessMonthLastDay(month)),
      ));
    for (const original of originals) {
      const own = byOriginal.get(original.dedupeKey) ?? [];
      const values = own.filter((adjustment) => BUSINESS_VALUE_ADJUSTMENT_WRITERS.has(adjustment.writerKind));
      if (values.some((adjustment) => adjustment.currency !== original.currency)) continue;
      const amountCents = unitsToCents(values.reduce((total, adjustment) => total + centsToUnits(adjustment.amountCents), centsToUnits(original.amountCents)));
      const fx = (await rateFor(tx, companyId, original.currency, original.day))
        ?? { rate: original.fxRate, rateDay: original.fxRateDay, estimated: original.fxEstimated };
      await tx
        .update(t)
        .set({
          amountCents,
          usdCents: multiplyCentsByRate(amountCents, fx.rate),
          fxRate: fx.rate,
          fxRateDay: fx.rateDay,
          fxEstimated: fx.estimated,
          revision: original.revision + 1,
          revisionHistory: historyWith(original.revisionHistory, original, now),
          updatedAt: now,
        })
        .where(and(eq(t.companyId, companyId), eq(t.id, original.id)));
      await tx
        .update(t)
        .set({ voidedAt: now, voidedByUserId: userId, voidReason: BUSINESS_MONTH_REOPEN_VOID_REASON, updatedAt: now })
        .where(and(eq(t.companyId, companyId), inArray(t.id, own.map((adjustment) => adjustment.id))));
      folded += own.length;
    }
  }
  return folded;
}

/** `POST /month-closes/:month/reopen` (owner): see the file comment. An open month answers as it is. */
export async function reopenBusinessMonth(
  db: Db,
  input: BusinessMonthCloseContext & { userId: string; month: BusinessMonth; reason: string },
): Promise<BusinessMonthClose> {
  const { companyId, userId, month, reason, now } = input;
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    await lockBusinessMonths(tx, companyId, "write");
    const [row] = await tx
      .select()
      .from(businessMonthCloses)
      .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.month, month)))
      .for("update");
    if (!row || row.state !== "closed") return;
    const next = businessAddMonths(month, 1);
    if ((await reopenBlockerOf(tx, companyId, month)) !== null) {
      throw financeError("next_month_closed", "Önce sonraki ay yeniden açılır", { month, nextMonth: next });
    }
    const folded = await foldMonthAdjustments(tx, companyId, month, userId, now);
    const t = businessLedgerEntries;
    const inMonth = [gte(t.day, businessMonthFirstDay(month)), lte(t.day, businessMonthLastDay(month))];
    await tx
      .update(t)
      .set({ certainty: "estimated", updatedAt: now })
      .where(and(eq(t.companyId, companyId), isNull(t.voidedAt), eq(t.certainty, "final"), ...inMonth, inArray(t.entryKind, ["source", "prior_period_adjustment"]), ne(t.writerKind, "user")));
    for (const part of chunked(storedFinalizedIds(row.checklist), 1000)) {
      await tx
        .update(t)
        .set({ certainty: "estimated", updatedAt: now })
        .where(and(eq(t.companyId, companyId), inArray(t.id, part), eq(t.certainty, "final")));
    }
    await tx
      .update(businessMonthCloses)
      .set({ state: "open", reopenedAt: now, reopenedByUserId: userId, reopenReason: reason, updatedAt: now })
      .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.id, row.id)));
    await logActivity(tx as unknown as Db, {
      companyId,
      actorType: "user",
      actorId: userId,
      action: "business_finance.month_reopened",
      entityType: "business_month_close",
      entityId: row.id,
      details: { month, ...(folded > 0 ? { foldedAdjustments: folded } : {}) },
    }, publications);
  });
  for (const publication of publications) publishActivity(publication);
  return getBusinessMonthClose(db, input, month);
}

/** `POST /month-closes/:month/reminders/:recurringKey/dismiss` (owner): "Girildi say"; see the file comment. */
export async function dismissBusinessMonthReminder(
  db: Db,
  input: BusinessMonthCloseContext & { userId: string; month: BusinessMonth; recurringKey: string },
): Promise<BusinessMonthClose> {
  const { companyId, userId, month, recurringKey, now } = input;
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    await lockBusinessMonths(tx, companyId, "write");
    const row = await lockMonthRow(tx, companyId, month, now);
    if (row.state === "closed") throw financeError("month_closed", "Bu ay kapandı; kontrol listesi değişmez", { month });
    const invoice = (await loadInvoiceChecks(tx, companyId, month, row.dismissedReminders)).find((entry) => entry.recurringKey === recurringKey);
    if (!invoice) throw financeError("not_found", "Bu ayın faturaları arasında böyle bir kayıt yok");
    if (row.dismissedReminders.includes(recurringKey)) return;
    await tx
      .update(businessMonthCloses)
      .set({ dismissedReminders: [...row.dismissedReminders, recurringKey], updatedAt: now })
      .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.id, row.id)));
    await logActivity(tx as unknown as Db, {
      companyId,
      actorType: "user",
      actorId: userId,
      action: "business_finance.reminder_dismissed",
      entityType: "business_month_close",
      entityId: row.id,
      details: { month, category: invoice.category },
    }, publications);
  });
  for (const publication of publications) publishActivity(publication);
  return getBusinessMonthClose(db, input, month);
}
