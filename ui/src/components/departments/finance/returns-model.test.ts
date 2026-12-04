import { describe, expect, it } from "vitest";
import { BUSINESS_DEFAULT_VERDICT_RULE, verdictFor } from "@paperclipai/shared";
import { budgetAreaView } from "./budget-test-fixtures";
import { FINANCE_RETURNS_PATH, FINANCE_TAB_PAGES, financeGate, financeVisibleTabs } from "./finance-model";
import { financeAccess } from "./finance-test-fixtures";
import {
  RETURNS_AS_OF,
  RETURNS_DECIDER_ACCESS,
  returnsAccess,
  returnsRow,
  sampleReturnDetail,
  sampleReturnsView,
} from "./returns-test-fixtures";
import {
  adChannels,
  areaTargetMap,
  areaVerdictSummary,
  canOpenStopCard,
  countriesHaveReturns,
  countryName,
  curveBars,
  curveNote,
  firstVerdictAge,
  funnelHasData,
  funnelWeakSteps,
  lossRows,
  nonZeroVerdicts,
  parseReturnsProduct,
  productChips,
  ratioBarWidth,
  ratioTone,
  returnsChannelKey,
  returnsHref,
  rowAdvice,
  rowDecision,
  rowInProduct,
  rowRule,
  selectedReturnsRow,
  stopKeepWait,
  totalPictureFor,
  unlinkedAdSpendCents,
  verdictCountItems,
  verdictWait,
  weakPickedCampaigns,
} from "./returns-model";

const rule = sampleReturnsView().rule;

describe("Getiri is registered (doc §11.1, §11.3)", () => {
  it("has a page that shows only once the returns feature is on", () => {
    expect(FINANCE_TAB_PAGES.returns).toBe(FINANCE_RETURNS_PATH);
    expect(FINANCE_RETURNS_PATH).toBe("/finance/returns");
    // Phase gating: the server lists the tab, but the feature is off.
    const shipped = financeAccess();
    const off = financeAccess({ tabs: ["overview", "budget", "returns", "entries", "sources", "settings"], features: { ...shipped.features, returns: false } });
    expect(financeVisibleTabs(off)).not.toContain("returns");
    expect(financeGate(off, "returns")).toEqual({ kind: "redirect", to: "/finance/overview" });
    // On: owners and marketing deciders open it.
    expect(financeVisibleTabs(returnsAccess())).toEqual(["overview", "budget", "returns", "entries", "sources", "settings"]);
    expect(financeGate(returnsAccess(), "returns")).toEqual({ kind: "open" });
    expect(financeVisibleTabs(RETURNS_DECIDER_ACCESS)).toEqual(["budget", "returns"]);
    expect(financeGate(RETURNS_DECIDER_ACCESS, "returns")).toEqual({ kind: "open" });
  });
});

describe("verdict counts", () => {
  it("keeps the four verdicts in order with zeros, and their total", () => {
    expect(verdictCountItems({ profitable: 3, borderline: 1, losing: 1, early: 3 })).toEqual({
      items: [
        { verdict: "profitable", count: 3 },
        { verdict: "borderline", count: 1 },
        { verdict: "losing", count: 1 },
        { verdict: "early", count: 3 },
      ],
      total: 8,
    });
    expect(verdictCountItems(null).total).toBe(0);
    expect(nonZeroVerdicts({ profitable: 2, borderline: 0, losing: 1, early: 0 })).toEqual([
      { verdict: "profitable", count: 2 },
      { verdict: "losing", count: 1 },
    ]);
  });
});

