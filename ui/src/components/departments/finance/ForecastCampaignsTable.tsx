import { useId } from "react";
import { ChartLine } from "lucide-react";
import { compareCents, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { EmptyState } from "../../EmptyState";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { financeToneIconColor } from "./finance-model";
import { forecastHistoryPoints, trialBillingShare, type ForecastCampaign, type ForecastView } from "./forecast-model";
import { ForecastDecisionPill, probabilityText, roasRangeText, roasText } from "./ForecastBits";
import { useOverviewFormat, type OverviewFormat } from "./overview-format";
import { returnsHref } from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "Örnek uygulama A · AE, SA": the product (or that the viewer may not read it) and the campaign's countries. */
export function forecastCampaignSub(campaign: Pick<ForecastCampaign, "projectId" | "countries">, products: ForecastView["products"], t: Translate): string {
  const product = campaign.projectId ? products.find((entry) => entry.projectId === campaign.projectId) : undefined;
  const productText = product ? (product.name ?? t("financeReturns.product.hidden")) : null;
  return [productText, campaign.countries.length > 0 ? campaign.countries.join(", ") : null].filter(Boolean).join(" · ");
}

/** "Son haftalar: %118 → %121 → %124" from the weekly snapshots, oldest first; null while there are none. */
export function forecastHistoryText(campaign: Pick<ForecastCampaign, "history">, fmt: OverviewFormat, t: Translate): string | null {
  const points = forecastHistoryPoints(campaign.history);
  if (points.length === 0) return null;
  return t("financeForecast.campaigns.history", { values: points.map((ratio) => roasText(fmt, ratio)).join(" → ") });
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (plan §6 "Getiri › kampanya tablosu"): every ad campaign with spend in the last
 * 30 days and its 1-year forecast, in the server's order (by spend): spend, CPI, the measured 7- and 30-day ROAS, the
 * expected 1-year ROAS with its 80 % range, the chance of breaking even, the break-even day, the ceiling bid (CPT), the
 * expected profit of the last 30 days' spend and the model's decision with its confidence; under the name the weekly
 * forecasts kept so far ("Son haftalar") and the share of trials that ended with a billing problem. A campaign whose
 * product has no model yet says so. Each name opens the campaign on Getiri.
 */
export function ForecastCampaignsTable({ view, month }: { view: ForecastView; month: BusinessMonth | null }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const head = "px-3 py-2.5 font-medium";
  const right = cn(head, "text-right");

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-forecast-campaigns="">
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        {t("financeForecast.campaigns.title")}
      </h2>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeForecast.campaigns.sub")}</span>
      {view.campaigns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border" data-finance-forecast-campaigns-empty="">
          <EmptyState icon={ChartLine} title={t("financeForecast.campaigns.emptyTitle")} message={t("financeForecast.campaigns.emptyText")} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-300 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-2.5 font-medium">{t("financeForecast.campaigns.campaign")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.spend30")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.cpi")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.measured")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.roas365")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.probability")}</th>
                <th scope="col" className={head}>{t("financeForecast.campaigns.breakEven")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.ceilingCpt")}</th>
                <th scope="col" className={right}>{t("financeForecast.campaigns.profit")}</th>
                <th scope="col" className={head}>{t("financeForecast.campaigns.decision")}</th>
              </tr>
            </thead>
            <tbody>
              {view.campaigns.map((campaign) => {
                const forecast = campaign.forecast;
                const sub = forecastCampaignSub(campaign, view.products, t);
                const history = forecastHistoryText(campaign, fmt, t);
                const billing = trialBillingShare(campaign.billing);
                const range = forecast ? roasRangeText(fmt, t, forecast.roas365) : null;
                const profit = forecast?.expectedProfitCents ?? null;
                return (
                  <tr key={campaign.campaignId} className="border-t border-border align-top" data-finance-forecast-campaign={campaign.campaignId}>
                    <th scope="row" className="px-4 py-2.5 text-left font-normal">
                      <span className="flex min-w-52 flex-col gap-0.5">
                        <Link
                          to={returnsHref({ campaignId: campaign.campaignId, month })}
                          className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
                          aria-label={t("financeForecast.campaigns.open", { name: campaign.name })}
                        >
                          {campaign.name}
                        </Link>
                        {sub ? <span className="text-xs text-muted-foreground">{sub}</span> : null}
                        {history ? (
                          <span className="text-xs text-muted-foreground" data-finance-forecast-history="">
                            {history}
                          </span>
                        ) : null}
                        {billing !== null ? (
                          <span className="text-xs text-muted-foreground" data-finance-forecast-billing-share="">
                            {t("financeForecast.campaigns.billingShare", { percent: fmt.percent(billing) })}
                          </span>
                        ) : null}
                      </span>
                    </th>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">{fmt.money(campaign.spend30Cents)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground" data-finance-forecast-cpi="">
                      {fmt.money(forecast?.costPerInstallCents ?? null, 2)}
                    </td>
                    <td className="px-3 py-2.5 text-right" data-finance-forecast-measured="">
                      <span className="flex flex-col items-end gap-0.5 text-(length:--text-compact) tabular-nums text-foreground">
                        <span>{t("financeForecast.campaigns.roasAt", { day: 7, value: roasText(fmt, forecast?.roas7) })}</span>
                        <span>{t("financeForecast.campaigns.roasAt", { day: 30, value: roasText(fmt, forecast?.roas30) })}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right" data-finance-forecast-roas365="">
                      <span className="flex flex-col items-end gap-0.5">
                        <span className="font-semibold tabular-nums text-foreground">{roasText(fmt, forecast?.roas365.expected)}</span>
                        {range ? <span className="text-xs text-muted-foreground">{t("financeForecast.campaigns.range", { range })}</span> : null}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground" data-finance-forecast-probability="">
                      {probabilityText(fmt, forecast?.probabilityProfit)}
                    </td>
                    <td className="px-3 py-2.5 text-(length:--text-compact) text-foreground" data-finance-forecast-break-even="">
                      {!forecast
                        ? "—"
                        : forecast.breakEvenDay === null
                          ? t("financeForecast.breakEven.none")
                          : t("financeForecast.breakEven.day", { day: forecast.breakEvenDay })}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground" data-finance-forecast-ceiling-cpt="">
                      {fmt.money(forecast?.ceilingCptCents ?? null, 2)}
                    </td>
                    <td
                      className="px-3 py-2.5 text-right font-medium tabular-nums"
                      style={profit === null ? undefined : { color: financeToneIconColor(compareCents(profit, "0") < 0 ? "danger" : "ok") }}
                      data-finance-forecast-profit=""
                    >
                      {fmt.signedMoney(profit)}
                    </td>
                    <td className="px-3 py-2.5" data-finance-forecast-decision-cell="">
                      {forecast ? (
                        <span className="flex flex-col items-start gap-1">
                          <ForecastDecisionPill decision={forecast.decision} />
                          <span className="text-xs text-muted-foreground" data-finance-forecast-confidence={forecast.confidence}>
                            {t("financeForecast.confidence.label", { level: t(`financeForecast.confidence.${forecast.confidence}`) })}
                          </span>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground" data-finance-forecast-none="">
                          {t("financeForecast.campaigns.noForecast")}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
