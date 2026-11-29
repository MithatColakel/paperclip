/**
 * Fork (finance, phase 3): beyond 60 days (doc/business-finance.md §6.5 "Beyond 60 days", §13.3 item 27). The pure rules
 * `GET /returns/long-term` (`server/src/services/business-finance/long-term.ts`) applies to one ad campaign:
 *
 * - **Measured points** at 120, 180, 270 and 365 days: the §4.4 `returnCurve` over every install day with spend whose
 *   cohort reached the age and holds a row, across the campaign's whole stored history (the 60-day value keeps Getiri's
 *   120-day look-back);
 * - **multipliers** `m(A) = Σ rev(A) ÷ Σ rev(60)` over the cohorts aged at least A that hold both values: the campaign's
 *   install days with spend (so `m(A)` is the ratio at A over the ratio at 60 on the same cohorts), or the product's every
 *   install day (scope `all` cohorts, no spend);
 * - **forecast** `r60 × m(A)`: the campaign's current 60-day ratio (Getiri's) times its own multiplier, else the
 *   product's, only for a campaign whose oldest cohort (its first day with spend) is at least 180 days old. There is no
 *   annual-renewal model: a renewal counts only once older cohorts reached it, so `m(365)` holds the renewals that fell
 *   inside 365 days and nothing modelled;
 * - **the expected 12-month verdict**: §4.5's thresholds on the 365-day forecast. Always an estimate, never "Erken" and
 *   never in place of the 60-day verdict.
 * A measured point is a fact and needs no history; the 180-day rule gates forecasts only. Every ratio is rounded once to
 * 4 decimals from exact sums on bigint units. Public through `../business-finance.ts`.
 */
import { MONEY_SCALE, centsToUnits, unitsToCents } from "../money.js";
import { returnCurve, type BusinessCohortInput, type BusinessReturnCurvePoint, type BusinessSpendInput } from "./calc-returns.js";
import {
  BUSINESS_LONG_TERM_AGES, type BusinessCents, type BusinessDay, type BusinessRatio, type BusinessVerdict,
} from "./constants.js";
import { addTo } from "./internal/calc.js";
import { unitsRatio } from "./internal/decimal.js";
import { compareDecimal } from "./money.js";
import type { BusinessIncomeBasis, BusinessVerdictRule } from "./settings.js";
import { dayDiff } from "./time.js";

/** Every multiplier compares an age with the 60-day value (§6.5). */
export const BUSINESS_LONG_TERM_BASE_AGE = 60;
/** "En az 6 aylık geçmişi olmayan kampanyada tahmin yapılmaz": no forecast before the oldest cohort is this old (§6.5). */
export const BUSINESS_LONG_TERM_MIN_HISTORY_DAYS = 180;
/** The points of a long-term row: the 60-day value, then the long ages (§2.4.5). */
export const BUSINESS_LONG_TERM_POINT_AGES = [BUSINESS_LONG_TERM_BASE_AGE, ...BUSINESS_LONG_TERM_AGES] as const;
export type BusinessLongTermPointAge = (typeof BUSINESS_LONG_TERM_POINT_AGES)[number];
/** Whose multiplier a forecast used: the campaign's own cohorts, or the product's (scope `all`). */
export const BUSINESS_LONG_TERM_MULTIPLIER_SOURCES = ["campaign", "product"] as const;
export type BusinessLongTermMultiplierSource = (typeof BUSINESS_LONG_TERM_MULTIPLIER_SOURCES)[number];
/**
 * Why a row has no 12-month forecast: `history_too_short` (its oldest cohort is younger than 180 days, the doc's rule),
 * `no_ratio60` (no 60-day value in Getiri's look-back: no spend 60 to 119 days old, or a pull gap) and `no_multiplier`
 * (neither the campaign's nor the product's cohorts reached 365 days with their 60-day value).
 */
