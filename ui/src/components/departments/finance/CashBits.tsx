import { AlertTriangle, ChevronRight, Info } from "lucide-react";
import { BUSINESS_CASH_SCENARIOS, type BusinessCashScenario, type BusinessCashView, type BusinessMonth } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ToneBox } from "./FinanceBits";
import { cashMonthIncomePayoutDay, cashScenarioEnds, type CashMonthOption } from "./cash-model";
import { cashDay, cashScenarioLabel } from "./cash-text";
import { financeToneIconColor } from "./finance-model";
import { useOverviewFormat } from "./overview-format";

const SEGMENT_ON =
  "inline-flex min-h-9 items-center gap-2 rounded-md bg-background px-3 text-sm font-medium text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const SEGMENT_OFF =
  "inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** The month switch: this month ("bu ay") and the two after it (Bütçe's month switch style). */
export function CashMonthSwitch({
  options,
  selected,
  onPick,
}: {
  options: readonly CashMonthOption[];
  selected: BusinessMonth;
  onPick: (month: BusinessMonth) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  return (
    <div role="group" aria-label={t("financeCash.months.label")} className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1" data-finance-cash-months="">
      {options.map((option) => {
        const pressed = option.month === selected;
        return (
          <button
            key={option.month}
            type="button"
            aria-pressed={pressed}
            data-finance-cash-month={option.month}
            onClick={() => onPick(option.month)}
            className={pressed ? SEGMENT_ON : SEGMENT_OFF}
          >
            {fmt.month(option.month)}
            {option.current ? <span className="text-xs font-normal text-muted-foreground">{t("financeCash.months.current")}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** "Hangi bütçeyle hesaplansın": the approved budgets, or the month's proposal if it is approved (draft FinansKasa). */
export function CashScenarioSwitch({
  scenario,
  month,
  onPick,
}: {
  scenario: BusinessCashScenario;
  month: BusinessMonth;
  onPick: (scenario: BusinessCashScenario) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  return (
    <div role="group" aria-label={t("financeCash.scenario.label")} className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1" data-finance-cash-scenarios="">
      {BUSINESS_CASH_SCENARIOS.map((key) => {
        const pressed = key === scenario;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={pressed}
            data-finance-cash-scenario={key}
            onClick={() => onPick(key)}
            className={pressed ? SEGMENT_ON : SEGMENT_OFF}
          >
            {cashScenarioLabel(key, month, fmt, t)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * "Bütçe artışının nakde etkisi": what the month's budget proposal does to the month-end balance, and, when it spends
 * more, the day its income arrives at the earliest (the month's own store payout). Hidden while the proposal changes
 * nothing.
 */
export function CashEffectNote({ view }: { view: Pick<BusinessCashView, "month" | "scenario" | "monthEndBalanceCents" | "otherScenarioMonthEndCents" | "payoutTable"> }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const ends = cashScenarioEnds(view);
  if (!ends.differs) return null;
  const payoutDay = cashMonthIncomePayoutDay(view);
  const sentences = [
    t("financeCash.effect.text", { month: fmt.monthName(view.month), approved: fmt.money(ends.approvedCents), proposal: fmt.money(ends.proposalCents) }),
    ...(ends.proposalSpendsMore && payoutDay ? [t("financeCash.effect.income", { day: cashDay(payoutDay, fmt) })] : []),
  ];
  const tone = ends.proposalSpendsMore ? "warn" : "neutral";
  return (
    <ToneBox tone={tone} role="note" data-finance-cash-effect={ends.proposalSpendsMore ? "up" : "down"} className="flex items-start gap-2.5 px-5 py-4">
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" style={{ color: financeToneIconColor(tone) }} />
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-sm font-semibold">{t(ends.proposalSpendsMore ? "financeCash.effect.titleUp" : "financeCash.effect.titleDown")}</h3>
        <p className="text-(length:--text-compact) leading-relaxed text-foreground">{sentences.join(" ")}</p>
      </div>
    </ToneBox>
  );
}

/** "Bu ekran ne, ne değil": the balance is typed by hand, the dates are estimates; the month close link once it ships. */
export function CashNote({ monthClosePath }: { monthClosePath: string | null }) {
  const { t } = useForkTranslation();
  return (
    <section
      aria-label={t("financeCash.note.title")}
      data-finance-cash-note=""
      className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-5 py-4"
    >
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="text-sm font-semibold text-foreground">{t("financeCash.note.title")}</h3>
          <p className="text-sm leading-relaxed text-foreground">{t("financeCash.note.text")}</p>
        </div>
        {monthClosePath ? (
          <Button asChild variant="outline" size="sm">
            <Link to={monthClosePath} data-finance-cash-close-link="">
              {t("financeCash.note.openClose")}
              <ChevronRight aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </div>
    </section>
  );
}
