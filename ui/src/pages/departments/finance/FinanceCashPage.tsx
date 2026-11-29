import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Wallet, X } from "lucide-react";
import {
  businessAddMonths,
  businessMonthOfDay,
  isBusinessDay,
  type BusinessCashBalanceBody,
  type BusinessCashScenario,
  type BusinessCashView,
  type BusinessDay,
  type BusinessFinanceSettings,
  type BusinessMonth,
} from "@paperclipai/shared";
import { useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { ApiError } from "../../../api/client";
import { businessFinanceApi } from "../../../api/business-finance";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { CashBalanceForm } from "../../../components/departments/finance/CashBalanceForm";
import { CashEffectNote, CashMonthSwitch, CashNote, CashScenarioSwitch } from "../../../components/departments/finance/CashBits";
import { CashFlowTable } from "../../../components/departments/finance/CashFlowTable";
import { CashPayoutTable } from "../../../components/departments/finance/CashPayoutTable";
import { CashTiles } from "../../../components/departments/finance/CashTiles";
import { CashWeeksChart } from "../../../components/departments/finance/CashWeeksChart";
import { ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { cashMonthOptions, cashOpeningKind, cashToday, parseCashScenario } from "../../../components/departments/finance/cash-model";
import { cashDay, cashScenarioLabel } from "../../../components/departments/finance/cash-text";
import { financeErrorCode, financeErrorDetail, financeErrorReason, financeErrorText } from "../../../components/departments/finance/finance-errors";
import { financeClosePath, financeOffForOwner, parseFinanceMonth } from "../../../components/departments/finance/finance-model";
import { useOverviewFormat } from "../../../components/departments/finance/overview-format";
import { useFinancePhoneWidth } from "../../../components/departments/finance/useFinancePhoneWidth";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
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

/**
 * The server answered (a refusal with its code, such as 409 `cash_balance_missing`, is shown at once with its text and a
 * retry); only a request that never got an answer is tried again.
 */
function cashRetry(failureCount: number, error: unknown): boolean {
  return !(error instanceof ApiError) && failureCount < 2;
}

type BalanceSaved = (settings: BusinessFinanceSettings, body: BusinessCashBalanceBody) => void;

/** 409 `cash_balance_missing`: no bank balance typed yet, so the page asks for it first. */
function MissingBalance({ companyId, today, onSaved }: { companyId: string; today: BusinessDay; onSaved: BalanceSaved }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} data-finance-cash-missing="" className="flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-5">
      <div className="flex items-start gap-3">
        <Wallet aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeCash.balance.missingTitle")}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{t("financeCash.balance.missingText")}</p>
        </div>
      </div>
      <CashBalanceForm companyId={companyId} today={today} onSaved={onSaved} headingId={titleId} />
    </section>
  );
}

/** The same 409 with `details.reason: "balance_after_month"`: a month that ends before the typed balance's day. */
function BalanceAfterMonth({ balanceDay, onCurrentMonth }: { balanceDay: BusinessDay | null; onCurrentMonth: () => void }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} data-finance-cash-after="" className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-5">
      <div className="flex items-start gap-3">
        <CalendarClock aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeCash.balance.afterTitle")}
          </h2>
          {balanceDay ? <p className="text-sm leading-relaxed text-muted-foreground">{t("financeCash.balance.afterText", { day: cashDay(balanceDay, fmt) })}</p> : null}
        </div>
      </div>
      <Button type="button" variant="outline" className="self-start" onClick={onCurrentMonth}>
        {t("financeCash.balance.afterAction")}
      </Button>
    </section>
  );
}