export const BUSINESS_LONG_TERM_NO_FORECAST_REASONS = ["history_too_short", "no_ratio60", "no_multiplier"] as const;
export type BusinessLongTermNoForecastReason = (typeof BUSINESS_LONG_TERM_NO_FORECAST_REASONS)[number];
/**
 * Phase-3 integration, decision 2 (2026-11-29): the state of an Adapty source's long-term cohort reads, whose request
 * bodies are not yet verified against the account. `ok`: the latest long-term read succeeded; `unverified`: none has
 * succeeded yet ("doğrulanmadı"); `failed`: the latest one failed ("okunamadı"). A failure never touches the source's
 * status, failure count or deadline: the daily P&L feed never waits for a long-term read.
 */
export const BUSINESS_LONG_TERM_READ_STATES = ["ok", "unverified", "failed"] as const;
export type BusinessLongTermReadState = (typeof BUSINESS_LONG_TERM_READ_STATES)[number];

/** `m(A)` with the sums behind it (cents strings, so a forecast is computed from them exactly). */
export interface BusinessLongTermMultiplier {
  ageDays: number;
  /** `Σ rev(A) ÷ Σ rev(60)`, 4 decimals; null while no cohort qualifies or its 60-day revenue sums to 0. */
  ratio: BusinessRatio | null;
  revenueAtAgeCents: BusinessCents;
  revenue60Cents: BusinessCents;
  /** Install days (per grouping key) that hold both values. */
  cohortDays: number;
}

/**
 * The multipliers of one cohort set (§6.5): for each age A, `Σ rev(d, A) ÷ Σ rev(d, 60)` over the install days d with
 * `d + A ≤ asOfDay` that hold a row at A and at 60. With `spend` (a campaign) only install days with spend count, so the
 * multiplier is the ratio at A over the ratio at 60 on the same cohorts; without it (the product's scope `all` cohorts)
 * every install day counts. `campaignId` is a grouping key: rows of two sources of one product never add up as one day.
 */
export function longTermMultipliers(input: {
  cohorts: readonly BusinessCohortInput[];
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  spend?: readonly BusinessSpendInput[];
  ages?: readonly number[];
}): Map<number, BusinessLongTermMultiplier> {
  const ages = input.ages ?? BUSINESS_LONG_TERM_AGES;
  const keyOf = (groupKey: string | null | undefined, day: BusinessDay) => `${groupKey ?? ""}|${day}`;
  let spendDays: Set<string> | null = null;
  if (input.spend) {
    const units = new Map<string, bigint>();
    for (const row of input.spend) addTo(units, keyOf(row.campaignId, row.day), centsToUnits(row.usdCents));
    spendDays = new Set([...units].filter(([, total]) => total > 0n).map(([key]) => key));
  }
  const revenue = new Map<string, Map<number, bigint>>();
  const days = new Map<string, BusinessDay>();
  for (const cohort of input.cohorts) {
    const key = keyOf(cohort.campaignId, cohort.installDay);
    const byAge = revenue.get(key) ?? new Map<number, bigint>();
    addTo(byAge, cohort.ageDays, centsToUnits(input.basis === "gross" ? cohort.grossCents : cohort.netCents));
    revenue.set(key, byAge);
    days.set(key, cohort.installDay);
  }
  const result = new Map<number, BusinessLongTermMultiplier>();
  for (const ageDays of ages) {
    let atAge = 0n;
    let at60 = 0n;
    let cohortDays = 0;
    for (const [key, byAge] of revenue) {
      if (spendDays && !spendDays.has(key)) continue;
      if (dayDiff(input.asOfDay, days.get(key) as BusinessDay) < ageDays) continue;
      const valueAtAge = byAge.get(ageDays);
      const value60 = byAge.get(BUSINESS_LONG_TERM_BASE_AGE);
      if (valueAtAge === undefined || value60 === undefined) continue;
      atAge += valueAtAge;
      at60 += value60;
      cohortDays += 1;
    }
    result.set(ageDays, {
      ageDays,
      ratio: at60 > 0n ? unitsRatio(atAge, at60, 4) : null,
      revenueAtAgeCents: unitsToCents(atAge),
      revenue60Cents: unitsToCents(at60),
      cohortDays,
    });
  }
  return result;
}

