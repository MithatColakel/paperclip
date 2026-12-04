/**
 * Fork (finance) plan 2026-12-04, Faz 1 (doc/business-finance.md §8.8.8; plan
 * `doc/plans/2026-12-04-finans-roas-ltv-kampanya-analizi.md` §5.5–§5.6): the provider-neutral rows of the insight reads a
 * server pull makes after its returns reads. They feed the 1-year forecast of Faz 2 (§4.3–§4.12 of the plan):
 * - cohort curves: cumulative revenue of whole-app, plan-type (duration), country or keyword cohorts at 7 … 365 days;
 * - predictions: the provider's own revenue forecast of such a cohort for 3 … 24 months, kept once a week, so its
 *   accuracy can be measured later (the provider shows only today's forecast);
 * - retention: subscribers who reached each renewal period, per cohort month, kept once a week (late payers who
 *   recover from a billing problem make an old period's count grow week by week);
 * - subscription events: grace-period and billing-issue entries per day, by campaign, country or plan type;
 * - the keyword funnel: installs, trials, paid and billing exits per install week and keyword.
 * Counts, cents and labels only; never a person. Nothing here reaches the ledger, the P&L or a budget.
 */
import type { BusinessCents, BusinessDay } from "./constants.js";
import { addDays } from "./time.js";

/** Whose cohorts a curve, a prediction or a retention row describes; `all` = every install of the app. */
export const BUSINESS_INSIGHT_SEGMENT_KINDS = ["all", "duration", "country", "keyword"] as const;
export type BusinessInsightSegmentKind = (typeof BUSINESS_INSIGHT_SEGMENT_KINDS)[number];

/** A subscription's billing period, normalized from the provider's label ("Weekly", "6 months", …). */
export const BUSINESS_SUBSCRIPTION_DURATIONS = [
  "weekly", "monthly", "two_months", "three_months", "six_months", "annual", "lifetime",
] as const;
export type BusinessSubscriptionDuration = (typeof BUSINESS_SUBSCRIPTION_DURATIONS)[number];

/** The install period one cohort covers. */
export const BUSINESS_INSIGHT_COHORT_UNITS = ["week", "month"] as const;
export type BusinessInsightCohortUnit = (typeof BUSINESS_INSIGHT_COHORT_UNITS)[number];

/** The ages a cohort curve keeps (days after install): the 7- and 30-day signals and the 1-year value. */
export const BUSINESS_CURVE_AGES = [7, 14, 30, 60, 90, 180, 270, 365] as const;
export type BusinessCurveAge = (typeof BUSINESS_CURVE_AGES)[number];

/** The provider's forecast horizons, in months after the cohort started. */
export const BUSINESS_PREDICTION_HORIZONS = [3, 6, 9, 12, 18, 24] as const;
export type BusinessPredictionHorizon = (typeof BUSINESS_PREDICTION_HORIZONS)[number];

/** Retention steps kept: 0 = trial started (with trials only), 1 = first payment, 2 … = later renewal periods. */
export const BUSINESS_RETENTION_MAX_STEP = 26;

/** Subscription events counted per day (the store's grace period and billing retry). */
export const BUSINESS_SUBSCRIPTION_EVENT_KINDS = ["grace_period", "billing_issue"] as const;
export type BusinessSubscriptionEventKind = (typeof BUSINESS_SUBSCRIPTION_EVENT_KINDS)[number];

/** How one event read splits its days. */
export const BUSINESS_EVENT_DIMENSIONS = ["campaign", "country", "duration"] as const;
export type BusinessEventDimension = (typeof BUSINESS_EVENT_DIMENSIONS)[number];

/**
 * Labels that are not a campaign, country, plan type or keyword: the day's or week's total of the read, and the provider's
 * "no data" series (installs without that attribution: organic, or a campaign without keywords).
 */
export const BUSINESS_INSIGHT_TOTAL = "total";
export const BUSINESS_INSIGHT_NONE = "none";

/** One segment: `value` is "" for `all`, a duration, an upper-case ISO country code, or a keyword id. */
export interface BusinessInsightSegment {
  kind: BusinessInsightSegmentKind;
  value: string;
}

