import { describe, expect, it } from "vitest";
import type { DecisionCenterItem, DecisionHistoryItem } from "@paperclipai/shared";
import {
  REQUEST_RESULT_TONE,
  budgetHistoryExplanation,
  budgetHistoryFinalDay,
  budgetHistoryRows,
  budgetHistorySummary,
  budgetHistoryTargets,
  financeCardForOwners,
  financeHistoryForOwners,
  instantDay,
  openStopCardInteractionIds,
  phoneReturnRows,
  stopAnswer,
  stopBelowTarget,
  stopRatioChart,
  verdictCountItems,
} from "./history-model";
import { historyRow, returnsRow, sampleHistory, sampleReturnsView } from "./history-test-fixtures";

/**
 * Fork (finance, phase 2): the rules of the phase-2 screens on phase-1 pages (doc §4.5, §4.8, §10.4, §11.1): Bütçe's
 * history table, the stop card's chart and answer, the verdict counts and the phone's Getiri rows.
 */

const AS_OF = "2026-11-27";

describe("Bütçe › earlier requests (§4.8)", () => {
  it("orders the rows by budget month, oldest first, then by decision and area", () => {
    expect(budgetHistoryRows(sampleHistory()).map((row) => row.budgetId)).toEqual([
      "budget-a-aug",
      "budget-b-aug",
      "budget-a-oct",
      "budget-ic",
      "budget-kr",
    ]);
  });

  it("counts the settled requests with the shared rule, or takes the server's summary", () => {
    expect(budgetHistorySummary({ history: sampleHistory() })).toEqual({ settled: 2, met: 1, partial: 1, missed: 0 });
    expect(budgetHistorySummary({ history: [], historySummary: { settled: 3, met: 1, partial: 1, missed: 1 } })).toEqual({
      settled: 3,
      met: 1,
      partial: 1,
      missed: 1,
    });
  });

  it("reads only the two evaluated targets", () => {
    expect(budgetHistoryTargets({ newSubscribersPerMonth: 250, ratio60Min: "1.2000", notes: ["x"] })).toEqual({ subscribers: 250, ratio60Min: "1.2000" });
    expect(budgetHistoryTargets({ ratio60Min: "" })).toEqual({ subscribers: null, ratio60Min: null });
    expect(budgetHistoryTargets({ newSubscribersPerMonth: 0 })).toEqual({ subscribers: 0, ratio60Min: null });
  });

  it("dates the 60-day result from the server's finalOn, else the shared rule (the month's last day + 60)", () => {
    const october = sampleHistory().find((row) => row.budgetId === "budget-a-oct")!;
    expect(budgetHistoryFinalDay(october, AS_OF)).toBe("2026-12-30");
    expect(budgetHistoryFinalDay({ ...october, finalOn: undefined }, AS_OF)).toBe("2026-12-30");
    expect(budgetHistoryFinalDay(historyRow({ budgetId: "x", month: "2026-11", result: "running" }), AS_OF)).toBe("2027-01-29");
  });

  it("explains each result: when a running one is final, which target a partly met one missed", () => {
    const rows = new Map(sampleHistory().map((row) => [row.budgetId, row] as const));
    expect(budgetHistoryExplanation(rows.get("budget-a-aug")!, AS_OF)).toEqual({ kind: "met" });
    expect(budgetHistoryExplanation(rows.get("budget-b-aug")!, AS_OF)).toEqual({ kind: "partial", missed: "both" });
    expect(budgetHistoryExplanation(rows.get("budget-a-oct")!, AS_OF)).toEqual({ kind: "running", finalDay: "2026-12-30" });
    expect(budgetHistoryExplanation(rows.get("budget-ic")!, AS_OF)).toEqual({ kind: "notStarted" });
    const subscribersOnly = historyRow({
      budgetId: "p1",
      month: "2026-08",
      result: "partial",
      actual: { spentCents: "1.0000000", newSubscribers: 200, ratio60: "1.3000" },
    });
    expect(budgetHistoryExplanation(subscribersOnly, AS_OF)).toEqual({ kind: "partial", missed: "subscribers" });
    const ratioOnly = historyRow({
      budgetId: "p2",
      month: "2026-08",
      result: "partial",
      actual: { spentCents: "1.0000000", newSubscribers: 300, ratio60: "1.1000" },
    });
    expect(budgetHistoryExplanation(ratioOnly, AS_OF)).toEqual({ kind: "partial", missed: "ratio" });
    // The boundary is inclusive: exactly the target holds.
    const exact = historyRow({ budgetId: "p3", month: "2026-08", result: "partial", actual: { spentCents: "1.0000000", newSubscribers: 250, ratio60: "1.1999" } });
    expect(budgetHistoryExplanation(exact, AS_OF)).toEqual({ kind: "partial", missed: "ratio" });
    expect(budgetHistoryExplanation(historyRow({ budgetId: "m", month: "2026-08", result: "missed" }), AS_OF)).toEqual({ kind: "missed" });
    expect(budgetHistoryExplanation(historyRow({ budgetId: "n1", month: "2026-08", result: "not_evaluated", expected: {} }), AS_OF)).toEqual({
      kind: "notEvaluatedNoTarget",
    });
    expect(budgetHistoryExplanation(historyRow({ budgetId: "n2", month: "2026-08", result: "not_evaluated" }), AS_OF)).toEqual({ kind: "notEvaluated" });
  });

  it("gives each result its pill tone", () => {
    expect(REQUEST_RESULT_TONE).toEqual({
      met: "ok",
      partial: "warn",
      missed: "danger",
      running: "progress",
      not_started: "neutral",
      not_evaluated: "neutral",
    });
  });

  it("reads an instant's day and refuses an unreadable one", () => {
    expect(instantDay(null)).toBeNull();
    expect(instantDay("not a date")).toBeNull();
    expect(instantDay("2026-07-29T12:00:00.000Z")).toMatch(/^2026-07-(28|29|30)$/);
  });
});

