import { describe, expect, it } from "vitest";
import { BUSINESS_CASH_SETTINGS_DEFAULTS } from "@paperclipai/shared";
import { FORK_NAMESPACE, i18n } from "../../../i18n";
import {
  cashBalanceDayProblem,
  cashBalanceInputText,
  cashInflowSource,
  cashInflowsByDay,
  cashLargestInflow,
  cashMonthIncomePayoutDay,
  cashMonthOptions,
  cashNextInflowDay,
  cashOpeningKind,
  cashOtherScenarioCents,
  cashOutflowGroup,
  cashOutflowsInOrder,
  cashPayoutLines,
  cashScenarioEnds,
  cashSettingsBounds,
  cashSettingsTexts,
  cashToday,
  cashTotals,
  cashWeekChart,
  parseCashBalanceAmount,
  parseCashScenario,
  parseCashSettingsForm,
} from "./cash-model";
import { cashView, dollars } from "./cash-test-fixtures";

/**
 * Fork (finance, phase 3): Nakit's rules (doc §6.5, §11.1, draft FinansKasa): the scenario and today, how each line is
 * named from its codes, the totals and the other scenario's figures, where the opening balance comes from, the payout
 * table's building month, the weekly picture's scale, and the two forms (the bank balance and the payout days).
 */

