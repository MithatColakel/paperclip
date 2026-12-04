/**
 * Fork (finance, phase 2): sample data for the Getiri tests, in the server's shapes (`GET /returns`,
 * `GET /returns/campaigns/:id`, `GET /campaigns`, `GET /areas`). The figures are the doc's sample month (§4.4–§4.7,
 * November 2026 with data through the 27th): drafts' samples, never a real company's figures. Products are "Örnek
 * uygulama A/B"; the campaign names are the doc's generic test names.
 */
import type {
  BusinessArea,
  BusinessCampaignListItem,
  BusinessFinanceAccess,
  BusinessFunnelStep,
  BusinessReturnDetail,
  BusinessReturnsView,
  BusinessTotalPicture,
} from "@paperclipai/shared";
import { financeAccess } from "./finance-test-fixtures";
import type { ReturnsRow } from "./returns-model";

export const RETURNS_MONTH = "2026-11";
export const RETURNS_AS_OF = "2026-11-27";

/** An owner who sees Getiri: the returns feature on and the tab allowed. */
export function returnsAccess(overrides: Partial<BusinessFinanceAccess> = {}): BusinessFinanceAccess {
  const base = financeAccess();
  return financeAccess({
    tabs: ["overview", "budget", "returns", "entries", "sources", "settings"],
    features: { ...base.features, returns: true },
    counts: { areasOver: 0, sourcesNeedingAttention: 0, openStopCards: 1 },
    ...overrides,
  });
}

/** A marketing decider of the same company: Bütçe and Getiri, no owner pages. */
export const RETURNS_DECIDER_ACCESS: BusinessFinanceAccess = returnsAccess({
  role: "marketing_decider",
  tabs: ["budget", "returns"],
  can: { setBudget: false, requestBudget: true, draftBudget: true, mapCampaigns: true, openOverrunCard: false, openStopCard: true },
  counts: { areasOver: 0, sourcesNeedingAttention: 0, openStopCards: 1 },
});

/** Whole dollars as a cents string ("1240" $ → "124000.0000000"); amounts with cents are written as strings. */
const usd = (dollars: number) => `${Math.round(dollars) * 100}.0000000`;

export function returnsRow(overrides: Partial<ReturnsRow> & Pick<ReturnsRow, "id" | "name">): ReturnsRow {
  return {
    kind: "ad_campaign",
    projectIds: ["project-a"],
    areaId: "area-apple-a",
    channel: "apple_ads",
    monthSpendCents: usd(100),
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
    lifetimeSpendCents: usd(1000),
    ...overrides,
  };
}

function picture(input: {
  ad: [number, number];
  organic: [number, number];
  marketing: number;
  adSpend: number;
  ratio: string;
  adRatio: string;
  adShare: string;
  organicShare: string;
}): BusinessTotalPicture {
  const newIncome = input.ad[1] + input.organic[1];
  return {
    ad: { subscribers: input.ad[0], incomeCents: usd(input.ad[1]) },
    organic: { subscribers: input.organic[0], incomeCents: usd(input.organic[1]) },
    unknown: { subscribers: 0, incomeCents: usd(0) },
    newIncomeCents: usd(newIncome),
    newSubscribers: input.ad[0] + input.organic[0],
    marketingSpendCents: usd(input.marketing),
    adSpendCents: usd(input.adSpend),
    ratio: input.ratio,
    adRatio: input.adRatio,
    adSharePercent: input.adShare,
    organicSharePercent: input.organicShare,
    unknownSharePercent: "0",
    monthOpen: true,
  };
}