describe("when an early campaign gets its verdict (owner's rule: first verdict at day 60)", () => {
  it("counts the days to the 60-day value, never to day 30", () => {
    // Körfez ülkeleri (B): first spend on 19 Nov, 9 days old on 27 Nov.
    const shared = verdictFor({ ratio: null, startDay: "2026-11-19", asOfDay: RETURNS_AS_OF, lifetimeSpendCents: "93000.0000000", rule: BUSINESS_DEFAULT_VERDICT_RULE });
    expect(shared).toEqual({ verdict: "early", verdictFrom: "2027-01-18", ageDays: 9 });
    const row = returnsRow({ id: "gulf", name: "Körfez", verdict: "early", verdictFrom: shared.verdictFrom, ageDays: 9, lifetimeSpendCents: "93000.0000000" });
    // 52 days: 60 − 9 + 1 (the day-60 value is final 60 full days after the first install day); the drafts' 30-day
    // count would have said 21.
    expect(verdictWait(row, rule, RETURNS_AS_OF)).toEqual({ kind: "day", day: "2027-01-18", days: 52, spendLeftCents: null });
  });

  it("adds the spend still missing when the campaign is also under the early minimum", () => {
    const store = sampleReturnsView().rows.find((entry) => entry.id === "area-store-a")!;
    expect(verdictWait(store, rule, RETURNS_AS_OF)).toEqual({ kind: "day", day: "2027-01-15", days: 49, spendLeftCents: "8000.0000000" });
  });

  it("names the other reasons once the day has passed", () => {
    const old = { verdict: "early" as const, verdictFrom: null, ageDays: 70 };
    expect(verdictWait({ ...old, lifetimeSpendCents: "15000.0000000" }, rule, RETURNS_AS_OF)).toEqual({ kind: "spend", spendLeftCents: "5000.0000000" });
    expect(verdictWait({ ...old, lifetimeSpendCents: "50000.0000000" }, rule, RETURNS_AS_OF)).toEqual({ kind: "measuring" });
    expect(verdictWait({ verdict: "early", verdictFrom: null, ageDays: 0, lifetimeSpendCents: "0.0000000" }, rule, RETURNS_AS_OF)).toEqual({ kind: "noSpend" });
    // A verdict day that is today's data day is no longer a wait.
    expect(verdictWait({ ...old, verdictFrom: RETURNS_AS_OF, lifetimeSpendCents: "50000.0000000" }, rule, RETURNS_AS_OF)).toEqual({ kind: "measuring" });
  });

  it("says 'veri az' with what the value stands on when it is too thin for a verdict (owner 2026-12-04, plan K2)", () => {
    const thin = {
      verdict: "early" as const,
      verdictFrom: null,
      ageDays: 90,
      lifetimeSpendCents: "798788.7000000",
      verdictSample: { installDays: 3, installs: 180, paidSubscribers: 4 },
    };
    expect(verdictWait(thin, { ...rule, verdictDays: 60 }, RETURNS_AS_OF)).toEqual({ kind: "sample", age: 60, installDays: 3, installs: 180, paidSubscribers: 4 });
    // A rule without the measurement age names the default 60 days; a row without a sample keeps the other reasons.
    expect(verdictWait(thin, { earlySpendMinCents: rule.earlySpendMinCents }, RETURNS_AS_OF)).toMatchObject({ kind: "sample", age: 60 });
    expect(verdictWait({ ...thin, verdictSample: null }, rule, RETURNS_AS_OF)).toEqual({ kind: "measuring" });
  });

  it("has nothing to wait for once there is a verdict", () => {
    for (const verdict of ["profitable", "borderline", "losing"] as const) {
      expect(verdictWait({ verdict, verdictFrom: null, ageDays: 90, lifetimeSpendCents: "100000.0000000" }, rule, RETURNS_AS_OF)).toBeNull();
    }
  });

  it("puts the first verdict at the later of the measurement and early ages", () => {
    expect(firstVerdictAge({ verdictDays: 60, earlyAgeDays: 30 })).toBe(60);
    expect(firstVerdictAge({ verdictDays: 30, earlyAgeDays: 30 })).toBe(30);
    expect(firstVerdictAge({ verdictDays: 45, earlyAgeDays: 90 })).toBe(90);
  });
});

