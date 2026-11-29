import { useId, useState } from "react";
import { formatMoneyCents, type BusinessCampaignMoney } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { useFinanceFormat } from "./finance-format";
import { financeToneStyle } from "./finance-model";
import { campaignRevenueChart, type CampaignRevenueMode } from "./money-tabs-model";

/** Past two weeks of days the bars get narrow: no figure on each bar and a day label every week. */
const DENSE_FROM_DAYS = 14;
const DENSE_LABEL_EVERY = 7;

/**
 * Fork (finance, phase 2): "Gelir: gün gün" of a campaign's "Para" tab (doc §4.9, draft FinansKampanya). One bar per day
 * the server sends; a day not measured yet reads "bekleniyor" with a dashed outline. "Toplam gelir" draws the day's
 * revenue with the baseline (the average of the 7 days before the start) as a dashed line; "Ek gelir (tahmini)" draws
 * revenue minus the baseline, only when a baseline exists. No chart library (§11.3): the bars are decoration of a box
 * with `role="img"` whose label lists every day.
 */
export function CampaignRevenueChart({ money }: { money: Pick<BusinessCampaignMoney, "revenue" | "startDate"> }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const [picked, setPicked] = useState<CampaignRevenueMode>("total");
  const chart = campaignRevenueChart(money, picked);
  const dense = chart.bars.length > DENSE_FROM_DAYS;
  const mode: CampaignRevenueMode = picked === "extra" && chart.extraAvailable ? "extra" : "total";
  const signed = (cents: string) => formatMoneyCents(cents, { locale: fmt.locale, sign: mode === "extra" ? "always" : "auto" });
  const baseline = money.revenue.baselinePerDayCents;

  const dayText = (bar: (typeof chart.bars)[number]) =>
    bar.pending
      ? t("financeTabs.campaign.chart.dayPending", { day: fmt.day(bar.day) })
      : t("financeTabs.campaign.chart.dayValue", { day: fmt.day(bar.day), amount: signed(bar.cents ?? "0") });
  const label = chart.bars.length > 0 ? chart.bars.map(dayText).join("; ") : t("financeTabs.campaign.chart.empty");

  // A list cut to the most recent days (§6.4: at most 92 a read) is summed as shown; otherwise the campaign's totals.
  let note: string;
  if (chart.measuredDays === 0) note = t("financeTabs.campaign.chart.noRevenue");
  else if (mode === "extra") {
    note = t("financeTabs.campaign.chart.noteExtra", {
      count: chart.measuredDays,
      amount: fmt.money(chart.truncated ? chart.shownCents : money.revenue.extraCents ?? chart.shownCents),
    });
  } else {
    note = t(baseline ? "financeTabs.campaign.chart.noteTotal" : "financeTabs.campaign.chart.noteTotalNoBaseline", {
      count: chart.measuredDays,
      amount: fmt.money(chart.truncated ? chart.shownCents : money.revenue.totalCents),
    });
  }

  return (
    <section aria-labelledby={titleId} data-finance-block="campaign-revenue" className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeTabs.campaign.chart.title")}
        </h2>
        {chart.extraAvailable ? (
          <div role="group" aria-label={t("financeTabs.campaign.chart.modes")} className="flex gap-0.5 rounded-lg bg-muted p-0.5">
            {(["total", "extra"] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={mode === key}
                data-finance-revenue-mode={key}
                onClick={() => setPicked(key)}
                className={cn(
                  "min-h-8 rounded-md px-3 text-(length:--text-compact) font-medium text-foreground",
                  mode === key ? "bg-background shadow-sm" : "hover:bg-background/60",
                )}
              >
                {t(`financeTabs.campaign.chart.mode.${key}`)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {chart.bars.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeTabs.campaign.chart.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <div className={cn("flex min-w-max flex-col gap-1", !dense && "sm:min-w-0")}>
            <div role="img" aria-label={label} className="h-56 border-b border-border px-2 pt-5" data-finance-revenue-chart="">
              {/*
                Review 2 #15: the baseline and the bars are measured against one box. The outer box keeps the label
                headroom (pt-5); this inner box is the scale, so `bottom: X%` and a bar's `height: X%` share its height.
              */}
              <div className="relative h-full" data-finance-chart-scale="">
                {chart.baselineHeight !== null ? (
                  <span
                    aria-hidden="true"
                    data-finance-baseline=""
                    className="absolute inset-x-0 border-t-2 border-dashed border-muted-foreground"
                    style={{ bottom: `${chart.baselineHeight}%` }}
                  />
                ) : null}
                <div aria-hidden="true" className={cn("flex h-full items-end", dense ? "gap-1" : "gap-3")}>
                  {chart.bars.map((bar) => (
                    <div
                      key={bar.day}
                      data-finance-revenue-day={bar.day}
                      className={cn(
                        "flex h-full min-w-0 flex-col items-center justify-end gap-1",
                        dense ? "w-4" : "w-10 sm:w-auto sm:flex-1",
                      )}
                    >
                      {/* A long campaign's bars are too narrow for their figures; the box's label still lists every day. */}
                      {dense ? null : (
                        <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-muted-foreground">
                          {bar.pending ? t("financeTabs.campaign.chart.pending") : signed(bar.cents ?? "0")}
                        </span>
                      )}
                      {bar.pending ? (
                        <span className="h-9 w-full max-w-16 rounded-t-sm border border-dashed border-muted-foreground" />
                      ) : (
                        <span
                          className={cn("w-full max-w-16 rounded-t-sm", mode === "extra" ? "status-fill" : "bg-foreground")}
                          style={{
                            height: `${Math.max(bar.height, bar.negative ? 0 : 1)}%`,
                            ...(mode === "extra" ? financeToneStyle("ok") : {}),
                          }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div aria-hidden="true" className={cn("flex px-2", dense ? "gap-1" : "gap-3")}>
              {chart.bars.map((bar, index) => (
                <span
                  key={bar.day}
                  className={cn(
                    "min-w-0 text-center text-xs text-muted-foreground",
                    dense ? "w-4 overflow-visible whitespace-nowrap" : "w-10 sm:w-auto sm:flex-1",
                  )}
                >
                  {dense && index % DENSE_LABEL_EVERY !== 0 ? null : fmt.day(bar.day)}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      {chart.truncated && chart.bars.length > 0 ? (
        <p className="text-xs text-muted-foreground" data-finance-chart-truncated="">
          {t("financeTabs.campaign.chart.truncated", { from: fmt.day(chart.bars[0].day) })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-chart-note="">
          {note}
        </span>
        {mode === "total" && baseline ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-muted-foreground" />
            {t("financeTabs.campaign.chart.baseline", { amount: fmt.money(baseline) })}
          </span>
        ) : null}
      </div>
    </section>
  );
}
