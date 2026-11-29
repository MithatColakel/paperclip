import { useId } from "react";
import type { BusinessCashView } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { cashNextInflowDay, cashWeekChart, type CashWeekBar } from "./cash-model";
import { cashDay } from "./cash-text";
import { financeToneIconColor, financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";

const LOW_LINE_COLOR = { borderColor: financeToneIconColor("warn") };

function LowLine({ height, from }: { height: number; from: "bottom" | "top" }) {
  return (
    <span
      aria-hidden="true"
      data-finance-cash-low-line={from}
      className="absolute inset-x-0 border-t-2 border-dashed"
      style={from === "bottom" ? { ...LOW_LINE_COLOR, bottom: `${height}%` } : { ...LOW_LINE_COLOR, top: `${height}%` }}
    />
  );
}

function Bar({ bar, half }: { bar: CashWeekBar; half: "up" | "down" }) {
  return (
    <span
      className={cn("w-full", half === "up" ? "rounded-t bg-foreground" : "status-fill rounded-b")}
      style={half === "up" ? { height: `${bar.height}%` } : { height: `${bar.height}%`, ...financeToneStyle("danger") }}
    />
  );
}

/**
 * Fork (finance, phase 3): "Her haftanın sonunda bakiye" (draft FinansKasa): the balance at the end of days 7, 14, 21
 * and the month's last day, and the low point as a dashed line, on one scale. No chart library (doc §11.3): a box with
 * `role="img"` whose label carries every value; the bars are decoration. A balance below zero hangs down from a middle
 * zero line in the danger tone.
 */
export function CashWeeksChart({ view, scenarioLabel }: { view: Pick<BusinessCashView, "weeks" | "lowPoint" | "inflows">; scenarioLabel: string }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const chart = cashWeekChart(view);
  const next = cashNextInflowDay(view, chart.low.day);
  const lowValues = { day: cashDay(chart.low.day, fmt), amount: fmt.money(chart.low.balanceCents) };
  const lowText = [
    next ? t("financeCash.weeks.lowNext", { ...lowValues, next: cashDay(next, fmt) }) : t("financeCash.weeks.low", lowValues),
    ...(chart.low.negative ? [t("financeCash.weeks.negative")] : []),
  ].join(" ");
  const weekName = (index: number) => t("financeCash.weeks.week", { n: index + 1 });
  const label = t("financeCash.weeks.chartLabel", {
    scenario: scenarioLabel,
    values: chart.bars
      .map((bar, index) => t("financeCash.weeks.chartValue", { week: weekName(index), day: fmt.day(bar.endDay), amount: fmt.money(bar.balanceCents) }))
      .join("; "),
    low: lowText,
  });
  const value = (bar: CashWeekBar) => <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-foreground">{fmt.money(bar.balanceCents)}</span>;

  return (
    <section aria-labelledby={titleId} data-finance-cash-weeks="" className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-col gap-0.5">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeCash.weeks.title")}
        </h3>
        <span className="text-xs text-muted-foreground">{scenarioLabel}</span>
      </div>
      {chart.bars.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeCash.weeks.none")}</p>
      ) : (
        <>
          <div role="img" aria-label={label} data-finance-cash-chart={chart.split ? "split" : "up"} className="flex flex-col">
            {chart.split ? (
              <>
                <div className="relative border-b border-border">
                  <div className="flex items-end gap-3 px-2">
                    {chart.bars.map((bar) => (
                      <div key={bar.endDay} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" data-finance-cash-week={bar.endDay}>
                        {bar.negative ? null : value(bar)}
                        <span className="flex h-24 w-full max-w-14 items-end">{bar.negative ? null : <Bar bar={bar} half="up" />}</span>
                      </div>
                    ))}
                  </div>
                  {chart.low.negative ? null : (
                    <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-24">
                      <LowLine height={chart.low.height} from="bottom" />
                    </span>
                  )}
                </div>
                <div className="relative">
                  <div className="flex items-start gap-3 px-2">
                    {chart.bars.map((bar) => (
                      <div key={bar.endDay} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                        <span className="flex h-24 w-full max-w-14 items-start">{bar.negative ? <Bar bar={bar} half="down" /> : null}</span>
                        {bar.negative ? value(bar) : null}
                      </div>
                    ))}
                  </div>
                  {chart.low.negative ? (
                    <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24">
                      <LowLine height={chart.low.height} from="top" />
                    </span>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="relative border-b border-border">
                <div className="flex items-end gap-3 px-2">
                  {chart.bars.map((bar) => (
                    <div key={bar.endDay} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" data-finance-cash-week={bar.endDay}>
                      {value(bar)}
                      <span className="flex h-40 w-full max-w-14 items-end">
                        <Bar bar={bar} half="up" />
                      </span>
                    </div>
                  ))}
                </div>
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-40">
                  <LowLine height={chart.low.height} from="bottom" />
                </span>
              </div>
            )}
          </div>
          <div aria-hidden="true" className="flex gap-3 px-2">
            {chart.bars.map((bar, index) => (
              <span key={bar.endDay} className="min-w-0 flex-1 text-center text-xs text-muted-foreground">
                {weekName(index)}
              </span>
            ))}
          </div>
        </>
      )}
      <p className="flex items-start gap-2 text-(length:--text-compact) leading-relaxed text-foreground">
        <span aria-hidden="true" className="mt-2.5 w-4.5 shrink-0 border-t-2 border-dashed" style={LOW_LINE_COLOR} />
        <span data-finance-cash-low={chart.low.negative ? "negative" : "positive"} style={chart.low.negative ? { color: financeToneIconColor("danger") } : undefined}>
          {lowText}
        </span>
      </p>
    </section>
  );
}
