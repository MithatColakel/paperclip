import { useId, useState } from "react";
import type { BusinessSixMonthsPoint } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { useOverviewFormat } from "./overview-format";
import { sixMonthsBars, type SixMonthsBar } from "./overview-model";

/**
 * Fork (finance): "Son 6 ay" of Genel bakış (doc §4.1.2, draft FinansGenel). Income and expense bars of the month and
 * the five before it on one scale, the profit printed on top in thousands of dollars, and the picked month's figures
 * below. No chart library (doc §11.3): each month is a button whose label carries its figures (the text alternative),
 * the bars are decoration. A month still running reads "(ilk 27 gün)".
 */
export function SixMonthsChart({ points }: { points: readonly BusinessSixMonthsPoint[] }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const bars = sixMonthsBars(points);
  const [picked, setPicked] = useState<string | null>(null);
  const selected: SixMonthsBar | undefined = bars.find((bar) => bar.month === picked) ?? bars[bars.length - 1];

  const monthTitle = (bar: SixMonthsBar) =>
    bar.partial && bar.throughDay
      ? t("financeOverview.sixMonths.partialMonth", { month: fmt.month(bar.month), count: Number(bar.throughDay.slice(8, 10)) })
      : fmt.month(bar.month);
  const figures = (bar: SixMonthsBar) => ({
    income: fmt.thousands(bar.incomeCents),
    expense: fmt.thousands(bar.expenseCents),
    profit: fmt.thousands(bar.profitCents),
  });

  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="six-months"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeOverview.sixMonths.title")}
        </h2>
        <span aria-hidden="true" className="inline-flex items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-foreground" />
            {t("financeOverview.sixMonths.income")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-muted-foreground" />
            {t("financeOverview.sixMonths.expense")}
          </span>
          <span className="font-semibold text-foreground">{t("financeOverview.sixMonths.profitOnTop")}</span>
        </span>
      </div>
      {bars.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeOverview.sixMonths.empty")}</p>
      ) : (
        <>
          <div role="group" aria-label={t("financeOverview.sixMonths.chartLabel")} className="flex items-end gap-1.5 border-b border-border">
            {bars.map((bar) => {
              const active = bar.month === selected?.month;
              return (
                <button
                  key={bar.month}
                  type="button"
                  data-finance-month={bar.month}
                  aria-pressed={active}
                  aria-label={t("financeOverview.sixMonths.monthLabel", { month: monthTitle(bar), ...figures(bar) })}
                  onClick={() => setPicked(bar.month)}
                  className={cn(
                    "flex min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-t-md pt-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "bg-muted" : "hover:bg-muted/50",
                  )}
                >
                  <span aria-hidden="true" className="text-xs font-semibold text-foreground tabular-nums">
                    {fmt.thousands(bar.profitCents)}
                  </span>
                  <span aria-hidden="true" className="flex h-36 items-end gap-0.5">
                    <span className="w-3.5 rounded-t-sm bg-foreground" style={{ height: `${bar.incomeHeight}%` }} />
                    <span className="w-3.5 rounded-t-sm bg-muted-foreground" style={{ height: `${bar.expenseHeight}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
          <div aria-hidden="true" className="flex gap-1.5">
            {bars.map((bar) => (
              <span
                key={bar.month}
                className={cn(
                  "min-w-0 flex-1 text-center text-xs text-muted-foreground",
                  bar.month === selected?.month && "font-semibold text-foreground",
                )}
              >
                {fmt.monthShort(bar.month)}
              </span>
            ))}
          </div>
          {selected ? (
            <div role="status" data-finance-month-detail="" className="flex flex-col gap-0.5 rounded-lg bg-muted/50 px-3 py-2.5 text-(length:--text-compact)">
              <span className="font-semibold text-foreground">{monthTitle(selected)}</span>
              <span className="text-muted-foreground">{t("financeOverview.sixMonths.detail", figures(selected))}</span>
            </div>
          ) : null}
          <span className="text-xs text-muted-foreground">{t("financeOverview.sixMonths.footnote")}</span>
        </>
      )}
    </section>
  );
}