describe("scenario, days and months", () => {
  it("reads the approved budgets unless the proposal is asked for", () => {
    expect(parseCashScenario("proposal")).toBe("proposal");
    expect(parseCashScenario("approved")).toBe("approved");
    expect(parseCashScenario(null)).toBe("approved");
    expect(parseCashScenario("öneri")).toBe("approved");
  });

  it("takes today from the view's yesterday, else from the clock in the finance time zone", () => {
    const lateEvening = new Date("2026-11-30T22:30:00.000Z");
    expect(cashToday({ asOfDay: "2026-12-31" }, "UTC", lateEvening)).toBe("2027-01-01");
    expect(cashToday(null, "Europe/Istanbul", lateEvening)).toBe("2026-12-01");
    expect(cashToday(null, "UTC", lateEvening)).toBe("2026-11-30");
    expect(cashToday(null, "Not/AZone", lateEvening)).toBe("2026-12-01");
    expect(cashToday(undefined, null, lateEvening)).toBe("2026-12-01");
  });

  it("offers this month and the two after it, plus a viewed month outside them", () => {
    expect(cashMonthOptions("2026-12", null)).toEqual([
      { month: "2026-12", current: true },
      { month: "2027-01", current: false },
      { month: "2027-02", current: false },
    ]);
    expect(cashMonthOptions("2026-12", "2027-01").map((option) => option.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(cashMonthOptions("2026-12", "2026-10").map((option) => option.month)).toEqual(["2026-10", "2026-12", "2027-01", "2027-02"]);
  });
});

describe("naming the lines", () => {
  const table = cashView().payoutTable;

  it("names an inflow from its kind and income month", () => {
    expect(cashInflowSource({ kind: "subscription", sourceMonth: "2026-10" })).toEqual({ kind: "subscription", month: "2026-10" });
    expect(cashInflowSource({ kind: "in_app_ads", sourceMonth: "2026-10" })).toEqual({ kind: "in_app_ads", month: "2026-10" });
    // The inflow's own month is the month, whatever the payout table lists (decision 7: always sent).
    expect(cashInflowSource({ kind: "subscription", sourceMonth: "2026-09" })).toEqual({ kind: "subscription", month: "2026-09" });
  });

  it("leaves a kind or month it does not know unnamed, so the screen shows the label as it came", () => {
    expect(cashInflowSource({ kind: "subscription", sourceMonth: "Ekim" })).toEqual({ kind: "subscription", month: null });
    expect(cashInflowSource({ kind: "bonus" as never, sourceMonth: "2026-10" })).toEqual({ kind: null, month: "2026-10" });
  });

  it("knows the cash view's outflow groups, and nothing else", () => {
    expect(cashOutflowGroup("marketing")).toBe("marketing");
    expect(cashOutflowGroup(" fixed_other ")).toBe("fixed_other");
    expect(cashOutflowGroup("other_expense")).toBeNull();
    expect(cashOutflowGroup("ad_spend")).toBeNull();
  });

  it("sorts inflows by day and outflows in the groups' order, unknown groups last", () => {
    const view = cashView("approved", {
      outflows: [
        { group: "custom", cents: dollars(5), schedule: "day_1", basisMonth: null },
        { group: "salaries", cents: dollars(3000), schedule: "day_1", basisMonth: "2026-11" },
        ...cashView().outflows,
      ],
    });
    expect(cashInflowsByDay(view).map((inflow) => inflow.day)).toEqual(["2026-12-04", "2026-12-21"]);
    expect(cashOutflowsInOrder(view).map((outflow) => outflow.group)).toEqual(["marketing", "servers", "ai_agents", "tools", "salaries", "custom"]);
  });
});

describe("totals and the two scenarios", () => {
  it("takes the server's totals, never the sums of the lines (decision 7: always sent)", () => {
    expect(cashTotals(cashView())).toEqual({ inflowCents: dollars(23500), outflowCents: dollars(16860) });
    expect(cashTotals(cashView("proposal"))).toEqual({ inflowCents: dollars(23500), outflowCents: dollars(20060) });
    // The server's figures win over the sums of the lines.
    expect(cashTotals(cashView("approved", { inflowTotalCents: dollars(24000), outflowTotalCents: dollars(17000) }))).toEqual({
      inflowCents: dollars(24000),
      outflowCents: dollars(17000),
    });
  });

  it("finds the largest inflow and the next money in", () => {
    const view = cashView();
    expect(cashLargestInflow(view)?.kind).toBe("subscription");
    expect(cashLargestInflow(cashView("approved", { inflows: [] }))).toBeNull();
    expect(cashNextInflowDay(view, "2026-12-03")).toBe("2026-12-04");
    expect(cashNextInflowDay(view, "2026-12-04")).toBe("2026-12-21");
    expect(cashNextInflowDay(view, "2026-12-21")).toBeNull();
  });

  it("gives the other scenario's marketing and total out only when they differ", () => {
    const approved = cashView();
    expect(cashOtherScenarioCents(approved, { kind: "marketing", cents: dollars(9100) })).toBe(dollars(12300));
    expect(cashOtherScenarioCents(approved, { kind: "total", cents: dollars(16860) })).toBe(dollars(20060));
    expect(cashOtherScenarioCents(cashView("proposal"), { kind: "marketing", cents: dollars(12300) })).toBe(dollars(9100));
    expect(cashOtherScenarioCents(approved, { kind: "marketing", cents: dollars(12300) })).toBeNull();
    // A proposal that changes nothing: both sides alike, no note under either line.
    const same = cashView("approved", { otherScenarioMarketingCents: dollars(9100), otherScenarioOutflowTotalCents: dollars(16860) });
    expect(cashOtherScenarioCents(same, { kind: "marketing", cents: dollars(9100) })).toBeNull();
    expect(cashOtherScenarioCents(same, { kind: "total", cents: dollars(16860) })).toBeNull();
  });

  it("knows both month ends whichever scenario was read", () => {
    const fromApproved = cashScenarioEnds(cashView("approved"));
    expect(fromApproved).toEqual({ approvedCents: dollars(25040), proposalCents: dollars(21840), differs: true, proposalSpendsMore: true });
    expect(cashScenarioEnds(cashView("proposal"))).toEqual(fromApproved);
    expect(cashScenarioEnds(cashView("approved", { otherScenarioMonthEndCents: dollars(25040) }))).toMatchObject({ differs: false, proposalSpendsMore: false });
    expect(cashScenarioEnds(cashView("approved", { otherScenarioMonthEndCents: dollars(26000) }))).toMatchObject({ differs: true, proposalSpendsMore: false });
  });

  it("finds the view month's own payout day", () => {
    expect(cashMonthIncomePayoutDay(cashView())).toBe("2027-02-03");
    expect(cashMonthIncomePayoutDay(cashView("approved", { payoutTable: [] }))).toBeNull();
  });

  it("tells a typed opening balance from one projected to a later month's first day", () => {
    expect(cashOpeningKind(cashView())).toBe("typed");
    const later = cashView("approved", { month: "2027-01", openingBalance: { cents: dollars(25040), day: "2027-01-01" } });
    expect(cashOpeningKind(later)).toBe("projected");
    // The view's own `enteredBalance` decides (decision 7: always sent): another day or amount is a projection.
    expect(cashOpeningKind(cashView("approved", { enteredBalance: { cents: dollars(18400), day: "2026-11-30" } }))).toBe("projected");
    expect(cashOpeningKind(cashView("approved", { enteredBalance: { cents: dollars(18000), day: "2026-12-01" } }))).toBe("projected");
  });
});

describe("the payout table and the weekly picture", () => {
  it("lists the months oldest first; a month the server marks projected is still building up", () => {
    const lines = cashPayoutLines(cashView("approved", { payoutTable: [...cashView().payoutTable].reverse() }));
    expect(lines.map((line) => [line.month, line.forming])).toEqual([
      ["2026-10", false],
      ["2026-11", false],
      ["2026-12", true],
    ]);
    // The server's mark decides (decision 7: always sent), never the month's place.
    const marked = cashView().payoutTable.map((row) => ({ ...row, projected: row.month !== "2026-10" }));
    expect(cashPayoutLines(cashView("approved", { payoutTable: marked })).map((line) => line.forming)).toEqual([false, true, true]);
  });

  it("scales the weeks and the low point to the largest balance", () => {
    const chart = cashWeekChart(cashView());
    expect(chart.split).toBe(false);
    expect(chart.bars.map((bar) => bar.height)).toEqual([100, 93.5, 83, 69.4]);
    expect(chart.low).toEqual({ day: "2026-12-03", balanceCents: dollars(14920), negative: false, height: 41.4 });
  });

  it("splits around zero when a balance goes below it", () => {
    const chart = cashWeekChart(
      cashView("approved", {
        weeks: [
          { endDay: "2026-12-07", balanceCents: dollars(2000) },
          { endDay: "2026-12-14", balanceCents: dollars(-1000) },
        ],
        lowPoint: { day: "2026-12-12", balanceCents: dollars(-4000) },
      }),
    );
    expect(chart.split).toBe(true);
    expect(chart.bars.map((bar) => [bar.negative, bar.height])).toEqual([
      [false, 50],
      [true, 25],
    ]);
    expect(chart.low).toMatchObject({ negative: true, height: 100 });
    expect(cashWeekChart(cashView("approved", { weeks: [], lowPoint: { day: "2026-12-01", balanceCents: "0" } })).bars).toEqual([]);
  });
});

describe("the bank balance form", () => {
  it("reads the amount strictly in the UI language, with a minus for an overdrawn account", () => {
    expect(parseCashBalanceAmount("18.400", "tr")).toEqual({ ok: true, cents: dollars(18400) });
    expect(parseCashBalanceAmount(" 18.400,5 ", "tr")).toEqual({ ok: true, cents: "1840050.0000000" });
    expect(parseCashBalanceAmount("18,400.50", "en")).toEqual({ ok: true, cents: "1840050.0000000" });
    expect(parseCashBalanceAmount("-1.250,50", "tr")).toEqual({ ok: true, cents: "-125050.0000000" });
    expect(parseCashBalanceAmount("−1.250", "tr")).toEqual({ ok: true, cents: dollars(-1250) });
    expect(parseCashBalanceAmount("", "tr")).toEqual({ ok: false, reason: "empty" });
    expect(parseCashBalanceAmount("-", "tr")).toEqual({ ok: false, reason: "invalid" });
    expect(parseCashBalanceAmount("18,400.50", "tr")).toEqual({ ok: false, reason: "invalid" });
    expect(parseCashBalanceAmount("on sekiz", "en")).toEqual({ ok: false, reason: "invalid" });
  });

  it("writes an amount back the way the field reads it", () => {
    expect(cashBalanceInputText("1840050.0000000", "tr")).toBe("18.400,50");
    expect(cashBalanceInputText(dollars(18400), "en")).toBe("18,400");
    expect(cashBalanceInputText("-125050.0000000", "tr")).toBe("-1.250,50");
    expect(parseCashBalanceAmount(cashBalanceInputText("-125050.0000000", "en"), "en")).toEqual({ ok: true, cents: "-125050.0000000" });
  });

  it("takes a calendar day the server accepts: today back to 400 days ago", () => {
    expect(cashBalanceDayProblem("2026-12-01", "2026-12-01")).toBeNull();
    expect(cashBalanceDayProblem("2025-10-27", "2026-12-01")).toBeNull();
    expect(cashBalanceDayProblem("2025-10-26", "2026-12-01")).toBe("dayTooOld");
    expect(cashBalanceDayProblem("2026-12-02", "2026-12-01")).toBe("dayFuture");
    expect(cashBalanceDayProblem("2026-02-30", "2026-12-01")).toBe("dayInvalid");
    expect(cashBalanceDayProblem("", "2026-12-01")).toBe("dayInvalid");
  });
});

describe("the payout days form", () => {
  it("takes each field's range from the shared schema", () => {
    expect(cashSettingsBounds("storePayoutLagDays")).toEqual({ min: 0, max: 120 });
    expect(cashSettingsBounds("inAppAdsPayoutMonthsLater")).toEqual({ min: 0, max: 6 });
    expect(cashSettingsBounds("inAppAdsPayoutDay")).toEqual({ min: 1, max: 31 });
  });

  it("sends all three as whole numbers in range, or names each field that is not", () => {
    const texts = cashSettingsTexts({ storePayoutLagDays: 45, inAppAdsPayoutMonthsLater: 0, inAppAdsPayoutDay: 1 });
    expect(texts).toEqual({ storePayoutLagDays: "45", inAppAdsPayoutMonthsLater: "0", inAppAdsPayoutDay: "1" });
    expect(parseCashSettingsForm(texts)).toEqual({ ok: true, body: { storePayoutLagDays: 45, inAppAdsPayoutMonthsLater: 0, inAppAdsPayoutDay: 1 } });
    expect(parseCashSettingsForm({ storePayoutLagDays: " 34 ", inAppAdsPayoutMonthsLater: "1", inAppAdsPayoutDay: "21" })).toEqual({
      ok: true,
      body: { storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 21 },
    });
    expect(parseCashSettingsForm({ storePayoutLagDays: "121", inAppAdsPayoutMonthsLater: "1.5", inAppAdsPayoutDay: "0" })).toEqual({
      ok: false,
      problems: {
        storePayoutLagDays: { min: 0, max: 120 },
        inAppAdsPayoutMonthsLater: { min: 0, max: 6 },
        inAppAdsPayoutDay: { min: 1, max: 31 },
      },
    });
    expect(parseCashSettingsForm({ storePayoutLagDays: "", inAppAdsPayoutMonthsLater: "2", inAppAdsPayoutDay: "-3" })).toMatchObject({
      ok: false,
      problems: { storePayoutLagDays: { min: 0, max: 120 }, inAppAdsPayoutDay: { min: 1, max: 31 } },
    });
  });

  // Fork (finance) AdMob (owner decision 2026-12-01): AdMob pays around the 21st of the next month, so in-app ad income
  // is expected one month later by default (it was two).
  it("starts from the defaults, in-app ads one month later, and words one month in both languages", () => {
    expect(cashSettingsTexts(BUSINESS_CASH_SETTINGS_DEFAULTS)).toEqual({ storePayoutLagDays: "34", inAppAdsPayoutMonthsLater: "1", inAppAdsPayoutDay: "21" });
    const values = { days: 34, months: 1, count: 1, day: 21 };
    expect(i18n.getFixedT("tr", FORK_NAMESPACE)("financeCash.lags.defaults", values)).toBe(
      "Varsayılan: mağaza 34 gün sonra; reklam ağı 1 ay sonra, ayın 21. günü.",
    );
    expect(i18n.getFixedT("en", FORK_NAMESPACE)("financeCash.lags.defaults", values)).toBe(
      "Default: the store after 34 days; the ad network 1 month later, on day 21.",
    );
    expect(i18n.getFixedT("en", FORK_NAMESPACE)("financeCash.lags.defaults", { ...values, months: 2, count: 2 })).toBe(
      "Default: the store after 34 days; the ad network 2 months later, on day 21.",
    );
  });
});
