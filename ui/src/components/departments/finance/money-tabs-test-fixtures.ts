/**
 * Fork (finance, phase 2): sample data for the campaign and room "Para" tab tests. Names are made up ("Örnek uygulama
 * A/B", "Örnek kampanya …"); the figures follow the doc's sample month (November 2026, data through the 27th; §4.4–§4.9:
 * the campaign costs 70 $ by hand plus 160 $ and 180 $ of agent work against a 600 $ budget, its screens bring 3.260 $
 * over four days, the baseline is 285 $ a day). No real company, app or figure.
 */
import type { BusinessCampaignMoney, BusinessReturnsView, DecisionCenterItem, DepartmentSummary } from "@paperclipai/shared";
import { makeDecision, makeRoom } from "../rooms/test-fixtures";

export const CAMPAIGN_ITEM_ID = "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21";
export const ADAPTY_SOURCE_A = "a1d2c3b4-0000-4000-8000-00000000000a";
export const ADAPTY_SOURCE_B = "a1d2c3b4-0000-4000-8000-00000000000b";

export function campaignMoney(overrides: Partial<BusinessCampaignMoney> = {}): BusinessCampaignMoney {
  return {
    roadmapItemId: CAMPAIGN_ITEM_ID,
    title: "Örnek kampanya (Paperclip)",
    status: "live",
    startDate: "2026-11-24",
    targetDate: "2026-11-30",
    budget: {
      budgetId: "budget-campaign",
      amountCents: "60000.0000000",
      status: "approved",
      decidedAt: "2026-11-18T09:00:00.000Z",
      decidedByName: "Sahip",
      targetRatio: "3.0000",
    },
    cost: {
      manualCents: "7000.0000000",
      agentCents: "34000.0000000",
      totalCents: "41000.0000000",
      budgetUsePercent: "68",
      // The tasks linked to the campaign (the server always sends it); none is shared by the two agents here.
      taskCount: 15,
      lines: [
        { label: "Video araçları", cents: "7000.0000000", source: "manual", areaName: "Kreatif üretim", enteredByName: "Sahip" },
        { label: "Kreatif ajanları", cents: "16000.0000000", source: "agent", taskCount: 6 },
        { label: "Diğer ajan işleri", cents: "18000.0000000", source: "agent", taskCount: 9 },
      ],
    },
    revenue: {
      totalCents: "326000.0000000",
      daily: [
        { day: "2026-11-24", cents: "61000.0000000" },
        { day: "2026-11-25", cents: "118000.0000000" },
        { day: "2026-11-26", cents: "84000.0000000" },
        { day: "2026-11-27", cents: "63000.0000000" },
        { day: "2026-11-28", cents: null },
        { day: "2026-11-29", cents: null },
        { day: "2026-11-30", cents: null },
      ],
      baselinePerDayCents: "28500.0000000",
      extraCents: "212000.0000000",
    },
    byProduct: [
      { projectId: "project-b", name: "Örnek uygulama B", cents: "202000.0000000", sharePercent: "62" },
      { projectId: "project-a", name: "Örnek uygulama A", cents: "124000.0000000", sharePercent: "38" },
    ],
    verdict: { verdict: "early", ratio: "7.9512", extraRatio: "5.1707", paybackDay: 1, target: "3.0000" },
    screens: [{ id: "screen-1", sourceId: ADAPTY_SOURCE_A, filter: "placement_id", externalId: "bf_2026", label: "Kampanya ekranı" }],
    pendingDecisions: [],
    basis: "net",
    screenSources: [
      { sourceId: ADAPTY_SOURCE_A, name: "Adapty · Örnek uygulama A", projectId: "project-a" },
      { sourceId: ADAPTY_SOURCE_B, name: "Adapty · Örnek uygulama B", projectId: "project-b" },
    ],
    ...overrides,
  };
}

type ReturnRow = BusinessReturnsView["rows"][number];

export function returnRow(overrides: Partial<ReturnRow> & Pick<ReturnRow, "id" | "name">): ReturnRow {
  return {
    kind: "ad_campaign",
    projectIds: ["project-a"],
    areaId: "area-a",
    channel: "apple_ads",
    monthSpendCents: "0.0000000",
    paidSubscribers: null,
    costPerSubscriberCents: null,
    ratios: { d7: null, d30: null, d60: null },
    estimated: false,
    payback: { day: null, exact: null },
    verdict: "early",
    verdictFrom: null,
    brandSearch: false,
    decision: null,
    ageDays: 90,
    lifetimeSpendCents: "500000.0000000",
    ...overrides,
  };
}

