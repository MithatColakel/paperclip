/**
 * Fork (finance) plan 2026-12-04 Faz 2 (doc/business-finance.md §4.12): the response type of `GET /returns/forecast`, kept
 * apart from `types-views.ts` (that file is near the 1,000-line mark, rules/pull-request-review.mdc). Public through
 * `../business-finance.ts`.
 */
import type { BusinessForecast, BusinessForecastModel } from "./calc-forecast.js";
import type { BusinessCents, BusinessDay, BusinessMonth, BusinessRatio } from "./constants.js";
import type { BusinessIncomeBasis } from "./settings.js";


/** One model (the whole app, or one country) as the forecast page shows it. */
export type BusinessForecastModelView = BusinessForecastModel;

/**
 * `GET /returns/forecast?month=&projectId=`: the 1-year outlook of the ad spend, as an investor reads it. Per product the
 * models (the app's and each ad country's multipliers, prior and backtest, Adapty's second opinion, the plan types); the
 * ad campaigns with spend in the last 30 days, each with its forecast; the keywords of the last four weeks (Adapty's
 * installs, trials, paid and value per install; the ad channel's spend and CPI once the device kit sends keywords); the
 * subscription billing problems of the last 30 days; and the month's "Reklam kârı" (Genel bakış). Every forecast is an
 * estimate (shown with its range and probability); the 60-day verdicts and stop cards do not change (K6).
 */
export interface BusinessForecastView {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  settings: { targetRatio: BusinessRatio; keepPercent: number; stopPercent: number };
  products: Array<{
    projectId: string;
    /** Null for a viewer who is not an owner and may not read the product (as on Getiri). */
    name: string | null;
    app: BusinessForecastModelView | null;
    countries: BusinessForecastModelView[];
    /** K1: the share of the 30-day value from annual plans and the multiplier of weekly and monthly plans (app level). */
    plans: { annualShare30Percent: number | null; weeklyMonthlyK30: BusinessRatio | null };
  }>;
  campaigns: Array<{
    campaignId: string;
    name: string;
    projectId: string | null;
    countries: string[];
    /** The last 30 complete days: spend, the ad channel's installs and taps. */
    spend30Cents: BusinessCents;
    installs30: number | null;
    taps30: number | null;
    forecast: BusinessForecast | null;
    /** Trials of the last 30 install days that ended with a billing issue or in the grace period, and the trials. */
    billing: { trials: number | null; trialBillingExits: number | null; trialGraceExits: number | null; graceEntries: number | null; billingIssueEntries: number | null };
    /**
     * Plan 2026-12-04 Faz 4 ("İsabet takibi"): this campaign's forecast as kept in each of the last 8 weeks (newest
     * first), so a reader sees how it moved and, later, how far it was off.
     */
    history: Array<{ week: BusinessDay; roas30: BusinessRatio | null; roas365: BusinessRatio | null; probabilityProfit: number | null; decision: string }>;
  }>;
  keywords: Array<{
    keywordId: string;
    /** From the ad channel's keyword rows; null until the device kit sends keywords. */
    keyword: string | null;
    campaignId: string | null;
    projectId: string | null;
    /** Adapty, the last four complete install weeks. */
    installs: number;
    trials: number;
    paid: number;
    trialBillingExits: number;
    /** Value per install at 7 and 30 days (Adapty's keyword cohorts, final), and the 1-year value it points to. */
    value7PerInstallCents: BusinessCents | null;
    value30PerInstallCents: BusinessCents | null;
    value365PerInstallCents: BusinessCents | null;
    /** The CPI that reaches the target in a year at that value. */
    ceilingCpiCents: BusinessCents | null;
    /** The ad channel's numbers of the last 28 days, once sent (amounts in the report's currency, USD in practice). */
    spendCents: BusinessCents | null;
    adInstalls: number | null;
    costPerInstallCents: BusinessCents | null;
    forecast: BusinessForecast | null;
  }>;
  /** Installs without a keyword (automatic matching, organic) of the same weeks, and the weeks' total. */
  keywordTotals: { installs: number; withoutKeyword: number; weeks: number };
  /** Grace-period and billing-issue entries of the last 30 days (Adapty), and the funnel's trial exits. */
  billing: { graceEntries: number | null; billingIssueEntries: number | null; trialBillingExits: number | null; trials: number | null };
  /**
   * Genel bakış "Reklam kârı" (§4.9): the month's ad spend with the campaigns' forecasts: installs, CPI, a year's value
   * per install, the expected revenue and profit in a year, the 1-year return and the day it breaks even, over the
   * campaigns with a forecast only. `coveredPercent` is their share of the month's spend; the rest is left out, never
   * counted as zero.
   */
  adProfit: {
    spendCents: BusinessCents;
    installs: number | null;
    costPerInstallCents: BusinessCents | null;
    valuePerInstall365Cents: BusinessCents | null;
    expectedRevenueCents: BusinessCents | null;
    expectedProfitCents: BusinessCents | null;
    roas365: BusinessRatio | null;
    breakEvenDay: number | null;
    coveredPercent: number | null;
  };
}

/**
 * Fork (finance) plan 2026-12-04 Faz 4 (§4.12 of the plan): `GET /returns/forecast/proposal`: a new campaign's outlook,
 * with the same model as a running one (its country's, else the app's; basis `prior`, so always "Erken" with low
 * confidence): the expected 1-year return, the probabilities, the break-even day, and a test budget with its stop rule.
 */
export interface BusinessForecastProposalView {
  projectId: string;
  country: string | null;
  /** The cost of an install the outlook assumes, and where it comes from. */
  cpiCents: BusinessCents | null;
  cpiSource: "given" | "country_campaigns" | "product_campaigns" | null;
  spendCents: BusinessCents;
  forecast: BusinessForecast | null;
  /** Test: this many installs, then stop when the 7-day return is below `minRoas7` (the break-even need at 7 days). */
  test: { installs: number; budgetCents: BusinessCents | null; minRoas7: BusinessRatio | null } | null;
}
