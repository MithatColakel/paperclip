import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CalendarClock, CalendarX } from "lucide-react";
import {
  addDays,
  businessMonthLastDay,
  isBusinessMonth,
  type BusinessDay,
  type BusinessEntriesQueryInput,
  type BusinessLedgerDirection,
  type BusinessMonth,
  type BusinessMonthClose,
} from "@paperclipai/shared";
import { Navigate, useNavigate, useParams } from "@/lib/router";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { EntryDialog, type EntryDialogRequest } from "../../../components/departments/finance/EntryDialog";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { MonthCloseChecklist, type MonthCloseInvoiceRow } from "../../../components/departments/finance/MonthCloseChecklist";
import { CloseMonthDialog, ReopenMonthDialog } from "../../../components/departments/finance/MonthCloseDialogs";
import {
  MonthCloseBar,
  MonthCloseDiff,
  MonthCloseHeading,
  MonthCloseLater,
  MonthCloseSummary,
} from "../../../components/departments/finance/MonthCloseParts";
import {
  adjustmentDefaultDay,
  laterAdjustments,
  laterAdjustmentsRange,
  monthCloseNextState,
  monthCloseStage,
  monthCloseTiming,
} from "../../../components/departments/finance/close-model";
import { entriesFilterHref, entryCategoryOptions } from "../../../components/departments/finance/entries-model";
import { financeErrorCode, financeErrorText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import {
  FINANCE_OVERVIEW_PATH,
  FINANCE_SOURCES_PATH,
  currentFinanceMonth,
  financeClosePath,
  financeHomePath,
  financeOffForOwner,
  financeTabPath,
} from "../../../components/departments/finance/finance-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

function without<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function MonthCloseView({ access, companyId, month }: FinancePageContext & { month: BusinessMonth }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const label = fmt.month(month);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"close" | "reopen" | null>(null);
  const [entry, setEntry] = useState<EntryDialogRequest | null>(null);
  const [resendAsked, setResendAsked] = useState<Readonly<Record<string, BusinessDay>>>({});
  const [resendErrors, setResendErrors] = useState<Readonly<Record<string, unknown>>>({});
  const [dismissErrors, setDismissErrors] = useState<Readonly<Record<string, unknown>>>({});

  const closeKey = queryKeys.businessFinance.monthClose(companyId, month);
  const closeQuery = useQuery({ queryKey: closeKey, queryFn: () => businessFinanceApi.monthClose(companyId, month) });
  // The month's sources (Kaynaklar's read): yesterday and the time zone, each source's way, missing days and re-read.
  const sourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, month),
    queryFn: () => businessFinanceApi.sources(companyId, month),
  });
  const close = closeQuery.data;
  const closed = close?.state === "closed";
  const asOfDay = sourcesQuery.data?.asOfDay ?? null;
  const timeZone = sourcesQuery.data?.financeTimeZone ?? null;
  const timing = monthCloseTiming(month, asOfDay);
  const sourcesById = useMemo(() => new Map((sourcesQuery.data?.sources ?? []).map((source) => [source.id, source])), [sourcesQuery.data]);

  // A closed month: the corrections booked after the close. Whether the next month is closed too ("Yeniden aç" waits for
  // it) is the server's `reopenBlocker` (decision 7 of the phase-3 integration), so the next month is never read.
  const laterRange = closed && asOfDay ? laterAdjustmentsRange(month, asOfDay) : null;
  const laterParams: BusinessEntriesQueryInput | null = laterRange
    ? { from: laterRange.from, to: laterRange.to, corrections: "true", includeAgentCost: "false", limit: 100 }
    : null;
  const laterQuery = useQuery({
    queryKey: queryKeys.businessFinance.entries(companyId, { closeOf: month, ...(laterParams ?? {}) }),
    queryFn: () => businessFinanceApi.entries(companyId, laterParams ?? {}),
    enabled: laterParams !== null,
  });
  const later = useMemo(() => laterAdjustments(laterQuery.data?.entries ?? [], month), [laterQuery.data, month]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
  const accept = (view: BusinessMonthClose) => queryClient.setQueryData(closeKey, view);

  const closeMonth = useMutation({
    mutationFn: () => businessFinanceApi.closeMonth(companyId, month),
    onSuccess: async (view) => {
      accept(view);
      setConfirm(null);
      setNotice(t("financeClose.done.closed", { month: label }));
      await invalidate();
    },
    // The month changed under the page (a source still missing days, an invoice, or it was closed meanwhile): read it
    // again so the bar says what.
    onError: (error) => {
      const code = financeErrorCode(error);
      if (code === "month_not_ready" || code === "month_closed") void closeQuery.refetch();
    },
  });
  const reopenMonth = useMutation({
    mutationFn: (reason: string) => businessFinanceApi.reopenMonth(companyId, month, { reason }),
    onSuccess: async (view) => {
      accept(view);
      setConfirm(null);
      setNotice(t("financeClose.done.reopened", { month: label }));
      await invalidate();
    },
  });
  const dismiss = useMutation({
    mutationFn: (row: MonthCloseInvoiceRow) => businessFinanceApi.dismissMonthReminder(companyId, month, row.recurringKey),
    onMutate: (row) => setDismissErrors((current) => without(current, row.recurringKey)),
    onSuccess: async (view, row) => {
      accept(view);
      setNotice(t("financeClose.done.dismissed", { vendor: row.vendor }));
      await invalidate();
    },
    onError: (error, row) => {
      setDismissErrors((current) => ({ ...current, [row.recurringKey]: error }));
      // Closed meanwhile (409 `month_closed`): the page shows the closed month.
      if (financeErrorCode(error) === "month_closed") void closeQuery.refetch();
    },
  });
  const resend = useMutation({
    mutationFn: (input: { sourceId: string; from: BusinessDay }) => businessFinanceApi.resend(companyId, input.sourceId, { from: input.from }),
    onMutate: (input) => setResendErrors((current) => without(current, input.sourceId)),
    onSuccess: async (_view, input) => {
      setResendAsked((current) => ({ ...current, [input.sourceId]: input.from }));
      await invalidate();
    },
    onError: (error, input) => setResendErrors((current) => ({ ...current, [input.sourceId]: error })),
  });

  // A new row of this month starts on its last day, or today while the month runs.
  const entryDay = (): BusinessDay => {
    const last = businessMonthLastDay(month);
    const today = asOfDay ? addDays(asOfDay, 1) : null;
    return today && today < last ? today : last;
  };
  const openInvoiceEntry = (row: MonthCloseInvoiceRow) => {
    const category = entryCategoryOptions("expense").find((option) => option === row.category) ?? null;
    setEntry({ kind: "create", direction: "expense", prefill: { vendor: row.vendor, recurring: true, day: entryDay(), ...(category ? { category } : {}) } });
  };
  const openInAppAdsEntry = () =>
    setEntry({ kind: "create", direction: "income", prefill: { category: "in_app_ads", certainty: "final", day: entryDay() } });
  const openAdjustment = (direction: BusinessLedgerDirection) =>
    setEntry({ kind: "create", direction, adjustsMonth: month, prefill: { day: adjustmentDefaultDay(month) } });

  const period: FinancePeriod | null = asOfDay
    ? { month, asOfDay, onChange: (next) => navigate(financeClosePath(next ?? currentFinanceMonth(asOfDay))) }
    : null;
  const entriesPath = financeTabPath("entries");
  const sourcesHref = `${financeTabPath("sources") ?? FINANCE_SOURCES_PATH}?month=${encodeURIComponent(month)}`;
  const inAppAdsHref = entriesPath ? entriesFilterHref(entriesPath, { month, line: "line:in_app_ads", estimatedOnly: true }) : null;

  return (
    <div data-finance-page="close" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="overview" crumb={t("financeClose.crumb", { month: label })} period={period} />
      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeClose.off")} /> : null}
      {timing === "future" ? (
        <EmptyState icon={CalendarClock} title={t("financeClose.future.title", { month: label })} message={t("financeClose.future.text")} />
      ) : closeQuery.isLoading && !close ? (
        <PageSkeleton variant="dashboard" />
      ) : !close ? (
        <EmptyState
          icon={CalendarCheck}
          title={t("financeClose.loadError")}
          message={financeErrorText(closeQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void closeQuery.refetch()}
        />
      ) : (
        <>
          <MonthCloseHeading close={close} />
          {notice ? (
            <p role="status" data-finance-close-notice="" className="text-sm font-medium text-foreground">
              {notice}
            </p>
          ) : null}
          <MonthCloseChecklist
            close={close}
            month={month}
            locked={closed}
            asOfDay={asOfDay}
            sourcesById={sourcesById}
            sourcesLoaded={sourcesQuery.isSuccess}
            sourcesError={sourcesQuery.isError ? sourcesQuery.error : null}
            onRetrySources={() => void sourcesQuery.refetch()}
            sourcesHref={sourcesHref}
            resend={{
              pendingId: resend.isPending ? resend.variables?.sourceId ?? null : null,
              asked: resendAsked,
              errors: resendErrors,
              onAsk: (sourceId, from) => resend.mutate({ sourceId, from }),
            }}
            dismiss={{
              pendingKey: dismiss.isPending ? dismiss.variables?.recurringKey ?? null : null,
              errors: dismissErrors,
              onDismiss: (row) => dismiss.mutate(row),
            }}
            onEnterInvoice={openInvoiceEntry}
            onEnterInAppAds={openInAppAdsEntry}
            inAppAdsHref={inAppAdsHref}
          />
          <MonthCloseDiff diff={close.diff} />
          <MonthCloseBar
            close={close}
            stage={monthCloseStage(close, timing)}
            timeZone={timeZone ?? "UTC"}
            nextState={monthCloseNextState(close)}
            onClose={() => setConfirm("close")}
            onReopen={() => setConfirm("reopen")}
            onAdjust={openAdjustment}
          />
          {closed ? (
            <MonthCloseLater
              entries={later}
              // The days to read come from `GET /sources` (yesterday); until it answers there is nothing to read yet.
              loading={laterQuery.isLoading || (laterParams === null && sourcesQuery.isLoading)}
              error={laterQuery.isError ? laterQuery.error : laterParams === null && sourcesQuery.isError ? sourcesQuery.error : null}
              onRetry={() => void (laterParams === null ? sourcesQuery.refetch() : laterQuery.refetch())}
              truncated={laterRange?.truncated ? { from: laterRange.from, to: laterRange.to } : null}
              more={Boolean(laterQuery.data?.nextCursor)}
              sourcesById={sourcesById}
            />
          ) : null}
          <MonthCloseSummary close={close} />
        </>
      )}

      <CloseMonthDialog
        open={confirm === "close"}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
            closeMonth.reset();
          }
        }}
        month={month}
        pending={closeMonth.isPending}
        error={closeMonth.isError ? closeMonth.error : null}
        onConfirm={() => closeMonth.mutate()}
      />
      <ReopenMonthDialog
        open={confirm === "reopen"}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
            reopenMonth.reset();
          }
        }}
        month={month}
        pending={reopenMonth.isPending}
        error={reopenMonth.isError ? reopenMonth.error : null}
        onConfirm={(reason) => reopenMonth.mutate(reason)}
      />
      <EntryDialog
        open={entry !== null}
        onOpenChange={(open) => {
          if (!open) setEntry(null);
        }}
        companyId={companyId}
        request={entry}
        asOfDay={asOfDay}
        financeTimeZone={timeZone}
        onSaved={() => {
          setNotice(entry?.kind === "create" && entry.adjustsMonth ? t("financeClose.done.adjustment") : t("financeClose.done.entry"));
          setEntry(null);
        }}
      />
    </div>
  );
}

