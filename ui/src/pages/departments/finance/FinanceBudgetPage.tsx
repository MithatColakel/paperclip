import { useCallback, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Plus, Wallet, X } from "lucide-react";
import {
  businessAddMonths,
  compareCents,
  formatPercent,
  subtractCents,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessFinanceAccess,
  type BusinessMonth,
} from "@paperclipai/shared";
import { Link, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { decisionDetailPath } from "../../../components/departments/decisions/decision-list-model";
import { BudgetAreaTable } from "../../../components/departments/finance/BudgetAreaTable";
// Fork (finance, phase 2): the history table of earlier requests.
import { BudgetHistory } from "../../../components/departments/finance/BudgetHistory";
import { BudgetNextMonth } from "../../../components/departments/finance/BudgetNextMonth";
import { BudgetRequestDialog, type BudgetDialogResult } from "../../../components/departments/finance/BudgetRequestDialog";
import { ErrorNote, SideSection, ToneBox } from "../../../components/departments/finance/FinanceBits";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import {
  areaOpenOverrunCard,
  budgetMarketingDeciders,
  budgetMonthTabs,
  budgetOverAreas,
  budgetPendingCards,
  budgetSourceMonth,
  budgetViewKind,
  joinNames,
  type BudgetMonthTab,
  type BudgetPendingCard,
} from "../../../components/departments/finance/budget-model";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat, type FinanceFormat } from "../../../components/departments/finance/finance-format";
import { financeOffForOwner, financeToneIconColor, parseFinanceMonth } from "../../../components/departments/finance/finance-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What the last action on this page did (a card opened, a budget changed, a draft saved) or why it failed. */
interface BudgetNotice {
  tone: "ok" | "error";
  text: string;
  interactionId?: string | null;
}

function Tile({ tileKey, label, value, note, warn = false, children }: {
  tileKey: string;
  label: ReactNode;
  value: string;
  note?: ReactNode;
  warn?: boolean;
  children?: ReactNode;
}) {
  const body = (
    <>
      <span className="inline-flex items-center gap-1.5 text-xs font-medium">{label}</span>
      <span className="text-2xl font-semibold" style={warn ? { color: financeToneIconColor("warn") } : undefined}>
        {value}
      </span>
      {note ? <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{note}</span> : null}
      {children}
    </>
  );
  return warn ? (
    <ToneBox tone="warn" data-finance-tile={tileKey} className="flex flex-col gap-1.5 px-5 py-4">
      {body}
    </ToneBox>
  ) : (
    <div data-finance-tile={tileKey} className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-5 py-4 text-foreground">
      {body}
    </div>
  );
}

function planNote(view: BusinessBudgetsView, t: Translate): string {
  const { totals } = view;
  if (totals.areaCount === 0) return t("financeBudget.tiles.noAreas");
  const carried = view.areas.filter((area) => area.plan?.carriedOverFrom).length;
  const none = view.areas.filter((area) => !area.plan).length;
  const parts = [t("financeBudget.tiles.areas", { count: totals.areaCount })];
  if (totals.approvedCount === totals.areaCount) parts.push(t("financeBudget.tiles.allApproved"));
  else {
    if (totals.approvedCount > 0) parts.push(t("financeBudget.tiles.approved", { count: totals.approvedCount }));
    if (carried > 0) parts.push(t("financeBudget.tiles.carried", { count: carried }));
    if (none > 0) parts.push(t("financeBudget.tiles.noPlan", { count: none }));
  }
  return parts.join(" · ");
}

function forecastNote(view: BusinessBudgetsView, fmt: FinanceFormat, t: Translate): string {
  const { planCents, forecastCents, underByCents } = view.totals;
  if (compareCents(planCents, "0") <= 0) return t("financeBudget.tiles.forecastNoPlan");
  if (underByCents) return t("financeBudget.tiles.forecastUnder", { amount: fmt.money(underByCents) });
  if (compareCents(forecastCents, planCents) > 0) {
    return t("financeBudget.tiles.forecastOver", { amount: fmt.money(subtractCents(forecastCents, planCents)) });
  }
  return t("financeBudget.tiles.forecastExact");
}

