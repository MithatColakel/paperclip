import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight } from "lucide-react";
import {
  budgetBarTone,
  compareCents,
  type BusinessFinanceAccess,
  type BusinessFinanceSummary,
  type BusinessMonth,
  type DecisionCenterItem,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { departmentsApi } from "../../../api/departments";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { AttentionList } from "./AttentionList";
import { ErrorNote, FinancePill, ToneBox } from "./FinanceBits";
import { ChangePill } from "./OverviewTiles";
import { financeErrorText } from "./finance-errors";
import { financeTabPath, financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import {
  attentionLinkMonth,
  budgetSpentShare,
  moneyCardInteractionIds,
  overviewTileComparison,
  phoneBudgetAlert,
  phoneBudgetHref,
  phoneBudgetWording,
  phoneMoneyCards,
  summaryDayCount,
  summaryIsEmpty,
  visibleAttention,
} from "./overview-model";
import { EmptyMonthNote } from "./EmptyMonthNote";
// Fork (finance, phase 2): the phone's Getiri block and the open stop cards among the money cards.
import { openStopCardInteractionIds } from "./history-model";
import { unknownBudgetCards, unknownMarketingCards } from "./money-tabs-model";
import { useStopCardLinks } from "./useStopCardLinks";
import { PhoneReturnsBlock } from "./ReturnsSummary";
// Fork (finance) plan 2026-12-04 Faz 3: the phone's forecast numbers.
import { PhoneForecastBlock } from "./AdProfitBlock";
import { adProfitShown } from "./forecast-model";

type PhoneView = "summary" | "decisions";
const VIEWS: readonly PhoneView[] = ["summary", "decisions"];

/**
 * The profit card of the draft: profit, margin, income and expenses, with the change against last month. Drawn as the
 * profit tone box of the desktop tiles (green, red for a loss) rather than the draft's inverted card, so it reads the
 * same in light and dark mode.
 */
function ProfitCard({ summary }: { summary: BusinessFinanceSummary }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const labelId = useId();
  const { pnl, comparison } = summary;
  const certainty = summary.certainty;
  const loss = compareCents(pnl.profitCents, "0") < 0;
  // Fork (finance, polish after phase 1b): the desktop tiles' one comparison rule.
  const compare = overviewTileComparison(comparison, "profit");
  const days = summaryDayCount(summary.month, summary.asOfDay);
  const period = summary.partial
    ? t("financeOverview.phone.periodDays", { month: fmt.monthName(summary.month), count: days })
    : fmt.month(summary.month);
  return (
    <section
      aria-labelledby={labelId}
      data-finance-phone="profit"
      className="status-chip status-chip-strong flex flex-col gap-3 rounded-xl border p-4"
      style={financeToneStyle(loss ? "danger" : "ok")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={labelId} className="text-(length:--text-compact) font-medium">
          {loss ? t("financeOverview.phone.lossLabel", { period }) : t("financeOverview.phone.profitLabel", { period })}
        </span>
        {compare.kind === "change" ? (
          <span className="inline-flex flex-wrap items-center gap-1 text-xs text-foreground">
            {t(summary.partial ? "financeOverview.tiles.vsSameDay" : "financeOverview.tiles.vsMonth", {
              month: fmt.monthName(compare.month),
            })}
            <ChangePill value={compare.percent} goodWhenUp />
          </span>
        ) : compare.kind === "noBase" ? (
          <span className="text-xs text-foreground" data-finance-tile-compare="none">
            {t("financeOverview.tiles.noBase", { month: fmt.monthName(compare.month) })}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-3xl font-bold tabular-nums">{fmt.money(pnl.profitCents)}</span>
        <span className="text-(length:--text-compact) text-foreground">
          {t("financeOverview.phone.margin", { margin: fmt.percent(pnl.marginPercent) })}
        </span>
      </div>
      <FinancePill tone={certainty === "final" ? "ok" : "warn"} className="self-start" data-finance-month-certainty={certainty}>
        {certainty === "final" ? t("financeOverview.breakdown.monthFinal") : t("financeOverview.breakdown.monthEstimated")}
      </FinancePill>
      <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-foreground">
        <div data-finance-phone="income" className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("financeOverview.phone.income")}</span>
          <span className="text-base font-semibold tabular-nums">{fmt.money(pnl.income.totalCents)}</span>
        </div>
        <div data-finance-phone="expense" className="flex flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("financeOverview.phone.expense")}</span>
          <span className="text-base font-semibold tabular-nums">{fmt.money(pnl.expense.totalCents)}</span>
        </div>
      </div>
    </section>
  );
}

/** "Pazarlama bütçesi": spent against this month's plan with the month-end forecast, and the area that fills soonest. */
function BudgetBlock({
  companyId,
  month,
  onDecide,
}: {
  companyId: string;
  month: BusinessMonth | null;
  onDecide: () => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const budgetsQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, month),
    queryFn: () => businessFinanceApi.budgets(companyId, month),
  });
  const budgets = budgetsQuery.data;
  const alert = phoneBudgetAlert(budgets);
  const budgetPath = financeTabPath("budget");
  const totals = budgets?.totals;
  const hasPlan = totals ? compareCents(totals.planCents, "0") > 0 : false;
  const tone = totals && hasPlan ? budgetBarTone({ planCents: totals.planCents, forecastCents: totals.forecastCents, warn: false }) : "neutral";
  // A past month's budget is a result, not a forecast (review 1b #20).
  const wording = budgets ? phoneBudgetWording(budgets, alert) : { past: false, alert: null };
  const alertText = !alert
    ? null
    : wording.alert === "filled"
      ? t("financeOverview.phone.budgetAlertFilled", { area: alert.area.name, day: fmt.day(alert.area.fillDay!) })
      : wording.alert === "overPast"
        ? t("financeOverview.phone.budgetAlertOverPast", { area: alert.area.name })
        : wording.alert === "fillsOn"
          ? t("financeOverview.phone.budgetAlert", { area: alert.area.name, day: fmt.day(alert.area.fillDay!) })
          : t("financeOverview.phone.budgetAlertNoDay", { area: alert.area.name });

  return (
    <section aria-labelledby={titleId} data-finance-phone="budget" className="flex flex-col gap-2.5 rounded-xl border border-border px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeOverview.phone.budgetTitle")}
        </h2>
        {totals && hasPlan ? (
          <span className="text-xs text-muted-foreground" data-finance-phone-forecast={wording.past ? "past" : "forecast"}>
            {t(wording.past ? "financeOverview.phone.budgetMonthEnd" : "financeOverview.phone.budgetForecast", {
              amount: fmt.money(totals.forecastCents),
            })}
          </span>
        ) : null}
      </div>
      {budgetsQuery.isLoading && !budgets ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("financeOverview.phone.budgetLoading")}
        </p>
      ) : !budgets || !totals ? (
        <ErrorNote>{t("financeOverview.phone.budgetError", { reason: financeErrorText(budgetsQuery.error, t) })}</ErrorNote>
      ) : hasPlan ? (
        <>
          <div className="flex flex-wrap items-baseline gap-1.5">
            <span className="text-xl font-semibold text-foreground tabular-nums">{fmt.money(totals.spentCents)}</span>
            <span className="text-sm text-muted-foreground">{t("financeOverview.phone.budgetSpent", { plan: fmt.money(totals.planCents) })}</span>
          </div>
          <div
            role="img"
            aria-label={t("financeOverview.phone.budgetBar", { percent: fmt.percent(totals.spentPercent) })}
            data-finance-budget-tone={tone}
            className="h-1.5 rounded-full bg-muted"
          >
            <div
              className={cn("h-1.5 rounded-full", tone === "neutral" ? "bg-foreground" : "status-fill")}
              style={{
                width: `${budgetSpentShare(totals)}%`,
                ...(tone === "over" ? financeToneStyle("danger") : tone === "warn" ? financeToneStyle("warn") : {}),
              }}
            />
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {wording.past && budgets
            ? t("financeOverview.phone.budgetNoPlanPast", { month: fmt.month(budgets.month), spent: fmt.money(totals.spentCents) })
            : t("financeOverview.phone.budgetNoPlan", { spent: fmt.money(totals.spentCents) })}
        </p>
      )}
      {alert ? (
        <ToneBox tone="warn" data-finance-phone="budget-alert" className="flex items-center gap-2 px-2.5 py-2">
          <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 text-(length:--text-compact) font-medium leading-snug text-foreground">
            {alertText}
            {alert.others > 0 ? ` · ${t("financeOverview.phone.budgetAlertMore", { count: alert.others })}` : null}
          </span>
          {alert.interactionId ? (
            <Button type="button" variant="ghost" size="sm" onClick={onDecide} data-finance-phone="decide">
              {t("financeOverview.phone.budgetDecision")}
              <ChevronRight aria-hidden="true" />
            </Button>
          ) : budgetPath ? (
            <Button asChild variant="ghost" size="sm">
              <Link to={phoneBudgetHref(budgetPath, budgets)} data-finance-phone="open-budget">
                {t("financeOverview.phone.openBudget")}
                <ChevronRight aria-hidden="true" />
              </Link>
            </Button>
          ) : null}
        </ToneBox>
      ) : null}
    </section>
  );
}

