import { describe, expect, it } from "vitest";
import { addCents, subtractCents } from "../money.js";
import {
  BUSINESS_CASH_GROUP_SCHEDULES,
  businessCashBalanceRange,
  businessCashCostBasisMonth,
  businessCashIncome,
  businessCashLastViewMonth,
  businessCashMarketingPlan,
  businessCashMonthFigures,
  businessCashMonthsToRead,
  businessCashPayoutTable,
  businessInAppAdsPayoutDay,
  businessStorePayoutDay,
  computeBusinessCashView,
  projectBusinessCash,
  resolveBusinessCashSettings,
  sumCents,
  type BusinessBudgetRowLite,
  type BusinessCashModel,
  type BusinessCashMonthFigures,
} from "../business-finance.js";
import { ID_1, ID_2, usd } from "./test-fixtures.js";

/**
 * Fork (finance, phase 3): the cash view's rules (doc §6.5 "Cash", §13.3 item 27) on the draft's December (FinansKasa:
 * 18.400 $ in the bank on 1 December, October's income paid on 4 and 21 December, November's costs repeated, a 9.100 $
 * plan or a 12.300 $ proposal → 25.040 $ / 21.840 $ at month end). Every expected value was computed by a separate
 * implementation of the same rules (1e-7 cent units, half away from zero); the weekly values differ from the draft's
 * hand-drawn ones by a few tens of dollars, as §12.5 allows. Figures are made up.
 */

const DEFAULTS = resolveBusinessCashSettings({});
/**
 * The draft's December predates the owner's AdMob decision of 2026-12-01 (in-app ad income paid one month later by
 * default, it was two): its October in-app income is paid on 21 December, so the sample month keeps two months.
 */
const DRAFT_SETTINGS = resolveBusinessCashSettings({ inAppAdsPayoutMonthsLater: 2 });

function figures(
  month: string,
  fields: Partial<Record<"sub" | "ads" | "servers" | "ai" | "tools" | "salaries" | "fixed", number>>,
): BusinessCashMonthFigures {
  return {
    month,
    subscriptionNetCents: usd(fields.sub ?? 0),
    inAppAdsCents: usd(fields.ads ?? 0),
    costs: {
      servers: usd(fields.servers ?? 0),
      ai_agents: usd(fields.ai ?? 0),
      tools: usd(fields.tools ?? 0),
      salaries: usd(fields.salaries ?? 0),
      fixed_other: usd(fields.fixed ?? 0),
    },
  };
}

const FIGURES = {
  "2026-10": figures("2026-10", { sub: 22480, ads: 1020 }),
  "2026-11": figures("2026-11", { sub: 24980, ads: 1130, servers: 4960, ai: 1640, tools: 1160 }),
};
/** Today is 1 December 2026: November is the last complete month, October is closed. */
const MODEL: BusinessCashModel = { currentMonth: "2026-12", settings: DRAFT_SETTINGS, figures: FIGURES, closedMonths: ["2026-10"] };
const BALANCE = { cents: usd(18400), day: "2026-12-01" };
const cents = (text: string) => text;