function OverAreaLine({
  area,
  month,
  owner,
  fmt,
  t,
}: {
  area: BusinessBudgetsAreaView;
  month: BusinessMonth;
  owner: boolean;
  fmt: FinanceFormat;
  t: Translate;
}) {
  // The month's own card only: an earlier month's open card is not "kart sende" for this month (review 1b #8).
  const card = areaOpenOverrunCard(area, month);
  const parts = [
    area.fillDay
      ? t(area.filled ? "financeBudget.tiles.overAreaFilled" : "financeBudget.tiles.overArea", { area: area.name, day: fmt.day(area.fillDay) })
      : area.name,
    card ? (owner ? t("financeBudget.tiles.cardMine") : t("financeBudget.tiles.cardOwners")) : t("financeBudget.tiles.cardNone"),
  ];
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-(length:--text-compact) leading-snug text-foreground">
      <span>{parts.join(" · ")}</span>
      {card ? (
        <Link
          to={decisionDetailPath({ subjectKind: "interaction", subjectId: card })}
          className="font-medium text-foreground underline underline-offset-4"
        >
          {t("financeBudget.notice.openCard")}
        </Link>
      ) : null}
    </span>
  );
}

function BudgetTiles({ view, past, owner }: { view: BusinessBudgetsView; past: boolean; owner: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const percent = (value: string | null) => formatPercent(value, { locale: fmt.locale });
  const over = budgetOverAreas(view);
  const hasPlan = compareCents(view.totals.planCents, "0") > 0;
  return (
    <section aria-label={t("financeBudget.tiles.label")} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Tile
        tileKey="plan"
        label={<span className="text-muted-foreground">{t("financeBudget.tiles.plan", { month: fmt.month(view.month) })}</span>}
        value={fmt.money(view.totals.planCents)}
        note={planNote(view, t)}
      />
      <Tile
        tileKey="spent"
        label={<span className="text-muted-foreground">{t("financeBudget.tiles.spent")}</span>}
        value={fmt.money(view.totals.spentCents)}
        note={
          past
            ? t("financeBudget.tiles.spentNotePast", { spent: percent(view.totals.spentPercent) })
            : hasPlan
              ? t("financeBudget.tiles.spentNote", { spent: percent(view.totals.spentPercent), elapsed: percent(view.monthElapsedPercent) })
              : t("financeBudget.tiles.spentNoteNoPlan", { elapsed: percent(view.monthElapsedPercent) })
        }
      />
      <Tile
        tileKey="forecast"
        label={<span className="text-muted-foreground">{past ? t("financeBudget.tiles.forecastPast") : t("financeBudget.tiles.forecast")}</span>}
        value={fmt.money(view.totals.forecastCents)}
        note={forecastNote(view, fmt, t)}
      />
      <Tile
        tileKey="over"
        warn={over.length > 0}
        label={
          <>
            {over.length > 0 ? <AlertTriangle aria-hidden="true" className="size-3.5" /> : null}
            <span className={over.length > 0 ? undefined : "text-muted-foreground"}>
              {past ? t("financeBudget.tiles.overPast") : t("financeBudget.tiles.over")}
            </span>
          </>
        }
        value={fmt.count(view.totals.areasOver)}
        note={over.length === 0 ? t("financeBudget.tiles.overNone") : null}
      >
        {over.slice(0, 2).map((area) => (
          <OverAreaLine key={area.areaId} area={area} month={view.month} owner={owner} fmt={fmt} t={t} />
        ))}
        {over.length > 2 ? <span className="text-xs text-muted-foreground">{t("financeBudget.tiles.more", { count: over.length - 2 })}</span> : null}
      </Tile>
    </section>
  );
}

function MonthSwitch({ tabs, onPick }: { tabs: BudgetMonthTab[]; onPick: (month: BusinessMonth) => void }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  return (
    <div role="group" aria-label={t("financeBudget.months.label")} className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1">
      {tabs.map((tab) => (
        <button
          key={tab.month}
          type="button"
          aria-pressed={tab.pressed}
          data-finance-month={tab.month}
          onClick={() => onPick(tab.month)}
          className={
            tab.pressed
              ? "inline-flex min-h-9 items-center gap-2 rounded-md bg-background px-3 text-sm font-medium text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              : "inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          }
        >
          {fmt.month(tab.month)}
          {tab.tag ? <span className="text-xs font-normal text-muted-foreground">{t(`financeBudget.months.${tab.tag}`)}</span> : null}
        </button>
      ))}
    </div>
  );
}

function pendingText(card: BudgetPendingCard, fmt: FinanceFormat, t: Translate): { title: string; detail: string | null } {
  const area = card.area;
  if (card.kind === "budget_overrun") {
    // Another month's card (left open when the month turned) gets its own month and none of this month's numbers.
    if (!card.viewMonth) {
      return {
        title: card.month
          ? t("financeBudget.pending.overrunOtherTitle", { area: area.name, month: fmt.month(card.month) })
          : t("financeBudget.pending.overrunEarlierTitle", { area: area.name }),
        detail: null,
      };
    }
    return {
      title: t("financeBudget.pending.overrunTitle", { area: area.name }),
      detail: area.plan
        ? t("financeBudget.pending.overrunDetail", { forecast: fmt.money(area.forecastCents), plan: fmt.money(area.plan.amountCents) })
        : null,
    };
  }
  const requested = area.next.requested;
  if (requested && requested.interactionId === card.interactionId) {
    const from = area.next.approved?.amountCents ?? area.plan?.amountCents ?? null;
    return {
      title: t("financeBudget.pending.requestTitle", { area: area.name, month: fmt.month(area.next.month) }),
      detail: from
        ? t("financeBudget.pending.requestDetail", { from: fmt.money(from), to: fmt.money(requested.amountCents) })
        : t("financeBudget.pending.requestDetailNew", { to: fmt.money(requested.amountCents) }),
    };
  }
  if (card.month) return { title: t("financeBudget.pending.requestTitle", { area: area.name, month: fmt.month(card.month) }), detail: null };
  return { title: t("financeBudget.pending.requestTitleNoMonth", { area: area.name }), detail: null };
}

function PendingCards({ view, owner }: { view: BusinessBudgetsView; owner: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const cards = budgetPendingCards(view);
  return (
    <SideSection title={t("financeBudget.pending.title")}>
      {cards.length === 0 ? (
        <p className="text-(length:--text-compact) text-muted-foreground">{t("financeBudget.pending.none")}</p>
      ) : (
        cards.map((card) => {
          const text = pendingText(card, fmt, t);
          return (
            <div key={card.linkId} className="flex flex-col gap-1 border-t border-border py-2.5 first:border-t-0" data-finance-pending={card.kind}>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground" />
                {t("financeBudget.pending.category")} · {owner ? t("financeBudget.pending.mine") : t("financeBudget.pending.owners")}
              </span>
              <span className="text-sm font-medium leading-snug text-foreground">{text.title}</span>
              {text.detail ? <span className="text-(length:--text-compact) leading-snug text-muted-foreground">{text.detail}</span> : null}
              <Link
                to={decisionDetailPath({ subjectKind: "interaction", subjectId: card.interactionId })}
                className="self-start text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline"
              >
                {t("financeBudget.pending.open")}
              </Link>
            </div>
          );
        })
      )}
    </SideSection>
  );
}

function Rules({ view, owner }: { view: BusinessBudgetsView; owner: boolean }) {
  const { t } = useForkTranslation();
  const names = joinNames(budgetMarketingDeciders(view), t("financeBudget.table.or"));
  const rules = [
    owner ? t("financeBudget.rules.approveOwner") : t("financeBudget.rules.approveOther"),
    ...(owner ? [t("financeBudget.rules.ownerDirect")] : []),
    names ? t("financeBudget.rules.marketing", { names }) : t("financeBudget.rules.marketingRoom"),
    t("financeBudget.rules.warn"),
    t("financeBudget.rules.noStop"),
    t("financeBudget.rules.agents"),
    t("financeBudget.rules.expected"),
  ];
  return (
    <SideSection title={t("financeBudget.rules.title")} muted>
      {rules.map((rule) => (
        <div key={rule} className="flex items-start gap-2.5 border-t border-border py-2.5 text-(length:--text-compact) leading-relaxed text-foreground first:border-t-0">
          <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span>{rule}</span>
        </div>
      ))}
    </SideSection>
  );
}

function NoticeBox({ notice, onDismiss }: { notice: BudgetNotice; onDismiss: () => void }) {
  const { t } = useForkTranslation();
  return (
    <ToneBox
      tone={notice.tone === "ok" ? "ok" : "danger"}
      role={notice.tone === "ok" ? "status" : "alert"}
      aria-label={t("financeBudget.notice.label")}
      data-finance-notice={notice.tone}
      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
    >
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground">
        <span>{notice.text}</span>
        {notice.interactionId ? (
          <Link
            to={decisionDetailPath({ subjectKind: "interaction", subjectId: notice.interactionId })}
            className="font-medium text-foreground underline underline-offset-4"
          >
            {t("financeBudget.notice.openCard")}
          </Link>
        ) : null}
      </span>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t("financeBudget.notice.dismiss")} onClick={onDismiss}>
        <X aria-hidden="true" />
      </Button>
    </ToneBox>
  );
}

function withParams(params: URLSearchParams, changes: Record<string, string | null>): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  return next;
}

