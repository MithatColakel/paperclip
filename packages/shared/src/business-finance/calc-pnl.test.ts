import { describe, expect, it } from "vitest";
import {
  compareMonths, computeProducts, computeProfitAndLoss, computeSixMonths, formatMoneyCents, formatPercent,
  monthComparisonWindow, recurringReminders, sumCents,
} from "../business-finance.js";
import {
  AI_COST, AREA_A, AREA_B, AS_OF, MONTH, NBSP, PNL_INPUT, PRODUCT_A, PRODUCT_B, PROJECTS, SAMPLE_ROWS, TR, row, usd,
} from "./test-fixtures.js";

describe("computeProfitAndLoss", () => {
  it("reproduces the sample month: income 26.110 $, expenses 14.910 $, profit 11.200 $", () => {
    const pnl = computeProfitAndLoss(PNL_INPUT);
    expect(pnl.income).toEqual({
      customersPaidCents: usd(33600),
      storeTaxCents: usd(-2400),
      refundsCents: usd(-740),
      storeCommissionCents: usd(-5480),
      subscriptionNetCents: usd(24980),
      subscriptionTotalCents: usd(24980),
      split: { newCents: usd(9240), renewalCents: usd(15740), unknownCents: usd(0), newPercent: "37", renewalPercent: "63" },
      inAppAdsCents: usd(1130),
      inAppAdsEstimated: true,
      otherIncomeCents: usd(0),
      totalCents: usd(26110),
    });
    expect(pnl.expense.totalCents).toBe(usd(14910));
    expect(pnl.expense.groups.map((group) => [group.group, group.cents, group.sharePercent])).toEqual([
      ["marketing", usd(7150), "48"],
      ["servers", usd(4960), "33"],
      ["ai_agents", usd(1640), "11"],
      ["tools", usd(1160), "8"],
      ["other_expense", usd(0), "0"],
    ]);
    expect(pnl.expense.groups[0].lines).toEqual([
      { key: `ad_spend:${AREA_A}`, label: "Apple Ads · Örnek uygulama A", cents: usd(4180), areaId: AREA_A },
      { key: `ad_spend:${AREA_B}`, label: "Apple Ads · Örnek uygulama B", cents: usd(2240), areaId: AREA_B },
      { key: "creative", label: "Kreatif üretim", cents: usd(610) },
      { key: "store_page", label: "Mağaza sayfası çalışması", cents: usd(120) },
      { key: "content", label: "İçerik ve influencer", cents: usd(0) },
    ]);
    expect(pnl).toMatchObject({ profitCents: usd(11200), marginPercent: "43", basis: "net", grossWarning: false });
    expect(formatMoneyCents(pnl.income.totalCents, TR)).toBe(`26.110${NBSP}$`);
    expect(formatMoneyCents(pnl.expense.totalCents, TR)).toBe(`14.910${NBSP}$`);
    expect(formatMoneyCents(pnl.profitCents, TR)).toBe(`11.200${NBSP}$`);
    expect(formatPercent(pnl.marginPercent, TR)).toBe("%43");
  });

  it("counts salaries only with the switch on and adds the gross warning on the gross basis", () => {
    const withSalaries = computeProfitAndLoss({ ...PNL_INPUT, includeSalaries: true });
    expect(withSalaries.expense.totalCents).toBe(usd(17910));
    expect(withSalaries.expense.groups.map((group) => group.group)).toEqual(["marketing", "servers", "ai_agents", "tools", "salaries", "other_expense"]);
    const gross = computeProfitAndLoss({ ...PNL_INPUT, incomeBasis: "gross" });
    expect(gross.income.subscriptionTotalCents).toBe(usd(33600));
    expect(gross.income.subscriptionNetCents).toBe(usd(24980));
    expect(gross.income.totalCents).toBe(usd(34730));
    expect(gross.income.split).toMatchObject({ newCents: usd(12430), renewalCents: usd(21170), newPercent: "37" });
    expect(gross).toMatchObject({ basis: "gross", grossWarning: true, profitCents: usd(19820) });
  });

  it("splits contribution per product and keeps the identity with profit", () => {
    const { products, shared } = computeProducts({ ...PNL_INPUT, projects: PROJECTS });
    expect(products).toEqual([
      {
        projectId: PRODUCT_A, name: "Örnek uygulama A", incomeCents: usd(17900), directCents: usd(4680),
        directLines: [
          { key: "ad_spend", label: "Reklam harcaması", cents: usd(4180) },
          { key: "creative", label: "Kreatif üretim", cents: usd(380) },
          { key: "store_page", label: "Mağaza sayfası çalışması", cents: usd(120) },
        ],
        contributionCents: usd(13220), sharePercent: "69",
      },
      {
        projectId: PRODUCT_B, name: "Örnek uygulama B", incomeCents: usd(8210), directCents: usd(2470),
        directLines: [
          { key: "ad_spend", label: "Reklam harcaması", cents: usd(2240) },
          { key: "creative", label: "Kreatif üretim", cents: usd(230) },
        ],
        contributionCents: usd(5740), sharePercent: "31",
      },
    ]);
    expect(shared).toEqual({
      incomeCents: usd(0),
      costCents: usd(7760),
      lines: [
        { key: "servers", label: "Sunucular", cents: usd(4960) },
        { key: "ai_agents", label: "Yapay zekâ ve ajanlar", cents: usd(1640) },
        { key: "tools", label: "Araçlar", cents: usd(1160) },
      ],
    });
    const identity = sumCents([...products.map((product) => product.contributionCents), shared.incomeCents, `-${shared.costCents}`]);
    expect(identity).toBe(computeProfitAndLoss(PNL_INPUT).profitCents);
  });

  it("compares with the same days of the previous month and lists six months", () => {
    const october = [
      row({ day: "2026-10-10", category: "customers_paid", usdCents: usd(23500) }),
      row({ day: "2026-10-12", category: "servers", usdCents: usd(12280) }),
      row({ day: "2026-10-29", category: "customers_paid", usdCents: usd(5000) }),
    ];
    const window = monthComparisonWindow(MONTH, AS_OF);
    expect(window).toEqual({ previousMonth: "2026-10", throughDay: 27, previousAsOfDay: "2026-10-27" });
    const previous = computeProfitAndLoss({ ...PNL_INPUT, month: "2026-10", asOfDay: window!.previousAsOfDay, rows: october, aiCostCents: usd(1640) });
    const comparison = compareMonths(computeProfitAndLoss(PNL_INPUT), previous, window!);
    expect(comparison).toEqual({
      previousMonth: "2026-10", throughDay: 27, incomeChangePercent: "11", expenseChangePercent: "7", profitChangePercent: "17",
      previousProfitCents: usd(9580),
    });
    expect(monthComparisonWindow("2026-03", "2026-03-30")).toMatchObject({ previousMonth: "2026-02", throughDay: 28 });
    expect(monthComparisonWindow("2026-10", AS_OF)).toMatchObject({ previousMonth: "2026-09", throughDay: 30 });
    expect(monthComparisonWindow("2026-12", AS_OF)).toBeNull();

    const sixMonths = computeSixMonths({ ...PNL_INPUT, rows: [...SAMPLE_ROWS, ...october], aiCostByMonth: { "2026-11": AI_COST, "2026-10": usd(1640) } });
    expect(sixMonths.map((point) => point.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(sixMonths[5]).toEqual({ month: "2026-11", incomeCents: usd(26110), expenseCents: usd(14910), profitCents: usd(11200), partial: true, throughDay: AS_OF });
    // The whole of October counts in the chart (the 29 Oct income and the 31 Oct server row).
    expect(sixMonths[4]).toMatchObject({ incomeCents: usd(28500), expenseCents: usd(14420), partial: false, throughDay: "2026-10-31" });
    expect(sixMonths[0]).toMatchObject({ incomeCents: usd(0), expenseCents: usd(0), partial: false });
  });

  it("lists recurring invoice reminders from the 25th", () => {
    const entries = [
      { recurring: true, vendor: "Hetzner", category: "servers" as const, day: "2026-10-02", usdCents: usd(2140) },
      { recurring: true, vendor: "DigitalOcean", category: "servers" as const, day: "2026-10-03", usdCents: usd(2820) },
      { recurring: true, vendor: "DigitalOcean", category: "servers" as const, day: "2026-11-03", usdCents: usd(2820) },
      { recurring: true, vendor: "Adapty", category: "tools" as const, day: "2026-10-04", usdCents: usd(390) },
      { recurring: true, vendor: "Eski araç", category: "tools" as const, day: "2026-09-04", usdCents: usd(50) },
      { recurring: false, vendor: "Eski araç", category: "tools" as const, day: "2026-10-04", usdCents: usd(50) },
      { recurringKey: "tools:figma", recurring: true, vendor: "Figma", category: "tools" as const, day: "2026-10-05", usdCents: usd(45) },
    ];
    expect(recurringReminders(MONTH, "2026-11-24", entries, ["tools:figma"])).toEqual([]);
    const reminders = recurringReminders(MONTH, "2026-11-25", entries, ["tools:figma"]);
    expect(reminders).toEqual([
      { recurringKey: "servers:hetzner", vendor: "Hetzner", category: "servers", lastEnteredDay: "2026-10-02", lastUsdCents: usd(2140) },
      { recurringKey: "tools:adapty", vendor: "Adapty", category: "tools", lastEnteredDay: "2026-10-04", lastUsdCents: usd(390) },
    ]);
    expect(recurringReminders(MONTH, "2026-12-02", entries).map((reminder) => reminder.recurringKey)).toEqual(["servers:hetzner", "tools:adapty", "tools:figma"]);
    expect(recurringReminders("2026-12", "2026-11-27", entries)).toEqual([]);
  });
});
