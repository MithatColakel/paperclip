import { subtractCents, type BusinessCashView } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { cashInflowsByDay, cashOtherScenarioCents, cashOutflowGroup, cashOutflowsInOrder, cashTotals } from "./cash-model";
import { cashDay, cashInflowLabel, cashInflowNote, cashOtherScenarioNote, cashOutflowLabel, cashOutflowNote, cashScheduleText } from "./cash-text";
import { financeToneIconColor } from "./finance-model";
import { useOverviewFormat } from "./overview-format";

/** One line of the table, worded once for both layouts. */
interface FlowLine {
  key: string;
  label: string;
  amount: string;
  when: string;
  /** What the line rests on: a month that has not ended, or the month a cost repeats. */
  sub: string | null;
  /** The other scenario's amount, when it differs. */
  other: string | null;
}

function OtherNote({ text, strong }: { text: string; strong: boolean }) {
  return (
    <span
      className={cn("text-xs", strong ? "font-medium" : "text-muted-foreground")}
      style={strong ? { color: financeToneIconColor("warn") } : undefined}
      data-finance-cash-other=""
    >
      {text}
    </span>
  );
}

function SubNote({ text }: { text: string }) {
  return (
    <span className="text-xs text-muted-foreground" data-finance-cash-sub="">
      {text}
    </span>
  );
}

/**
 * Fork (finance, phase 3): "{Ay}: giriş ve çıkış" (draft FinansKasa): the money expected in (by day) and out (by
 * schedule) for the month, their totals and the month-end balance with its formula. Under the marketing line and the
 * total out, the other scenario's amount when it differs ("Öneri onaylanırsa 12.300 $"; amber while the proposal is
 * shown); under a payout of a month that has not ended, that it is estimated; under a cost, the month it repeats. A
 * table on a wide screen, a stacked list on a phone.
 */
