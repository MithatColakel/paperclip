import type { ReactNode } from "react";
import type { BusinessCashView, BusinessDay } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { cashIsNegative, cashLargestInflow, cashScenarioEnds, cashTotals } from "./cash-model";
import { cashDay, cashInflowSentence, cashOtherScenarioNote, cashScenarioLabel } from "./cash-text";
import { financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";

function Tile({
  tileKey,
  label,
  value,
  note,
  emphasis = false,
  danger = false,
  children,
}: {
  tileKey: string;
  label: string;
  value: string;
  note: string;
  emphasis?: boolean;
  danger?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      data-finance-tile={tileKey}
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border px-5 py-4",
        danger ? "status-chip status-chip-strong" : emphasis ? "border-border bg-muted/40 text-foreground" : "border-border bg-card text-foreground",
      )}
      style={danger ? financeToneStyle("danger") : undefined}
    >
      <span className={cn("text-xs", danger || emphasis ? "font-medium" : "text-muted-foreground")}>{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
      <span className="text-(length:--text-compact) leading-snug text-foreground" data-finance-tile-note="">
        {note}
      </span>
      {children}
    </div>
  );
}

const OPENING_TEXTS = {
  typed: "financeCash.tiles.balanceTyped",
  projected: "financeCash.tiles.balanceProjected",
} as const;

/**
 * Fork (finance, phase 3): the four tiles of Nakit (draft FinansKasa): the balance the view starts from ("Bugünkü
 * bakiye" when the owner typed it today, "Ay başı bakiyesi" when a later month starts from the projected balance, with
 * "Bakiyeyi güncelle"), the month's money in with its largest payout, the month's money out with the budget it assumes,
 * and the expected month-end balance against the other scenario. Month names never take a suffix ("Aralık ayında
 * girecek", doc §3.3).
 */
export function CashTiles({
  view,
  openingKind,
  today,
  balanceOpen,
  balanceFormId,
  onToggleBalance,
}: {
  view: BusinessCashView;
  /** Where the opening balance comes from (`cashOpeningKind`). */
  openingKind: "typed" | "projected";
  today: BusinessDay;
  balanceOpen: boolean;
  balanceFormId: string;
  onToggleBalance: () => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const totals = cashTotals(view);
  const ends = cashScenarioEnds(view);
  const largest = cashLargestInflow(view);
  const month = fmt.monthName(view.month);
  const opening = view.openingBalance;
  const otherEnd = view.scenario === "approved" ? ends.proposalCents : ends.approvedCents;
  const openingLabel =
    openingKind === "projected"
      ? t("financeCash.tiles.balanceStart")
      : openingKind === "typed" && opening.day === today
        ? t("financeCash.tiles.balanceToday")
        : t("financeCash.tiles.balance");

  return (
    <section aria-label={t("financeCash.tiles.label")} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Tile
        tileKey="balance"
        label={openingLabel}
        value={fmt.money(opening.cents)}
        note={t(OPENING_TEXTS[openingKind], { day: cashDay(opening.day, fmt) })}
        danger={cashIsNegative(opening.cents)}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-1 self-start"
          aria-expanded={balanceOpen}
          aria-controls={balanceFormId}
          onClick={onToggleBalance}
          data-finance-cash-update=""
        >
          {t("financeCash.tiles.update")}
        </Button>
      </Tile>
      <Tile
        tileKey="inflow"
        label={t("financeCash.tiles.inflow", { month })}
        value={fmt.money(totals.inflowCents)}
        note={largest ? cashInflowSentence(largest, fmt, t) : t("financeCash.tiles.inflowNone")}
      />
      <Tile
        tileKey="outflow"
        label={t("financeCash.tiles.outflow", { month })}
        value={fmt.money(totals.outflowCents)}
        note={cashScenarioLabel(view.scenario, view.month, fmt, t)}
      />
      <Tile
        tileKey="end"
        label={t("financeCash.tiles.end")}
        value={fmt.money(view.monthEndBalanceCents)}
        note={ends.differs ? cashOtherScenarioNote(view.scenario, otherEnd, fmt, t) : t("financeCash.tiles.endSame")}
        emphasis
        danger={cashIsNegative(view.monthEndBalanceCents)}
      />
    </section>
  );
}