describe("The stop card's money block (§10.4)", () => {
  it("scales the 7/30/60-day bars and the target line on one scale, and marks the points below the target", () => {
    const chart = stopRatioChart({ d7: "0.1400", d30: "0.4200", d60: "0.5800" }, "1.0000");
    expect(chart.targetHeight).toBe(100);
    expect(chart.bars).toEqual([
      { key: "d7", ratio: "0.1400", height: 14, below: true },
      { key: "d30", ratio: "0.4200", height: 42, below: true },
      { key: "d60", ratio: "0.5800", height: 58, below: true },
    ]);
    expect(stopBelowTarget(chart.bars)).toEqual({ kind: "all", count: 3 });
  });

  it("puts the largest value at the top when a ratio passes the target, and leaves an unmeasured bar empty", () => {
    const chart = stopRatioChart({ d7: "0.4000", d30: "2.0000", d60: null }, "1.0000");
    expect(chart.targetHeight).toBe(50);
    expect(chart.bars.map((bar) => [bar.key, bar.height, bar.below])).toEqual([
      ["d7", 20, true],
      ["d30", 100, false],
      ["d60", 0, null],
    ]);
    expect(stopBelowTarget(chart.bars)).toBeNull();
    const d60Only = stopRatioChart({ d7: "1.2000", d30: "1.1000", d60: "0.9000" }, "1.0000");
    expect(stopBelowTarget(d60Only.bars)).toEqual({ kind: "d60" });
    expect(stopBelowTarget(stopRatioChart({ d7: null, d30: null, d60: null }, "1.0000").bars)).toBeNull();
    expect(stopBelowTarget(stopRatioChart({ d7: null, d30: "0.5000", d60: "0.6000" }, "1.0000").bars)).toEqual({ kind: "all", count: 2 });
  });

  it("reads how an answered card ended, from the server's answer first", () => {
    expect(stopAnswer("open", { answer: null })).toBeNull();
    expect(stopAnswer("approved", {})).toEqual({ kind: "stopped" });
    expect(stopAnswer("rejected", { answer: "keep", reopenAfter: null })).toEqual({ kind: "kept", reopenDay: null });
    expect(stopAnswer("changes_requested", {})).toEqual({ kind: "kept", reopenDay: null });
    expect(stopAnswer("expired", {})).toEqual({ kind: "ended" });
    expect(stopAnswer("cancelled", { answer: "stop" })).toEqual({ kind: "stopped" });
    const kept = stopAnswer("rejected", { answer: "keep", reopenAfter: "2026-12-12T12:00:00.000Z" });
    expect(kept?.kind).toBe("kept");
    expect(kept && kept.kind === "kept" ? kept.reopenDay : null).toMatch(/^2026-12-1[123]$/);
  });
});

describe("Finance cards routed to the owners", () => {
  const item = (overrides: Partial<DecisionCenterItem>) =>
    ({ routeId: "route-1", department: null, subjectKind: "interaction", subjectId: "int-1", kind: "request_confirmation", category: "budget", ...overrides }) as DecisionCenterItem;

  it("names the owners for a routed finance card with no room, and nothing else", () => {
    expect(financeCardForOwners(item({}))).toBe(true);
    expect(financeCardForOwners(item({ category: "access_security" }))).toBe(true);
    // A room took it, or it is not routed at all, or it is not a finance category.
    expect(financeCardForOwners(item({ department: { id: "room", key: "room", name: "Oda", color: null } }))).toBe(false);
    expect(financeCardForOwners(item({ routeId: null }))).toBe(false);
    expect(financeCardForOwners(item({ category: "design" }))).toBe(false);
    // A stop card (marketing) joins once returns ship.
    expect(financeCardForOwners(item({ category: "marketing" }), { returns: false })).toBe(false);
    expect(financeCardForOwners(item({ category: "marketing" }), { returns: true })).toBe(true);
  });

  // Decision 6 of the phase-2 integration: "Verdiğim kararlar" carries the route's room and category only.
  it("names the owners for an answered finance decision with a category but no room", () => {
    const answered = (overrides: Partial<DecisionHistoryItem>) =>
      ({ room: null, subjectKind: "interaction", subjectId: "int-1", kind: "request_confirmation", category: "budget", ...overrides }) as DecisionHistoryItem;
    expect(financeHistoryForOwners(answered({}))).toBe(true);
    expect(financeHistoryForOwners(answered({ category: "marketing" }), { returns: true })).toBe(true);
    expect(financeHistoryForOwners(answered({ category: "marketing" }), { returns: false })).toBe(false);
    // Not routed (no category), routed to a room, another type or an approval.
    expect(financeHistoryForOwners(answered({ category: null }))).toBe(false);
    expect(financeHistoryForOwners(answered({ room: { id: "room", key: "room", name: "Oda", color: null } }))).toBe(false);
    expect(financeHistoryForOwners(answered({ category: "technical" }))).toBe(false);
    expect(financeHistoryForOwners(answered({ subjectKind: "approval", kind: "hire_agent" }))).toBe(false);
  });
});