/** One money card: its category, question and what it would do; it opens in the Decision Center card. */
function MoneyCardRow({ item, timeZone }: { item: DecisionCenterItem; timeZone: string }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const question = item.card?.question ?? item.title ?? t("financeOverview.phone.untitled");
  return (
    <li>
      <Link
        to={decisionDetailPath(item)}
        aria-label={t("financeOverview.phone.openCard", { question })}
        data-finance-card={item.subjectId}
        className="flex min-h-16 items-center gap-3 rounded-xl border border-border px-4 py-3 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-sm font-semibold leading-snug text-foreground">{question}</span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {item.category ? (
              <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{t(`categories.${item.category}`)}</span>
            ) : null}
            {item.deadlineAt ? <span>{t("financeOverview.phone.deadline", { when: fmt.when(item.deadlineAt, timeZone) })}</span> : null}
          </span>
          {item.card?.what ? <span className="line-clamp-2 text-xs text-muted-foreground">{item.card.what}</span> : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/** "Kararlar": the viewer's open money cards of Finans; each opens its card in the Decision Center (answers stay there). */
function DecisionsPanel({
  cards,
  loading,
  error,
  budgetsError,
  linksError = null,
  onRetryLinks,
  budgetLinksError = null,
  onRetryBudgetLinks,
  timeZone,
}: {
  cards: readonly DecisionCenterItem[];
  loading: boolean;
  /** The Decision Center could not be read: nothing can be listed. */
  error: unknown;
  /** `GET /budgets` failed: budget requests and overruns may be missing from the list, so the page says so. */
  budgetsError: unknown;
  /** A marketing card's decision link could not be read (phase-2 integration): a stop card may be missing. */
  linksError?: unknown;
  onRetryLinks?: () => void;
  /** A budget card's decision link could not be read (phase-2 integration): a campaign's budget request may be missing. */
  budgetLinksError?: unknown;
  onRetryBudgetLinks?: () => void;
  timeZone: string;
}) {
  const { t } = useForkTranslation();
  if (loading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("financeOverview.phone.decisionsLoading")}
      </p>
    );
  }
  if (error) return <ErrorNote>{t("financeOverview.phone.decisionsError", { reason: financeErrorText(error, t) })}</ErrorNote>;
  return (
    <div className="flex flex-col gap-3">
      {budgetsError ? (
        <ErrorNote>{t("financeOverview.phone.budgetError", { reason: financeErrorText(budgetsError, t) })}</ErrorNote>
      ) : null}
      {linksError ? (
        <span className="flex flex-wrap items-center gap-2" data-finance-phone-link-error="">
          <ErrorNote>{t("financeTabs.room.decisions.linkError", { reason: financeErrorText(linksError, t) })}</ErrorNote>
          {onRetryLinks ? (
            <Button type="button" variant="ghost" size="sm" onClick={onRetryLinks}>
              {t("finance.common.retry")}
            </Button>
          ) : null}
        </span>
      ) : null}
      {budgetLinksError ? (
        <span className="flex flex-wrap items-center gap-2" data-finance-phone-budget-link-error="">
          <ErrorNote>{t("financeOverview.phone.budgetLinkError", { reason: financeErrorText(budgetLinksError, t) })}</ErrorNote>
          {onRetryBudgetLinks ? (
            <Button type="button" variant="ghost" size="sm" onClick={onRetryBudgetLinks}>
              {t("finance.common.retry")}
            </Button>
          ) : null}
        </span>
      ) : null}
      <p data-finance-phone="decisions-intro" className="text-(length:--text-compact) text-muted-foreground">
        {cards.length > 0 ? t("financeOverview.phone.decisionsIntro", { count: cards.length }) : t("financeOverview.phone.decisionsNone")}
      </p>
      {cards.length > 0 ? (
        <ul className="flex flex-col gap-2.5">
          {cards.map((item) => (
            <MoneyCardRow key={`${item.subjectKind}:${item.subjectId}`} item={item} timeZone={timeZone} />
          ))}
        </ul>
      ) : null}
      <span className="text-xs text-muted-foreground">{t("financeOverview.phone.decisionsHint")}</span>
      <Link to="/decision-center" className="text-(length:--text-compact) font-medium underline underline-offset-4">
        {t("financeOverview.phone.openCenter")}
      </Link>
    </div>
  );
}

/**
 * Fork (finance): Genel bakış below 768 px (doc §11.1, draft TelefonFinans). A segmented "Özet · Kararlar": the summary
 * (the profit card, the marketing budget with the area that fills soonest, and the items that need attention), and the
 * viewer's open money cards of Finans (budget requests, overruns, stop cards), each opening its Decision Center card,
 * where it is answered. The draft's answer buttons, "Geri al" and "Başka tutar yaz" are not drawn (answers are final
 * and stay in the Decision Center, doc §11.4). Once returns ship (phase 2), the Getiri block (`PhoneReturnsBlock`)
 * sits under the budget, and open stop cards join the money cards. Fork (finance) plan 2026-12-04 Faz 3: under it the
 * 1-year forecast's three numbers (`PhoneForecastBlock`) while the month has ad spend.
 */
export function FinancePhoneSummary({
  access,
  companyId,
  month,
  summary,
}: {
  access: BusinessFinanceAccess;
  companyId: string;
  /** The page's `?month=` (null: the current finance month), so the budget read shares Bütçe's cache. */
  month: BusinessMonth | null;
  summary: BusinessFinanceSummary;
}) {
  const { t } = useForkTranslation();
  const [view, setView] = useState<PhoneView>("summary");
  const tabRefs = useRef<Record<PhoneView, HTMLButtonElement | null>>({ summary: null, decisions: null });
  const baseId = useId();
  const tabId = (key: PhoneView) => `${baseId}-tab-${key}`;
  const panelId = `${baseId}-panel`;

  // The same reads as Bütçe and the Decision Center badge, so the caches are shared.
  const budgetsQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, month),
    queryFn: () => businessFinanceApi.budgets(companyId, month),
  });
  const centerQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "mine"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "mine"),
  });
  // Fork (finance, phase 2): Getiri's read (the same query as Getiri and Ayarlar), once returns ship (§11.3).
  const returnsOn = access.features.returns === true;
  const returnsQuery = useQuery({
    queryKey: queryKeys.businessFinance.returns(companyId, month),
    queryFn: () => businessFinanceApi.returns(companyId, month),
    enabled: returnsOn,
  });
  const returnsView = returnsOn ? returnsQuery.data : undefined;
  const cardIds = useMemo(() => {
    const ids = moneyCardInteractionIds({ budgets: budgetsQuery.data, attention: summary.attention });
    // Open stop cards of the returns rows are money decisions too.
    for (const id of openStopCardInteractionIds(returnsView)) ids.add(id);
    return ids;
  }, [budgetsQuery.data, returnsView, summary.attention]);
  // Phase-2 integration: a stop card whose campaign has no returns row this month is found through its decision link.
  // It waits for Getiri's read, whose rows already name most stop cards.
  const returnsSettled = returnsOn && !returnsQuery.isPending;
  const stopCandidates = useMemo(
    () => (returnsSettled ? unknownMarketingCards(centerQuery.data?.items ?? [], cardIds) : []),
    [cardIds, centerQuery.data?.items, returnsSettled],
  );
  const stopLinks = useStopCardLinks(companyId, stopCandidates);
  // Phase-2 integration: a Paperclip campaign's own budget request is not in `GET /budgets` (areas only); its decision
  // link names it. Read once Bütçe's read settled, whose areas already name the other budget cards.
  const budgetsSettled = !budgetsQuery.isPending;
  const budgetCandidates = useMemo(
    () => (budgetsSettled ? unknownBudgetCards(centerQuery.data?.items ?? [], cardIds) : []),
    [budgetsSettled, cardIds, centerQuery.data?.items],
  );
  const budgetLinks = useStopCardLinks(companyId, budgetCandidates);
  const cards = phoneMoneyCards(
    centerQuery.data?.items ?? [],
    new Set([...cardIds, ...stopLinks.stops.keys(), ...budgetLinks.budgetCards]),
  );
  const attention = useMemo(() => visibleAttention(summary.attention, access.features), [access.features, summary.attention]);

  const select = (next: PhoneView) => {
    setView(next);
    tabRefs.current[next]?.focus();
  };
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const index = VIEWS.indexOf(view);
    const next =
      event.key === "Home" ? VIEWS[0]! : event.key === "End" ? VIEWS[VIEWS.length - 1]! : VIEWS[(index + (event.key === "ArrowRight" ? 1 : VIEWS.length - 1)) % VIEWS.length]!;
    select(next);
  };

  return (
    <div data-finance-phone-summary="" className="flex flex-col gap-3">
      <div role="tablist" aria-label={t("financeOverview.phone.views")} className="flex gap-0.5 rounded-lg bg-muted p-0.5">
        {VIEWS.map((key) => {
          const active = key === view;
          return (
            <button
              key={key}
              ref={(element) => {
                tabRefs.current[key] = element;
              }}
              type="button"
              role="tab"
              id={tabId(key)}
              aria-selected={active}
              aria-controls={panelId}
              tabIndex={active ? 0 : -1}
              data-finance-phone-tab={key}
              onClick={() => setView(key)}
              onKeyDown={onTabKey}
              className={cn(
                "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-background font-semibold shadow-sm" : "font-medium",
              )}
            >
              {key === "summary" ? t("financeOverview.phone.summary") : t("financeOverview.phone.decisions")}
              {key === "decisions" && cards.length > 0 ? (
                <span
                  className={cn(
                    "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold",
                    active ? "bg-foreground text-background" : "bg-border text-foreground",
                  )}
                >
                  <span aria-hidden="true">{cards.length}</span>
                  <span className="sr-only">{t("financeOverview.phone.decisionsCount", { count: cards.length })}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={panelId} aria-labelledby={tabId(view)} data-finance-phone-panel={view} className="flex flex-col gap-3">
        {view === "summary" ? (
          <>
            {summary.pnl.grossWarning ? (
              <ToneBox tone="warn" role="note" className="px-3 py-2 text-(length:--text-compact) text-foreground">
                {t("financeOverview.grossWarning")}
              </ToneBox>
            ) : null}
            {summaryIsEmpty(summary) ? <EmptyMonthNote summary={summary} /> : <ProfitCard summary={summary} />}
            <BudgetBlock companyId={companyId} month={month} onDecide={() => select("decisions")} />
            {returnsOn ? (
              <PhoneReturnsBlock view={returnsView} loading={returnsQuery.isLoading} error={returnsQuery.error} />
            ) : null}
            {/* Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast's three numbers (estimates). */}
            <PhoneForecastBlock companyId={companyId} month={month} hasAdSpend={adProfitShown(access, summary)} />
            <AttentionList items={attention} compact month={attentionLinkMonth(summary)} />
          </>
        ) : (
          <DecisionsPanel
            cards={cards}
            loading={(centerQuery.isLoading && !centerQuery.data) || (budgetsQuery.isLoading && !budgetsQuery.data)}
            error={centerQuery.data ? null : centerQuery.error}
            budgetsError={budgetsQuery.data ? null : budgetsQuery.error}
            linksError={stopLinks.error}
            onRetryLinks={stopLinks.retry}
            budgetLinksError={budgetLinks.error}
            onRetryBudgetLinks={budgetLinks.retry}
            timeZone={summary.financeTimeZone}
          />
        )}
      </div>
    </div>
  );
}