/** The eight rows of the sample month in the server's order: the open decision first, ads by spend, then the rest. */
export function sampleReturnsRows(): ReturnsRow[] {
  return [
    returnsRow({
      id: "camp-abd",
      name: "ABD genel arama",
      monthSpendCents: usd(1240),
      paidSubscribers: 37,
      costPerSubscriberCents: "3351.0000000",
      ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
      verdict: "losing",
      decision: { linkId: "link-stop-1", interactionId: "int-stop-1", state: "open" },
      lifetimeSpendCents: usd(4000),
    }),
    returnsRow({
      id: "camp-gulf-a",
      name: "Körfez ülkeleri",
      monthSpendCents: usd(1620),
      paidSubscribers: 142,
      costPerSubscriberCents: "1141.0000000",
      // Owner 2026-12-04: the month's installs (Apple's total) and the CPI, 1.620 $ ÷ 1.200 = 1,35 $.
      monthInstalls: 1200,
      costPerInstallCents: "135.0000000",
      ratios: { d7: "0.3800", d30: "1.2200", d60: "1.7100" },
      payback: { day: 23, exact: "22.38" },
      verdict: "profitable",
      ageDays: 120,
      lifetimeSpendCents: usd(6000),
    }),
    returnsRow({
      id: "camp-uk",
      name: "Birleşik Krallık",
      projectIds: ["project-b"],
      areaId: "area-apple-b",
      monthSpendCents: usd(1310),
      paidSubscribers: 97,
      costPerSubscriberCents: "1351.0000000",
      ratios: { d7: "0.3500", d30: "1.1100", d60: "1.4800" },
      payback: { day: 26, exact: "25.29" },
      verdict: "profitable",
      lifetimeSpendCents: usd(5000),
    }),
    returnsRow({
      id: "camp-tr",
      name: "Türkiye",
      monthSpendCents: usd(940),
      paidSubscribers: 88,
      costPerSubscriberCents: "1068.0000000",
      ratios: { d7: "0.2600", d30: "0.7400", d60: "0.9200" },
      verdict: "borderline",
      lifetimeSpendCents: usd(3000),
    }),
    returnsRow({
      id: "camp-gulf-b",
      name: "Körfez ülkeleri",
      projectIds: ["project-b"],
      areaId: "area-apple-b",
      monthSpendCents: usd(930),
      paidSubscribers: 21,
      costPerSubscriberCents: "4429.0000000",
      ratios: { d7: "0.1900", d30: null, d60: null },
      verdict: "early",
      verdictFrom: "2027-01-18",
      ageDays: 9,
      lifetimeSpendCents: usd(930),
    }),
    returnsRow({
      id: "camp-brand",
      name: "Marka aramaları",
      monthSpendCents: usd(380),
      paidSubscribers: 61,
      costPerSubscriberCents: "623.0000000",
      ratios: { d7: "1.1000", d30: "3.0000", d60: "3.9000" },
      payback: { day: 7, exact: "6.36" },
      verdict: "profitable",
      brandSearch: true,
      lifetimeSpendCents: usd(2000),
    }),
    returnsRow({
      id: "roadmap-bf",
      name: "Black Friday 2026",
      kind: "paperclip_campaign",
      projectIds: ["project-a", "project-b"],
      areaId: null,
      channel: "paperclip",
      monthSpendCents: usd(410),
      revenueCents: usd(3260),
      flatRatio: "7.9512",
      payback: { day: 1, exact: null },
      verdict: "early",
      verdictFrom: "2027-01-23",
      ageDays: 4,
      lifetimeSpendCents: usd(410),
    }),
    returnsRow({
      id: "area-store-a",
      name: "Mağaza sayfası testi",
      kind: "non_ad",
      areaId: "area-store-a",
      channel: "store_page",
      monthSpendCents: usd(120),
      flatRatio: "1.3782",
      estimated: true,
      verdict: "early",
      verdictFrom: "2027-01-15",
      ageDays: 12,
      lifetimeSpendCents: usd(120),
    }),
  ];
}

export function sampleReturnsView(overrides: Partial<BusinessReturnsView> = {}): BusinessReturnsView {
  return {
    month: RETURNS_MONTH,
    asOfDay: RETURNS_AS_OF,
    basis: "net",
    rule: { verdictDays: 60, profitableMin: "1.0000", borderlineMin: "0.8000", earlyAgeDays: 30, earlySpendMinCents: usd(200) },
    summary: {
      adSpendCents: usd(6420),
      adCampaignCount: 6,
      adReturn30: "1.0500",
      lossSpendCents: usd(1240),
      verdictCounts: { profitable: 3, borderline: 1, losing: 1, early: 3 },
    },
    products: [
      { projectId: "project-a", name: "Örnek uygulama A", rowCount: 6 },
      { projectId: "project-b", name: "Örnek uygulama B", rowCount: 3 },
    ],
    totalPicture: {
      all: picture({ ad: [446, 3980], organic: [594, 5260], marketing: 7150, adSpend: 6420, ratio: "1.2923", adRatio: "0.6199", adShare: "43", organicShare: "57" }),
      "project-a": picture({ ad: [328, 2890], organic: [402, 3560], marketing: 4680, adSpend: 4180, ratio: "1.3782", adRatio: "0.6914", adShare: "45", organicShare: "55" }),
      "project-b": picture({ ad: [118, 1090], organic: [192, 1700], marketing: 2470, adSpend: 2240, ratio: "1.1296", adRatio: "0.4866", adShare: "38", organicShare: "62" }),
    },
    rows: sampleReturnsRows(),
    sources: [
      { sourceId: "src-adapty-a", name: "Adapty · Örnek uygulama A", displayStatus: "connected", lastDataDay: RETURNS_AS_OF },
      { sourceId: "src-apple-b", name: "Apple Ads · Örnek uygulama B", displayStatus: "late", lastDataDay: "2026-11-25" },
    ],
    ...overrides,
  };
}

