/**
 * Fork (finance): response types of the phase 1b–3 routes (doc §6.3–§6.5): areas, ledger and exchange rates,
 * summaries, budgets and decision cards, returns, campaigns, month close, cash and long-term returns. Public
 * through `../business-finance.ts`.
 */
import { normalizeCents, type MoneyInput } from "../money.js";
import type { BusinessAttentionItem } from "./calc-attention.js";
import type { BusinessBudgetTotals, BusinessExpectedEffect } from "./calc-budget.js";
import type { BusinessCashInflowKind } from "./calc-cash.js";
import type {
  BusinessMonthComparison, BusinessProductContribution, BusinessSharedCosts, BusinessSixMonthsPoint, PnlResult,
} from "./calc-pnl.js";
import type {
  BusinessCampaignMoneyCalc, BusinessFunnelStep, BusinessPayback, BusinessReturnCurvePoint, BusinessTotalPicture,
  BusinessVerdictSample,
} from "./calc-returns.js";
import type { BusinessLongTermMultiplierSource, BusinessLongTermNoForecastReason, BusinessLongTermReadState } from "./calc-long-term.js";
import type { BusinessForecast } from "./calc-forecast.js";
import type { BusinessSubscriberMovement } from "./calc-subscribers.js";
import type {
  BusinessAcquisition, BusinessAdChannel, BusinessAreaChannel, BusinessAreaReturnMeasure, BusinessAreaStatus,
  BusinessBudgetPaceStatus, BusinessBudgetStatus, BusinessCampaignKind, BusinessCashScenario, BusinessCents,
  BusinessCertainty, BusinessDay, BusinessDecisionLinkKind, BusinessDecisionLinkState, BusinessLedgerCategory,
  BusinessLedgerDirection, BusinessLedgerEntryKind, BusinessLongTermAge, BusinessMonth, BusinessMonthCloseState,
  BusinessPercent, BusinessPnlGroup, BusinessRatio, BusinessRequestResult, BusinessScreenFilter,
  BusinessSourceDisplayStatus, BusinessSourceErrorCode, BusinessSourceMode, BusinessSourceService, BusinessSubscriptionKind,
  BusinessVerdict, BusinessWriterKind,
} from "./constants.js";
import { BUSINESS_REPORTING_CURRENCY, type BusinessIncomeBasis } from "./settings.js";
import type { BusinessCampaignAgentView } from "./types.js";

/** `BusinessArea` (§6.3.1). */
export interface BusinessArea {
  id: string;
  key: string;
  name: string;
  channel: BusinessAreaChannel;
  projectId: string | null;
  projectName: string | null;
  departmentId: string | null;
  returnMeasure: BusinessAreaReturnMeasure;
  returnTargetRatio: BusinessRatio | null;
  status: BusinessAreaStatus;
  sortOrder: number;
  archivedAt: string | null;
  currentPlan: { amountCents: BusinessCents; carriedOverFrom: BusinessMonth | null } | null;
}
export interface BusinessAreasResponse {
  areas: BusinessArea[];
}
export interface BusinessAreaTemplateResult {
  created: BusinessArea[];
  skipped: string[];
}

/** One Kayıtlar row (§6.3.2). AI cost appears as virtual daily rows (`virtual: true`, H8), never stored. */
export interface BusinessLedgerEntryView {
  id: string;
  day: BusinessDay;
  direction: BusinessLedgerDirection;
  category: BusinessLedgerCategory | null;
  pnlGroup: BusinessPnlGroup;
  entryKind: BusinessLedgerEntryKind | null;
  area: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  roadmapItem: { id: string; title: string } | null;
  campaign: { id: string; name: string } | null;
  country: string | null;
  subscriptionKind: BusinessSubscriptionKind | null;
  acquisition: BusinessAcquisition | null;
  source: { id: string | null; name: string; mode: BusinessSourceMode | null } | null;
  amountCents: BusinessCents;
  currency: string;
  fxRate: string;
  fxEstimated: boolean;
  usdCents: BusinessCents;
  certainty: BusinessCertainty;
  effectiveCertainty: BusinessCertainty;
  vendor: string | null;
  note: string | null;
  attachment: { assetId: string; filename: string; contentType: string } | null;
  recurring: boolean;
  enteredBy: { userId: string; name: string } | null;
  writerKind: BusinessWriterKind;
  revision: number;
  firstReceivedAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  replacesEntryId: string | null;
  replacedByEntryId: string | null;
  adjustsMonth: BusinessMonth | null;
  virtual?: true;
}
/** The virtual "Yapay zekâ ve ajanlar" row of one day (`id: "agent-cost:<day>"`). */
export function buildBusinessAgentCostEntry(day: BusinessDay, usdCents: MoneyInput): BusinessLedgerEntryView {
  const cents = normalizeCents(usdCents);
  return {
    id: `agent-cost:${day}`, day, direction: "expense", category: null, pnlGroup: "ai_agents", entryKind: null,
    area: null, project: null, roadmapItem: null, campaign: null, country: null, subscriptionKind: null, acquisition: null,
    source: { id: null, name: "Paperclip (otomatik)", mode: "internal" },
    amountCents: cents, currency: BUSINESS_REPORTING_CURRENCY, fxRate: "1", fxEstimated: false, usdCents: cents,
    certainty: "final", effectiveCertainty: "final", vendor: null, note: null, attachment: null, recurring: false,
    enteredBy: null, writerKind: "system", revision: 1, firstReceivedAt: `${day}T00:00:00.000Z`, voidedAt: null, voidReason: null,
    replacesEntryId: null, replacedByEntryId: null, adjustsMonth: null, virtual: true,
  };
}
export interface BusinessEntriesResponse {
  month: BusinessMonth | null;
  from: BusinessDay;
  to: BusinessDay;
  /** Cover the whole filter, not the page. */
  totals: { count: number; incomeCents: BusinessCents; expenseCents: BusinessCents; estimatedCount: number; voidedCount: number };
  entries: BusinessLedgerEntryView[];
  nextCursor: string | null;
}
export interface BusinessLedgerRevision {
  at: string;
  amountCents: BusinessCents;
  usdCents: BusinessCents;
  batchKey: string | null;
}
/** `GET /entries/:id`. */
export interface BusinessLedgerEntryDetail extends BusinessLedgerEntryView {
  history: BusinessLedgerRevision[];
  replacementChain: BusinessLedgerEntryView[];
  links: {
    areaBudget: { month: BusinessMonth; planCents: BusinessCents; spentCents: BusinessCents } | null;
    pnlLine: { group: BusinessPnlGroup; label: string; monthCents: BusinessCents };
  };
}
/** `POST /entries/:id/void`: the voided row and, when the body carried one, its replacement (`entry_kind = 'replacement'`). */
export interface BusinessEntryVoidResult {
  voided: BusinessLedgerEntryView;
  replacement: BusinessLedgerEntryView | null;
}
export interface BusinessFxRatesResponse {
  rates: Array<{ day: BusinessDay; currency: string; usdPerUnit: string; enteredByName: string | null; updatedAt: string }>;
}
export interface BusinessFxRatesSetResult {
  saved: number;
  recomputedEntries: number;
  /**
   * Fork (finance, phase 3): rows of closed months the new rates would have repriced; each got a USD prior-period
   * adjustment in the first open month instead (§3.5). Sent only when there are any.
   */
  adjustedEntries?: number;
}

