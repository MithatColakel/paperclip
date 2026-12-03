import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEFAULT_VERDICT_RULE, BUSINESS_LONG_TERM_MIN_HISTORY_DAYS, BUSINESS_LONG_TERM_POINT_AGES, addDays,
  longTermCampaignOutlook, longTermExpectedVerdict, longTermForecastRatio, longTermMeasuredCurve, longTermMultipliers,
  type BusinessCohortInput, type BusinessSpendInput,
} from "../business-finance.js";
import { usd } from "./test-fixtures.js";

// Fork (finance, phase 3): beyond 60 days (doc/business-finance.md §6.5, §13.3 item 27). Made-up figures only.
const AS_OF = "2026-11-27";
const ago = (days: number) => addDays(AS_OF, -days);

/** One install day's cohort rows: `{ age: net dollars }` (gross is twice net, so the basis is visible). */
function rows(installDay: string, values: Record<number, number>, campaignId?: string): BusinessCohortInput[] {
  return Object.entries(values).map(([age, net]) => ({
    ...(campaignId === undefined ? {} : { campaignId }),
    installDay,
    ageDays: Number(age),
    netCents: usd(net),
    grossCents: usd(net * 2),
  }));
}

// A campaign with a year of history: D1 is 400 days old, D2 300, D3 150; D5 (250 days) lacks its 60-day value and D4 (200
// days) has cohorts but no spend; D6 (130 days) spent without any cohort row yet.
const D1 = ago(400);
const D2 = ago(300);
const D3 = ago(150);
const D4 = ago(200);
const D5 = ago(250);
const D6 = ago(130);
const SPEND: BusinessSpendInput[] = [
  { day: D1, usdCents: usd(100) },
  { day: D2, usdCents: usd(50) },
  { day: D3, usdCents: usd(40) },
  { day: D5, usdCents: usd(10) },
  { day: D6, usdCents: usd(20) },
];
const COHORTS: BusinessCohortInput[] = [
  ...rows(D1, { 60: 90, 120: 117, 180: 135, 270: 153, 365: 180 }),
  // A 365-day value of a day only 300 days old is not final: it never counts.
  ...rows(D2, { 60: 40, 120: 48, 180: 56, 270: 64, 365: 999 }),
  ...rows(D3, { 60: 36, 120: 45, 180: 999 }),
  ...rows(D4, { 60: 500, 120: 750, 180: 1000 }),
  ...rows(D5, { 120: 9, 180: 10 }),
];

describe("long-term multipliers (§6.5)", () => {
  it("divides the revenue at each age by the 60-day revenue of the same cohorts that reached the age, spend days only", () => {
    const multipliers = longTermMultipliers({ cohorts: COHORTS, spend: SPEND, asOfDay: AS_OF, basis: "net" });
    // m(120): D1, D2, D3 (D4 has no spend, D5 no 60-day value); m(180) and m(270): D1, D2; m(365): D1 only.
    expect(multipliers.get(120)).toEqual({ ageDays: 120, ratio: "1.2651", revenueAtAgeCents: usd(210), revenue60Cents: usd(166), cohortDays: 3 });
    expect(multipliers.get(180)).toEqual({ ageDays: 180, ratio: "1.4692", revenueAtAgeCents: usd(191), revenue60Cents: usd(130), cohortDays: 2 });
    expect(multipliers.get(270)).toEqual({ ageDays: 270, ratio: "1.6692", revenueAtAgeCents: usd(217), revenue60Cents: usd(130), cohortDays: 2 });
    expect(multipliers.get(365)).toEqual({ ageDays: 365, ratio: "2.0000", revenueAtAgeCents: usd(180), revenue60Cents: usd(90), cohortDays: 1 });
    // Gross basis reads gross amounts (twice net here, so the ratios stay and the sums double).
    expect(longTermMultipliers({ cohorts: COHORTS, spend: SPEND, asOfDay: AS_OF, basis: "gross" }).get(365)).toMatchObject({ ratio: "2.0000", revenue60Cents: usd(180) });
  });

  it("counts every install day without spend (the product's scope all cohorts) and keeps two sources' days apart", () => {
    const product = [
      ...rows(D1, { 60: 1000, 365: 1800 }, "source-1"),
      // The second source's day has no 365-day value: it stays out of m(365) instead of merging with the first source.
      ...rows(D1, { 60: 500 }, "source-2"),
      ...rows(D4, { 60: 500, 120: 750, 180: 1000 }, "source-1"),
    ];
    const multipliers = longTermMultipliers({ cohorts: product, asOfDay: AS_OF, basis: "net" });
    expect(multipliers.get(365)).toMatchObject({ ratio: "1.8000", cohortDays: 1 });
    expect(multipliers.get(180)).toMatchObject({ ratio: "2.0000", revenueAtAgeCents: usd(1000), revenue60Cents: usd(500), cohortDays: 1 });
    expect(multipliers.get(270)).toEqual({ ageDays: 270, ratio: null, revenueAtAgeCents: usd(0), revenue60Cents: usd(0), cohortDays: 0 });
  });

  it("has no multiplier while the 60-day revenue sums to zero", () => {
    const zero = rows(D1, { 60: 0, 365: 25 });
    expect(longTermMultipliers({ cohorts: zero, spend: [{ day: D1, usdCents: usd(10) }], asOfDay: AS_OF, basis: "net" }).get(365)?.ratio).toBeNull();
  });
});