describe("Verdict counts and the phone's Getiri rows", () => {
  it("names all four counts in the verdict order, zeros included", () => {
    expect(verdictCountItems({ profitable: 3, losing: 1 })).toEqual([
      { verdict: "profitable", count: 3 },
      { verdict: "borderline", count: 0 },
      { verdict: "losing", count: 1 },
      { verdict: "early", count: 0 },
    ]);
    expect(verdictCountItems(null).map((item) => item.count)).toEqual([0, 0, 0, 0]);
  });

  it("lists losing, then borderline, then early campaigns with a verdict day, at most three", () => {
    const rows = phoneReturnRows(sampleReturnsView());
    expect(rows.map((row) => [row.id, row.verdict, row.productName])).toEqual([
      ["camp-2", "losing", "Örnek uygulama A"],
      ["camp-3", "borderline", "Örnek uygulama A"],
      ["camp-6", "early", "Örnek uygulama B"],
    ]);
    expect(rows[0]).toMatchObject({ kind: "ad_campaign", ratio: "0.5800", ratioAge: 60 });
    expect(rows[2]!.verdictFrom).toBe("2027-01-18");
    // The bigger spender first within a verdict; a row of several products names none.
    const view = sampleReturnsView({
      rows: [
        returnsRow({ id: "l1", name: "Küçük", verdict: "losing", monthSpendCents: "1000.0000000" }),
        returnsRow({ id: "l2", name: "Büyük", verdict: "losing", monthSpendCents: "9000.0000000", projectIds: ["project-a", "project-b"] }),
      ],
    });
    expect(phoneReturnRows(view).map((row) => [row.id, row.productName])).toEqual([
      ["l2", null],
      ["l1", "Örnek uygulama A"],
    ]);
    expect(phoneReturnRows(sampleReturnsView(), 1)).toHaveLength(1);
  });

  // Review 2 #14: Paperclip campaigns and rows without ads carry their value in `flatRatio`; an ad campaign judged at
  // 30 days has no 60-day value yet.
  it("takes each row's figure from where its kind carries it", () => {
    const view = sampleReturnsView({
      rows: [
        returnsRow({
          id: "bf",
          name: "Örnek kampanya (Paperclip)",
          kind: "paperclip_campaign",
          channel: "paperclip",
          verdict: "losing",
          monthSpendCents: "90000.0000000",
          ratios: { d7: null, d30: null, d60: null },
          flatRatio: "0.4500",
        }),
        returnsRow({
          id: "store",
          name: "Mağaza sayfası testi",
          kind: "non_ad",
          channel: "store_page",
          verdict: "borderline",
          monthSpendCents: "30000.0000000",
          ratios: { d7: null, d30: null, d60: null },
          flatRatio: "0.8800",
          estimated: true,
        }),
        returnsRow({ id: "d30", name: "30 günde ölçülen", verdict: "borderline", monthSpendCents: "20000.0000000", ratios: { d7: "0.3000", d30: "0.9000", d60: null } }),
      ],
    });
    expect(phoneReturnRows(view).map((row) => [row.id, row.kind, row.ratio, row.ratioAge])).toEqual([
      ["bf", "paperclip_campaign", "0.4500", null],
      ["store", "non_ad", "0.8800", null],
      ["d30", "ad_campaign", "0.9000", 30],
    ]);
  });

  it("takes the open stop cards of the rows as money cards", () => {
    expect(openStopCardInteractionIds(sampleReturnsView())).toEqual(["int-stop"]);
    const answered = sampleReturnsView({
      rows: [returnsRow({ id: "x", name: "x", verdict: "losing", decision: { linkId: "l", interactionId: "int-x", state: "approved", answer: "stop" } })],
    });
    expect(openStopCardInteractionIds(answered)).toEqual([]);
    expect(openStopCardInteractionIds(null)).toEqual([]);
  });
});
