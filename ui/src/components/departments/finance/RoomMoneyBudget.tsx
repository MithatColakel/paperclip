import { useId } from "react";
import { Plus } from "lucide-react";
import {
  budgetBarTone,
  compareCents,
  formatPercent,
  subtractCents,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessFinanceAccess,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { BudgetSpendBar } from "./BudgetAreaTable";
import { FinancePill } from "./FinanceBits";
import { BUDGET_BAR_HUE, budgetAreaBarTone, budgetPacePill, type BudgetViewKind } from "./budget-model";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import { FINANCE_BUDGET_PATH, financeHueStyle, financeToneIconColor } from "./finance-model";
import { roomProposalNote } from "./money-tabs-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function forecastText(area: BusinessBudgetsAreaView, kind: BudgetViewKind, fmt: FinanceFormat, t: Translate): string {
  if (kind === "past") return t("financeTabs.room.budget.monthEnd", { amount: fmt.money(area.forecastCents) });
  const parts = [t("financeTabs.room.budget.forecast", { amount: fmt.money(area.forecastCents) })];
  if (area.fillDay && area.filled) parts.push(t("financeTabs.room.budget.filledOn", { day: fmt.day(area.fillDay) }));
  else if (area.fillDay && area.paceStatus === "will_exceed") parts.push(t("financeTabs.room.budget.fillsOn", { day: fmt.day(area.fillDay) }));
  if (area.paceStatus === "not_started") parts.push(t("financeTabs.room.budget.noSpendYet"));
  if (area.missingDays > 0) parts.push(t("financeTabs.room.budget.missing", { count: area.missingDays }));
  return parts.join(" · ");
}

function AreaBlock({ area, kind, elapsed }: { area: BusinessBudgetsAreaView; kind: BudgetViewKind; elapsed: string | null }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const pill = budgetPacePill(area);
  const tone = budgetAreaBarTone(area);
  const over = area.plan !== null && compareCents(area.forecastCents, area.plan.amountCents) > 0;
  const forecast = forecastText(area, kind, fmt, t);
  const label = area.plan
    ? t("financeTabs.room.budget.barLabel", { spent: fmt.money(area.spentCents), plan: fmt.money(area.plan.amountCents), forecast })
    : t("financeTabs.room.budget.barLabelNoPlan", { spent: fmt.money(area.spentCents) });
  return (
    <li data-finance-room-area={area.areaId} className="flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{area.name}</span>
        <span className="text-(length:--text-compact) tabular-nums text-muted-foreground" data-finance-room-area-figures="">
          {area.plan ? (
            <>
              <span className="font-semibold text-foreground">{fmt.money(area.spentCents)}</span>
              {" / "}
              {fmt.money(area.plan.amountCents)}
              {" · "}
              <span className="font-semibold text-foreground">{formatPercent(area.spentPercent, { locale: fmt.locale })}</span>
            </>
          ) : (
            t("financeTabs.room.budget.noPlanFigures", { spent: fmt.money(area.spentCents) })
          )}
        </span>
      </div>
      <BudgetSpendBar percent={area.spentPercent} hue={BUDGET_BAR_HUE[tone]} label={label} markerPercent={elapsed} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className="text-(length:--text-compact) text-muted-foreground"
          style={over ? { color: financeToneIconColor("danger") } : undefined}
          data-finance-room-area-forecast=""
        >
          {forecast}
        </span>
        <FinancePill tone={pill.tone} data-finance-pace={pill.key}>
          {t(`financeBudget.pace.${pill.key}`, { day: pill.day ? fmt.day(pill.day) : "" })}
        </FinancePill>
      </div>
    </li>
  );
}

/**
 * Fork (finance, phase 2): "Bu ayın bütçesi" of the marketing room's "Para" tab (doc §4.3, §11.1, draft FinansPazarlama),
 * from `GET /budgets`. Each area: spent against its plan with the one bar rule of Bütçe (red when the forecast passes the
 * plan, amber at the warning, otherwise neutral; the tick is the month's elapsed share, §4.3 item 10), its forecast and
 * the Bütçe status pill; then the total and next month's proposal. The legend never prints the warning percent
 * (settings are owner-only, §11.1), and nobody is named ("şirketin sahibi").
 */
