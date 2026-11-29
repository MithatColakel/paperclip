import { describe, expect, it } from "vitest";
import type { BusinessEntryCreateBody } from "@paperclipai/shared";
import {
  adjustmentDayProblem,
  adjustmentDefaultDay,
  closeLinkMonth,
  closedMonthOfDay,
  joinMissing,
  laterAdjustments,
  laterAdjustmentsEffect,
  laterAdjustmentsRange,
  missingDaysRequest,
  monthCloseMissing,
  monthCloseNextState,
  monthCloseProgress,
  monthCloseStage,
  monthCloseSummaryEmpty,
  monthCloseTiming,
  monthCloseWaitsForPrevious,
  orderedMonthCloseDiff,
  readMonthCloseSummary,
  summaryVerdictCounts,
  withAdjustsMonth,
} from "./close-model";
import {
  CLOSE_AS_OF,
  CLOSE_IDS,
  CLOSE_MONTH,
  closeSources,
  closedMonthClose,
  laterCorrectionRows,
  readyMonthClose,
  sampleMonthClose,
} from "./close-test-fixtures";

/**
 * Fork (finance, phase 3): the rules of Ay kapanışı (doc §6.5, §11.1, §11.4 #21, #43, #47): the four checks, what is
 * left, the month's place in time, the re-read day, the saved summary, a closed month's later corrections and the
 * entry dialog's correction of a closed month.
 */

const appleB = () => closeSources().sources.find((source) => source.id === CLOSE_IDS.appleB)!;

describe("Ay kapanışı › the four checks", () => {
  it("counts the done checks and says what keeps each open, in the cards' order", () => {
    const close = sampleMonthClose();
    expect(monthCloseProgress(close.checklist)).toEqual({
      done: 2,
      total: 4,
      checks: { sources: false, invoices: false, storeReports: true, inAppAds: true },
    });
    expect(monthCloseMissing(close.checklist)).toEqual([
      { kind: "source", key: `source:${CLOSE_IDS.appleB}`, name: "Apple Ads · Örnek uygulama B", days: 2 },
      { kind: "invoice", key: "invoice:tools:ornek-arac", vendor: "Örnek araç" },
    ]);
    expect(monthCloseProgress(readyMonthClose().checklist).done).toBe(4);
    expect(monthCloseMissing(readyMonthClose().checklist)).toEqual([]);
  });

  it("counts a dismissed invoice as done, an empty list as nothing to wait for, and in-app income only when final", () => {
    const base = sampleMonthClose().checklist;
    const checklist = {
      ...base,
      sources: [],
      invoices: base.invoices.map((row) => ({ ...row, dismissed: !row.entered })),
      storeReports: [{ sourceId: CLOSE_IDS.storeA, name: "Örnek uygulama A", received: false, diffPercent: null }],
      inAppAds: { final: false, estimatedCents: "113000.0000000", finalCents: null },
    };
    expect(monthCloseProgress(checklist).checks).toEqual({ sources: true, invoices: true, storeReports: false, inAppAds: false });
    expect(monthCloseMissing(checklist).map((item) => item.kind)).toEqual(["storeReport", "inAppAds"]);
  });

  it("joins what is left the way each language lists things", () => {
    expect(joinMissing(["a"], "tr")).toBe("a");
    expect(joinMissing(["a", "b"], "tr")).toBe("a ve b");
    expect(joinMissing(["a", "b", "c"], "tr")).toBe("a, b ve c");
    expect(joinMissing(["a", "b", "c"], "en")).toBe("a, b, and c");
    expect(joinMissing([], "en")).toBe("");
  });

  it("orders the difference list as the draft does, profit last", () => {
    expect(orderedMonthCloseDiff(sampleMonthClose().diff).map((row) => row.line)).toEqual([
      "subscription_net",
      "in_app_ads",
      "ad_spend",
      "other_expense_total",
      "profit",
    ]);
  });
});