describe("long-term forecast and expected verdict (§6.5)", () => {
  it("multiplies the 60-day ratio by the exact multiplier and rounds once", () => {
    expect(longTermForecastRatio("0.9200", { revenueAtAgeCents: usd(250), revenue60Cents: usd(150) })).toBe("1.5333");
    // 3,3333 × 100 ÷ 300 = 1,1111; rounding the multiplier first (0,3333) would give 1,1110.
    expect(longTermForecastRatio("3.3333", { revenueAtAgeCents: usd(100), revenue60Cents: usd(300) })).toBe("1.1111");
    expect(longTermForecastRatio("1.0000", { revenueAtAgeCents: usd(100), revenue60Cents: usd(0) })).toBeNull();
  });

  it("applies §4.5's thresholds inclusively and is never early", () => {
    const rule = BUSINESS_DEFAULT_VERDICT_RULE;
    expect(longTermExpectedVerdict("1.0000", rule)).toBe("profitable");
    expect(longTermExpectedVerdict("0.9999", rule)).toBe("borderline");
    expect(longTermExpectedVerdict("0.8000", rule)).toBe("borderline");
    expect(longTermExpectedVerdict("0.7999", rule)).toBe("losing");
    expect(longTermExpectedVerdict("1.3000", { profitableMin: "1.4000", borderlineMin: "0.8000" })).toBe("borderline");
  });
});

describe("measured long-term points (finality of long ages)", () => {
  it("measures each age over every spend day whose cohort reached it, the whole history, and flags a matured day without a row", () => {
    const { curve, incomplete } = longTermMeasuredCurve({ cohorts: COHORTS, spend: SPEND, asOfDay: AS_OF, basis: "net" });
    // `toMatchObject`: each point also names its counted install days (fork 2026-12-03), not part of this rule.
    expect(curve).toMatchObject([
      // D1 + D2 + D3 + D5 (D6 matured at 120 without a row: left out of both sums).
      { ageDays: 120, ratio: "1.0950", basisSpendCents: usd(200) },
      // D1 + D2 + D5: D3 is 150 days old, so its 180-day row (999 $) is not final and never counts.
      { ageDays: 180, ratio: "1.2563", basisSpendCents: usd(160) },
      { ageDays: 270, ratio: "1.4467", basisSpendCents: usd(150) },
      // D2's 365-day row is not final either.
      { ageDays: 365, ratio: "1.8000", basisSpendCents: usd(100) },
    ]);
    expect(incomplete).toBe(true);
    expect(longTermMeasuredCurve({ cohorts: [], spend: [], asOfDay: AS_OF, basis: "net" }).curve.every((point) => point.ratio === null)).toBe(true);
  });
});