describe("stop cards and the advice column", () => {
  const decision = (state: "open" | "approved" | "rejected" | "changes_requested" | "expired" | "cancelled", answer?: "stop" | "keep") => ({
    decision: { linkId: "l", interactionId: "i", state, ...(answer ? { answer } : {}) },
  });

  it("reads the stop card's state", () => {
    expect(rowDecision({ decision: null })).toBeNull();
    expect(rowDecision(decision("open"))).toEqual({ kind: "open", interactionId: "i" });
    expect(rowDecision(decision("approved", "stop"))).toEqual({ kind: "stopped", interactionId: "i" });
    // Without `reopenAfter` (an older payload) the end of the 14-day wait is unknown.
    expect(rowDecision(decision("rejected", "keep"))).toEqual({ kind: "kept", interactionId: "i", until: null });
    // A "change it" keeps the campaign running, as the server's stop-card answer reads it.
    expect(rowDecision(decision("changes_requested"))).toEqual({ kind: "kept", interactionId: "i", until: null });
    expect(rowDecision(decision("expired"))).toBeNull();
    expect(rowDecision(decision("cancelled"))).toBeNull();
  });

  it("advises by the verdict rule, a stop card's answer first", () => {
    const base = { kind: "ad_campaign" as const, brandSearch: false, decision: null };
    expect(rowAdvice({ ...base, verdict: "losing" })).toBe("stop");
    expect(rowAdvice({ ...base, kind: "non_ad", verdict: "losing" })).toBe("review");
    expect(rowAdvice({ ...base, kind: "paperclip_campaign", verdict: "losing" })).toBe("review");
    expect(rowAdvice({ ...base, verdict: "borderline" })).toBe("watch");
    expect(rowAdvice({ ...base, verdict: "profitable" })).toBe("keep");
    expect(rowAdvice({ ...base, verdict: "profitable", brandSearch: true })).toBe("test");
    expect(rowAdvice({ ...base, verdict: "early" })).toBe("wait");
    expect(rowAdvice({ ...base, verdict: "losing", ...decision("open") })).toBe("decide");
    expect(rowAdvice({ ...base, verdict: "losing", ...decision("approved", "stop") })).toBe("stopped");
    expect(rowAdvice({ ...base, verdict: "losing", ...decision("rejected", "keep") })).toBe("kept");
  });

  it("offers a stop card for a losing ad campaign without an open card, to viewers the server allows", () => {
    const losing = returnsRow({ id: "x", name: "x", verdict: "losing" });
    expect(canOpenStopCard(losing, returnsAccess())).toBe(true);
    expect(canOpenStopCard(losing, RETURNS_DECIDER_ACCESS)).toBe(true);
    expect(canOpenStopCard({ ...losing, ...decision("open") }, returnsAccess())).toBe(false);
    expect(canOpenStopCard({ ...losing, ...decision("approved", "stop") }, returnsAccess())).toBe(false);
    // After "Devam et" the 14-day wait is the server's to check (409 stop_card_too_soon).
    expect(canOpenStopCard({ ...losing, ...decision("rejected", "keep") }, returnsAccess())).toBe(true);
    expect(canOpenStopCard({ ...losing, kind: "non_ad" }, returnsAccess())).toBe(false);
    expect(canOpenStopCard({ ...losing, verdict: "borderline" }, returnsAccess())).toBe(false);
    const cardsOff = returnsAccess({ can: { ...returnsAccess().can, openStopCard: false } });
    expect(canOpenStopCard(losing, cardsOff)).toBe(false);
  });

  // Review 2 decision C: the 14-day wait after "Devam et" has an end; it is shown and no card is offered until then.
  describe("the wait after Devam et (decision C)", () => {
    const now = new Date("2026-11-27T12:00:00.000Z");
    const kept = (reopenAfter: string | null) => ({
      decision: { linkId: "l", interactionId: "i", state: "rejected" as const, answer: "keep" as const, reopenAfter },
    });

    it("knows the day the wait ends, and that it is over once the instant passed", () => {
      expect(stopKeepWait({ reopenAfter: "2026-12-12T12:00:00.000Z" }, now)).toEqual({ ended: false, until: expect.stringMatching(/^2026-12-1[123]$/) });
      expect(stopKeepWait({ reopenAfter: "2026-11-27T12:00:00.000Z" }, now)).toEqual({ ended: true, until: null });
      expect(stopKeepWait({ reopenAfter: "2026-11-01T00:00:00.000Z" }, now)).toEqual({ ended: true, until: null });
      expect(stopKeepWait({ reopenAfter: null }, now)).toEqual({ ended: false, until: null });
      expect(stopKeepWait({ reopenAfter: "not a date" }, now)).toEqual({ ended: false, until: null });
      expect(stopKeepWait({}, now)).toEqual({ ended: false, until: null });
    });

    it("reads a running wait as kept until its day, and an ended one as no decision", () => {
      const running = rowDecision(kept("2026-12-12T12:00:00.000Z"), now);
      expect(running).toMatchObject({ kind: "kept", interactionId: "i" });
      expect(running?.kind === "kept" ? running.until : null).toMatch(/^2026-12-1[123]$/);
      expect(rowDecision(kept("2026-11-20T12:00:00.000Z"), now)).toBeNull();
    });

    it("offers no stop card while the wait runs, and offers it again once it ended", () => {
      const losing = returnsRow({ id: "x", name: "x", verdict: "losing" });
      expect(canOpenStopCard({ ...losing, ...kept("2026-12-12T12:00:00.000Z") }, returnsAccess(), now)).toBe(false);
      expect(canOpenStopCard({ ...losing, ...kept("2026-11-20T12:00:00.000Z") }, returnsAccess(), now)).toBe(true);
      // Once the wait ended, the verdict's advice comes back.
      const base = { kind: "ad_campaign" as const, brandSearch: false, verdict: "losing" as const };
      expect(rowAdvice({ ...base, ...kept("2026-11-20T12:00:00.000Z") }, { now })).toBe("stop");
      expect(rowAdvice({ ...base, ...kept("2026-12-12T12:00:00.000Z") }, { now })).toBe("kept");
    });
  });

  // Review 2 #18: the advice follows the stop-card switch, and work without ads has no bid to lower.
  it("words a losing ad campaign by the stop-card switch, and borderline work without ads without a bid", () => {
    const base = { kind: "ad_campaign" as const, brandSearch: false, decision: null };
    expect(rowAdvice({ ...base, verdict: "losing" }, { stopCards: false })).toBe("stopCardsOff");
    expect(rowAdvice({ ...base, verdict: "losing" }, { stopCards: true })).toBe("stop");
    expect(rowAdvice({ ...base, kind: "non_ad", verdict: "losing" }, { stopCards: false })).toBe("review");
    expect(rowAdvice({ ...base, verdict: "borderline" })).toBe("watch");
    expect(rowAdvice({ ...base, kind: "non_ad", verdict: "borderline" })).toBe("watchWork");
    expect(rowAdvice({ ...base, kind: "paperclip_campaign", verdict: "borderline" })).toBe("watchWork");
  });
});

