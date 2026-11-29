import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChartLine } from "lucide-react";
import { Link, Navigate, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { LongTermMethod, LongTermReads } from "../../../components/departments/finance/LongTermBits";
import { LongTermDetail } from "../../../components/departments/finance/LongTermDetail";
import { LongTermTable } from "../../../components/departments/finance/LongTermTable";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { financeOffForOwner, parseFinanceMonth } from "../../../components/departments/finance/finance-model";
import { longTermMinHistory, selectedLongTermRow } from "../../../components/departments/finance/long-term-model";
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

function LongTermView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const shipped = access.features.longTerm === true;

  const longTermQuery = useQuery({
    queryKey: queryKeys.businessFinance.longTermReturns(companyId, month),
    queryFn: () => businessFinanceApi.longTermReturns(companyId, month),
    enabled: shipped,
  });

  // Phase 3 not shipped: the page does not exist yet, Getiri does.
  if (!shipped) return <Navigate to={returnsHref({ month })} replace />;

  const view = longTermQuery.data ?? null;
  const rows = view?.rows ?? [];
  const selected = selectedLongTermRow(rows, searchParams.get("campaign"));
  const setParams = (changes: Record<string, string | null>) => setSearchParams(withParams(searchParams, changes), { replace: true });
  // Decision 7 of the phase-3 integration: the view always names its month and last complete day.
  const period: FinancePeriod | null = view
    ? { month: view.month, asOfDay: view.asOfDay, onChange: (next) => setParams({ month: next, campaign: null }) }
    : null;
  const minHistory = view ? longTermMinHistory(view.rules) : null;

  return (
    <div data-finance-page="long-term" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="returns" crumb={t("financeLongTerm.crumb")} period={period} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeReturns.off")} /> : null}

      <section aria-labelledby={titleId} className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 id={titleId} className="text-lg font-semibold text-foreground">
            {t("financeLongTerm.title")}
          </h2>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{t("financeLongTerm.intro")}</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to={returnsHref({ month, campaignId: selected?.campaignId ?? null })} data-finance-long-term-back="">
            <ArrowLeft aria-hidden="true" />
            {t("financeLongTerm.back")}
          </Link>
        </Button>
      </section>

      {longTermQuery.isLoading && !view ? (
        <PageSkeleton variant="list" />
      ) : !view || !minHistory ? (
        <EmptyState
          icon={ChartLine}
          title={t("financeLongTerm.loadError")}
          message={financeErrorText(longTermQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void longTermQuery.refetch()}
        />
      ) : (
        <>
          <LongTermReads view={view} />
          <LongTermTable
            rows={rows}
            products={view.products}
            selectedId={selected?.campaignId ?? null}
            onSelect={(campaignId) => setParams({ campaign: campaignId })}
            minHistory={minHistory}
          />
          <div className="grid items-start gap-6 xl:grid-cols-3">
            {selected ? (
              <div className="min-w-0 xl:col-span-2">
                <LongTermDetail key={selected.campaignId} row={selected} products={view.products} minHistory={minHistory} />
              </div>
            ) : null}
            <div className={selected ? "min-w-0" : "min-w-0 xl:col-span-3"}>
              <LongTermMethod rules={view.rules} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Fork (finance, phase 3): "60 günden sonrası", `/:prefix/finance/returns/long-term` (doc §6.5, §11.1, draft
 * FinansUzunVade). Each ad campaign's return of every spent dollar at 60 days and at 4, 6, 9 and 12 months: measured
 * where its cohorts reached the age, otherwise forecast from the campaign's own multipliers (else its product's), with
 * no forecast below 6 months of history and no annual-renewal model. The expected 12-month verdict is drawn dashed
 * next to the 60-day verdict and never replaces it. Owners and marketing deciders, under the Getiri tab
 * (`GET /returns/long-term`, which also sends the period, the products and each campaign's channel and "Dikkat" mark);
 * while `features.longTerm` is off the route opens Getiri.
 */
export function FinanceLongTermPage() {
  return <FinanceRoute tab="returns">{(context) => <LongTermView {...context} />}</FinanceRoute>;
}
