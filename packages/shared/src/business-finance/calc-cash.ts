/**
 * Fork (finance, phase 3): the cash view's rules, Nakit (doc/business-finance.md §6.5 "Cash", §13.3 item 27).
 *
 * When each month's income reaches the bank, what leaves it and on which days, and the daily balance projected from the
 * bank balance the owner typed (`PUT /cash/balance`). Inputs are plain objects with cents strings; arithmetic uses the
 * bigint units of `../money.ts`, each amount rounded once, and the days of a spread amount add up to it exactly. Public
 * through `../business-finance.ts`; the server (`server/src/services/business-finance/cash.ts`) only loads rows and calls
 * `computeBusinessCashView`.
 *
 * The rules (as built in phase 3, 2026-11-29):
 * - Payouts (§13.3 item 27): a month's subscription income ("elinize geçen": customers paid less store tax, refunds and
 *   store commission, whatever the income basis, because that is what the store pays out) reaches the bank
 *   `storePayoutLagDays` (34) days after the month's last day; its in-app ad income on day `inAppAdsPayoutDay` (21) of the
 *   month `inAppAdsPayoutMonthsLater` (1 since the owner's AdMob decision of 2026-12-01; it was 2) months later, or on that
 *   month's last day when it is shorter. The owner changes the three numbers with `PUT /settings` `cashSettings`. A
 *   month's inflows are the payouts dated in it: with the defaults October's store payout comes on 4 December and its
 *   in-app ad income on 21 November (the doc's "M−1" would date the store payout in the month after M).
 * - The income of a month that has not ended (the current month or later) is not known yet: the last complete month's
 *   stands in for it, marked `projected` and always estimated. A complete month's income is its ledger's: `final` once
 *   the month is closed, else `estimated`.
 * - Outflows (§6.5): the scenario's marketing plans (§4.3 item 1 with its carry-over; under "proposal" each live area's
 *   pending budget, requested before draft, counts as approved) spread evenly over the month's days, because ad money
 *   leaves when it is spent; servers split on the 1st and the 15th; AI and agent cost on the last day; tools and
 *   subscriptions spread per day; salaries and other fixed costs on the 1st while their switches are on. These come from
 *   the month before, but never from a month that has not ended: a later month copies the last complete month.
 *   `other_expense` (one-offs) and `other_income` are not projected.
 * - The typed balance is the balance at the start of its day, and the projection runs day by day from it. A month that
 *   starts after that day opens with the projected balance of its first day; the month that holds the day opens on it,
 *   and its inflows, outflows and totals count from that day, so month end = opening + inflows − outflows always holds.
 * - Weekly balances at the end of days 7, 14, 21 and the month's last day (those on or after the opening day); the low
 *   point is the lowest daily closing balance from the opening day on, the earliest day on a tie.
 */
import { centsToUnits, normalizeCents, unitsToCents, type MoneyInput } from "../money.js";
import { effectiveBudget, type BusinessBudgetRowLite } from "./calc-budget.js";
import { computeProfitAndLoss, type BusinessPnlRow } from "./calc-pnl.js";
import {
  businessCategoryMeta,
  type BusinessCashScenario,
  type BusinessCents,
  type BusinessCertainty,
  type BusinessDay,
  type BusinessLedgerCategory,
  type BusinessMonth,
} from "./constants.js";
import { assertMonth, pad2 } from "./internal/days.js";
import { roundDiv } from "./money.js";
import { businessCashSettingsSchema } from "./schemas.js";
import { BUSINESS_CASH_SETTINGS_DEFAULTS } from "./settings.js";
import {
  addDays,
  businessAddMonths,
  businessDaysInMonth,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
} from "./time.js";

// ---------------------------------------------------------------------------
// Enumerations and limits
// ---------------------------------------------------------------------------

