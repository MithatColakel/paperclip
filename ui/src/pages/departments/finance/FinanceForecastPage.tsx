import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChartLine } from "lucide-react";
import { Link, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { AdProfitFigures } from "../../../components/departments/finance/AdProfitBlock";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { ForecastCampaignsTable } from "../../../components/departments/finance/ForecastCampaignsTable";
import { ForecastKeywordsTable } from "../../../components/departments/finance/ForecastKeywordsTable";
import { ForecastBilling, ForecastMethod, ForecastModels } from "../../../components/departments/finance/ForecastModels";
import { ForecastProposal } from "../../../components/departments/finance/ForecastProposal";
import { ForecastDecisionCounts, forecastSettingsLine } from "../../../components/departments/finance/ForecastBits";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { financeOffForOwner, financeTabPath, parseFinanceMonth } from "../../../components/departments/finance/finance-model";
import { adProfitEmpty, type ForecastView as ForecastViewData } from "../../../components/departments/finance/forecast-model";
import { useOverviewFormat } from "../../../components/departments/finance/overview-format";
import { returnsHref } from "../../../components/departments/finance/returns-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

function withParams(params: URLSearchParams, changes: Record<string, string | null>): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

/** "Hedef: 1 yılda %130 · sürdür ≥ %70 · kapat < %30", the K6 note and, for owners, where to change them. */
function ForecastRules({ view, owner }: { view: ForecastViewData; owner: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const settingsPath = owner ? financeTabPath("settings") : null;
  return (
    <section
      aria-label={t("financeForecast.rules.label")}
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-border bg-muted/40 px-5 py-3"
      data-finance-forecast-rules=""
    >
      <span className="text-sm font-semibold text-foreground" data-finance-forecast-settings-line="">
        {forecastSettingsLine(fmt, t, view.settings)}
      </span>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeForecast.k6")}</span>
      {settingsPath ? (
        <Link to={settingsPath} className="text-(length:--text-compact) font-medium text-foreground underline underline-offset-4">
          {t("financeForecast.openSettings")}
        </Link>
      ) : null}
    </section>
  );
}

/** "Reklam kârı (tahmini)" of the month, with the campaigns on each of the model's decisions. */
function AdProfitSection({ view }: { view: ForecastViewData }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4" data-finance-forecast-ad-profit="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeForecast.adProfit.title")}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">
            {t("financeForecast.adProfit.monthSub", { month: fmt.monthName(view.month) })}
          </span>
        </div>
        <ForecastDecisionCounts campaigns={view.campaigns} label={t("financeForecast.phone.countsLabel")} />
      </div>
      {adProfitEmpty(view.adProfit) ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-forecast-ad-profit-empty="">
          {t("financeForecast.adProfit.empty")}
        </p>
      ) : (
        <AdProfitFigures adProfit={view.adProfit} />
      )}
    </section>
  );
}

function ForecastPageView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const owner = access.role === "owner";

  const forecastQuery = useQuery({
    queryKey: queryKeys.businessFinance.forecastReturns(companyId, month),
    queryFn: () => businessFinanceApi.forecastReturns(companyId, month),
  });
  const view = forecastQuery.data ?? null;
  const setParams = (changes: Record<string, string | null>) => setSearchParams(withParams(searchParams, changes), { replace: true });
  const period: FinancePeriod | null = view ? { month: view.month, asOfDay: view.asOfDay, onChange: (next) => setParams({ month: next }) } : null;

  return (
    <div data-finance-page="forecast" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="returns" crumb={t("financeForecast.crumb")} period={period} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeReturns.off")} /> : null}

      <section aria-labelledby={titleId} className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 id={titleId} className="text-lg font-semibold text-foreground">
            {t("financeForecast.title")}
          </h2>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{t("financeForecast.intro")}</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to={returnsHref({ month })} data-finance-forecast-back="">
            <ArrowLeft aria-hidden="true" />
            {t("financeForecast.back")}
          </Link>
        </Button>
      </section>

      {forecastQuery.isLoading && !view ? (
        <PageSkeleton variant="list" />
      ) : !view ? (
        <EmptyState
          icon={ChartLine}
          title={t("financeForecast.loadError")}
          message={financeErrorText(forecastQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void forecastQuery.refetch()}
        />
      ) : (
        <>
          <ForecastRules view={view} owner={owner} />
          <AdProfitSection view={view} />
          <ForecastCampaignsTable view={view} month={month} />
          <ForecastKeywordsTable view={view} />
          <div className="grid items-start gap-6 xl:grid-cols-3">
            <div className="min-w-0 xl:col-span-2">
              <ForecastModels view={view} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <ForecastBilling billing={view.billing} />
              <ForecastMethod settings={view.settings} />
            </div>
          </div>
          <ForecastProposal companyId={companyId} products={view.products} />
        </>
      )}
    </div>
  );
}

/**
 * Fork (finance) plan 2026-12-04 Faz 3: "1 yıllık tahmin", `/:prefix/finance/returns/forecast` (doc §4.12, plan §3,
 * §6). The 1-year outlook of the ad spend as an investor reads it: the forecast's settings, the month's "Reklam kârı",
 * every ad campaign of the last 30 days with its forecast and the model's decision, the keywords of the last four weeks,
 * each product's models with their accuracy on old cohorts, billing problems, how a decision is made and a new
 * campaign's outlook. Every figure is an estimate with its range; the model's decision stands beside the 60-day verdict
 * and never replaces it (K6). Owners and marketing deciders, under the Getiri tab (`GET /returns/forecast`).
 */
export function FinanceForecastPage() {
  return <FinanceRoute tab="returns">{(context) => <ForecastPageView {...context} />}</FinanceRoute>;
}
