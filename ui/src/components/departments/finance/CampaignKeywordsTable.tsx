import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatMoneyCents, type BusinessCampaignKeywordsView } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useOverviewFormat } from "./overview-format";

/** An amount in the report's currency: the finance format for USD, else the number with its currency code. */
function keywordMoney(cents: string | null, currency: string | undefined, locale: "tr" | "en"): string {
  if (cents === null) return "—";
  if (!currency || currency === "USD") return formatMoneyCents(cents, { locale, decimals: 2 });
  const value = Number.parseFloat(cents) / 100;
  return `${new Intl.NumberFormat(locale === "tr" ? "tr-TR" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} ${currency}`;
}

/**
 * Fork (finance campaign panel, owner 2026-12-03 "kelime bazlı o kampanyanın ne kadar başarılı olduğunu"): the
 * campaign's Apple Ads keywords over the panel's window, by spend: spend, impressions, taps, installs, cost per install,
 * conversion and share. Until the app's device kit sends keywords the tab says so instead of showing an empty table.
 */
export function CampaignKeywordsTable({
  companyId,
  campaignId,
  window,
}: {
  companyId: string;
  campaignId: string;
  window: { from: string; to: string } | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const query = useQuery({
    queryKey: queryKeys.businessFinance.campaignKeywords(companyId, campaignId, window),
    queryFn: () => businessFinanceApi.campaignKeywords(companyId, campaignId, window),
  });
  const view: BusinessCampaignKeywordsView | undefined = query.data;
  const currency = view?.currencies[0];
  const head = "px-3 py-2 font-medium";

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-campaign-keywords="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.panel.keywords.title")}
        </h3>
        {view?.lastDay ? (
          <span className="text-xs text-muted-foreground">{t("financeReturns.panel.keywords.lastDay", { day: fmt.day(view.lastDay) })}</span>
        ) : null}
      </div>
      {query.isLoading && !view ? (
        <p role="status" className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.panel.keywords.loading")}</p>
      ) : !view ? (
        <div className="flex flex-wrap items-center gap-2">
          <ErrorNote>{t("financeReturns.panel.keywords.loadError", { reason: financeErrorText(query.error, t) })}</ErrorNote>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t("finance.common.retry")}
          </Button>
        </div>
      ) : view.lastDay === null ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-border px-5 py-4" data-finance-keywords-empty="no-data">
          <span className="text-sm font-semibold text-foreground">{t("financeReturns.panel.keywords.noData")}</span>
          <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeReturns.panel.keywords.noDataHint")}</span>
        </div>
      ) : view.rows.length === 0 ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-keywords-empty="window">
          {t("financeReturns.panel.keywords.emptyWindow", { day: fmt.day(view.lastDay) })}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-180 border-collapse text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <th scope="col" className={head}>{t("financeReturns.panel.keywords.keyword")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.spend")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.share")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.impressions")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.taps")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.installs")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.conversion")}</th>
                  <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.keywords.cpi")}</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={row.keywordId} className="border-t border-border align-top" data-finance-keyword={row.keywordId}>
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">{row.keyword}</span>
                        <span className="text-xs text-muted-foreground">
                          {[
                            row.adGroupName ?? row.adGroupId,
                            row.matchType ? t(`financeReturns.panel.keywords.matchTypes.${row.matchType}`, { defaultValue: row.matchType }) : null,
                            row.countries.length > 0 ? row.countries.join(", ") : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </th>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{keywordMoney(row.spendCents, currency, fmt.locale)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{row.spendSharePercent === null ? "—" : `${row.spendSharePercent.replace(".", fmt.locale === "tr" ? "," : ".")}%`}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{row.impressions === null ? "—" : fmt.count(row.impressions)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.count(row.taps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.count(row.installs)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{row.conversionPercent === null ? "—" : `${row.conversionPercent.replace(".", fmt.locale === "tr" ? "," : ".")}%`}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground">{keywordMoney(row.costPerInstallCents, currency, fmt.locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <span className="text-xs text-muted-foreground">
            {currency && currency !== "USD" ? `${t("financeReturns.panel.keywords.currencyNote", { currency })} ` : ""}
            {t("financeReturns.panel.keywords.noRevenue")}
          </span>
        </>
      )}
    </section>
  );
}
