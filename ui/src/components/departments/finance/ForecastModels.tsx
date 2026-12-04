import { useId } from "react";
import { Check } from "lucide-react";
import { BUSINESS_VERDICT_SAMPLE_MINIMUMS, formatRateValue, type BusinessRatio } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { forecastSettingsValues, trialBillingShare, type ForecastProduct, type ForecastView } from "./forecast-model";
import { segmentName } from "./ForecastBits";
import { useOverviewFormat, type OverviewFormat } from "./overview-format";

type Model = NonNullable<ForecastProduct["app"]>;

/** A multiplier: "×4,20" / "×4.20"; "—" for null. */
export function multiplierText(fmt: OverviewFormat, ratio: BusinessRatio | null | undefined): string {
  if (ratio === null || ratio === undefined) return "—";
  return `×${formatRateValue(ratio, { locale: fmt.locale, maxDecimals: 2 })}`;
}

function ModelRow({ model, fmt }: { model: Model; fmt: OverviewFormat }) {
  const { t } = useForkTranslation();
  const backtest = model.backtest;
  return (
    <tr className="border-t border-border align-top" data-finance-forecast-model={model.segment}>
      <th scope="row" className="px-4 py-2.5 text-left font-medium text-foreground">
        {segmentName(model.segment, fmt, t)}
      </th>
      <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{multiplierText(fmt, model.multipliers[7])}</td>
      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-foreground" data-finance-forecast-k30="">
        {multiplierText(fmt, model.multipliers[30])}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.money(model.value30PerInstallCents, 2)}</td>
      <td className="px-3 py-2.5" data-finance-forecast-backtest="">
        <span className="flex flex-col items-start gap-1">
          <span className="text-(length:--text-compact) tabular-nums text-foreground">
            {backtest.error30Percent === null
              ? t("financeForecast.models.backtestNone")
              : t("financeForecast.models.backtestError", { percent: fmt.percent(String(backtest.error30Percent)) })}
          </span>
          {backtest.accepted ? (
            <FinancePill tone="ok" data-finance-forecast-accepted="">
              {t("financeForecast.models.accepted")}
            </FinancePill>
          ) : null}
        </span>
      </td>
      <td className="px-3 py-2.5 text-right" data-finance-forecast-adapty="">
        <span className="flex flex-col items-end gap-0.5">
          <span className="tabular-nums text-foreground">{multiplierText(fmt, model.adaptyK30)}</span>
          {model.adaptyCohorts > 0 ? (
            <span className="text-xs text-muted-foreground">{t("financeForecast.models.cohorts", { count: model.adaptyCohorts })}</span>
          ) : null}
        </span>
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{fmt.count(model.multiplierCohorts)}</td>
    </tr>
  );
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (doc §4.12 "Models", "Annual plans"): each product's models, the whole app's and
 * each ad country's: the multipliers from day 7 and day 30 to a year, a new ad's starting value (value per install at 30
 * days of the newest cohorts), how far off the method was on old cohorts ("±%18", "isabet kabul edilebilir" when the
 * backtest is accepted), Adapty's own multiplier as a second opinion and the cohorts behind it; then the plan types (the
 * annual plans' share of the 30-day value and the weekly and monthly plans' multiplier).
 */