export function RoomMoneyBudget({
  view,
  kind,
  access,
}: {
  view: BusinessBudgetsView;
  kind: BudgetViewKind;
  access: BusinessFinanceAccess;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const elapsed = kind === "current" ? view.monthElapsedPercent : null;
  const totals = view.totals;
  const hasPlan = compareCents(totals.planCents, "0") > 0;
  const totalTone = budgetBarTone({ planCents: hasPlan ? totals.planCents : null, forecastCents: totals.forecastCents, warn: false });
  const proposal = kind === "past" ? null : roomProposalNote(view);
  const owner = access.role === "owner";
  const monthQuery = kind === "current" ? "" : `?month=${encodeURIComponent(view.month)}`;
  const totalForecast = (() => {
    if (kind === "past") return t("financeTabs.room.budget.monthEnd", { amount: fmt.money(totals.forecastCents) });
    const base = t("financeTabs.room.budget.forecast", { amount: fmt.money(totals.forecastCents) });
    if (!hasPlan) return base;
    const within = compareCents(totals.forecastCents, totals.planCents) <= 0
      ? t("financeTabs.room.budget.withinPlan")
      : t("financeTabs.room.budget.overPlan", { amount: fmt.money(subtractCents(totals.forecastCents, totals.planCents)) });
    const parts = [base, within];
    if (totals.areasOver > 0) parts.push(t("financeTabs.room.budget.areasOver", { count: totals.areasOver }));
    return parts.join(" · ");
  })();

  return (
    <section aria-labelledby={titleId} data-finance-block="room-budget" className="flex flex-col gap-4 rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {kind === "current" ? t("financeTabs.room.budget.title") : t("financeTabs.room.budget.titleMonth", { month: fmt.month(view.month) })}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">
            {t("financeTabs.room.budget.subtitle", { month: fmt.month(view.month), count: view.areas.length })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link to={`${FINANCE_BUDGET_PATH}${monthQuery}`} className="text-(length:--text-compact) font-medium text-foreground underline underline-offset-4">
            {t("financeTabs.room.budget.openBudget")}
          </Link>
          {access.can.requestBudget || access.can.setBudget ? (
            <Button asChild variant="outline" size="sm">
              <Link to={`${FINANCE_BUDGET_PATH}?request=new`}>
                <Plus aria-hidden="true" />
                {owner ? t("financeTabs.room.budget.changeBudget") : t("financeTabs.room.budget.request")}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
      {view.areas.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-finance-room-no-areas="">
          {t("financeBudget.table.emptyTitle")} {owner ? t("financeBudget.table.emptyOwner") : t("financeBudget.table.emptyOther")}
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label={t("financeTabs.room.budget.areasLabel")}>
            {view.areas.map((area) => (
              <AreaBlock key={area.areaId} area={area} kind={kind} elapsed={elapsed} />
            ))}
          </ul>
          <div className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3.5 py-3" data-finance-room-total="">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">{t("financeTabs.room.budget.total")}</span>
              <span className="text-(length:--text-compact) tabular-nums text-muted-foreground">
                <span className="font-semibold text-foreground">{fmt.money(totals.spentCents)}</span>
                {hasPlan ? (
                  <>
                    {" / "}
                    {fmt.money(totals.planCents)}
                    {" · "}
                    <span className="font-semibold text-foreground">{formatPercent(totals.spentPercent, { locale: fmt.locale })}</span>
                  </>
                ) : null}
              </span>
            </div>
            <BudgetSpendBar
              percent={totals.spentPercent}
              hue={BUDGET_BAR_HUE[totalTone]}
              label={t("financeTabs.room.budget.totalBarLabel", {
                spent: fmt.money(totals.spentCents),
                plan: fmt.money(totals.planCents),
                forecast: fmt.money(totals.forecastCents),
              })}
              markerPercent={elapsed}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-(length:--text-compact) text-muted-foreground" data-finance-room-total-forecast="">{totalForecast}</span>
              {kind === "current" ? <FinancePill tone="warn">{t("financeTabs.room.budget.estimated")}</FinancePill> : null}
            </div>
          </div>
          {view.unmapped ? (
            <p className="text-xs text-muted-foreground" data-finance-room-unmapped="">
              {t("financeTabs.room.budget.unmapped", { amount: fmt.money(view.unmapped.spentCents) })}
            </p>
          ) : null}
          <div aria-hidden="true" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="status-fill h-1.5 w-3.5 rounded-full" style={financeHueStyle(BUDGET_BAR_HUE.neutral)} />
              {t("financeTabs.room.budget.legendSpent")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="status-fill h-1.5 w-3.5 rounded-full" style={financeHueStyle(BUDGET_BAR_HUE.warn)} />
              {t("financeTabs.room.budget.legendWarn")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="status-fill h-1.5 w-3.5 rounded-full" style={financeHueStyle(BUDGET_BAR_HUE.over)} />
              {t("financeTabs.room.budget.legendOver")}
            </span>
            {elapsed !== null ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3.5 w-0.5 rounded-full bg-foreground" />
                {t("financeTabs.room.budget.legendElapsed", { percent: formatPercent(elapsed, { locale: fmt.locale }) })}
              </span>
            ) : null}
          </div>
        </>
      )}
      {proposal ? (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-room-proposal="">
          {t("financeTabs.room.budget.proposal", { month: fmt.month(proposal.month), amount: fmt.money(proposal.totalCents) })}
          {proposal.waiting.map((entry) => (
            <span key={entry.areaId}>
              {" "}
              {owner
                ? t("financeTabs.room.budget.waitingOwner", { area: entry.name, amount: fmt.money(entry.cents) })
                : t("financeTabs.room.budget.waitingOther", { area: entry.name, amount: fmt.money(entry.cents) })}
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}
