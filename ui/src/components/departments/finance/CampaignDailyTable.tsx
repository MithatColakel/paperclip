import { useId } from "react";
import { sumCents, type BusinessReturnDetail } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { useOverviewFormat } from "./overview-format";

/**
 * Fork (finance campaign panel, owner 2026-12-03): the window's days, newest first: the campaign's ad spend (the
 * ledger), taps and installs (the device's counts), with a total row. Days without any of them are not listed.
 */
export function CampaignDailyTable({ daily }: { daily: NonNullable<BusinessReturnDetail["daily"]> }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const head = "px-3 py-2 font-medium";
  const totals = {
    spend: sumCents(daily.map((day) => day.spendCents)),
    taps: daily.reduce((sum, day) => sum + day.taps, 0),
    installs: daily.reduce((sum, day) => sum + day.installs, 0),
  };
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-campaign-daily="">
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeReturns.panel.daily.title")}
      </h3>
      {daily.length === 0 ? (
        <p className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.panel.daily.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
                <th scope="col" className={head}>{t("financeReturns.panel.daily.day")}</th>
                <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.daily.spend")}</th>
                <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.daily.taps")}</th>
                <th scope="col" className={`${head} text-right`}>{t("financeReturns.panel.daily.installs")}</th>
              </tr>
            </thead>
            <tbody>
              {daily.map((day) => (
                <tr key={day.day} className="border-t border-border" data-finance-campaign-day={day.day}>
                  <th scope="row" className="px-3 py-2 text-left font-normal text-foreground">{fmt.day(day.day)}</th>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.money(day.spendCents, 2)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.count(day.taps)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.count(day.installs)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border bg-muted/30 font-medium">
                <th scope="row" className="px-3 py-2 text-left text-foreground">{t("financeReturns.panel.daily.total")}</th>
                <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.money(totals.spend, 2)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.count(totals.taps)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-foreground">{fmt.count(totals.installs)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
