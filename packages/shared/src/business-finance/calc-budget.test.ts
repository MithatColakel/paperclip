import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEFAULT_VERDICT_RULE, areaDataThrough, budgetArea, budgetBarTone, budgetForecast, budgetPaceStatus,
  budgetTotals, budgetWarn, campaignBaselinePerDay, campaignMoney, effectiveBudget, expectedEffect, fillDay,
  formatMoneyCents, formatRatio, overrunCardNeeded, requestResult, summarizeRequestResults,
  type BusinessAreaSourceLite, type BusinessBudgetRowLite,
} from "../business-finance.js";
import {
  AREA_A, AREA_B, AREA_CONTENT, AREA_CREATIVE, AREA_STORE, AS_OF, MONTH, NBSP, PRODUCT_A, PRODUCT_B, SAMPLE_ROWS, TR,
  novemberDay, usd,
} from "./test-fixtures.js";

// ---------------------------------------------------------------------------
// Budget (§4.3) with the sample month
// ---------------------------------------------------------------------------

const BUDGETS: BusinessBudgetRowLite[] = [
  { id: "a-oct", areaId: AREA_A, month: "2026-10", amountCents: usd(3500), status: "approved", decidedAt: "2026-09-29T10:00:00Z" },
  { id: "a-nov", areaId: AREA_A, month: "2026-11", amountCents: usd(4500), status: "approved", decidedAt: "2026-10-30T10:00:00Z" },
  { id: "a-nov-old", areaId: AREA_A, month: "2026-11", amountCents: usd(4000), status: "superseded" },
  { id: "a-dec", areaId: AREA_A, month: "2026-12", amountCents: usd(6000), status: "requested" },
  { id: "b-oct", areaId: AREA_B, month: "2026-10", amountCents: usd(2500), status: "approved", decidedAt: "2026-07-29T10:00:00Z" },
  { id: "creative-nov", areaId: AREA_CREATIVE, month: "2026-11", amountCents: usd(800), status: "approved" },
  { id: "store-nov", areaId: AREA_STORE, month: "2026-11", amountCents: usd(300), status: "approved" },
  { id: "content-nov", areaId: AREA_CONTENT, month: "2026-11", amountCents: usd(1000), status: "approved" },
];
const SOURCES: BusinessAreaSourceLite[] = [
  { mode: "device_push", service: "apple_ads", projectId: PRODUCT_A, connectionStatus: "connected", lastDataDay: "2026-11-27" },
  { mode: "device_push", service: "apple_ads", projectId: PRODUCT_B, connectionStatus: "connected", lastDataDay: "2026-11-25" },
  { mode: "server_pull", service: "adapty", projectId: PRODUCT_A, connectionStatus: "connected", lastDataDay: "2026-11-27" },
];
const AREAS = [
  { id: AREA_A, channel: "apple_ads" as const, projectId: PRODUCT_A },
  { id: AREA_B, channel: "apple_ads" as const, projectId: PRODUCT_B },
  { id: AREA_CREATIVE, channel: "creative" as const, projectId: null },
  { id: AREA_STORE, channel: "store_page" as const, projectId: PRODUCT_A },
  { id: AREA_CONTENT, channel: "content" as const, projectId: null },
];
const BUDGET_SETTINGS = { budgetWarnPercent: 80, budgetWarnEnabled: true, overrunCardsEnabled: true };

function sampleArea(areaId: string, overrides: { asOfDay?: string; month?: string; linkStates?: Array<"open" | "expired"> } = {}) {
  const area = AREAS.find((candidate) => candidate.id === areaId)!;
  const month = overrides.month ?? MONTH;
  return budgetArea({
    month,
    asOfDay: overrides.asOfDay ?? AS_OF,
    area,
    plan: effectiveBudget(areaId, month, BUDGETS),
    rows: SAMPLE_ROWS.filter((candidate) => candidate.areaId === areaId),
    sources: SOURCES,
    settings: BUDGET_SETTINGS,
    overrunLinkStates: overrides.linkStates,
  });
}

