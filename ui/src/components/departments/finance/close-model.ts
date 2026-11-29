/**
 * Fork (finance, phase 3): the rules of Ay kapanışı (doc/business-finance.md §6.5, §11.1, §11.4 #21, #43 and #47; draft
 * FinansAyKapanisi): which of the four checks are done, what is left before the month can close, the day "Eksik günleri
 * iste" asks from, how the saved month summary reads, the corrections that reached a closed month later, a closed
 * month's correction in the entry dialog, and the month the links of Genel bakış and Kaynaklar open. Free of React so
 * each state is tested. Every figure comes from the server (`GET /month-closes/:month`, `GET /sources`, `GET /entries`);
 * this file only checks, orders and picks the month.
 */
import {
  BUSINESS_ENTRIES_MAX_RANGE_DAYS,
  BUSINESS_VERDICTS,
  addDays,
  businessAddMonths,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  isBusinessDay,
  sumCents,
  type BusinessCents,
  type BusinessDay,
  type BusinessEntryCreateBody,
  type BusinessFinanceLocale,
  type BusinessLedgerEntryView,
  type BusinessMonth,
  type BusinessMonthClose,
  type BusinessMonthCloseSummary,
  type BusinessSourceView,
  type BusinessVerdict,
} from "@paperclipai/shared";
import { entrySignedUsdCents } from "./entries-model";
import { currentFinanceMonth, resendRange, sourceCanResend, sourceResendProgress } from "./finance-model";

type Checklist = BusinessMonthClose["checklist"];

// ---------------------------------------------------------------------------
// The four checks (§6.5: sources complete, invoices entered or dismissed, store reports, in-app ad income final)
// ---------------------------------------------------------------------------

/** The draft's order of the checklist cards. */
export const MONTH_CLOSE_CHECKS = ["sources", "invoices", "storeReports", "inAppAds"] as const;
export type MonthCloseCheck = (typeof MONTH_CLOSE_CHECKS)[number];

/** Whether a check is done by the rows the server sent; an empty list leaves nothing to wait for. */
export function monthCloseCheckDone(checklist: Checklist, check: MonthCloseCheck): boolean {
  if (check === "sources") return checklist.sources.every((row) => row.complete);
  if (check === "invoices") return checklist.invoices.every((row) => row.entered || row.dismissed);
  if (check === "storeReports") return checklist.storeReports.every((row) => row.received);
  return checklist.inAppAds.final;
}

/** "{n}/4 kontrol tamam" (§11.4 #47) and each card's state. */
export function monthCloseProgress(checklist: Checklist): { done: number; total: number; checks: Record<MonthCloseCheck, boolean> } {
  const checks = Object.fromEntries(MONTH_CLOSE_CHECKS.map((check) => [check, monthCloseCheckDone(checklist, check)])) as Record<
    MonthCloseCheck,
    boolean
  >;
  return { done: MONTH_CLOSE_CHECKS.filter((check) => checks[check]).length, total: MONTH_CLOSE_CHECKS.length, checks };
}

export type MonthCloseMissing =
  | { kind: "source"; key: string; name: string; days: number }
  | { kind: "invoice"; key: string; vendor: string }
  | { kind: "storeReport"; key: string; name: string }
  | { kind: "inAppAds"; key: string };

/** "Kapatmak için kalan: …": what keeps each check open, in the cards' order. */
export function monthCloseMissing(checklist: Checklist): MonthCloseMissing[] {
  const missing: MonthCloseMissing[] = [];
  for (const row of checklist.sources) {
    if (!row.complete) {
      missing.push({ kind: "source", key: `source:${row.sourceId}`, name: row.name, days: Math.max(0, row.daysInMonth - row.daysWithData) });
    }
  }
  for (const row of checklist.invoices) {
    if (!row.entered && !row.dismissed) missing.push({ kind: "invoice", key: `invoice:${row.recurringKey}`, vendor: row.vendor });
  }
  for (const row of checklist.storeReports) {
    if (!row.received) missing.push({ kind: "storeReport", key: `store:${row.sourceId}`, name: row.name });
  }
  if (!checklist.inAppAds.final) missing.push({ kind: "inAppAds", key: "in-app-ads" });
  return missing;
}

