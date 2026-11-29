/**
 * Fork (finance, phase 2): sample data for the tests of Bütçe's history table, the stop card's money block, Ayarlar's
 * verdict counts and the phone's Getiri block. Names are made up ("Örnek uygulama A", "Örnek kampanya 1"); the month is
 * the drafts' sample month (November 2026, data through the 27th) and the figures follow the doc's sample (§4.5, §4.8),
 * never real ones.
 */
import type { BusinessBudgetsView, BusinessDecisionMoneyBlock, BusinessReturnsView } from "@paperclipai/shared";

export type HistoryRow = BusinessBudgetsView["history"][number];

export function historyRow(overrides: Partial<HistoryRow> & Pick<HistoryRow, "budgetId" | "month" | "result">): HistoryRow {
  return {
    areaId: "area-a",
    areaName: "Apple Ads · Örnek uygulama A",
    previousAmountCents: "300000.0000000",
    amountCents: "350000.0000000",
    decidedAt: "2026-07-29T09:00:00.000Z",
    decidedByName: "Örnek sahip",
    expected: { newSubscribersPerMonth: 250, ratio60Min: "1.2000" },
    actual: { spentCents: "350000.0000000", newSubscribers: 271, ratio60: "1.3600" },
    ...overrides,
  };
}

/** The doc's sample (§4.8): A August met, B August partly met, A October and Kreatif running, İçerik not started. */
export function sampleHistory(): HistoryRow[] {
  return [
    historyRow({
      budgetId: "budget-ic",
      month: "2026-11",
      result: "not_started",
      areaId: "area-ic",
      areaName: "İçerik ve influencer",
      previousAmountCents: null,
      amountCents: "100000.0000000",
      decidedAt: "2026-10-30T09:00:00.000Z",
      expected: { newSubscribersPerMonth: 120 },
      actual: { spentCents: "0.0000000", newSubscribers: null, ratio60: null },
    }),
    historyRow({
      budgetId: "budget-a-oct",
      month: "2026-10",
      result: "running",
      previousAmountCents: "350000.0000000",
      amountCents: "450000.0000000",
      decidedAt: "2026-09-29T09:00:00.000Z",
      expected: { newSubscribersPerMonth: 320, ratio60Min: "1.2000" },
      actual: { spentCents: "450000.0000000", newSubscribers: 334, ratio60: null },
      finalOn: "2026-12-30",
    }),
    historyRow({ budgetId: "budget-a-aug", month: "2026-08", result: "met" }),
    historyRow({
      budgetId: "budget-b-aug",
      month: "2026-08",
      result: "partial",
      areaId: "area-b",
      areaName: "Apple Ads · Örnek uygulama B",
      previousAmountCents: "200000.0000000",
      amountCents: "250000.0000000",
      decidedAt: "2026-07-29T10:00:00.000Z",
      expected: { newSubscribersPerMonth: 130, ratio60Min: "1.1000" },
      actual: { spentCents: "250000.0000000", newSubscribers: 109, ratio60: "1.0200" },
    }),
    historyRow({
      budgetId: "budget-kr",
      month: "2026-11",
      result: "running",
      areaId: "area-kr",
      areaName: "Kreatif üretim",
      previousAmountCents: "50000.0000000",
      amountCents: "80000.0000000",
      decidedAt: "2026-10-30T10:00:00.000Z",
      decidedByName: null,
      expected: {},
      actual: { spentCents: "61000.0000000", newSubscribers: null, ratio60: null },
    }),
  ];
}

/** The stop card of the sample's losing campaign (§4.5: 60-day return 0,58 $ against a 1,00 $ target). */
export function stopBlock(overrides: Partial<NonNullable<BusinessDecisionMoneyBlock["stop"]>> = {}, state: BusinessDecisionMoneyBlock["state"] = "open"): BusinessDecisionMoneyBlock {
  return {
    linkId: "link-stop",
    kind: "campaign_stop",
    state,
    openedBy: { actorType: "agent", name: "Örnek ajan" },
    stop: {
      campaignName: "Örnek kampanya 2",
      productName: "Örnek uygulama A",
      month: "2026-11",
      monthSpendCents: "124000.0000000",
      paidSubscribers: 37,
      costPerSubscriberCents: "3351.0000000",
      otherCampaignsCostPerSubscriber: [
        { name: "Örnek kampanya 1", costPerSubscriberCents: "1141.0000000" },
        { name: "Örnek kampanya 4", costPerSubscriberCents: "623.0000000" },
        { name: "Örnek kampanya 5", costPerSubscriberCents: null },
      ],
      ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
      target: "1.0000",
      verdict: "losing",
      ...overrides,
    },
  };
}

type ReturnsRow = BusinessReturnsView["rows"][number];

export function returnsRow(overrides: Partial<ReturnsRow> & Pick<ReturnsRow, "id" | "name" | "verdict">): ReturnsRow {
  return {
    kind: "ad_campaign",
    projectIds: ["project-a"],
    areaId: "area-a",
    channel: "apple_ads",
    monthSpendCents: "100000.0000000",
    paidSubscribers: 40,
    costPerSubscriberCents: "2500.0000000",
    ratios: { d7: "0.3000", d30: "0.8000", d60: "1.1000" },
    estimated: false,
    payback: { day: null, exact: null },
    verdictFrom: null,
    brandSearch: false,
    decision: null,
    ageDays: 90,
    lifetimeSpendCents: "300000.0000000",
    ...overrides,
  };
}

/** November's returns: the sample's counts (3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken) and an open stop card. */
export function sampleReturnsView(overrides: Partial<BusinessReturnsView> = {}): BusinessReturnsView {
  return {
    month: "2026-11",
    asOfDay: "2026-11-27",
    basis: "net",
    rule: { verdictDays: 60, profitableMin: "1.0000", borderlineMin: "0.8000", earlyAgeDays: 30, earlySpendMinCents: "20000.0000000" },
    summary: {
      adSpendCents: "642000.0000000",
      adCampaignCount: 6,
      adReturn30: "1.0500",
      lossSpendCents: "124000.0000000",
      verdictCounts: { profitable: 3, borderline: 1, losing: 1, early: 3 },
    },
    products: [
      { projectId: "project-a", name: "Örnek uygulama A", rowCount: 4 },
      { projectId: "project-b", name: "Örnek uygulama B", rowCount: 3 },
    ],
    totalPicture: {},
    rows: [
      returnsRow({ id: "camp-1", name: "Örnek kampanya 1", verdict: "profitable", monthSpendCents: "162000.0000000", ratios: { d7: "0.3800", d30: "1.2200", d60: "1.7100" } }),
      returnsRow({
        id: "camp-2",
        name: "Örnek kampanya 2",
        verdict: "losing",
        monthSpendCents: "124000.0000000",
        ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
        decision: { linkId: "link-stop", interactionId: "int-stop", state: "open" },
      }),
      returnsRow({ id: "camp-3", name: "Örnek kampanya 3", verdict: "borderline", monthSpendCents: "94000.0000000", ratios: { d7: "0.2000", d30: "0.6000", d60: "0.9200" } }),
      returnsRow({
        id: "camp-6",
        name: "Örnek kampanya 6",
        verdict: "early",
        projectIds: ["project-b"],
        monthSpendCents: "93000.0000000",
        ratios: { d7: null, d30: null, d60: null },
        ageDays: 9,
        verdictFrom: "2027-01-18",
      }),
      returnsRow({ id: "camp-7", name: "Örnek kampanya 7", verdict: "early", monthSpendCents: "12000.0000000", ageDays: 4, verdictFrom: null }),
    ],
    sources: [],
    ...overrides,
  };
}