describe("cash settings, payout days and the months a view reads", () => {
  it("fills the defaults and keeps only values the settings schema accepts", () => {
    // Owner decision of 2026-12-01 (AdMob pays around the 21st of the next month): one month, it was two.
    expect(resolveBusinessCashSettings({})).toEqual({ storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 21 });
    expect(resolveBusinessCashSettings(null)).toEqual(DEFAULTS);
    expect(resolveBusinessCashSettings([1, 2])).toEqual(DEFAULTS);
    expect(resolveBusinessCashSettings({ storePayoutLagDays: 10, inAppAdsPayoutMonthsLater: 0, inAppAdsPayoutDay: 31 })).toEqual({
      storePayoutLagDays: 10,
      inAppAdsPayoutMonthsLater: 0,
      inAppAdsPayoutDay: 31,
    });
    // Out of range, a fraction, text and a negative number fall back to their defaults one by one.
    expect(resolveBusinessCashSettings({ storePayoutLagDays: 121, inAppAdsPayoutMonthsLater: 1.5, inAppAdsPayoutDay: "5" })).toEqual(DEFAULTS);
    expect(resolveBusinessCashSettings({ storePayoutLagDays: -1, inAppAdsPayoutMonthsLater: 7, inAppAdsPayoutDay: 0 })).toEqual(DEFAULTS);
    expect(resolveBusinessCashSettings({ storePayoutLagDays: 0, inAppAdsPayoutDay: 32 })).toEqual({ ...DEFAULTS, storePayoutLagDays: 0 });
  });

  it("dates the store payout 34 days after the month's last day, across month and year ends", () => {
    expect(businessStorePayoutDay("2026-10", DEFAULTS)).toBe("2026-12-04");
    expect(businessStorePayoutDay("2026-11", DEFAULTS)).toBe("2027-01-03");
    expect(businessStorePayoutDay("2026-12", DEFAULTS)).toBe("2027-02-03");
    expect(businessStorePayoutDay("2027-01", DEFAULTS)).toBe("2027-03-06");
    expect(businessStorePayoutDay("2028-02", DEFAULTS)).toBe("2028-04-03");
    expect(businessStorePayoutDay("2026-11", { ...DEFAULTS, storePayoutLagDays: 0 })).toBe("2026-11-30");
    expect(businessStorePayoutDay("2026-11", { ...DEFAULTS, storePayoutLagDays: 120 })).toBe("2027-03-30");
  });

  it("dates the in-app ad payout on day 21 of the next month by default (owner decision of 2026-12-01)", () => {
    expect(businessInAppAdsPayoutDay("2026-10", DEFAULTS)).toBe("2026-11-21");
    expect(businessInAppAdsPayoutDay("2026-11", DEFAULTS)).toBe("2026-12-21");
    expect(businessInAppAdsPayoutDay("2026-12", DEFAULTS)).toBe("2027-01-21");
    expect(businessInAppAdsPayoutDay("2027-01", { ...DEFAULTS, inAppAdsPayoutDay: 31 })).toBe("2027-02-28");
  });

  it("dates the in-app ad payout on day 21 two months later, the month's last day when it is shorter", () => {
    expect(businessInAppAdsPayoutDay("2026-10", DRAFT_SETTINGS)).toBe("2026-12-21");
    expect(businessInAppAdsPayoutDay("2026-11", DRAFT_SETTINGS)).toBe("2027-01-21");
    expect(businessInAppAdsPayoutDay("2026-12", DRAFT_SETTINGS)).toBe("2027-02-21");
    const day31 = { ...DRAFT_SETTINGS, inAppAdsPayoutDay: 31 };
    expect(businessInAppAdsPayoutDay("2026-12", day31)).toBe("2027-02-28");
    expect(businessInAppAdsPayoutDay("2027-12", day31)).toBe("2028-02-29");
    expect(businessInAppAdsPayoutDay("2026-10", day31)).toBe("2026-12-31");
    expect(businessInAppAdsPayoutDay("2026-11", { ...DEFAULTS, inAppAdsPayoutMonthsLater: 0 })).toBe("2026-11-21");
    expect(businessInAppAdsPayoutDay("2026-06", { ...DEFAULTS, inAppAdsPayoutMonthsLater: 6 })).toBe("2026-12-21");
  });

  it("lets a balance carry a day from 400 days back to today", () => {
    expect(businessCashBalanceRange("2026-12-01")).toEqual({ min: "2025-10-27", max: "2026-12-01" });
  });

  it("repeats the month before's costs, never a month that has not ended, and projects at most 12 months ahead", () => {
    expect(businessCashCostBasisMonth("2026-12", "2026-12")).toBe("2026-11");
    expect(businessCashCostBasisMonth("2027-01", "2026-12")).toBe("2026-11");
    expect(businessCashCostBasisMonth("2027-03", "2026-12")).toBe("2026-11");
    expect(businessCashCostBasisMonth("2026-10", "2026-12")).toBe("2026-09");
    expect(businessCashCostBasisMonth("2027-01", "2027-01")).toBe("2026-12");
    expect(businessCashLastViewMonth("2026-12")).toBe("2027-12");
  });

  it("names the plan, figure and cost months a view reads", () => {
    expect(businessCashMonthsToRead({ month: "2026-12", balanceDay: "2026-12-01", currentMonth: "2026-12" })).toEqual({
      planMonths: ["2026-12"],
      figureMonths: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"],
      costMonths: ["2026-11"],
    });
    expect(businessCashMonthsToRead({ month: "2027-01", balanceDay: "2026-10-20", currentMonth: "2026-12" })).toEqual({
      planMonths: ["2026-10", "2026-11", "2026-12", "2027-01"],
      figureMonths: ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"],
      costMonths: ["2026-09", "2026-10", "2026-11"],
    });
  });
});