/** `GET /summary` (§6.3.4). */
export interface BusinessFinanceSummary {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  partial: boolean;
  financeTimeZone: string;
  pnl: PnlResult;
  comparison: BusinessMonthComparison | null;
  products: BusinessProductContribution[];
  shared: BusinessSharedCosts;
  subscribers: BusinessSubscriberMovement | null;
  totalPicture: { ratio: BusinessRatio | null; adRatio: BusinessRatio | null; newIncomeCents: BusinessCents; marketingSpendCents: BusinessCents; adSpendCents: BusinessCents };
  sixMonths: BusinessSixMonthsPoint[];
  freshness: Array<{
    sourceId: string; name: string; displayStatus: BusinessSourceDisplayStatus; lastDataDay: BusinessDay | null; lastSuccessAt: string | null; missingDays: number;
    /**
     * Fork (finance, phase 1b, Genel bakış): the source's way (`BusinessSourceView.mode`) and, for a manual source, the
     * vendors of its recurring invoices not entered this month (its card's `reminders`), so "Rakamlar ne kadar güncel?"
     * reads "Elle girilir" / "2 fatura girilmedi (…)" instead of "Henüz veri gelmedi". The server sends `mode` on every row
     * and `reminders` on every manual source (decision 7 of the phase-1b integration, 2026-11-29); both stay optional in
     * the type for fixtures written before.
     */
    mode?: BusinessSourceMode;
    reminders?: string[];
  }>;
  /** §4.1.4, most severe first (`attentionItems` in `calc-attention.ts`, which defines `BusinessAttentionItem`). */
  attention: BusinessAttentionItem[];
  /**
   * Fork (finance, phase 1b): "Tahmini" until the month is closed (phase 3); automatic daily rows stay estimated (H7).
   * Required since the screens shipped (decision 9 of the phase-1b integration, 2026-11-29).
   */
  certainty: BusinessCertainty;
}

/** Frozen request evidence (`business_budgets.evidence`). */
export interface BusinessBudgetEvidence {
  campaignIds: string[];
  campaigns: Array<{
    id: string;
    name: string;
    monthSpendCents: BusinessCents;
    ratio60: BusinessRatio | null;
    verdict: BusinessVerdict;
    brandSearch: boolean;
    /**
     * Fork (finance, phase 2): the campaign's other return numbers when the card opened (the money block's campaign
     * table, §6.3.6). Absent on requests opened in phase 1b.
     */
    ratios?: { d7: BusinessRatio | null; d30: BusinessRatio | null; d60: BusinessRatio | null };
    paybackDay?: number | null;
    paidSubscribers?: number | null;
    costPerSubscriberCents?: BusinessCents | null;
  }>;
  /**
   * An area request: the area's status in the current month. A campaign request (phase-2 integration): the campaign
   * budget's status when the card opened (`planCents` the approved budget or 0, `spentCents` and `forecastCents` what
   * counts against it, manual and agent cost; `fillDay` null).
   */
  monthStatus: { planCents: BusinessCents; spentCents: BusinessCents; forecastCents: BusinessCents; fillDay: BusinessDay | null };
  /** Fork (finance, phase-2 integration): a Paperclip campaign's own budget request; absent on area requests. */
  campaign?: BusinessCampaignBudgetEvidence;
}
/**
 * Fork (finance, phase-2 integration, 2026-11-29): a Paperclip campaign's money when its budget request card opened
 * (`computeBusinessCampaignMoney`, §4.9), frozen in the budget's evidence. Budget use counts manual and agent cost only;
 * the linked ad spend is in the total cost and the verdict, never in the budget use.
 */
