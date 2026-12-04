/**
 * Fork (finance): Getiri, the returns read of phase 2 (doc/business-finance.md §6.4, §4.4–§4.7, §4.9).
 *
 * `GET /returns` rows (`BusinessReturnsView`):
 *   - ad campaigns (`business_campaigns` of kind `ad_campaign`) with ad spend in the month, or with an open stop card:
 *     the 7/30/60-day ratios, payback day, verdict, month and lifetime spend, paid subscribers and cost per subscriber of
 *     `loadBusinessCampaignNumbers` (`campaign-numbers.ts`: the shared §4.4–§4.5 rules the stop and budget cards read
 *     too, so a card and its Getiri row always agree), the "Dikkat" mark (`brand_search`) and the stop decision
 *     (`loadCampaignStopDecisions`: the open card, else the newest answered one);
 *   - Paperclip campaigns (live roadmap items of kind `campaign`) whose days reach into the month and that have cost or
 *     revenue: their cost to date, revenue, flat ratio, payback day and verdict from `computeBusinessCampaignMoney`
 *     (`campaign-money.ts`, the numbers of the campaign's "Para" tab, through the shared `campaignMoney`);
 *   - rows without ads (§4.6): areas measured by the total method (`return_measure = 'total_method'`) with spend in the
 *     month; their ratio is the total ratio of their product (the company's for an area without a product), flagged
 *     estimated, judged by the shared `totalMethodVerdict` (the first verdict comes at the age a campaign's does).
 * Order: open decision first, ads by spend, then the rest by spend. The summary (ad spend, ad campaigns, the 30-day
 * return of the ads `adReturn30` = the shared `returnCurve` over the union of their cohort sets, spend in losing rows,
 * verdict counts) covers the rows the filters keep (`projectId`, `areaId`). The total picture ("all" and each product,
 * the shared `totalPicture`) is the month's new income by acquisition over its marketing spend; its "Şimdiye dek gelir"
 * stays the first payments booked in the month (§4.6, §13.3 item 14). `sources` are the automatic sources Getiri reads.
 *
 * `GET /returns/campaigns/:campaignId` (`BusinessReturnDetail`): one ad campaign's row, curve, payback, the funnel of the
 * month (the shared `funnelFor`, weak steps against the other campaigns of its channel with spend in the month; the
 * download step uses Apple's tap installs when the campaign's device sends them, else its total installs), the country
 * table (spend, taps, installs and, where per-country rows exist, paid subscribers; the cohorts have no country, so the
 * 60-day value and the verdict per country stay null, §6.4), its links, the freshness of its spend and revenue sources and
 * the money of the Paperclip campaign it is linked to.
 *
 * Everything is read inside one repeatable-read, read-only snapshot; the routes settle ended cards before it (§10.6).
 * Every query filters by `company_id` (H5). This file writes nothing and calculates nothing besides the sums the shared
 * rules take.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessLedgerEntries,
  businessMeasures,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_RETURN_AGES,
  BUSINESS_RETURN_LOOKBACK_DAYS,
  BUSINESS_SOURCE_SERVICES,
  addDays,
  asOfDay as financeAsOfDay,
  businessMonthDays,
  businessSourceFeedsReturns,
  businessVerdictRule,
  compareCents,
  countVerdicts,
  funnelFor,
  normalizeCents,
  returnCurve,
  returnRatioAt,
  subtractCents,
  sumCents,
  totalMethodVerdict,
  totalPicture,
  type BusinessCohortInput,
  type BusinessDay,
  type BusinessFunnelInput,
  type BusinessFunnelStep,
  type BusinessIncomeBasis,
  type BusinessMonth,
  type BusinessMonthDays,
  type BusinessReturnDetail,
  type BusinessReturnsRow,
  type BusinessReturnsView,
  type BusinessSourceDisplayStatus,
  type BusinessSourceService,
  type BusinessSpendInput,
  type BusinessSubscriberGain,
  type BusinessTotalPicture,
  type BusinessVerdictRule,
} from "@paperclipai/shared";
import type { AuthorizationActor } from "../authorization.js";
import { financeError, type BusinessFinanceSettingsRow, type FinanceViewer } from "./access.js";
import { hideUnreadableProjectNames } from "./areas.js";
import {
  businessIncomeBasisOf,
  loadBusinessCampaignNumbers,
  loadBusinessMonthAdCampaignIds,
  type BusinessCampaignNumbers,
} from "./campaign-numbers.js";
import { computeBusinessCampaignMoney, type BusinessCampaignItemRow, type BusinessCampaignMoneyNumbers } from "./campaign-money.js";
import { computeSourceDisplayStatus, financeTimeZone, listBusinessSources, type FinanceDbExecutor } from "./sources.js";
import { loadCampaignStopDecisions, stopDecisionStands, type BusinessCampaignStopDecision } from "./stop-cards.js";
import { inFinanceReadSnapshot, loadFinanceLedgerAggregates } from "./summary.js";
import { loadCampaignDaily, loadCampaignWindowCurve, type CampaignWindow } from "./campaign-panel.js";
import { attachBusinessForecasts, loadBusinessCampaignForecasts } from "./forecast.js";

/** What every returns read needs: the company, its settings row (null reads as the defaults), the month and the clock. */
export interface BusinessReturnsContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  month: BusinessMonth;
  now: Date;
  /** Fork (finance) plan 2026-12-04 Faz 2: attach each ad row's 1-year forecast (Getiri's own read). */
  forecasts?: boolean;
}

/** `GET /returns` filters: rows of one product (`projectIds` names it) and of one area (`areaId`). */
export interface BusinessReturnsFilters {
  projectId?: string;
  areaId?: string;
}

/** Who reads `GET /returns`, for the names a viewer who is not an owner may not read (`hideUnreadableReturnsNames`). */
export interface BusinessReturnsReader {
  actor: AuthorizationActor;
  viewer: FinanceViewer;
}

/** The automatic sources Getiri reads, with the product a filter matches them by. */
type ReturnsSource = BusinessReturnsView["sources"][number] & { projectId: string | null; service: string };

