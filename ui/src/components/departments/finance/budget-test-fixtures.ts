/**
 * Fork (finance): sample data for the Bütçe, budget request and money-block tests. Names are made up ("Örnek uygulama
 * A/B", "Örnek kampanya 1"); the month is the drafts' sample month (November 2026, data through the 27th) and the
 * amounts follow the doc's sample (§4.3: plan 9.100 $, spent 7.150 $, two areas over).
 */
import type {
  BusinessBudgetLite,
  BusinessBudgetsAreaView,
  BusinessBudgetsView,
  BusinessDecisionMoneyBlock,
  BusinessFinanceAccess,
} from "@paperclipai/shared";
import { financeAccess } from "./finance-test-fixtures";

export const BUDGET_MONTH = "2026-11";
export const BUDGET_NEXT_MONTH = "2026-12";
export const BUDGET_AS_OF = "2026-11-27";

const DECIDERS: BusinessBudgetsAreaView["deciders"] = {
  budget: "owners",
  marketing: [
    { userId: "decider-1", name: "Karar veren 1" },
    { userId: "decider-2", name: "Karar veren 2" },
  ],
};

export function budgetLite(overrides: Partial<BusinessBudgetLite> & Pick<BusinessBudgetLite, "budgetId" | "amountCents">): BusinessBudgetLite {
  return { status: "draft", reason: null, draftedByAgentName: null, updatedAt: "2026-11-26T09:00:00.000Z", ...overrides };
}