/** A multiplier a forecast can use: one whose 60-day revenue is positive. */
function usable(multiplier: BusinessLongTermMultiplier | undefined): multiplier is BusinessLongTermMultiplier {
  return multiplier !== undefined && multiplier.ratio !== null && centsToUnits(multiplier.revenue60Cents) > 0n;
}

/**
 * `r60 × m(A)` (§6.5), rounded once to 4 decimals from the multiplier's exact sums: `ratio60 × Σ rev(A) ÷ Σ rev(60)`.
 * Null when the multiplier's 60-day revenue is 0.
 */
export function longTermForecastRatio(
  ratio60: BusinessRatio,
  multiplier: Pick<BusinessLongTermMultiplier, "revenueAtAgeCents" | "revenue60Cents">,
): BusinessRatio | null {
  const base = centsToUnits(multiplier.revenue60Cents);
  if (base <= 0n) return null;
  return unitsRatio(centsToUnits(ratio60) * centsToUnits(multiplier.revenueAtAgeCents), base * MONEY_SCALE, 4);
}

/** The expected verdict of a forecast: §4.5's thresholds, inclusive (Kârlı ≥ profitable minimum > Sınırda ≥ borderline minimum > Zararda). */
export function longTermExpectedVerdict(
  ratio: BusinessRatio,
  rule: Pick<BusinessVerdictRule, "profitableMin" | "borderlineMin">,
): Exclude<BusinessVerdict, "early"> {
  if (compareDecimal(ratio, rule.profitableMin) >= 0) return "profitable";
  return compareDecimal(ratio, rule.borderlineMin) >= 0 ? "borderline" : "losing";
}

/**
 * The measured long-term points of one campaign: `returnCurve` at 120, 180, 270 and 365 days over every install day with
 * spend (its whole history up to `asOfDay`) whose cohort reached the age and holds a row. A matured day without a row is
 * left out of both sums and flags the curve `incomplete` (§4.4).
 */
export function longTermMeasuredCurve(input: {
  cohorts: readonly BusinessCohortInput[];
  spend: readonly BusinessSpendInput[];
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
}): { curve: BusinessReturnCurvePoint[]; incomplete: boolean } {
  let earliest: BusinessDay | null = null;
  for (const row of input.spend) if (row.day <= input.asOfDay && (earliest === null || row.day < earliest)) earliest = row.day;
  const lookbackDays = earliest === null ? 1 : dayDiff(input.asOfDay, earliest) + 1;
  return returnCurve({ cohorts: input.cohorts, spend: input.spend, asOfDay: input.asOfDay, basis: input.basis, lookbackDays, ages: BUSINESS_LONG_TERM_AGES });
}

export interface BusinessLongTermPoint {
  ageDays: BusinessLongTermPointAge;
  ratio: BusinessRatio | null;
  /** True for a value cohorts reached (the 60-day value included); false for a forecast or an empty point. */
  measured: boolean;
  /** A forecast point's multiplier; null for a measured or empty point. */
  multiplier: BusinessLongTermMultiplierSource | null;
}

export interface BusinessLongTermOutlook {
  points: BusinessLongTermPoint[];
  /** The 12-month forecast with its expected verdict; null with `reasonNoForecast` when none can be made. */
  expected12: { ratio: BusinessRatio; verdict: Exclude<BusinessVerdict, "early">; multiplier: BusinessLongTermMultiplierSource } | null;
  reasonNoForecast: BusinessLongTermNoForecastReason | null;
  /** Days from the campaign's first day with spend to `asOfDay` (the age of its oldest cohort); null without spend. */
  historyDays: number | null;
  /** A matured install day with spend had no cohort row at some long age (a pull gap or history older than the pull). */
  incomplete: boolean;
}

