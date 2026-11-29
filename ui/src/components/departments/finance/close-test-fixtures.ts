/**
 * Fork (finance, phase 3): sample data for the Ay kapanışı UI tests. Names are made up ("Örnek uygulama A", "Örnek
 * sunucu"); the figures are the drafts' sample month (November 2026, closed in December, doc §12.5 "Month close").
 */
import type { BusinessLedgerEntryView, BusinessMonthClose, BusinessSourcesResponse } from "@paperclipai/shared";
import { ledgerEntry } from "./entries-test-fixtures";
import { sourceView } from "./finance-test-fixtures";

export const CLOSE_MONTH = "2026-11";
/** Viewed on 4 December: yesterday is 3 December, so November has ended and December runs. */
export const CLOSE_AS_OF = "2026-12-03";

export const CLOSE_IDS = {
  adaptyA: "2a000000-0000-4000-8000-0000000000a1",
  adaptyB: "2a000000-0000-4000-8000-0000000000b1",
  appleA: "2b000000-0000-4000-8000-0000000000a2",
  appleB: "2b000000-0000-4000-8000-0000000000b2",
  storeA: "2f000000-0000-4000-8000-0000000000a3",
  storeB: "2f000000-0000-4000-8000-0000000000b3",
  laterExpense: "5a000000-0000-4000-8000-0000000000c1",
  laterIncome: "5a000000-0000-4000-8000-0000000000c2",
  laterOtherMonth: "5a000000-0000-4000-8000-0000000000c3",
  replacement: "5a000000-0000-4000-8000-0000000000c4",
} as const;