/** What an inflow is: the store's payout of a month's subscription income, or the ad network's payout of its in-app ads. */
export const BUSINESS_CASH_INFLOW_KINDS = ["subscription", "in_app_ads"] as const;
export type BusinessCashInflowKind = (typeof BUSINESS_CASH_INFLOW_KINDS)[number];
/** Outflow groups in screen order: the P&L expense groups the cash view projects (§6.5). */
export const BUSINESS_CASH_OUTFLOW_GROUPS = ["marketing", "servers", "ai_agents", "tools", "salaries", "fixed_other"] as const;
export type BusinessCashOutflowGroup = (typeof BUSINESS_CASH_OUTFLOW_GROUPS)[number];
/** The groups copied from an earlier month (every group but the marketing plan). */
export type BusinessCashCostGroup = Exclude<BusinessCashOutflowGroup, "marketing">;
export const BUSINESS_CASH_COST_GROUPS = ["servers", "ai_agents", "tools", "salaries", "fixed_other"] as const satisfies readonly BusinessCashCostGroup[];
export const BUSINESS_CASH_OUTFLOW_SCHEDULES = ["daily", "day_1_and_15", "month_end", "day_1"] as const;
export type BusinessCashOutflowSchedule = (typeof BUSINESS_CASH_OUTFLOW_SCHEDULES)[number];
/** When each group leaves the bank (§6.5). */
export const BUSINESS_CASH_GROUP_SCHEDULES: Readonly<Record<BusinessCashOutflowGroup, BusinessCashOutflowSchedule>> = {
  marketing: "daily",
  servers: "day_1_and_15",
  ai_agents: "month_end",
  tools: "daily",
  salaries: "day_1",
  fixed_other: "day_1",
};
/** `GET /cash` projects at most this many months after the current month (a later month answers 400 `invalid_query`). */
export const BUSINESS_CASH_HORIZON_MONTHS = 12;
/** `PUT /cash/balance`: a balance's day lies between today and this many days back (the ledger's 400-day limit). */
export const BUSINESS_CASH_BALANCE_MAX_AGE_DAYS = 400;
/** Weekly balances: the end of these days and of the month's last day. */
export const BUSINESS_CASH_WEEK_END_DAYS = [7, 14, 21] as const;
/** The second server payment's day ("on the 1st and the 15th"). */
const SERVERS_SECOND_DAY = 15;
/**
 * The months back a payout of the viewed month (or a later one) can come from: the store pays at most 120 days after a
 * month's end and the ad networks at most 6 months later (`businessCashSettingsSchema`'s bounds), so 6 months cover both.
 */
const PAYOUT_LOOKBACK_MONTHS = 6;
const ZERO = normalizeCents(0);

// ---------------------------------------------------------------------------
// Settings and payout days
// ---------------------------------------------------------------------------

/** The cash settings with every value present (§2.3.1 `cash_settings`). */
export interface BusinessCashSettingsResolved {
  storePayoutLagDays: number;
  inAppAdsPayoutMonthsLater: number;
  inAppAdsPayoutDay: number;
}
const CASH_SETTING_KEYS = ["storePayoutLagDays", "inAppAdsPayoutMonthsLater", "inAppAdsPayoutDay"] as const;

/**
 * The stored `cash_settings` (`PUT /settings` `cashSettings`) with the defaults filled in (34 days, 1 month, day 21). A
 * stored value the settings schema would refuse (out of range, not a whole number, not a number) counts as missing.
 */
export function resolveBusinessCashSettings(stored: unknown): BusinessCashSettingsResolved {
  const source = stored !== null && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const resolved: BusinessCashSettingsResolved = { ...BUSINESS_CASH_SETTINGS_DEFAULTS };
  for (const key of CASH_SETTING_KEYS) {
    const parsed = businessCashSettingsSchema.shape[key].safeParse(source[key]);
    if (parsed.success && typeof parsed.data === "number") resolved[key] = parsed.data;
  }
  return resolved;
}

/** The day a month's subscription income reaches the bank: its last day + `storePayoutLagDays` (34). */
export function businessStorePayoutDay(month: BusinessMonth, settings: BusinessCashSettingsResolved): BusinessDay {
  return addDays(businessMonthLastDay(month), settings.storePayoutLagDays);
}

/** The day a month's in-app ad income is paid: day 21 of the month one month later by default (its last day when shorter). */
export function businessInAppAdsPayoutDay(month: BusinessMonth, settings: BusinessCashSettingsResolved): BusinessDay {
  const payMonth = businessAddMonths(month, settings.inAppAdsPayoutMonthsLater);
  return `${payMonth}-${pad2(Math.min(settings.inAppAdsPayoutDay, businessDaysInMonth(payMonth)))}`;
}