describe("the product filter and the selected row", () => {
  it("filters rows by product, a shared row under each product", () => {
    const view = sampleReturnsView();
    expect(productChips(view)).toEqual([
      { projectId: null, name: null, count: 8 },
      { projectId: "project-a", name: "Örnek uygulama A", count: 6 },
      { projectId: "project-b", name: "Örnek uygulama B", count: 3 },
    ]);
    expect(rowInProduct({ projectIds: [] }, "project-b")).toBe(true);
    expect(rowInProduct({ projectIds: ["project-a"] }, "project-b")).toBe(false);
    expect(rowInProduct({ projectIds: ["project-a"] }, null)).toBe(true);
    expect(parseReturnsProduct("project-b", view)).toBe("project-b");
    expect(parseReturnsProduct("project-x", view)).toBeNull();
    expect(parseReturnsProduct(null, view)).toBeNull();
    expect(totalPictureFor(view, "project-b")?.ratio).toBe("1.1296");
    expect(totalPictureFor(view, null)?.ratio).toBe("1.2923");
    expect(totalPictureFor(view, "project-x")?.ratio).toBe("1.2923");
  });

  it("selects the asked row, else the first one (an open decision comes first)", () => {
    const rows = sampleReturnsView().rows;
    expect(selectedReturnsRow(rows, "camp-tr")?.id).toBe("camp-tr");
    expect(selectedReturnsRow(rows, "missing")?.id).toBe("camp-abd");
    expect(selectedReturnsRow([], null)).toBeNull();
  });

  it("links to a campaign's Getiri row with the month when one is given", () => {
    expect(returnsHref()).toBe("/finance/returns");
    expect(returnsHref({ campaignId: "camp-1" })).toBe("/finance/returns?campaign=camp-1");
    expect(returnsHref({ campaignId: "camp-1", month: "2026-10" })).toBe("/finance/returns?month=2026-10&campaign=camp-1");
  });
});