function step(input: Partial<BusinessFunnelStep> & Pick<BusinessFunnelStep, "step">): BusinessFunnelStep {
  return { count: null, ratePercent: null, costCents: null, weak: false, pending: false, ...input };
}

const curve = (values: Array<string | null>, spend: number) =>
  [7, 14, 21, 30, 45, 60].map((ageDays, index) => ({
    ageDays,
    ratio: values[index] ?? null,
    basisSpendCents: values[index] === null ? usd(0) : usd(spend),
  }));

/** `GET /returns/campaigns/:id` for the sample's ad campaigns (the funnel's weak steps follow §4.7's sample). */
export function sampleReturnDetail(rowId: string): BusinessReturnDetail {
  const row = sampleReturnsRows().find((entry) => entry.id === rowId) ?? sampleReturnsRows()[0]!;
  const base = {
    month: RETURNS_MONTH,
    asOfDay: RETURNS_AS_OF,
    row,
    incomplete: false,
    payback: row.payback,
    links: { areaId: row.areaId, roadmapItemId: null },
    freshness: { lastDataDay: RETURNS_AS_OF, late: false },
    money: null,
  };
  if (rowId === "camp-abd") {
    return {
      ...base,
      curve: curve(["0.1400", "0.2500", "0.3400", "0.4200", "0.5100", "0.5800"], 3000),
      funnel: [
        step({ step: "tap", count: 590, costCents: "210.1694915", weak: true }),
        step({ step: "download", count: 270, ratePercent: "45.7627", costCents: "459.2592593", weak: true }),
        step({ step: "trial", count: 150, ratePercent: "55.5556", costCents: "826.6666667" }),
        step({ step: "paid", count: 37, ratePercent: "24.6667", costCents: "3351.3513514" }),
      ],
      countries: [{ country: "US", spendCents: usd(1240), taps: 590, installs: 270, paidSubscribers: null, ratio60: null, verdict: null }],
    };
  }
  if (rowId === "camp-tr") {
    return {
      ...base,
      curve: curve(["0.2600", "0.4500", "0.6100", "0.7400", "0.8500", "0.9200"], 2500),
      incomplete: true,
      funnel: [
        step({ step: "tap", count: 3130, costCents: "30.0319489" }),
        step({ step: "download", count: 1720, ratePercent: "54.9521", costCents: "54.6511628" }),
        step({ step: "trial", count: 640, ratePercent: "37.2093", costCents: "146.8750000", weak: true }),
        step({ step: "paid", count: 88, ratePercent: "13.7500", costCents: "1068.1818182", weak: true }),
      ],
      countries: [{ country: "TR", spendCents: usd(940), taps: 3130, installs: 1720, paidSubscribers: null, ratio60: null, verdict: null }],
    };
  }
  if (rowId === "camp-gulf-b") {
    return {
      ...base,
      curve: curve(["0.1900", null, null, null, null, null], 400),
      freshness: { lastDataDay: "2026-11-25", late: true },
      funnel: [
        step({ step: "tap", count: 1240, costCents: "75.0000000" }),
        step({ step: "download", count: 690, ratePercent: "55.6452", costCents: "134.7826087" }),
        step({ step: "trial", count: 330, ratePercent: "47.8261", costCents: "281.8181818" }),
        step({ step: "paid", count: 21, pending: true }),
      ],
      countries: [
        { country: "AE", spendCents: usd(510), taps: 700, installs: 390, paidSubscribers: null, ratio60: null, verdict: null },
        { country: "SA", spendCents: usd(420), taps: 540, installs: 300, paidSubscribers: null, ratio60: null, verdict: null },
      ],
    };
  }
  if (rowId === "camp-gulf-a") {
    return {
      ...base,
      curve: curve(["0.3800", "0.7100", "0.9600", "1.2200", "1.4900", "1.7100"], 4000),
      funnel: [
        step({ step: "tap", count: 2310, costCents: "70.1298701" }),
        step({ step: "download", count: 1290, ratePercent: "55.8442", costCents: "125.5813953" }),
        step({ step: "trial", count: 610, ratePercent: "47.2868", costCents: "265.5737705" }),
        step({ step: "paid", count: 142, ratePercent: "23.2787", costCents: "1140.8450704" }),
      ],
      countries: [
        { country: "AE", spendCents: usd(760), taps: 1080, installs: 600, paidSubscribers: 71, ratio60: "1.9200", verdict: "profitable" },
        { country: "KW", spendCents: usd(420), taps: 610, installs: 340, paidSubscribers: 38, ratio60: "1.7400", verdict: "profitable" },
        { country: "SA", spendCents: usd(440), taps: 620, installs: 350, paidSubscribers: 33, ratio60: "1.3100", verdict: "profitable" },
      ],
    };
  }
  // Marka aramaları and any other ad row: a strong funnel, no weak step.
  return {
    ...base,
    curve: curve(["1.1000", "1.8500", "2.4500", "3.0000", "3.5000", "3.9000"], 1500),
    funnel: [
      step({ step: "tap", count: 540, costCents: "70.3703704" }),
      step({ step: "download", count: 410, ratePercent: "75.9259", costCents: "92.6829268" }),
      step({ step: "trial", count: 230, ratePercent: "56.0976", costCents: "165.2173913" }),
      step({ step: "paid", count: 61, ratePercent: "26.5217", costCents: "622.9508197" }),
    ],
    countries: [{ country: "US", spendCents: usd(380), taps: 540, installs: 410, paidSubscribers: null, ratio60: null, verdict: null }],
  };
}

