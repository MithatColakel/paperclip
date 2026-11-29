import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEFAULT_VERDICT_RULE, BUSINESS_SUBSCRIPTION_CATEGORIES, businessBasisIncomeCategories,
  businessCampaignMoneySettingsSchema, businessFinanceSettingsUpdateSchema, businessRatioSchema, campaignMoney,
} from "../business-finance.js";
import { AS_OF, ID_1, ID_2, novemberDay, usd } from "./test-fixtures.js";

/**
 * Fork (finance, phase 2): the parts of Paperclip campaign money (§4.9) that the "Para" tab added to the shared rules:
 * linked ad spend in the cost but not in the budget use, no ratio before a revenue day is measured, the baseline's
 * categories per basis, and the money-settings body (one entry per source and screen; a ratio that is not a number is a
 * 400, never a throw).
 */
describe("Paperclip campaign money (phase 2 additions)", () => {
  const blackFriday = {
    manualCents: usd(70),
    agentCents: usd(340),
    budgetCents: usd(600),
    dailyRevenue: [
      { day: novemberDay(24), cents: usd(610) }, { day: novemberDay(25), cents: usd(1180) }, { day: novemberDay(26), cents: usd(840) },
      { day: novemberDay(27), cents: usd(630) }, { day: novemberDay(28), cents: null },
    ],
    baselinePerDayCents: usd(285),
    startDay: novemberDay(24),
    asOfDay: AS_OF,
    rule: BUSINESS_DEFAULT_VERDICT_RULE,
  };

  it("counts linked ad spend in the total cost, the ratios and the payback, never in the budget use", () => {
    expect(campaignMoney(blackFriday)).toMatchObject({ totalCostCents: usd(410), budgetUsePercent: "68", budgetLeftCents: usd(190), ratio: "7.9512", paybackDay: 1 });
    const withAds = campaignMoney({ ...blackFriday, adCents: usd(1590) });
    expect(withAds).toMatchObject({
      totalCostCents: usd(2000), budgetUsePercent: "68", budgetLeftCents: usd(190), revenueCents: usd(3260), extraCents: usd(2120),
      ratio: "1.6300", extraRatio: "1.0600", paybackDay: 3,
    });
    // An old campaign's verdict uses the total cost, ad spend included, as its spend.
    const old = { ...blackFriday, startDay: "2026-08-01", dailyRevenue: [{ day: "2026-08-01", cents: usd(150) }] };
    expect(campaignMoney({ ...old, manualCents: usd(100), agentCents: usd(50) }).verdict.verdict).toBe("early");
    expect(campaignMoney({ ...old, manualCents: usd(100), agentCents: usd(50), adCents: usd(100) }).verdict.verdict).toBe("losing");
  });

  it("has no ratio while no revenue day is measured, and a ratio of 0 once measured days bring nothing", () => {
    const unmeasured = campaignMoney({ ...blackFriday, dailyRevenue: [{ day: novemberDay(24), cents: null }, { day: novemberDay(25), cents: null }] });
    expect(unmeasured).toMatchObject({ revenueCents: usd(0), ratio: null, extraRatio: null, paybackDay: null, extraCents: null });
    expect(unmeasured.verdict.verdict).toBe("early");
    const measuredZero = campaignMoney({ ...blackFriday, dailyRevenue: [{ day: novemberDay(24), cents: usd(0) }] });
    expect(measuredZero).toMatchObject({ ratio: "0.0000", extraRatio: "-0.6951", extraCents: usd(-285) });
  });

  it("names the baseline's categories per basis: the four subscription lines net, customers paid gross", () => {
    expect(businessBasisIncomeCategories("net")).toEqual([...BUSINESS_SUBSCRIPTION_CATEGORIES]);
    expect(businessBasisIncomeCategories("gross")).toEqual(["customers_paid"]);
  });

  it("refuses a ratio that is not a number as a validation issue, never by throwing", () => {
    for (const value of ["abc", "-1", "1.23456", "1,20", ""]) {
      expect(businessRatioSchema.safeParse(value).success, value).toBe(false);
    }
    expect(businessRatioSchema.safeParse("0").success).toBe(false);
    expect(businessRatioSchema.parse(" 3.5 ")).toBe("3.5");
    expect(businessFinanceSettingsUpdateSchema.safeParse({ verdictProfitableMin: "abc" }).success).toBe(false);
    expect(businessCampaignMoneySettingsSchema.safeParse({ targetRatio: "abc" }).success).toBe(false);
  });

  it("takes each screen of a source once, whatever its filter", () => {
    const screen = { sourceId: ID_1, filter: "placement_id", externalId: "bf2026_a", label: "Black Friday ekranı" };
    expect(businessCampaignMoneySettingsSchema.safeParse({ screens: [screen, { ...screen, sourceId: ID_2 }], targetRatio: "3" }).success).toBe(true);
    expect(businessCampaignMoneySettingsSchema.safeParse({ screens: [screen, { ...screen, filter: "paywall_id", label: "Başka ad" }] }).success).toBe(false);
    const lettered = { ...screen, sourceId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" };
    expect(businessCampaignMoneySettingsSchema.safeParse({ screens: [lettered, { ...lettered, sourceId: lettered.sourceId.toUpperCase() }] }).success).toBe(false);
    expect(businessCampaignMoneySettingsSchema.safeParse({ screens: [], targetRatio: null }).success).toBe(true);
    expect(businessCampaignMoneySettingsSchema.safeParse({ screens: [{ ...screen, extra: true }] }).success).toBe(false);
  });
});
