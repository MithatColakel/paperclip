import { useCallback, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  compareCents,
  formatPercent,
  formatRatio,
  type BusinessBudgetsView,
  type BusinessFinanceAccess,
  type BusinessMonth,
  type BusinessReturnsView,
  type DepartmentSummary,
} from "@paperclipai/shared";
import { useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { businessFinanceApi } from "../../../api/business-finance";
import { departmentsApi } from "../../../api/departments";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { PeriodPicker } from "./FinanceHeader";
import { budgetViewKind, type BudgetViewKind } from "./budget-model";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import { currentFinanceMonth, parseFinanceMonth } from "./finance-model";
import { MoneyTile } from "./MoneyTabBits";
import { STOP_CARD_COOLDOWN_DAYS, roomFinanceCards, roomLossNote, stopCardCandidates } from "./money-tabs-model";
import { areaTargetMap } from "./returns-model";
import { useStopCardLinks } from "./useStopCardLinks";
import { RoomMoneyAside } from "./RoomMoneyAside";
import { RoomMoneyBudget } from "./RoomMoneyBudget";
import { RoomReturnsTable } from "./RoomReturnsTable";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function SectionFailure({ title, error, onRetry, block }: { title: string; error: unknown; onRetry: () => void; block: string }) {
  const { t } = useForkTranslation();
  return (
    <div role="alert" data-finance-block={block} data-finance-failed="" className="flex flex-col gap-2 rounded-xl border border-border bg-card px-5 py-4">
      <span className="text-sm font-semibold text-foreground">{title}</span>
      <ErrorNote>{financeErrorText(error, t)}</ErrorNote>
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={onRetry}>
        {t("finance.common.retry")}
      </Button>
    </div>
  );
}

function lossNote(returns: BusinessReturnsView, fmt: FinanceFormat, t: Translate): string {
  const note = roomLossNote(returns);
  if (note.kind === "none") return t("financeTabs.room.tiles.lossNone");
  if (note.kind === "many") return t("financeTabs.room.tiles.lossMany", { count: note.count, waiting: note.waiting });
  // Decision C: after "Devam et" the tile names the day the 14-day wait ends; once it ended the row has no decision.
  const state =
    note.decision === "open"
      ? t("financeTabs.room.tiles.lossWaiting")
      : note.decision === "stopped"
        ? t("financeTabs.room.tiles.lossStopped")
        : note.decision === "kept"
          ? note.keptUntil
            ? t("financeTabs.room.tiles.lossKeptUntil", { day: fmt.day(note.keptUntil) })
            : t("financeTabs.room.tiles.lossKept", { count: STOP_CARD_COOLDOWN_DAYS })
          : t("financeTabs.room.tiles.lossNoCard");
  return `${note.name} · ${state}`;
}

function RoomTiles({
  budgets,
  budgetsFailed,
  onRetryBudgets,
  returns,
  returnsFailed,
  kind,
  fmt,
}: {
  budgets: BusinessBudgetsView | null;
  /** Review 2 #19: `GET /budgets` failed; the two budget tiles say so (with a retry) instead of "Yükleniyor…". */
  budgetsFailed: boolean;
  onRetryBudgets: () => void;
  returns: BusinessReturnsView | null;
  returnsFailed: boolean;
  kind: BudgetViewKind;
  fmt: FinanceFormat;
}) {
  const { t } = useForkTranslation();
  const totals = budgets?.totals ?? null;
  const hasPlan = totals !== null && compareCents(totals.planCents, "0") > 0;
  const month = budgets?.month ?? returns?.month ?? null;
  const waitingBudgets = budgetsFailed ? t("financeTabs.room.tiles.budgetUnavailable") : t("financeTabs.room.loading");
  const waitingReturns = returnsFailed ? t("financeTabs.room.tiles.returnsUnavailable") : t("financeTabs.room.loading");
  const lossPositive = returns !== null && compareCents(returns.summary.lossSpendCents, "0") > 0;
  return (
    <section aria-label={t("financeTabs.room.tiles.label")} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <MoneyTile
        tileKey="spent"
        label={kind === "past" && month ? t("financeTabs.room.tiles.spentMonth", { month: fmt.month(month) }) : t("financeTabs.room.tiles.spent")}
        value={totals ? fmt.money(totals.spentCents) : "—"}
        note={
          !totals
            ? waitingBudgets
            : hasPlan
              ? t("financeTabs.room.tiles.spentNote", {
                  plan: fmt.money(totals.planCents),
                  percent: formatPercent(totals.spentPercent, { locale: fmt.locale }),
                })
              : t("financeTabs.room.tiles.noPlan")
        }
        action={
          !totals && budgetsFailed ? (
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={onRetryBudgets} data-finance-tile-retry="budget">
              {t("finance.common.retry")}
            </Button>
          ) : null
        }
      />
      <MoneyTile
        tileKey="forecast"
        label={kind === "past" ? t("financeTabs.room.tiles.monthEnd") : t("financeTabs.room.tiles.forecast")}
        value={totals ? fmt.money(totals.forecastCents) : "—"}
        note={
          !totals
            ? waitingBudgets
            : !hasPlan
              ? t("financeTabs.room.tiles.noPlan")
              : totals.areasOver > 0
                ? t(kind === "past" ? "financeTabs.room.tiles.forecastOverPast" : "financeTabs.room.tiles.forecastOver", {
                    plan: fmt.money(totals.planCents),
                    count: totals.areasOver,
                  })
                : t("financeTabs.room.tiles.forecastWithin", { plan: fmt.money(totals.planCents) })
        }
      />
      <MoneyTile
        tileKey="return30"
        label={t("financeTabs.room.tiles.return30")}
        value={returns ? formatRatio(returns.summary.adReturn30, { locale: fmt.locale }) : "—"}
        note={
          returns
            ? t("financeTabs.room.tiles.return30Note", { month: fmt.month(returns.month), amount: fmt.money(returns.summary.adSpendCents) })
            : waitingReturns
        }
      />
      <MoneyTile
        tileKey="loss"
        label={t("financeTabs.room.tiles.loss")}
        value={returns ? fmt.money(returns.summary.lossSpendCents) : "—"}
        valueTone={lossPositive ? "danger" : null}
        note={returns ? lossNote(returns, fmt, t) : waitingReturns}
      />
    </section>
  );
}

/**
 * Fork (finance, phase 2): the marketing room's "Para" tab (doc §4.3–§4.6, §10.4, §11.1, draft FinansPazarlama), inside
 * `RoomPage` (`?tab=money`, `&month=`): what the marketing room needs without the company P&L. It reads `GET /budgets`
 * (this month's budget per area, the forecast and next month's proposal), `GET /returns` (whether running work pays
 * back, with the verdicts and the stop cards) and the Decision Center (the room's open finance cards, answered there,
 * H10). Each read fails on its own, with the code's text and a retry; the draft's "Değerler örnektir", hard-coded
 * people and "Geri al" are dropped (§11.3, §11.4 #2).
 */
export function RoomMoneyTab({ companyId, room, access }: { companyId: string; room: DepartmentSummary; access: BusinessFinanceAccess }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const budgetsQuery = useQuery({
    queryKey: queryKeys.businessFinance.budgets(companyId, month),
    queryFn: () => businessFinanceApi.budgets(companyId, month),
    retry: false,
  });
  const returnsQuery = useQuery({
    queryKey: queryKeys.businessFinance.returns(companyId, month),
    queryFn: () => businessFinanceApi.returns(companyId, month),
    retry: false,
  });
  // Review 2 #16: a stop card's bars are drawn against its campaign's area's own target, as the verdict and the card.
  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, true),
    queryFn: () => businessFinanceApi.areas(companyId, { includeArchived: true }),
    retry: false,
  });
  const areaTargets = useMemo(() => (areasQuery.data ? areaTargetMap(areasQuery.data.areas) : null), [areasQuery.data]);
  // The room page reads the same Decision Center list (same key), so this shares its cache.
  const decisionsQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "all"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "all"),
  });

  const budgets = budgetsQuery.data ?? null;
  const returns = returnsQuery.data ?? null;
  const asOfDay = budgets?.asOfDay ?? returns?.asOfDay ?? null;
  const viewMonth: BusinessMonth | null = budgets?.month ?? returns?.month ?? month;
  const kind: BudgetViewKind = asOfDay && viewMonth ? budgetViewKind(viewMonth, currentFinanceMonth(asOfDay)) : "current";
  // A stop card whose campaign has no returns row this month is found through its decision link (phase-2 integration):
  // each open marketing card the viewer may answer that no row or budget link names is read once, under the money
  // block's own query key (the Decision Center reads the same). It waits for both reads (a failed one names nothing, so
  // its cards are read through their links too).
  const readsSettled = !budgetsQuery.isPending && !returnsQuery.isPending;
  const candidates = useMemo(
    () => (readsSettled ? stopCardCandidates({ items: decisionsQuery.data?.items ?? [], returns, budgets }) : []),
    [decisionsQuery.data, returns, budgets, readsSettled],
  );
  const links = useStopCardLinks(companyId, candidates);
  const cards = roomFinanceCards({ items: decisionsQuery.data?.items ?? [], returns, budgets, linkedStops: links.stops });
  const changeMonth = useCallback(
    (next: BusinessMonth | null) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next) params.set("month", next);
          else params.delete("month");
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  let budgetBlock: ReactNode;
  if (budgetsQuery.isError) {
    budgetBlock = (
      <SectionFailure block="room-budget" title={t("financeTabs.room.budget.loadError")} error={budgetsQuery.error} onRetry={() => void budgetsQuery.refetch()} />
    );
  } else if (!budgets) {
    budgetBlock = <p className="text-sm text-muted-foreground">{t("financeTabs.room.loading")}</p>;
  } else {
    budgetBlock = <RoomMoneyBudget view={budgets} kind={kind} access={access} />;
  }
  let returnsBlock: ReactNode;
  if (returnsQuery.isError) {
    returnsBlock = (
      <SectionFailure block="room-returns" title={t("financeTabs.room.returns.loadError")} error={returnsQuery.error} onRetry={() => void returnsQuery.refetch()} />
    );
  } else if (!returns) {
    returnsBlock = <p className="text-sm text-muted-foreground">{t("financeTabs.room.loading")}</p>;
  } else {
    returnsBlock = (
      <RoomReturnsTable returns={returns} access={access} monthQuery={kind === "current" ? "" : `?month=${encodeURIComponent(returns.month)}`} />
    );
  }

  return (
    <div className="flex flex-col gap-6" data-finance-room-money="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-base font-semibold text-foreground">{t("financeTabs.room.title")}</h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeTabs.room.subtitle")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-(length:--text-compact) text-muted-foreground">{t("finance.header.currency")}</span>
          {asOfDay && viewMonth ? <PeriodPicker period={{ month: viewMonth, asOfDay, onChange: changeMonth }} /> : null}
        </div>
      </div>

      <RoomTiles
        budgets={budgets}
        budgetsFailed={budgetsQuery.isError}
        onRetryBudgets={() => void budgetsQuery.refetch()}
        returns={returns}
        returnsFailed={returnsQuery.isError}
        kind={kind}
        fmt={fmt}
      />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {budgetBlock}
          {returnsBlock}
        </div>
        <RoomMoneyAside
          room={room}
          access={access}
          returns={returns}
          cards={cards}
          stopLinks={links.stops}
          areaTargets={areaTargets}
          areaTargetsFailed={areasQuery.isError}
          decisionsState={{
            loading: decisionsQuery.isLoading,
            error: decisionsQuery.isError ? decisionsQuery.error : null,
            retry: () => void decisionsQuery.refetch(),
          }}
          linkState={{ error: links.error, retry: links.retry }}
        />
      </div>
    </div>
  );
}