/** A cohort's cumulative revenue at one age, final on the day it was read. */
export interface BusinessCohortCurveRow {
  segment: BusinessInsightSegment;
  unit: BusinessInsightCohortUnit;
  /** First install day of the cohort (a Monday for weeks, the 1st for months). */
  cohortStart: BusinessDay;
  ageDays: BusinessCurveAge;
  grossCents: BusinessCents;
  proceedsCents: BusinessCents;
  netCents: BusinessCents;
  /** Paying subscribers of the cohort by this age; null when the provider did not say. */
  paidSubscribers: number | null;
  /** Installs of the cohort; null when the provider did not say. */
  installs: number | null;
}

/** The provider's revenue forecast for one cohort and horizon (only horizons it currently forecasts). */
export interface BusinessCohortPredictionRow {
  segment: BusinessInsightSegment;
  unit: BusinessInsightCohortUnit;
  cohortStart: BusinessDay;
  horizonMonths: BusinessPredictionHorizon;
  grossCents: BusinessCents;
  proceedsCents: BusinessCents;
  netCents: BusinessCents;
  /** Forecast net revenue per paying subscriber; null when absent. */
  ltvNetCents: BusinessCents | null;
  paidSubscribers: number | null;
  installs: number | null;
  /** The cohort's net revenue so far, on the day of the forecast. */
  realizedNetCents: BusinessCents | null;
}

/** How many subscribers of a cohort month reached one retention step. */
export interface BusinessRetentionRow {
  segment: BusinessInsightSegment;
  cohortMonth: BusinessDay;
  withTrial: boolean;
  step: number;
  subscribers: number;
}

/** Grace-period or billing-issue entries of one day, for one campaign, country, plan type, the read's total or "none". */
export interface BusinessSubscriptionEventRow {
  day: BusinessDay;
  event: BusinessSubscriptionEventKind;
  dimension: BusinessEventDimension;
  value: string;
  count: number;
}

/** One install week of one keyword id (or the week's total, or installs without a keyword). */
export interface BusinessKeywordFunnelRow {
  weekStart: BusinessDay;
  keyword: string;
  installs: number;
  trials: number;
  paid: number;
  /** Trials that ended with a billing issue, or in the store's grace period, without paying (yet). */
  trialBillingExits: number;
  trialGraceExits: number;
}

/** What one insight read writes: the writer replaces exactly what the read covers (`BusinessInsightRead`). */
export interface BusinessInsightRows {
  curves: BusinessCohortCurveRow[];
  predictions: BusinessCohortPredictionRow[];
  retention: BusinessRetentionRow[];
  events: BusinessSubscriptionEventRow[];
  keywordFunnel: BusinessKeywordFunnelRow[];
}

export function emptyBusinessInsightRows(): BusinessInsightRows {
  return { curves: [], predictions: [], retention: [], events: [], keywordFunnel: [] };
}

/** One insight read of a pull: the cohorts of a segment, a retention table, a day range of events, a keyword week. */
export type BusinessInsightRead =
  | { read: "curves"; segment: BusinessInsightSegment; unit: BusinessInsightCohortUnit; from: BusinessDay; to: BusinessDay }
  | { read: "retention"; segment: BusinessInsightSegment; withTrial: boolean; from: BusinessDay; to: BusinessDay }
  | { read: "events"; event: BusinessSubscriptionEventKind; dimension: BusinessEventDimension; from: BusinessDay; to: BusinessDay }
  | { read: "keywordFunnel"; weekStart: BusinessDay; to: BusinessDay };

/** A read's identity within a day (the pull's progress keys). */
export function businessInsightReadKey(read: BusinessInsightRead): string {
  switch (read.read) {
    case "curves":
      return `curves:${read.segment.kind}:${read.segment.value}:${read.unit}:${read.from}:${read.to}`;
    case "retention":
      return `retention:${read.segment.kind}:${read.segment.value}:${read.withTrial ? "trial" : "paid"}:${read.from}:${read.to}`;
    case "events":
      return `events:${read.event}:${read.dimension}:${read.from}:${read.to}`;
    case "keywordFunnel":
      return `keywords:${read.weekStart}:${read.to}`;
  }
}

/** The Monday of a day's week (ISO weeks: a cohort week, a keyword week, the week a forecast or retention row was read). */
export function businessWeekStart(day: BusinessDay): BusinessDay {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}