/** `PUT /cash/balance`: the days a balance may carry, from 400 days back to today (finance time zone). */
export function businessCashBalanceRange(today: BusinessDay): { min: BusinessDay; max: BusinessDay } {
  return { min: addDays(today, -BUSINESS_CASH_BALANCE_MAX_AGE_DAYS), max: today };
}

// ---------------------------------------------------------------------------
// Months the view reads
// ---------------------------------------------------------------------------

/** The last complete month: the month before the current one (the month of today in the finance time zone). */
export function businessCashLastCompleteMonth(currentMonth: BusinessMonth): BusinessMonth {
  return businessAddMonths(currentMonth, -1);
}

/** The month whose servers, AI cost, tools, salaries and fixed costs month M repeats: M − 1, never a month that has not ended. */
export function businessCashCostBasisMonth(month: BusinessMonth, currentMonth: BusinessMonth): BusinessMonth {
  const previous = businessAddMonths(month, -1);
  const lastComplete = businessCashLastCompleteMonth(currentMonth);
  return previous < lastComplete ? previous : lastComplete;
}

/** The farthest month `GET /cash` projects (the current month + 12). */
export function businessCashLastViewMonth(currentMonth: BusinessMonth): BusinessMonth {
  return businessAddMonths(currentMonth, BUSINESS_CASH_HORIZON_MONTHS);
}

function monthRange(from: BusinessMonth, to: BusinessMonth): BusinessMonth[] {
  const months: BusinessMonth[] = [];
  for (let month = from; month <= to; month = businessAddMonths(month, 1)) months.push(month);
  return months;
}

/**
 * What a view of `month` reads, from the balance's day: `planMonths`, the months whose marketing plans the projection
 * spends (the balance's month to M); `figureMonths`, the complete months whose ledger figures it needs (payouts of the
 * walk and of the payout table, and the cost basis; up to the last complete month); `costMonths`, the cost basis months
 * (their AI cost is read from `cost_events`).
 */
export function businessCashMonthsToRead(input: { month: BusinessMonth; balanceDay: BusinessDay; currentMonth: BusinessMonth }): {
  planMonths: BusinessMonth[];
  figureMonths: BusinessMonth[];
  costMonths: BusinessMonth[];
} {
  assertMonth(input.month);
  const startMonth = businessMonthOfDay(input.balanceDay);
  const lastComplete = businessCashLastCompleteMonth(input.currentMonth);
  const planMonths = startMonth <= input.month ? monthRange(startMonth, input.month) : [];
  const lookback = businessAddMonths(startMonth < input.month ? startMonth : input.month, -PAYOUT_LOOKBACK_MONTHS);
  const figureMonths = monthRange(lookback < lastComplete ? lookback : lastComplete, lastComplete);
  const costMonths = [...new Set(planMonths.map((month) => businessCashCostBasisMonth(month, input.currentMonth)))].sort();
  return { planMonths, figureMonths, costMonths };
}

// ---------------------------------------------------------------------------
// A month's figures and the marketing plan
// ---------------------------------------------------------------------------

/** A complete month's figures the cash view reads. */
export interface BusinessCashMonthFigures {
  month: BusinessMonth;
  /** What the store pays out for the month: customers paid less store tax, refunds and store commission (net, any basis). */
  subscriptionNetCents: BusinessCents;
  inAppAdsCents: BusinessCents;
  /** The month's costs a later month repeats, by group; 0 for salaries and fixed costs while their switch is off. */
  costs: Record<BusinessCashCostGroup, BusinessCents>;
}

/**
 * A month's figures from its non-voided ledger sums by category and its AI cost (`cost_events`, H8), through the P&L
 * rule (`computeProfitAndLoss`), so each amount equals the month's line on Genel bakış.
 */
