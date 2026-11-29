/**
 * Fork (finance, phase 3): the rules of Nakit, `/:prefix/finance/cash` (doc/business-finance.md §6.5, §11.1, draft
 * FinansKasa), kept free of React so every state can be tested. The server computes every figure of the view
 * (`GET /cash`, `computeBusinessCashView` in the shared module: the opening balance, the money expected in and out, the
 * totals, the other scenario's totals, the weekly balances, the low point and the payout table); this file only picks
 * the scenario, names each line from its codes, scales the weekly picture for drawing and reads the two forms (the bank
 * balance and the payout days). Nothing here projects a balance.
 */
import {
  BUSINESS_CASH_INFLOW_KINDS,
  BUSINESS_CASH_OUTFLOW_GROUPS,
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  addDays,
  businessAddMonths,
  businessCashBalanceRange,
  businessCashSettingsSchema,
  compareCents,
  isBusinessDay,
  isBusinessMonth,
  isBusinessTimeZone,
  localDay,
  normalizeCents,
  percent,
  subtractCents,
  type BusinessCashInflowKind,
  type BusinessCashOutflowGroup,
  type BusinessCashScenario,
  type BusinessCashSettingsResolved,
  type BusinessCashView,
  type BusinessCents,
  type BusinessDay,
  type BusinessFinanceLocale,
  type BusinessMonth,
} from "@paperclipai/shared";
import { budgetAmountInputText, parseBudgetAmount } from "./budget-model";

const ZERO = "0";

type CashInflow = BusinessCashView["inflows"][number];
type CashOutflow = BusinessCashView["outflows"][number];
type CashPayoutRow = BusinessCashView["payoutTable"][number];

// ---------------------------------------------------------------------------
// Scenario, days and months
// ---------------------------------------------------------------------------

/** `?scenario=` of the page: the approved budgets unless the proposal is asked for. */
export function parseCashScenario(value: string | null | undefined): BusinessCashScenario {
  return value === "proposal" ? "proposal" : "approved";
}

/**
 * Today in the finance time zone: the day after the view's `asOfDay` (the server's yesterday) when there is a view,
 * else the browser's clock in the settings' zone (a zone the browser does not know reads as the default zone).
 */
export function cashToday(
  view: Pick<BusinessCashView, "asOfDay"> | null | undefined,
  timeZone: string | null | undefined,
  now: Date = new Date(),
): BusinessDay {
  if (view?.asOfDay && isBusinessDay(view.asOfDay)) return addDays(view.asOfDay, 1);
  return localDay(now, isBusinessTimeZone(timeZone) ? timeZone : BUSINESS_FINANCE_DEFAULT_TIME_ZONE);
}

export interface CashMonthOption {
  month: BusinessMonth;
  current: boolean;
}

/**
 * The month switch: this month and the two after it (a budget proposal is mostly for a coming month), plus the viewed
 * month when a link opened another one.
 */