describe("a month's figures (the P&L rule) and the marketing plan", () => {
  it("reads the store's payout, in-app ads and the repeated costs from the month's category sums", () => {
    const categories = [
      { category: "customers_paid" as const, usdCents: usd(33600) },
      { category: "store_tax" as const, usdCents: usd(-2400) },
      { category: "refunds" as const, usdCents: usd(-740) },
      { category: "store_commission" as const, usdCents: usd(-5480) },
      { category: "in_app_ads" as const, usdCents: usd(1130) },
      { category: "other_income" as const, usdCents: usd(500) },
      { category: "ad_spend" as const, usdCents: usd(6420) },
      { category: "servers" as const, usdCents: usd(4960) },
      { category: "tools" as const, usdCents: usd(900) },
      { category: "subscriptions" as const, usdCents: usd(260) },
      { category: "salaries" as const, usdCents: usd(3000) },
      { category: "fixed_other" as const, usdCents: usd(700) },
      { category: "other_expense" as const, usdCents: usd(450) },
    ];
    const off = businessCashMonthFigures({ month: "2026-11", categories, aiCostCents: usd(1640), includeSalaries: false, includeFixedCosts: false });
    expect(off).toEqual({
      month: "2026-11",
      subscriptionNetCents: usd(24980),
      inAppAdsCents: usd(1130),
      costs: { servers: usd(4960), ai_agents: usd(1640), tools: usd(1160), salaries: usd(0), fixed_other: usd(0) },
    });
    const on = businessCashMonthFigures({ month: "2026-11", categories, aiCostCents: usd(1640), includeSalaries: true, includeFixedCosts: true });
    expect(on.costs).toMatchObject({ salaries: usd(3000), fixed_other: usd(700) });
  });

  const area = { a: ID_1, b: ID_2, c: "33333333-3333-4333-8333-333333333333" };
  const budget = (id: string, areaId: string, month: string, amount: number, status: BusinessBudgetRowLite["status"], decidedAt?: string): BusinessBudgetRowLite =>
    ({ id, areaId, month, amountCents: usd(amount), status, decidedAt: decidedAt ?? null });
  const approved = [
    budget("b-1", area.a, "2026-11", 4500, "approved"),
    budget("b-2", area.a, "2026-12", 5000, "approved"),
    budget("b-3", area.b, "2026-10", 2500, "approved"),
    budget("b-4", area.c, "2026-12", 999, "approved"),
  ];

  it("sums the live areas' effective plans, carry-over included, under the approved scenario", () => {
    const plan = businessCashMarketingPlan({ month: "2026-12", scenario: "approved", areaIds: [area.a, area.b], approved });
    expect(plan.totalCents).toBe(usd(7500));
    expect(plan.areas).toEqual([
      { areaId: area.a, budgetId: "b-2", amountCents: usd(5000), status: "approved", carriedOverFrom: null },
      { areaId: area.b, budgetId: "b-3", amountCents: usd(2500), status: "approved", carriedOverFrom: "2026-10" },
    ]);
    // A proposal changes nothing under the approved scenario; an area without any plan is left out.
    const withProposal = businessCashMarketingPlan({
      month: "2026-12", scenario: "approved", areaIds: [area.a, area.b, "44444444-4444-4444-8444-444444444444"], approved,
      proposals: [budget("p-1", area.a, "2026-12", 9000, "requested")],
    });
    expect(withProposal.totalCents).toBe(usd(7500));
    expect(withProposal.areas).toHaveLength(2);
  });

  it("counts each area's pending budget as approved under the proposal scenario: a request before a draft", () => {
    const proposals = [
      budget("p-1", area.a, "2026-12", 6000, "draft"),
      budget("p-2", area.a, "2026-12", 6500, "requested"),
      budget("p-3", area.b, "2026-11", 3000, "draft"),
    ];
    const plan = businessCashMarketingPlan({ month: "2026-12", scenario: "proposal", areaIds: [area.a, area.b], approved, proposals });
    expect(plan.areas).toEqual([
      { areaId: area.a, budgetId: "p-2", amountCents: usd(6500), status: "requested", carriedOverFrom: null },
      // November's draft is later than October's approval, so it carries over into December.
      { areaId: area.b, budgetId: "p-3", amountCents: usd(3000), status: "draft", carriedOverFrom: "2026-11" },
    ]);
    expect(plan.totalCents).toBe(usd(9500));
    // An approved budget of a later month wins over an earlier proposal.
    const later = businessCashMarketingPlan({
      month: "2026-12", scenario: "proposal", areaIds: [area.a], approved, proposals: [budget("p-4", area.a, "2026-11", 7000, "requested")],
    });
    expect(later.areas).toEqual([{ areaId: area.a, budgetId: "b-2", amountCents: usd(5000), status: "approved", carriedOverFrom: null }]);
    // A proposal for a later month does not reach December.
    const future = businessCashMarketingPlan({
      month: "2026-12", scenario: "proposal", areaIds: [area.a], approved, proposals: [budget("p-5", area.a, "2027-01", 7000, "draft")],
    });
    expect(future.totalCents).toBe(usd(5000));
  });
});

