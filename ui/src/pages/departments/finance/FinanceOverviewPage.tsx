import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartLine, Info } from "lucide-react";
import type { BusinessFinanceSummary, BusinessMonth } from "@paperclipai/shared";
import { Link, useSearchParams } from "@/lib/router";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { OverviewAdProfit } from "../../../components/departments/finance/AdProfitBlock";
import { AttentionList } from "../../../components/departments/finance/AttentionList";
import { EmptyMonthNote } from "../../../components/departments/finance/EmptyMonthNote";
import { ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { FinancePhoneSummary } from "../../../components/departments/finance/FinancePhoneSummary";
import { FreshnessList } from "../../../components/departments/finance/FreshnessList";
import { MonthCloseLink } from "../../../components/departments/finance/MonthCloseLink";
import { OverviewTiles } from "../../../components/departments/finance/OverviewTiles";
import { PnlBreakdown } from "../../../components/departments/finance/PnlBreakdown";
import { ProductContribution } from "../../../components/departments/finance/ProductContribution";
import { SixMonthsChart } from "../../../components/departments/finance/SixMonthsChart";
import { SubscriberMovement } from "../../../components/departments/finance/SubscriberMovement";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { financeOffForOwner, financeTabPath, financeVisibleTabs, parseFinanceMonth } from "../../../components/departments/finance/finance-model";
import {
  attentionLinkMonth,
  pnlSwitches,
  summaryDays,
  summaryHasRevenueData,
  summaryIsEmpty,
  visibleAttention,
} from "../../../components/departments/finance/overview-model";
import { adProfitShown } from "../../../components/departments/finance/forecast-model";
import { useFinancePhoneWidth } from "../../../components/departments/finance/useFinancePhoneWidth";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

function withMonth(params: URLSearchParams, month: string | null): URLSearchParams {
  const next = new URLSearchParams(params);
  if (month) next.set("month", month);
  else next.delete("month");
  return next;
}

/** "Bu ekran ne, ne değil": what the figures are, the basis, the two switches and who sees the page. */
function OverviewNote({ summary, access }: { summary: BusinessFinanceSummary; access: FinancePageContext["access"] }) {
  const { t } = useForkTranslation();
  const switches = pnlSwitches(summary.pnl.expense);
  const settingsPath = financeTabPath("settings");
  // Fork (finance, phase 3): Nakit, while its tab shows (`features.cash` and the owner's `cash` tab, §11.3).
  const cashPath = financeVisibleTabs(access).includes("cash") ? financeTabPath("cash") : null;
  const sentences = [
    t("financeOverview.note.base"),
    summary.pnl.basis === "gross" ? t("financeOverview.note.gross") : t("financeOverview.note.net"),
    t("financeOverview.note.estimated"),
    switches.salaries ? t("financeOverview.note.salariesOn") : t("financeOverview.note.salariesOff"),
    switches.fixedCosts ? t("financeOverview.note.fixedOn") : t("financeOverview.note.fixedOff"),
    t("financeOverview.note.switches"),
    t("financeOverview.note.ownerOnly"),
  ];
  return (
    <section aria-label={t("financeOverview.note.title")} data-finance-block="note" className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-5 py-4">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold text-foreground">{t("financeOverview.note.title")}</h3>
        <p className="text-sm leading-relaxed text-foreground">{sentences.join(" ")}</p>
        {settingsPath ? (
          <Link to={settingsPath} className="self-start text-sm font-medium underline underline-offset-4">
            {t("financeOverview.note.openSettings")}
          </Link>
        ) : null}
        {/* Fork (finance, phase 3): the draft's phase-3 link of this note, to the month's close (§11.3). */}
        <MonthCloseLink access={access} month={summary.month} asOfDay={summary.asOfDay} className="self-start text-sm font-medium underline underline-offset-4" />
        {/* Fork (finance, phase 3): the draft's other phase-3 link of this note, to Nakit. */}
        {cashPath ? (
          <Link to={cashPath} className="self-start text-sm font-medium underline underline-offset-4" data-finance-cash-link="">
            {t("financeLongTerm.phase3.openCash")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function OverviewDesktop({
  access,
  companyId,
  month,
  summary,
}: {
  access: FinancePageContext["access"];
  companyId: string;
  /** The page's `?month=` (null: the current finance month). */
  month: BusinessMonth | null;
  summary: BusinessFinanceSummary;
}) {
  const days = summaryDays(summary.month, summary.asOfDay);
  const attention = useMemo(() => visibleAttention(summary.attention, access.features), [access.features, summary.attention]);
  if (summaryIsEmpty(summary)) {
    return (
      <>
        <EmptyMonthNote summary={summary} />
        <div className="grid gap-6 xl:grid-cols-2">
          <FreshnessList rows={summary.freshness} timeZone={summary.financeTimeZone} />
          <AttentionList items={attention} month={attentionLinkMonth(summary)} />
        </div>
      </>
    );
  }
  return (
    <>
      <OverviewTiles summary={summary} />
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <PnlBreakdown pnl={summary.pnl} days={days} certainty={summary.certainty} />
        </div>
        <aside className="flex min-w-0 flex-col gap-4">
          <SixMonthsChart points={summary.sixMonths} />
          <FreshnessList rows={summary.freshness} timeZone={summary.financeTimeZone} />
        </aside>
      </div>
      <SubscriberMovement
        subscribers={summary.subscribers}
        days={days}
        partial={summary.partial}
        totalPicture={summary.totalPicture}
        returnsOn={access.features.returns === true}
        hasRevenueData={summaryHasRevenueData(summary)}
      />
      {/* Fork (finance) plan 2026-12-04 Faz 3: what this month's ad spend brings in a year (an estimate). */}
      <OverviewAdProfit companyId={companyId} month={month} hasAdSpend={adProfitShown(access, summary)} />
      <ProductContribution summary={summary} pnl={summary.pnl} />
      <AttentionList items={attention} month={attentionLinkMonth(summary)} />
      <OverviewNote summary={summary} access={access} />
    </>
  );
}

function OverviewView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const phone = useFinancePhoneWidth();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const summaryQuery = useQuery({
    queryKey: queryKeys.businessFinance.summary(companyId, month),
    queryFn: () => businessFinanceApi.summary(companyId, month),
  });
  const summary = summaryQuery.data;
  const period: FinancePeriod | null = summary
    ? {
        month: summary.month,
        asOfDay: summary.asOfDay,
        onChange: (next) => setSearchParams(withMonth(searchParams, next), { replace: true }),
      }
    : null;

  return (
    <div data-finance-page="overview" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="overview" period={period} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeOverview.off")} /> : null}
      {summaryQuery.isLoading && !summary ? (
        <PageSkeleton variant="dashboard" />
      ) : !summary ? (
        <EmptyState
          icon={ChartLine}
          title={t("financeOverview.loadError")}
          message={financeErrorText(summaryQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void summaryQuery.refetch()}
        />
      ) : phone ? (
        <FinancePhoneSummary access={access} companyId={companyId} month={month} summary={summary} />
      ) : (
        <>
          {summary.pnl.grossWarning ? (
            <ToneBox tone="warn" role="note" data-finance-gross="" className="px-5 py-3 text-sm font-medium text-foreground">
              {t("financeOverview.grossWarning")}
            </ToneBox>
          ) : null}
          <OverviewDesktop access={access} companyId={companyId} month={month} summary={summary} />
        </>
      )}
    </div>
  );
}

/**
 * Fork (finance): Genel bakış, `/:prefix/finance/overview` (doc §11.1, draft FinansGenel; below 768 px the phone summary
 * of draft TelefonFinans). The company's P&L for the month: the tiles against the same days of last month, the
 * breakdown, six months, how fresh the figures are, subscriber movement, product contribution and what needs
 * attention. Owner only (`GET /summary`); owners land here first. Fork (finance) plan 2026-12-04 Faz 3: under the
 * subscriber movement, "Reklam kârı (tahmini)": what the month's ad spend brings in a year (`GET /returns/forecast`),
 * shown while Getiri has shipped and the month has ad spend.
 */
export function FinanceOverviewPage() {
  return <FinanceRoute tab="overview">{(context) => <OverviewView {...context} />}</FinanceRoute>;
}