export function businessCashMonthFigures(input: {
  month: BusinessMonth;
  categories: ReadonlyArray<{ category: BusinessLedgerCategory; usdCents: MoneyInput }>;
  aiCostCents: MoneyInput;
  includeSalaries: boolean;
  includeFixedCosts: boolean;
}): BusinessCashMonthFigures {
  const firstDay = businessMonthFirstDay(input.month);
  const rows: BusinessPnlRow[] = input.categories.map((entry) => ({
    day: firstDay,
    direction: businessCategoryMeta(entry.category).direction,
    category: entry.category,
    usdCents: entry.usdCents,
    projectId: null,
    areaId: null,
    subscriptionKind: null,
    acquisition: null,
    effectiveCertainty: "estimated",
  }));
  const pnl = computeProfitAndLoss({
    month: input.month,
    asOfDay: businessMonthLastDay(input.month),
    incomeBasis: "net",
    includeSalaries: input.includeSalaries,
    includeFixedCosts: input.includeFixedCosts,
    rows,
    aiCostCents: input.aiCostCents,
  });
  const group = (key: BusinessCashCostGroup): BusinessCents => pnl.expense.groups.find((entry) => entry.group === key)?.cents ?? ZERO;
  return {
    month: input.month,
    subscriptionNetCents: pnl.income.subscriptionNetCents,
    inAppAdsCents: pnl.income.inAppAdsCents,
    costs: {
      servers: group("servers"),
      ai_agents: group("ai_agents"),
      tools: group("tools"),
      salaries: group("salaries"),
      fixed_other: group("fixed_other"),
    },
  };
}

/** One area's plan in a scenario. */
export interface BusinessCashAreaPlan {
  areaId: string;
  budgetId: string;
  amountCents: BusinessCents;
  /** `approved` (the approved scenario), or the pending budget the proposal scenario counts. */
  status: "approved" | "requested" | "draft";
  /** The earlier month the plan carries over from (§4.3 item 1); null for the month's own budget. */
  carriedOverFrom: BusinessMonth | null;
}
export interface BusinessCashMarketingPlan {
  month: BusinessMonth;
  scenario: BusinessCashScenario;
  totalCents: BusinessCents;
  /** Areas with a plan, in the order given; an area without one is left out. */
  areas: BusinessCashAreaPlan[];
}

const PENDING_RANK: Record<string, number> = { requested: 0, draft: 1 };

/** The area's latest pending budget of a month up to M: the latest month wins, a request before a draft, then the id. */
function latestPendingBudget(areaId: string, month: BusinessMonth, proposals: readonly BusinessBudgetRowLite[]): BusinessBudgetRowLite | null {
  let best: BusinessBudgetRowLite | null = null;
  for (const row of proposals) {
    if (row.areaId !== areaId || row.month === null || row.month > month || PENDING_RANK[row.status] === undefined) continue;
    if (best === null || best.month === null) {
      best = row;
      continue;
    }
    const rank = PENDING_RANK[row.status]!;
    const bestRank = PENDING_RANK[best.status]!;
    if (row.month > best.month || (row.month === best.month && (rank < bestRank || (rank === bestRank && row.id < best.id)))) best = row;
  }
  return best;
}

/**
 * The month's marketing plan in a scenario (§6.5 outflows): over the given (live) areas, each area's effective plan
 * (§4.3 item 1: its approved budget of M, else the latest earlier one). Under "proposal" the area's latest pending budget
 * up to M (requested before draft) counts as approved: it replaces an approved budget of the same or an earlier month and
 * carries over like one. The caller passes the pending budgets of months that are not over (a stale draft of a past month
 * proposes nothing).
 */
export function businessCashMarketingPlan(input: {
  month: BusinessMonth;
  scenario: BusinessCashScenario;
  areaIds: readonly string[];
  /** Approved area budgets (any month up to M). */
  approved: readonly BusinessBudgetRowLite[];
  /** Pending area budgets (`requested`, `draft`), read only by the proposal scenario. */
  proposals?: readonly BusinessBudgetRowLite[];
}): BusinessCashMarketingPlan {
  assertMonth(input.month);
  const areas: BusinessCashAreaPlan[] = [];
  let total = 0n;
  for (const areaId of new Set(input.areaIds)) {
    const plan = effectiveBudget(areaId, input.month, input.approved);
    const planMonth = plan ? plan.carriedOverFrom ?? input.month : null;
    const pending = input.scenario === "proposal" ? latestPendingBudget(areaId, input.month, input.proposals ?? []) : null;
    let entry: BusinessCashAreaPlan | null = null;
    if (pending && pending.month !== null && (planMonth === null || pending.month >= planMonth)) {
      entry = {
        areaId,
        budgetId: pending.id,
        amountCents: normalizeCents(pending.amountCents),
        status: pending.status === "requested" ? "requested" : "draft",
        carriedOverFrom: pending.month === input.month ? null : pending.month,
      };
    } else if (plan) {
      entry = { areaId, budgetId: plan.budgetId, amountCents: plan.amountCents, status: "approved", carriedOverFrom: plan.carriedOverFrom };
    }
    if (!entry) continue;
    total += centsToUnits(entry.amountCents);
    areas.push(entry);
  }
  return { month: input.month, scenario: input.scenario, totalCents: unitsToCents(total), areas };
}

