import { describe, expect, it } from "vitest";
import { businessForecast, businessForecastModel, type BusinessForecastCurveRow, type BusinessForecastPoint } from "../business-finance.js";

// Made-up cohorts (doc §4.12; plan 2026-12-04 §4.3–§4.11): 40 cents per install at 30 days, three times that in a year.
const cents = (value: number) => `${value}.0000000`;
function cohort(start: string, values: Record<number, number>, installs = 10_000): BusinessForecastCurveRow[] {
  return Object.entries(values).map(([age, value]) => ({ cohortStart: start, ageDays: Number(age), valueCents: cents(value), installs }));
}
const old = (start: string, year: number) => cohort(start, { 7: 150_000, 14: 250_000, 30: 400_000, 60: 600_000, 90: 750_000, 180: 950_000, 270: 1_100_000, 365: year });
const curves = [
  ...old("2025-01-01", 1_200_000),
  ...old("2025-02-01", 1_080_000),
  ...old("2025-03-01", 1_320_000),
  ...old("2025-04-01", 1_200_000),
  ...cohort("2026-09-01", { 7: 150_000, 14: 250_000, 30: 400_000 }),
  ...cohort("2026-10-01", { 7: 160_000, 14: 260_000, 30: 420_000 }),
];
const model = businessForecastModel({ segment: "AE", curves, adapty: [{ cohortStart: "2026-09-01", valueCents: cents(1_000_000) }] });
const point = (ratio: string, payers: number, days = 30, installs = 1_000, spend = 100_000): BusinessForecastPoint => ({
  ratio, spendCents: cents(spend), installDays: days, installs, paidSubscribers: payers,
});

describe("forecast model of a segment (businessForecastModel)", () => {
  it("measures the multipliers to a year on the cohorts that reached it, and the prior on the newest ones", () => {
    expect(model.multipliers[30]).toBe("3.0000");
    expect(model.multipliers[7]).toBe("8.0000");
    expect(model.multipliers[180]).toBe("1.2632");
    expect(model.multiplierCohorts).toBe(4);
    // Newest three cohorts with a 30-day value: (420 000 + 400 000 + 400 000) ÷ 30 000 installs.
    expect(model.value30PerInstallCents).toBe("40.6666666");
    expect(model.priorCohorts).toBe(3);
    // Adapty's 12-month forecast of September ÷ its 30-day value.
    expect(model.adaptyK30).toBe("2.5000");
  });

  it("backtests each old cohort with the others' multiplier", () => {
    // Left out one at a time, the four cohorts are forecast off by 0 %, 15 %, 12 % and 0 %: median 6 %.
    expect(model.backtest.cohorts).toBe(4);
    expect(model.backtest.error30Percent).toBe(6);
    expect(model.backtest.error7Percent).toBe(6);
    expect(model.backtest.accepted).toBe(true);
    expect(model.backtest.sigma30).toBeGreaterThan(0.05);
    // Too few cohorts: no backtest, the default spread, not accepted.
    const young = businessForecastModel({ segment: "all", curves: old("2025-01-01", 1_200_000) });
    expect(young.multipliers[30]).toBeNull();
    expect(young.backtest).toMatchObject({ cohorts: 0, error30Percent: null, accepted: false, sigma30: 0.35 });
  });
});