describe("Ay kapanışı › the month's place in time and the close bar", () => {
  it("reads past, current and future months from yesterday in the finance time zone", () => {
    expect(monthCloseTiming("2026-11", "2026-12-03")).toBe("past");
    expect(monthCloseTiming("2026-12", "2026-12-03")).toBe("current");
    expect(monthCloseTiming("2027-01", "2026-12-03")).toBe("future");
    // On the 1st, yesterday is the last day of the month that just ended: that month can close.
    expect(monthCloseTiming("2026-11", "2026-11-30")).toBe("past");
    expect(monthCloseTiming("2026-11", null)).toBeNull();
  });

  it("closes only a past month the server calls ready", () => {
    expect(monthCloseStage(readyMonthClose(), "past")).toBe("ready");
    expect(monthCloseStage(sampleMonthClose(), "past")).toBe("notReady");
    expect(monthCloseStage(readyMonthClose(), "current")).toBe("running");
    expect(monthCloseStage(closedMonthClose(), "past")).toBe("closed");
    // While the month's place is unknown the server's answer decides (and the server still refuses).
    expect(monthCloseStage(readyMonthClose(), null)).toBe("ready");
  });

  it("follows the server's closeBlocker when it is sent", () => {
    // Every check done, yet the month before is open and holds rows: not closable.
    expect(monthCloseStage(readyMonthClose({ closeBlocker: "previous_month_open" }), "past")).toBe("notReady");
    expect(monthCloseStage(readyMonthClose({ closeBlocker: "month_not_past" }), null)).toBe("running");
    expect(monthCloseStage(readyMonthClose({ closeBlocker: "month_not_ready" }), "past")).toBe("notReady");
    expect(monthCloseStage(readyMonthClose({ closeBlocker: null }), "past")).toBe("ready");
  });

  it("names the previous month's close only when the server's blocker says so (decision 7: always sent)", () => {
    expect(monthCloseWaitsForPrevious(readyMonthClose({ ready: false, closeBlocker: "previous_month_open" }))).toBe(true);
    expect(monthCloseWaitsForPrevious(sampleMonthClose())).toBe(false);
    expect(monthCloseWaitsForPrevious(readyMonthClose())).toBe(false);
    expect(monthCloseWaitsForPrevious(sampleMonthClose({ closeBlocker: "previous_month_open" }))).toBe(true);
    // Nothing left on the month's own list no longer means "the previous month holds it": the blocker decides.
    expect(monthCloseWaitsForPrevious(readyMonthClose({ ready: false, closeBlocker: "month_not_ready" }))).toBe(false);
  });

  it("reads the next month's state from the server's reopenBlocker only (decision 7: always sent)", () => {
    expect(monthCloseNextState(closedMonthClose({ reopenBlocker: "next_month_closed" }))).toBe("closed");
    expect(monthCloseNextState(closedMonthClose({ reopenBlocker: null }))).toBe("open");
    // The fixtures carry the server's answer: a closed November whose December is open.
    expect(monthCloseNextState(closedMonthClose())).toBe("open");
    expect(closedMonthClose()).toMatchObject({ closeBlocker: null, reopenBlocker: null });
    expect(sampleMonthClose()).toMatchObject({ closeBlocker: "month_not_ready", reopenBlocker: null });
  });

  it("links Genel bakış and Kaynaklar to the viewed month once it ended, else to the month before", () => {
    expect(closeLinkMonth("2026-12", CLOSE_AS_OF)).toBe("2026-11");
    expect(closeLinkMonth("2026-10", CLOSE_AS_OF)).toBe("2026-10");
    expect(closeLinkMonth("2026-11", "2026-11-30")).toBe("2026-11");
  });
});