describe("bars, the curve and the funnel", () => {
  it("fills a ratio bar at 1,00 $ and colours it by the rule, boundaries inclusive", () => {
    expect(ratioBarWidth("0.5800")).toBe(58);
    expect(ratioBarWidth("1.7100")).toBe(100);
    expect(ratioBarWidth(null)).toBe(0);
    expect(ratioBarWidth("-0.1000")).toBe(0);
    expect(ratioTone("1.0000", rule)).toBe("ok");
    expect(ratioTone("0.9999", rule)).toBe("warn");
    expect(ratioTone("0.8000", rule)).toBe("warn");
    expect(ratioTone("0.7999", rule)).toBe("neutral");
    expect(ratioTone(null, rule)).toBe("neutral");
  });

  // Review 2 #16: a row is coloured against its area's own target, as the server judged its verdict (§4.5).
  it("colours a row against its area's own target, the borderline minimum staying the company's", () => {
    const targets = areaTargetMap([
      { id: "area-a", returnTargetRatio: "1.2000" },
      { id: "area-b", returnTargetRatio: null },
    ]);
    expect([...targets.entries()]).toEqual([["area-a", "1.2000"]]);
    expect(rowRule({ areaId: "area-a" }, rule, targets)).toEqual({ profitableMin: "1.2000", borderlineMin: "0.8000" });
    expect(rowRule({ areaId: "area-b" }, rule, targets)).toEqual({ profitableMin: "1.0000", borderlineMin: "0.8000" });
    expect(rowRule({ areaId: null }, rule, targets)).toEqual({ profitableMin: "1.0000", borderlineMin: "0.8000" });
    expect(rowRule({ areaId: "area-a" }, rule, null)).toEqual({ profitableMin: "1.0000", borderlineMin: "0.8000" });
    // 1,10 $ is Sınırda against the area's 1,20 $, never green.
    expect(ratioTone("1.1000", rowRule({ areaId: "area-a" }, rule, targets))).toBe("warn");
    expect(ratioTone("1.1000", rule)).toBe("ok");
  });

  it("draws the curve on one scale with the payback line, unmeasured ages empty", () => {
    const losing = curveBars(sampleReturnDetail("camp-abd").curve);
    // Every value is under 1,00 $: the scale is 1,00 $ × 1.12, so the line sits at 89 %.
    expect(losing.targetPercent).toBe(89);
    expect(losing.bars.map((bar) => bar.heightPercent)).toEqual([13, 22, 30, 37, 46, 52]);
    expect(losing.bars.every((bar) => !bar.back)).toBe(true);
    expect(losing.measured).toBe(6);
    const strong = curveBars(sampleReturnDetail("camp-gulf-a").curve);
    expect(strong.bars.at(-1)?.heightPercent).toBe(89);
    expect(strong.bars.filter((bar) => bar.back).map((bar) => bar.ageDays)).toEqual([30, 45, 60]);
    const early = curveBars(sampleReturnDetail("camp-gulf-b").curve);
    expect(early.measured).toBe(1);
    expect(early.bars.slice(1).every((bar) => bar.heightPercent === 0 && bar.ratio === null)).toBe(true);
  });

  it("words the curve from the server's payback", () => {
    const gulf = sampleReturnDetail("camp-gulf-a");
    expect(curveNote(gulf.curve, gulf.payback)).toEqual({ kind: "payback", day: 23, ratio60: "1.7100" });
    const abd = sampleReturnDetail("camp-abd");
    expect(curveNote(abd.curve, abd.payback)).toEqual({ kind: "notBack", ratio60: "0.5800" });
    const early = sampleReturnDetail("camp-gulf-b");
    expect(curveNote(early.curve, early.payback)).toEqual({ kind: "soFar", ageDays: 7, ratio: "0.1900" });
    expect(curveNote([{ ageDays: 7, ratio: null, basisSpendCents: "0" }], { day: null, exact: null })).toEqual({ kind: "none" });
  });

  it("lists the weak steps the server marked (§4.7: two for ABD, two for Türkiye)", () => {
    expect(funnelWeakSteps(sampleReturnDetail("camp-abd").funnel)).toEqual(["tap", "download"]);
    expect(funnelWeakSteps(sampleReturnDetail("camp-tr").funnel)).toEqual(["trial", "paid"]);
    expect(funnelWeakSteps(sampleReturnDetail("camp-gulf-a").funnel)).toEqual([]);
    expect(funnelHasData(sampleReturnDetail("camp-abd").funnel)).toBe(true);
    expect(funnelHasData([{ step: "tap", count: null, ratePercent: null, costCents: null, weak: false, pending: false }])).toBe(false);
  });

  it("knows whether the country rows carry returns, and names countries in the UI language", () => {
    expect(countriesHaveReturns(sampleReturnDetail("camp-abd").countries)).toBe(false);
    expect(countriesHaveReturns(sampleReturnDetail("camp-gulf-a").countries)).toBe(true);
    expect(countryName("US", "en")).toBe("United States");
    expect(countryName("de", "tr")).toBe("Almanya");
    expect(countryName("not-a-code", "tr")).toBe("not-a-code");
  });
});

