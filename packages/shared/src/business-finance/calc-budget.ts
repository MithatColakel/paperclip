/**
 * Fork (finance): budget rules (doc §4.3), the result of a budget request against what it expected (§4.8) and the
 * expected effect of a request (§4.10). Inputs are plain objects with cents strings. Public through
 * `../business-finance.ts`.
 */
import { MONEY_SCALE, centsToUnits, normalizeCents, unitsToCents, type MoneyInput } from "../money.js";
import {
  BUSINESS_BUDGET_UNDER_RATIO, BUSINESS_CHANNEL_SOURCE_SERVICES, type BusinessAreaChannel,
  type BusinessBudgetPaceStatus, type BusinessBudgetStatus, type BusinessCents, type BusinessDay,
  type BusinessDecisionLinkState, type BusinessMonth, type BusinessPercent, type BusinessRatio,
  type BusinessRequestResult, type BusinessSourceConnectionState, type BusinessSourceMode, type BusinessSourceService,
} from "./constants.js";
import { addTo, inView, maxDay, minDay } from "./internal/calc.js";
import { assertMonth } from "./internal/days.js";
import { ceilDiv, parseDecimal, pow10, unitsPercent, unitsRatio } from "./internal/decimal.js";
import { compareDecimal, multiplyCentsByRate, percent, roundCentsTo, roundDiv } from "./money.js";
import {
  addDays, businessMonthDays, businessMonthFirstDay, businessMonthLastDay, businessMonthOfDay, dayDiff,
  isCurrentBusinessMonth,
} from "./time.js";

// §4.3 Budget -----------------------------------------------------------------

export interface BusinessBudgetRowLite {
  id: string;
  areaId: string | null;
  month: BusinessMonth | null;
  amountCents: MoneyInput;
  status: BusinessBudgetStatus;
  decidedAt?: string | null;
}
export interface BusinessEffectivePlan {
  budgetId: string;
  amountCents: BusinessCents;
  /** Set when an earlier month's approved budget carries over ("önceki ayın bütçesi", §13.3). */
  carriedOverFrom: BusinessMonth | null;
  decidedAt: string | null;
}
/** §4.3 item 1: the area's approved budget for M, else its latest approved budget of an earlier month, else null. */
export function effectiveBudget(areaId: string, month: BusinessMonth, budgets: readonly BusinessBudgetRowLite[]): BusinessEffectivePlan | null {
  assertMonth(month);
  let best: BusinessBudgetRowLite | null = null;
  for (const budget of budgets) {
    if (budget.areaId !== areaId || budget.status !== "approved" || budget.month === null || budget.month > month) continue;
    if (
      best === null
      || (best.month as string) < budget.month
      || (best.month === budget.month && (budget.decidedAt ?? "") > (best.decidedAt ?? ""))
    ) best = budget;
  }
  if (best === null || best.month === null) return null;
  return {
    budgetId: best.id,
    amountCents: normalizeCents(best.amountCents),
    carriedOverFrom: best.month === month ? null : best.month,
    decidedAt: best.decidedAt ?? null,
  };
}
export interface BusinessAreaSourceLite {
  mode: BusinessSourceMode;
  service: BusinessSourceService;
  projectId: string | null;
  connectionStatus: BusinessSourceConnectionState;
  lastDataDay: BusinessDay | null;
  archived?: boolean;
}
/**
 * §4.3 item 3: the last day with data of the area's automatic sources (same channel service and product):
 * min(asOfDay, last_data_day) over them; asOfDay without such a source; the day before the month for a source
 * that delivered nothing. A source counts once it was connected (stored `connected` or `error`), so a source in
 * Hata projects its missing days at pace instead of counting them as zero.
 */
