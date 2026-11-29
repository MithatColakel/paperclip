/**
 * Fork (finance): sample ledger rows for the Kayıtlar UI tests. Names are made up ("Örnek uygulama A", "Örnek
 * sunucu"), amounts are invented, and the month is the drafts' sample month (November 2026, data through the 27th).
 */
import type {
  BusinessArea,
  BusinessLedgerEntryDetail,
  BusinessLedgerEntryView,
} from "@paperclipai/shared";

export const IDS = {
  projectA: "0a000000-0000-4000-8000-00000000000a",
  projectB: "0b000000-0000-4000-8000-00000000000b",
  areaAppleA: "1a000000-0000-4000-8000-00000000001a",
  areaCreative: "1c000000-0000-4000-8000-00000000001c",
  areaOld: "1d000000-0000-4000-8000-00000000001d",
  sourceAdapty: "2a000000-0000-4000-8000-00000000002a",
  sourceApple: "2b000000-0000-4000-8000-00000000002b",
  sourceManualExpenses: "2c000000-0000-4000-8000-00000000002c",
  sourceManualIncome: "2d000000-0000-4000-8000-00000000002d",
  sourceInternal: "2e000000-0000-4000-8000-00000000002e",
  campaign: "3a000000-0000-4000-8000-00000000003a",
  roadmapItem: "4a000000-0000-4000-8000-00000000004a",
  entryApple: "5a000000-0000-4000-8000-00000000005a",
  entryAdapty: "5b000000-0000-4000-8000-00000000005b",
  entryServer: "5c000000-0000-4000-8000-00000000005c",
  entryRefund: "5d000000-0000-4000-8000-00000000005d",
  entryVoided: "5e000000-0000-4000-8000-00000000005e",
  entryReplacement: "5f000000-0000-4000-8000-00000000005f",
  entryEuro: "6a000000-0000-4000-8000-00000000006a",
  asset: "7a000000-0000-4000-8000-00000000007a",
  user: "user-owner-1",
} as const;

export function ledgerEntry(overrides: Partial<BusinessLedgerEntryView> = {}): BusinessLedgerEntryView {
  return {
    id: IDS.entryApple,
    day: "2026-11-26",
    direction: "expense",
    category: "ad_spend",
    pnlGroup: "marketing",
    entryKind: "source",
    area: { id: IDS.areaAppleA, name: "Apple Ads · Örnek uygulama A" },
    project: { id: IDS.projectA, name: "Örnek uygulama A" },
    roadmapItem: null,
    campaign: { id: IDS.campaign, name: "Körfez ülkeleri" },
    country: "AE",
    subscriptionKind: null,
    acquisition: null,
    source: { id: IDS.sourceApple, name: "Apple Ads · Örnek uygulama A", mode: "device_push" },
    amountCents: "3820.0000000",
    currency: "USD",
    fxRate: "1",
    fxEstimated: false,
    usdCents: "3820.0000000",
    certainty: "estimated",
    effectiveCertainty: "estimated",
    vendor: null,
    note: null,
    attachment: null,
    recurring: false,
    enteredBy: null,
    writerKind: "device",
    revision: 1,
    firstReceivedAt: "2026-11-26T02:10:00.000Z",
    voidedAt: null,
    voidReason: null,
    replacesEntryId: null,
    replacedByEntryId: null,
    adjustsMonth: null,
    ...overrides,
  };
}

/** A manual server invoice typed by the owner, estimated and recurring. */
export function manualServerEntry(overrides: Partial<BusinessLedgerEntryView> = {}): BusinessLedgerEntryView {
  return ledgerEntry({
    id: IDS.entryServer,
    day: "2026-11-25",
    category: "servers",
    pnlGroup: "servers",
    entryKind: "manual",
    area: null,
    project: null,
    campaign: null,
    country: null,
    source: null,
    amountCents: "41200.0000000",
    usdCents: "41200.0000000",
    vendor: "Örnek sunucu",
    note: "Kasım sunucu ücreti",
    recurring: true,
    enteredBy: { userId: IDS.user, name: "Sahip" },
    writerKind: "user",
    firstReceivedAt: "2026-11-25T07:14:00.000Z",
    ...overrides,
  });
}

/** Adapty's customers-paid row for one country. */
export function adaptyEntry(overrides: Partial<BusinessLedgerEntryView> = {}): BusinessLedgerEntryView {
  return ledgerEntry({
    id: IDS.entryAdapty,
    day: "2026-11-27",
    direction: "income",
    category: "customers_paid",
    pnlGroup: "subscription",
    area: null,
    campaign: null,
    country: "DE",
    subscriptionKind: "new",
    acquisition: "ad",
    source: { id: IDS.sourceAdapty, name: "Adapty · Örnek uygulama A", mode: "server_pull" },
    amountCents: "21270.0000000",
    usdCents: "21270.0000000",
    writerKind: "pull",
    firstReceivedAt: "2026-11-28T04:02:00.000Z",
    ...overrides,
  });
}

/** The virtual AI-cost row of one day (H8). */
export function agentCostEntry(day = "2026-11-26", usdCents = "5830.0000000"): BusinessLedgerEntryView {
  return ledgerEntry({
    id: `agent-cost:${day}`,
    day,
    category: null,
    pnlGroup: "ai_agents",
    entryKind: null,
    area: null,
    project: null,
    campaign: null,
    country: null,
    source: { id: null, name: "Paperclip (otomatik)", mode: "internal" },
    amountCents: usdCents,
    usdCents,
    certainty: "final",
    effectiveCertainty: "final",
    writerKind: "system",
    firstReceivedAt: `${day}T00:00:00.000Z`,
    virtual: true,
  });
}

export function ledgerDetail(
  entry: BusinessLedgerEntryView,
  overrides: Partial<Omit<BusinessLedgerEntryDetail, keyof BusinessLedgerEntryView>> = {},
): BusinessLedgerEntryDetail {
  return {
    ...entry,
    history: [],
    replacementChain: [],
    links: { areaBudget: null, pnlLine: { group: entry.pnlGroup, label: "", monthCents: "642000.0000000" } },
    ...overrides,
  };
}

export function businessArea(overrides: Partial<BusinessArea> = {}): BusinessArea {
  return {
    id: IDS.areaAppleA,
    key: "apple-ads-ornek-uygulama-a",
    name: "Apple Ads · Örnek uygulama A",
    channel: "apple_ads",
    projectId: IDS.projectA,
    projectName: "Örnek uygulama A",
    departmentId: null,
    returnMeasure: "campaign",
    returnTargetRatio: null,
    status: "active",
    sortOrder: 0,
    archivedAt: null,
    currentPlan: { amountCents: "450000.0000000", carriedOverFrom: null },
    ...overrides,
  };
}

export function sampleAreas(): BusinessArea[] {
  return [
    businessArea(),
    businessArea({
      id: IDS.areaCreative,
      key: "kreatif-uretim",
      name: "Kreatif üretim",
      channel: "creative",
      projectId: null,
      projectName: null,
      returnMeasure: "not_measured",
      sortOrder: 1,
      currentPlan: { amountCents: "80000.0000000", carriedOverFrom: "2026-10" },
    }),
    businessArea({
      id: IDS.areaOld,
      key: "eski-alan",
      name: "Eski alan",
      channel: "apple_ads",
      status: "archived",
      archivedAt: "2026-09-01T00:00:00.000Z",
      sortOrder: 2,
      currentPlan: null,
    }),
  ];
}