describe("summary tiles", () => {
  it("lists the losing rows by spend and the ad channels", () => {
    const view = sampleReturnsView();
    expect(lossRows(view.rows).map((row) => row.id)).toEqual(["camp-abd"]);
    expect(adChannels(view.rows)).toEqual(["apple_ads"]);
    expect(returnsChannelKey("apple_ads")).toBe("apple_ads");
    expect(returnsChannelKey("adapty")).toBe("adapty");
    expect(returnsChannelKey("paperclip")).toBe("other");
  });

  it("finds the ad spend no campaign holds: the total picture's ad spend minus the campaign rows' (decision 8)", () => {
    const view = sampleReturnsView();
    // The sample's ad spend all belongs to campaigns.
    expect(unlinkedAdSpendCents(view)).toBeNull();
    const all = view.totalPicture.all!;
    expect(unlinkedAdSpendCents({ ...view, totalPicture: { ...view.totalPicture, all: { ...all, adSpendCents: "894000.0000000" } } })).toBe(
      "252000.0000000",
    );
    expect(
      unlinkedAdSpendCents({
        summary: { ...view.summary, adSpendCents: "0" },
        totalPicture: { all: { ...all, adSpendCents: "252000.0000000" } },
      }),
    ).toBe("252000.0000000");
    // Never a negative remainder, and nothing without a company-wide picture.
    expect(unlinkedAdSpendCents({ ...view, totalPicture: { ...view.totalPicture, all: { ...all, adSpendCents: "100.0000000" } } })).toBeNull();
    expect(unlinkedAdSpendCents({ summary: view.summary, totalPicture: {} })).toBeNull();
  });
});

describe("Bütçe and the budget request", () => {
  it("sums an area's campaign verdicts, or says how the area is measured", () => {
    const children = [
      { kind: "ad_campaign" as const, id: "c1", name: "1", spentCents: "1.0000000", verdict: "profitable" as const },
      { kind: "ad_campaign" as const, id: "c2", name: "2", spentCents: "1.0000000", verdict: "profitable" as const },
      { kind: "ad_campaign" as const, id: "c3", name: "3", spentCents: "1.0000000", verdict: "losing" as const },
      { kind: "entries" as const, id: null, name: "", spentCents: "1.0000000" },
    ];
    const area = budgetAreaView({ areaId: "a", name: "A", spentCents: "300000.0000000", children });
    expect(areaVerdictSummary(area)).toEqual({ kind: "counts", counts: { profitable: 2, borderline: 0, losing: 1, early: 0 } });
    // Before the server sends verdicts there is nothing to say.
    expect(areaVerdictSummary({ ...area, children: [{ kind: "ad_campaign", id: "c1", name: "1", spentCents: "1.0000000" }] })).toBeNull();
    expect(areaVerdictSummary({ ...area, returnMeasure: "total_method" })).toEqual({ kind: "total" });
    expect(areaVerdictSummary({ ...area, returnMeasure: "not_measured" })).toEqual({ kind: "notMeasured" });
    expect(areaVerdictSummary({ ...area, spentCents: "0.0000000" })).toEqual({ kind: "noSpend" });
  });

  it("flags the picked Sınırda and Zararda campaigns", () => {
    const picked = [
      { id: "a", verdict: "profitable" as const },
      { id: "b", verdict: "borderline" as const },
      { id: "c", verdict: "losing" as const },
      { id: "d" },
    ];
    expect(weakPickedCampaigns(picked).map((campaign) => campaign.id)).toEqual(["b", "c"]);
  });
});
