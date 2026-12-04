import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { compareCents, type BusinessForecastView, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { financeToneIconColor } from "./finance-model";
import { adProfitEmpty, forecastHref } from "./forecast-model";
import { ForecastDecisionCounts, roasText } from "./ForecastBits";
import { useOverviewFormat } from "./overview-format";

type AdProfit = BusinessForecastView["adProfit"];

function Figure({ label, value, note, kind, tone = null }: { label: string; value: string; note?: string | null; kind: string; tone?: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-finance-ad-profit={kind}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-foreground" style={tone ? { color: tone } : undefined}>
        {value}
      </dd>
      {note ? <dd className="text-xs leading-snug text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

/**
 * "Reklam kârı" (plan §4.9): the month's ad spend with the campaigns' 1-year forecasts: spend, installs and CPI, a year's
 * value per install, the expected revenue and profit, the 1-year ROAS and the break-even day, each marked as an estimate.
 * Everything but the spend comes from the campaigns with a forecast only, so when not all of the spend has one the block
 * says their share (`coveredPercent`): the rest is left out of the figures, not counted as zero.
 */
export function AdProfitFigures({ adProfit }: { adProfit: AdProfit }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const estimate = t("financeForecast.estimate");
  const profit = adProfit.expectedProfitCents;
  const profitTone = profit === null ? null : financeToneIconColor(compareCents(profit, "0") < 0 ? "danger" : "ok");
  const covered = adProfit.coveredPercent;
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4" data-finance-ad-profit-figures="">
        <Figure kind="spend" label={t("financeForecast.adProfit.spend")} value={fmt.money(adProfit.spendCents)} />
        <Figure
          kind="installs"
          label={t("financeForecast.adProfit.installs")}
          value={adProfit.installs === null ? "—" : fmt.count(adProfit.installs)}
          note={adProfit.costPerInstallCents !== null ? t("financeForecast.adProfit.cpi", { amount: fmt.money(adProfit.costPerInstallCents, 2) }) : null}
        />
        <Figure kind="value" label={t("financeForecast.adProfit.value")} value={fmt.money(adProfit.valuePerInstall365Cents, 2)} note={estimate} />
        <Figure kind="roas" label={t("financeForecast.adProfit.roas")} value={roasText(fmt, adProfit.roas365)} note={estimate} />
        <Figure kind="revenue" label={t("financeForecast.adProfit.revenue")} value={fmt.money(adProfit.expectedRevenueCents)} note={estimate} />
        <Figure kind="profit" label={t("financeForecast.adProfit.profit")} value={fmt.signedMoney(profit)} note={estimate} tone={profitTone} />
        <Figure
          kind="breakEven"
          label={t("financeForecast.adProfit.breakEven")}
          value={adProfit.breakEvenDay === null ? t("financeForecast.breakEven.none") : t("financeForecast.breakEven.day", { day: adProfit.breakEvenDay })}
          note={estimate}
        />
      </dl>
      {covered !== null && covered < 100 ? (
        <p className="text-xs leading-relaxed text-muted-foreground" data-finance-ad-profit-covered="">
          {t("financeForecast.adProfit.covered", { percent: fmt.percent(String(covered)) })}
        </p>
      ) : null}
    </div>
  );
}

/** The month's forecast read (`GET /returns/forecast`), shared by Genel bakış, the phone and "1 yıllık tahmin". */
function useForecastRead(companyId: string, month: BusinessMonth | null, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.businessFinance.forecastReturns(companyId, month),
    queryFn: () => businessFinanceApi.forecastReturns(companyId, month),
    enabled,
  });
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (plan §4.9, §6): Genel bakış's "Reklam kârı (tahmini)": what this month's ad
 * spend brings in a year (`adProfit` of `GET /returns/forecast` for the viewed month). It stays out of the page while the
 * month shows no ad spend (`hasAdSpend`) or no campaign spent; a failed read says so with its reason. The company profit
 * line does not change.
 */
export function OverviewAdProfit({
  companyId,
  month,
  hasAdSpend,
}: {
  companyId: string;
  /** The page's `?month=` (null: the current finance month), so the read shares "1 yıllık tahmin"'s cache. */
  month: BusinessMonth | null;
  hasAdSpend: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const query = useForecastRead(companyId, month, hasAdSpend);
  if (!hasAdSpend) return null;
  const view = query.data;
  if (view && adProfitEmpty(view.adProfit)) return null;
  return (
    <section aria-labelledby={titleId} data-finance-block="ad-profit" className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeForecast.adProfit.title")}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground" data-finance-ad-profit-sub="">
            {view ? t("financeForecast.adProfit.monthSub", { month: fmt.monthName(view.month) }) : t("financeForecast.adProfit.sub")}
          </span>
        </div>
        <Link to={forecastHref({ month })} className="inline-flex items-center gap-1 text-(length:--text-compact) font-medium underline underline-offset-4" data-finance-ad-profit-open="">
          {t("financeForecast.adProfit.open")}
          <ChevronRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      {query.isLoading && !view ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("financeForecast.adProfit.loading")}
        </p>
      ) : !view ? (
        <div className="flex flex-wrap items-center gap-2" data-finance-ad-profit-error="">
          <ErrorNote>{t("financeForecast.adProfit.error", { reason: financeErrorText(query.error, t) })}</ErrorNote>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t("finance.common.retry")}
          </Button>
        </div>
      ) : (
        <>
          <AdProfitFigures adProfit={view.adProfit} />
          <p className="text-xs leading-relaxed text-muted-foreground">{t("financeForecast.adProfit.note")}</p>
        </>
      )}
    </section>
  );
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3 (plan §6 "Telefon özeti"): the phone's three forecast numbers: the expected
 * 1-year ROAS and profit of this month's ad spend, and how many campaigns the model puts on each decision. Hidden while
 * the month shows no ad spend; a failed read says so.
 */
export function PhoneForecastBlock({ companyId, month, hasAdSpend }: { companyId: string; month: BusinessMonth | null; hasAdSpend: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const query = useForecastRead(companyId, month, hasAdSpend);
  if (!hasAdSpend) return null;
  const view = query.data;
  if (view && adProfitEmpty(view.adProfit)) return null;
  const profit = view?.adProfit.expectedProfitCents ?? null;
  return (
    <section aria-labelledby={titleId} data-finance-phone="forecast" className="flex flex-col gap-2.5 rounded-xl border border-border px-4 py-3.5">
      <h2 id={titleId} className="text-sm font-semibold text-foreground">
        {t("financeForecast.phone.title")}
      </h2>
      {query.isLoading && !view ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("financeForecast.adProfit.loading")}
        </p>
      ) : !view ? (
        <ErrorNote>{t("financeForecast.adProfit.error", { reason: financeErrorText(query.error, t) })}</ErrorNote>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-0.5" data-finance-phone-forecast="roas">
              <dt className="text-xs text-muted-foreground">{t("financeForecast.phone.roas")}</dt>
              <dd className="text-xl font-semibold tabular-nums text-foreground">{roasText(fmt, view.adProfit.roas365)}</dd>
            </div>
            <div className="flex flex-col gap-0.5" data-finance-phone-forecast="profit">
              <dt className="text-xs text-muted-foreground">{t("financeForecast.phone.profit")}</dt>
              <dd
                className="text-xl font-semibold tabular-nums text-foreground"
                style={profit === null ? undefined : { color: financeToneIconColor(compareCents(profit, "0") < 0 ? "danger" : "ok") }}
              >
                {fmt.signedMoney(profit)}
              </dd>
            </div>
          </dl>
          <ForecastDecisionCounts campaigns={view.campaigns} label={t("financeForecast.phone.countsLabel")} />
          {view.adProfit.coveredPercent !== null && view.adProfit.coveredPercent < 100 ? (
            <span className="text-xs text-muted-foreground" data-finance-phone-forecast-covered="">
              {t("financeForecast.phone.covered", { percent: fmt.percent(String(view.adProfit.coveredPercent)) })}
            </span>
          ) : null}
          <span className="text-xs text-muted-foreground">{t("financeForecast.phone.note")}</span>
          <Link
            to={forecastHref({ month })}
            className="inline-flex items-center gap-1 self-start text-(length:--text-compact) font-medium underline underline-offset-4"
            data-finance-phone-forecast-open=""
          >
            {t("financeForecast.adProfit.open")}
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        </>
      )}
    </section>
  );
}