describe("the projection (§6.5)", () => {
  const project = (plan: number, balance = BALANCE, month = "2026-12", model: BusinessCashModel = MODEL, plans: Record<string, number> = {}) =>
    projectBusinessCash({
      ...model,
      month,
      balance,
      marketingPlans: Object.fromEntries(Object.entries({ [month]: plan, ...plans }).map(([key, value]) => [key, usd(value)])),
    });

  it("answers the draft's December: 25.040 $ at month end with the approved plan", () => {
    const view = project(9100);
    expect(view.openingBalance).toEqual({ cents: usd(18400), day: "2026-12-01" });
    expect(view.inflows).toEqual([
      { kind: "subscription", label: "subscription", sourceMonth: "2026-10", cents: usd(22480), day: "2026-12-04", certainty: "final", projected: false },
      { kind: "in_app_ads", label: "in_app_ads", sourceMonth: "2026-10", cents: usd(1020), day: "2026-12-21", certainty: "final", projected: false },
    ]);
    expect(view.outflows).toEqual([
      { group: "marketing", cents: usd(9100), schedule: "daily", basisMonth: null },
      { group: "servers", cents: usd(4960), schedule: "day_1_and_15", basisMonth: "2026-11" },
      { group: "ai_agents", cents: usd(1640), schedule: "month_end", basisMonth: "2026-11" },
      { group: "tools", cents: usd(1160), schedule: "daily", basisMonth: "2026-11" },
    ]);
    expect(view.inflowTotalCents).toBe(usd(23500));
    expect(view.outflowTotalCents).toBe(usd(16860));
    expect(view.marketingCents).toBe(usd(9100));
    expect(view.monthEndBalanceCents).toBe(usd(25040));
    expect(view.weeks).toEqual([
      { endDay: "2026-12-07", balanceCents: cents("3608322.5806452") },
      { endDay: "2026-12-14", balanceCents: cents("3376645.1612903") },
      { endDay: "2026-12-21", balanceCents: cents("2998967.7419355") },
      { endDay: "2026-12-31", balanceCents: usd(25040) },
    ]);
    // The lowest closing balance is the day before the store payout (the draft: "3 Aralık, 14.920 $").
    expect(view.lowPoint).toEqual({ day: "2026-12-03", balanceCents: cents("1492709.6774194") });
    expect(view.days).toHaveLength(31);
    expect(view.days[0]).toEqual({ day: "2026-12-01", balanceCents: cents("1558903.2258064") });
    // The second half of the servers leaves on the 15th: 2.480 $ plus that day's plan and tools.
    expect(view.days.slice(13, 16)).toEqual([
      { day: "2026-12-14", balanceCents: cents("3376645.1612903") },
      { day: "2026-12-15", balanceCents: cents("3095548.3870967") },
      { day: "2026-12-16", balanceCents: cents("3062451.6129033") },
    ]);
  });

  it("leaves both server payments out for a balance typed after the 15th", () => {
    const view = project(9100, { cents: usd(18400), day: "2026-12-16" });
    expect(view.outflows.map((entry) => [entry.group, entry.cents])).toEqual([
      ["marketing", cents("469677.4193548")],
      ["ai_agents", usd(1640)],
      ["tools", cents("59870.9677419")],
    ]);
    expect(view.monthEndBalanceCents).toBe(cents("1248451.6129033"));
  });

  it("answers 21.840 $ when the 12.300 $ proposal is approved", () => {
    const view = project(12300);
    expect(view.monthEndBalanceCents).toBe(usd(21840));
    expect(view.outflowTotalCents).toBe(usd(20060));
    expect(view.weeks.map((week) => week.balanceCents)).toEqual(["3536064.5161290", "3232129.0322581", "2782193.5483871", usd(21840)]);
    expect(view.lowPoint).toEqual({ day: "2026-12-03", balanceCents: cents("1461741.9354839") });
  });

  it("counts from a balance typed in the month: earlier payouts and payments are already in it", () => {
    const view = project(9100, { cents: usd(18400), day: "2026-12-10" });
    expect(view.openingBalance).toEqual({ cents: usd(18400), day: "2026-12-10" });
    // October's store payout (4 December) is already in the bank; only the in-app payout is still to come.
    expect(view.inflows.map((entry) => [entry.kind, entry.day])).toEqual([["in_app_ads", "2026-12-21"]]);
    expect(view.outflows).toEqual([
      { group: "marketing", cents: cents("645806.4516129"), schedule: "daily", basisMonth: null },
      { group: "servers", cents: usd(2480), schedule: "day_1_and_15", basisMonth: "2026-11" },
      { group: "ai_agents", cents: usd(1640), schedule: "month_end", basisMonth: "2026-11" },
      { group: "tools", cents: cents("82322.5806452"), schedule: "daily", basisMonth: "2026-11" },
    ]);
    expect(view.monthEndBalanceCents).toBe(cents("801870.9677419"));
    expect(addCents(view.openingBalance.cents, subtractCents(view.inflowTotalCents, view.outflowTotalCents))).toBe(view.monthEndBalanceCents);
    expect(view.weeks).toEqual([
      { endDay: "2026-12-14", balanceCents: cents("1674516.1290322") },
      { endDay: "2026-12-21", balanceCents: cents("1296838.7096774") },
      { endDay: "2026-12-31", balanceCents: cents("801870.9677419") },
    ]);
    expect(view.lowPoint).toEqual({ day: "2026-12-31", balanceCents: cents("801870.9677419") });
    expect(view.days[0]!.day).toBe("2026-12-10");
  });

  it("walks a balance of an earlier month to the viewed month's first day, across the year end", () => {
    const view = project(9100, { cents: usd(18400), day: "2026-12-15" }, "2027-01", MODEL, { "2026-12": 9100 });
    // 15–31 December: half the servers, the AI cost, 17 days of plan and tools, October's in-app payout.
    expect(view.openingBalance).toEqual({ cents: cents("967354.8387097"), day: "2027-01-01" });
    expect(view.inflows).toEqual([
      { kind: "subscription", label: "subscription", sourceMonth: "2026-11", cents: usd(24980), day: "2027-01-03", certainty: "estimated", projected: false },
      { kind: "in_app_ads", label: "in_app_ads", sourceMonth: "2026-11", cents: usd(1130), day: "2027-01-21", certainty: "estimated", projected: false },
    ]);
    // January repeats November's costs: December has not ended.
    expect(view.outflows.map((entry) => [entry.group, entry.cents, entry.basisMonth])).toEqual([
      ["marketing", usd(9100), null],
      ["servers", usd(4960), "2026-11"],
      ["ai_agents", usd(1640), "2026-11"],
      ["tools", usd(1160), "2026-11"],
    ]);
    expect(view.monthEndBalanceCents).toBe(cents("1892354.8387097"));
    expect(view.lowPoint).toEqual({ day: "2027-01-02", balanceCents: cents("653161.2903226") });
    expect(view.weeks.map((week) => week.endDay)).toEqual(["2027-01-07", "2027-01-14", "2027-01-21", "2027-01-31"]);
  });

  it("projects the income of a month that has not ended from the last complete month", () => {
    const view = project(9100, BALANCE, "2027-02", MODEL, { "2026-12": 9100, "2027-01": 9100 });
    expect(view.inflows).toEqual([
      { kind: "subscription", label: "subscription", sourceMonth: "2026-12", cents: usd(24980), day: "2027-02-03", certainty: "estimated", projected: true },
      { kind: "in_app_ads", label: "in_app_ads", sourceMonth: "2026-12", cents: usd(1130), day: "2027-02-21", certainty: "estimated", projected: true },
    ]);
    expect(view.openingBalance).toEqual({ cents: usd(34290), day: "2027-02-01" });
    expect(view.monthEndBalanceCents).toBe(usd(43540));
    expect(view.lowPoint).toEqual({ day: "2027-02-02", balanceCents: cents("3107714.2857143") });
    expect(view.weeks.at(-1)).toEqual({ endDay: "2027-02-28", balanceCents: usd(43540) });
  });

  it("applies the owner's cash settings", () => {
    const view = project(9100, BALANCE, "2026-12", { ...MODEL, settings: resolveBusinessCashSettings({ storePayoutLagDays: 10, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 31 }) });
    expect(view.inflows.map((entry) => [entry.kind, entry.sourceMonth, entry.day, entry.cents, entry.certainty])).toEqual([
      ["subscription", "2026-11", "2026-12-10", usd(24980), "estimated"],
      ["in_app_ads", "2026-11", "2026-12-31", usd(1130), "estimated"],
    ]);
    expect(view.monthEndBalanceCents).toBe(usd(27650));
    expect(view.lowPoint).toEqual({ day: "2026-12-09", balanceCents: cents("1294129.0322581") });
  });

  it("takes salaries and fixed costs on the 1st, and a spread plan adds up to the cent", () => {
    const model: BusinessCashModel = {
      ...MODEL,
      figures: { ...FIGURES, "2026-11": figures("2026-11", { salaries: 3000, fixed: 700 }) },
      closedMonths: [],
    };
    const view = project(1000, { cents: usd(5000), day: "2026-12-01" }, "2026-12", { ...model, figures: { "2026-11": model.figures["2026-11"]! } });
    expect(view.outflows).toEqual([
      { group: "marketing", cents: usd(1000), schedule: "daily", basisMonth: null },
      { group: "salaries", cents: usd(3000), schedule: "day_1", basisMonth: "2026-11" },
      { group: "fixed_other", cents: usd(700), schedule: "day_1", basisMonth: "2026-11" },
    ]);
    expect(BUSINESS_CASH_GROUP_SCHEDULES).toMatchObject({ salaries: "day_1", fixed_other: "day_1" });
    // 5.000 − 3.700 − one day of 1.000 $ / 31.
    expect(view.days[0]).toEqual({ day: "2026-12-01", balanceCents: cents("126774.1935484") });
    expect(view.monthEndBalanceCents).toBe(usd(300));
    expect(view.inflows).toEqual([]);
  });

  it("keeps a negative balance, and names the earliest day of a tie as the low point", () => {
    const flat = projectBusinessCash({ ...MODEL, figures: {}, closedMonths: [], month: "2026-12", balance: { cents: usd(-500), day: "2026-12-05" }, marketingPlans: {} });
    expect(flat.monthEndBalanceCents).toBe(usd(-500));
    expect(flat.lowPoint).toEqual({ day: "2026-12-05", balanceCents: usd(-500) });
    expect(flat.outflows).toEqual([{ group: "marketing", cents: usd(0), schedule: "daily", basisMonth: null }]);
    expect(flat.weeks.map((week) => week.endDay)).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-31"]);
  });

  it("refuses a balance dated after the month", () => {
    expect(() => project(9100, { cents: usd(100), day: "2027-01-01" })).toThrow(/after the month/);
  });
});

