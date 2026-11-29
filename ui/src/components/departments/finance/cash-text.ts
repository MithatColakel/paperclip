/**
 * Fork (finance, phase 3): Nakit's lines in the UI language, worded on the screen from the view's codes and values
 * (doc §11.3): an inflow from its income kind and month, an outflow from its group, schedule and the month it repeats,
 * the scenario by its month. A code the screen has no words for is shown as the server sent it.
 */
import {
  BUSINESS_CASH_OUTFLOW_SCHEDULES,
  formatDayLong,
  formatDayRange,
  isBusinessDay,
  type BusinessCashScenario,
  type BusinessCashView,
  type BusinessCents,
  type BusinessDay,
  type BusinessMonth,
} from "@paperclipai/shared";
import { cashInflowSource, cashOutflowGroup } from "./cash-model";
import { financeErrorCode, financeErrorDetail, financeErrorText } from "./finance-errors";
import type { OverviewFormat } from "./overview-format";

type Translate = (key: string, options?: Record<string, unknown>) => string;
type Format = Pick<OverviewFormat, "locale" | "money" | "monthName">;
type CashInflow = BusinessCashView["inflows"][number];
type CashOutflow = BusinessCashView["outflows"][number];

/** "4 Aralık" / "December 4": a day inside a line or a sentence (never "4 Aralık'ta", doc §3.3). */
export function cashDay(day: BusinessDay, fmt: Pick<OverviewFormat, "locale">): string {
  return formatDayLong(day, fmt.locale);
}

/** "Ekim abonelik geliri", "Ekim reklam geliri"; the kind alone without a month; else the label as it came. */
export function cashInflowLabel(inflow: CashInflow, fmt: Format, t: Translate): string {
  const source = cashInflowSource(inflow);
  if (source.kind && source.month) {
    return t(source.kind === "subscription" ? "financeCash.flow.inSubscription" : "financeCash.flow.inAds", { month: fmt.monthName(source.month) });
  }
  if (source.kind) return t(source.kind === "subscription" ? "financeCash.flow.inSubscriptionPlain" : "financeCash.flow.inAdsPlain");
  return inflow.label;
}

/**
 * Under an inflow of a month that has not ended: its amount is the last complete month's ("Kasım ayının rakamıyla"),
 * the view's `projectionBasisMonth` (always sent since decision 7 of the phase-3 integration).
 */
export function cashInflowNote(inflow: CashInflow, basisMonth: BusinessMonth, fmt: Format, t: Translate): string | null {
  if (!inflow.projected) return null;
  return t("financeCash.flow.projectedFrom", { month: fmt.monthName(basisMonth) });
}

/** The tile's sentence about the largest inflow: "Ekim ayının abonelik geliri 4 Aralık tarihinde yatar". */
export function cashInflowSentence(inflow: CashInflow, fmt: Format, t: Translate): string {
  const source = cashInflowSource(inflow);
  const day = cashDay(inflow.day, fmt);
  if (source.kind && source.month) {
    return t(source.kind === "subscription" ? "financeCash.tiles.inflowSubscription" : "financeCash.tiles.inflowAds", {
      month: fmt.monthName(source.month),
      day,
    });
  }
  return t("financeCash.tiles.inflowOther", { day });
}

export function cashOutflowLabel(group: string, t: Translate): string {
  const known = cashOutflowGroup(group);
  return known ? t(`financeCash.flow.groups.${known}`) : group;
}

/** Under a cost line: the month whose cost it repeats ("Kasım ayındaki gibi"); nothing for the marketing plan. */
export function cashOutflowNote(outflow: CashOutflow, fmt: Format, t: Translate): string | null {
  return outflow.basisMonth ? t("financeCash.flow.basis", { month: fmt.monthName(outflow.basisMonth) }) : null;
}

export function cashScheduleText(schedule: CashOutflow["schedule"], t: Translate): string {
  return (BUSINESS_CASH_OUTFLOW_SCHEDULES as readonly string[]).includes(schedule) ? t(`financeCash.flow.schedules.${schedule}`) : schedule;
}

/**
 * A refused bank balance (`PUT /cash/balance`). Decision 6 of the phase-3 integration: a day outside the allowed range
 * is 400 `cash_balance_day_out_of_range` with the days the server allows (`details.min`, `details.max`, in the finance
 * time zone), so the text names them; every other refusal shows its code's text.
 */
export function cashBalanceRefusalText(error: unknown, fmt: Pick<OverviewFormat, "locale">, t: Translate): string {
  if (financeErrorCode(error) === "cash_balance_day_out_of_range") {
    const min = financeErrorDetail(error, "min");
    const max = financeErrorDetail(error, "max");
    if (min && max && isBusinessDay(min) && isBusinessDay(max)) {
      return t("financeCash.balance.problems.outOfRange", { range: formatDayRange(min, max, fmt.locale) });
    }
  }
  return financeErrorText(error, t);
}

/** "Onaylı bütçeyle" / "Aralık önerisi onaylanırsa". */
export function cashScenarioLabel(scenario: BusinessCashScenario, month: BusinessMonth, fmt: Format, t: Translate): string {
  return scenario === "approved" ? t("financeCash.scenario.approved") : t("financeCash.scenario.proposal", { month: fmt.monthName(month) });
}

/** The other scenario's amount under a line: "Öneri onaylanırsa 12.300 $" / "Onaylı bütçeyle 9.100 $". */
export function cashOtherScenarioNote(scenario: BusinessCashScenario, cents: BusinessCents, fmt: Format, t: Translate): string {
  return t(scenario === "approved" ? "financeCash.scenario.otherProposal" : "financeCash.scenario.otherApproved", { amount: fmt.money(cents) });
}