describe("budget calculations", () => {
  it("picks the approved plan of the month or carries the latest one over", () => {
    expect(effectiveBudget(AREA_A, MONTH, BUDGETS)).toEqual({ budgetId: "a-nov", amountCents: usd(4500), carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00Z" });
    expect(effectiveBudget(AREA_B, MONTH, BUDGETS)).toMatchObject({ budgetId: "b-oct", carriedOverFrom: "2026-10" });
    expect(effectiveBudget(AREA_A, "2026-12", BUDGETS)).toMatchObject({ budgetId: "a-nov", carriedOverFrom: "2026-11" });
    expect(effectiveBudget(AREA_A, "2026-09", BUDGETS)).toBeNull();
    expect(effectiveBudget("ffffffff-0000-4000-8000-000000000000", MONTH, BUDGETS)).toBeNull();
  });

  it("finds the data-through day of an area's automatic sources", () => {
    expect(areaDataThrough(AREAS[0], SOURCES, AS_OF)).toBe("2026-11-27");
    expect(areaDataThrough(AREAS[1], SOURCES, AS_OF)).toBe("2026-11-25");
    expect(areaDataThrough(AREAS[2], SOURCES, AS_OF)).toBe(AS_OF);
    const appleB = (overrides: Partial<BusinessAreaSourceLite>): BusinessAreaSourceLite[] => [{ ...SOURCES[1], ...overrides }];
    expect(areaDataThrough(AREAS[1], appleB({ connectionStatus: "setting_up" }), AS_OF)).toBe(AS_OF);
    expect(areaDataThrough(AREAS[1], appleB({ connectionStatus: "error", lastDataDay: "2026-11-20" }), AS_OF)).toBe("2026-11-20");
    expect(areaDataThrough(AREAS[1], appleB({ lastDataDay: null }), AS_OF)).toBe("2026-10-31");
    expect(areaDataThrough(AREAS[1], appleB({ archived: true }), AS_OF)).toBe(AS_OF);
  });

  it("forecasts Apple Ads · Örnek uygulama A at 4.640 $ and flags the overrun", () => {
    const area = sampleArea(AREA_A);
    expect(area).toMatchObject({
      planCents: usd(4500), spentCents: usd(4180), spentPercent: "93", last7Cents: "107333.3333334", paceCentsPerDay: "15333.3333333",
      dataThroughDay: "2026-11-27", remainingDays: 3, missingDays: 0, forecastCents: usd(4640), forecastPercent: "103",
      paceStatus: "will_exceed", overByCents: usd(140), fillDay: "2026-11-30", filled: false, warn: true, cardNeeded: true, barTone: "over",
    });
    expect(formatMoneyCents(area.forecastCents, TR)).toBe(`4.640${NBSP}$`);
    expect(formatMoneyCents(area.overByCents, { ...TR, sign: "always" })).toBe(`+140${NBSP}$`);
  });

  it("projects the late device of area B at its pace", () => {
    const area = sampleArea(AREA_B);
    expect(area).toMatchObject({
      planCents: usd(2500), spentCents: usd(2240), spentPercent: "90", last7Cents: "58333.3333334", dataThroughDay: "2026-11-25",
      remainingDays: 5, missingDays: 2, forecastCents: "265666.6666667", paceStatus: "will_exceed", overByCents: "15666.6666667",
      fillDay: "2026-11-29", warn: true, barTone: "over",
    });
    expect(formatMoneyCents(area.forecastCents, { ...TR, decimals: 2 })).toBe(`2.656,67${NBSP}$`);
    expect(formatMoneyCents(area.overByCents, { ...TR, decimals: 2 })).toBe(`156,67${NBSP}$`);
  });

  it("reads Kreatif on track, Mağaza under and İçerik not started", () => {
    expect(sampleArea(AREA_CREATIVE)).toMatchObject({
      spentCents: usd(610), spentPercent: "76", last7Cents: "16333.3333334", forecastCents: usd(680), forecastPercent: "85",
      paceStatus: "on_track", overByCents: null, fillDay: null, warn: false, cardNeeded: false, barTone: "neutral",
    });
    expect(sampleArea(AREA_STORE)).toMatchObject({ spentCents: usd(120), forecastCents: usd(120), spentPercent: "40", paceStatus: "under", warn: false });
    expect(sampleArea(AREA_CONTENT)).toMatchObject({ spentCents: usd(0), forecastCents: usd(0), spentPercent: "0", paceStatus: "not_started", barTone: "neutral" });
  });

  it("adds the totals: plan 9.100 $, spent 7.150 $ (%79), forecast 8.096,67 $, two areas over", () => {
    const areas = AREAS.map((area) => ({ ...sampleArea(area.id), plan: effectiveBudget(area.id, MONTH, BUDGETS) }));
    const totals = budgetTotals(areas);
    expect(totals).toEqual({
      planCents: usd(9100), spentCents: usd(7150), forecastCents: "809666.6666667", spentPercent: "79", areasOver: 2,
      approvedCount: 4, areaCount: 5, underByCents: "100333.3333333",
    });
    expect(formatMoneyCents(totals.forecastCents, { ...TR, decimals: 2 })).toBe(`8.096,67${NBSP}$`);
    expect(formatMoneyCents(totals.underByCents, { ...TR, decimals: 2 })).toBe(`1.003,33${NBSP}$`);
  });

  it("opens an overrun card once, only in the current month and only while cards are on", () => {
    expect(sampleArea(AREA_A, { linkStates: ["open"] }).cardNeeded).toBe(false);
    expect(sampleArea(AREA_A, { linkStates: ["expired"] }).cardNeeded).toBe(true);
    expect(overrunCardNeeded({ paceStatus: "will_exceed", overrunCardsEnabled: false, isCurrentMonth: true, linkStates: [] })).toBe(false);
    expect(overrunCardNeeded({ paceStatus: "will_exceed", overrunCardsEnabled: true, isCurrentMonth: false, linkStates: [] })).toBe(false);
    expect(overrunCardNeeded({ paceStatus: "on_track", overrunCardsEnabled: true, isCurrentMonth: true, linkStates: [] })).toBe(false);
  });

  it("closes past months at their spend and gives future months no data", () => {
    const past = budgetForecast({ month: "2026-10", asOfDay: AS_OF, dataThroughDay: "2026-10-25", rows: [{ day: "2026-10-20", usdCents: usd(700) }] });
    expect(past).toMatchObject({ spentCents: usd(700), remainingDays: 0, forecastCents: usd(700), missingDays: 6, dataThroughDay: "2026-10-25" });
    const future = budgetForecast({ month: "2026-12", asOfDay: AS_OF, dataThroughDay: AS_OF, rows: [{ day: "2026-11-27", usdCents: usd(700) }] });
    expect(future).toMatchObject({ spentCents: usd(0), last7Cents: usd(0), forecastCents: usd(0), dataThroughDay: "2026-11-30", remainingDays: 31 });
  });

  it("answers the pace status, fill day, warning and bar colour rules", () => {
    expect(budgetPaceStatus({ planCents: null, spentCents: "1", last7Cents: "1", forecastCents: "1" }).paceStatus).toBe("no_budget");
    expect(budgetPaceStatus({ planCents: usd(100), spentCents: usd(79), last7Cents: "0", forecastCents: usd(79) }).paceStatus).toBe("under");
    expect(budgetPaceStatus({ planCents: usd(100), spentCents: usd(80), last7Cents: "0", forecastCents: usd(80) }).paceStatus).toBe("on_track");
    expect(budgetPaceStatus({ planCents: usd(100), spentCents: usd(80), last7Cents: "0", forecastCents: usd(100) }).paceStatus).toBe("on_track");
    const rows = [{ day: "2026-11-03", usdCents: usd(60) }, { day: "2026-11-09", usdCents: usd(50) }, { day: "2026-11-12", usdCents: usd(10) }];
    expect(fillDay({ month: MONTH, asOfDay: AS_OF, planCents: usd(100), spentCents: usd(120), last7Cents: "0", dataThroughDay: AS_OF, paceStatus: "will_exceed", rows }))
      .toEqual({ fillDay: "2026-11-09", filled: true });
    expect(fillDay({ month: MONTH, asOfDay: AS_OF, planCents: usd(100), spentCents: usd(50), last7Cents: usd(70), dataThroughDay: "2026-11-20", paceStatus: "will_exceed", rows: [] }))
      .toEqual({ fillDay: "2026-11-25", filled: false });
    expect(budgetWarn({ planCents: usd(100), spentCents: usd(80), warnPercent: 80, warnEnabled: true })).toBe(true);
    expect(budgetWarn({ planCents: usd(100), spentCents: usd("79.99"), warnPercent: 80, warnEnabled: true })).toBe(false);
    expect(budgetWarn({ planCents: usd(100), spentCents: usd(90), warnPercent: 80, warnEnabled: false })).toBe(false);
    expect(budgetWarn({ planCents: usd(0), spentCents: usd(0), warnPercent: 80, warnEnabled: true })).toBe(false);
    expect(budgetBarTone({ planCents: usd(100), forecastCents: usd(101), warn: true })).toBe("over");
    expect(budgetBarTone({ planCents: usd(100), forecastCents: usd(90), warn: true })).toBe("warn");
    expect(budgetBarTone({ planCents: null, forecastCents: usd(90), warn: false })).toBe("neutral");
  });
});

// ---------------------------------------------------------------------------
// Expected vs actual, expected effect, campaign money (§4.8–§4.10)
// ---------------------------------------------------------------------------

describe("request results, expected effect and campaign money", () => {
  it("reads the sample requests: Tuttu, Kısmen, Sürüyor, Sürüyor, Başlamadı", () => {
    const results = [
      requestResult({ budget: { month: "2026-08", expected: { newSubscribersPerMonth: 250, ratio60Min: "1.20" } }, actuals: { spentCents: usd(3500), newSubscribers: 271, ratio60: "1.36" }, asOfDay: AS_OF }),
      requestResult({ budget: { month: "2026-08", expected: { newSubscribersPerMonth: 130, ratio60Min: "1.10" } }, actuals: { spentCents: usd(2500), newSubscribers: 109, ratio60: "1.02" }, asOfDay: AS_OF }),
      requestResult({ budget: { month: "2026-10", expected: { newSubscribersPerMonth: 320, ratio60Min: "1.20" } }, actuals: { spentCents: usd(4400), newSubscribers: 334, ratio60: null }, asOfDay: AS_OF }),
      requestResult({ budget: { month: "2026-11", expected: {} }, actuals: { spentCents: usd(610), newSubscribers: null, ratio60: null }, asOfDay: AS_OF }),
      requestResult({ budget: { month: "2026-11", expected: { newSubscribersPerMonth: 120 } }, actuals: { spentCents: usd(0), newSubscribers: 0, ratio60: null }, asOfDay: AS_OF }),
    ];
    expect(results.map((result) => result.result)).toEqual(["met", "partial", "running", "running", "not_started"]);
    expect(results[2].finalOn).toBe("2026-12-30");
    expect(summarizeRequestResults(results.map((result) => result.result))).toEqual({ settled: 2, met: 1, partial: 1, missed: 0 });
    const later = "2027-03-01";
    expect(requestResult({ budget: { month: "2026-11", expected: {} }, actuals: { spentCents: usd(610), newSubscribers: null, ratio60: null }, asOfDay: later }).result).toBe("not_evaluated");
    expect(requestResult({ budget: { month: "2026-11", expected: { ratio60Min: "1.20" } }, actuals: { spentCents: usd(610), newSubscribers: null, ratio60: "0.95" }, asOfDay: later }).result).toBe("missed");
    expect(requestResult({ budget: { month: "2026-11", expected: { ratio60Min: "1.20" } }, actuals: { spentCents: usd(610), newSubscribers: null, ratio60: null }, asOfDay: later }).result).toBe("not_evaluated");
  });

  it("estimates the expected effect at about 2.600 $ without brand-search campaigns", () => {
    const selected = [
      { id: "korfez-a", ratio60: "1.71", maturedSpendCents: usd(1620), brandSearch: false },
      { id: "marka", ratio60: "3.90", maturedSpendCents: usd(380), brandSearch: true },
    ];
    const effect = expectedEffect({ currentPlanCents: usd(4500), requestedCents: usd(6000), selectedCampaigns: selected });
    expect(effect).toEqual({ increaseCents: usd(1500), revenue60Cents: usd(2600), ratioUsed: "1.7100", basis: ["korfez-a"] });
    expect(formatMoneyCents(effect!.revenue60Cents, TR)).toBe(`2.600${NBSP}$`);
    expect(expectedEffect({ currentPlanCents: usd(4500), requestedCents: usd(6000), selectedCampaigns: [selected[1]] })?.basis).toEqual(["marka"]);
    expect(expectedEffect({ currentPlanCents: usd(4500), requestedCents: usd(4000), selectedCampaigns: selected })).toBeNull();
    expect(expectedEffect({ currentPlanCents: usd(4500), requestedCents: usd(6000), selectedCampaigns: [{ id: "x", ratio60: null, maturedSpendCents: usd(10), brandSearch: false }] })).toBeNull();
    const weighted = expectedEffect({
      currentPlanCents: null, requestedCents: usd(1000),
      selectedCampaigns: [{ id: "a", ratio60: "1.00", maturedSpendCents: usd(100), brandSearch: false }, { id: "b", ratio60: "2.00", maturedSpendCents: usd(300), brandSearch: false }],
    });
    expect(weighted).toMatchObject({ increaseCents: usd(1000), ratioUsed: "1.7500", revenue60Cents: usd(1800) });
  });

  it("computes Black Friday: cost 410 $, revenue 3.260 $, ratio 7,95 $, payback on day 1", () => {
    const week = Array.from({ length: 7 }, (_, index) => novemberDay(17 + index));
    expect(campaignBaselinePerDay([
      ...week.map((day) => ({ day, usdCents: usd(285) })),
      { day: "2026-11-16", usdCents: usd(9999) },
      { day: "2026-11-24", usdCents: usd(9999) },
    ], "2026-11-24", [...week, "2026-11-16", "2026-11-24"])).toBe(usd(285));
    const money = campaignMoney({
      manualCents: usd(70),
      agentCents: usd(160 + 180),
      budgetCents: usd(600),
      dailyRevenue: [
        { day: "2026-11-24", cents: usd(610) }, { day: "2026-11-25", cents: usd(1180) }, { day: "2026-11-26", cents: usd(840) },
        { day: "2026-11-27", cents: usd(630) }, { day: "2026-11-28", cents: null }, { day: "2026-11-29", cents: null }, { day: "2026-11-30", cents: null },
      ],
      baselinePerDayCents: usd(285),
      startDay: "2026-11-24",
      asOfDay: AS_OF,
      rule: BUSINESS_DEFAULT_VERDICT_RULE,
    });
    expect(money).toMatchObject({
      totalCostCents: usd(410), budgetUsePercent: "68", budgetLeftCents: usd(190), revenueCents: usd(3260), extraCents: usd(2120),
      ratio: "7.9512", extraRatio: "5.1707", paybackDay: 1,
    });
    expect(money.verdict).toMatchObject({ verdict: "early", ageDays: 4 });
    expect([formatRatio(money.ratio, TR), formatRatio(money.extraRatio, TR)]).toEqual([`7,95${NBSP}$`, `5,17${NBSP}$`]);
  });

  it("averages the baseline over the days of the 7 that have data, never over 7 regardless (review 2 #10)", () => {
    // The source's data starts on 22 Nov: two delivered days of 285 $ give 285 $ a day, not 2 × 285 ÷ 7.
    const rows = [{ day: novemberDay(22), usdCents: usd(285) }, { day: novemberDay(23), usdCents: usd(285) }];
    expect(campaignBaselinePerDay(rows, "2026-11-24", [novemberDay(22), novemberDay(23)])).toBe(usd(285));
    // A delivered day without new-subscription income counts as 0; a row on a day without data is not counted.
    expect(campaignBaselinePerDay([...rows, { day: novemberDay(18), usdCents: usd(999) }], "2026-11-24", [novemberDay(21), novemberDay(22), novemberDay(23)]))
      .toBe(usd(190));
    // No day of the 7 has data (the source started on the start day): no baseline, so no extra revenue.
    expect(campaignBaselinePerDay(rows, "2026-11-24", [novemberDay(24), novemberDay(16)])).toBeNull();
    expect(campaignBaselinePerDay([], "2026-11-24", [])).toBeNull();
  });
});