/** Everything `GET /returns` shows before the filters (`loadBusinessReturnsData`); `businessReturnsViewOf` filters it. */
export interface BusinessReturnsData {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  rule: BusinessVerdictRule;
  /** Every row, in the view's order. */
  rows: BusinessReturnsRow[];
  /** The cohorts and the daily ad spend of each ad row in the lookback window (the inputs of `adReturn30`). */
  adInputs: Map<string, { cohorts: BusinessCohortInput[]; spend: BusinessSpendInput[] }>;
  totalPicture: Record<string, BusinessTotalPicture>;
  /**
   * The company's products named by a row or by the total picture, by name (Turkish order); `name` is null once
   * `hideUnreadableReturnsNames` hid it from a viewer who may not read the product.
   */
  products: Array<{ projectId: string; name: string | null }>;
  sources: ReturnsSource[];
  /**
   * Phase-2 integration (2026-11-29): per Paperclip campaign row, the ad spend its cost shares with its linked ad
   * campaigns' rows (their ad spend on the month's complete days inside the campaign's ad window), so spend a losing ad
   * row already counts is not counted again in a losing Paperclip row's share of `lossSpendCents`.
   */
  sharedAdSpend: Map<string, Array<{ campaignId: string; cents: string }>>;
}

const FUNNEL_METRICS = ["ad_taps", "ad_tap_installs", "ad_installs", "trials_started_by_install"] as const;
const DEVICE_METRICS: ReadonlySet<string> = new Set(["ad_taps", "ad_tap_installs", "ad_installs"]);

// ---------------------------------------------------------------------------
// Clock and rule
// ---------------------------------------------------------------------------

interface ReturnsClock {
  timeZone: string;
  asOf: BusinessDay;
  view: BusinessMonthDays;
  /** The first day of the 120-day lookback (§4.4). */
  lookbackFrom: BusinessDay;
}

function returnsClock(context: BusinessReturnsContext): ReturnsClock {
  const timeZone = financeTimeZone(context.settings);
  const asOf = financeAsOfDay(context.now, timeZone);
  return { timeZone, asOf, view: businessMonthDays(context.month, asOf), lookbackFrom: addDays(asOf, -(BUSINESS_RETURN_LOOKBACK_DAYS - 1)) };
}

/** The company's verdict rule (§4.5; the §11 defaults while it has no settings row), or an area's own target as the profitable minimum. */
export function businessCompanyVerdictRule(settings: BusinessFinanceSettingsRow | null, areaTargetRatio?: string | null): BusinessVerdictRule {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return businessVerdictRule(
    {
      verdictDays: settings?.verdictDays ?? defaults.verdictDays,
      verdictProfitableMin: settings?.verdictProfitableMin ?? defaults.verdictProfitableMin,
      verdictBorderlineMin: settings?.verdictBorderlineMin ?? defaults.verdictBorderlineMin,
      earlyAgeDays: settings?.earlyAgeDays ?? defaults.earlyAgeDays,
      earlySpendMinCents: normalizeCents(settings?.earlySpendMinCents ?? defaults.earlySpendMinCents),
    },
    areaTargetRatio ?? null,
  );
}

function countOf(text: string | null | undefined): number {
  if (text === null || text === undefined) return 0;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value) : 0;
}

function inMonth(day: BusinessDay, view: BusinessMonthDays): boolean {
  return view.throughDay !== null && day >= view.firstDay && day <= view.throughDay;
}

// ---------------------------------------------------------------------------
// Loaders (each filtered by company_id, H5)
// ---------------------------------------------------------------------------

/** The ads' cohorts and daily ad spend in the lookback window, per campaign (the inputs of the union curve). */
async function loadAdInputs(
  executor: FinanceDbExecutor,
  companyId: string,
  campaignIds: readonly string[],
  clock: ReturnsClock,
): Promise<Map<string, { cohorts: BusinessCohortInput[]; spend: BusinessSpendInput[] }>> {
  const inputs = new Map<string, { cohorts: BusinessCohortInput[]; spend: BusinessSpendInput[] }>(
    campaignIds.map((id) => [id, { cohorts: [], spend: [] }]),
  );
  if (campaignIds.length === 0) return inputs;
  const spendRows = await executor
    .select({
      campaignId: businessLedgerEntries.businessCampaignId,
      day: businessLedgerEntries.day,
      usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
    })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.businessCampaignId, [...campaignIds]),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, clock.lookbackFrom),
        lte(businessLedgerEntries.day, clock.asOf),
      ),
    )
    .groupBy(businessLedgerEntries.businessCampaignId, businessLedgerEntries.day);
  for (const row of spendRows) {
    inputs.get(row.campaignId as string)?.spend.push({ campaignId: row.campaignId, day: row.day, usdCents: row.usdCents });
  }
  const cohortRows = await executor
    .select({
      campaignId: businessCohortReturns.businessCampaignId,
      installDay: businessCohortReturns.installDay,
      ageDays: businessCohortReturns.ageDays,
      netCents: businessCohortReturns.netCents,
      grossCents: businessCohortReturns.grossCents,
    })
    .from(businessCohortReturns)
    .where(
      and(
        eq(businessCohortReturns.companyId, companyId),
        eq(businessCohortReturns.scope, "campaign"),
        inArray(businessCohortReturns.businessCampaignId, [...campaignIds]),
        gte(businessCohortReturns.installDay, clock.lookbackFrom),
        lte(businessCohortReturns.installDay, clock.asOf),
        inArray(businessCohortReturns.ageDays, [...BUSINESS_RETURN_AGES]),
      ),
    );
  for (const row of cohortRows) {
    inputs.get(row.campaignId as string)?.cohorts.push({
      campaignId: row.campaignId,
      installDay: row.installDay,
      ageDays: row.ageDays,
      netCents: row.netCents,
      grossCents: row.grossCents,
    });
  }
  return inputs;
}

