/**
 * Fork (finance, phase 3): the pure rules of the month close (doc/business-finance.md §6.5, §2.3.13; draft
 * FinansAyKapanisi). No database: `month-close.ts` loads the rows and calls these; the P&L itself is the shared
 * `computeProfitAndLoss` (§4.1), never a copy.
 *
 * - **Sources** (`monthCloseSourceCheck`): a connected automatic source owes the days of the month from its first data
 *   day (or, for a server pull, the first day of the history the owner asked for, whichever is earlier) to the month's
 *   last day; a source whose history starts after the month owes nothing and is not listed. An owed day is missing when
 *   it is after the source's last data day, an outage day not read again yet, a history day the backfill has not reached,
 *   or a day the source is reading again ("Şu günden yeniden çek": its values may still change). A source that never
 *   delivered owes the whole month. `daysInMonth` counts the owed days, so "{daysWithData}/{daysInMonth} gün" reads full
 *   exactly when the source is complete.
 * - **Invoices** (`monthCloseInvoices`): every recurring invoice whose latest manual entry before the month is marked
 *   recurring (§4.1.3), plus the invoices first marked recurring in the month; entered when the month has an entry of it,
 *   dismissed when the owner chose "Girildi say".
 * - **Estimated against final** (`monthCloseDiff`): "Tahmini" is the month as it showed before evidence came in: the
 *   month's rows, each final replacement counted as the estimated row it replaced; "Kesin" is the month after the close:
 *   the month's rows with the close adjustments the store reports give. A line's final value stays null until its
 *   evidence is in: subscription income after every source is complete and every store report came, in-app ad income once
 *   every row of it is final, ad spend once the sources are complete, the other expenses once the invoices are entered or
 *   dismissed, and profit when all four are in (§11.4 #43).
 * - **Store reports** (`storeReportLineTotals`): a report's lines per category, in the ledger's sign convention (the
 *   three deductions are negative; a positive deduction line is read as its negative).
 */
import {
  BUSINESS_LEDGER_CATEGORY_KEYS,
  addDays,
  businessCategoryMeta,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessRecurringKey,
  centsToUnits,
  dayDiff,
  normalizeCents,
  percent,
  unitsToCents,
  type BusinessCents,
  type BusinessDay,
  type BusinessLedgerCategory,
  type BusinessMonth,
  type BusinessMonthClose,
  type BusinessMonthCloseSummary,
  type BusinessPercent,
  type BusinessPnlRow,
  type BusinessVerdict,
  type PnlResult,
} from "@paperclipai/shared";

export type BusinessMonthCloseLine = BusinessMonthClose["diff"][number]["line"];
export type BusinessMonthCloseChecklist = BusinessMonthClose["checklist"];
export const BUSINESS_MONTH_CLOSE_LINES = ["subscription_net", "in_app_ads", "ad_spend", "other_expense_total", "profit"] as const satisfies readonly BusinessMonthCloseLine[];

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export interface MonthCloseSourceInput {
  lastDataDay: BusinessDay | null;
  /** The source's earliest row day, or its backfill cursor when earlier (the first data day of §7.2). */
  firstDataDay: BusinessDay | null;
  /** Server pull: the first day of the history the owner asked for (`backfill_from`); null for a device. */
  backfillFrom: BusinessDay | null;
  /** Server pull: the oldest day read so far (the backfill cursor, else the regular window's first day). */
  backfillReached: BusinessDay | null;
  /** The re-read cursor (`resend_from`): days from it on are read again. */
  resendFrom: BusinessDay | null;
  /** Days of an outage the re-read has not reached yet (the source card's unread days). */
  unreadDays: readonly BusinessDay[];
}

function earliest(...days: Array<BusinessDay | null>): BusinessDay | null {
  let first: BusinessDay | null = null;
  for (const day of days) if (day !== null && (first === null || day < first)) first = day;
  return first;
}

function addRange(target: Set<BusinessDay>, from: BusinessDay, to: BusinessDay): void {
  for (let day = from; day <= to; day = addDays(day, 1)) target.add(day);
}

