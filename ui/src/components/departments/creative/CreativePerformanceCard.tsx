import { TrendingDown, TrendingUp } from "lucide-react";
import type { PerformanceSummary } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { ToneChip, type ChipTone } from "./CreativeChips";
import { formatDateTime, localeOf } from "./creative-model";

const VERDICT_TONE: Record<PerformanceSummary["verdict"], ChipTone> = {
  no_data: "--status-task-cancelled",
  on_target: "--status-task-done",
  below_target: "--status-task-blocked",
  mixed: "--status-task-todo",
};

/** Money signs that are written before the number in English ("$1.40") and after it in Turkish ("1,40 $"). */
const CURRENCY_SIGNS = new Set(["$", "€", "£", "₺", "¥"]);

/** A money unit: a sign, or a three-letter code such as USD. */
export function isCurrencyUnit(unit: string | null | undefined): boolean {
  const clean = unit?.trim() ?? "";
  return CURRENCY_SIGNS.has(clean) || /^[A-Z]{3}$/.test(clean);
}

/** A number with its unit; a percent sign goes where the language puts it, money always has two decimals. */
export function formatMetricValue(value: number, unit: string | null, language: string): string {
  const cleanUnit = unit?.trim();
  const money = isCurrencyUnit(cleanUnit);
  const number = new Intl.NumberFormat(
    localeOf(language),
    money ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 },
  ).format(value);
  if (!cleanUnit) return number;
  if (cleanUnit === "%") return language === "tr" ? `%${number}` : `${number}%`;
  if (money && language !== "tr" && CURRENCY_SIGNS.has(cleanUnit)) return `${cleanUnit}${number}`;
  return `${number} ${cleanUnit}`;
}

/** The newest numbers of a piece that is out, judged against their targets. */
export function CreativePerformanceCard({ performance }: { performance: PerformanceSummary }) {
  const { t, i18n } = useForkTranslation();

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="creative-performance-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="creative-performance-title" className="text-sm font-semibold text-foreground">
          {t("creative.performance.title")}
        </h2>
        <ToneChip tone={VERDICT_TONE[performance.verdict]}>
          {performance.verdict === "on_target" ? <TrendingUp className="size-3" aria-hidden="true" /> : null}
          {performance.verdict === "below_target" ? <TrendingDown className="size-3" aria-hidden="true" /> : null}
          {t(`creative.performance.verdict.${performance.verdict}`)}
        </ToneChip>
      </div>
      {performance.metrics.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("creative.performance.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {performance.metrics.map((metric) => (
            <li key={metric.id} className="flex flex-col gap-0.5 border-t border-border py-2 first:border-t-0">
              <span className="text-xs text-muted-foreground">{metric.label}</span>
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-base font-semibold text-foreground">
                  {formatMetricValue(metric.value, metric.unit, i18n.language)}
                </span>
                {metric.target !== null ? (
                  <span
                    className={
                      metric.onTarget === false ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"
                    }
                  >
                    {t("creative.performance.target", {
                      value: formatMetricValue(metric.target, metric.unit, i18n.language),
                    })}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {performance.updatedAt ? (
        <p className="text-xs text-muted-foreground">
          {t("creative.performance.updated", { date: formatDateTime(performance.updatedAt, i18n.language) })}
        </p>
      ) : null}
    </section>
  );
}
