import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEFAULT_VERDICT_RULE, BUSINESS_FINANCE_SETTINGS_DEFAULTS, addDays, businessVerdictRule, totalMethodVerdict,
} from "../business-finance.js";
import { AS_OF, usd } from "./test-fixtures.js";

/**
 * Fork (finance, phase 2): the verdict of a row without ads (doc §4.6, an area measured by the total method). The
 * product's total ratio counts like a 60-day value: only once the area's first spend is `verdictDays` days old, so the
 * row stays "Erken" until the same age as a campaign (owner, 2026-11-28), with the early rules of §4.5 on top.
 */
describe("total-method verdict (rows without ads)", () => {
  const rule = BUSINESS_DEFAULT_VERDICT_RULE;

  it("keeps the sample's store-page test early: 18 days old and 120 $ spent", () => {
    expect(totalMethodVerdict({ totalRatio: "1.3782", startDay: "2026-11-10", asOfDay: AS_OF, lifetimeSpendCents: usd(120), rule }))
      .toEqual({ verdict: "early", verdictFrom: "2027-01-09", ageDays: 18 });
  });

  it("waits until the first spend is verdictDays old, then judges the total ratio with inclusive boundaries", () => {
    const start = addDays(AS_OF, -59);
    // 59 days after the first spend: still early, and the verdict comes the next day.
    expect(totalMethodVerdict({ totalRatio: "1.5000", startDay: start, asOfDay: AS_OF, lifetimeSpendCents: usd(500), rule }))
      .toEqual({ verdict: "early", verdictFrom: addDays(AS_OF, 1), ageDays: 60 });
    const old = { startDay: addDays(AS_OF, -60), asOfDay: AS_OF, lifetimeSpendCents: usd(500), rule };
    expect(totalMethodVerdict({ ...old, totalRatio: "1.0000" })).toEqual({ verdict: "profitable", verdictFrom: null, ageDays: 61 });
    expect(totalMethodVerdict({ ...old, totalRatio: "0.8000" }).verdict).toBe("borderline");
    expect(totalMethodVerdict({ ...old, totalRatio: "0.7999" }).verdict).toBe("losing");
    // The area's own target is the profitable minimum.
    const target = businessVerdictRule(BUSINESS_FINANCE_SETTINGS_DEFAULTS, "1.2000");
    expect(totalMethodVerdict({ ...old, totalRatio: "1.1000", rule: target }).verdict).toBe("borderline");
  });

  it("stays early without spend data, without a ratio or under the spend minimum", () => {
    const old = { startDay: addDays(AS_OF, -90), asOfDay: AS_OF, rule };
    expect(totalMethodVerdict({ ...old, totalRatio: null, lifetimeSpendCents: usd(500) })).toEqual({ verdict: "early", verdictFrom: null, ageDays: 91 });
    expect(totalMethodVerdict({ ...old, totalRatio: "2.0000", lifetimeSpendCents: usd(199) }).verdict).toBe("early");
    expect(totalMethodVerdict({ totalRatio: "2.0000", startDay: null, asOfDay: AS_OF, lifetimeSpendCents: usd(500), rule }))
      .toEqual({ verdict: "early", verdictFrom: null, ageDays: 0 });
  });
});