/** One source's line of the checklist; null when the source owes no day of the month (see the file comment). */
export function monthCloseSourceCheck(
  month: BusinessMonth,
  input: MonthCloseSourceInput,
): { daysWithData: number; daysInMonth: number; complete: boolean } | null {
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  const owedStart = earliest(input.firstDataDay, input.backfillFrom) ?? firstDay;
  const from = owedStart > firstDay ? owedStart : firstDay;
  if (from > lastDay) return null;
  const daysInMonth = dayDiff(lastDay, from) + 1;
  const missing = new Set<BusinessDay>();
  const last = input.lastDataDay;
  if (last === null) {
    addRange(missing, from, lastDay);
  } else {
    const afterLast = addDays(last, 1);
    if (afterLast <= lastDay) addRange(missing, afterLast > from ? afterLast : from, lastDay);
    for (const day of input.unreadDays) if (day >= from && day <= lastDay) missing.add(day);
    if (input.backfillFrom !== null) {
      const pendingTo = addDays(input.backfillReached ?? afterLast, -1);
      const start = input.backfillFrom > from ? input.backfillFrom : from;
      const end = pendingTo < lastDay ? pendingTo : lastDay;
      if (start <= end) addRange(missing, start, end);
    }
    if (input.resendFrom !== null) {
      const start = input.resendFrom > from ? input.resendFrom : from;
      const end = last < lastDay ? last : lastDay;
      if (start <= end) addRange(missing, start, end);
    }
  }
  return { daysWithData: daysInMonth - missing.size, daysInMonth, complete: last !== null && missing.size === 0 };
}

// ---------------------------------------------------------------------------
// Invoices (§4.1.3)
// ---------------------------------------------------------------------------

export interface MonthCloseInvoiceEntry {
  recurringKey: string | null;
  recurring: boolean;
  vendor: string | null;
  category: BusinessLedgerCategory;
  day: BusinessDay;
  usdCents: string;
  createdAt: string | null;
}

/** The checklist's invoices of `month` from the company's manual expense entries (see the file comment). */
export function monthCloseInvoices(
  month: BusinessMonth,
  entries: readonly MonthCloseInvoiceEntry[],
  dismissed: readonly string[],
): BusinessMonthCloseChecklist["invoices"] {
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  const isLater = (a: MonthCloseInvoiceEntry, b: MonthCloseInvoiceEntry) => a.day > b.day || (a.day === b.day && (a.createdAt ?? "") > (b.createdAt ?? ""));
  const slots = new Map<string, { before: MonthCloseInvoiceEntry | null; inMonth: MonthCloseInvoiceEntry | null; units: bigint; count: number; recurringInMonth: boolean }>();
  for (const entry of entries) {
    const key = entry.recurringKey ?? (entry.vendor && entry.vendor.trim() ? businessRecurringKey(entry.category, entry.vendor) : null);
    if (!key || entry.day > lastDay) continue;
    const slot = slots.get(key) ?? { before: null, inMonth: null, units: 0n, count: 0, recurringInMonth: false };
    if (entry.day >= firstDay) {
      slot.units += centsToUnits(entry.usdCents);
      slot.count += 1;
      if (entry.recurring) slot.recurringInMonth = true;
      if (slot.inMonth === null || isLater(entry, slot.inMonth)) slot.inMonth = entry;
    } else if (slot.before === null || isLater(entry, slot.before)) {
      slot.before = entry;
    }
    slots.set(key, slot);
  }
  const dismissedKeys = new Set(dismissed);
  const invoices: BusinessMonthCloseChecklist["invoices"] = [];
  for (const [recurringKey, slot] of slots) {
    if (!(slot.before?.recurring || slot.recurringInMonth)) continue;
    const shown = slot.inMonth ?? slot.before!;
    invoices.push({
      recurringKey,
      vendor: shown.vendor ?? "",
      category: shown.category,
      entered: slot.count > 0,
      dismissed: dismissedKeys.has(recurringKey),
      usdCents: slot.count > 0 ? unitsToCents(slot.units) : null,
    });
  }
  const rank = (category: string) => BUSINESS_LEDGER_CATEGORY_KEYS.indexOf(category as BusinessLedgerCategory);
  return invoices.sort((a, b) => rank(a.category) - rank(b.category) || a.vendor.toLowerCase().localeCompare(b.vendor.toLowerCase(), "tr") || (a.recurringKey < b.recurringKey ? -1 : 1));
}