export function campaignListItem(overrides: Partial<BusinessCampaignListItem> & Pick<BusinessCampaignListItem, "id" | "name">): BusinessCampaignListItem {
  return {
    kind: "ad_campaign",
    externalId: `15000000${overrides.id.length}`,
    channel: "apple_ads",
    projectId: "project-a",
    areaId: null,
    resolvedAreaId: "area-apple-a",
    roadmapItemId: null,
    brandSearch: false,
    attributionKey: null,
    countries: ["US"],
    firstSeenDay: "2026-08-01",
    lastSeenDay: RETURNS_AS_OF,
    monthSpendCents: usd(100),
    ...overrides,
  };
}

/** `GET /campaigns`: the sample's ad campaigns plus one whose spend reaches no area ("Alana bağlı değil"). */
export function sampleCampaigns(): BusinessCampaignListItem[] {
  return [
    campaignListItem({ id: "camp-abd", name: "ABD genel arama", externalId: "1500000001", monthSpendCents: usd(1240) }),
    campaignListItem({ id: "camp-brand", name: "Marka aramaları", externalId: "1500000002", brandSearch: true, areaId: "area-apple-a", monthSpendCents: usd(380) }),
    campaignListItem({ id: "camp-tr", name: "Türkiye", externalId: "1500000003", monthSpendCents: usd(940) }),
    campaignListItem({
      id: "camp-new",
      name: "Yeni kampanya",
      externalId: "1500000009",
      projectId: "project-c",
      resolvedAreaId: null,
      countries: ["DE"],
      firstSeenDay: "2026-11-20",
      monthSpendCents: usd(55),
    }),
  ];
}

export function returnsArea(overrides: Partial<BusinessArea> & Pick<BusinessArea, "id" | "name">): BusinessArea {
  return {
    key: overrides.id,
    channel: "apple_ads",
    projectId: "project-a",
    projectName: "Örnek uygulama A",
    departmentId: null,
    returnMeasure: "campaign",
    returnTargetRatio: null,
    status: "active",
    sortOrder: 0,
    archivedAt: null,
    currentPlan: null,
    ...overrides,
  };
}

/** `GET /areas`: two Apple Ads areas, a store page area and creative production. */
export function sampleReturnAreas(): BusinessArea[] {
  return [
    returnsArea({ id: "area-apple-a", name: "Apple Ads · Örnek uygulama A" }),
    returnsArea({ id: "area-apple-b", name: "Apple Ads · Örnek uygulama B", projectId: "project-b", projectName: "Örnek uygulama B", sortOrder: 1 }),
    returnsArea({ id: "area-store-a", name: "Mağaza sayfası", channel: "store_page", returnMeasure: "total_method", sortOrder: 2 }),
    returnsArea({ id: "area-creative", name: "Kreatif üretim", channel: "creative", projectId: null, projectName: null, returnMeasure: "not_measured", sortOrder: 3 }),
  ];
}