export function budgetAreaView(
  overrides: Partial<BusinessBudgetsAreaView> & Pick<BusinessBudgetsAreaView, "areaId" | "name">,
): BusinessBudgetsAreaView {
  return {
    key: overrides.areaId,
    channel: "apple_ads",
    projectId: "project-a",
    projectName: "Örnek uygulama A",
    status: "active",
    returnMeasure: "campaign",
    plan: { budgetId: `plan-${overrides.areaId}`, amountCents: "100000.0000000", carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00.000Z", decidedByName: "Sahip" },
    spentCents: "0.0000000",
    spentPercent: "0",
    dataThroughDay: BUDGET_AS_OF,
    missingDays: 0,
    paceCentsPerDay: "0.0000000",
    forecastCents: "0.0000000",
    forecastPercent: "0",
    paceStatus: "not_started",
    overByCents: null,
    fillDay: null,
    filled: false,
    warn: false,
    cardNeeded: false,
    deciders: DECIDERS,
    children: [],
    next: { month: BUDGET_NEXT_MONTH, draft: null, requested: null, approved: null },
    openLinks: [],
    ...overrides,
  };
}

/** The five areas of the sample month (§4.3), with next month's proposals. */
export function sampleBudgetAreas(): BusinessBudgetsAreaView[] {
  return [
    budgetAreaView({
      areaId: "area-a",
      name: "Apple Ads · Örnek uygulama A",
      plan: { budgetId: "plan-a", amountCents: "450000.0000000", carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00.000Z", decidedByName: "Sahip" },
      spentCents: "418000.0000000",
      spentPercent: "93",
      paceCentsPerDay: "107333.3333333",
      forecastCents: "464000.0000000",
      forecastPercent: "103",
      paceStatus: "will_exceed",
      overByCents: "14000.0000000",
      fillDay: "2026-11-30",
      warn: true,
      cardNeeded: true,
      children: [
        { kind: "ad_campaign", id: "camp-a1", name: "Örnek kampanya 1", spentCents: "162000.0000000" },
        { kind: "ad_campaign", id: "camp-a2", name: "Örnek kampanya 2", spentCents: "256000.0000000" },
      ],
      next: {
        month: BUDGET_NEXT_MONTH,
        draft: null,
        requested: {
          ...budgetLite({ budgetId: "budget-a-req", amountCents: "600000.0000000", status: "requested", reason: "Kârlı kampanyalar günlük tavana takılıyor." }),
          interactionId: "int-a-req",
        },
        approved: null,
      },
      openLinks: [{ linkId: "link-a-req", kind: "budget_request", interactionId: "int-a-req", state: "open" }],
    }),
    budgetAreaView({
      areaId: "area-b",
      name: "Apple Ads · Örnek uygulama B",
      projectId: "project-b",
      projectName: "Örnek uygulama B",
      plan: { budgetId: "plan-b", amountCents: "250000.0000000", carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00.000Z", decidedByName: "Sahip" },
      spentCents: "224000.0000000",
      spentPercent: "90",
      // The device last delivered on 25 Nov: two days are projected at the area's pace (§4.3 item 4).
      dataThroughDay: "2026-11-25",
      missingDays: 2,
      paceCentsPerDay: "8333.3333333",
      forecastCents: "265667.0000000",
      forecastPercent: "106",
      paceStatus: "will_exceed",
      overByCents: "15667.0000000",
      fillDay: "2026-11-29",
      warn: true,
      cardNeeded: false,
      children: [
        { kind: "ad_campaign", id: "camp-b1", name: "Örnek kampanya 3", spentCents: "131000.0000000" },
        { kind: "ad_campaign", id: "camp-b2", name: "Örnek kampanya 4", spentCents: "93000.0000000" },
      ],
      openLinks: [{ linkId: "link-b-over", kind: "budget_overrun", interactionId: "int-b-over", state: "open" }],
    }),
    budgetAreaView({
      areaId: "area-kr",
      name: "Kreatif üretim",
      channel: "creative",
      projectId: null,
      projectName: null,
      returnMeasure: "not_measured",
      plan: { budgetId: "plan-kr", amountCents: "80000.0000000", carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00.000Z", decidedByName: "Sahip" },
      spentCents: "61000.0000000",
      spentPercent: "76",
      paceCentsPerDay: "2333.3333333",
      forecastCents: "68000.0000000",
      forecastPercent: "85",
      paceStatus: "on_track",
      children: [
        { kind: "paperclip_campaign", id: "roadmap-1", name: "Örnek kampanya (Paperclip)", spentCents: "7000.0000000" },
        // The server names the entries child only with the Turkish fallback "Diğer kayıtlar"; the screen labels it by its
        // kind in the viewer's language, so the fixture leaves the name empty to prove that (§6.3.5, review 1b #10).
        { kind: "entries", id: null, name: "", spentCents: "54000.0000000" },
      ],
      next: {
        month: BUDGET_NEXT_MONTH,
        draft: budgetLite({ budgetId: "budget-kr-draft", amountCents: "100000.0000000", reason: "Yılbaşı videosu için.", draftedByAgentName: "Örnek ajan" }),
        requested: null,
        approved: null,
      },
    }),
    budgetAreaView({
      areaId: "area-mg",
      name: "Mağaza sayfası çalışması",
      channel: "store_page",
      returnMeasure: "total_method",
      // Not approved for November: October's budget carries over (§4.3 item 1).
      plan: { budgetId: "plan-mg", amountCents: "30000.0000000", carriedOverFrom: "2026-10", decidedAt: "2026-09-29T10:00:00.000Z", decidedByName: "Sahip" },
      spentCents: "12000.0000000",
      spentPercent: "40",
      forecastCents: "12000.0000000",
      forecastPercent: "40",
      paceStatus: "under",
    }),
    budgetAreaView({
      areaId: "area-ic",
      name: "İçerik ve influencer",
      channel: "content",
      projectId: null,
      projectName: null,
      returnMeasure: "total_method",
      plan: { budgetId: "plan-ic", amountCents: "100000.0000000", carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00.000Z", decidedByName: "Sahip" },
      paceStatus: "not_started",
      next: {
        month: BUDGET_NEXT_MONTH,
        draft: null,
        requested: null,
        approved: budgetLite({ budgetId: "budget-ic-next", amountCents: "100000.0000000", status: "approved" }),
      },
    }),
  ];
}

export function sampleBudgetsView(overrides: Partial<BusinessBudgetsView> = {}): BusinessBudgetsView {
  return {
    month: BUDGET_MONTH,
    asOfDay: BUDGET_AS_OF,
    daysInMonth: 30,
    daysElapsed: 27,
    monthElapsedPercent: "90",
    totals: {
      planCents: "910000.0000000",
      spentCents: "715000.0000000",
      forecastCents: "809667.0000000",
      spentPercent: "79",
      areasOver: 2,
      approvedCount: 4,
      areaCount: 5,
      underByCents: "100333.0000000",
    },
    areas: sampleBudgetAreas(),
    unmapped: null,
    history: [],
    ...overrides,
  };
}

/** December's view: its plans carry November's over and nothing is proposed for January yet. */
export function nextBudgetsView(): BusinessBudgetsView {
  const areas = sampleBudgetAreas().map((area) => ({
    ...area,
    plan: area.next.approved
      ? { budgetId: area.next.approved.budgetId, amountCents: area.next.approved.amountCents, carriedOverFrom: null, decidedAt: null, decidedByName: "Sahip" }
      : area.plan
        ? { ...area.plan, carriedOverFrom: area.plan.carriedOverFrom ?? BUDGET_MONTH }
        : null,
    spentCents: "0.0000000",
    spentPercent: "0",
    forecastCents: "0.0000000",
    forecastPercent: "0",
    paceStatus: "not_started" as const,
    overByCents: null,
    fillDay: null,
    warn: false,
    cardNeeded: false,
    missingDays: 0,
    next: { month: "2027-01", draft: null, requested: null, approved: null },
    openLinks: [],
  }));
  return sampleBudgetsView({
    month: BUDGET_NEXT_MONTH,
    daysElapsed: 0,
    monthElapsedPercent: "0",
    totals: { planCents: "910000.0000000", spentCents: "0.0000000", forecastCents: "0.0000000", spentPercent: "0", areasOver: 0, approvedCount: 1, areaCount: 5, underByCents: "910000.0000000" },
    areas,
  });
}

/** October: a closed month in which one area ran past its budget. */
export function pastBudgetsView(): BusinessBudgetsView {
  return sampleBudgetsView({
    month: "2026-10",
    daysInMonth: 31,
    daysElapsed: 31,
    monthElapsedPercent: "100",
    totals: { planCents: "350000.0000000", spentCents: "362000.0000000", forecastCents: "362000.0000000", spentPercent: "103", areasOver: 1, approvedCount: 1, areaCount: 1, underByCents: null },
    areas: [
      budgetAreaView({
        areaId: "area-a",
        name: "Apple Ads · Örnek uygulama A",
        plan: { budgetId: "plan-a-oct", amountCents: "350000.0000000", carriedOverFrom: null, decidedAt: "2026-09-29T10:00:00.000Z", decidedByName: "Sahip" },
        spentCents: "362000.0000000",
        spentPercent: "103",
        forecastCents: "362000.0000000",
        forecastPercent: "103",
        paceStatus: "will_exceed",
        overByCents: "12000.0000000",
        fillDay: "2026-10-25",
        filled: true,
        warn: true,
        next: { month: BUDGET_MONTH, draft: null, requested: null, approved: null },
      }),
    ],
  });
}

export const MARKETING_DECIDER_ACCESS: BusinessFinanceAccess = financeAccess({
  role: "marketing_decider",
  tabs: ["budget"],
  can: { setBudget: false, requestBudget: true, draftBudget: true, mapCampaigns: false, openOverrunCard: false, openStopCard: false },
  counts: { areasOver: 2, sourcesNeedingAttention: 0, openStopCards: 0 },
});

export function budgetRequestBlock(): BusinessDecisionMoneyBlock {
  return {
    linkId: "link-a-req",
    kind: "budget_request",
    state: "open",
    budgetRequest: {
      areaName: "Apple Ads · Örnek uygulama A",
      month: BUDGET_NEXT_MONTH,
      currentPlanCents: "450000.0000000",
      requestedCents: "600000.0000000",
      increaseCents: "150000.0000000",
      monthStatus: { planCents: "450000.0000000", spentCents: "418000.0000000", forecastCents: "464000.0000000", fillDay: "2026-11-30" },
      campaigns: [
        {
          name: "Örnek kampanya 1",
          monthSpendCents: "162000.0000000",
          paidSubscribers: null,
          costPerSubscriberCents: null,
          ratios: { d7: null, d30: null, d60: null },
          paybackDay: null,
          verdict: "early",
          brandSearch: false,
        },
      ],
      expectedEffect: null,
      expected: { newSubscribersPerMonth: 250, ratio60Min: "1.2000" },
      previousRequests: [],
      requesterName: "Karar veren 1",
      draftedByAgentName: null,
    },
  };
}

export function overrunBlock(): BusinessDecisionMoneyBlock {
  return {
    linkId: "link-b-over",
    kind: "budget_overrun",
    state: "open",
    overrun: {
      areaName: "Apple Ads · Örnek uygulama A",
      month: BUDGET_MONTH,
      planCents: "450000.0000000",
      spentCents: "418000.0000000",
      spentPercent: "93",
      forecastCents: "464000.0000000",
      overByCents: "14000.0000000",
      newAmountCents: "464000.0000000",
      fillDay: "2026-11-30",
      paceCentsPerDay: "15333.3300000",
    },
  };
}

export function connectionBlock(state: BusinessDecisionMoneyBlock["state"] = "open"): BusinessDecisionMoneyBlock {
  return {
    linkId: "link-conn",
    kind: "connection_request",
    state,
    connection: {
      service: "apple_ads",
      productName: "Örnek uygulama A",
      // The server's Turkish text (card-texts.ts); the screen words the permission itself (review 1b #19).
      permission: "API Account Read Only (yalnız okuma)",
      deviceName: "Örnek Mac A",
      flow: "device_setup",
      sourceId: "source-apple-a",
      flowPath: "/finance/sources/source-apple-a/device-setup",
    },
  };
}