describe("1-year forecast of a campaign (businessForecast)", () => {
  // The last 30 days: 1 000 $ for 1 000 installs (1 $ an install, as the cohorts paid), 2 000 taps.
  const current = { spendCents: cents(100_000), installs: 1_000, taps: 2_000 };

  it("carries the 30-day value per install to a year and reads it against today's cost of an install", () => {
    const forecast = businessForecast({ model, prior: model, d7: point("0.1500", 80), d30: point("0.4000", 100), current });
    expect(forecast.basis).toBe("d30");
    // 40 cents an install (0.40 × 1 000 $ ÷ 1 000), 100 payers weigh 100 ÷ 120 against the prior's 40.67: 40.11 cents,
    // times 3: 120.33 cents in a year, against 1 $ an install.
    expect(forecast.valuePerInstall365Cents).toBe("120.3333333");
    expect(forecast.roas365.expected).toBe("1.2033");
    expect(forecast.roas30Adjusted).toBe("0.4011");
    expect(Number(forecast.roas365.low)).toBeLessThan(1.2033);
    expect(Number(forecast.roas365.high)).toBeGreaterThan(1.2033);
    expect(forecast.adaptyRoas365).toBe("1.0028");
    expect(forecast.probabilityProfit).toBeGreaterThanOrEqual(70);
    expect(forecast.probabilityTarget).toBeLessThan(70);
    expect(forecast.decision).toBe("keep");
    expect(forecast.confidence).toBe("high");
    // Break-even CPI = the value; the target's ceiling ÷ 1.30; the ceiling CPT × 0.5 tap → install.
    expect(forecast.costPerInstallCents).toBe("100.0000000");
    expect(forecast.breakEvenCpiCents).toBe("120.3333333");
    expect(forecast.ceilingCpiCents).toBe("92.5641025");
    expect(forecast.ceilingCptCents).toBe("46.2820513");
    expect(forecast.expectedProfitCents).toBe("20330.0000000");
    expect(forecast.cpiCutPercent).toBe(0);
    // The returns needed: 1 ÷ k and 1.30 ÷ k at 7 and 30 days.
    expect(forecast.required).toEqual({ d7: { breakEven: "0.1250", target: "0.1625" }, d30: { breakEven: "0.3333", target: "0.4333" } });
    // The expected curve crosses 1.00 between 180 (0.9526) and 270 days (1.1031).
    expect(forecast.curve.find((at) => at.ageDays === 180)!.ratio).toBe("0.9526");
    expect(forecast.curve.find((at) => at.ageDays === 270)!.ratio).toBe("1.1031");
    expect(forecast.breakEvenDay).toBe(209);
  });

  it("moves the return with a bid change at once, while the value per install stays the cohorts'", () => {
    // The same cohorts, but an install now costs 1.25 $ (800 installs for 1 000 $): 120.33 ÷ 125.
    const dearer = businessForecast({ model, prior: model, d7: null, d30: point("0.4000", 100), current: { ...current, installs: 800 } });
    expect(dearer.valuePerInstall365Cents).toBe("120.3333333");
    expect(dearer.breakEvenCpiCents).toBe("120.3333333");
    expect(dearer.costPerInstallCents).toBe("125.0000000");
    expect(dearer.roas365.expected).toBe("0.9627");
    expect(dearer.cpiCutPercent).toBe(4);
    expect(dearer.decision).toBe("improve");
    // Adapty sees half of the ad channel's installs: a year's value per ad install halves with it.
    const halfSeen = businessForecast({ model, prior: model, d7: null, d30: point("0.4000", 100), current, coverage: 0.5 });
    expect(halfSeen.valuePerInstall365Cents).toBe("60.1666667");
    expect(halfSeen.roas365.expected).toBe("0.6017");
  });

  it("grows a campaign that reaches the target, and stops one that is far below even a lower CPI", () => {
    const strong = businessForecast({ model, prior: model, d7: null, d30: point("0.6000", 200), current });
    expect(strong.decision).toBe("grow");
    expect(strong.probabilityTarget).toBeGreaterThanOrEqual(70);
    const weak = businessForecast({ model, prior: model, d7: null, d30: point("0.0800", 60), current });
    expect(Number(weak.roas365.expected)).toBeLessThan(0.7);
    expect(weak.probabilityProfit).toBeLessThan(30);
    expect(weak.cpiCutPercent).toBeGreaterThan(30);
    expect(weak.decision).toBe("stop");
    expect(weak.breakEvenDay).toBeNull();
  });

  it("calls a campaign a little short 'improve', with the CPI cut that would break it even", () => {
    const short = businessForecast({ model, prior: model, d7: null, d30: point("0.3000", 60), current });
    expect(Number(short.roas365.expected)).toBeGreaterThan(0.85);
    expect(Number(short.roas365.expected)).toBeLessThan(1);
    expect(short.decision).toBe("improve");
    expect(short.cpiCutPercent).toBeGreaterThan(0);
    expect(short.cpiCutPercent).toBeLessThanOrEqual(30);
  });

  it("uses the 7-day value before a 30-day one, and the country alone for a new ad, as 'early'", () => {
    // 15 cents an install at 7 days is 40 at 30 with the country's shape (× 8 ÷ 3); 30 payers weigh 30 ÷ 50.
    const week = businessForecast({ model, prior: model, d7: point("0.1500", 30, 10), d30: null, current });
    expect(week.basis).toBe("d7");
    expect(week.roas30Adjusted).toBe("0.4027");
    expect(week.decision).toBe("keep");
    expect(week.confidence).toBe("medium");
    const fresh = businessForecast({ model, prior: model, d7: null, d30: null, current });
    expect(fresh.basis).toBe("prior");
    // The country's 40.67 cents an install against 1 $: 0.4067 at 30 days; the prior's spread keeps it uncertain.
    expect(fresh.roas30Adjusted).toBe("0.4067");
    expect(fresh.decision).toBe("early");
    expect(fresh.confidence).toBe("low");
    expect(Number(fresh.roas365.high) / Number(fresh.roas365.low)).toBeGreaterThan(3);
    // Too few paying subscribers: early whatever the numbers.
    const thin = businessForecast({ model, prior: model, d7: null, d30: point("0.9000", 5), current });
    expect(thin.decision).toBe("early");
    expect(thin.confidence).toBe("low");
  });

  it("takes an entity's own value alone when its payers are unknown, and decides nothing on it", () => {
    const unknown = businessForecast({ model, prior: model, d7: null, d30: { ...point("0.4000", 0), paidSubscribers: null }, current });
    expect(unknown.roas365.expected).toBe("1.2000");
    expect(unknown.decision).toBe("early");
  });

  it("keeps a probability exactly at the keep percent, whatever percents the settings hold", () => {
    const at = businessForecast({ model, prior: model, d7: null, d30: point("0.4000", 100), current, keepPercent: 86, stopPercent: 30 });
    expect(at.probabilityProfit).toBe(86);
    expect(at.decision).toBe("keep");
  });

  it("has nothing to say without a multiplier", () => {
    const empty = businessForecastModel({ segment: "all", curves: [] });
    const forecast = businessForecast({ model: empty, prior: null, d7: null, d30: point("0.4000", 100), current });
    expect(forecast.roas365).toEqual({ expected: null, low: null, high: null });
    expect(forecast.probabilityProfit).toBeNull();
    expect(forecast.decision).toBe("early");
  });
});