export function areaDataThrough(
  area: { channel: BusinessAreaChannel; projectId: string | null },
  sources: readonly BusinessAreaSourceLite[],
  asOf: BusinessDay,
  month: BusinessMonth = businessMonthOfDay(asOf),
): BusinessDay {
  const service = (BUSINESS_CHANNEL_SOURCE_SERVICES as Partial<Record<BusinessAreaChannel, BusinessSourceService>>)[area.channel];
  if (!service) return asOf;
  const beforeMonth = addDays(businessMonthFirstDay(month), -1);
  let through: BusinessDay | null = null;
  for (const source of sources) {
    if (source.archived || source.service !== service || source.projectId !== area.projectId) continue;
    if (source.mode !== "server_pull" && source.mode !== "device_push") continue;
    if (source.connectionStatus !== "connected" && source.connectionStatus !== "error") continue;
    const day = source.lastDataDay === null ? beforeMonth : minDay(asOf, source.lastDataDay);
    through = through === null ? day : minDay(through, day);
  }
  return through ?? asOf;
}
export interface BusinessBudgetForecast {
  spentCents: BusinessCents;
  last7Cents: BusinessCents;
  /** last7 ÷ 7 (display only). */
  paceCentsPerDay: BusinessCents;
  /** d: the data-through day clamped to [firstDay − 1, min(lastDay, asOfDay)]. */
  dataThroughDay: BusinessDay;
  remainingDays: number;
  /** asOfDay − d ("eksik gün var"). */
  missingDays: number;
  forecastCents: BusinessCents;
}
/**
 * §4.3 item 4: forecast = spent + last7 × (lastDay − d) ÷ 7, rounded once. A late source's undelivered days are
 * projected at its pace; a past month has remaining = 0 (forecast = spent); a future month has no data.
 */
export function budgetForecast(input: {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  dataThroughDay: BusinessDay;
  rows: ReadonlyArray<{ day: BusinessDay; usdCents: MoneyInput }>;
}): BusinessBudgetForecast {
  const view = businessMonthDays(input.month, input.asOfDay);
  const beforeMonth = addDays(view.firstDay, -1);
  if (view.throughDay === null) {
    return { spentCents: unitsToCents(0n), last7Cents: unitsToCents(0n), paceCentsPerDay: unitsToCents(0n), dataThroughDay: beforeMonth, remainingDays: view.daysInMonth, missingDays: 0, forecastCents: unitsToCents(0n) };
  }
  const throughDay = view.throughDay;
  const d = minDay(maxDay(input.dataThroughDay, beforeMonth), throughDay);
  const last7From = addDays(d, -6);
  let spent = 0n;
  let last7 = 0n;
  for (const row of input.rows) {
    const amount = centsToUnits(row.usdCents);
    if (row.day >= view.firstDay && row.day <= throughDay) spent += amount;
    if (row.day >= last7From && row.day <= d) last7 += amount;
  }
  const remainingDays = throughDay === view.lastDay ? 0 : dayDiff(view.lastDay, d);
  return {
    spentCents: unitsToCents(spent),
    last7Cents: unitsToCents(last7),
    paceCentsPerDay: unitsToCents(roundDiv(last7, 7n)),
    dataThroughDay: d,
    remainingDays,
    missingDays: Math.max(0, dayDiff(throughDay, d)),
    forecastCents: unitsToCents(spent + roundDiv(last7 * BigInt(remainingDays), 7n)),
  };
}
/** §4.3 item 5, first match wins: no plan → no_budget; nothing spent → not_started; forecast > plan → will_exceed; < 80% → under; else on_track. */
export function budgetPaceStatus(input: {
  planCents: MoneyInput | null;
  spentCents: MoneyInput;
  last7Cents: MoneyInput;
  forecastCents: MoneyInput;
}): { paceStatus: BusinessBudgetPaceStatus; overByCents: BusinessCents | null } {
  if (input.planCents === null) return { paceStatus: "no_budget", overByCents: null };
  const plan = centsToUnits(input.planCents);
  const forecast = centsToUnits(input.forecastCents);
  if (centsToUnits(input.spentCents) === 0n && centsToUnits(input.last7Cents) === 0n) return { paceStatus: "not_started", overByCents: null };
  if (forecast > plan) return { paceStatus: "will_exceed", overByCents: unitsToCents(forecast - plan) };
  const under = parseDecimal(BUSINESS_BUDGET_UNDER_RATIO);
  if (forecast * pow10(under.scale) < plan * under.digits) return { paceStatus: "under", overByCents: null };
  return { paceStatus: "on_track", overByCents: null };
}
/**
 * §4.3 item 6: "Doldu · {gün}" — the first day of M whose cumulative spend reached the plan; else, when the area
 * will exceed, "Aşacak · {gün}" = d + ceil((plan − spent) × 7 ÷ last7); else none.
 */