interface FunnelCounts {
  taps: number;
  downloads: number;
  trials: number;
  /** The download step counts Apple's tap installs (the campaign's device sends them); the country table follows it. */
  usesTapInstalls: boolean;
}

/**
 * §4.7 counts of the month per campaign: Σ `ad_taps`, the download step (Σ `ad_tap_installs` when the campaign's device
 * sends tap installs, else Σ `ad_installs`; a source "sends" them when any of its rows of the month carries one, since a
 * zero is never stored) and Σ `trials_started_by_install` (Adapty, install day in the month). The paid step is the
 * campaign numbers' `paidSubscribers`.
 */
async function loadFunnelCounts(
  executor: FinanceDbExecutor,
  companyId: string,
  campaignIds: readonly string[],
  view: BusinessMonthDays,
): Promise<Map<string, FunnelCounts>> {
  const counts = new Map<string, FunnelCounts>();
  if (campaignIds.length === 0 || view.throughDay === null) return counts;
  const rows = await executor
    .select({
      campaignId: businessMeasures.businessCampaignId,
      sourceId: businessMeasures.sourceId,
      metric: businessMeasures.metric,
      total: sql<string>`sum(${businessMeasures.value})::text`,
    })
    .from(businessMeasures)
    .where(
      and(
        eq(businessMeasures.companyId, companyId),
        inArray(businessMeasures.metric, [...FUNNEL_METRICS]),
        inArray(businessMeasures.businessCampaignId, [...campaignIds]),
        gte(businessMeasures.day, view.firstDay),
        lte(businessMeasures.day, view.throughDay),
      ),
    )
    .groupBy(businessMeasures.businessCampaignId, businessMeasures.sourceId, businessMeasures.metric);
  const tapSources = new Set(rows.filter((row) => row.metric === "ad_tap_installs" && row.sourceId).map((row) => row.sourceId as string));
  const raw = new Map<string, { taps: number; tapInstalls: number; installs: number; trials: number; sources: Set<string> }>();
  for (const row of rows) {
    const id = row.campaignId as string;
    const entry = raw.get(id) ?? { taps: 0, tapInstalls: 0, installs: 0, trials: 0, sources: new Set<string>() };
    const value = countOf(row.total);
    if (row.metric === "ad_taps") entry.taps += value;
    else if (row.metric === "ad_tap_installs") entry.tapInstalls += value;
    else if (row.metric === "ad_installs") entry.installs += value;
    else entry.trials += value;
    if (DEVICE_METRICS.has(row.metric) && row.sourceId) entry.sources.add(row.sourceId);
    raw.set(id, entry);
  }
  for (const [id, entry] of raw) {
    const usesTapInstalls = [...entry.sources].some((sourceId) => tapSources.has(sourceId));
    counts.set(id, { taps: entry.taps, downloads: usesTapInstalls ? entry.tapInstalls : entry.installs, trials: entry.trials, usesTapInstalls });
  }
  return counts;
}

/** The funnel input of a campaign: its month spend, counts and whether it is early by age (its paid step pending). */
function funnelInputOf(numbers: BusinessCampaignNumbers, counts: FunnelCounts | undefined): BusinessFunnelInput {
  return {
    id: numbers.campaignId,
    channel: numbers.channel,
    spendCents: numbers.monthSpendCents,
    taps: counts?.taps ?? 0,
    downloads: counts?.downloads ?? 0,
    trials: counts?.trials ?? 0,
    paid: numbers.paidSubscribers ?? 0,
    early: numbers.verdict.ageDays < numbers.rule.earlyAgeDays,
  };
}

/** `new_paid_subscribers` of the month by day, product and acquisition (the total picture's subscriber counts, §4.6). */
async function loadNewSubscriberGains(executor: FinanceDbExecutor, companyId: string, view: BusinessMonthDays): Promise<BusinessSubscriberGain[]> {
  if (view.throughDay === null) return [];
  const rows = await executor
    .select({
      day: businessMeasures.day,
      projectId: businessMeasures.projectId,
      acquisition: businessMeasures.acquisition,
      value: sql<string>`sum(${businessMeasures.value})::text`,
    })
    .from(businessMeasures)
    .where(
      and(
        eq(businessMeasures.companyId, companyId),
        eq(businessMeasures.metric, "new_paid_subscribers"),
        gte(businessMeasures.day, view.firstDay),
        lte(businessMeasures.day, view.throughDay),
      ),
    )
    .groupBy(businessMeasures.day, businessMeasures.projectId, businessMeasures.acquisition);
  return rows.map((row) => ({
    day: row.day,
    projectId: row.projectId,
    acquisition: (row.acquisition as BusinessSubscriberGain["acquisition"]) ?? null,
    value: countOf(row.value),
  }));
}

/** Areas measured by the total method that spent in the month, with their lifetime spend and first spend day (§4.6). */
async function loadTotalMethodAreas(executor: FinanceDbExecutor, companyId: string, clock: ReturnsClock) {
  const areas = await executor
    .select({
      id: businessAreas.id,
      name: businessAreas.name,
      channel: businessAreas.channel,
      projectId: businessAreas.projectId,
      returnTargetRatio: businessAreas.returnTargetRatio,
    })
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.returnMeasure, "total_method")));
  if (areas.length === 0 || clock.view.throughDay === null) return [];
  const spend = await executor
    .select({
      areaId: businessLedgerEntries.areaId,
      total: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
      month: sql<string>`coalesce(sum(${businessLedgerEntries.usdCents}) filter (where ${businessLedgerEntries.day} >= ${clock.view.firstDay}::date and ${businessLedgerEntries.day} <= ${clock.view.throughDay}::date), 0)::text`,
      firstDay: sql<string | null>`(min(${businessLedgerEntries.day}) filter (where ${businessLedgerEntries.usdCents} > 0))::text`,
    })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.areaId, areas.map((area) => area.id)),
        isNull(businessLedgerEntries.voidedAt),
        lte(businessLedgerEntries.day, clock.asOf),
      ),
    )
    .groupBy(businessLedgerEntries.areaId);
  const byArea = new Map(spend.map((row) => [row.areaId as string, row]));
  return areas.flatMap((area) => {
    const row = byArea.get(area.id);
    if (!row || compareCents(row.month, 0) <= 0) return [];
    return [{ area, monthCents: normalizeCents(row.month), lifetimeCents: normalizeCents(row.total), firstDay: row.firstDay }];
  });
}