export interface BusinessCampaignBudgetEvidence {
  roadmapItemId: string;
  /** The start date, else the first day with screen revenue; the end (target date, else the completion day). */
  startDay: BusinessDay | null;
  endDay: BusinessDay | null;
  asOfDay: BusinessDay;
  manualCents: BusinessCents;
  agentCents: BusinessCents;
  adCents: BusinessCents;
  totalCostCents: BusinessCents;
  /** (manual + agent) ÷ the approved budget when the card opened; null without one. */
  budgetUsePercent: BusinessPercent | null;
  revenueCents: BusinessCents;
  ratio: BusinessRatio | null;
  paybackDay: number | null;
  verdict: BusinessVerdict;
  /** The campaign's own target (informational, §2.3.3). */
  targetRatio: BusinessRatio | null;
}
/** Expected result typed with a request (plan §5.10); only the first two are evaluated (§4.8). */
export interface BusinessBudgetExpected {
  newSubscribersPerMonth?: number;
  ratio60Min?: BusinessRatio;
  notes?: string[];
}
/** One budget row in responses (set, draft, request). */
export interface BusinessBudgetView {
  id: string;
  areaId: string | null;
  roadmapItemId: string | null;
  month: BusinessMonth | null;
  amountCents: BusinessCents;
  status: BusinessBudgetStatus;
  reason: string | null;
  expected: BusinessBudgetExpected;
  evidence: Partial<BusinessBudgetEvidence>;
  expectedEffect: BusinessExpectedEffect | null;
  targetRatio: BusinessRatio | null;
  previousBudgetId: string | null;
  draftedByAgentId: string | null;
  draftedByUserId: string | null;
  requestedByUserId: string | null;
  requestedAt: string | null;
  decidedByUserId: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface BusinessBudgetLite {
  budgetId: string;
  amountCents: BusinessCents;
  status: BusinessBudgetStatus;
  reason: string | null;
  draftedByAgentName: string | null;
  updatedAt: string;
  /**
   * The expected targets saved with the row (review #6, 2026-11-29): a draft's targets fill the request form, and a
   * request sent from a draft without `expected` keeps them. The server always sends it; optional for older payloads.
   */
  expected?: BusinessBudgetExpected;
}
export interface BusinessBudgetsAreaView {
  areaId: string;
  key: string;
  name: string;
  channel: BusinessAreaChannel;
  projectId: string | null;
  projectName: string | null;
  status: BusinessAreaStatus;
  returnMeasure: BusinessAreaReturnMeasure;
  plan: { budgetId: string; amountCents: BusinessCents; carriedOverFrom: BusinessMonth | null; decidedAt: string | null; decidedByName: string | null } | null;
  spentCents: BusinessCents;
  spentPercent: BusinessPercent | null;
  dataThroughDay: BusinessDay;
  missingDays: number;
  paceCentsPerDay: BusinessCents;
  forecastCents: BusinessCents;
  forecastPercent: BusinessPercent | null;
  paceStatus: BusinessBudgetPaceStatus;
  overByCents: BusinessCents | null;
  fillDay: BusinessDay | null;
  filled: boolean;
  warn: boolean;
  cardNeeded: boolean;
  deciders: { budget: "owners"; marketing: Array<{ userId: string; name: string }> };
  /**
   * Where the area's money went. `entries` is the one child for the rest (no ad or Paperclip campaign): its id is null and
   * the screen labels it by its kind in the viewer's language; its `name` is the Turkish fallback "Diğer kayıtlar"
   * (review 1b #10), never empty.
   */
  children: Array<{ kind: "ad_campaign" | "paperclip_campaign" | "entries"; id: string | null; name: string; spentCents: BusinessCents; verdict?: BusinessVerdict; brandSearch?: boolean }>;
  next: { month: BusinessMonth; draft: BusinessBudgetLite | null; requested: (BusinessBudgetLite & { interactionId: string }) | null; approved: BusinessBudgetLite | null };
  /**
   * Open budget_request and budget_overrun links of any month. `month` is the link's own month (review 1b #8: a card of
   * another month is never the viewed month's card). The server always sends it; it stays optional so that screen
   * fixtures without it still compile, and the screens keep a fallback for a missing month.
   */
  openLinks: Array<{ linkId: string; kind: BusinessDecisionLinkKind; interactionId: string | null; state: BusinessDecisionLinkState; month?: BusinessMonth | null }>;
}
/** `GET /budgets` (§6.3.5). */
export interface BusinessBudgetsView {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  daysInMonth: number;
  daysElapsed: number;
  monthElapsedPercent: BusinessPercent;
  totals: BusinessBudgetTotals;
  areas: BusinessBudgetsAreaView[];
  unmapped: { spentCents: BusinessCents } | null;
  /** Phase 2; [] before. */
  history: Array<{
    budgetId: string;
    areaId: string;
    areaName: string;
    month: BusinessMonth;
    previousAmountCents: BusinessCents | null;
    amountCents: BusinessCents;
    decidedAt: string | null;
    decidedByName: string | null;
    expected: BusinessBudgetExpected;
    actual: { spentCents: BusinessCents; newSubscribers: number | null; ratio60: BusinessRatio | null };
    result: BusinessRequestResult;
    /** Fork (finance, phase 2): the day the 60-day result is final, lastDay(month) + 60 (§4.8 "Sürüyor; … kesinleşir"). */
    finalOn?: BusinessDay;
  }>;
  /** Fork (finance, phase 2): `summarizeRequestResults` over `history` ("Sonuçlanan 2 istek: 1 tuttu · 1 kısmen"). */
  historySummary?: { settled: number; met: number; partial: number; missed: number };
}
/** A finance card opened on its own host task. */
export interface BusinessCardOpenedResult {
  link: { id: string; interactionId: string | null };
  issue: { id: string; identifier: string | null };
}
export interface BusinessBudgetRequestCreated extends BusinessCardOpenedResult {
  budget: BusinessBudgetView;
}
export interface BusinessBudgetsCopyResult {
  created: number;
}
/** Numbers frozen when an overrun or stop card opened (`business_decision_links.details`). */
export interface BusinessOverrunLinkDetails {
  planCents: BusinessCents;
  forecastCents: BusinessCents;
  overByCents: BusinessCents;
  newAmountCents: BusinessCents;
}
export interface BusinessStopLinkDetails {
  verdict: BusinessVerdict;
  ratio60: BusinessRatio | null;
  monthSpendCents: BusinessCents;
}
/** `GET /decision-links/:interactionId` (§6.3.6). */
export interface BusinessDecisionMoneyBlock {
  linkId: string;
  kind: BusinessDecisionLinkKind;
  state: BusinessDecisionLinkState;
  /** Who opened the card (the footer's "Açan: …", doc §10.3); `name` is null when the person or agent is gone. */
  openedBy?: { actorType: "user" | "agent"; name: string | null };
  budgetRequest?: {
    /** The area's name; for a campaign budget request (`campaign` set) the campaign's title. */
    areaName: string;
    /** Null for a campaign budget request (one budget for the whole campaign). */
    month: BusinessMonth | null;
    /**
     * Fork (finance, phase-2 integration): a Paperclip campaign's own budget request: the numbers frozen when the card
     * opened, with today's title. `previousRequests` stays empty for it (§4.8 measures area requests).
     */
    campaign?: BusinessCampaignBudgetEvidence & { title: string };
    currentPlanCents: BusinessCents | null;
    requestedCents: BusinessCents;
    increaseCents: BusinessCents;
    monthStatus: { planCents: BusinessCents; spentCents: BusinessCents; forecastCents: BusinessCents; fillDay: BusinessDay | null };
    campaigns: Array<{
      name: string;
      monthSpendCents: BusinessCents;
      paidSubscribers: number | null;
      costPerSubscriberCents: BusinessCents | null;
      ratios: { d7: BusinessRatio | null; d30: BusinessRatio | null; d60: BusinessRatio | null };
      paybackDay: number | null;
      verdict: BusinessVerdict;
      brandSearch: boolean;
    }>;
    expectedEffect: { increaseCents: BusinessCents; revenue60Cents: BusinessCents } | null;
    expected: BusinessBudgetExpected;
    previousRequests: Array<{ month: BusinessMonth; fromCents: BusinessCents | null; toCents: BusinessCents; result: BusinessRequestResult; expected: BusinessBudgetExpected; actual: Record<string, unknown> }>;
    requesterName: string;
    draftedByAgentName: string | null;
  };
  overrun?: {
    areaName: string;
    month: BusinessMonth;
    planCents: BusinessCents;
    spentCents: BusinessCents;
    spentPercent: BusinessPercent | null;
    forecastCents: BusinessCents;
    overByCents: BusinessCents;
    newAmountCents: BusinessCents;
    fillDay: BusinessDay | null;
    paceCentsPerDay: BusinessCents;
  };
  stop?: {
    campaignName: string;
    productName: string | null;
    /**
     * Fork (finance, phase 2 screens): the month of `monthSpendCents` (the month the card opened in), so the block reads
     * "{Ay} harcaması" like the card's own sentence. Optional: without it the block reads "Aylık harcama".
     */
    month?: BusinessMonth | null;
    monthSpendCents: BusinessCents;
    /**
     * Fork (finance, phase-2 integration, decision 5): spend of the last 30 complete days before the card opened, the
     * card's "ayda yaklaşık" clause. Absent on a card frozen before the field existed.
     */
    last30SpendCents?: BusinessCents;
    paidSubscribers: number | null;
    costPerSubscriberCents: BusinessCents | null;
    otherCampaignsCostPerSubscriber: Array<{ name: string; costPerSubscriberCents: BusinessCents | null }>;
    ratios: { d7: BusinessRatio | null; d30: BusinessRatio | null; d60: BusinessRatio | null };
    target: BusinessRatio;
    verdict: BusinessVerdict;
    /**
     * Fork (finance, phase 2, server): the measurement age of `target` and the verdict (`verdict_days`: 30, 45 or 60), the
     * campaign's payback day (null: not within 60 days), and once answered "stop" ("Durdur") or "keep" ("Devam et") with,
     * for "keep", the instant a new card may open (14 days later, §10.4).
     */
    verdictDays?: number;
    paybackDay?: number | null;
    answer?: "stop" | "keep" | null;
    reopenAfter?: string | null;
  };
  connection?: {
    service: BusinessSourceService;
    productName: string | null;
    permission: string;
    deviceName: string | null;
    flow: "key_entry" | "device_setup";
    sourceId: string | null;
    flowPath: string;
  };
}
/** `GET /api/me/business-finance/summary` (§6.3.7): companies where the caller is an active owner. */
export interface BusinessFinanceCompaniesSummary {
  month: BusinessMonth;
  companies: Array<{
    companyId: string;
    name: string;
    issuePrefix: string | null;
    enabled: boolean;
    pnl?: { incomeCents: BusinessCents; expenseCents: BusinessCents; profitCents: BusinessCents; marginPercent: BusinessPercent | null; partial: boolean; throughDay: BusinessDay };
    marketing?: { spentCents: BusinessCents; planCents: BusinessCents; forecastCents: BusinessCents };
    /** Open budget_request, budget_overrun and campaign_stop links. */
    waitingMoneyDecisions?: number;
    dataHealth?: { lateSources: number; errorSources: number };
    sixMonths?: Array<{ month: BusinessMonth; profitCents: BusinessCents }>;
    /**
     * Fork (finance, phase 1b): the month against the same days of the previous month (§4.1.2, as `GET /summary` gives
     * it), so a card never compares part of a month with a whole one (§11.4 #51); null while the month has no day and on
     * a company where Finance is off. Required on every row (decision 9 of the phase-1b integration, 2026-11-29).
     */
    comparison: BusinessMonthComparison | null;
    /** Phase 2. */
    adReturn30?: BusinessRatio | null;
    verdictCounts?: Record<BusinessVerdict, number>;
  }>;
  totals: { incomeCents: BusinessCents; expenseCents: BusinessCents; profitCents: BusinessCents; waitingMoneyDecisions: number; companyCount: number; enabledCount: number };
}

/** `GET /returns` (§6.4). */
export interface BusinessReturnsView {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  rule: { verdictDays: number; profitableMin: BusinessRatio; borderlineMin: BusinessRatio; earlyAgeDays: number; earlySpendMinCents: BusinessCents };
  summary: { adSpendCents: BusinessCents; adCampaignCount: number; adReturn30: BusinessRatio | null; lossSpendCents: BusinessCents; verdictCounts: Record<BusinessVerdict, number> };
  /**
   * The products of the rows and of the total picture, with how many rows name each. Fork (finance, phase 2): `name` is
   * null for a viewer who is not an owner and may not read that product (decision 6 of phase 1b, as on Bütçe).
   */
  products: Array<{ projectId: string; name: string | null; rowCount: number }>;
  /** Keyed by "all" or a project id. */
  totalPicture: Record<string, BusinessTotalPicture>;
  /** Order: open decision first, ads by spend, then the rest. */
  rows: Array<{
    id: string;
    kind: "ad_campaign" | "paperclip_campaign" | "non_ad";
    name: string;
    projectIds: string[];
    areaId: string | null;
    channel: string;
    monthSpendCents: BusinessCents;
    paidSubscribers: number | null;
    costPerSubscriberCents: BusinessCents | null;
    /**
     * Fork (finance, owner 2026-12-04 "kurulum maliyetine göre"): an ad campaign's installs of the month (the ad channel's
     * count; null while none was sent) and the cost of one (CPI). Absent on other rows.
     */
    monthInstalls?: number | null;
    costPerInstallCents?: BusinessCents | null;
    revenueCents?: BusinessCents;
    ratios: { d7: BusinessRatio | null; d30: BusinessRatio | null; d60: BusinessRatio | null };
    flatRatio?: BusinessRatio;
    estimated: boolean;
    payback: BusinessPayback;
    verdict: BusinessVerdict;
    verdictFrom: BusinessDay | null;
    /**
     * Fork (finance, owner 2026-12-04, §4.5 sample): set when an ad campaign is "Erken" only because its value at the
     * verdict age stands on too few install days, installs or paying subscribers ("veri az"); what it stands on.
     */
    verdictSample?: BusinessVerdictSample | null;
    brandSearch: boolean;
    /**
     * The open stop card, else the newest answered one. Fork (finance, phase-2 review decision C): `reopenAfter` is the
     * instant a "Devam et" (`answer: "keep"`) wait ends, when a new card may open; null for every other decision. Optional
     * in the type, always sent by the server. A "Devam et" whose wait has ended is no decision any more (`decision: null`).
     */
    decision: { linkId: string; interactionId: string | null; state: BusinessDecisionLinkState; answer?: "stop" | "keep"; reopenAfter?: string | null } | null;
    ageDays: number;
    lifetimeSpendCents: BusinessCents;
    /**
     * Fork (finance) plan 2026-12-04 Faz 2 (doc §4.12): an ad campaign's 1-year forecast (its 30-day return carried to a
     * year with its country's or the app's multipliers), the probabilities and the model's decision; null when the
     * product has no model yet. Absent on other rows. It stands beside the 60-day verdict (K6) and never opens a card.
     */
    forecast?: BusinessForecast | null;
  }>;
  sources: Array<{ sourceId: string; name: string; displayStatus: BusinessSourceDisplayStatus; lastDataDay: BusinessDay | null }>;
}
/** One Getiri row (`GET /returns` `rows[]`; the campaign's row on `GET /returns/campaigns/:id`). */
export type BusinessReturnsRow = BusinessReturnsView["rows"][number];
/**
 * Fork (finance, phase 2): the money of the Paperclip campaign an ad campaign is linked to (`business_campaigns.
 * roadmap_item_id`): the numbers of that campaign's "Para" tab through the shared `campaignMoney` rule (§4.9);
 * `targetRatio` is the campaign's own target, shown next to its verdict (the verdict uses the settings thresholds).
 */
export interface BusinessReturnDetailMoney extends BusinessCampaignMoneyCalc {
  roadmapItemId: string;
  title: string;
  /** The start date, else the first day with screen revenue; null while neither is known. */
  startDate: BusinessDay | null;
  targetRatio: BusinessRatio | null;
}
/** `GET /returns/campaigns/:id`. */
export interface BusinessReturnDetail {
  /** Fork (finance, phase 2): the month of the funnel and the country table, and the last complete day. */
  month: BusinessMonth;
  asOfDay: BusinessDay;
  /** Fork (finance, phase 2): the campaign's own Getiri row (with its stop card in `decision`), so a direct link renders. */
  row: BusinessReturnsRow;
  curve: BusinessReturnCurvePoint[];
  incomplete: boolean;
  payback: BusinessPayback;
  funnel: BusinessFunnelStep[];
  countries: Array<{ country: string; spendCents: BusinessCents; taps: number; installs: number; paidSubscribers: number | null; ratio60: BusinessRatio | null; verdict: BusinessVerdict | null }>;
  links: { areaId: string | null; roadmapItemId: string | null };
  freshness: { lastDataDay: BusinessDay | null; late: boolean };
  /** Fork (finance, phase 2): the linked Paperclip campaign's money; null when the campaign names none. */
  money: BusinessReturnDetailMoney | null;
  /**
   * Fork (finance campaign panel, owner 2026-12-03): the campaign's own facts for the panel's header: the channel's id
   * and status, its countries, the first and last days with a row and the first day with spend (its start).
   * Optional in the type (older fixtures); the server always sends it.
   */
  campaign?: {
    externalId: string;
    channel: string;
    providerStatus: string | null;
    countries: string[];
    firstSeenDay: BusinessDay | null;
    lastSeenDay: BusinessDay | null;
    startDay: BusinessDay | null;
  };
  /**
   * Fork (finance campaign panel): the install days the curve and `daily` count. Without `?from&to` the last 120 days
   * (from the campaign's start when it is younger); `picked` when the request named them. Always sent.
   */
  window?: { fromDay: BusinessDay; throughDay: BusinessDay; picked: boolean };
  /** Fork (finance campaign panel): the window's days, newest first: ad spend, taps and installs. Always sent. */
  daily?: Array<{ day: BusinessDay; spendCents: BusinessCents; taps: number; installs: number }>;
}
/**
 * Fork (finance campaign panel, owner 2026-12-03 "kelime bazlı o kampanyanın ne kadar başarılı olduğunu"):
 * `GET /returns/campaigns/:id/keywords?from&to`: the campaign's Apple Ads keywords over the window, by spend. Amounts
 * are in the report's currency (`currencies`, one in practice), not converted. `lastDay` is the newest day with a
 * keyword row (null: the device kit has not sent keywords yet).
 */
export interface BusinessCampaignKeywordsView {
  campaignId: string;
  window: { fromDay: BusinessDay; throughDay: BusinessDay };
  currencies: string[];
  firstDay: BusinessDay | null;
  lastDay: BusinessDay | null;
  rows: Array<{
    keywordId: string;
    keyword: string;
    matchType: string | null;
    adGroupId: string;
    adGroupName: string | null;
    spendCents: BusinessCents;
    impressions: number | null;
    taps: number;
    installs: number;
    costPerInstallCents: BusinessCents | null;
    conversionPercent: string | null;
    spendSharePercent: string | null;
    countries: string[];
  }>;
}
/**
 * Fork (finance campaign chat, owner 2026-12-03): `GET|POST /campaigns/:campaignId/chat`: the caller's conversation
 * with the campaign agent about one ad campaign. `blocked` says why the agent cannot answer now (the panel shows it
 * and keeps the message box closed): no agent in effect, Agent Chat switched off, the agent paused, or the agent not
 * approved yet; null when a message starts its turn.
 */
export interface BusinessCampaignChatView {
  campaignId: string;
  campaignName: string;
  chatEnabled: boolean;
  agent: BusinessCampaignAgentView | null;
  issue: {
    id: string;
    identifier: string | null;
    title: string;
    status: string;
    conversationState: "active" | "waiting" | null;
  } | null;
  blocked: "no_agent" | "chat_disabled" | "agent_paused" | "agent_not_ready" | null;
}
/** `GET /campaigns` row (phase 2 mapping). */
export interface BusinessCampaignListItem {
  id: string;
  kind: BusinessCampaignKind;
  externalId: string;
  name: string;
  channel: string;
  projectId: string | null;
  areaId: string | null;
  resolvedAreaId: string | null;
  roadmapItemId: string | null;
  brandSearch: boolean;
  attributionKey: string | null;
  countries: string[];
  firstSeenDay: BusinessDay;
  lastSeenDay: BusinessDay;
  monthSpendCents: BusinessCents;
}
export interface BusinessCampaignsResponse {
  campaigns: BusinessCampaignListItem[];
}
/** `GET /roadmap-items/:id/money` (the campaign "Para" tab). */
export interface BusinessCampaignMoney {
  roadmapItemId: string;
  title: string;
  status: string;
  startDate: BusinessDay | null;
  targetDate: BusinessDay | null;
  /** Fork (finance, phase 2): the last complete day the view counts (yesterday in the finance time zone). Always sent. */
  asOfDay?: BusinessDay;
  budget: { budgetId: string; amountCents: BusinessCents; status: BusinessBudgetStatus; decidedAt: string | null; decidedByName: string | null; targetRatio: BusinessRatio | null } | null;
  /**
   * Fork (finance, review 2 #12): the campaign's live draft while `budget` shows another row (an approved or a requested
   * budget): a person's "Taslak olarak kaydet", an authorized agent's proposal (`PUT /budget-drafts`) or a request the
   * owner sent back with "Değiştir". Only a draft written after the approval counts (by `updatedAt`, as Bütçe's
   * `liveDraft`); a target-only row never does. Null without one. Optional: without it the tab shows no such draft.
   */
  draft?: { budgetId: string; amountCents: BusinessCents; updatedAt: string; draftedByAgentName: string | null } | null;
  cost: {
    /** Expense entries a person booked on the campaign (`roadmap_item_id`), through `asOfDay`. */
    manualCents: BusinessCents;
    /** Agent cost of the tasks linked directly to the campaign (`cost_events`, never an area's spend, §4.9). */
    agentCents: BusinessCents;
    /**
     * Fork (finance, phase 2): spend of the ad campaigns linked to the campaign, on the campaign's days; part of
     * `totalCents` and of the verdict, not of the budget use (a campaign budget pays for preparation; ad spend has its
     * area's budget). Always sent.
     */
    adCents?: BusinessCents;
    totalCents: BusinessCents;
    /** (manual + agent) ÷ the approved campaign budget (§4.9); null without an approved budget. */
    budgetUsePercent: BusinessPercent | null;
    /** Fork (finance, phase 2): approved budget − (manual + agent); negative once spent past it. Always sent. */
    budgetLeftCents?: BusinessCents | null;
    /** Fork (finance, phase 2): tasks linked directly to the campaign (sub-tasks are not walked, §13.3 item 12). Always sent. */
    taskCount?: number;
    /**
     * Manual lines: one per category, area and person who typed it (no vendor or note: agents read this view); agent
     * lines: one per agent (`label` = the agent's name, "Paperclip (otomatik)" for Paperclip's own model calls); ad lines
     * (`source: "ad"`, phase 2): one per linked ad campaign and area.
     */
    lines: Array<{
      label: string;
      cents: BusinessCents;
      source: "manual" | "agent" | "ad";
      taskCount?: number;
      areaName?: string;
      enteredByName?: string;
      /** Manual lines: the ledger category (`label` is its Turkish name; the screen words it in its own language). */
      category?: BusinessLedgerCategory;
      /** Manual lines: how many entries the line sums. */
      entryCount?: number;
    }>;
  };
  revenue: {
    totalCents: BusinessCents;
    /** The campaign's days (one viewed month with `?month=`); null = not delivered yet or after `asOfDay`. */
    daily: Array<{ day: BusinessDay; cents: BusinessCents | null }>;
    baselinePerDayCents: BusinessCents | null;
    extraCents: BusinessCents | null;
    /**
     * Fork (finance, phase 2): the days the totals cover: the campaign's start (else its first revenue day) to the last
     * day every screen's source delivered (never past the end or `asOfDay`); both null while no day is measured. Always sent.
     */
    firstDay?: BusinessDay | null;
    throughDay?: BusinessDay | null;
  };
  /** Fork (finance, phase 2): `name` is null for a viewer who is not an owner and may not read that product (decision 6 of phase 1b). */
  byProduct: Array<{ projectId: string; name: string | null; cents: BusinessCents; sharePercent: BusinessPercent | null }>;
  verdict: { verdict: BusinessVerdict; ratio: BusinessRatio | null; extraRatio: BusinessRatio | null; paybackDay: number | null; target: BusinessRatio | null };
  screens: Array<{ id: string; sourceId: string; filter: BusinessScreenFilter; externalId: string; label: string }>;
  pendingDecisions: Array<{ linkId: string; kind: BusinessDecisionLinkKind; interactionId: string | null }>;
  /**
   * Fork (finance, phase 2, the campaign "Para" tab): the income basis of `revenue` (settings `income_basis`: net uses
   * `screen_revenue_net`, gross `screen_revenue_gross`, §4.9), so the tab labels it "elinize geçen" or "brüt". Optional:
   * without it the tab reads a plain "Gelir".
   */
  basis?: BusinessIncomeBasis;
  /**
   * Fork (finance, phase 2): the company's Adapty sources a screen may name (`PUT …/money-settings` refuses any other
   * source, 422 `link_not_in_company`), for the settings form of owners and marketing deciders; marketing deciders
   * cannot read `GET /sources`. Optional: without it owners pick from `GET /sources`, and a marketing decider from the
   * sources the saved screens already name.
   */
  screenSources?: Array<{ sourceId: string; name: string; projectId: string | null }>;
}
/** `GET /month-closes/:month` (phase 3). */
export interface BusinessMonthClose {
  month: BusinessMonth;
  state: BusinessMonthCloseState;
  ready: boolean;
  checklist: {
    sources: Array<{ sourceId: string; name: string; daysWithData: number; daysInMonth: number; complete: boolean }>;
    invoices: Array<{ recurringKey: string; vendor: string; category: string; entered: boolean; dismissed: boolean; usdCents: BusinessCents | null }>;
    storeReports: Array<{ sourceId: string; name: string; received: boolean; diffPercent: BusinessPercent | null }>;
    inAppAds: { final: boolean; estimatedCents: BusinessCents; finalCents: BusinessCents | null };
  };
  /** `finalCents` stays null until that line's source reported. */
  diff: Array<{ line: "subscription_net" | "in_app_ads" | "ad_spend" | "other_expense_total" | "profit"; estimatedCents: BusinessCents; finalCents: BusinessCents | null; diffCents: BusinessCents | null }>;
  summary: Record<string, unknown> | null;
  closedAt: string | null;
  closedByName: string | null;
  reopenedAt: string | null;
  /**
   * Fork (finance, phase 3): the code `POST …/close` would refuse with now (checked in this order), null when it would
   * close the month or the month is closed, so the close bar can say why ("Önce Ekim'i kapat"). Required since the
   * phase-3 integration (decision 7): the server always sends it.
   */
  closeBlocker: "month_not_past" | "previous_month_open" | "month_not_ready" | null;
  /** Fork (finance, phase 3): `next_month_closed` while the next month is closed (no "Geri aç"), else null. Always sent. */
  reopenBlocker: "next_month_closed" | null;
}
/**
 * Fork (finance, phase 3): the shape the month close screen reads from `BusinessMonthClose.summary` ("Aylık özet" of
 * draft FinansAyKapanisi): the month's P&L after the close with the previous month's profit, marketing spend with the
 * areas over plan, the verdict counts and the subscribers at the start and the end of the month. Every part is
 * optional and a part the close could not compute is left out; the screen checks each value and skips a malformed
 * part. A type alias (not an interface), so a value of it fits `summary`'s `Record<string, unknown>`.
 */
export type BusinessMonthCloseSummary = {
  pnl?: { incomeCents: BusinessCents; expenseCents: BusinessCents; profitCents: BusinessCents; previousProfitCents?: BusinessCents | null };
  marketing?: { spentCents: BusinessCents; areaCount?: number | null; areasOver?: number | null };
  verdicts?: Record<BusinessVerdict, number>;
  subscribers?: { start: number | null; end: number | null };
};
/** `GET /cash` (phase 3). */
export interface BusinessCashView {
  month: BusinessMonth;
  scenario: BusinessCashScenario;
  /** The balance at the start of the first counted day: the typed balance on its day, or the projected one on day 1. */
  openingBalance: { cents: BusinessCents; day: BusinessDay };
  /**
   * Payouts dated from the opening day to the month's end. Fork (finance, phase 3 build): `label` is a code equal to
   * `kind` (`subscription` | `in_app_ads`), never a display string; `sourceMonth` is the income month paid; `projected`
   * marks a month that has not ended, whose amount is the last complete month's (calc-cash.ts).
   */
  inflows: Array<{
    label: string; cents: BusinessCents; day: BusinessDay; certainty: BusinessCertainty;
    kind: BusinessCashInflowKind; sourceMonth: BusinessMonth; projected: boolean;
  }>;
  /** Groups `marketing`, `servers`, `ai_agents`, `tools`, `salaries`, `fixed_other`; `basisMonth`: the month repeated (null for marketing). */
  outflows: Array<{ group: string; cents: BusinessCents; schedule: "daily" | "day_1_and_15" | "month_end" | "day_1"; basisMonth: BusinessMonth | null }>;
  monthEndBalanceCents: BusinessCents;
  otherScenarioMonthEndCents: BusinessCents;
  weeks: Array<{ endDay: BusinessDay; balanceCents: BusinessCents }>;
  lowPoint: { day: BusinessDay; balanceCents: BusinessCents };
  /** `projected`: the month has not ended ("Henüz oluşuyor"); its amounts are the last complete month's. */
  payoutTable: Array<{
    month: BusinessMonth; subscriptionNetCents: BusinessCents; inAppAdsCents: BusinessCents; storePayoutDay: BusinessDay;
    inAppAdsPayoutDay: BusinessDay; certainty: BusinessCertainty; projected: boolean;
  }>;
  // Fork (finance, phase 3 build): the server always sends these; required since the phase-3 integration (decision 7).
  /** Yesterday in the finance time zone. */
  asOfDay: BusinessDay;
  /** The balance the owner typed (`PUT /cash/balance`) and its day. */
  enteredBalance: { cents: BusinessCents; day: BusinessDay };
  inflowTotalCents: BusinessCents;
  outflowTotalCents: BusinessCents;
  otherScenarioOutflowTotalCents: BusinessCents;
  otherScenarioMarketingCents: BusinessCents;
  /** The last complete month: a month that has not ended takes its income from it. */
  projectionBasisMonth: BusinessMonth;
}
/** `GET /returns/long-term` (phase 3). */
export interface BusinessLongTermView {
  /**
   * Fork (finance, phase 3): the viewed month (its ad campaigns with spend on its complete days are the rows), the last
   * complete day every number reaches, and the income basis (net or gross revenue). Always sent; required since the
   * phase-3 integration (decision 7), like every field below the server always sends.
   */
  month: BusinessMonth;
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  rows: Array<{
    campaignId: string;
    name: string;
    /**
     * 60 days: Getiri's 60-day ratio (its 120-day look-back). Later ages: measured over the campaign's cohorts that reached
     * the age (`measured: true`), else the forecast `r60 × m(A)` (`measured: false`, `multiplier` names whose), else null.
     */
    points: Array<{
      ageDays: 60 | BusinessLongTermAge;
      ratio: BusinessRatio | null;
      measured: boolean;
      /** Fork (finance, phase 3): a forecast point's multiplier (the campaign's own, else the product's); null otherwise. Always sent. */
      multiplier: BusinessLongTermMultiplierSource | null;
    }>;
    /** Getiri's verdict (the company rule and its `verdictDays`); the expected verdict never replaces it. */
    verdict60: BusinessVerdict;
    /** The 12-month forecast `r60 × m(365)` (always an estimate, shown with a dashed pill) and §4.5's thresholds on it. */
    expected12: { ratio: BusinessRatio; verdict: BusinessVerdict; multiplier: BusinessLongTermMultiplierSource } | null;
    /** Fork (finance, phase 3): `no_ratio60` and `no_multiplier` join the doc's `history_too_short` (calc-long-term.ts). */
    reasonNoForecast: null | BusinessLongTermNoForecastReason;
    /** Fork (finance, phase 3), always sent: the row's product, channel, area and "Dikkat" mark. */
    projectId: string | null;
    channel: string;
    areaId: string | null;
    brandSearch: boolean;
    /** The month's spend (its complete days), the rows' order. */
    monthSpendCents: BusinessCents;
    /** Days from the first day with spend to `asOfDay` (the oldest cohort's age); null without spend. */
    historyDays: number | null;
  }>;
  /** `minHistoryDays` 180; since phase 3 also the company's verdict rule (always sent). */
  rules: { minHistoryDays: number; verdictDays: number; profitableMin: BusinessRatio; borderlineMin: BusinessRatio };
  /** Fork (finance, phase 3): the products the rows name; `name` null for one a viewer who is not an owner may not read. Always sent. */
  products: Array<{ projectId: string; name: string | null }>;
  /**
   * Phase-3 integration, decision 2: the long-term cohort reads of each Adapty source of the company (one per product;
   * only the asked product's with `?projectId=`), whose request bodies are not yet verified against the account.
   * `state` (`BUSINESS_LONG_TERM_READ_STATES`): `ok`, `unverified` ("doğrulanmadı": no long-term read has succeeded yet)
   * or `failed` ("okunamadı": the latest one failed, `code` a source error code). `failedAt` is the latest failure,
   * `readAt` the latest successful read (ISO times, null when none). A failure shows here only: it never changes the
   * source's status, failure count or next pull.
   */
  reads: Array<{
    sourceId: string;
    projectId: string | null;
    state: BusinessLongTermReadState;
    code: BusinessSourceErrorCode | null;
    failedAt: string | null;
    readAt: string | null;
  }>;
}

// ---------------------------------------------------------------------------
// Fork (finance) AppsFlyer (2026-11-30, doc §8.9): `GET /attribution`
// ---------------------------------------------------------------------------

/**
 * A cost AppsFlyer counted, in the app's currency (`amountCents`, null when AppsFlyer sent no cost for any row: `N/A`, or
 * no ROI360 for Apple Ads), and in USD at the owner's typed exchange rates (`usdCents`; the app currency's rate on or
 * before each day, the last-known rate counting like on Kayıtlar). `unconverted` is true when a day with cost has no
 * rate, and `usdCents` is then null: the amount stays in the app's currency.
 */
export interface BusinessAttributionCost {
  amountCents: BusinessCents | null;
  currency: string | null;
  usdCents: BusinessCents | null;
  unconverted: boolean;
}
export interface BusinessAttributionCounts {
  installs: number;
  clicks: number;
  impressions: number;
  cost: BusinessAttributionCost;
}
/** `GET /attribution?month=` (doc §8.9): what AppsFlyer counted, per product and channel. It is not P&L. */
export interface BusinessAttributionView {
  month: BusinessMonth;
  /** Yesterday in UTC: AppsFlyer's days are UTC days, so the month's complete days end here. */
  asOfDay: BusinessDay;
  dayBoundary: "UTC";
  /** The company's AppsFlyer sources (one per app), with their status (§7.2) and the newest day received. */
  sources: Array<{
    sourceId: string;
    name: string;
    projectId: string | null;
    appId: string;
    displayStatus: BusinessSourceDisplayStatus;
    statusCode: string | null;
    lastDataDay: BusinessDay | null;
  }>;
  /**
   * One entry per product with an AppsFlyer source; `projectName` null for a product a caller who is not an owner may
   * not read. `channels` in the order of `BUSINESS_ATTRIBUTION_CHANNELS`, organic (`channel: null`) last, each with its
   * month counts and its top campaigns (`BUSINESS_ATTRIBUTION_TOP_CAMPAIGNS`, by installs then cost; `campaign` null for
   * rows AppsFlyer names none).
   */
  products: Array<{
    projectId: string | null;
    projectName: string | null;
    sourceId: string;
    currency: string | null;
    totals: BusinessAttributionCounts;
    channels: Array<BusinessAttributionCounts & {
      channel: BusinessAdChannel | null;
      topCampaigns: Array<BusinessAttributionCounts & { campaign: string | null; mediaSource: string }>;
    }>;
  }>;
}
