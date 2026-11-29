import { useId } from "react";
import { compareCents, type BusinessCertainty, type BusinessDay, type PnlResult } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import {
  expenseLineTextKey,
  percentWidth,
  pnlExpenseRows,
  pnlIncomeLines,
  type PnlExpenseRow,
  type PnlIncomeLine,
} from "./overview-model";

const AMOUNT = "w-28 px-5 py-2 text-right tabular-nums";

/** A share bar and its percent (an expense group's share of the total; the split's share of subscriptions). */
function ShareCell({ percent, bar }: { percent: string | null | undefined; bar: boolean }) {
  const fmt = useOverviewFormat();
  return (
    <td className="w-40 py-2 pl-2">
      {percent !== undefined ? (
        <span className="flex items-center justify-end gap-2">
          {bar ? (
            <span aria-hidden="true" className="hidden h-1.5 flex-1 rounded-full bg-muted sm:block">
              <span className="block h-1.5 rounded-full bg-foreground/70" style={{ width: `${percentWidth(percent)}%` }} />
            </span>
          ) : null}
          <span className="w-10 text-right text-(length:--text-compact) text-muted-foreground tabular-nums">{fmt.percent(percent)}</span>
        </span>
      ) : null}
    </td>
  );
}

function IncomeRow({ line }: { line: PnlIncomeLine }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const sub = line.level === "sub";
  const note = line.key === "newSubscriptions" || line.key === "renewals" || line.key === "unknownKind"
    ? t(`financeOverview.incomeNotes.${line.key}`)
    : line.outsideTotal && line.key !== "subscriptionNetInfo"
      ? t("financeOverview.breakdown.outsideTotal")
      : null;
  return (
    <tr data-finance-income={line.key} className="border-t border-border/60">
      <th
        scope="row"
        className={cn(
          "py-2 pr-2 text-left font-normal",
          sub ? "pl-11 text-(length:--text-compact) text-muted-foreground" : "pl-5 text-sm text-foreground",
          line.level === "subtotal" && "font-medium",
        )}
      >
        <span className="flex flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className={sub ? "text-foreground/80" : undefined}>{t(`financeOverview.incomeLines.${line.key}`)}</span>
            {line.certainty === "estimated" ? (
              <FinancePill tone="warn" data-finance-certainty="estimated">
                {t("financeOverview.breakdown.estimated")}
              </FinancePill>
            ) : line.certainty === "final" ? (
              <FinancePill tone="ok" data-finance-certainty="final">
                {t("financeOverview.breakdown.final")}
              </FinancePill>
            ) : null}
          </span>
          {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        </span>
      </th>
      <ShareCell percent={line.sharePercent} bar={false} />
      <td className={cn(AMOUNT, sub ? "text-(length:--text-compact) text-muted-foreground" : "text-sm", line.level === "subtotal" && "font-medium")}>
        {fmt.money(line.cents)}
      </td>
    </tr>
  );
}

function ExpenseRow({ row }: { row: PnlExpenseRow }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  if (row.kind === "group") {
    return (
      <tr data-finance-expense={row.id} className="border-t border-border/60">
        <th scope="row" className="py-2 pl-5 pr-2 text-left text-sm font-medium text-foreground">
          <span className="flex flex-col gap-0.5">
            <span>{t(`financeOverview.groups.${row.group}`)}</span>
            <span className="text-xs font-normal text-muted-foreground">{t(`financeOverview.groupNotes.${row.group}`)}</span>
          </span>
        </th>
        <ShareCell percent={row.sharePercent ?? null} bar />
        <td className={cn(AMOUNT, "text-sm font-medium")}>{fmt.money(row.cents)}</td>
      </tr>
    );
  }
  const textKey = row.lineKey ? expenseLineTextKey(row.lineKey) : null;
  const label = textKey ? t(`financeOverview.lines.${textKey}`, { defaultValue: row.label ?? textKey }) : row.label ?? "";
  return (
    <tr data-finance-expense={row.id} className="border-t border-border/60">
      <th scope="row" className="py-1.5 pl-11 pr-2 text-left text-(length:--text-compact) font-normal text-foreground/80">
        {label}
      </th>
      <td className="w-40" />
      <td className={cn(AMOUNT, "py-1.5 text-(length:--text-compact) text-muted-foreground")}>{fmt.money(row.cents)}</td>
    </tr>
  );
}

function SectionHeader({ children }: { children: string }) {
  return (
    <tr className="border-t border-border bg-muted/50">
      <th colSpan={3} scope="colgroup" className="px-5 py-2 text-left text-xs font-semibold text-muted-foreground">
        {children}
      </th>
    </tr>
  );
}

function TotalRow({ label, cents, id }: { label: string; cents: string; id: string }) {
  const fmt = useOverviewFormat();
  return (
    <tr data-finance-total={id} className="border-t border-border">
      <th scope="row" colSpan={2} className="py-2.5 pl-5 pr-2 text-left text-base font-semibold text-foreground">
        {label}
      </th>
      <td className={cn(AMOUNT, "text-base font-semibold")}>{fmt.money(cents)}</td>
    </tr>
  );
}

/**
 * Fork (finance): "Gelir ve gider dökümü" of Genel bakış (doc §4.1, draft FinansGenel). Customers paid, the store's
 * tax, refunds and commission, what is kept from subscriptions with its new and renewal split, in-app ad income with
 * its certainty, each expense group with its share and lines, and the profit "şirketin kendi vergisi öncesi". Every
 * figure is the server's `PnlResult`; nothing is added up here.
 */
export function PnlBreakdown({
  pnl,
  days,
  certainty,
}: {
  pnl: PnlResult;
  days: { firstDay: BusinessDay; throughDay: BusinessDay } | null;
  /** The month's certainty (H7): "Tahmini" until the month is closed (phase 3), "Kesin" after. */
  certainty: BusinessCertainty;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const income = pnlIncomeLines(pnl);
  const expense = pnlExpenseRows(pnl.expense);
  const loss = compareCents(pnl.profitCents, "0") < 0;
  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="breakdown"
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeOverview.breakdown.title")}
        </h2>
        <span className="flex flex-wrap items-center gap-2 text-(length:--text-compact) text-muted-foreground">
          {days ? fmt.dayRange(days.firstDay, days.throughDay) : t("financeOverview.breakdown.notStarted")}
          <FinancePill tone={certainty === "final" ? "ok" : "warn"} data-finance-month-certainty={certainty}>
            {certainty === "final" ? t("financeOverview.breakdown.monthFinal") : t("financeOverview.breakdown.monthEstimated")}
          </FinancePill>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <caption className="sr-only">{t("financeOverview.breakdown.caption")}</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("financeOverview.breakdown.line")}</th>
              <th scope="col">{t("financeOverview.breakdown.share")}</th>
              <th scope="col">{t("financeOverview.breakdown.amount")}</th>
            </tr>
          </thead>
          <tbody data-finance-breakdown="income">
            <SectionHeader>{t("financeOverview.breakdown.income")}</SectionHeader>
            {income.map((line) => (
              <IncomeRow key={line.key} line={line} />
            ))}
            <TotalRow id="income" label={t("financeOverview.breakdown.totalIncome")} cents={pnl.income.totalCents} />
          </tbody>
          <tbody data-finance-breakdown="expense">
            <SectionHeader>{t("financeOverview.breakdown.expense")}</SectionHeader>
            {expense.map((row) => (
              <ExpenseRow key={row.id} row={row} />
            ))}
            <TotalRow id="expense" label={t("financeOverview.breakdown.totalExpense")} cents={pnl.expense.totalCents} />
          </tbody>
        </table>
      </div>
      <div
        data-finance-total="profit"
        className="status-chip status-chip-strong flex flex-wrap items-center justify-between gap-3 border-0 border-t px-5 py-3"
        style={financeToneStyle(loss ? "danger" : "ok")}
      >
        <span className="flex flex-col gap-0.5">
          <span className="text-base font-semibold">
            {loss ? t("financeOverview.breakdown.loss") : t("financeOverview.breakdown.profit")}
          </span>
          <span className="text-(length:--text-compact) text-foreground">{t("financeOverview.breakdown.profitNote")}</span>
        </span>
        <span className="text-xl font-semibold tabular-nums">{fmt.money(pnl.profitCents)}</span>
      </div>
    </section>
  );
}