/** Sources by name (Turkish order), then id. */
function compareSources(a: ReturnsSource, b: ReturnsSource): number {
  return a.name.localeCompare(b.name, "tr") || (a.sourceId < b.sourceId ? -1 : 1);
}

/**
 * The company's automatic sources (server pull and device push) with their computed status (§7.2). Fork (finance)
 * AppsFlyer (doc §8.9): only sources that carry money; an attribution source is never a money source of Getiri.
 */
async function loadReturnsSources(executor: FinanceDbExecutor, companyId: string, now: Date): Promise<ReturnsSource[]> {
  const rows = await listBusinessSources(executor, companyId);
  return rows
    // Fork (finance) AdMob and DigitalOcean (design note §2.5): in-app ad income and server cost are company money outside
    // campaign returns, so only sources whose data feeds returns are listed (`businessSourceFeedsReturns`).
    .filter((row) => (row.mode === "server_pull" || row.mode === "device_push") && businessSourceFeedsReturns(row.service as BusinessSourceService))
    .map((row) => ({
      sourceId: row.id,
      name: row.name,
      displayStatus: computeSourceDisplayStatus(row, now).displayStatus as BusinessSourceDisplayStatus,
      lastDataDay: row.lastDataDay,
      projectId: row.projectId,
      service: row.service,
    }))
    .sort(compareSources);
}

