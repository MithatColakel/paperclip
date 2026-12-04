/**
 * Fork (finance) plan 2026-12-04 Faz 3: the rules of the 1-year forecast screens (doc/business-finance.md §4.12; plan
 * `doc/plans/2026-12-04-finans-roas-ltv-kampanya-analizi.md` §3, §6), kept free of React so each one can be tested. Every
 * figure comes from the server (`GET /returns/forecast`, each Getiri ad row's `forecast`), which computes it once with the
 * shared `calc-forecast.ts` rules; this file only turns ratios into the percents the owner reads ("%121"), picks words and
 * tones, and counts. The model's decision stands beside the 60-day verdict and never replaces it (K6).
 */
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_FORECAST_DECISIONS,
  compareDecimal,
  percent,
  type BusinessForecast,
  type BusinessForecastDecision,
  type BusinessForecastView,
  type BusinessMonth,
  type BusinessRatio,
} from "@paperclipai/shared";
import type { FinanceTone } from "./finance-model";

/** "1 yıllık tahmin": under Getiri, not a tab; `?month=` picks the period. */
export const FINANCE_FORECAST_PATH = "/finance/returns/forecast";

export type ForecastView = BusinessForecastView;
export type ForecastCampaign = BusinessForecastView["campaigns"][number];
export type ForecastKeyword = BusinessForecastView["keywords"][number];
export type ForecastProduct = BusinessForecastView["products"][number];

/** The page with a period other than the current one. */
export function forecastHref(input: { month?: BusinessMonth | null } = {}): string {
  return input.month ? `${FINANCE_FORECAST_PATH}?month=${encodeURIComponent(input.month)}` : FINANCE_FORECAST_PATH;
}

/**
 * A ratio as the percent the shared formatter reads ("1.2062" → "120.62", so "%121"; "0.0812" → "8.12", so "%8,1").
 * Exact: a 4-decimal ratio times 100 has at most two decimals. Null for null and for text that is not a decimal.
 */
export function ratioPercentValue(ratio: BusinessRatio | null | undefined): string | null {
  if (ratio === null || ratio === undefined) return null;
  try {
    return percent(ratio, "1", 2);
  } catch {
    return null;
  }
}

/** Pill tones of the model's decisions: grow and keep green, improve amber, stop red, early violet (as Erken). */
export const FORECAST_DECISION_TONE: Record<BusinessForecastDecision, FinanceTone> = {
  grow: "ok",
  keep: "ok",
  improve: "warn",
  stop: "danger",
  early: "progress",
};

/** How many campaigns the model puts on each decision, in the decision order (zeros included). */
export function forecastDecisionCounts(
  campaigns: ReadonlyArray<{ forecast: Pick<BusinessForecast, "decision"> | null }>,
): Array<{ decision: BusinessForecastDecision; count: number }> {
  return BUSINESS_FORECAST_DECISIONS.map((decision) => ({
    decision,
    count: campaigns.filter((campaign) => campaign.forecast?.decision === decision).length,
  }));
}

export interface ForecastNeedLine {
  /** Break even (1,00 in a year) or reach the target. */
  kind: "breakEven" | "target";
  day: 7 | 30;
  need: BusinessRatio;
  /** The campaign's measured return at that day; null while it has none. */
  now: BusinessRatio | null;
  /** The measured return reaches the need; null while there is none. */
  met: boolean | null;
}

/**
 * The returns needed at day 7 and day 30 to break even and to reach the target in a year, each with the measured one
 * ("Kâra geçmek için 7. günde en az %8 ROAS gerekli; şu an %7."). A need the model cannot give (no multiplier) is left out.
 */
export function forecastNeedLines(forecast: Pick<BusinessForecast, "required" | "roas7" | "roas30">): ForecastNeedLine[] {
  const lines: ForecastNeedLine[] = [];
  for (const kind of ["breakEven", "target"] as const) {
    for (const day of [7, 30] as const) {
      const need = (day === 7 ? forecast.required.d7 : forecast.required.d30)[kind];
      if (need === null) continue;
      const now = day === 7 ? forecast.roas7 : forecast.roas30;
      lines.push({ kind, day, need, now, met: now === null ? null : compareDecimal(now, need) >= 0 });
    }
  }
  return lines;
}