// ---------------------------------------------------------------------------
// Income and payouts
// ---------------------------------------------------------------------------

/** What the projection knows: the current month, the settings, the complete months' figures and which months are closed. */
export interface BusinessCashModel {
  /** The month of today in the finance time zone. */
  currentMonth: BusinessMonth;
  settings: BusinessCashSettingsResolved;
  /** Complete months' figures by month (a missing month reads as zero). */
  figures: Readonly<Record<BusinessMonth, BusinessCashMonthFigures>>;
  /** Months closed by the month close (their income is final). */
  closedMonths: readonly BusinessMonth[];
}

/** A month's income as the cash view counts it. */
export interface BusinessCashIncome {
  month: BusinessMonth;
  subscriptionNetCents: BusinessCents;
  inAppAdsCents: BusinessCents;
  certainty: BusinessCertainty;
  /** The month has not ended: its amounts are the last complete month's. */
  projected: boolean;
  /** The month whose figures stand in for it; null when the month's own figures count. */
  basisMonth: BusinessMonth | null;
}

/** A complete month's own income (final once closed); for a month that has not ended, the last complete month's, projected. */
export function businessCashIncome(month: BusinessMonth, model: BusinessCashModel): BusinessCashIncome {
  assertMonth(month);
  const projected = month >= model.currentMonth;
  const basisMonth = projected ? businessCashLastCompleteMonth(model.currentMonth) : null;
  const figures = model.figures[basisMonth ?? month];
  return {
    month,
    subscriptionNetCents: figures?.subscriptionNetCents ?? ZERO,
    inAppAdsCents: figures?.inAppAdsCents ?? ZERO,
    certainty: !projected && model.closedMonths.includes(month) ? "final" : "estimated",
    projected,
    basisMonth,
  };
}

/** One inflow of the viewed month. */
export interface BusinessCashInflow {
  kind: BusinessCashInflowKind;
  /** Equals `kind`: a code the screen words ("Ekim abonelik geliri"), never a display string (§3.1). */
  label: BusinessCashInflowKind;
  /** The income month the payout is for. */
  sourceMonth: BusinessMonth;
  cents: BusinessCents;
  day: BusinessDay;
  certainty: BusinessCertainty;
  projected: boolean;
}

interface Payout {
  kind: BusinessCashInflowKind;
  sourceMonth: BusinessMonth;
  day: BusinessDay;
  units: bigint;
  certainty: BusinessCertainty;
  projected: boolean;
}

/** Every payout dated from `fromDay` to `toDay`, by day and kind (subscription first). */
function payoutsBetween(fromDay: BusinessDay, toDay: BusinessDay, model: BusinessCashModel): Payout[] {
  const storeFrom = businessAddMonths(businessMonthOfDay(addDays(fromDay, -model.settings.storePayoutLagDays)), -1);
  const adsFrom = businessAddMonths(businessMonthOfDay(fromDay), -model.settings.inAppAdsPayoutMonthsLater);
  const lastMonth = businessMonthOfDay(toDay);
  const payouts: Payout[] = [];
  for (let month = storeFrom < adsFrom ? storeFrom : adsFrom; month <= lastMonth; month = businessAddMonths(month, 1)) {
    const income = businessCashIncome(month, model);
    const candidates: Array<[BusinessCashInflowKind, BusinessDay, BusinessCents]> = [
      ["subscription", businessStorePayoutDay(month, model.settings), income.subscriptionNetCents],
      ["in_app_ads", businessInAppAdsPayoutDay(month, model.settings), income.inAppAdsCents],
    ];
    for (const [kind, day, cents] of candidates) {
      if (day < fromDay || day > toDay) continue;
      payouts.push({ kind, sourceMonth: month, day, units: centsToUnits(cents), certainty: income.certainty, projected: income.projected });
    }
  }
  const kindOrder = (kind: BusinessCashInflowKind) => BUSINESS_CASH_INFLOW_KINDS.indexOf(kind);
  return payouts.sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    if (a.kind !== b.kind) return kindOrder(a.kind) - kindOrder(b.kind);
    return a.sourceMonth < b.sourceMonth ? -1 : a.sourceMonth > b.sourceMonth ? 1 : 0;
  });
}