function canChangeBudgets(access: BusinessFinanceAccess): boolean {
  return access.can.setBudget || access.can.requestBudget;
}

function BudgetView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const wanted = parseFinanceMonth(searchParams.get("month"));
  const dialogOpen = searchParams.get("request") === "new";
  const [notice, setNotice] = useState<BudgetNotice | null>(null);
  const owner = access.role === "owner";

  // The current finance month (no `?month=`): the tiles, the live table and next month's proposals.
  const currentQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, null),
    queryFn: () => businessFinanceApi.budgets(companyId, null),
  });
  const current = currentQuery.data ?? null;
  const currentMonth = current?.month ?? null;
  const nextMonth = currentMonth ? businessAddMonths(currentMonth, 1) : null;
  const previousMonth = currentMonth ? businessAddMonths(currentMonth, -1) : null;
  // Next month: the proposals of the month after it (the third month tab) and the dialog's later month.
  const nextQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, nextMonth ?? "pending"),
    queryFn: () => businessFinanceApi.budgets(companyId, nextMonth),
    enabled: Boolean(nextMonth),
  });
  // The month before: its `next` holds this month's own drafts and open requests (review 1b #5), which the live table
  // and the dialog show. The same query as a past month picked in the header, so the cache is shared.
  const previousQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, previousMonth ?? "pending"),
    queryFn: () => businessFinanceApi.budgets(companyId, previousMonth),
    enabled: Boolean(previousMonth),
  });
  const selected = wanted ?? currentMonth;
  const kind = selected && currentMonth ? budgetViewKind(selected, currentMonth) : null;
  const sourceMonth = selected && currentMonth ? budgetSourceMonth(selected, currentMonth) : null;
  // A past month picked in the header (other than the month before, read above), or a month further ahead from a link.
  const otherMonth =
    sourceMonth && sourceMonth !== currentMonth && sourceMonth !== nextMonth && sourceMonth !== previousMonth ? sourceMonth : null;
  const otherQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, otherMonth ?? "pending"),
    queryFn: () => businessFinanceApi.budgets(companyId, otherMonth),
    enabled: Boolean(otherMonth),
  });
  const sourceQuery =
    sourceMonth === currentMonth ? currentQuery : sourceMonth === nextMonth ? nextQuery : sourceMonth === previousMonth ? previousQuery : otherQuery;
  const sourceView = sourceQuery.data ?? null;

  const invalidate = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]),
    [companyId, queryClient],
  );

  const overrun = useMutation({
    mutationFn: (area: BusinessBudgetsAreaView) =>
      businessFinanceApi.openBudgetOverrun(companyId, { areaId: area.areaId, month: sourceView?.month ?? currentMonth ?? "" }),
    onMutate: () => setNotice(null),
    onSuccess: async (result, area) => {
      setNotice({ tone: "ok", text: t("financeBudget.notice.overrunOpened", { area: area.name }), interactionId: result.link.interactionId });
      await invalidate();
    },
    onError: (error) => setNotice({ tone: "error", text: t("financeBudget.notice.overrunFailed", { reason: financeErrorText(error, t) }) }),
  });

  const copy = useMutation({
    mutationFn: (months: { fromMonth: BusinessMonth; toMonth: BusinessMonth }) => businessFinanceApi.copyBudgetMonth(companyId, months),
    onMutate: () => setNotice(null),
    onSuccess: async (result, months) => {
      setNotice({
        tone: "ok",
        text:
          result.created > 0
            ? t("financeBudget.notice.copied", { count: result.created, from: fmt.month(months.fromMonth), to: fmt.month(months.toMonth) })
            : t("financeBudget.notice.copiedNone", { to: fmt.month(months.toMonth) }),
      });
      await invalidate();
    },
    onError: (error) => setNotice({ tone: "error", text: t("financeBudget.notice.copyFailed", { reason: financeErrorText(error, t) }) }),
  });

  /** Opens the dialog on an area; `month` when it differs from the page's (a current-month draft on the live table). */
  const openDialog = (areaId: string | null = null, month: BusinessMonth | null = null) => {
    setNotice(null);
    setSearchParams(withParams(searchParams, { request: "new", areaId, ...(month ? { month } : {}) }));
  };
  // Closing drops a `month` that only named the current month for the dialog: the page reads no `month` as this month.
  const closeDialog = () =>
    setSearchParams(
      withParams(searchParams, { request: null, areaId: null, ...(wanted && wanted === currentMonth ? { month: null } : {}) }),
      { replace: true },
    );
  const pickMonth = (month: BusinessMonth | null) =>
    setSearchParams(withParams(searchParams, { month: month && month !== currentMonth ? month : null }), { replace: true });

  const onDone = (result: BudgetDialogResult) => {
    closeDialog();
    const month = fmt.month(result.month);
    if (result.kind === "requested") {
      const issue = result.created.issue.identifier;
      setNotice({
        tone: "ok",
        text: issue ? t("financeBudget.notice.requested", { issue }) : t("financeBudget.notice.requestedNoIssue"),
        interactionId: result.created.link.interactionId,
      });
    } else if (result.kind === "set") {
      setNotice({ tone: "ok", text: t("financeBudget.notice.set", { area: result.areaName, month, amount: fmt.money(result.budget.amountCents) }) });
    } else {
      setNotice({ tone: "ok", text: t("financeBudget.notice.draft", { area: result.areaName, month }) });
    }
  };

  const period: FinancePeriod | null =
    current && selected ? { month: selected, asOfDay: current.asOfDay, onChange: pickMonth } : null;
  const tilesView = kind === "past" ? sourceView : current;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <FinanceHeader access={access} tab="budget" period={period} />

      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeBudget.off")} /> : null}
      {notice ? <NoticeBox notice={notice} onDismiss={() => setNotice(null)} /> : null}

      {currentQuery.isPending ? (
        <PageSkeleton variant="dashboard" />
      ) : !current || !selected || !kind ? (
        <EmptyState
          icon={Wallet}
          title={t("financeBudget.loadError")}
          message={financeErrorText(currentQuery.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void currentQuery.refetch()}
        />
      ) : (
        <>
          {currentQuery.isError ? <ErrorNote>{financeErrorText(currentQuery.error, t)}</ErrorNote> : null}
          {tilesView ? <BudgetTiles view={tilesView} past={kind === "past"} owner={owner} /> : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <MonthSwitch
              tabs={budgetMonthTabs({ currentMonth: current.month, selected, views: [current, nextQuery.data, previousQuery.data, otherQuery.data] })}
              onPick={pickMonth}
            />
            {canChangeBudgets(access) ? (
              <Button type="button" onClick={() => openDialog()}>
                <Plus aria-hidden="true" />
                {t("financeBudget.requestButton")}
              </Button>
            ) : null}
          </div>

          {/* Fork (finance, phase 2 polish): the rail stacks below the tables under the xl breakpoint, so the tables keep their width. */}
          <div className="flex flex-col gap-6 xl:flex-row xl:items-start" data-finance-budget-layout="">
            <div className="flex min-w-0 flex-1 flex-col gap-6">
              {kind === "proposal" ? (
                <BudgetNextMonth
                  month={selected}
                  source={sourceView}
                  loading={sourceQuery.isPending && sourceQuery.fetchStatus !== "idle"}
                  error={sourceQuery.error}
                  onRetry={() => void sourceQuery.refetch()}
                  access={access}
                  onOpenDraft={(areaId) => openDialog(areaId)}
                  onCopy={() => copy.mutate({ fromMonth: businessAddMonths(selected, -1), toMonth: selected })}
                  copying={copy.isPending}
                />
              ) : sourceView ? (
                <BudgetAreaTable
                  view={sourceView}
                  kind={kind}
                  access={access}
                  onOpenOverrun={(area) => overrun.mutate(area)}
                  openingOverrunAreaId={overrun.isPending ? (overrun.variables?.areaId ?? null) : null}
                  proposals={kind === "current" ? (previousQuery.data ?? null) : null}
                  onOpenDraft={(areaId) => openDialog(areaId, current.month)}
                />
              ) : sourceQuery.isError ? (
                <EmptyState
                  icon={Wallet}
                  title={t("financeBudget.loadError")}
                  message={financeErrorText(sourceQuery.error, t)}
                  action={t("finance.common.retry")}
                  hideActionIcon
                  onAction={() => void sourceQuery.refetch()}
                />
              ) : (
                <PageSkeleton variant="list" />
              )}
            </div>
            <aside aria-label={t("financeBudget.rules.title")} className="flex w-full flex-col gap-4 xl:w-80 xl:shrink-0">
              <PendingCards view={current} owner={owner} />
              <Rules view={current} owner={owner} />
            </aside>
          </div>
          {/* Fork (finance, phase 2): earlier requests, expected against actual (§4.8), once returns ship (§11.3). */}
          {access.features.returns ? <BudgetHistory view={current} /> : null}
        </>
      )}

      {current ? (
        <BudgetRequestDialog
          open={dialogOpen && canChangeBudgets(access)}
          onOpenChange={(open) => {
            if (!open) closeDialog();
          }}
          companyId={companyId}
          access={access}
          current={current}
          next={nextQuery.data ?? null}
          nextError={nextQuery.data ? null : nextQuery.error}
          onRetryNext={() => void nextQuery.refetch()}
          previous={previousQuery.data ?? null}
          previousError={previousQuery.data ? null : previousQuery.error}
          onRetryPrevious={() => void previousQuery.refetch()}
          initialAreaId={searchParams.get("areaId")}
          initialMonth={wanted}
          onDone={onDone}
        />
      ) : null}
    </div>
  );
}

/**
 * Fork (finance): Bütçe, `/:prefix/finance/budget` (doc §11.1, draft FinansButce). How much each marketing area may
 * spend this month, how much it spent, where it lands at month end and what the next months propose, with the
 * request dialog (`?request=new&areaId=&month=`). Owners and marketing deciders; marketing deciders land here.
 */
export function FinanceBudgetPage() {
  return <FinanceRoute tab="budget">{(context) => <BudgetView {...context} />}</FinanceRoute>;
}
