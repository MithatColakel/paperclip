import type { ReactNode } from "react";
import { compareCents, compareDecimal, type BusinessFinanceSummary, type BusinessPercent } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { financeToneStyle, type FinanceTone } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import { overviewTileComparison } from "./overview-model";

/** The tone of a change: up is good for income and profit; expenses stay neutral (the drafts print them black). */
function changeTone(value: BusinessPercent, goodWhenUp: boolean): FinanceTone {
  if (!goodWhenUp) return "neutral";
  const sign = compareDecimal(value, "0");
  return sign > 0 ? "ok" : sign < 0 ? "danger" : "neutral";
}

/** "+%11" as a small pill whose colour says whether the change is good. */
export function ChangePill({ value, goodWhenUp }: { value: BusinessPercent; goodWhenUp: boolean }) {
  const fmt = useOverviewFormat();
  return (
    <FinancePill tone={changeTone(value, goodWhenUp)} data-finance-change="">
      {fmt.percent(value, true)}
    </FinancePill>
  );
}

function Tile({
  tileKey,
  label,
  value,
  children,
  tone = null,
}: {
  tileKey: string;
  label: string;
  value: string;
  children?: ReactNode;
  tone?: FinanceTone | null;
}) {
  return (
    <div
      data-finance-tile={tileKey}
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border px-5 py-4",
        tone ? "status-chip status-chip-strong" : "border-border bg-card",
      )}
      style={tone ? financeToneStyle(tone) : undefined}
    >
      <span className={cn("text-xs", tone ? "font-medium" : "text-muted-foreground")}>{label}</span>
      <span className={cn("text-2xl font-semibold tabular-nums", tone ? "" : "text-foreground")}>{value}</span>
      {children ? <span className="flex flex-wrap items-center gap-1.5 text-(length:--text-compact) text-foreground">{children}</span> : null}
    </div>
  );
}

/**
 * Fork (finance): the four tiles of Genel bakış (draft FinansGenel): income (net or gross, by the setting), expenses,
 * profit "şirket vergisi öncesi" and the margin, each compared with the same days of the previous month (the whole
 * previous month for a past month, doc §4.1.2), all three by one rule: the change when there is one, else "nothing to
 * compare with" (`overviewTileComparison`). Turkish sentences never put a suffix on the month's name ("Ekim ayının",
 * not "Ekim'in"; doc §3.3).
 */
export function OverviewTiles({ summary }: { summary: Pick<BusinessFinanceSummary, "pnl" | "comparison" | "partial"> }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const { pnl, comparison, partial } = summary;
  const loss = compareCents(pnl.profitCents, "0") < 0;

  // Fork (finance, polish after phase 1b): one comparison rule for every tile (`overviewTileComparison`).
  const versus = (tile: "income" | "expense" | "profit", goodWhenUp: boolean) => {
    const rule = overviewTileComparison(comparison, tile);
    if (rule.kind === "none") return null;
    const month = fmt.monthName(rule.month);
    if (rule.kind === "noBase") return <span data-finance-tile-compare="none">{t("financeOverview.tiles.noBase", { month })}</span>;
    const text =
      rule.previousProfitCents !== null
        ? t(partial ? "financeOverview.tiles.previousSameDay" : "financeOverview.tiles.previousMonth", {
            month,
            amount: fmt.money(rule.previousProfitCents),
          })
        : t(partial ? "financeOverview.tiles.vsSameDay" : "financeOverview.tiles.vsMonth", { month });
    return (
      <>
        <span>{text}</span>
        <ChangePill value={rule.percent} goodWhenUp={goodWhenUp} />
      </>
    );
  };

  const marginNote = (() => {
    if (pnl.marginPercent === null) return t("financeOverview.tiles.marginNone");
    const negative = pnl.marginPercent.startsWith("-");
    const magnitude = negative ? pnl.marginPercent.slice(1) : pnl.marginPercent;
    const value = fmt.count(Number(magnitude));
    return negative ? t("financeOverview.tiles.marginLost", { value }) : t("financeOverview.tiles.marginKept", { value });
  })();

  return (
    <section aria-label={t("financeOverview.tiles.label")} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Tile
        tileKey="income"
        label={pnl.basis === "gross" ? t("financeOverview.tiles.incomeGross") : t("financeOverview.tiles.incomeNet")}
        value={fmt.money(pnl.income.totalCents)}
      >
        {versus("income", true)}
      </Tile>
      <Tile tileKey="expense" label={t("financeOverview.tiles.expense")} value={fmt.money(pnl.expense.totalCents)}>
        {versus("expense", false)}
      </Tile>
      <Tile
        tileKey="profit"
        tone={loss ? "danger" : "ok"}
        label={loss ? t("financeOverview.tiles.loss") : t("financeOverview.tiles.profit")}
        value={fmt.money(pnl.profitCents)}
      >
        {versus("profit", true)}
      </Tile>
      <Tile tileKey="margin" label={t("financeOverview.tiles.margin")} value={fmt.percent(pnl.marginPercent)}>
        <span>{marginNote}</span>
      </Tile>
    </section>
  );
}