export function cashMonthOptions(currentMonth: BusinessMonth, viewMonth: BusinessMonth | null | undefined): CashMonthOption[] {
  const months = [0, 1, 2].map((offset) => businessAddMonths(currentMonth, offset));
  if (viewMonth && isBusinessMonth(viewMonth) && !months.includes(viewMonth)) {
    months.push(viewMonth);
    months.sort();
  }
  return months.map((month) => ({ month, current: month === currentMonth }));
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

export interface CashInflowSource {
  kind: BusinessCashInflowKind | null;
  /** The income month the money belongs to (October's income arrives in December). */
  month: BusinessMonth | null;
}

function inflowKind(value: string | null | undefined): BusinessCashInflowKind | null {
  return (BUSINESS_CASH_INFLOW_KINDS as readonly string[]).includes(value ?? "") ? (value as BusinessCashInflowKind) : null;
}

/**
 * Which income an expected inflow is: the store payout of a month's subscription income, or a month's in-app ad income.
 * The screen words every line itself (doc §11.3), from the inflow's `kind` and `sourceMonth` (always sent since decision
 * 7 of the phase-3 integration; its `label` is the same code). A kind or month the screen does not know stays null, and
 * the screen then shows the label as it came.
 */
export function cashInflowSource(inflow: Pick<CashInflow, "kind" | "sourceMonth">): CashInflowSource {
  return { kind: inflowKind(inflow.kind), month: isBusinessMonth(inflow.sourceMonth) ? inflow.sourceMonth : null };
}

/** An outflow's group (`BUSINESS_CASH_OUTFLOW_GROUPS`), or null for one this screen has no words for (shown as it came). */
export function cashOutflowGroup(group: string): BusinessCashOutflowGroup | null {
  const key = group.trim();
  return (BUSINESS_CASH_OUTFLOW_GROUPS as readonly string[]).includes(key) ? (key as BusinessCashOutflowGroup) : null;
}

function byDay(a: { day: BusinessDay }, b: { day: BusinessDay }): number {
  return a.day < b.day ? -1 : a.day > b.day ? 1 : 0;
}

/** The money expected in, by the day it arrives. */
export function cashInflowsByDay(view: Pick<BusinessCashView, "inflows">): CashInflow[] {
  return [...view.inflows].sort(byDay);
}

/** The money expected out, in the groups' screen order; groups without words keep their order at the end. */
export function cashOutflowsInOrder(view: Pick<BusinessCashView, "outflows">): CashOutflow[] {
  const rank = (group: string) => {
    const known = cashOutflowGroup(group);
    return known ? BUSINESS_CASH_OUTFLOW_GROUPS.indexOf(known) : BUSINESS_CASH_OUTFLOW_GROUPS.length;
  };
  return [...view.outflows].sort((a, b) => rank(a.group) - rank(b.group));
}

/** The totals the server sent (always, since decision 7 of the phase-3 integration); the screen never adds lines up. */
export function cashTotals(view: Pick<BusinessCashView, "inflowTotalCents" | "outflowTotalCents">): { inflowCents: BusinessCents; outflowCents: BusinessCents } {
  return { inflowCents: normalizeCents(view.inflowTotalCents), outflowCents: normalizeCents(view.outflowTotalCents) };
}

/** The largest inflow (the first of equal ones by day): the tile's sentence names it. */
export function cashLargestInflow(view: Pick<BusinessCashView, "inflows">): CashInflow | null {
  let largest: CashInflow | null = null;
  for (const inflow of cashInflowsByDay(view)) {
    if (!largest || compareCents(inflow.cents, largest.cents) > 0) largest = inflow;
  }
  return largest;
}

/** The first day after `day` on which money comes in (the low point's note). */
export function cashNextInflowDay(view: Pick<BusinessCashView, "inflows">, day: BusinessDay): BusinessDay | null {
  let next: BusinessDay | null = null;
  for (const inflow of view.inflows) {
    if (inflow.day > day && compareCents(inflow.cents, ZERO) > 0 && (next === null || inflow.day < next)) next = inflow.day;
  }
  return next;
}

/**
 * The other scenario's amount under a line it changes: the marketing plan's line and the total out
 * (`otherScenarioMarketingCents`, `otherScenarioOutflowTotalCents`, always sent; only marketing differs between the
 * scenarios). Null when the amount is the same.
 */
export function cashOtherScenarioCents(
  view: Pick<BusinessCashView, "otherScenarioMarketingCents" | "otherScenarioOutflowTotalCents">,
  line: { kind: "marketing" | "total"; cents: BusinessCents },
): BusinessCents | null {
  const other = line.kind === "marketing" ? view.otherScenarioMarketingCents : view.otherScenarioOutflowTotalCents;
  if (compareCents(other, line.cents) === 0) return null;
  return normalizeCents(other);
}

export interface CashScenarioEnds {
  approvedCents: BusinessCents;
  proposalCents: BusinessCents;
  /** The proposal changes the month-end balance. */
  differs: boolean;
  /** The proposal leaves less at month end (it spends more). */
  proposalSpendsMore: boolean;
}

/** The month-end balance of both scenarios, whichever the view was read for. */
export function cashScenarioEnds(view: Pick<BusinessCashView, "scenario" | "monthEndBalanceCents" | "otherScenarioMonthEndCents">): CashScenarioEnds {
  const approved = view.scenario === "approved" ? view.monthEndBalanceCents : view.otherScenarioMonthEndCents;
  const proposal = view.scenario === "approved" ? view.otherScenarioMonthEndCents : view.monthEndBalanceCents;
  const order = compareCents(proposal, approved);
  return {
    approvedCents: normalizeCents(approved),
    proposalCents: normalizeCents(proposal),
    differs: order !== 0,
    proposalSpendsMore: order < 0,
  };
}

/** The day the view month's own income is paid out: extra spend this month earns its first money then, at the earliest. */
export function cashMonthIncomePayoutDay(view: Pick<BusinessCashView, "month" | "payoutTable">): BusinessDay | null {
  return view.payoutTable.find((row) => row.month === view.month)?.storePayoutDay ?? null;
}

/**
 * Where the opening balance comes from: the balance the owner typed (`enteredBalance`, always sent since decision 7 of
 * the phase-3 integration: a view exists only once a balance was typed), or the balance projected to a later month's
 * first day.
 */
export function cashOpeningKind(view: Pick<BusinessCashView, "openingBalance" | "enteredBalance">): "typed" | "projected" {
  const entered = view.enteredBalance;
  return entered.day === view.openingBalance.day && compareCents(entered.cents, view.openingBalance.cents) === 0 ? "typed" : "projected";
}

export function cashIsNegative(cents: BusinessCents): boolean {
  return compareCents(cents, ZERO) < 0;
}

// ---------------------------------------------------------------------------
// The payout table and the weekly picture
// ---------------------------------------------------------------------------

export interface CashPayoutLine extends CashPayoutRow {
  /** The month has not ended: its income is still building up ("Henüz oluşuyor"). */
  forming: boolean;
}

/**
 * The payout table, oldest month first. A month that has not ended reads "Henüz oluşuyor": the server marks it
 * `projected` (its amounts are the last complete month's; always sent since decision 7 of the phase-3 integration).
 */
export function cashPayoutLines(view: Pick<BusinessCashView, "payoutTable">): CashPayoutLine[] {
  return [...view.payoutTable]
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0))
    .map((row) => ({ ...row, forming: row.projected }));
}

