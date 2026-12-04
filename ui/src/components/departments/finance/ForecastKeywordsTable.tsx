import { useId } from "react";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { keywordPaidShare, keywordSpendMissing, keywordlessShare, type ForecastView } from "./forecast-model";
import { ForecastDecisionPill } from "./ForecastBits";
import { useOverviewFormat } from "./overview-format";

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (plan §6 "Anahtar kelimeler", doc §4.12 "Keywords"): Adapty's keywords of the last
 * four complete weeks: installs, trials, paid, trial → paid, trials that ended with a billing problem, the value per
 * install at 7 and 30 days and the 1-year value it points to (an estimate), the ceiling CPI for the target; the CPI and the
 * model's decision once the ad channel sends the keyword's spend (device kit 1.3.0, said while none does). The totals say
 * how many installs came without a keyword (automatic matching or organic).
 */
export function ForecastKeywordsTable({ view }: { view: ForecastView }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const head = "px-3 py-2.5 font-medium";
  const right = cn(head, "text-right");
  const totals = view.keywordTotals;
  const keywordless = keywordlessShare(totals);
  const campaignName = (id: string | null) => (id ? (view.campaigns.find((campaign) => campaign.campaignId === id)?.name ?? null) : null);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-forecast-keywords="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeForecast.keywords.title")}
        </h2>
        {totals.weeks > 0 ? (
          <span className="text-xs text-muted-foreground">{t("financeForecast.keywords.weeks", { count: totals.weeks })}</span>
        ) : null}
      </div>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeForecast.keywords.sub")}</span>
      {view.keywords.length === 0 ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-border px-5 py-4" data-finance-forecast-keywords-empty="">
          <span className="text-sm font-semibold text-foreground">{t("financeForecast.keywords.emptyTitle")}</span>
          <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeForecast.keywords.emptyText")}</span>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-280 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-2.5 font-medium">{t("financeForecast.keywords.keyword")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.installs")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.trials")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.paid")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.paidShare")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.billingExits")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.value")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.ceilingCpi")}</th>
                <th scope="col" className={right}>{t("financeForecast.keywords.cpi")}</th>
                <th scope="col" className={head}>{t("financeForecast.keywords.decision")}</th>
              </tr>
            </thead>
            <tbody>
              {view.keywords.map((keyword) => {
                const paidShare = keywordPaidShare(keyword);
                const campaign = campaignName(keyword.campaignId);
                return (
                  <tr key={keyword.keywordId} className="border-t border-border align-top" data-finance-forecast-keyword={keyword.keywordId}>
                    <th scope="row" className="px-4 py-2.5 text-left font-normal">
                      <span className="flex min-w-40 flex-col gap-0.5">
                        {keyword.keyword ? (
                          <span className="font-medium text-foreground">{keyword.keyword}</span>
                        ) : (
                          <span className="font-mono text-(length:--text-compact) text-foreground" data-finance-forecast-keyword-id="">
                            {keyword.keywordId}
                          </span>
                        )}
                        {campaign ? <span className="text-xs text-muted-foreground">{campaign}</span> : null}
                      </span>
                    </th>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.count(keyword.installs)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.count(keyword.trials)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.count(keyword.paid)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground" data-finance-forecast-paid-share="">
                      {fmt.percent(paidShare)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.count(keyword.trialBillingExits)}</td>
                    <td className="px-3 py-2.5 text-right" data-finance-forecast-keyword-value="">
                      <span className="flex flex-col items-end gap-0.5 text-(length:--text-compact) tabular-nums text-foreground">
                        <span>{t("financeForecast.keywords.valueAt", { day: 7, value: fmt.money(keyword.value7PerInstallCents, 2) })}</span>
                        <span>{t("financeForecast.keywords.valueAt", { day: 30, value: fmt.money(keyword.value30PerInstallCents, 2) })}</span>
                        <span className="font-semibold">{t("financeForecast.keywords.value365", { value: fmt.money(keyword.value365PerInstallCents, 2) })}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground" data-finance-forecast-keyword-ceiling="">
                      {fmt.money(keyword.ceilingCpiCents, 2)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground" data-finance-forecast-keyword-cpi="">
                      {keyword.spendCents !== null ? fmt.money(keyword.costPerInstallCents, 2) : "—"}
                    </td>
                    <td className="px-3 py-2.5">
                      {keyword.forecast ? <ForecastDecisionPill decision={keyword.forecast.decision} /> : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {keywordless !== null ? (
        <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-forecast-keywordless="">
          {t("financeForecast.keywords.keywordless", { percent: fmt.percent(keywordless), installs: fmt.count(totals.withoutKeyword) })}
        </p>
      ) : null}
      {view.keywords.length > 0 && keywordSpendMissing(view.keywords) ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-forecast-keyword-spend-note="">
          {t("financeForecast.keywords.spendNote")}
        </p>
      ) : null}
    </section>
  );
}
