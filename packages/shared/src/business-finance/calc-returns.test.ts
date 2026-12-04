import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEFAULT_VERDICT_RULE, BUSINESS_EMPTY_VALUE, BUSINESS_FINANCE_SETTINGS_DEFAULTS, businessVerdictRule,
  campaignMoney, countVerdicts, formatMoneyCents, formatPercent, formatRatio, funnelFor, multiplyCentsByRate,
  paybackDay, returnCurve, returnRatioAt, totalPicture, verdictFor, verdictSampleOf, verdictSampleShort, type BusinessCohortInput,
  type BusinessSpendInput,
} from "../business-finance.js";
import { AS_OF, GAINED, MONTH, NBSP, PRODUCT_A, PRODUCT_B, SAMPLE_ROWS, TR, usd } from "./test-fixtures.js";

/** A curve point's sample fields (owner 2026-12-04): install days counted; cohort rows without counts give null. */
const counts = (dayCount: number) => ({ dayCount, installs: null, paidSubscribers: null });

describe("return calculations", () => {
  it("counts each age's install days, installs and paying subscribers, and keeps a thin value from a verdict (2026-12-04)", () => {
    const days = ["2026-09-01", "2026-09-02", "2026-09-03"];
    const spend: BusinessSpendInput[] = days.map((day) => ({ day, usdCents: usd(100) }));
    const cohorts: BusinessCohortInput[] = days.flatMap((installDay, index) => [
      { installDay, ageDays: 7, netCents: usd(10), grossCents: usd(20), installs: 100, paidSubscribers: 3 },
      { installDay, ageDays: 60, netCents: usd(40), grossCents: usd(80), installs: 100, paidSubscribers: index === 0 ? null : 8 },
    ]);
    const { curve } = returnCurve({ cohorts, spend, asOfDay: AS_OF, basis: "net", ages: [7, 60] });
    expect(curve[0]).toMatchObject({ ageDays: 7, dayCount: 3, installs: 300, paidSubscribers: 9 });
    // A row without a count adds nothing to it (1 Sep has no paying subscribers count at 60 days).
    expect(curve[1]).toMatchObject({ ageDays: 60, ratio: "0.4000", dayCount: 3, installs: 300, paidSubscribers: 16 });
    const sample = verdictSampleOf(curve[1])!;
    expect(sample).toEqual({ installDays: 3, installs: 300, paidSubscribers: 16 });
    expect(verdictSampleOf(undefined)).toBeNull();
    // Plan K2: at least 7 install days, 300 installs and 20 paying subscribers; a count the rows lack is not judged,
    // and rows without any count (another provider's, synthetic) are not judged at all.
    expect(verdictSampleShort(sample)).toBe(true);
    expect(verdictSampleShort({ installDays: 7, installs: 300, paidSubscribers: 20 })).toBe(false);
    expect(verdictSampleShort({ installDays: 6, installs: 300, paidSubscribers: 20 })).toBe(true);
    expect(verdictSampleShort({ installDays: 7, installs: 299, paidSubscribers: 20 })).toBe(true);
    expect(verdictSampleShort({ installDays: 7, installs: 300, paidSubscribers: 19 })).toBe(true);
    expect(verdictSampleShort({ installDays: 7, installs: null, paidSubscribers: 19 })).toBe(true);
    expect(verdictSampleShort({ installDays: 7, installs: 300, paidSubscribers: null })).toBe(false);
    expect(verdictSampleShort({ installDays: 1, installs: null, paidSubscribers: null })).toBe(false);
    // A thin losing value gives no verdict: early, with what it stands on; enough data gives the verdict as before.
    const base = { startDay: "2026-06-01", asOfDay: AS_OF, lifetimeSpendCents: usd(1000), rule: BUSINESS_DEFAULT_VERDICT_RULE };
    expect(verdictFor({ ...base, ratio: "0.1400", sample })).toEqual({ verdict: "early", verdictFrom: null, ageDays: 180, sample });
    expect(verdictFor({ ...base, ratio: "0.1400", sample: { installDays: 30, installs: 2000, paidSubscribers: 45 } }).verdict).toBe("losing");
    expect(verdictFor({ ...base, ratio: "0.1400", sample: null }).verdict).toBe("losing");
    expect(verdictFor({ ...base, ratio: "0.1400" }).verdict).toBe("losing");
  });

  it("builds a curve from matured cohorts only and flags gaps", () => {
    const spend: BusinessSpendInput[] = [
      { day: "2026-09-01", usdCents: usd(100) },
      { day: "2026-10-20", usdCents: usd(50) },
      { day: "2026-11-25", usdCents: usd(30) },
      { day: "2026-07-01", usdCents: usd(999) },
    ];
    const cohorts: BusinessCohortInput[] = [
      ...[[7, 30], [14, 50], [21, 70], [30, 90], [45, 110], [60, 130]].map(([ageDays, net]) => ({ installDay: "2026-09-01", ageDays, netCents: usd(net), grossCents: usd(net * 2) })),
      ...[[7, 10], [14, 20], [21, 30]].map(([ageDays, net]) => ({ installDay: "2026-10-20", ageDays, netCents: usd(net), grossCents: usd(net * 2) })),
      { installDay: "2026-07-01", ageDays: 60, netCents: usd(5000), grossCents: usd(5000) },
    ];
    const { curve, incomplete } = returnCurve({ cohorts, spend, asOfDay: AS_OF, basis: "net" });
    expect(incomplete).toBe(true);
    // Each age names the install days it counted (owner 2026-12-03: the chart shows its dates): 20 Oct has no 30-day
    // row (left out) and is too young for 45 and 60 days; 25 Nov is too young for any age; 1 Jul is outside the window.
    expect(curve).toEqual([
      { ageDays: 7, ratio: "0.2667", basisSpendCents: usd(150), installFromDay: "2026-09-01", installThroughDay: "2026-10-20", ...counts(2) },
      { ageDays: 14, ratio: "0.4667", basisSpendCents: usd(150), installFromDay: "2026-09-01", installThroughDay: "2026-10-20", ...counts(2) },
      { ageDays: 21, ratio: "0.6667", basisSpendCents: usd(150), installFromDay: "2026-09-01", installThroughDay: "2026-10-20", ...counts(2) },
      { ageDays: 30, ratio: "0.9000", basisSpendCents: usd(100), installFromDay: "2026-09-01", installThroughDay: "2026-09-01", ...counts(1) },
      { ageDays: 45, ratio: "1.1000", basisSpendCents: usd(100), installFromDay: "2026-09-01", installThroughDay: "2026-09-01", ...counts(1) },
      { ageDays: 60, ratio: "1.3000", basisSpendCents: usd(100), installFromDay: "2026-09-01", installThroughDay: "2026-09-01", ...counts(1) },
    ]);
    expect(returnCurve({ cohorts, spend, asOfDay: AS_OF, basis: "gross" }).curve[0].ratio).toBe("0.5333");
    expect(paybackDay(curve)).toEqual({ day: 38, exact: "37.50" });
    expect(returnRatioAt(curve, 60)).toBe("1.3000");
    expect(returnCurve({ cohorts: [], spend: [], asOfDay: AS_OF, basis: "net" }).curve[0]).toEqual({
      ageDays: 7,
      ratio: null,
      basisSpendCents: usd(0),
      installFromDay: null,
      installThroughDay: null,
      ...counts(0),
    });
  });

  it("measures only the install days of a picked window, each age still by the last complete day", () => {
    const spend: BusinessSpendInput[] = [
      { day: "2026-06-10", usdCents: usd(200) },
      { day: "2026-09-01", usdCents: usd(100) },
      { day: "2026-10-20", usdCents: usd(50) },
    ];
    const cohorts: BusinessCohortInput[] = [
      { installDay: "2026-06-10", ageDays: 7, netCents: usd(20), grossCents: usd(40) },
      { installDay: "2026-06-10", ageDays: 60, netCents: usd(260), grossCents: usd(520) },
      { installDay: "2026-09-01", ageDays: 7, netCents: usd(30), grossCents: usd(60) },
      { installDay: "2026-09-01", ageDays: 60, netCents: usd(130), grossCents: usd(260) },
      { installDay: "2026-10-20", ageDays: 7, netCents: usd(10), grossCents: usd(20) },
    ];
    // June is older than the 120-day look-back: a window that starts in June counts it.
    const { curve } = returnCurve({ cohorts, spend, asOfDay: AS_OF, basis: "net", ages: [7, 60], window: { fromDay: "2026-06-01", throughDay: "2026-09-30" } });
    expect(curve).toEqual([
      { ageDays: 7, ratio: "0.1667", basisSpendCents: usd(300), installFromDay: "2026-06-10", installThroughDay: "2026-09-01", ...counts(2) },
      { ageDays: 60, ratio: "1.3000", basisSpendCents: usd(300), installFromDay: "2026-06-10", installThroughDay: "2026-09-01", ...counts(2) },
    ]);
    // A window that ends after the last complete day stops at that day.
    const late = returnCurve({ cohorts, spend, asOfDay: AS_OF, basis: "net", ages: [7], window: { fromDay: "2026-10-01", throughDay: "2026-12-31" } });
    expect(late.curve[0]).toMatchObject({ ratio: "0.2000", installFromDay: "2026-10-20", installThroughDay: "2026-10-20" });
  });

  it("aggregates the 30-day return of the ad campaigns to 1,05 $", () => {
    const campaigns = [
      { id: "abd", spend: 1240, r30: "0.42" },
      { id: "korfez-a", spend: 1620, r30: "1.22" },
      { id: "uk", spend: 1310, r30: "1.11" },
      { id: "tr", spend: 940, r30: "0.74" },
      { id: "marka", spend: 380, r30: "3.00" },
    ];
    const spend: BusinessSpendInput[] = campaigns.map((campaign) => ({ campaignId: campaign.id, day: "2026-09-15", usdCents: usd(campaign.spend) }));
    const cohorts: BusinessCohortInput[] = campaigns.map((campaign) => {
      const revenue = multiplyCentsByRate(usd(campaign.spend), campaign.r30);
      return { campaignId: campaign.id, installDay: "2026-09-15", ageDays: 30, netCents: revenue, grossCents: revenue };
    });
    // Körfez ülkeleri (B) is 9 days old: none of its spend has reached 30 days.
    spend.push({ campaignId: "korfez-b", day: "2026-11-19", usdCents: usd(500) }, { campaignId: "korfez-b", day: "2026-11-27", usdCents: usd(430) });
    const adReturn30 = returnRatioAt(returnCurve({ cohorts, spend, asOfDay: AS_OF, basis: "net", ages: [30] }).curve, 30);
    expect(adReturn30).toBe("1.0541");
    expect(formatRatio(adReturn30, TR)).toBe(`1,05${NBSP}$`);
  });

  it("interpolates payback days: 23, 26 and 7; none for curves below 1,00", () => {
    const curve = (ratios: Array<string | null>) => ratios.map((value, index) => ({ ageDays: [7, 14, 21, 30, 45, 60][index], ratio: value }));
    expect(paybackDay(curve(["0.38", "0.71", "0.96", "1.22", "1.49", "1.71"]))).toEqual({ day: 23, exact: "22.38" });
    expect(paybackDay(curve(["0.35", "0.65", "0.90", "1.11", "1.32", "1.48"]))).toEqual({ day: 26, exact: "25.29" });
    expect(paybackDay(curve(["1.10", "1.85", "2.45", "3.00", "3.50", "3.90"]))).toEqual({ day: 7, exact: "6.36" });
    expect(paybackDay(curve(["0.14", "0.25", "0.34", "0.42", "0.51", "0.58"]))).toEqual({ day: null, exact: null });
    expect(paybackDay(curve(["0.26", "0.45", "0.61", "0.74", "0.85", "0.92"]))).toEqual({ day: null, exact: null });
    expect(paybackDay(curve(["0.19", null, null, null, null, null]))).toEqual({ day: null, exact: null });
    expect(paybackDay(curve(["0.50", null, "1.00", null, null, null]))).toEqual({ day: 21, exact: "21.00" });
  });

  it("gives the sample verdicts: 3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken", () => {
    const rule = BUSINESS_DEFAULT_VERDICT_RULE;
    const old = { startDay: "2026-06-01", asOfDay: AS_OF, rule };
    const abd = verdictFor({ ...old, ratio: "0.58", lifetimeSpendCents: usd(5200) });
    const korfezA = verdictFor({ ...old, ratio: "1.71", lifetimeSpendCents: usd(6100) });
    const uk = verdictFor({ ...old, ratio: "1.48", lifetimeSpendCents: usd(4800) });
    const turkiye = verdictFor({ ...old, ratio: "0.92", lifetimeSpendCents: usd(3900) });
    const marka = verdictFor({ ...old, ratio: "3.90", lifetimeSpendCents: usd(1500) });
    const korfezB = verdictFor({ ratio: null, startDay: "2026-11-19", asOfDay: AS_OF, lifetimeSpendCents: usd(930), rule });
    const storePage = verdictFor({ ratio: "1.3782", startDay: "2026-11-10", asOfDay: AS_OF, lifetimeSpendCents: usd(120), rule });
    const blackFriday = campaignMoney({
      manualCents: usd(70), agentCents: usd(340), budgetCents: usd(600), dailyRevenue: [], baselinePerDayCents: null,
      startDay: "2026-11-24", asOfDay: AS_OF, rule,
    }).verdict;
    expect([abd, korfezA, uk, turkiye, marka].map((result) => result.verdict)).toEqual(["losing", "profitable", "profitable", "borderline", "profitable"]);
    expect(korfezB).toEqual({ verdict: "early", verdictFrom: "2027-01-18", ageDays: 9 });
    expect(blackFriday).toMatchObject({ verdict: "early", ageDays: 4 });
    expect(storePage.verdict).toBe("early");
    expect(countVerdicts([abd, korfezA, uk, turkiye, marka, korfezB, storePage, blackFriday].map((result) => result.verdict)))
      .toEqual({ profitable: 3, borderline: 1, losing: 1, early: 3 });
  });

  it("keeps the verdict boundaries inclusive and honours an area's own target", () => {
    const base = { startDay: "2026-06-01", asOfDay: AS_OF, lifetimeSpendCents: usd(1000), rule: BUSINESS_DEFAULT_VERDICT_RULE };
    expect(verdictFor({ ...base, ratio: "1.0000" }).verdict).toBe("profitable");
    expect(verdictFor({ ...base, ratio: "0.8000" }).verdict).toBe("borderline");
    expect(verdictFor({ ...base, ratio: "0.7999" }).verdict).toBe("losing");
    const target = businessVerdictRule(BUSINESS_FINANCE_SETTINGS_DEFAULTS, "1.2000");
    expect(verdictFor({ ...base, ratio: "1.1000", rule: target }).verdict).toBe("borderline");
    // Too little spend: early, and with both dates passed there is no day to promise.
    expect(verdictFor({ ...base, ratio: "2.0", lifetimeSpendCents: usd(150) })).toEqual({ verdict: "early", verdictFrom: null, ageDays: 180 });
    expect(verdictFor({ ...base, ratio: null, startDay: null })).toEqual({ verdict: "early", verdictFrom: null, ageDays: 0 });
  });

  it("computes the total picture: 1,29 $ in total and 0,62 $ for ads", () => {
    const all = totalPicture({ month: MONTH, asOfDay: AS_OF, incomeBasis: "net", rows: SAMPLE_ROWS, newSubscribers: GAINED });
    expect(all).toMatchObject({
      ad: { subscribers: 446, incomeCents: usd(3980) }, organic: { subscribers: 594, incomeCents: usd(5260) }, unknown: { subscribers: 0, incomeCents: usd(0) },
      newIncomeCents: usd(9240), newSubscribers: 1040, marketingSpendCents: usd(7150), adSpendCents: usd(6420),
      ratio: "1.2923", adRatio: "0.6199", adSharePercent: "43", organicSharePercent: "57", unknownSharePercent: "0", monthOpen: true,
    });
    expect(formatRatio(all.ratio, TR)).toBe(`1,29${NBSP}$`);
    expect(formatRatio(all.adRatio, TR)).toBe(`0,62${NBSP}$`);
    const a = totalPicture({ month: MONTH, asOfDay: AS_OF, incomeBasis: "net", rows: SAMPLE_ROWS, newSubscribers: GAINED, projectId: PRODUCT_A });
    expect([a.ratio, a.adRatio, a.marketingSpendCents].map((value, index) => (index < 2 ? formatRatio(value, TR) : value))).toEqual([`1,38${NBSP}$`, `0,69${NBSP}$`, usd(4680)]);
    const b = totalPicture({ month: MONTH, asOfDay: AS_OF, incomeBasis: "net", rows: SAMPLE_ROWS, newSubscribers: GAINED, projectId: PRODUCT_B });
    expect([formatRatio(b.ratio, TR), formatRatio(b.adRatio, TR)]).toEqual([`1,13${NBSP}$`, `0,49${NBSP}$`]);
    expect(totalPicture({ month: "2026-10", asOfDay: AS_OF, incomeBasis: "net", rows: SAMPLE_ROWS, newSubscribers: GAINED }).monthOpen).toBe(false);
  });

  it("marks weak funnel steps by the strict rule (two each for ABD and Türkiye)", () => {
    const campaign = (id: string, spend: number, counts: [number, number, number, number], early = false, channel = "apple_ads") => ({
      id, channel, spendCents: usd(spend), taps: counts[0], downloads: counts[1], trials: counts[2], paid: counts[3], early,
    });
    const funnels = funnelFor([
      campaign("abd", 1240, [590, 270, 150, 37]),
      campaign("korfez-a", 1620, [2310, 1290, 610, 142]),
      campaign("uk", 1310, [1190, 700, 380, 97]),
      campaign("tr", 940, [3130, 1720, 640, 88]),
      campaign("korfez-b", 930, [1240, 690, 330, 21], true),
      campaign("marka", 380, [540, 410, 230, 61]),
      campaign("meta-only", 100, [10, 1, 1, 0], false, "meta"),
    ]);
    const weak = (id: string) => funnels[id].filter((step) => step.weak).map((step) => step.step);
    expect(weak("abd")).toEqual(["tap", "download"]);
    expect(weak("tr")).toEqual(["trial", "paid"]);
    for (const id of ["korfez-a", "uk", "korfez-b", "marka", "meta-only"]) expect(weak(id)).toEqual([]);
    expect(funnels.abd.map((step) => [formatMoneyCents(step.costCents, { ...TR, decimals: 2 }), formatPercent(step.ratePercent, TR)])).toEqual([
      [`2,10${NBSP}$`, BUSINESS_EMPTY_VALUE],
      [`4,59${NBSP}$`, "%46"],
      [`8,27${NBSP}$`, "%56"],
      [`33,51${NBSP}$`, "%25"],
    ]);
    expect(funnels["korfez-b"][3]).toEqual({ step: "paid", count: 21, ratePercent: null, costCents: null, weak: false, pending: true });
    expect(formatPercent(funnels.tr[3].ratePercent, TR)).toBe("%14");
  });
});
