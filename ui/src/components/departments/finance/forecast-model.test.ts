import { describe, expect, it } from "vitest";
import {
  adProfitEmpty,
  adProfitShown,
  forecastDecisionCounts,
  forecastHistoryPoints,
  forecastHref,
  forecastNeedLines,
  keywordPaidShare,
  keywordSpendMissing,
  keywordlessShare,
  ratioPercentValue,
  settingsForecastValues,
  trialBillingShare,
} from "./forecast-model";
import { impliedTargetPercent } from "./ForecastScorecard";
import { emptyForecastView, losingForecast, sampleForecast, sampleForecastView } from "./forecast-test-fixtures";

/**
 * Fork (finance) plan 2026-12-04 Faz 3: the rules of the 1-year forecast screens: ratios read as percents, the ROAS
 * needed at day 7 and day 30, the counts per decision, the shares and the gates of the "Reklam kârı" block.
 */
describe("forecast model", () => {
  it("reads a 4-decimal ratio as an exact percent for the shared formatter", () => {
    expect(ratioPercentValue("1.2062")).toBe("120.62");
    expect(ratioPercentValue("0.0812")).toBe("8.12");
    expect(ratioPercentValue(null)).toBeNull();
    expect(ratioPercentValue(undefined)).toBeNull();
    expect(ratioPercentValue("abc")).toBeNull();
  });

  it("links the page with the period when one is picked", () => {
    expect(forecastHref()).toBe("/finance/returns/forecast");
    expect(forecastHref({ month: "2026-10" })).toBe("/finance/returns/forecast?month=2026-10");
  });

  it("lists the ROAS needed at day 7 and day 30, each with the measured one and whether it reaches it", () => {
    expect(forecastNeedLines(sampleForecast())).toEqual([
      { kind: "breakEven", day: 7, need: "0.0800", now: "0.0700", met: false },
      { kind: "breakEven", day: 30, need: "0.2500", now: "0.3000", met: true },
      { kind: "target", day: 7, need: "0.1040", now: "0.0700", met: false },
      { kind: "target", day: 30, need: "0.3250", now: "0.3000", met: false },
    ]);
    // No day-7 multiplier and nothing measured yet: only the day-30 needs, without a measured value.
    const lines = forecastNeedLines(sampleForecast({ roas7: null, roas30: null, required: { d7: { breakEven: null, target: null }, d30: { breakEven: "0.2500", target: "0.3250" } } }));
    expect(lines.map((line) => [line.kind, line.day, line.met])).toEqual([["breakEven", 30, null], ["target", 30, null]]);
  });

  it("reads the forecast's target back from the returns it needs", () => {
    expect(impliedTargetPercent(sampleForecast())).toBe("130");
    expect(impliedTargetPercent(sampleForecast({ required: { d7: { breakEven: "0.0800", target: "0.1200" }, d30: { breakEven: null, target: null } } }))).toBe("150");
    expect(impliedTargetPercent(sampleForecast({ required: { d7: { breakEven: null, target: null }, d30: { breakEven: null, target: null } } }))).toBeNull();
  });

  it("counts the campaigns on each decision in the decision order", () => {
    expect(forecastDecisionCounts([{ forecast: sampleForecast() }, { forecast: losingForecast() }, { forecast: null }, { forecast: sampleForecast() }])).toEqual([
      { decision: "grow", count: 0 },
      { decision: "keep", count: 2 },
      { decision: "improve", count: 0 },
      { decision: "stop", count: 1 },
      { decision: "early", count: 0 },
    ]);
  });

  it("works out the billing, trial-to-paid and keywordless shares, null without a base", () => {
    expect(trialBillingShare({ trials: 610, trialBillingExits: 24 })).toBe("3.9");
    expect(trialBillingShare({ trials: 0, trialBillingExits: 0 })).toBeNull();
    expect(trialBillingShare({ trials: null, trialBillingExits: 3 })).toBeNull();
    expect(keywordPaidShare({ trials: 300, paid: 69 })).toBe("23.0");
    expect(keywordPaidShare({ trials: 0, paid: 0 })).toBeNull();
    expect(keywordlessShare({ installs: 2000, withoutKeyword: 800, weeks: 4 })).toBe("40.0");
    expect(keywordlessShare({ installs: 0, withoutKeyword: 0, weeks: 0 })).toBeNull();
    expect(keywordSpendMissing(sampleForecastView().keywords)).toBe(true);
    expect(keywordSpendMissing([{ spendCents: null }, { spendCents: "1000.0000000" }])).toBe(false);
  });

  it("orders the weekly snapshots oldest first", () => {
    expect(forecastHistoryPoints(sampleForecastView().campaigns[0]!.history)).toEqual(["1.1800", "1.2100", "1.2400"]);
    expect(forecastHistoryPoints([])).toEqual([]);
    expect(forecastHistoryPoints(undefined)).toEqual([]);
  });

  it("shows the ad profit only with Getiri shipped and ad spend in the month", () => {
    const withSpend = { totalPicture: { adSpendCents: "642000.0000000" } };
    expect(adProfitShown({ features: { returns: true } }, withSpend)).toBe(true);
    expect(adProfitShown({ features: { returns: false } }, withSpend)).toBe(false);
    expect(adProfitShown({ features: { returns: true } }, { totalPicture: { adSpendCents: "0" } })).toBe(false);
    expect(adProfitEmpty(sampleForecastView().adProfit)).toBe(false);
    expect(adProfitEmpty(emptyForecastView().adProfit)).toBe(true);
  });

  it("reads a settings row's forecast values, with the defaults for a server that does not send them", () => {
    expect(settingsForecastValues({ forecastTargetRatio: "1.5000", forecastKeepPercent: 80, forecastStopPercent: 20 })).toEqual({
      targetRatio: "1.5000",
      keepPercent: 80,
      stopPercent: 20,
    });
    expect(settingsForecastValues({})).toEqual({ targetRatio: "1.3000", keepPercent: 70, stopPercent: 30 });
  });
});
