import { useId } from "react";
import type { BusinessDay, BusinessPayback, BusinessReturnCurvePoint } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { curveBarDays } from "./campaign-panel-model";
import { financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import { curveBars, curveNote } from "./returns-model";

/**
 * Fork (finance, phase 2): "Harcanan her 1 $, gün geçtikçe ne kadar geri geldi?" (draft FinansGetiri, doc §4.4). One
 * bar per age (7, 14, 21, 30, 45 and 60 days) on one scale with the 1,00 $ line where the spend came back, then a
 * sentence from the server's payback day. No chart library: the chart is a box with `role="img"` whose label reads
 * every value, and an age not measured yet reads "ölçülmedi".
 */
export function ReturnCurve({
  curve,
  payback,
  incomplete,
  window = null,
  startDay = null,
}: {
  curve: readonly BusinessReturnCurvePoint[];
  payback: BusinessPayback;
  /** A matured day without a cohort row was left out (a pull gap, §4.4). */
  incomplete: boolean;
  /**
   * Fork (finance campaign panel, owner 2026-12-03 "başlangıç tarihini de görmek istiyoruz"): the install days the curve
   * counts and the campaign's start; with them the chart names its dates, and each bar the days it counted.
   */
  window?: { fromDay: BusinessDay; throughDay: BusinessDay } | null;
  startDay?: BusinessDay | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const { bars, targetPercent } = curveBars(curve);
  const note = curveNote(curve, payback);
  const value = (ratio: string | null) => (ratio === null ? t("financeReturns.curve.notMeasured") : fmt.ratio(ratio));
  const dated = window !== null;
  const barDaysText = (index: number): string | null => {
    if (!dated) return null;
    const days = curveBarDays(curve[index] ?? {});
    if (days.kind === "none") return t("financeReturns.panel.curve.barNone");
    if (days.kind === "day") return fmt.day(days.day);
    return t("financeReturns.panel.curve.barDays", { from: fmt.day(days.from), to: fmt.day(days.to) });
  };
  const label = t("financeReturns.curve.label", {
    values: bars
      .map((bar, index) => {
        const point = t("financeReturns.curve.point", { days: bar.ageDays, value: value(bar.ratio) });
        const days = barDaysText(index);
        return days ? `${point} (${days})` : point;
      })
      .join(", "),
    line: fmt.ratio("1.0000"),
  });
  const noteText =
    note.kind === "payback"
      ? note.ratio60 === null
        ? t("financeReturns.curve.noteBack", { day: note.day })
        : t("financeReturns.curve.noteBackWith60", { day: note.day, ratio: fmt.ratio(note.ratio60) })
      : note.kind === "notBack"
        ? t("financeReturns.curve.noteNotBack", { ratio: fmt.ratio(note.ratio60) })
        : note.kind === "soFar"
          ? t("financeReturns.curve.noteSoFar", { days: note.ageDays, ratio: fmt.ratio(note.ratio) })
          : t("financeReturns.curve.noteNone");

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5" data-finance-curve="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.curve.title")}
        </h3>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden="true" className="w-5 border-t-2 border-dashed border-muted-foreground" />
          {t("financeReturns.curve.legend", { line: fmt.ratio("1.0000") })}
        </span>
      </div>
      {window ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-(length:--text-compact) text-muted-foreground" data-finance-curve-window="">
          <span>
            {t("financeReturns.panel.curve.window", {
              range: t("financeReturns.panel.window.range", { from: fmt.day(window.fromDay), to: fmt.day(window.throughDay) }),
            })}
          </span>
          {startDay ? <span data-finance-curve-start="">{t("financeReturns.panel.curve.start", { day: fmt.day(startDay) })}</span> : null}
        </div>
      ) : null}
      <div role="img" aria-label={label} className="h-56 border-b border-border px-2 pt-5" data-finance-curve-chart="">
        {/*
          Review 2 #15: the 1,00 $ line and the bars are measured against one box. The outer box keeps the label headroom
          (pt-5); this inner box is the scale, so the line's `bottom: X%` and a bar's `height: X%` share its height.
        */}
        <div className="relative h-full" data-finance-chart-scale="">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 border-t-2 border-dashed border-muted-foreground"
            style={{ bottom: `${targetPercent}%` }}
            data-finance-curve-line=""
          />
          <div aria-hidden="true" className="flex h-full items-end gap-3">
            {bars.map((bar) => (
              <div key={bar.ageDays} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" data-finance-curve-bar={bar.ageDays}>
                <span className="text-xs font-semibold tabular-nums text-foreground">{bar.ratio === null ? "—" : fmt.ratio(bar.ratio)}</span>
                <span
                  className={cn("w-full max-w-14 rounded-t", bar.back ? "status-fill" : "bg-muted-foreground")}
                  style={{ height: `${bar.heightPercent}%`, ...(bar.back ? financeToneStyle("ok") : {}) }}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flex gap-3 px-2">
        {bars.map((bar, index) => {
          const days = barDaysText(index);
          return (
            <span key={bar.ageDays} className="flex min-w-0 flex-1 flex-col items-center gap-0.5 text-center text-xs text-muted-foreground">
              <span>{t("financeReturns.curve.age", { days: bar.ageDays })}</span>
              {days ? (
                <span className="leading-tight text-muted-foreground" data-finance-curve-bar-days={bar.ageDays}>
                  {days}
                </span>
              ) : null}
            </span>
          );
        })}
      </div>
      {dated ? <p className="text-xs text-muted-foreground">{t("financeReturns.panel.curve.ageHint")}</p> : null}
      <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-curve-note={note.kind}>
        {noteText}
        {incomplete ? ` ${t("financeReturns.curve.incomplete")}` : ""}
      </p>
    </section>
  );
}