describe("a campaign's long-term outlook (§6.5, §13.3 item 27)", () => {
  const rule = BUSINESS_DEFAULT_VERDICT_RULE;
  // The product's scope all cohorts: m(180) = 1,50, m(270) = 1,80, m(365) = 2,10 over one 400-day-old install day.
  const PRODUCT = rows(D1, { 60: 1000, 120: 1300, 180: 1500, 270: 1800, 365: 2100 }, "source-1");

  it("measures what cohorts reached and forecasts the 12 months with the campaign's own multiplier", () => {
    const outlook = longTermCampaignOutlook({
      ratio60: "1.1000", startDay: ago(420), asOfDay: AS_OF, basis: "net", cohorts: COHORTS, spend: SPEND, productCohorts: PRODUCT, rule,
    });
    expect(outlook.points.map((point) => point.ageDays)).toEqual([...BUSINESS_LONG_TERM_POINT_AGES]);
    expect(outlook.points).toEqual([
      { ageDays: 60, ratio: "1.1000", measured: true, multiplier: null },
      { ageDays: 120, ratio: "1.0950", measured: true, multiplier: null },
      { ageDays: 180, ratio: "1.2563", measured: true, multiplier: null },
      { ageDays: 270, ratio: "1.4467", measured: true, multiplier: null },
      { ageDays: 365, ratio: "1.8000", measured: true, multiplier: null },
    ]);
    // The 12-month forecast reads the current 60-day ratio forward with the campaign's own m(365) = 2,00 (not the
    // product's 2,10), even where old cohorts measured 365 days.
    expect(outlook.expected12).toEqual({ ratio: "2.2000", verdict: "profitable", multiplier: "campaign" });
    expect(outlook.reasonNoForecast).toBeNull();
    expect(outlook.historyDays).toBe(420);
  });

  /** A campaign whose oldest cohort is `history` days old: spend that day (no cohort row yet) and 150 days ago. */
  function young(history: number, ratio60: string | null = "0.9200", productCohorts = PRODUCT) {
    const spend: BusinessSpendInput[] = [{ day: ago(history), usdCents: usd(30) }, { day: D3, usdCents: usd(40) }];
    const cohorts = rows(D3, { 60: 36, 120: 44 });
    return longTermCampaignOutlook({ ratio60, startDay: ago(history), asOfDay: AS_OF, basis: "net", cohorts, spend, productCohorts, rule });
  }

  it("falls back to the product's multiplier where the campaign's cohorts never reached the age", () => {
    const outlook = young(181);
    expect(outlook.points).toEqual([
      { ageDays: 60, ratio: "0.9200", measured: true, multiplier: null },
      // 44 $ over the 40 $ of the day that has a row (the 181-day-old day has none: a gap, left out).
      { ageDays: 120, ratio: "1.1000", measured: true, multiplier: null },
      { ageDays: 180, ratio: "1.3800", measured: false, multiplier: "product" },
      { ageDays: 270, ratio: "1.6560", measured: false, multiplier: "product" },
      { ageDays: 365, ratio: "1.9320", measured: false, multiplier: "product" },
    ]);
    expect(outlook.expected12).toEqual({ ratio: "1.9320", verdict: "profitable", multiplier: "product" });
    expect(outlook.incomplete).toBe(true);
  });

  it("forecasts nothing before the oldest cohort is 180 days old, and from that day on", () => {
    expect(BUSINESS_LONG_TERM_MIN_HISTORY_DAYS).toBe(180);
    const short = young(179);
    expect(short.historyDays).toBe(179);
    expect(short.reasonNoForecast).toBe("history_too_short");
    expect(short.expected12).toBeNull();
    // Measured values are facts and stay; only the forecasts go.
    expect(short.points.map((point) => [point.ageDays, point.ratio, point.measured])).toEqual([
      [60, "0.9200", true], [120, "1.1000", true], [180, null, false], [270, null, false], [365, null, false],
    ]);
    const enough = young(180);
    expect(enough.historyDays).toBe(180);
    expect(enough.reasonNoForecast).toBeNull();
    expect(enough.expected12?.ratio).toBe("1.9320");
  });

  it("names why a forecast is missing: no spend, no 60-day value, no multiplier", () => {
    const none = longTermCampaignOutlook({ ratio60: null, startDay: null, asOfDay: AS_OF, basis: "net", cohorts: [], spend: [], productCohorts: PRODUCT, rule });
    expect(none).toMatchObject({ historyDays: null, reasonNoForecast: "history_too_short", expected12: null });
    expect(none.points.every((point) => point.ratio === null && !point.measured)).toBe(true);

    const noRatio = young(200, null);
    expect(noRatio.reasonNoForecast).toBe("no_ratio60");
    expect(noRatio.points.slice(2).every((point) => point.ratio === null)).toBe(true);

    // The product's cohorts reached 270 days but not 365: the 180 and 270 forecasts stay, the 12 months has none.
    const noYear = young(200, "0.9200", rows(ago(300), { 60: 1000, 180: 1500, 270: 1800 }, "source-1"));
    expect(noYear.points.map((point) => point.ratio)).toEqual(["0.9200", "1.1000", "1.3800", "1.6560", null]);
    expect(noYear.reasonNoForecast).toBe("no_multiplier");
    expect(noYear.expected12).toBeNull();
  });

  it("judges the 12-month forecast by the campaign's own target and keeps losing forecasts", () => {
    const losing = young(200, "0.3000");
    expect(losing.expected12).toEqual({ ratio: "0.6300", verdict: "losing", multiplier: "product" });
    const target = longTermCampaignOutlook({
      ratio60: "0.9200", startDay: ago(200), asOfDay: AS_OF, basis: "net", cohorts: [], spend: [{ day: ago(200), usdCents: usd(30) }],
      productCohorts: PRODUCT, rule: { profitableMin: "2.0000", borderlineMin: "0.8000" },
    });
    expect(target.expected12).toEqual({ ratio: "1.9320", verdict: "borderline", multiplier: "product" });
  });
});