export function fillDay(input: {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  planCents: MoneyInput | null;
  spentCents: MoneyInput;
  last7Cents: MoneyInput;
  dataThroughDay: BusinessDay;
  paceStatus: BusinessBudgetPaceStatus;
  rows: ReadonlyArray<{ day: BusinessDay; usdCents: MoneyInput }>;
}): { fillDay: BusinessDay | null; filled: boolean } {
  if (input.planCents === null) return { fillDay: null, filled: false };
  const plan = centsToUnits(input.planCents);
  const spent = centsToUnits(input.spentCents);
  const last7 = centsToUnits(input.last7Cents);
  const view = businessMonthDays(input.month, input.asOfDay);
  if (spent > 0n && spent >= plan && view.throughDay !== null) {
    const byDay = new Map<BusinessDay, bigint>();
    for (const row of input.rows) if (inView(row.day, view)) addTo(byDay, row.day, centsToUnits(row.usdCents));
    let cumulative = 0n;
    for (const day of [...byDay.keys()].sort()) {
      cumulative += byDay.get(day) ?? 0n;
      if (cumulative > 0n && cumulative >= plan) return { fillDay: day, filled: true };
    }
  }
  if (input.paceStatus === "will_exceed" && last7 > 0n && plan > spent) {
    return { fillDay: addDays(input.dataThroughDay, Number(ceilDiv((plan - spent) * 7n, last7))), filled: false };
  }
  return { fillDay: null, filled: false };
}
/** §4.3 item 7 (shown only; nothing is sent or stopped). */
export function budgetWarn(input: { planCents: MoneyInput | null; spentCents: MoneyInput; warnPercent: number; warnEnabled: boolean }): boolean {
  if (!input.warnEnabled || input.planCents === null) return false;
  const spent = centsToUnits(input.spentCents);
  return spent > 0n && spent * 100n >= centsToUnits(input.planCents) * BigInt(Math.trunc(input.warnPercent));
}
const OVERRUN_BLOCKING_LINK_STATES: readonly BusinessDecisionLinkState[] = ["open", "approved", "rejected", "changes_requested"];
/** §4.3 item 8: an overrun card is needed once per area and current month while overrun cards are on. */
export function overrunCardNeeded(input: {
  paceStatus: BusinessBudgetPaceStatus;
  overrunCardsEnabled: boolean;
  isCurrentMonth: boolean;
  linkStates: readonly BusinessDecisionLinkState[];
}): boolean {
  return input.paceStatus === "will_exceed" && input.overrunCardsEnabled && input.isCurrentMonth
    && !input.linkStates.some((state) => OVERRUN_BLOCKING_LINK_STATES.includes(state));
}
export type BusinessBudgetBarTone = "over" | "warn" | "neutral";
/** §4.3 item 10: red over plan, amber at the warning, otherwise neutral (one rule on every budget bar). */
export function budgetBarTone(input: { planCents: MoneyInput | null; forecastCents: MoneyInput; warn: boolean }): BusinessBudgetBarTone {
  if (input.planCents !== null && centsToUnits(input.forecastCents) > centsToUnits(input.planCents)) return "over";
  return input.warn ? "warn" : "neutral";
}
export interface BusinessBudgetAreaCalc extends BusinessBudgetForecast {
  planCents: BusinessCents | null;
  spentPercent: BusinessPercent | null;
  forecastPercent: BusinessPercent | null;
  paceStatus: BusinessBudgetPaceStatus;
  overByCents: BusinessCents | null;
  fillDay: BusinessDay | null;
  filled: boolean;
  warn: boolean;
  cardNeeded: boolean;
  barTone: BusinessBudgetBarTone;
}
/** Every §4.3 number of one area for month M. */
export function budgetArea(input: {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  area: { channel: BusinessAreaChannel; projectId: string | null };
  plan: { amountCents: MoneyInput } | null;
  rows: ReadonlyArray<{ day: BusinessDay; usdCents: MoneyInput }>;
  sources: readonly BusinessAreaSourceLite[];
  settings: { budgetWarnPercent: number; budgetWarnEnabled: boolean; overrunCardsEnabled: boolean };
  overrunLinkStates?: readonly BusinessDecisionLinkState[];
}): BusinessBudgetAreaCalc {
  const planCents = input.plan === null ? null : normalizeCents(input.plan.amountCents);
  const forecast = budgetForecast({
    month: input.month,
    asOfDay: input.asOfDay,
    dataThroughDay: areaDataThrough(input.area, input.sources, input.asOfDay, input.month),
    rows: input.rows,
  });
  const pace = budgetPaceStatus({ planCents, spentCents: forecast.spentCents, last7Cents: forecast.last7Cents, forecastCents: forecast.forecastCents });
  const fill = fillDay({
    month: input.month,
    asOfDay: input.asOfDay,
    planCents,
    spentCents: forecast.spentCents,
    last7Cents: forecast.last7Cents,
    dataThroughDay: forecast.dataThroughDay,
    paceStatus: pace.paceStatus,
    rows: input.rows,
  });
  const warn = budgetWarn({ planCents, spentCents: forecast.spentCents, warnPercent: input.settings.budgetWarnPercent, warnEnabled: input.settings.budgetWarnEnabled });
  return {
    ...forecast,
    planCents,
    spentPercent: planCents === null ? null : percent(forecast.spentCents, planCents),
    forecastPercent: planCents === null ? null : percent(forecast.forecastCents, planCents),
    paceStatus: pace.paceStatus,
    overByCents: pace.overByCents,
    fillDay: fill.fillDay,
    filled: fill.filled,
    warn,
    cardNeeded: overrunCardNeeded({
      paceStatus: pace.paceStatus,
      overrunCardsEnabled: input.settings.overrunCardsEnabled,
      isCurrentMonth: isCurrentBusinessMonth(input.month, input.asOfDay),
      linkStates: input.overrunLinkStates ?? [],
    }),
    barTone: budgetBarTone({ planCents, forecastCents: forecast.forecastCents, warn }),
  };
}
export interface BusinessBudgetTotals {
  planCents: BusinessCents;
  spentCents: BusinessCents;
  forecastCents: BusinessCents;
  spentPercent: BusinessPercent | null;
  areasOver: number;
  /** Areas with an approved budget of M itself (not carried over). */
  approvedCount: number;
  areaCount: number;
  /** plan − forecast when positive. */
  underByCents: BusinessCents | null;
}
/** §4.3 item 9 over the areas (ad spend without an area is a separate "Alana bağlı değil" row, not counted here). */
export function budgetTotals(
  areas: ReadonlyArray<{ plan: { amountCents: MoneyInput; carriedOverFrom: string | null } | null; spentCents: MoneyInput; forecastCents: MoneyInput; paceStatus: BusinessBudgetPaceStatus }>,
): BusinessBudgetTotals {
  let plan = 0n;
  let spent = 0n;
  let forecast = 0n;
  let areasOver = 0;
  let approvedCount = 0;
  for (const area of areas) {
    if (area.plan !== null) {
      plan += centsToUnits(area.plan.amountCents);
      if (area.plan.carriedOverFrom === null) approvedCount += 1;
    }
    spent += centsToUnits(area.spentCents);
    forecast += centsToUnits(area.forecastCents);
    if (area.paceStatus === "will_exceed") areasOver += 1;
  }
  return {
    planCents: unitsToCents(plan),
    spentCents: unitsToCents(spent),
    forecastCents: unitsToCents(forecast),
    spentPercent: unitsPercent(spent, plan, 0),
    areasOver,
    approvedCount,
    areaCount: areas.length,
    underByCents: plan > forecast ? unitsToCents(plan - forecast) : null,
  };
}

