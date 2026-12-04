/**
 * Fork (finance): settings defaults (doc §2.3.1; plan §11 items 1, 3 and 4) and the verdict rule built from them
 * (§4.5). Public through `../business-finance.ts`.
 */
import type { MoneyInput } from "../money.js";
import type { BusinessRatio } from "./constants.js";
import { compareDecimal } from "./money.js";

export const BUSINESS_INCOME_BASES = ["net", "gross"] as const;
export type BusinessIncomeBasis = (typeof BUSINESS_INCOME_BASES)[number];
export const BUSINESS_VERDICT_DAY_OPTIONS = [30, 45, 60] as const;
export type BusinessVerdictDays = (typeof BUSINESS_VERDICT_DAY_OPTIONS)[number];
export const BUSINESS_REPORTING_CURRENCY = "USD";
export const BUSINESS_FINANCE_DEFAULT_TIME_ZONE = "Europe/Istanbul";
/**
 * Fork (finance) AdMob (owner decision 2026-12-01, doc §8.10.6): in-app ad income is paid around the 21st of the next
 * month (AdMob finalizes a month on the 3rd of the next and pays around its 21st), so `inAppAdsPayoutMonthsLater` is 1
 * (it was 2).
 */
export const BUSINESS_CASH_SETTINGS_DEFAULTS = { storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 21 } as const;
/** What a company without a settings row reads (`GET /settings` before the first `PUT` or `POST /enable`). */
export const BUSINESS_FINANCE_SETTINGS_DEFAULTS = {
  reportingCurrency: BUSINESS_REPORTING_CURRENCY,
  timeZone: BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  incomeBasis: "net",
  includeSalaries: false,
  includeFixedCosts: false,
  verdictDays: 60,
  verdictProfitableMin: "1.0000",
  verdictBorderlineMin: "0.8000",
  earlyAgeDays: 30,
  earlySpendMinCents: "20000.0000000",
  budgetWarnPercent: 80,
  budgetWarnEnabled: true,
  overrunCardsEnabled: true,
  lateSourceWarningEnabled: true,
  stopCardSuggestionsEnabled: true,
  // Fork (finance) plan 2026-12-04 Faz 2 (K2, K8): the 1-year target and the keep / stop probabilities (§4.12).
  forecastTargetRatio: "1.3000",
  forecastKeepPercent: 70,
  forecastStopPercent: 30,
} as const;

/** The verdict rule of §4.5 (settings values, or an area's own target as the profitable minimum). */
export interface BusinessVerdictRule {
  verdictDays: number;
  profitableMin: BusinessRatio;
  borderlineMin: BusinessRatio;
  earlyAgeDays: number;
  earlySpendMinCents: MoneyInput;
}
export const BUSINESS_DEFAULT_VERDICT_RULE: BusinessVerdictRule = {
  verdictDays: BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictDays,
  profitableMin: BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictProfitableMin,
  borderlineMin: BUSINESS_FINANCE_SETTINGS_DEFAULTS.verdictBorderlineMin,
  earlyAgeDays: BUSINESS_FINANCE_SETTINGS_DEFAULTS.earlyAgeDays,
  earlySpendMinCents: BUSINESS_FINANCE_SETTINGS_DEFAULTS.earlySpendMinCents,
};
export function businessVerdictRule(
  settings: { verdictDays: number; verdictProfitableMin: string; verdictBorderlineMin: string; earlyAgeDays: number; earlySpendMinCents: MoneyInput },
  areaTargetRatio?: string | null,
): BusinessVerdictRule {
  return {
    verdictDays: settings.verdictDays,
    profitableMin: areaTargetRatio ?? settings.verdictProfitableMin,
    borderlineMin: settings.verdictBorderlineMin,
    earlyAgeDays: settings.earlyAgeDays,
    earlySpendMinCents: settings.earlySpendMinCents,
  };
}
/** 422 `thresholds_invalid` unless 0 < borderline minimum < profitable minimum. */
export function businessVerdictThresholdsValid(borderlineMin: string, profitableMin: string): boolean {
  return compareDecimal(borderlineMin, "0") > 0 && compareDecimal(borderlineMin, profitableMin) < 0;
}