/** The draft's row order of "Tahmini ile kesin arasındaki fark", profit last. */
export const MONTH_CLOSE_DIFF_LINES = ["subscription_net", "in_app_ads", "ad_spend", "other_expense_total", "profit"] as const;

/** The difference list in that order; a line the server does not send is not invented. */
export function orderedMonthCloseDiff(diff: BusinessMonthClose["diff"]): BusinessMonthClose["diff"] {
  const rank = (line: string) => {
    const index = (MONTH_CLOSE_DIFF_LINES as readonly string[]).indexOf(line);
    return index === -1 ? MONTH_CLOSE_DIFF_LINES.length : index;
  };
  return [...diff].sort((a, b) => rank(a.line) - rank(b.line));
}

/** Items joined the way each language lists them ("a, b ve c", "a, b, and c"). */
export function joinMissing(items: readonly string[], locale: BusinessFinanceLocale): string {
  if (items.length < 2) return items[0] ?? "";
  try {
    return new Intl.ListFormat(locale === "tr" ? "tr-TR" : "en-US", { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

// ---------------------------------------------------------------------------
// The month's place in time and the close bar
// ---------------------------------------------------------------------------

export type MonthCloseTiming = "past" | "current" | "future";

/** Past, current or future month of the finance time zone (`asOfDay` is yesterday there); null while unknown. */
export function monthCloseTiming(month: BusinessMonth, asOfDay: BusinessDay | null | undefined): MonthCloseTiming | null {
  if (!asOfDay || !isBusinessDay(asOfDay)) return null;
  const current = currentFinanceMonth(asOfDay);
  if (month < current) return "past";
  return month === current ? "current" : "future";
}

export type MonthCloseStage = "closed" | "running" | "ready" | "notReady";

/**
 * The close bar: closed, the month still running (only a past month closes, 422 `month_not_past`), ready or not ready.
 * The server's `closeBlocker` (the code `POST …/close` would refuse with now; always sent, decision 7 of the phase-3
 * integration) and `ready` decide; the month's place says "running" before the server's answer is known.
 */
export function monthCloseStage(
  close: Pick<BusinessMonthClose, "state" | "ready" | "closeBlocker">,
  timing: MonthCloseTiming | null,
): MonthCloseStage {
  if (close.state === "closed") return "closed";
  if (timing === "current" || timing === "future" || close.closeBlocker === "month_not_past") return "running";
  if (close.closeBlocker === "previous_month_open" || close.closeBlocker === "month_not_ready") return "notReady";
  return close.ready ? "ready" : "notReady";
}

/**
 * Whether the previous month's close holds this one: the server's `closeBlocker` says so (always sent since decision 7
 * of the phase-3 integration), never a guess from the month's own list.
 */
export function monthCloseWaitsForPrevious(close: Pick<BusinessMonthClose, "closeBlocker">): boolean {
  return close.closeBlocker === "previous_month_open";
}

/**
 * The next month's state as far as a closed month needs it ("Yeniden aç" waits while it is closed, and the closed box
 * names the month a later correction goes to while it is open): the server's `reopenBlocker` (always sent since decision
 * 7 of the phase-3 integration), so the page never reads the next month for it.
 */
export function monthCloseNextState(close: Pick<BusinessMonthClose, "reopenBlocker">): BusinessMonthClose["state"] {
  return close.reopenBlocker === "next_month_closed" ? "closed" : "open";
}

/** The month the links of Genel bakış and Kaynaklar open: the viewed month once it has ended, else the month before. */
export function closeLinkMonth(viewedMonth: BusinessMonth, asOfDay: BusinessDay): BusinessMonth {
  const current = currentFinanceMonth(asOfDay);
  return viewedMonth < current ? viewedMonth : businessAddMonths(current, -1);
}

// ---------------------------------------------------------------------------
// "Eksik günleri iste" (`POST /sources/:id/resend { from }`)
// ---------------------------------------------------------------------------

export type MissingDaysRequest =
  /** Ask from this day; the re-read runs to yesterday. */
  | { kind: "ask"; from: BusinessDay }
  /** A re-read from this day or earlier already waits or runs. */
  | { kind: "running"; resend: NonNullable<BusinessSourceView["resend"]> }
  /** None of the month's days can be read again any more (Apple keeps 88 days of reports). */
  | { kind: "tooOld"; days: number }
  /** Not a source that reads days again (not connected, typed in, or unknown to `GET /sources`). */
  | { kind: "unavailable" };

/**
 * The first day to ask again for a source whose month is incomplete: its first missing day of the month
 * (`GET /sources?month=` coverage), else the month's first day, never before the shared re-read range
 * (`businessResendRange`: 400 days for a server pull, 88 for a device). A re-read that already starts on that day or
 * earlier is shown instead of a second request.
 */
export function missingDaysRequest(
  month: BusinessMonth,
  source: Pick<BusinessSourceView, "mode" | "displayStatus" | "coverage" | "resend"> | null | undefined,
  asOfDay: BusinessDay | null | undefined,
): MissingDaysRequest {
  if (!source || !asOfDay || !isBusinessDay(asOfDay) || !sourceCanResend(source)) return { kind: "unavailable" };
  const range = resendRange(source.mode, asOfDay);
  const firstMissing =
    (source.coverage?.missingDays ?? []).filter((day) => isBusinessDay(day) && businessMonthOfDay(day) === month).sort()[0] ??
    businessMonthFirstDay(month);
  const from = firstMissing < range.min ? range.min : firstMissing;
  const lastDay = businessMonthLastDay(month);
  if (from > (lastDay < range.max ? lastDay : range.max)) return { kind: "tooOld", days: range.days };
  const resend = sourceResendProgress(source);
  if (resend && resend.from <= from) return { kind: "running", resend };
  return { kind: "ask", from };
}

// ---------------------------------------------------------------------------
// "Aylık özet" (`BusinessMonthClose.summary`, saved with the close)
// ---------------------------------------------------------------------------

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function cents(value: unknown): BusinessCents | null {
  return typeof value === "string" && /^-?\d{1,20}(\.\d{1,7})?$/.test(value) ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * The summary in the shape the screen reads (`BusinessMonthCloseSummary`), each part checked: a part with a missing or
 * malformed value is left out, so a summary of another shape shows fewer lines, never a wrong one.
 */
export function readMonthCloseSummary(summary: unknown): BusinessMonthCloseSummary {
  const root = record(summary);
  const result: BusinessMonthCloseSummary = {};
  if (!root) return result;
  const pnl = record(root.pnl);
  const income = cents(pnl?.incomeCents);
  const expense = cents(pnl?.expenseCents);
  const profit = cents(pnl?.profitCents);
  if (income && expense && profit) {
    result.pnl = { incomeCents: income, expenseCents: expense, profitCents: profit, previousProfitCents: cents(pnl?.previousProfitCents) };
  }
  const marketing = record(root.marketing);
  const spent = cents(marketing?.spentCents);
  if (spent) {
    const areaCount = count(marketing?.areaCount);
    const areasOver = count(marketing?.areasOver);
    const consistent = areaCount !== null && areasOver !== null && areasOver <= areaCount;
    result.marketing = { spentCents: spent, areaCount: consistent ? areaCount : null, areasOver: consistent ? areasOver : null };
  }
  const verdicts = record(root.verdicts);
  if (verdicts && BUSINESS_VERDICTS.every((verdict) => count(verdicts[verdict]) !== null)) {
    result.verdicts = Object.fromEntries(BUSINESS_VERDICTS.map((verdict) => [verdict, count(verdicts[verdict]) ?? 0])) as Record<
      BusinessVerdict,
      number
    >;
  }
  const subscribers = record(root.subscribers);
  const start = count(subscribers?.start);
  const end = count(subscribers?.end);
  if (start !== null && end !== null) result.subscribers = { start, end };
  return result;
}

export function monthCloseSummaryEmpty(summary: BusinessMonthCloseSummary): boolean {
  return !summary.pnl && !summary.marketing && !summary.verdicts && !summary.subscribers;
}

/** The verdicts worth a word: the non-zero counts, in the verdict order (Kârlı, Sınırda, Zararda, Erken). */
export function summaryVerdictCounts(verdicts: Record<BusinessVerdict, number>): Array<{ verdict: BusinessVerdict; count: number }> {
  return BUSINESS_VERDICTS.map((verdict) => ({ verdict, count: verdicts[verdict] })).filter((item) => item.count > 0);
}

// ---------------------------------------------------------------------------
// Corrections that reached a closed month later (prior-period adjustments, §6.6.6 step 6, §13.3 item 27)
// ---------------------------------------------------------------------------

/**
 * The `GET /entries` days that hold the month's later corrections: they are booked on the first day of the first open
 * month after it, so from the next month's first day up to today, at most 92 days (`truncated` when the range had to
 * stop before today). Null while the next month has not started.
 */
export function laterAdjustmentsRange(
  month: BusinessMonth,
  asOfDay: BusinessDay,
): { from: BusinessDay; to: BusinessDay; truncated: boolean } | null {
  const from = businessMonthFirstDay(businessAddMonths(month, 1));
  const today = addDays(asOfDay, 1);
  if (from > today) return null;
  const limit = addDays(from, BUSINESS_ENTRIES_MAX_RANGE_DAYS - 1);
  return today <= limit ? { from, to: today, truncated: false } : { from, to: limit, truncated: true };
}

/** The month's prior-period adjustments among correction rows, oldest first. */
export function laterAdjustments(entries: readonly BusinessLedgerEntryView[], month: BusinessMonth): BusinessLedgerEntryView[] {
  return entries
    .filter((entry) => entry.entryKind === "prior_period_adjustment" && entry.adjustsMonth === month && entry.voidedAt === null)
    .sort((a, b) => a.day.localeCompare(b.day) || a.firstReceivedAt.localeCompare(b.firstReceivedAt) || a.id.localeCompare(b.id));
}

/** Their effect on profit: income adds, an expense subtracts (each row's signed USD, as Kayıtlar shows it). */
export function laterAdjustmentsEffect(entries: readonly BusinessLedgerEntryView[]): BusinessCents {
  return sumCents(entries.map((entry) => entrySignedUsdCents(entry)));
}

// ---------------------------------------------------------------------------
// A closed month's correction in the entry dialog (`POST /entries` with `adjustsMonth`, §6.3.2)
// ---------------------------------------------------------------------------

/** The day a closed month's correction starts on: the month's last day. */
export function adjustmentDefaultDay(month: BusinessMonth): BusinessDay {
  return businessMonthLastDay(month);
}

/** The day must lie in the corrected month (the server refuses another day with a 400 on `adjustsMonth`). */
export function adjustmentDayProblem(day: string, month: BusinessMonth | null | undefined): "outside" | null {
  if (!month || !isBusinessDay(day)) return null;
  return businessMonthOfDay(day) === month ? null : "outside";
}

/**
 * The body of a closed month's correction: `adjustsMonth` set and never a monthly repeat, because the row is booked on
 * the first day of the first open month, whose own invoice reminder it must not answer.
 */
export function withAdjustsMonth(body: BusinessEntryCreateBody, month: BusinessMonth | null | undefined): BusinessEntryCreateBody {
  if (!month) return body;
  return { ...body, adjustsMonth: month, ...(body.direction === "expense" ? { recurring: false } : {}) };
}

/** The month a refused day belongs to (409 `month_closed` names the typed day's month), or null for a bad day. */
export function closedMonthOfDay(day: string): BusinessMonth | null {
  return isBusinessDay(day) ? businessMonthOfDay(day) : null;
}