function CashContent({
  access,
  companyId,
  view,
  stale,
  selectedMonth,
  selectedScenario,
  settings,
  settingsError,
  onRetrySettings,
  today,
  phone,
  onPickMonth,
  onPickScenario,
  onBalanceSaved,
  onSettingsSaved,
}: FinancePageContext & {
  view: BusinessCashView;
  /** The view of the month or scenario shown before, kept while the picked one loads. */
  stale: boolean;
  selectedMonth: BusinessMonth;
  selectedScenario: BusinessCashScenario;
  settings: BusinessFinanceSettings | null;
  settingsError: unknown;
  onRetrySettings: () => void;
  today: BusinessDay;
  phone: boolean;
  onPickMonth: (month: BusinessMonth) => void;
  onPickScenario: (scenario: BusinessCashScenario) => void;
  onBalanceSaved: BalanceSaved;
  onSettingsSaved: (settings: BusinessFinanceSettings) => Promise<void>;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const balanceFormId = useId();
  const balanceTitleId = useId();
  const flowTitleId = useId();
  const [balanceOpen, setBalanceOpen] = useState(false);
  const currentMonth = businessMonthOfDay(today);
  const scenarioLabel = cashScenarioLabel(view.scenario, view.month, fmt, t);

  return (
    <div className={cn("flex flex-col gap-6", stale && "opacity-60")} aria-busy={stale || undefined} data-finance-cash-content="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground" data-finance-cash-title="">
          {t("financeCash.title", { month: fmt.month(view.month) })}
        </h2>
        <CashMonthSwitch options={cashMonthOptions(currentMonth, selectedMonth)} selected={selectedMonth} onPick={onPickMonth} />
      </div>
      <CashTiles
        view={view}
        openingKind={cashOpeningKind(view)}
        today={today}
        balanceOpen={balanceOpen}
        balanceFormId={balanceFormId}
        onToggleBalance={() => setBalanceOpen((open) => !open)}
      />
      {balanceOpen ? (
        <section
          id={balanceFormId}
          aria-labelledby={balanceTitleId}
          data-finance-cash-balance=""
          className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4"
        >
          <h2 id={balanceTitleId} className="text-base font-semibold text-foreground">
            {t("financeCash.balance.title")}
          </h2>
          <CashBalanceForm
            companyId={companyId}
            today={today}
            headingId={balanceTitleId}
            autoFocus
            onCancel={() => setBalanceOpen(false)}
            onSaved={(saved, body) => {
              setBalanceOpen(false);
              onBalanceSaved(saved, body);
            }}
          />
        </section>
      ) : null}
      <CashPayoutTable
        companyId={companyId}
        view={view}
        phone={phone}
        settings={settings}
        settingsError={settingsError}
        onRetrySettings={onRetrySettings}
        onSettingsSaved={onSettingsSaved}
      />
      <section aria-labelledby={flowTitleId} className="flex flex-col gap-3" data-finance-cash-flow-section="">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={flowTitleId} className="text-base font-semibold text-foreground">
            {t("financeCash.flow.title", { month: fmt.monthName(view.month) })}
          </h2>
          <CashScenarioSwitch scenario={selectedScenario} month={view.month} onPick={onPickScenario} />
        </div>
        <div className="grid items-start gap-6 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2">
            <CashFlowTable view={view} phone={phone} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <CashWeeksChart view={view} scenarioLabel={scenarioLabel} />
            <CashEffectNote view={view} />
          </div>
        </div>
      </section>
      {/* The month whose payouts still read "Tahmini" until it is closed: the one before the current month. */}
      <CashNote monthClosePath={access.features.monthClose ? financeClosePath(businessAddMonths(currentMonth, -1)) : null} />
    </div>
  );
}

function CashView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const phone = useFinancePhoneWidth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const scenario = parseCashScenario(searchParams.get("scenario"));
  const [notice, setNotice] = useState<string | null>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.businessFinance.settings(companyId),
    queryFn: () => businessFinanceApi.settings(companyId),
  });
  const settings = settingsQuery.data ?? null;

  // One read per month and scenario: the view carries the other scenario's month end, marketing and total out. While a
  // picked month or scenario loads, the one shown before stays (this company's only), dimmed.
  const cashQuery = useQuery({
    queryKey: queryKeys.businessFinance.cash(companyId, month, scenario),
    queryFn: () => businessFinanceApi.cash(companyId, month, scenario),
    retry: cashRetry,
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === companyId ? previous : undefined),
  });
  const view = cashQuery.data ?? null;
  const today = cashToday(view, settings?.timeZone);
  const currentMonth = businessMonthOfDay(today);
  // Decision 6 of the phase-3 integration: also when a view is still shown, because a read again after a newer balance
  // (whose day lies after this month) keeps the old view, built on the old balance, while it is refused.
  const missingCode = cashQuery.isError && financeErrorCode(cashQuery.error) === "cash_balance_missing";
  const afterMonth = missingCode && financeErrorReason(cashQuery.error) === "balance_after_month";
  const afterDay = afterMonth ? financeErrorDetail(cashQuery.error, "balanceDay") : null;

  const setParams = (changes: Record<string, string | null>) => setSearchParams(withParams(searchParams, changes), { replace: true });
  const invalidateCash = () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.cashAll(companyId) });

  const balanceSaved: BalanceSaved = (saved, body) => {
    queryClient.setQueryData(queryKeys.businessFinance.settings(companyId), saved);
    // The amount as it was saved, with its cents (the tiles round to whole dollars).
    setNotice(t("financeCash.balance.saved", { amount: fmt.money(body.amountCents, 2), day: cashDay(body.day, fmt) }));
    void invalidateCash();
  };
  const settingsSaved = async (saved: BusinessFinanceSettings) => {
    queryClient.setQueryData(queryKeys.businessFinance.settings(companyId), saved);
    await invalidateCash();
  };

  return (
    <div data-finance-page="cash" data-finance-layout={phone ? "phone" : "desktop"} className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="cash" />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeCash.off")} /> : null}
      {notice ? (
        <ToneBox tone="ok" role="status" className="flex items-center justify-between gap-3 px-5 py-3" data-finance-notice="ok">
          <span className="text-sm text-foreground">{notice}</span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("financeCash.dismiss")} onClick={() => setNotice(null)}>
            <X aria-hidden="true" />
          </Button>
        </ToneBox>
      ) : null}
      {cashQuery.isLoading && !view ? (
        <PageSkeleton variant="dashboard" />
      ) : afterMonth ? (
        <BalanceAfterMonth balanceDay={isBusinessDay(afterDay) ? afterDay : null} onCurrentMonth={() => setParams({ month: null })} />
      ) : missingCode ? (
        <MissingBalance companyId={companyId} today={today} onSaved={balanceSaved} />
      ) : !view ? (
        <EmptyState
          icon={Wallet}
          title={t("financeCash.loadError")}
          message={financeErrorText(cashQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void cashQuery.refetch()}
        />
      ) : (
        <CashContent
          access={access}
          companyId={companyId}
          view={view}
          stale={cashQuery.isPlaceholderData}
          selectedMonth={month ?? (cashQuery.isPlaceholderData ? currentMonth : view.month)}
          selectedScenario={scenario}
          settings={settings}
          settingsError={settingsQuery.isError ? settingsQuery.error : null}
          onRetrySettings={() => void settingsQuery.refetch()}
          today={today}
          phone={phone}
          onPickMonth={(next) => setParams({ month: next === currentMonth ? null : next })}
          onPickScenario={(next) => setParams({ scenario: next === "approved" ? null : next })}
          onBalanceSaved={balanceSaved}
          onSettingsSaved={settingsSaved}
        />
      )}
    </div>
  );
}

/**
 * Fork (finance, phase 3): Nakit, `/:prefix/finance/cash` (doc §6.5, §11.1, draft FinansKasa; the route is `cash`,
 * not `kasa`, because "Kasa" names the secret store). What will come into the bank account this month and what will
 * go out: the balance the owner typed, each income month's payout days, the month's lines by day and schedule with
 * either the approved budgets or the month's proposal, the balance at the end of each week with the low point, and
 * the expected month-end balance. Owner only (`GET /cash`, `PUT /cash/balance`); the tab shows once the cash feature
 * is on.
 */
export function FinanceCashPage() {
  return <FinanceRoute tab="cash">{(context) => <CashView {...context} />}</FinanceRoute>;
}