// ---------------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------------

/** What blocks the close, by check (ids and keys only): the 409 `month_not_ready` details. */
export interface MonthCloseMissing {
  sources: string[];
  invoices: string[];
  storeReports: string[];
  inAppAds: boolean;
}

export function monthCloseMissing(checklist: BusinessMonthCloseChecklist): MonthCloseMissing {
  return {
    sources: checklist.sources.filter((line) => !line.complete).map((line) => line.sourceId),
    invoices: checklist.invoices.filter((line) => !line.entered && !line.dismissed).map((line) => line.recurringKey),
    storeReports: checklist.storeReports.filter((line) => !line.received).map((line) => line.sourceId),
    inAppAds: !checklist.inAppAds.final,
  };
}

/** The four checks of the draft ("Dördü de tamam olunca … kapatılabilir"). */
export function monthCloseChecks(checklist: BusinessMonthCloseChecklist): { sources: boolean; invoices: boolean; storeReports: boolean; inAppAds: boolean } {
  const missing = monthCloseMissing(checklist);
  return {
    sources: missing.sources.length === 0,
    invoices: missing.invoices.length === 0,
    storeReports: missing.storeReports.length === 0,
    inAppAds: !missing.inAppAds,
  };
}

export function monthCloseReady(checklist: BusinessMonthCloseChecklist): boolean {
  const checks = monthCloseChecks(checklist);
  return checks.sources && checks.invoices && checks.storeReports && checks.inAppAds;
}

// ---------------------------------------------------------------------------
// Estimated against final
// ---------------------------------------------------------------------------

/** The five lines of a P&L as the close compares them. */
export function monthCloseLineValues(pnl: PnlResult): Record<BusinessMonthCloseLine, BusinessCents> {
  const marketing = pnl.expense.groups.find((group) => group.group === "marketing");
  const adUnits = (marketing?.lines ?? [])
    .filter((line) => line.key === "ad_spend" || line.key.startsWith("ad_spend:"))
    .reduce((total, line) => total + centsToUnits(line.cents), 0n);
  return {
    subscription_net: normalizeCents(pnl.income.subscriptionNetCents),
    in_app_ads: normalizeCents(pnl.income.inAppAdsCents),
    ad_spend: unitsToCents(adUnits),
    other_expense_total: unitsToCents(centsToUnits(pnl.expense.totalCents) - adUnits),
    profit: normalizeCents(pnl.profitCents),
  };
}

/** Which lines have their evidence in (profit follows the four). */
export type MonthCloseEvidence = Record<Exclude<BusinessMonthCloseLine, "profit">, boolean>;

export function monthCloseEvidence(checklist: BusinessMonthCloseChecklist): MonthCloseEvidence {
  const checks = monthCloseChecks(checklist);
  return {
    subscription_net: checks.sources && checks.storeReports,
    in_app_ads: checks.inAppAds,
    ad_spend: checks.sources,
    other_expense_total: checks.invoices,
  };
}

export function monthCloseDiff(estimated: PnlResult, final: PnlResult, evidence: MonthCloseEvidence): BusinessMonthClose["diff"] {
  const before = monthCloseLineValues(estimated);
  const after = monthCloseLineValues(final);
  const all = evidence.subscription_net && evidence.in_app_ads && evidence.ad_spend && evidence.other_expense_total;
  return BUSINESS_MONTH_CLOSE_LINES.map((line) => {
    const known = line === "profit" ? all : evidence[line];
    const finalCents = known ? after[line] : null;
    return {
      line,
      estimatedCents: before[line],
      finalCents,
      diffCents: finalCents === null ? null : unitsToCents(centsToUnits(finalCents) - centsToUnits(before[line])),
    };
  });
}

/** A P&L row with the opposite amount (the estimate view takes a final replacement out). */
function negated(row: BusinessPnlRow): BusinessPnlRow {
  return { ...row, usdCents: unitsToCents(-centsToUnits(row.usdCents)) };
}

/**
 * The estimate view's rows: the month's rows, with each final replacement swapped for the estimated row it replaced
 * (`root`, the first row of its chain, when it lies in the same month).
 */
