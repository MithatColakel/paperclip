import type { BusinessForecast, BusinessForecastDecision, BusinessRatio } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { financeToneIconColor } from "./finance-model";
import { FORECAST_DECISION_TONE, forecastDecisionCounts, forecastSettingsValues, forecastSegment, ratioPercentValue } from "./forecast-model";
import type { OverviewFormat } from "./overview-format";
import { countryName } from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Fork (finance) plan 2026-12-04 Faz 3: the pieces the 1-year forecast screens share (Getiri's column, the campaign
 * scorecard, "1 yıllık tahmin", Genel bakış and the phone): ROAS as a percent ("%121"), the dashed decision pill (the
 * drafts' mark of an estimate, as "12 ayda beklenen") and the settings line. Tokens only.
 */

/** A ratio as the owner reads ROAS: tr "%121", en "121%"; "—" for null. */
export function roasText(fmt: OverviewFormat, ratio: BusinessRatio | null | undefined): string {
  return fmt.percent(ratioPercentValue(ratio));
}

/** "%95–%150": the 80 % range of the 1-year return. */
export function roasRangeText(fmt: OverviewFormat, t: Translate, range: Pick<BusinessForecast["roas365"], "low" | "high">): string | null {
  if (range.low === null || range.high === null) return null;
  return t("financeForecast.range", { low: roasText(fmt, range.low), high: roasText(fmt, range.high) });
}

/** A whole-percent probability: "%64". */
export function probabilityText(fmt: OverviewFormat, value: number | null | undefined): string {
  return fmt.percent(value === null || value === undefined ? null : String(value));
}

/** "Uygulama" or the country's name ("Birleşik Arap Emirlikleri"). */
export function segmentName(segment: string | null | undefined, fmt: OverviewFormat, t: Translate): string {
  const parsed = forecastSegment(segment);
  return parsed.kind === "app" ? t("financeForecast.segment.app") : countryName(parsed.code, fmt.locale);
}

/** "Hedef: 1 yılda %130 · sürdür ≥ %70 · kapat < %30". */
export function forecastSettingsLine(
  fmt: OverviewFormat,
  t: Translate,
  settings: { targetRatio: BusinessRatio; keepPercent: number; stopPercent: number },
): string {
  const values = forecastSettingsValues(settings);
  return t("financeForecast.settingsLine", { target: fmt.percent(values.target), keep: fmt.percent(values.keep), stop: fmt.percent(values.stop) });
}

/**
 * The model's decision ("Büyüt", "Sürdür", "İyileştir", "Kapat", "Erken") as a dashed pill: it is an estimate, drawn
 * beside the solid 60-day verdict and never in its place (K6).
 */
export function ForecastDecisionPill({ decision, className }: { decision: BusinessForecastDecision; className?: string }) {
  const { t } = useForkTranslation();
  const color = financeToneIconColor(FORECAST_DECISION_TONE[decision]);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-dashed bg-card px-2 py-0.5 text-xs font-semibold",
        className,
      )}
      style={{ color, borderColor: color }}
      data-finance-forecast-decision={decision}
    >
      {t(`financeForecast.decisions.${decision}`)}
    </span>
  );
}

/** "2 Büyüt · 1 İyileştir · 3 Erken": the campaigns on each decision, the zero ones left out. */
export function ForecastDecisionCounts({
  campaigns,
  label,
  className,
}: {
  campaigns: ReadonlyArray<{ forecast: Pick<BusinessForecast, "decision"> | null }>;
  label: string;
  className?: string;
}) {
  const { t } = useForkTranslation();
  const counts = forecastDecisionCounts(campaigns).filter((item) => item.count > 0);
  if (counts.length === 0) return null;
  return (
    <span role="group" aria-label={label} className={cn("flex flex-wrap gap-1.5", className)} data-finance-forecast-counts="">
      {counts.map((item) => (
        <FinancePill key={item.decision} tone={FORECAST_DECISION_TONE[item.decision]} data-finance-forecast-count={item.decision}>
          {t("financeForecast.countItem", { count: item.count, label: t(`financeForecast.decisions.${item.decision}`) })}
        </FinancePill>
      ))}
    </span>
  );
}

/**
 * Getiri's "1 yıl (tahmini)" cell of an ad row: the expected 1-year ROAS on the first line, the model's decision and the
 * chance of breaking even on the second; "—" while the product has no model (no `forecast`).
 */
export function ForecastReturnsCell({ forecast, fmt }: { forecast: BusinessForecast | null | undefined; fmt: OverviewFormat }) {
  const { t } = useForkTranslation();
  if (!forecast) {
    return (
      <span className="text-(length:--text-compact) text-muted-foreground" data-finance-forecast-cell="none">
        —
      </span>
    );
  }
  return (
    <span className="flex flex-col items-start gap-1" data-finance-forecast-cell="">
      <span className="text-(length:--text-compact) font-semibold tabular-nums text-foreground" data-finance-forecast-roas="">
        {roasText(fmt, forecast.roas365.expected)}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <ForecastDecisionPill decision={forecast.decision} />
        {forecast.probabilityProfit !== null ? (
          <span className="text-xs text-muted-foreground" data-finance-forecast-probability="">
            {t("financeForecast.column.probability", { percent: probabilityText(fmt, forecast.probabilityProfit) })}
          </span>
        ) : null}
      </span>
    </span>
  );
}