export function CashFlowTable({ view, phone }: { view: BusinessCashView; phone: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const totals = cashTotals(view);
  const strong = view.scenario === "proposal";
  const otherText = (cents: string | null) => (cents === null ? null : cashOtherScenarioNote(view.scenario, cents, fmt, t));

  const inLines: FlowLine[] = cashInflowsByDay(view).map((inflow, index) => ({
    key: `in-${index}-${inflow.day}`,
    label: cashInflowLabel(inflow, fmt, t),
    amount: fmt.signedMoney(inflow.cents),
    when: cashDay(inflow.day, fmt),
    sub: cashInflowNote(inflow, view.projectionBasisMonth, fmt, t),
    other: null,
  }));
  const outLines: FlowLine[] = cashOutflowsInOrder(view).map((outflow, index) => ({
    key: `out-${index}-${outflow.group}`,
    label: cashOutflowLabel(outflow.group, t),
    amount: fmt.signedMoney(subtractCents("0", outflow.cents)),
    when: cashScheduleText(outflow.schedule, t),
    sub: cashOutflowNote(outflow, fmt, t),
    other: cashOutflowGroup(outflow.group) === "marketing" ? otherText(cashOtherScenarioCents(view, { kind: "marketing", cents: outflow.cents })) : null,
  }));
  const outTotalOther = otherText(cashOtherScenarioCents(view, { kind: "total", cents: totals.outflowCents }));
  const formula = t("financeCash.flow.formula", {
    balance: fmt.money(view.openingBalance.cents),
    inflow: fmt.money(totals.inflowCents),
    outflow: fmt.money(totals.outflowCents),
  });
  const notes = (line: FlowLine) => (
    <>
      {line.sub ? <SubNote text={line.sub} /> : null}
      {line.other ? <OtherNote text={line.other} strong={strong} /> : null}
    </>
  );

  if (phone) {
    const list = (lines: FlowLine[], kind: "in" | "out") => (
      <ul className="flex flex-col divide-y divide-border">
        {lines.map((line) => (
          <li key={line.key} className="flex flex-col gap-0.5 py-2.5" data-finance-cash-line={kind}>
            <span className="flex items-start justify-between gap-3">
              <span className="min-w-0 text-sm text-foreground">{line.label}</span>
              <span
                className="shrink-0 text-sm font-medium tabular-nums text-foreground"
                style={kind === "in" ? { color: financeToneIconColor("ok") } : undefined}
              >
                {line.amount}
              </span>
            </span>
            <span className="text-xs text-muted-foreground">{line.when}</span>
            {notes(line)}
          </li>
        ))}
      </ul>
    );
    return (
      <div className="flex flex-col rounded-xl border border-border bg-card" data-finance-cash-flow="list">
        <div className="flex flex-col px-4 py-3">
          <h3 className="text-sm font-semibold text-foreground">{t("financeCash.flow.in")}</h3>
          {inLines.length > 0 ? list(inLines, "in") : <p className="py-2 text-sm text-muted-foreground">{t("financeCash.flow.inNone")}</p>}
          <span className="flex justify-between gap-3 border-t border-border pt-2.5 text-sm font-semibold text-foreground" data-finance-cash-total="in">
            <span>{t("financeCash.flow.inTotal")}</span>
            <span className="tabular-nums">{fmt.money(totals.inflowCents)}</span>
          </span>
        </div>
        <div className="flex flex-col border-t border-border px-4 py-3">
          <h3 className="text-sm font-semibold text-foreground">{t("financeCash.flow.out")}</h3>
          {outLines.length > 0 ? list(outLines, "out") : <p className="py-2 text-sm text-muted-foreground">{t("financeCash.flow.outNone")}</p>}
          <span className="flex flex-col gap-0.5 border-t border-border pt-2.5" data-finance-cash-total="out">
            <span className="flex justify-between gap-3 text-sm font-semibold text-foreground">
              <span>{t("financeCash.flow.outTotal")}</span>
              <span className="tabular-nums">{fmt.money(totals.outflowCents)}</span>
            </span>
            {outTotalOther ? <OtherNote text={outTotalOther} strong={strong} /> : null}
          </span>
        </div>
        <div className="flex flex-col gap-0.5 rounded-b-xl border-t border-border bg-muted/40 px-4 py-3" data-finance-cash-end="">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-base font-semibold text-foreground">{t("financeCash.flow.end")}</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">{fmt.money(view.monthEndBalanceCents)}</span>
          </span>
          <span className="text-(length:--text-compact) tabular-nums text-muted-foreground" data-finance-cash-formula="">
            {formula}
          </span>
        </div>
      </div>
    );
  }

  const groupRow = (label: string) => (
    <tr className="border-t border-border">
      <th scope="rowgroup" colSpan={3} className="px-5 py-2 text-left text-(length:--text-compact) font-semibold text-foreground">
        {label}
      </th>
    </tr>
  );
  const lineRows = (lines: FlowLine[], kind: "in" | "out") =>
    lines.map((line) => (
      <tr key={line.key} className="border-t border-border/60" data-finance-cash-line={kind}>
        <th scope="row" className="py-2 pl-11 pr-3 text-left font-normal text-foreground">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span>{line.label}</span>
            {notes(line)}
          </span>
        </th>
        <td
          className="px-3 py-2 text-right font-medium tabular-nums text-foreground"
          style={kind === "in" ? { color: financeToneIconColor("ok") } : undefined}
        >
          {line.amount}
        </td>
        <td className="px-5 py-2 text-(length:--text-compact) text-muted-foreground">{line.when}</td>
      </tr>
    ));
  const emptyRow = (text: string) => (
    <tr className="border-t border-border/60">
      <td colSpan={3} className="py-2 pl-11 pr-5 text-(length:--text-compact) text-muted-foreground">
        {text}
      </td>
    </tr>
  );

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card" data-finance-cash-flow="table">
      <div className="overflow-x-auto">
        <table className="w-full min-w-136 border-collapse text-sm">
          <thead>
            <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
              <th scope="col" className="px-5 py-2.5 font-medium">{t("financeCash.flow.item")}</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">{t("financeCash.flow.amount")}</th>
              <th scope="col" className="px-5 py-2.5 font-medium">{t("financeCash.flow.when")}</th>
            </tr>
          </thead>
          <tbody>
            {groupRow(t("financeCash.flow.in"))}
            {inLines.length > 0 ? lineRows(inLines, "in") : emptyRow(t("financeCash.flow.inNone"))}
            <tr className="border-t border-border/60 font-semibold text-foreground" data-finance-cash-total="in">
              <th scope="row" className="px-5 py-3 text-left">{t("financeCash.flow.inTotal")}</th>
              <td className="px-3 py-3 text-right tabular-nums">{fmt.money(totals.inflowCents)}</td>
              <td />
            </tr>
            {groupRow(t("financeCash.flow.out"))}
            {outLines.length > 0 ? lineRows(outLines, "out") : emptyRow(t("financeCash.flow.outNone"))}
            <tr className="border-t border-border/60 text-foreground" data-finance-cash-total="out">
              <th scope="row" className="px-5 py-3 text-left font-semibold">
                <span className="flex flex-col gap-0.5">
                  <span>{t("financeCash.flow.outTotal")}</span>
                  {outTotalOther ? <OtherNote text={outTotalOther} strong={strong} /> : null}
                </span>
              </th>
              <td className="px-3 py-3 text-right font-semibold tabular-nums">{fmt.money(totals.outflowCents)}</td>
              <td />
            </tr>
            <tr className="border-t border-border bg-muted/40" data-finance-cash-end="">
              <th scope="row" className="px-5 py-3 text-left font-normal">
                <span className="flex flex-col gap-0.5">
                  <span className="text-base font-semibold text-foreground">{t("financeCash.flow.end")}</span>
                  <span className="text-(length:--text-compact) tabular-nums text-muted-foreground" data-finance-cash-formula="">
                    {formula}
                  </span>
                </span>
              </th>
              <td className="whitespace-nowrap px-3 py-3 text-right text-lg font-semibold tabular-nums text-foreground">
                {fmt.money(view.monthEndBalanceCents)}
              </td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