function absCents(cents: BusinessCents): BusinessCents {
  return cashIsNegative(cents) ? subtractCents(ZERO, cents) : normalizeCents(cents);
}

/** A display share (0–100) of a bar on the chart's scale; never used for money. */
function barShare(part: BusinessCents, whole: BusinessCents): number {
  if (compareCents(whole, ZERO) <= 0 || compareCents(part, ZERO) <= 0) return 0;
  const value = Number(percent(part, whole, 1) ?? "0");
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

export interface CashWeekBar {
  endDay: BusinessDay;
  balanceCents: BusinessCents;
  negative: boolean;
  /** Share (0–100) of the chart's scale: the largest balance, either side of zero. */
  height: number;
}

export interface CashWeekChart {
  /** Some value is below zero: bars go up and down from a middle zero line. */
  split: boolean;
  bars: CashWeekBar[];
  low: { day: BusinessDay; balanceCents: BusinessCents; negative: boolean; height: number };
}

/** "Her haftanın sonunda bakiye": the weekly balances and the low point on one scale (doc §11.3: boxes, no library). */
export function cashWeekChart(view: Pick<BusinessCashView, "weeks" | "lowPoint">): CashWeekChart {
  let scale = absCents(view.lowPoint.balanceCents);
  for (const week of view.weeks) {
    const size = absCents(week.balanceCents);
    if (compareCents(size, scale) > 0) scale = size;
  }
  const bars = view.weeks.map((week) => ({
    endDay: week.endDay,
    balanceCents: normalizeCents(week.balanceCents),
    negative: cashIsNegative(week.balanceCents),
    height: barShare(absCents(week.balanceCents), scale),
  }));
  const lowNegative = cashIsNegative(view.lowPoint.balanceCents);
  return {
    split: lowNegative || bars.some((bar) => bar.negative),
    bars,
    low: {
      day: view.lowPoint.day,
      balanceCents: normalizeCents(view.lowPoint.balanceCents),
      negative: lowNegative,
      height: barShare(absCents(view.lowPoint.balanceCents), scale),
    },
  };
}

// ---------------------------------------------------------------------------
// The bank balance form (`PUT /cash/balance`)
// ---------------------------------------------------------------------------

export type CashBalanceAmount = { ok: true; cents: BusinessCents } | { ok: false; reason: "empty" | "invalid" };

/**
 * The balance as the owner types it in the UI language ("18.400", "18.400,50" tr; "18,400.50" en), read like a budget
 * amount (anything ambiguous is refused, not guessed); a leading minus marks an overdrawn account (the body takes a
 * signed amount, `businessCashBalanceSchema`).
 */
export function parseCashBalanceAmount(text: string, locale: BusinessFinanceLocale): CashBalanceAmount {
  const trimmed = text.trim();
  const negative = /^[-−]/.test(trimmed);
  const parsed = parseBudgetAmount(negative ? trimmed.slice(1) : trimmed, locale);
  if (!parsed.ok) return negative ? { ok: false, reason: "invalid" } : parsed;
  return { ok: true, cents: negative ? subtractCents(ZERO, parsed.cents) : parsed.cents };
}

/** A stored balance written back into the field in the UI language ("18.400", "-1.250,50"). */
export function cashBalanceInputText(cents: BusinessCents, locale: BusinessFinanceLocale): string {
  const negative = cashIsNegative(cents);
  const text = budgetAmountInputText(negative ? subtractCents(ZERO, cents) : normalizeCents(cents), locale);
  return negative ? `-${text}` : text;
}

export type CashBalanceDayProblem = "dayInvalid" | "dayFuture" | "dayTooOld";

/** The balance's day: a calendar day the server takes (`businessCashBalanceRange`: today back to 400 days ago). */
export function cashBalanceDayProblem(day: string, today: BusinessDay): CashBalanceDayProblem | null {
  if (!isBusinessDay(day)) return "dayInvalid";
  const range = businessCashBalanceRange(today);
  if (day > range.max) return "dayFuture";
  return day < range.min ? "dayTooOld" : null;
}

// ---------------------------------------------------------------------------
// The payout days (`PUT /settings { cashSettings }`)
// ---------------------------------------------------------------------------

export type CashSettingsKey = keyof BusinessCashSettingsResolved;
export const CASH_SETTINGS_KEYS = ["storePayoutLagDays", "inAppAdsPayoutMonthsLater", "inAppAdsPayoutDay"] as const satisfies readonly CashSettingsKey[];
export type CashSettingsTexts = Record<CashSettingsKey, string>;

/** A field's range, read from the shared schema so the form and the server never disagree. */
export function cashSettingsBounds(key: CashSettingsKey): { min: number; max: number } {
  const field = businessCashSettingsSchema.shape[key].unwrap();
  return { min: field.minValue ?? 0, max: field.maxValue ?? Number.MAX_SAFE_INTEGER };
}

export function cashSettingsTexts(values: BusinessCashSettingsResolved): CashSettingsTexts {
  return {
    storePayoutLagDays: String(values.storePayoutLagDays),
    inAppAdsPayoutMonthsLater: String(values.inAppAdsPayoutMonthsLater),
    inAppAdsPayoutDay: String(values.inAppAdsPayoutDay),
  };
}

export type CashSettingsForm =
  | { ok: true; body: BusinessCashSettingsResolved }
  | { ok: false; problems: Partial<Record<CashSettingsKey, { min: number; max: number }>> };

/**
 * The three typed numbers, each a whole number in its range. All three are sent together: the server stores the
 * object as it comes, so a field left out would fall back to its default.
 */
export function parseCashSettingsForm(texts: CashSettingsTexts): CashSettingsForm {
  const body: Partial<BusinessCashSettingsResolved> = {};
  const problems: Partial<Record<CashSettingsKey, { min: number; max: number }>> = {};
  for (const key of CASH_SETTINGS_KEYS) {
    const raw = texts[key].trim();
    const value = /^\d{1,4}$/.test(raw) ? Number(raw) : Number.NaN;
    if (Number.isInteger(value) && businessCashSettingsSchema.shape[key].safeParse(value).success) body[key] = value;
    else problems[key] = cashSettingsBounds(key);
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  return { ok: true, body: body as BusinessCashSettingsResolved };
}