describe("Ay kapanışı › Eksik günleri iste", () => {
  it("asks from the first missing day of the month", () => {
    expect(missingDaysRequest(CLOSE_MONTH, appleB(), CLOSE_AS_OF)).toEqual({ kind: "ask", from: "2026-11-26" });
  });

  it("asks from the month's first day when the missing days are unknown", () => {
    expect(missingDaysRequest(CLOSE_MONTH, { ...appleB(), coverage: null }, CLOSE_AS_OF)).toEqual({ kind: "ask", from: "2026-11-01" });
  });

  it("starts no earlier than the device's 88 days and gives up when none of the month's days is left", () => {
    // 3 December − 87 days = 7 September: a September gap is asked from there.
    expect(
      missingDaysRequest("2026-09", { ...appleB(), coverage: { daysSoFar: 30, daysWithData: 20, missingDays: ["2026-09-01", "2026-09-20"] } }, CLOSE_AS_OF),
    ).toEqual({ kind: "ask", from: "2026-09-07" });
    expect(missingDaysRequest("2026-08", { ...appleB(), coverage: null }, CLOSE_AS_OF)).toEqual({ kind: "tooOld", days: 88 });
    // A server pull goes 400 days back.
    const pull = closeSources().sources.find((source) => source.id === CLOSE_IDS.adaptyB)!;
    expect(missingDaysRequest("2026-08", { ...pull, coverage: null }, CLOSE_AS_OF)).toEqual({ kind: "ask", from: "2026-08-01" });
  });

  it("shows a re-read that already starts on that day or earlier instead of a second request", () => {
    const running = { from: "2026-11-20", doneDays: 3, totalDays: 14 };
    expect(missingDaysRequest(CLOSE_MONTH, { ...appleB(), resend: running }, CLOSE_AS_OF)).toEqual({ kind: "running", resend: running });
    const later = { from: "2026-11-27", doneDays: 0, totalDays: 7 };
    expect(missingDaysRequest(CLOSE_MONTH, { ...appleB(), resend: later }, CLOSE_AS_OF)).toEqual({ kind: "ask", from: "2026-11-26" });
  });

  it("offers nothing for a source that cannot read days again", () => {
    expect(missingDaysRequest(CLOSE_MONTH, { ...appleB(), displayStatus: "not_connected" }, CLOSE_AS_OF)).toEqual({ kind: "unavailable" });
    expect(missingDaysRequest(CLOSE_MONTH, { ...appleB(), mode: "manual" }, CLOSE_AS_OF)).toEqual({ kind: "unavailable" });
    expect(missingDaysRequest(CLOSE_MONTH, null, CLOSE_AS_OF)).toEqual({ kind: "unavailable" });
    expect(missingDaysRequest(CLOSE_MONTH, appleB(), null)).toEqual({ kind: "unavailable" });
  });
});

describe("Ay kapanışı › the saved summary", () => {
  it("reads every part of the summary the close saved", () => {
    const summary = readMonthCloseSummary(closedMonthClose().summary);
    expect(summary).toEqual({
      pnl: { incomeCents: "2630200.0000000", expenseCents: "1493700.0000000", profitCents: "1136500.0000000", previousProfitCents: "958000.0000000" },
      marketing: { spentCents: "717700.0000000", areaCount: 5, areasOver: 1 },
      verdicts: { profitable: 4, borderline: 1, losing: 1, early: 2 },
      subscribers: { start: 3180, end: 3412 },
    });
    expect(monthCloseSummaryEmpty(summary)).toBe(false);
  });

  it("leaves out a part with a missing or malformed value, never shows a wrong one", () => {
    const summary = readMonthCloseSummary({
      pnl: { incomeCents: "2630200.0000000", expenseCents: 14937, profitCents: "1136500.0000000" },
      marketing: { spentCents: "717700.0000000", areaCount: 2, areasOver: 3 },
      verdicts: { profitable: 4, borderline: 1, losing: -1, early: 2 },
      subscribers: { start: 3180 },
      other: "x",
    });
    expect(summary).toEqual({ marketing: { spentCents: "717700.0000000", areaCount: null, areasOver: null } });
    expect(readMonthCloseSummary(null)).toEqual({});
    expect(readMonthCloseSummary(["x"])).toEqual({});
    expect(monthCloseSummaryEmpty(readMonthCloseSummary({}))).toBe(true);
    expect(readMonthCloseSummary({ pnl: { incomeCents: "1", expenseCents: "2", profitCents: "-1" } }).pnl?.previousProfitCents).toBeNull();
  });

  it("words only the verdicts that have campaigns, in the verdict order", () => {
    expect(summaryVerdictCounts({ profitable: 0, borderline: 2, losing: 0, early: 1 })).toEqual([
      { verdict: "borderline", count: 2 },
      { verdict: "early", count: 1 },
    ]);
    expect(summaryVerdictCounts({ profitable: 0, borderline: 0, losing: 0, early: 0 })).toEqual([]);
  });
});