export function ForecastModels({ view }: { view: ForecastView }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const head = "px-3 py-2.5 font-medium";
  const right = cn(head, "text-right");
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3" data-finance-forecast-models="">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeForecast.models.title")}
        </h2>
        <span className="text-(length:--text-compact) text-muted-foreground">{t("financeForecast.models.sub")}</span>
      </div>
      {view.products.length === 0 ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-border px-5 py-4" data-finance-forecast-models-empty="">
          <span className="text-sm font-semibold text-foreground">{t("financeForecast.models.emptyTitle")}</span>
          <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeForecast.models.emptyText")}</span>
        </div>
      ) : (
        view.products.map((product) => {
          const models = [...(product.app ? [product.app] : []), ...product.countries];
          return (
            <div key={product.projectId} className="flex flex-col gap-2" data-finance-forecast-product={product.projectId}>
              <h3 className="text-sm font-semibold text-foreground">{product.name ?? t("financeReturns.product.hidden")}</h3>
              {models.length === 0 ? (
                <p className="text-(length:--text-compact) text-muted-foreground" data-finance-forecast-product-empty="">
                  {t("financeForecast.models.productEmpty")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border bg-card">
                  <table className="w-full min-w-220 border-collapse text-sm">
                    <thead>
                      <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                        <th scope="col" className="px-4 py-2.5 font-medium">{t("financeForecast.models.segment")}</th>
                        <th scope="col" className={right}>{t("financeForecast.models.k7")}</th>
                        <th scope="col" className={right}>{t("financeForecast.models.k30")}</th>
                        <th scope="col" className={right}>{t("financeForecast.models.value30")}</th>
                        <th scope="col" className={head}>{t("financeForecast.models.backtest")}</th>
                        <th scope="col" className={right}>{t("financeForecast.models.adapty")}</th>
                        <th scope="col" className={right}>{t("financeForecast.models.cohortCount")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map((model) => (
                        <ModelRow key={model.segment} model={model} fmt={fmt} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-forecast-plans="">
                {[
                  product.plans.annualShare30Percent === null
                    ? t("financeForecast.models.annualNone")
                    : t("financeForecast.models.annual", { percent: fmt.percent(String(product.plans.annualShare30Percent)) }),
                  product.plans.weeklyMonthlyK30 === null
                    ? t("financeForecast.models.weeklyNone")
                    : t("financeForecast.models.weekly", { multiplier: multiplierText(fmt, product.plans.weeklyMonthlyK30) }),
                ].join(" · ")}
              </p>
            </div>
          );
        })
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">{t("financeForecast.models.note")}</p>
    </section>
  );
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (plan §4.4): billing problems of the last 30 days: subscriptions that hit a
 * billing issue or entered the grace period, and the trials that ended with a billing problem.
 */
export function ForecastBilling({ billing }: { billing: ForecastView["billing"] }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const none = billing.billingIssueEntries === null && billing.graceEntries === null && billing.trials === null;
  const count = (value: number | null) => (value === null ? "—" : fmt.count(value));
  const shareValue = trialBillingShare(billing);
  const share = shareValue === null ? null : fmt.percent(shareValue);
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2 rounded-xl border border-border bg-card px-5 py-4" data-finance-forecast-billing="">
      <h2 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeForecast.billing.title")}
      </h2>
      {none ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-forecast-billing-empty="">
          {t("financeForecast.billing.none")}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-(length:--text-compact) leading-snug text-foreground">
          <li data-finance-forecast-billing-line="issue">{t("financeForecast.billing.issue", { value: count(billing.billingIssueEntries) })}</li>
          <li data-finance-forecast-billing-line="grace">{t("financeForecast.billing.grace", { value: count(billing.graceEntries) })}</li>
          {share !== null ? (
            <li data-finance-forecast-billing-line="trials">
              {t("financeForecast.billing.trials", { percent: share, exits: count(billing.trialBillingExits), trials: count(billing.trials) })}
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

/**
 * "Karar nasıl veriliyor?": the model's decisions in the company's own thresholds (`settings`), the minimum data of a
 * decision, and that the forecast never replaces the 60-day verdict (K6).
 */
export function ForecastMethod({ settings }: { settings: ForecastView["settings"] }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const values = forecastSettingsValues(settings);
  const minimums = BUSINESS_VERDICT_SAMPLE_MINIMUMS;
  const shared = { target: fmt.percent(values.target), keep: fmt.percent(values.keep), stop: fmt.percent(values.stop) };
  const items = [
    // How the figures are worked out (doc §4.12): a year's value per ad install, over today's CPI.
    { key: "value", text: t("financeForecast.method.value") },
    { key: "roas", text: t("financeForecast.method.roas") },
    { key: "cpi", text: t("financeForecast.method.cpi", shared) },
    { key: "grow", text: t("financeForecast.method.grow", shared) },
    { key: "keep", text: t("financeForecast.method.keep", shared) },
    { key: "improve", text: t("financeForecast.method.improve", shared) },
    { key: "stop", text: t("financeForecast.method.stop", shared) },
    {
      key: "early",
      text: t("financeForecast.method.early", {
        days: fmt.count(minimums.installDays),
        installs: fmt.count(minimums.installs),
        paid: fmt.count(minimums.paidSubscribers),
      }),
    },
    { key: "range", text: t("financeForecast.method.range") },
    { key: "k6", text: t("financeForecast.k6") },
  ];
  return (
    <aside aria-labelledby={titleId} className="flex flex-col gap-2.5 rounded-xl border border-border bg-muted/40 px-5 py-4" data-finance-forecast-method="">
      <h3 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeForecast.method.title")}
      </h3>
      <ul className="flex flex-col gap-2.5">
        {items.map((item) => (
          <li key={item.key} className="flex items-start gap-2.5 text-(length:--text-compact) leading-relaxed text-foreground" data-finance-forecast-rule={item.key}>
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{item.text}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