/** The draft's open November: one device source two days short and one invoice waiting; the other two checks done. */
export function sampleMonthClose(overrides: Partial<BusinessMonthClose> = {}): BusinessMonthClose {
  return {
    month: CLOSE_MONTH,
    state: "open",
    ready: false,
    checklist: {
      sources: [
        { sourceId: CLOSE_IDS.adaptyA, name: "Adapty · Örnek uygulama A", daysWithData: 30, daysInMonth: 30, complete: true },
        { sourceId: CLOSE_IDS.adaptyB, name: "Adapty · Örnek uygulama B", daysWithData: 30, daysInMonth: 30, complete: true },
        { sourceId: CLOSE_IDS.appleA, name: "Apple Ads · Örnek uygulama A", daysWithData: 30, daysInMonth: 30, complete: true },
        { sourceId: CLOSE_IDS.appleB, name: "Apple Ads · Örnek uygulama B", daysWithData: 28, daysInMonth: 30, complete: false },
      ],
      invoices: [
        { recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", entered: true, dismissed: false, usdCents: "214000.0000000" },
        { recurringKey: "servers:ornek-bulut", vendor: "Örnek bulut", category: "servers", entered: true, dismissed: false, usdCents: "282000.0000000" },
        { recurringKey: "tools:ornek-arac", vendor: "Örnek araç", category: "tools", entered: false, dismissed: false, usdCents: null },
      ],
      storeReports: [
        { sourceId: CLOSE_IDS.storeA, name: "Örnek uygulama A", received: true, diffPercent: "0.8" },
        { sourceId: CLOSE_IDS.storeB, name: "Örnek uygulama B", received: true, diffPercent: "-0.3" },
      ],
      inAppAds: { final: true, estimatedCents: "113000.0000000", finalCents: "116200.0000000" },
    },
    diff: [
      { line: "profit", estimatedCents: "1120000.0000000", finalCents: "1136500.0000000", diffCents: "16500.0000000" },
      { line: "subscription_net", estimatedCents: "2498000.0000000", finalCents: "2514000.0000000", diffCents: "16000.0000000" },
      { line: "in_app_ads", estimatedCents: "113000.0000000", finalCents: "116200.0000000", diffCents: "3200.0000000" },
      { line: "ad_spend", estimatedCents: "642000.0000000", finalCents: "644700.0000000", diffCents: "2700.0000000" },
      { line: "other_expense_total", estimatedCents: "849000.0000000", finalCents: "849000.0000000", diffCents: "0.0000000" },
    ],
    summary: null,
    closedAt: null,
    closedByName: null,
    reopenedAt: null,
    // Decision 7 of the phase-3 integration: the server always sends both blockers. A source and an invoice are open.
    closeBlocker: "month_not_ready",
    reopenBlocker: null,
    ...overrides,
  };
}

/** Every check done: ready to close. */
export function readyMonthClose(overrides: Partial<BusinessMonthClose> = {}): BusinessMonthClose {
  const base = sampleMonthClose();
  return sampleMonthClose({
    ready: true,
    closeBlocker: null,
    checklist: {
      ...base.checklist,
      sources: base.checklist.sources.map((row) => ({ ...row, daysWithData: row.daysInMonth, complete: true })),
      invoices: base.checklist.invoices.map((row) =>
        row.entered ? row : { ...row, entered: true, usdCents: "39000.0000000" },
      ),
    },
    ...overrides,
  });
}

/** The draft's closed November with the summary saved by the close. */
export function closedMonthClose(overrides: Partial<BusinessMonthClose> = {}): BusinessMonthClose {
  return readyMonthClose({
    state: "closed",
    closedAt: "2026-12-02T09:15:00.000Z",
    closedByName: "Sahip",
    summary: {
      pnl: { incomeCents: "2630200.0000000", expenseCents: "1493700.0000000", profitCents: "1136500.0000000", previousProfitCents: "958000.0000000" },
      marketing: { spentCents: "717700.0000000", areaCount: 5, areasOver: 1 },
      verdicts: { profitable: 4, borderline: 1, losing: 1, early: 2 },
      subscribers: { start: 3180, end: 3412 },
    },
    ...overrides,
  });
}

/** `GET /sources?month=2026-11` seen on 4 December: the four sources, Apple Ads B two days short. */
export function closeSources(overrides: Partial<BusinessSourcesResponse> = {}): BusinessSourcesResponse {
  return {
    month: CLOSE_MONTH,
    asOfDay: CLOSE_AS_OF,
    financeTimeZone: "Europe/Istanbul",
    sources: [
      sourceView({ id: CLOSE_IDS.adaptyA, name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" }, {
        coverage: { daysSoFar: 30, daysWithData: 30, missingDays: [] },
      }),
      sourceView({ id: CLOSE_IDS.adaptyB, name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" }, {
        coverage: { daysSoFar: 30, daysWithData: 30, missingDays: [] },
      }),
      sourceView({ id: CLOSE_IDS.appleA, name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" }, {
        coverage: { daysSoFar: 30, daysWithData: 30, missingDays: [] },
      }),
      sourceView({ id: CLOSE_IDS.appleB, name: "Apple Ads · Örnek uygulama B", service: "apple_ads", mode: "device_push" }, {
        coverage: { daysSoFar: 30, daysWithData: 28, missingDays: ["2026-11-26", "2026-11-27"] },
      }),
    ],
    ...overrides,
  };
}

/** Correction rows booked on 1 December: two of November's prior-period adjustments, one of October's, a replacement. */
export function laterCorrectionRows(): BusinessLedgerEntryView[] {
  return [
    ledgerEntry({
      id: CLOSE_IDS.laterExpense,
      day: "2026-12-01",
      entryKind: "prior_period_adjustment",
      adjustsMonth: CLOSE_MONTH,
      amountCents: "1200.0000000",
      usdCents: "1200.0000000",
      certainty: "final",
      effectiveCertainty: "final",
      firstReceivedAt: "2026-12-01T02:10:00.000Z",
    }),
    ledgerEntry({
      id: CLOSE_IDS.laterIncome,
      day: "2026-12-01",
      direction: "income",
      category: "in_app_ads",
      pnlGroup: "in_app_ads",
      entryKind: "prior_period_adjustment",
      adjustsMonth: CLOSE_MONTH,
      area: null,
      campaign: null,
      country: null,
      source: null,
      writerKind: "user",
      enteredBy: { userId: "user-owner-1", name: "Sahip" },
      amountCents: "500.0000000",
      usdCents: "500.0000000",
      certainty: "final",
      effectiveCertainty: "final",
      firstReceivedAt: "2026-12-02T08:00:00.000Z",
    }),
    ledgerEntry({ id: CLOSE_IDS.laterOtherMonth, day: "2026-12-01", entryKind: "prior_period_adjustment", adjustsMonth: "2026-10" }),
    ledgerEntry({ id: CLOSE_IDS.replacement, day: "2026-12-02", entryKind: "replacement", adjustsMonth: null }),
  ];
}