describe("Ay kapanışı › corrections that reached a closed month later", () => {
  it("reads the days from the next month's first day up to today, at most 92 days", () => {
    expect(laterAdjustmentsRange(CLOSE_MONTH, CLOSE_AS_OF)).toEqual({ from: "2026-12-01", to: "2026-12-04", truncated: false });
    expect(laterAdjustmentsRange("2026-06", CLOSE_AS_OF)).toEqual({ from: "2026-07-01", to: "2026-09-30", truncated: true });
    expect(laterAdjustmentsRange("2026-12", CLOSE_AS_OF)).toBeNull();
    // On the 1st the next month's first day is today.
    expect(laterAdjustmentsRange(CLOSE_MONTH, "2026-11-30")).toEqual({ from: "2026-12-01", to: "2026-12-01", truncated: false });
  });

  it("keeps the month's prior-period adjustments, oldest first, and sums their effect on profit", () => {
    const rows = laterAdjustments(laterCorrectionRows(), CLOSE_MONTH);
    expect(rows.map((row) => row.id)).toEqual([CLOSE_IDS.laterExpense, CLOSE_IDS.laterIncome]);
    // 5,00 $ more income, 12,00 $ more ad spend: profit −7,00 $.
    expect(laterAdjustmentsEffect(rows)).toBe("-700.0000000");
    expect(laterAdjustments([{ ...rows[0]!, voidedAt: "2026-12-02T10:00:00.000Z" }], CLOSE_MONTH)).toEqual([]);
  });
});

describe("Ay kapanışı › a closed month's correction in the entry dialog", () => {
  const body: BusinessEntryCreateBody = {
    day: "2026-11-30",
    direction: "expense",
    category: "servers",
    amount: "39.00",
    currency: "USD",
    certainty: "final",
    recurring: true,
  };

  it("starts on the month's last day and refuses a day of another month", () => {
    expect(adjustmentDefaultDay(CLOSE_MONTH)).toBe("2026-11-30");
    expect(adjustmentDayProblem("2026-11-12", CLOSE_MONTH)).toBeNull();
    expect(adjustmentDayProblem("2026-12-01", CLOSE_MONTH)).toBe("outside");
    expect(adjustmentDayProblem("2026-12-01", null)).toBeNull();
    expect(adjustmentDayProblem("bad", CLOSE_MONTH)).toBeNull();
  });

  it("sends adjustsMonth and never a monthly repeat; leaves a plain entry as it is", () => {
    expect(withAdjustsMonth(body, CLOSE_MONTH)).toEqual({ ...body, adjustsMonth: CLOSE_MONTH, recurring: false });
    const income: BusinessEntryCreateBody = { ...body, direction: "income", category: "in_app_ads", recurring: undefined };
    expect(withAdjustsMonth(income, CLOSE_MONTH)).toEqual({ ...income, adjustsMonth: CLOSE_MONTH });
    expect(withAdjustsMonth(body, null)).toBe(body);
  });

  it("reads the closed month of a refused day", () => {
    expect(closedMonthOfDay("2026-11-04")).toBe("2026-11");
    expect(closedMonthOfDay("")).toBeNull();
  });
});