async function loadProductNames(executor: FinanceDbExecutor, companyId: string, ids: Iterable<string | null>): Promise<Array<{ projectId: string; name: string }>> {
  const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return [];
  const rows = await executor
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), inArray(projects.id, wanted)));
  return rows
    .map((row) => ({ projectId: row.id, name: row.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || (a.projectId < b.projectId ? -1 : 1));
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * The row's stop decision at `now` (decision C of the phase-2 review, 2026-11-29): a "Devam et" carries the end of its
 * 14-day wait (`reopenAfter`), so the screens show the day and offer no new card before it; once the wait has ended the
 * decision clears by itself (null) and the verdict's advice comes back, as the attention list and `POST /campaign-stops`
 * already read it. An open card and a "Durdur" stand until a newer card (`reopenAfter` null).
 */
function decisionOf(decision: BusinessCampaignStopDecision | undefined, now: Date): BusinessReturnsRow["decision"] {
  if (!decision || !stopDecisionStands(decision, now)) return null;
  return {
    linkId: decision.linkId,
    interactionId: decision.interactionId,
    state: decision.state,
    ...(decision.answer ? { answer: decision.answer } : {}),
    reopenAfter: decision.answer === "keep" ? decision.reopenAfter : null,
  };
}

/** An ad campaign's row from its numbers (§4.4–§4.5) and its stop decision as it stands at `now`. */
export function businessAdReturnsRow(numbers: BusinessCampaignNumbers, decision: BusinessCampaignStopDecision | undefined, now: Date): BusinessReturnsRow {
  return {
    id: numbers.campaignId,
    kind: "ad_campaign",
    name: numbers.name,
    projectIds: numbers.projectId ? [numbers.projectId] : [],
    areaId: numbers.areaId,
    channel: numbers.channel,
    monthSpendCents: numbers.monthSpendCents,
    paidSubscribers: numbers.paidSubscribers,
    costPerSubscriberCents: numbers.costPerSubscriberCents,
    monthInstalls: numbers.monthInstalls,
    costPerInstallCents: numbers.costPerInstallCents,
    ratios: numbers.ratios,
    estimated: false,
    payback: numbers.payback,
    verdict: numbers.verdict.verdict,
    verdictFrom: numbers.verdict.verdictFrom,
    verdictSample: numbers.verdict.sample ?? null,
    brandSearch: numbers.brandSearch,
    decision: decisionOf(decision, now),
    ageDays: numbers.verdict.ageDays,
    lifetimeSpendCents: numbers.lifetimeSpendCents,
  };
}

/**
 * A Paperclip campaign's row (§4.9) from the numbers of its "Para" tab: its cost to date (the campaign's money is
 * measured per campaign, not per month, so `monthSpendCents` and `lifetimeSpendCents` both carry it), its revenue,
 * flat ratio, payback day (day 1 = the start) and verdict. Its products are its own and its screens'.
 */
function paperclipRow(item: BusinessCampaignItemRow, money: BusinessCampaignMoneyNumbers): BusinessReturnsRow {
  const calc = money.calc;
  const projectIds = [...new Set([item.projectId, ...money.screens.map((screen) => screen.projectId)])]
    .filter((id): id is string => id !== null)
    .sort();
  return {
    id: item.id,
    kind: "paperclip_campaign",
    name: item.title,
    projectIds,
    areaId: null,
    channel: "paperclip",
    monthSpendCents: calc.totalCostCents,
    paidSubscribers: null,
    costPerSubscriberCents: null,
    revenueCents: calc.revenueCents,
    ratios: { d7: null, d30: null, d60: null },
    ...(calc.ratio === null ? {} : { flatRatio: calc.ratio }),
    estimated: false,
    payback: { day: calc.paybackDay, exact: null },
    verdict: calc.verdict.verdict,
    verdictFrom: calc.verdict.verdictFrom,
    brandSearch: false,
    decision: null,
    ageDays: calc.verdict.ageDays,
    lifetimeSpendCents: calc.totalCostCents,
  };
}

/**
 * Live Paperclip campaigns whose days reach into the month (§4.9 through `computeBusinessCampaignMoney`): days from the
 * start (else the first revenue day) to the end (else asOfDay) that meet the month's complete days, with cost or
 * revenue. A campaign whose start is not known yet (no start date, no revenue) shows in the month of asOfDay.
 */
async function loadPaperclipRows(
  executor: FinanceDbExecutor,
  context: BusinessReturnsContext,
  clock: ReturnsClock,
): Promise<{ rows: BusinessReturnsRow[]; sharedAdSpend: BusinessReturnsData["sharedAdSpend"] }> {
  const { view } = clock;
  const sharedAdSpend: BusinessReturnsData["sharedAdSpend"] = new Map();
  if (view.throughDay === null) return { rows: [], sharedAdSpend };
  const items = await executor
    .select()
    .from(roadmapItems)
    .where(
      and(
        eq(roadmapItems.companyId, context.companyId),
        eq(roadmapItems.kind, "campaign"),
        isNull(roadmapItems.archivedAt),
        or(isNull(roadmapItems.startDate), lte(roadmapItems.startDate, view.throughDay)),
        or(isNull(roadmapItems.targetDate), gte(roadmapItems.targetDate, view.firstDay)),
      ),
    );
  const rows: BusinessReturnsRow[] = [];
  for (const item of items) {
    const money = await computeBusinessCampaignMoney(executor, { companyId: context.companyId, settings: context.settings, item, now: context.now });
    const reaches = money.startDay === null
      ? view.throughDay === clock.asOf
      : money.startDay <= view.throughDay && (money.endDay ?? clock.asOf) >= view.firstDay;
    const hasMoney = compareCents(money.calc.totalCostCents, 0) > 0 || compareCents(money.calc.revenueCents, 0) > 0;
    if (!reaches || !hasMoney) continue;
    rows.push(paperclipRow(item, money));
    // The linked ad spend this cost shares with the ad rows: their month days inside the campaign's ad window (its start
    // date, else open, to its end, else asOfDay), the window `computeBusinessCampaignMoney` counts ad cost in.
    const adIds = money.linked.filter((row) => row.kind === "ad_campaign").map((row) => row.id);
    const from = item.startDate && item.startDate > view.firstDay ? item.startDate : view.firstDay;
    const windowEnd = money.endDay !== null && money.endDay < clock.asOf ? money.endDay : clock.asOf;
    const to = windowEnd < view.throughDay ? windowEnd : view.throughDay;
    if (adIds.length === 0 || from > to) continue;
    const shared = await executor
      .select({ campaignId: businessLedgerEntries.businessCampaignId, cents: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
      .from(businessLedgerEntries)
      .where(and(
        eq(businessLedgerEntries.companyId, context.companyId),
        inArray(businessLedgerEntries.businessCampaignId, adIds),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, from),
        lte(businessLedgerEntries.day, to),
      ))
      .groupBy(businessLedgerEntries.businessCampaignId);
    sharedAdSpend.set(item.id, shared.flatMap((row) => (row.campaignId ? [{ campaignId: row.campaignId, cents: normalizeCents(row.cents) }] : [])));
  }
  return { rows, sharedAdSpend };
}

/** Open decision first, ads by spend, then the rest by spend; ties by name (Turkish order) and id. */
function compareRows(a: BusinessReturnsRow, b: BusinessReturnsRow): number {
  const open = (row: BusinessReturnsRow) => (row.decision?.state === "open" ? 0 : 1);
  const ad = (row: BusinessReturnsRow) => (row.kind === "ad_campaign" ? 0 : 1);
  return open(a) - open(b)
    || ad(a) - ad(b)
    || compareCents(b.monthSpendCents, a.monthSpendCents)
    || a.name.localeCompare(b.name, "tr")
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// ---------------------------------------------------------------------------
// GET /returns
// ---------------------------------------------------------------------------

/** Ad campaigns of the view: spend in the month, or an open stop card (a decision row is always shown). */
async function viewCampaignNumbers(executor: FinanceDbExecutor, context: BusinessReturnsContext, clock: ReturnsClock, extraIds: readonly string[] = []) {
  const decisions = await loadCampaignStopDecisions(executor, context.companyId);
  const openCampaignIds = [...decisions.entries()].filter(([, decision]) => decision.state === "open").map(([campaignId]) => campaignId);
  const spendIds = await loadBusinessMonthAdCampaignIds(executor, context.companyId, clock.view);
  const ids = [...new Set([...spendIds, ...openCampaignIds, ...extraIds])];
  const numbers = await loadBusinessCampaignNumbers(executor, {
    companyId: context.companyId,
    settings: context.settings,
    campaignIds: ids,
    now: context.now,
    month: context.month,
  });
  const adNumbers = [...numbers.campaigns.values()].filter((entry) => entry.kind === "ad_campaign");
  return { decisions, spendIds: new Set(spendIds), openCampaignIds: new Set(openCampaignIds), adNumbers };
}

/**
 * Every row, the ads' curve inputs, the total pictures, the products and the sources of the month (no filter), inside
 * the caller's snapshot. Other services may read it (the room's money tab, the all-companies counts).
 */
export async function loadBusinessReturnsData(executor: FinanceDbExecutor, context: BusinessReturnsContext): Promise<BusinessReturnsData> {
  const clock = returnsClock(context);
  const basis = businessIncomeBasisOf(context.settings);
  const rule = businessCompanyVerdictRule(context.settings);
  const { decisions, spendIds, openCampaignIds, adNumbers } = await viewCampaignNumbers(executor, context, clock);
  const shown = adNumbers.filter((entry) => spendIds.has(entry.campaignId) || openCampaignIds.has(entry.campaignId));
  const rows: BusinessReturnsRow[] = shown.map((entry) => businessAdReturnsRow(entry, decisions.get(entry.campaignId), context.now));
  // Fork (finance) plan 2026-12-04 Faz 2: each ad row's 1-year forecast, beside its 60-day verdict (K6); only for the
  // readers that show it (Getiri), not for the month close or the all-companies summary.
  if (context.forecasts) {
    attachBusinessForecasts(rows, await loadBusinessCampaignForecasts(executor, { companyId: context.companyId, settings: context.settings, asOfDay: clock.asOf, basis, numbers: shown }));
  }

  const paperclip = await loadPaperclipRows(executor, context, clock);
  rows.push(...paperclip.rows);

  const ledgerRows = clock.view.throughDay === null
    ? []
    : await loadFinanceLedgerAggregates(executor, context.companyId, clock.view.firstDay, clock.view.throughDay);
  const gains = await loadNewSubscriberGains(executor, context.companyId, clock.view);
  const pictureOf = (projectId?: string) =>
    totalPicture({ month: context.month, asOfDay: clock.asOf, incomeBasis: basis, rows: ledgerRows, newSubscribers: gains, ...(projectId ? { projectId } : {}) });

  // Rows without ads (§4.6): the product's total ratio (the company's for an area without a product), estimated.
  const pictures = new Map<string, BusinessTotalPicture>([["all", pictureOf()]]);
  const pictureFor = (projectId: string | null): BusinessTotalPicture => {
    const key = projectId ?? "all";
    let picture = pictures.get(key);
    if (!picture) {
      picture = pictureOf(key);
      pictures.set(key, picture);
    }
    return picture;
  };
  for (const { area, monthCents, lifetimeCents, firstDay } of await loadTotalMethodAreas(executor, context.companyId, clock)) {
    const totalRatio = pictureFor(area.projectId).ratio;
    const verdict = totalMethodVerdict({
      totalRatio,
      startDay: firstDay,
      asOfDay: clock.asOf,
      lifetimeSpendCents: lifetimeCents,
      rule: businessCompanyVerdictRule(context.settings, area.returnTargetRatio),
    });
    rows.push({
      id: area.id,
      kind: "non_ad",
      name: area.name,
      projectIds: area.projectId ? [area.projectId] : [],
      areaId: area.id,
      channel: area.channel,
      monthSpendCents: monthCents,
      paidSubscribers: null,
      costPerSubscriberCents: null,
      ratios: { d7: null, d30: null, d60: null },
      ...(totalRatio === null ? {} : { flatRatio: totalRatio }),
      estimated: true,
      payback: { day: null, exact: null },
      verdict: verdict.verdict,
      verdictFrom: verdict.verdictFrom,
      brandSearch: false,
      decision: null,
      ageDays: verdict.ageDays,
      lifetimeSpendCents: lifetimeCents,
    });
  }
  rows.sort(compareRows);

  const products = await loadProductNames(executor, context.companyId, [
    ...rows.flatMap((row) => row.projectIds),
    ...ledgerRows.filter((row) => inMonth(row.day, clock.view)).map((row) => row.projectId),
    ...gains.map((gain) => gain.projectId),
  ]);
  const totalPictures: Record<string, BusinessTotalPicture> = { all: pictures.get("all")! };
  for (const product of products) totalPictures[product.projectId] = pictureFor(product.projectId);

  return {
    month: context.month,
    asOfDay: clock.asOf,
    basis,
    rule,
    rows,
    adInputs: await loadAdInputs(executor, context.companyId, shown.map((entry) => entry.campaignId), clock),
    totalPicture: totalPictures,
    products,
    sources: await loadReturnsSources(executor, context.companyId, context.now),
    sharedAdSpend: paperclip.sharedAdSpend,
  };
}

/** The `GET /returns` body from the loaded data and the filters (pure). */
export function businessReturnsViewOf(data: BusinessReturnsData, filters: BusinessReturnsFilters = {}): BusinessReturnsView {
  const areaRows = filters.areaId === undefined ? data.rows : data.rows.filter((row) => row.areaId === filters.areaId);
  const rows = filters.projectId === undefined ? areaRows : areaRows.filter((row) => row.projectIds.includes(filters.projectId as string));
  const adRows = rows.filter((row) => row.kind === "ad_campaign");
  // Phase-2 integration: a losing ad row's spend counts once, never again inside a losing Paperclip campaign's cost.
  const losingAds = new Set(adRows.filter((row) => row.verdict === "losing").map((row) => row.id));
  const lossShare = (row: BusinessReturnsRow) =>
    row.kind !== "paperclip_campaign"
      ? row.monthSpendCents
      : subtractCents(row.monthSpendCents, sumCents((data.sharedAdSpend.get(row.id) ?? []).filter((entry) => losingAds.has(entry.campaignId)).map((entry) => entry.cents)));
  const adReturn30 = returnRatioAt(
    returnCurve({
      cohorts: adRows.flatMap((row) => data.adInputs.get(row.id)?.cohorts ?? []),
      spend: adRows.flatMap((row) => data.adInputs.get(row.id)?.spend ?? []),
      asOfDay: data.asOfDay,
      basis: data.basis,
      ages: [30],
    }).curve,
    30,
  );
  return {
    month: data.month,
    asOfDay: data.asOfDay,
    basis: data.basis,
    rule: {
      verdictDays: data.rule.verdictDays,
      profitableMin: data.rule.profitableMin,
      borderlineMin: data.rule.borderlineMin,
      earlyAgeDays: data.rule.earlyAgeDays,
      earlySpendMinCents: normalizeCents(data.rule.earlySpendMinCents),
    },
    summary: {
      adSpendCents: sumCents(adRows.map((row) => row.monthSpendCents)),
      adCampaignCount: adRows.filter((row) => compareCents(row.monthSpendCents, 0) > 0).length,
      adReturn30,
      lossSpendCents: sumCents(rows.filter((row) => row.verdict === "losing").map((row) => lossShare(row))),
      verdictCounts: countVerdicts(rows.map((row) => row.verdict)),
    },
    products: data.products.map((product) => ({
      projectId: product.projectId,
      name: product.name,
      rowCount: areaRows.filter((row) => row.projectIds.includes(product.projectId)).length,
    })),
    totalPicture: data.totalPicture,
    rows,
    sources: data.sources
      .filter((source) => filters.projectId === undefined || source.projectId === null || source.projectId === filters.projectId)
      .map(({ sourceId, name, displayStatus, lastDataDay }) => ({ sourceId, name, displayStatus, lastDataDay })),
  };
}

/**
 * Decision 6 of phase 1b on every name of the view (decision A of the phase-2 review, 2026-11-29). For a viewer who is not
 * an owner, a product they may not read in the company loses its name (`products[].name` null), and so does each automatic
 * source of such a product, whose stored name ("<service> · <product>" when the owner typed none) would name it: the source
 * keeps its id, status and last data day under its service's label ("Adapty"), re-sorted so its place in the list says
 * nothing either. One `project:read` check per product with the helper of `GET /areas` and `GET /budgets`
 * (`hideUnreadableProjectNames`); agents follow the same rule; owners see every name.
 */
async function hideUnreadableReturnsNames(db: Db, companyId: string, reader: BusinessReturnsReader, data: BusinessReturnsData): Promise<BusinessReturnsData> {
  if (reader.viewer.role === "owner") return data;
  const checked = await hideUnreadableProjectNames(db, { actor: reader.actor, viewer: reader.viewer, companyId }, [
    ...data.products.map((product) => ({ key: `product:${product.projectId}`, projectId: product.projectId, projectName: product.name })),
    ...data.sources.map((source) => ({ key: `source:${source.sourceId}`, projectId: source.projectId, projectName: source.projectId === null ? null : source.name })),
  ]);
  const hidden = new Set(checked.filter((item) => item.projectId !== null && item.projectName === null).map((item) => item.key));
  const serviceLabel = (service: string) => BUSINESS_SOURCE_SERVICES[service as BusinessSourceService]?.tr ?? service;
  return {
    ...data,
    products: data.products.map((product) => (hidden.has(`product:${product.projectId}`) ? { ...product, name: null } : product)),
    sources: data.sources
      .map((source) => (hidden.has(`source:${source.sourceId}`) ? { ...source, name: serviceLabel(source.service) } : source))
      .sort(compareSources),
  };
}

/**
 * `GET /returns?month=&projectId=&areaId=` (§6.4), read in one snapshot. Call it after the route settled ended cards.
 * `reader` names the caller, so a viewer who is not an owner gets no name of a product they may not read (decision 6).
 */
export async function buildBusinessReturnsView(
  db: Db,
  input: BusinessReturnsContext & { filters?: BusinessReturnsFilters; reader?: BusinessReturnsReader },
): Promise<BusinessReturnsView> {
  const { filters, reader, ...context } = input;
  const data = await inFinanceReadSnapshot(db, (tx) => loadBusinessReturnsData(tx, { ...context, forecasts: true }));
  return businessReturnsViewOf(reader ? await hideUnreadableReturnsNames(db, context.companyId, reader, data) : data, filters ?? {});
}

// ---------------------------------------------------------------------------
// GET /returns/campaigns/:campaignId
// ---------------------------------------------------------------------------

/**
 * The campaign's month by country: spend, taps, the download step (tap installs or total installs, as the funnel counts
 * them) and paid subscribers where per-country rows exist. Rows without a country stay out (only the funnel counts them).
 */
async function loadCountryTable(
  executor: FinanceDbExecutor,
  companyId: string,
  campaignId: string,
  view: BusinessMonthDays,
  usesTapInstalls: boolean,
): Promise<BusinessReturnDetail["countries"]> {
  if (view.throughDay === null) return [];
  const spendRows = await executor
    .select({ country: businessLedgerEntries.country, cents: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        eq(businessLedgerEntries.businessCampaignId, campaignId),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        isNotNull(businessLedgerEntries.country),
        gte(businessLedgerEntries.day, view.firstDay),
        lte(businessLedgerEntries.day, view.throughDay),
      ),
    )
    .groupBy(businessLedgerEntries.country);
  const measureRows = await executor
    .select({
      country: businessMeasures.country,
      metric: businessMeasures.metric,
      total: sql<string>`sum(${businessMeasures.value})::text`,
    })
    .from(businessMeasures)
    .where(
      and(
        eq(businessMeasures.companyId, companyId),
        eq(businessMeasures.businessCampaignId, campaignId),
        inArray(businessMeasures.metric, ["ad_taps", "ad_tap_installs", "ad_installs", "new_paid_by_install"]),
        isNotNull(businessMeasures.country),
        gte(businessMeasures.day, view.firstDay),
        lte(businessMeasures.day, view.throughDay),
      ),
    )
    .groupBy(businessMeasures.country, businessMeasures.metric);
  const table = new Map<string, { spend: string[]; taps: number; tapInstalls: number; installs: number; paid: number | null }>();
  const entryOf = (country: string) => {
    const entry = table.get(country) ?? { spend: [], taps: 0, tapInstalls: 0, installs: 0, paid: null };
    table.set(country, entry);
    return entry;
  };
  for (const row of spendRows) entryOf(row.country as string).spend.push(row.cents);
  for (const row of measureRows) {
    const entry = entryOf(row.country as string);
    const value = countOf(row.total);
    if (row.metric === "ad_taps") entry.taps += value;
    else if (row.metric === "ad_tap_installs") entry.tapInstalls += value;
    else if (row.metric === "ad_installs") entry.installs += value;
    else entry.paid = (entry.paid ?? 0) + value;
  }
  return [...table.entries()]
    .map(([country, entry]) => ({
      country,
      spendCents: sumCents(entry.spend),
      taps: entry.taps,
      installs: usesTapInstalls ? entry.tapInstalls : entry.installs,
      paidSubscribers: entry.paid,
      ratio60: null,
      verdict: null,
    }))
    .sort((a, b) => compareCents(b.spendCents, a.spendCents) || (a.country < b.country ? -1 : a.country > b.country ? 1 : 0));
}

/**
 * The campaign's freshness: the latest day both its spend source and its product's revenue (Adapty) sources reached,
 * and whether any of them shows "Gecikti".
 */
function freshnessOf(sources: readonly ReturnsSource[], numbers: BusinessCampaignNumbers, spendSourceId: string): BusinessReturnDetail["freshness"] {
  const relevant = sources.filter(
    (source) => source.sourceId === spendSourceId || (source.service === "adapty" && (source.projectId === null || source.projectId === numbers.projectId)),
  );
  const days = relevant.map((source) => source.lastDataDay);
  const lastDataDay = days.length === 0 || days.some((day) => day === null)
    ? null
    : (days as BusinessDay[]).reduce((earliest, day) => (day < earliest ? day : earliest));
  return { lastDataDay, late: relevant.some((source) => source.displayStatus === "late") };
}

/**
 * `GET /returns/campaigns/:campaignId?month=` (§6.4) for one ad campaign of the company (404 for another kind, another
 * company's or an unknown campaign), read in one snapshot. Call it after the route settled ended cards.
 */
export async function buildBusinessReturnDetail(
  db: Db,
  input: BusinessReturnsContext & {
    campaignId: string;
    /** Fork (finance campaign panel, 2026-12-03): install days a person picked (`?from&to`); null = the default. */
    window?: CampaignWindow | null;
  },
): Promise<BusinessReturnDetail> {
  const { campaignId, window: pickedWindow, ...context } = input;
  return inFinanceReadSnapshot(db, async (tx) => {
    const [campaign] = await tx
      .select({
        id: businessCampaigns.id,
        sourceId: businessCampaigns.sourceId,
        roadmapItemId: businessCampaigns.roadmapItemId,
        externalId: businessCampaigns.externalId,
        channel: businessCampaigns.channel,
        providerStatus: businessCampaigns.providerStatus,
        countries: businessCampaigns.countries,
        firstSeenDay: businessCampaigns.firstSeenDay,
        lastSeenDay: businessCampaigns.lastSeenDay,
      })
      .from(businessCampaigns)
      .where(and(eq(businessCampaigns.companyId, context.companyId), eq(businessCampaigns.id, campaignId), eq(businessCampaigns.kind, "ad_campaign")));
    if (!campaign) throw financeError("not_found", "Kampanya bulunamadı");
    const clock = returnsClock(context);
    const { decisions, spendIds, adNumbers } = await viewCampaignNumbers(tx, context, clock, [campaign.id]);
    const own = adNumbers.find((entry) => entry.campaignId === campaign.id);
    if (!own) throw financeError("not_found", "Kampanya bulunamadı");
    // §4.7: the campaign against the other campaigns of its channel with spend in the month.
    const compared = adNumbers.filter((entry) => entry.campaignId === campaign.id || spendIds.has(entry.campaignId));
    const counts = await loadFunnelCounts(tx, context.companyId, compared.map((entry) => entry.campaignId), clock.view);
    const funnel: BusinessFunnelStep[] = funnelFor(compared.map((entry) => funnelInputOf(entry, counts.get(entry.campaignId))))[campaign.id] ?? [];
    const sources = await loadReturnsSources(tx, context.companyId, context.now);
    // The linked Paperclip campaign's money: the numbers of its "Para" tab (archived campaigns stay readable there too).
    let money: BusinessReturnDetail["money"] = null;
    if (campaign.roadmapItemId) {
      const [item] = await tx
        .select()
        .from(roadmapItems)
        .where(and(eq(roadmapItems.companyId, context.companyId), eq(roadmapItems.id, campaign.roadmapItemId), eq(roadmapItems.kind, "campaign")));
      if (item) {
        const linked = await computeBusinessCampaignMoney(tx, { companyId: context.companyId, settings: context.settings, item, now: context.now });
        money = {
          ...linked.calc,
          roadmapItemId: item.id,
          title: item.title,
          startDate: linked.startDay,
          targetRatio: linked.shownBudget?.targetRatio ?? null,
        };
      }
    }
    // Fork (finance campaign panel, 2026-12-03): the install days the curve and the days count. The default is the
    // 120-day look-back, from the campaign's start when it is younger; a picked window stops at the last complete day.
    const startDay = own.startDay ?? null;
    const window: CampaignWindow = pickedWindow
      ? { fromDay: pickedWindow.fromDay, throughDay: pickedWindow.throughDay < clock.asOf ? pickedWindow.throughDay : clock.asOf }
      : { fromDay: startDay && startDay > clock.lookbackFrom ? startDay : clock.lookbackFrom, throughDay: clock.asOf };
    const curveOf = pickedWindow
      ? await loadCampaignWindowCurve(tx, {
          companyId: context.companyId,
          campaignId: campaign.id,
          window,
          asOfDay: clock.asOf,
          basis: businessIncomeBasisOf(context.settings),
        })
      : { curve: own.curve, incomplete: own.incomplete, payback: own.payback };
    // Fork (finance) plan 2026-12-04 Faz 2: the campaign's 1-year forecast on its own row.
    const row = businessAdReturnsRow(own, decisions.get(campaign.id), context.now);
    attachBusinessForecasts([row], await loadBusinessCampaignForecasts(tx, {
      companyId: context.companyId, settings: context.settings, asOfDay: clock.asOf, basis: businessIncomeBasisOf(context.settings), numbers: [own],
    }));
    return {
      month: context.month,
      asOfDay: clock.asOf,
      row,
      curve: curveOf.curve,
      incomplete: curveOf.incomplete,
      payback: curveOf.payback,
      campaign: {
        externalId: campaign.externalId,
        channel: campaign.channel,
        providerStatus: campaign.providerStatus ?? null,
        countries: [...(campaign.countries ?? [])],
        firstSeenDay: campaign.firstSeenDay ?? null,
        lastSeenDay: campaign.lastSeenDay ?? null,
        startDay,
      },
      window: { ...window, picked: Boolean(pickedWindow) },
      daily: await loadCampaignDaily(tx, { companyId: context.companyId, campaignId: campaign.id, window }),
      funnel,
      countries: await loadCountryTable(tx, context.companyId, campaign.id, clock.view, counts.get(campaign.id)?.usesTapInstalls ?? false),
      links: { areaId: own.areaId, roadmapItemId: campaign.roadmapItemId },
      freshness: freshnessOf(sources, own, campaign.sourceId),
      money,
    };
  });
}