describe("the GET /cash body", () => {
  const plans = { approved: { "2026-12": usd(9100) }, proposal: { "2026-12": usd(12300) } };

  it("carries the asked scenario, the other one's totals and the payout table", () => {
    const view = computeBusinessCashView({ ...MODEL, month: "2026-12", scenario: "approved", asOfDay: "2026-11-30", balance: BALANCE, marketingPlans: plans });
    expect(view).toMatchObject({
      month: "2026-12",
      scenario: "approved",
      asOfDay: "2026-11-30",
      enteredBalance: { cents: usd(18400), day: "2026-12-01" },
      openingBalance: { cents: usd(18400), day: "2026-12-01" },
      inflowTotalCents: usd(23500),
      outflowTotalCents: usd(16860),
      monthEndBalanceCents: usd(25040),
      otherScenarioMonthEndCents: usd(21840),
      otherScenarioOutflowTotalCents: usd(20060),
      otherScenarioMarketingCents: usd(12300),
      projectionBasisMonth: "2026-11",
    });
    expect(view.payoutTable).toEqual([
      { month: "2026-10", subscriptionNetCents: usd(22480), inAppAdsCents: usd(1020), storePayoutDay: "2026-12-04", inAppAdsPayoutDay: "2026-12-21", certainty: "final", projected: false },
      { month: "2026-11", subscriptionNetCents: usd(24980), inAppAdsCents: usd(1130), storePayoutDay: "2027-01-03", inAppAdsPayoutDay: "2027-01-21", certainty: "estimated", projected: false },
      // December has not ended ("Henüz oluşuyor"): November's figures stand in for it.
      { month: "2026-12", subscriptionNetCents: usd(24980), inAppAdsCents: usd(1130), storePayoutDay: "2027-02-03", inAppAdsPayoutDay: "2027-02-21", certainty: "estimated", projected: true },
    ]);
    const proposal = computeBusinessCashView({ ...MODEL, month: "2026-12", scenario: "proposal", asOfDay: "2026-11-30", balance: BALANCE, marketingPlans: plans });
    expect(proposal).toMatchObject({ scenario: "proposal", monthEndBalanceCents: usd(21840), otherScenarioMonthEndCents: usd(25040), otherScenarioMarketingCents: usd(9100) });
    expect(sumCents(proposal.outflows.map((entry) => entry.cents))).toBe(usd(20060));
  });

  it("marks a closed month final and an open one estimated", () => {
    expect(businessCashIncome("2026-10", MODEL)).toMatchObject({ certainty: "final", projected: false, basisMonth: null });
    expect(businessCashIncome("2026-11", MODEL)).toMatchObject({ certainty: "estimated", projected: false, basisMonth: null });
    expect(businessCashIncome("2027-03", MODEL)).toMatchObject({ certainty: "estimated", projected: true, basisMonth: "2026-11", subscriptionNetCents: usd(24980) });
    expect(businessCashIncome("2026-09", MODEL)).toMatchObject({ subscriptionNetCents: usd(0), inAppAdsCents: usd(0) });
    expect(businessCashPayoutTable("2026-12", { ...MODEL, settings: { ...DEFAULTS, storePayoutLagDays: 0, inAppAdsPayoutMonthsLater: 0 } }).map((row) => row.month)).toEqual(["2026-12"]);
  });
});