function InvalidMonth({ access }: Pick<FinancePageContext, "access">) {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  return (
    <div data-finance-page="close" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <FinanceHeader access={access} tab="overview" />
      <EmptyState
        icon={CalendarX}
        title={t("financeClose.invalid.title")}
        message={t("financeClose.invalid.text")}
        action={t("financeClose.invalid.back")}
        hideActionIcon
        onAction={() => navigate(FINANCE_OVERVIEW_PATH)}
      />
    </div>
  );
}

function MonthCloseGate(context: FinancePageContext) {
  const { month } = useParams<{ month: string }>();
  // Phase gate (§11.3): Ay kapanışı stays hidden until the build turns `monthClose` on.
  if (context.access.features?.monthClose !== true) return <Navigate to={financeHomePath(context.access) ?? FINANCE_OVERVIEW_PATH} replace />;
  if (!isBusinessMonth(month)) return <InvalidMonth access={context.access} />;
  // A new month starts the page again (its dialogs, notes and asks belong to the month they were made in).
  return <MonthCloseView key={month} {...context} month={month} />;
}

/**
 * Fork (finance, phase 3): Ay kapanışı, `/:prefix/finance/close/:month` (doc §6.5, §11.1, draft FinansAyKapanisi).
 * The checklist of the four checks with their actions, the estimated-against-final list, "Ayı kapat" and "Yeniden
 * aç" with confirmations, a closed month's corrections and the month summary saved with the close. Owners only, under
 * Genel bakış; shown while `features.monthClose` is on.
 */
export function FinanceMonthClosePage() {
  return <FinanceRoute tab="overview">{(context) => <MonthCloseGate {...context} />}</FinanceRoute>;
}
