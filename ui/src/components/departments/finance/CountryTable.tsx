import { useId } from "react";
import type { BusinessReturnDetail } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { useOverviewFormat } from "./overview-format";
import { ReturnsVerdictPill } from "./ReturnsBits";
import { countriesHaveReturns, countryName } from "./returns-model";

/**
 * Fork (finance, phase 2): "Ülke ülke" (draft FinansGetiri, doc §6.4): the campaign's spend, taps and installs per
 * country. Paid subscribers, the 60-day value and the verdict per country need a cohort pull per campaign and country
 * (`cohortCountrySplit`, off by default, §13.3 item 13), so they read "—" with a note until the server sends them.
 */
export function CountryTable({ countries }: { countries: BusinessReturnDetail["countries"] }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const measured = countriesHaveReturns(countries);
  const cell = "px-3 py-2.5 text-right tabular-nums text-foreground";

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-countries="">
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeReturns.countries.title")}
      </h3>
      {countries.length === 0 ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-countries-empty="">
          {t("financeReturns.countries.empty")}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-150 border-collapse text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                  <th scope="col" className="px-4 py-2 font-medium">{t("financeReturns.countries.country")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.countries.spend")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.countries.taps")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.countries.installs")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.countries.paid")}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeReturns.countries.ratio60")}</th>
                  <th scope="col" className="px-3 py-2 font-medium">{t("financeReturns.countries.verdict")}</th>
                </tr>
              </thead>
              <tbody>
                {countries.map((country) => (
                  <tr key={country.country} className="border-t border-border" data-finance-country={country.country}>
                    <th scope="row" className="px-4 py-2.5 text-left font-normal text-foreground">
                      {countryName(country.country, fmt.locale)}
                    </th>
                    <td className={cell}>{fmt.money(country.spendCents)}</td>
                    <td className={cell}>{fmt.count(country.taps)}</td>
                    <td className={cell}>{fmt.count(country.installs)}</td>
                    <td className={cell}>{country.paidSubscribers === null ? "—" : fmt.count(country.paidSubscribers)}</td>
                    <td className={`${cell} font-semibold`}>{fmt.ratio(country.ratio60)}</td>
                    <td className="px-3 py-2.5">{country.verdict ? <ReturnsVerdictPill verdict={country.verdict} /> : <span className="text-muted-foreground">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!measured ? (
            <p className="text-xs leading-snug text-muted-foreground" data-finance-countries-note="">
              {t("financeReturns.countries.notSplit")}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