/** A payout table row (§6.5 `payoutTable`, "Para ne zaman yatar"). */
export interface BusinessCashPayoutRow {
  month: BusinessMonth;
  subscriptionNetCents: BusinessCents;
  inAppAdsCents: BusinessCents;
  storePayoutDay: BusinessDay;
  inAppAdsPayoutDay: BusinessDay;
  certainty: BusinessCertainty;
  /** The month has not ended ("Henüz oluşuyor"): its amounts are the last complete month's. */
  projected: boolean;
}

/** The income months up to M with a payout on or after M's first day, oldest first (with the defaults: M − 2, M − 1, M). */
export function businessCashPayoutTable(month: BusinessMonth, model: BusinessCashModel): BusinessCashPayoutRow[] {
  const firstDay = businessMonthFirstDay(month);
  const rows: BusinessCashPayoutRow[] = [];
  for (let offset = -PAYOUT_LOOKBACK_MONTHS; offset <= 0; offset += 1) {
    const source = businessAddMonths(month, offset);
    const storePayoutDay = businessStorePayoutDay(source, model.settings);
    const inAppAdsPayoutDay = businessInAppAdsPayoutDay(source, model.settings);
    if (storePayoutDay < firstDay && inAppAdsPayoutDay < firstDay) continue;
    const income = businessCashIncome(source, model);
    rows.push({
      month: source,
      subscriptionNetCents: income.subscriptionNetCents,
      inAppAdsCents: income.inAppAdsCents,
      storePayoutDay,
      inAppAdsPayoutDay,
      certainty: income.certainty,
      projected: income.projected,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

/** One outflow group of the viewed month, counted from the opening day. */
export interface BusinessCashOutflow {
  group: BusinessCashOutflowGroup;
  cents: BusinessCents;
  schedule: BusinessCashOutflowSchedule;
  /** The month whose cost the group repeats; null for the marketing plan (the month's own). */
  basisMonth: BusinessMonth | null;
}

export interface BusinessCashProjectionInput extends BusinessCashModel {
  month: BusinessMonth;
  /** The balance the owner typed: the balance at the start of `day`, which is on or before M's last day. */
  balance: { cents: MoneyInput; day: BusinessDay };
  /** The scenario's marketing plan of every month from the balance's month to M (a missing month plans nothing). */
  marketingPlans: Readonly<Record<BusinessMonth, MoneyInput>>;
}

export interface BusinessCashProjection {
  month: BusinessMonth;
  /** The balance at the start of the first counted day: the typed balance on its day, or the projected one on day 1. */
  openingBalance: { cents: BusinessCents; day: BusinessDay };
  inflows: BusinessCashInflow[];
  /** Marketing always, every other group only when it moves money in the counted days. */
  outflows: BusinessCashOutflow[];
  inflowTotalCents: BusinessCents;
  outflowTotalCents: BusinessCents;
  /** The marketing plan's share of the counted days. */
  marketingCents: BusinessCents;
  monthEndBalanceCents: BusinessCents;
  weeks: Array<{ endDay: BusinessDay; balanceCents: BusinessCents }>;
  lowPoint: { day: BusinessDay; balanceCents: BusinessCents };
  /** Every counted day's closing balance, oldest first. */
  days: Array<{ day: BusinessDay; balanceCents: BusinessCents }>;
}

/** Day `dayNumber`'s share of `total` spread evenly over the month: the shares are rounded once and add up to `total`. */
function spreadShare(total: bigint, dayNumber: number, daysInMonth: number): bigint {
  const days = BigInt(daysInMonth);
  return roundDiv(total * BigInt(dayNumber), days) - roundDiv(total * BigInt(dayNumber - 1), days);
}

/** What each group takes from the bank on `day` (§6.5 schedules). */
function dayOutflows(day: BusinessDay, input: BusinessCashProjectionInput): Array<[BusinessCashOutflowGroup, bigint]> {
  const month = businessMonthOfDay(day);
  const dayNumber = Number(day.slice(8, 10));
  const daysInMonth = businessDaysInMonth(month);
  const costs = input.figures[businessCashCostBasisMonth(month, input.currentMonth)]?.costs;
  const cost = (group: BusinessCashCostGroup): bigint => (costs ? centsToUnits(costs[group]) : 0n);
  const servers = cost("servers");
  const serversFirst = roundDiv(servers, 2n);
  return [
    ["marketing", spreadShare(centsToUnits(input.marketingPlans[month] ?? 0), dayNumber, daysInMonth)],
    ["servers", dayNumber === 1 ? serversFirst : dayNumber === SERVERS_SECOND_DAY ? servers - serversFirst : 0n],
    ["ai_agents", dayNumber === daysInMonth ? cost("ai_agents") : 0n],
    ["tools", spreadShare(cost("tools"), dayNumber, daysInMonth)],
    ["salaries", dayNumber === 1 ? cost("salaries") : 0n],
    ["fixed_other", dayNumber === 1 ? cost("fixed_other") : 0n],
  ];
}

/**
 * The month's cash, projected day by day from the typed balance (§6.5): the opening balance, the inflows and outflow
 * groups of the counted days (the opening day to the month's last day), the month-end balance, the weekly balances and
 * the low point. Throws when the balance is dated after the month (the route answers 409 `cash_balance_missing` first).
 */
export function projectBusinessCash(input: BusinessCashProjectionInput): BusinessCashProjection {
  assertMonth(input.month);
  const firstDay = businessMonthFirstDay(input.month);
  const lastDay = businessMonthLastDay(input.month);
  const startDay = input.balance.day;
  businessMonthOfDay(startDay);
  if (startDay > lastDay) throw new Error("The balance is dated after the month: the projection starts at the balance's day");
  const openingDay = startDay > firstDay ? startDay : firstDay;

  const payoutsByDay = new Map<BusinessDay, Payout[]>();
  for (const payout of payoutsBetween(startDay, lastDay, input)) {
    const list = payoutsByDay.get(payout.day) ?? [];
    list.push(payout);
    payoutsByDay.set(payout.day, list);
  }

  let balance = centsToUnits(input.balance.cents);
  let opening = balance;
  let inflowTotal = 0n;
  let outflowTotal = 0n;
  const groupTotals = new Map<BusinessCashOutflowGroup, bigint>();
  const inflows: BusinessCashInflow[] = [];
  const days: Array<{ day: BusinessDay; units: bigint }> = [];
  for (let day = startDay; day <= lastDay; day = addDays(day, 1)) {
    if (day === openingDay) opening = balance;
    const counted = day >= openingDay;
    let dayIn = 0n;
    for (const payout of payoutsByDay.get(day) ?? []) {
      dayIn += payout.units;
      if (!counted || payout.units === 0n) continue;
      inflows.push({
        kind: payout.kind,
        label: payout.kind,
        sourceMonth: payout.sourceMonth,
        cents: unitsToCents(payout.units),
        day,
        certainty: payout.certainty,
        projected: payout.projected,
      });
    }
    let dayOut = 0n;
    for (const [group, units] of dayOutflows(day, input)) {
      dayOut += units;
      if (counted) groupTotals.set(group, (groupTotals.get(group) ?? 0n) + units);
    }
    balance += dayIn - dayOut;
    if (!counted) continue;
    inflowTotal += dayIn;
    outflowTotal += dayOut;
    days.push({ day, units: balance });
  }

  const costBasis = businessCashCostBasisMonth(input.month, input.currentMonth);
  const outflows: BusinessCashOutflow[] = BUSINESS_CASH_OUTFLOW_GROUPS.flatMap((group): BusinessCashOutflow[] => {
    const units = groupTotals.get(group) ?? 0n;
    if (group !== "marketing" && units === 0n) return [];
    return [{ group, cents: unitsToCents(units), schedule: BUSINESS_CASH_GROUP_SCHEDULES[group], basisMonth: group === "marketing" ? null : costBasis }];
  });

  const closing = new Map(days.map((entry) => [entry.day, entry.units]));
  const weekEnds = [...BUSINESS_CASH_WEEK_END_DAYS, businessDaysInMonth(input.month)].map((n) => `${input.month}-${pad2(n)}`);
  const weeks = weekEnds
    .filter((endDay) => endDay >= openingDay)
    .map((endDay) => ({ endDay, balanceCents: unitsToCents(closing.get(endDay) ?? balance) }));
  let low = days[0]!;
  for (const entry of days) if (entry.units < low.units) low = entry;

  return {
    month: input.month,
    openingBalance: { cents: unitsToCents(opening), day: openingDay },
    inflows,
    outflows,
    inflowTotalCents: unitsToCents(inflowTotal),
    outflowTotalCents: unitsToCents(outflowTotal),
    marketingCents: unitsToCents(groupTotals.get("marketing") ?? 0n),
    monthEndBalanceCents: unitsToCents(balance),
    weeks,
    lowPoint: { day: low.day, balanceCents: unitsToCents(low.units) },
    days: days.map((entry) => ({ day: entry.day, balanceCents: unitsToCents(entry.units) })),
  };
}

// ---------------------------------------------------------------------------
// The `GET /cash` body
// ---------------------------------------------------------------------------

export interface BusinessCashViewInput extends BusinessCashModel {
  month: BusinessMonth;
  scenario: BusinessCashScenario;
  /** Yesterday in the finance time zone (§3.4). */
  asOfDay: BusinessDay;
  balance: { cents: MoneyInput; day: BusinessDay };
  /** Each scenario's marketing plan of every month from the balance's month to M. */
  marketingPlans: Readonly<Record<BusinessCashScenario, Readonly<Record<BusinessMonth, MoneyInput>>>>;
}

/** The `GET /cash` body (`BusinessCashView` in types-views.ts, every optional field filled). */
export interface BusinessCashViewParts {
  month: BusinessMonth;
  scenario: BusinessCashScenario;
  asOfDay: BusinessDay;
  /** The balance the owner typed and its day. */
  enteredBalance: { cents: BusinessCents; day: BusinessDay };
  openingBalance: { cents: BusinessCents; day: BusinessDay };
  inflows: BusinessCashInflow[];
  outflows: BusinessCashOutflow[];
  inflowTotalCents: BusinessCents;
  outflowTotalCents: BusinessCents;
  monthEndBalanceCents: BusinessCents;
  otherScenarioMonthEndCents: BusinessCents;
  otherScenarioOutflowTotalCents: BusinessCents;
  otherScenarioMarketingCents: BusinessCents;
  weeks: Array<{ endDay: BusinessDay; balanceCents: BusinessCents }>;
  lowPoint: { day: BusinessDay; balanceCents: BusinessCents };
  payoutTable: BusinessCashPayoutRow[];
  /** The last complete month: a month that has not ended takes its income from it. */
  projectionBasisMonth: BusinessMonth;
}

/** The cash view of month M in the asked scenario, with the other scenario's totals (§6.5 `BusinessCashView`). */
export function computeBusinessCashView(input: BusinessCashViewInput): BusinessCashViewParts {
  const other: BusinessCashScenario = input.scenario === "approved" ? "proposal" : "approved";
  const model: BusinessCashModel = {
    currentMonth: input.currentMonth,
    settings: input.settings,
    figures: input.figures,
    closedMonths: input.closedMonths,
  };
  const project = (scenario: BusinessCashScenario) =>
    projectBusinessCash({ ...model, month: input.month, balance: input.balance, marketingPlans: input.marketingPlans[scenario] });
  const main = project(input.scenario);
  const alternative = project(other);
  return {
    month: input.month,
    scenario: input.scenario,
    asOfDay: input.asOfDay,
    enteredBalance: { cents: normalizeCents(input.balance.cents), day: input.balance.day },
    openingBalance: main.openingBalance,
    inflows: main.inflows,
    outflows: main.outflows,
    inflowTotalCents: main.inflowTotalCents,
    outflowTotalCents: main.outflowTotalCents,
    monthEndBalanceCents: main.monthEndBalanceCents,
    otherScenarioMonthEndCents: alternative.monthEndBalanceCents,
    otherScenarioOutflowTotalCents: alternative.outflowTotalCents,
    otherScenarioMarketingCents: alternative.marketingCents,
    weeks: main.weeks,
    lowPoint: main.lowPoint,
    payoutTable: businessCashPayoutTable(input.month, model),
    projectionBasisMonth: businessCashLastCompleteMonth(input.currentMonth),
  };
}