/** The sample month's returns (§4.5): 3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken; the losing campaign's stop card is open. */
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
      { projectId: "project-a", name: "Örnek uygulama A", rowCount: 5 },
      { projectId: "project-b", name: "Örnek uygulama B", rowCount: 3 },
    ],
    totalPicture: {},
    rows: [
      returnRow({
        id: "camp-abd",
        name: "ABD genel arama",
        monthSpendCents: "124000.0000000",
        ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
        verdict: "losing",
        decision: { linkId: "link-stop", interactionId: "int-stop", state: "open" },
      }),
      returnRow({
        id: "camp-korfez",
        name: "Körfez ülkeleri",
        monthSpendCents: "162000.0000000",
        ratios: { d7: "0.4000", d30: "1.2200", d60: "1.7100" },
        payback: { day: 23, exact: "22.3846" },
        verdict: "profitable",
      }),
      returnRow({
        id: "camp-tr",
        name: "Türkiye",
        monthSpendCents: "94000.0000000",
        ratios: { d7: "0.2000", d30: "0.6000", d60: "0.9200" },
        verdict: "borderline",
      }),
      returnRow({
        id: "camp-korfez-b",
        name: "Körfez ülkeleri",
        projectIds: ["project-b"],
        areaId: "area-b",
        monthSpendCents: "93000.0000000",
        ratios: { d7: "0.1900", d30: null, d60: null },
        verdict: "early",
        verdictFrom: "2027-01-18",
        ageDays: 9,
      }),
      returnRow({
        id: "camp-marka",
        name: "Marka aramaları",
        monthSpendCents: "38000.0000000",
        ratios: { d7: "1.1000", d30: "2.5000", d60: "3.9000" },
        payback: { day: 7, exact: "6.3636" },
        verdict: "profitable",
        brandSearch: true,
      }),
      returnRow({
        id: CAMPAIGN_ITEM_ID,
        name: "Örnek kampanya (Paperclip)",
        kind: "paperclip_campaign",
        projectIds: ["project-a", "project-b"],
        areaId: null,
        channel: "paperclip",
        monthSpendCents: "41000.0000000",
        revenueCents: "326000.0000000",
        flatRatio: "7.9512",
        payback: { day: 1, exact: null },
        verdict: "early",
        ageDays: 4,
      }),
      returnRow({
        id: "area-mg",
        name: "Mağaza sayfası testi",
        kind: "non_ad",
        channel: "store_page",
        areaId: "area-mg",
        monthSpendCents: "12000.0000000",
        flatRatio: "1.3800",
        estimated: true,
        verdict: "early",
        ageDays: 12,
      }),
    ],
    sources: [
      { sourceId: "source-adapty-a", name: "Adapty · Örnek uygulama A", displayStatus: "connected", lastDataDay: "2026-11-27" },
      { sourceId: "source-apple-b", name: "Apple Ads · Örnek uygulama B", displayStatus: "late", lastDataDay: "2026-11-25" },
    ],
    ...overrides,
  };
}

export const marketingRoom: DepartmentSummary = makeRoom({
  id: "room-mkt",
  key: "pazarlama",
  name: "Pazarlama ve büyüme",
  categories: ["marketing", "pricing"],
  members: [
    { userId: "decider-1", name: "Karar veren 1", role: "decider" },
    { userId: "decider-2", name: "Karar veren 2", role: "decider" },
  ],
});

/** The open stop card (routed to the marketing room) and the open budget cards of the sample month's areas. */
export function moneyDecisionItems(): DecisionCenterItem[] {
  return [
    makeDecision({
      subjectId: "int-stop",
      category: "marketing",
      department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama ve büyüme", color: null },
      card: {
        question: "Örnek uygulama A · ABD genel arama reklamı durdurulsun mu?",
        what: "Kampanya reklam panelinde durdurulur.",
        why: "60 günde her 1 $ 0,58 $ getiriyor.",
        ifYes: "Kampanya durur.",
        ifNo: "Yayında kalır.",
      },
      deciders: [
        { userId: "decider-1", name: "Karar veren 1" },
        { userId: "decider-2", name: "Karar veren 2" },
      ],
      viewerCanAnswer: true,
    }),
    makeDecision({
      subjectId: "int-a-req",
      category: "budget",
      department: null,
      card: { question: "Apple Ads · Örnek uygulama A Aralık bütçesi 4.500 $'dan 6.000 $'a çıksın mı?", what: "", why: "", ifYes: "", ifNo: "" },
      viewerCanAnswer: true,
    }),
    makeDecision({
      subjectId: "int-b-over",
      category: "budget",
      department: null,
      card: { question: "Apple Ads · Örnek uygulama B bütçesi ay bitmeden dolacak: 157 $ ek verilsin mi?", what: "", why: "", ifYes: "", ifNo: "" },
      viewerCanAnswer: true,
    }),
    // A marketing card that is not a finance card: never listed on the money tab.
    makeDecision({
      subjectId: "int-other",
      category: "marketing",
      department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama ve büyüme", color: null },
      card: { question: "Black Friday bildirimi gitsin mi?", what: "", why: "", ifYes: "", ifNo: "" },
      viewerCanAnswer: true,
    }),
  ];
}
