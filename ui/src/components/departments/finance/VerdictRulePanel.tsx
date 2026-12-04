import { useId } from "react";
import { BUSINESS_VERDICTS, type BusinessReturnsView } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { financeTabPath } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import { ReturnsVerdictPill } from "./ReturnsBits";
import { firstVerdictAge } from "./returns-model";

/**
 * Fork (finance, phase 2): "Hüküm nasıl veriliyor?" (draft FinansGetiri "Hüküm nasıl verilir?", doc §4.5). The verdict
 * rule with the company's own thresholds (`GET /returns` `rule`): the owner's rule of plan §11 item 3 (60 days; 1,00 $
 * and up Kârlı, 0,80–1,00 $ Sınırda, below Zararda; younger than 30 days or under 200 $ of spend Erken), and, confirmed
 * by the owner on 2026-11-28, a campaign stays Erken until its measurement-age value exists, so the first verdict comes at
 * day 60 and nothing is projected between day 30 and day 59. The basis sentence follows the income basis; the settings
 * link shows for owners only (§11.4 #48). The draft's job titles are dropped. Fork (finance, phase 3): the draft's
 * "60 günden sonrası" link ends the note once the long-term page ships (`longTermHref`, from `features.longTerm`).
 */
export function VerdictRulePanel({
  view,
  owner,
  stopCards = true,
  longTermHref = null,
  forecastHref = null,
}: {
  view: Pick<BusinessReturnsView, "rule" | "basis">;
  owner: boolean;
  /** Review 2 #18: while stop cards are off in Ayarlar, the Zararda rule does not offer one. */
  stopCards?: boolean;
  /** Fork (finance, phase 3): "60 günden sonrası" (`/finance/returns/long-term`); null while the page has not shipped. */
  longTermHref?: string | null;
  /** Fork (finance) plan 2026-12-04 Faz 3: "1 yıllık tahmin" (`/finance/returns/forecast`), next to "60 günden sonrası". */
  forecastHref?: string | null;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const { rule } = view;
  const values = {
    days: rule.verdictDays,
    profitable: fmt.ratio(rule.profitableMin),
    borderline: fmt.ratio(rule.borderlineMin),
    early: rule.earlyAgeDays,
    spend: fmt.money(rule.earlySpendMinCents),
    first: firstVerdictAge(rule),
  };
  const settingsPath = owner ? financeTabPath("settings") : null;

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 px-5 py-4" data-finance-verdict-rule="">
      <h2 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeReturns.rule.title")}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {BUSINESS_VERDICTS.map((verdict) => (
          <li key={verdict} className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-3.5 py-3" data-finance-rule={verdict}>
            <ReturnsVerdictPill verdict={verdict} className="self-start" />
            <span className="text-(length:--text-compact) leading-relaxed text-foreground">
              {t(verdict === "losing" && !stopCards ? "financeReturns.rule.losingCardsOff" : `financeReturns.rule.${verdict}`, values)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-(length:--text-compact) leading-relaxed text-foreground" data-finance-rule-note="">
        {[
          t("financeReturns.rule.campaignOnly"),
          t("financeReturns.rule.totalMethod"),
          view.basis === "gross" ? t("financeReturns.rule.basisGross") : t("financeReturns.rule.basisNet"),
          t("financeReturns.rule.brand"),
          t("financeReturns.rule.areaTarget"),
        ].join(" ")}
        {settingsPath ? (
          <>
            {" "}
            <Link to={settingsPath} className="font-medium text-foreground underline underline-offset-4">
              {t("financeReturns.rule.settings")}
            </Link>
          </>
        ) : null}
        {longTermHref ? (
          <>
            {" "}
            <Link to={longTermHref} className="font-medium text-foreground underline underline-offset-4" data-finance-long-term-link="">
              {t("financeLongTerm.link")}
            </Link>
          </>
        ) : null}
        {forecastHref ? (
          <>
            {" "}
            <Link to={forecastHref} className="font-medium text-foreground underline underline-offset-4" data-finance-forecast-page-link="">
              {t("financeForecast.link")}
            </Link>
          </>
        ) : null}
      </p>
    </section>
  );
}