// §4.8 Expected vs actual -----------------------------------------------------------

/** The 60-day result of a request's month M is known once lastDay(M) + 60 ≤ asOfDay. */
export const BUSINESS_REQUEST_RESULT_DAYS = 60;
/**
 * §4.8, first match wins: no spend → not_started; no evaluated target → running until lastDay(M) + 60, then
 * not_evaluated; no 60-day ratio yet → running (a ratio still missing after that day → not_evaluated);
 * ratio60 < 1,00 → missed; every evaluated target holds → met; otherwise partial.
 */
export function requestResult(input: {
  budget: { month: BusinessMonth; expected: { newSubscribersPerMonth?: number | null; ratio60Min?: string | null } };
  actuals: { spentCents: MoneyInput; newSubscribers: number | null; ratio60: string | null };
  asOfDay: BusinessDay;
}): { result: BusinessRequestResult; finalOn: BusinessDay } {
  const finalOn = addDays(businessMonthLastDay(input.budget.month), BUSINESS_REQUEST_RESULT_DAYS);
  const settled = finalOn <= input.asOfDay;
  const { newSubscribersPerMonth, ratio60Min } = input.budget.expected;
  const hasSubscriberTarget = typeof newSubscribersPerMonth === "number";
  const hasRatioTarget = typeof ratio60Min === "string" && ratio60Min.length > 0;
  if (centsToUnits(input.actuals.spentCents) === 0n) return { result: "not_started", finalOn };
  if (!hasSubscriberTarget && !hasRatioTarget) return { result: settled ? "not_evaluated" : "running", finalOn };
  const ratio60 = settled ? input.actuals.ratio60 : null;
  if (ratio60 === null) return { result: settled ? "not_evaluated" : "running", finalOn };
  if (compareDecimal(ratio60, "1") < 0) return { result: "missed", finalOn };
  const subscribersHold = !hasSubscriberTarget || (input.actuals.newSubscribers !== null && input.actuals.newSubscribers >= (newSubscribersPerMonth as number));
  const ratioHolds = !hasRatioTarget || compareDecimal(ratio60, ratio60Min as string) >= 0;
  return { result: subscribersHold && ratioHolds ? "met" : "partial", finalOn };
}
/** "Sonuçlanan 2 istek: 1 tuttu · 1 kısmen" (settled = met, partial, missed). */
export function summarizeRequestResults(results: Iterable<BusinessRequestResult>): { settled: number; met: number; partial: number; missed: number } {
  const summary = { settled: 0, met: 0, partial: 0, missed: 0 };
  for (const result of results) {
    if (result !== "met" && result !== "partial" && result !== "missed") continue;
    summary.settled += 1;
    summary[result] += 1;
  }
  return summary;
}