/** The share of the trials that ended with a billing problem ("deneme ödeme sorunuyla bitti %4"); null without trials. */
export function trialBillingShare(billing: { trials: number | null; trialBillingExits: number | null }): string | null {
  if (billing.trials === null || billing.trials <= 0 || billing.trialBillingExits === null) return null;
  return percent(billing.trialBillingExits, billing.trials, 1);
}

/** Trial → paid of a keyword, in percent; null without trials. */
export function keywordPaidShare(keyword: Pick<ForecastKeyword, "trials" | "paid">): string | null {
  return keyword.trials > 0 ? percent(keyword.paid, keyword.trials, 1) : null;
}

/** The share of the installs without a keyword (automatic matching, organic); null without installs. */
export function keywordlessShare(totals: BusinessForecastView["keywordTotals"]): string | null {
  return totals.installs > 0 ? percent(totals.withoutKeyword, totals.installs, 1) : null;
}

/** True while no keyword carries the ad channel's spend (the device kit sends keywords from 1.3.0). */
export function keywordSpendMissing(keywords: readonly Pick<ForecastKeyword, "spendCents">[]): boolean {
  return !keywords.some((keyword) => keyword.spendCents !== null);
}

/** The weekly 1-year returns kept for a campaign, oldest first ("%118 → %121 → %124"); empty until snapshots exist. */
export function forecastHistoryPoints(history: ForecastCampaign["history"] | undefined): Array<BusinessRatio | null> {
  return [...(history ?? [])].reverse().map((week) => week.roas365);
}

/** The forecast's settings, read as the owner sets them: target in percent, keep and stop probabilities. */
export function forecastSettingsValues(settings: { targetRatio: BusinessRatio; keepPercent: number; stopPercent: number }): {
  target: string | null;
  keep: string;
  stop: string;
} {
  return { target: ratioPercentValue(settings.targetRatio), keep: String(settings.keepPercent), stop: String(settings.stopPercent) };
}

/** The forecast settings of a settings row, with the defaults for a server that does not send them yet. */
export function settingsForecastValues(settings: {
  forecastTargetRatio?: BusinessRatio | null;
  forecastKeepPercent?: number | null;
  forecastStopPercent?: number | null;
}): { targetRatio: BusinessRatio; keepPercent: number; stopPercent: number } {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return {
    targetRatio: settings.forecastTargetRatio ?? defaults.forecastTargetRatio,
    keepPercent: settings.forecastKeepPercent ?? defaults.forecastKeepPercent,
    stopPercent: settings.forecastStopPercent ?? defaults.forecastStopPercent,
  };
}

/** A model segment's words: the whole app, or a country code. */
export function forecastSegment(segment: string | null | undefined): { kind: "app" } | { kind: "country"; code: string } {
  return !segment || segment === "all" ? { kind: "app" } : { kind: "country", code: segment };
}

/**
 * Genel bakış and the phone read the forecast only while Getiri has shipped (`features.returns`) and the month shows ad
 * spend (`totalPicture.adSpendCents` above 0); otherwise the "Reklam kârı" block stays out quietly.
 */
export function adProfitShown(
  access: { features: { returns?: boolean } },
  summary: { totalPicture: { adSpendCents: string } | null | undefined },
): boolean {
  if (access.features.returns !== true || !summary.totalPicture) return false;
  try {
    return compareDecimal(summary.totalPicture.adSpendCents, "0") > 0;
  } catch {
    return false;
  }
}

/** True when the view has nothing to forecast for the month's ad spend (the overview block then stays hidden). */
export function adProfitEmpty(adProfit: BusinessForecastView["adProfit"]): boolean {
  try {
    return compareDecimal(adProfit.spendCents, "0") <= 0;
  } catch {
    return true;
  }
}