/**
 * One campaign's long-term row (§6.5). `ratio60` is the campaign's current 60-day ratio (Getiri's, the 120-day look-back);
 * `cohorts` and `spend` are the campaign's own (all ages, its whole history); `productCohorts` its product's scope `all`
 * cohorts; `rule` its verdict rule (the area's own target as the profitable minimum when it has one).
 *
 * A point at a long age is measured when the campaign's cohorts reached it, else a forecast when one may be made, else
 * null. The 12-month forecast (`expected12`) is always `r60 × m(365)`, the campaign's own multiplier first, so for a
 * campaign with a year of cohorts it reads the current 60-day ratio forward even where the 365-day point is measured.
 */
export function longTermCampaignOutlook(input: {
  ratio60: BusinessRatio | null;
  startDay: BusinessDay | null;
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  cohorts: readonly BusinessCohortInput[];
  spend: readonly BusinessSpendInput[];
  productCohorts: readonly BusinessCohortInput[];
  rule: Pick<BusinessVerdictRule, "profitableMin" | "borderlineMin">;
  minHistoryDays?: number;
}): BusinessLongTermOutlook {
  const minHistoryDays = input.minHistoryDays ?? BUSINESS_LONG_TERM_MIN_HISTORY_DAYS;
  const historyDays = input.startDay === null ? null : Math.max(0, dayDiff(input.asOfDay, input.startDay));
  const forecastAllowed = historyDays !== null && historyDays >= minHistoryDays;
  const measured = longTermMeasuredCurve({ cohorts: input.cohorts, spend: input.spend, asOfDay: input.asOfDay, basis: input.basis });
  const own = longTermMultipliers({ cohorts: input.cohorts, spend: input.spend, asOfDay: input.asOfDay, basis: input.basis });
  const product = longTermMultipliers({ cohorts: input.productCohorts, asOfDay: input.asOfDay, basis: input.basis });
  const multiplierFor = (ageDays: number): { multiplier: BusinessLongTermMultiplier; source: BusinessLongTermMultiplierSource } | null => {
    const campaign = own.get(ageDays);
    if (usable(campaign)) return { multiplier: campaign, source: "campaign" };
    const fallback = product.get(ageDays);
    return usable(fallback) ? { multiplier: fallback, source: "product" } : null;
  };
  const forecast = (ageDays: number) => {
    if (!forecastAllowed || input.ratio60 === null) return null;
    const chosen = multiplierFor(ageDays);
    if (!chosen) return null;
    const ratio = longTermForecastRatio(input.ratio60, chosen.multiplier);
    return ratio === null ? null : { ratio, source: chosen.source };
  };

  const points: BusinessLongTermPoint[] = [
    { ageDays: BUSINESS_LONG_TERM_BASE_AGE, ratio: input.ratio60, measured: input.ratio60 !== null, multiplier: null },
  ];
  for (const ageDays of BUSINESS_LONG_TERM_AGES) {
    const value = measured.curve.find((point) => point.ageDays === ageDays)?.ratio ?? null;
    if (value !== null) {
      points.push({ ageDays, ratio: value, measured: true, multiplier: null });
      continue;
    }
    const predicted = forecast(ageDays);
    points.push(predicted
      ? { ageDays, ratio: predicted.ratio, measured: false, multiplier: predicted.source }
      : { ageDays, ratio: null, measured: false, multiplier: null });
  }

  let expected12: BusinessLongTermOutlook["expected12"] = null;
  let reasonNoForecast: BusinessLongTermNoForecastReason | null = null;
  if (!forecastAllowed) reasonNoForecast = "history_too_short";
  else if (input.ratio60 === null) reasonNoForecast = "no_ratio60";
  else {
    const year = forecast(365);
    if (year === null) reasonNoForecast = "no_multiplier";
    else expected12 = { ratio: year.ratio, verdict: longTermExpectedVerdict(year.ratio, input.rule), multiplier: year.source };
  }
  return { points, expected12, reasonNoForecast, historyDays, incomplete: measured.incomplete };
}