// §4.10 Expected effect of a budget request ------------------------------------------

export interface BusinessExpectedEffect {
  increaseCents: BusinessCents;
  /** increase × ratioUsed rounded to the nearest 100 $; always estimated ("yaklaşık"). */
  revenue60Cents: BusinessCents;
  ratioUsed: BusinessRatio;
  /** Campaign ids of the basis. */
  basis: string[];
}
/**
 * §4.10: increase = requested − current plan; basis = selected campaigns with a 60-day ratio, without brand-search
 * campaigns unless every selected campaign is one; ratioUsed = Σ r60 × matured spend ÷ Σ matured spend.
 * Null when the increase is not positive or the basis is empty ("Kampanya işaretleyince hesaplanır").
 */
export function expectedEffect(input: {
  currentPlanCents: MoneyInput | null;
  requestedCents: MoneyInput;
  selectedCampaigns: ReadonlyArray<{ id: string; ratio60: string | null; maturedSpendCents: MoneyInput; brandSearch: boolean }>;
}): BusinessExpectedEffect | null {
  const increase = centsToUnits(input.requestedCents) - (input.currentPlanCents === null ? 0n : centsToUnits(input.currentPlanCents));
  if (increase <= 0n) return null;
  const excludeBrand = !input.selectedCampaigns.every((campaign) => campaign.brandSearch);
  const basis = input.selectedCampaigns.filter(
    (campaign) => campaign.ratio60 !== null && centsToUnits(campaign.maturedSpendCents) > 0n && !(excludeBrand && campaign.brandSearch),
  );
  if (basis.length === 0) return null;
  let weighted = 0n;
  let spend = 0n;
  for (const campaign of basis) {
    const matured = centsToUnits(campaign.maturedSpendCents);
    weighted += centsToUnits(campaign.ratio60 as string) * matured;
    spend += matured;
  }
  const ratioUsed = unitsRatio(weighted, spend * MONEY_SCALE, 4) as string;
  return {
    increaseCents: unitsToCents(increase),
    revenue60Cents: roundCentsTo(multiplyCentsByRate(unitsToCents(increase), ratioUsed), "hundred_dollars"),
    ratioUsed,
    basis: basis.map((campaign) => campaign.id),
  };
}