export function monthCloseEstimateRows(
  rows: readonly BusinessPnlRow[],
  swaps: ReadonlyArray<{ replacement: BusinessPnlRow; root: BusinessPnlRow }>,
): BusinessPnlRow[] {
  return [...rows, ...swaps.flatMap((swap) => [negated(swap.replacement), swap.root])];
}

// ---------------------------------------------------------------------------
// Close adjustments and store reports
// ---------------------------------------------------------------------------

/** `close:<month>:<category>:<projectId|->:<areaId|->` (§6.6.5). */
export function monthCloseAdjustmentKey(month: BusinessMonth, category: string, projectId: string | null, areaId: string | null): string {
  return `close:${month}:${category}:${projectId ?? "-"}:${areaId ?? "-"}`;
}

/** A line's final figure from the evidence (USD cents). */
export interface MonthCloseTarget {
  category: BusinessLedgerCategory;
  projectId: string | null;
  areaId: string | null;
  usdCents: BusinessCents;
}

/** The adjustment each target needs against the month's rows (close adjustments left out of `rows`). */
export function monthCloseAdjustments(
  targets: readonly MonthCloseTarget[],
  rows: ReadonlyArray<Pick<BusinessPnlRow, "category" | "projectId" | "areaId" | "usdCents">>,
): Array<MonthCloseTarget & { deltaCents: BusinessCents }> {
  return targets.map((target) => {
    const base = rows
      .filter((row) => row.category === target.category && row.projectId === target.projectId && row.areaId === target.areaId)
      .reduce((total, row) => total + centsToUnits(row.usdCents), 0n);
    return { ...target, deltaCents: unitsToCents(centsToUnits(target.usdCents) - base) };
  });
}

/** A store report's lines summed per category, in the ledger's sign convention (see the file comment). */
export function storeReportLineTotals(lines: ReadonlyArray<{ category: string; amountCents: string }>): Map<BusinessLedgerCategory, BusinessCents> {
  const totals = new Map<BusinessLedgerCategory, bigint>();
  for (const line of lines) {
    if (!BUSINESS_LEDGER_CATEGORY_KEYS.includes(line.category as BusinessLedgerCategory)) continue;
    const category = line.category as BusinessLedgerCategory;
    let units = centsToUnits(line.amountCents);
    if (businessCategoryMeta(category).sign === -1 && units > 0n) units = -units;
    totals.set(category, (totals.get(category) ?? 0n) + units);
  }
  return new Map([...totals].map(([category, units]) => [category, unitsToCents(units)]));
}

/** "fark +%0,8": the report against the month's rows of the same categories, one decimal; null without rows. */
export function storeReportDiffPercent(reportCents: string, estimatedCents: string): BusinessPercent | null {
  const difference = centsToUnits(reportCents) - centsToUnits(estimatedCents);
  return percent(unitsToCents(difference), estimatedCents, 1);
}

// ---------------------------------------------------------------------------
// The month summary ("Aylık özet")
// ---------------------------------------------------------------------------

/** The summary saved with the close (`BusinessMonthCloseSummary`); a part without data is left out. */
export function monthCloseSummary(input: {
  final: PnlResult;
  previousProfitCents: BusinessCents | null;
  budget: { areaCount: number; areasOver: number } | null;
  verdicts: Record<BusinessVerdict, number> | null;
  subscribers: { start: number | null; end: number | null } | null;
}): BusinessMonthCloseSummary {
  const marketing = input.final.expense.groups.find((group) => group.group === "marketing");
  return {
    pnl: {
      incomeCents: normalizeCents(input.final.income.totalCents),
      expenseCents: normalizeCents(input.final.expense.totalCents),
      profitCents: normalizeCents(input.final.profitCents),
      previousProfitCents: input.previousProfitCents === null ? null : normalizeCents(input.previousProfitCents),
    },
    marketing: {
      spentCents: normalizeCents(marketing?.cents ?? "0"),
      areaCount: input.budget?.areaCount ?? null,
      areasOver: input.budget?.areasOver ?? null,
    },
    ...(input.verdicts ? { verdicts: input.verdicts } : {}),
    ...(input.subscribers ? { subscribers: input.subscribers } : {}),
  };
}
