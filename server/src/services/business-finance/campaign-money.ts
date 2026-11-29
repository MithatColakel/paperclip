/**
 * Fork (finance): Paperclip campaign money, the campaign "Para" tab (doc/business-finance.md §4.9, §6.4, §5.2; plan
 * §5.11). One roadmap item of `kind = 'campaign'`:
 *
 * - **Budget**: the campaign's own `business_budgets` row (`roadmap_item_id`, no month): the approved one, else the
 *   requested one, else the latest draft; its `target_ratio` is the campaign's own target, shown next to the verdict
 *   (informational: the verdict uses the company's §4.5 rule). Review 2, decision E: a target saved before the campaign
 *   has a budget lives on a target-only row (`isBusinessCampaignTargetRow`), which gives the target and is never shown
 *   as a budget. Review 2 #12: next to an approved or requested budget the view also sends the campaign's live draft
 *   (`draft`, `businessCampaignLiveDraft`), so a draft saved after an approval reaches a person.
 * - **Cost**, all through `asOfDay` (yesterday in the finance time zone):
 *   - manual: the non-voided expense entries a person booked on the campaign (`roadmap_item_id`), one line per category,
 *     area and person (no vendor or note, because authorized agents read this view, as on Bütçe);
 *   - agent: `cost_events` of the tasks linked directly to the campaign (`roadmap_item_issues`, kind `campaign`; sub-tasks
 *     are not walked, tasks the viewer may not open count too: §13.3 item 12), read as text, bounded from the month of
 *     the first linked task's creation to the end of `asOfDay` (the `(company_id, occurred_at)` index limits the scan;
 *     `cost_events.issue_id` has no index), one line per agent. Agent cost is never added to an area's spend nor to the
 *     P&L again (§13.3 item 11): it appears only here;
 *   - ad (phase 2): the spend of the ad campaigns linked to the campaign (`business_campaigns.roadmap_item_id`), on the
 *     campaign's days (from its start date when set, to its end and `asOfDay`), one line per ad campaign and area. It is
 *     part of the total cost and the verdict, never of the budget use (that budget pays for preparation; ad spend has its
 *     area's budget). A row booked on the campaign that also names a linked ad campaign inside those days counts once,
 *     as ad spend.
 * - **Revenue**: `screen_revenue_net` (gross basis: `screen_revenue_gross`) of the campaign's `adapty_screen` rows,
 *   summed per day over the campaign's days: from its start date (else its first day with screen revenue) to its end
 *   (target date, else the day it was completed, else open) and never past `asOfDay` or the last day every screen's live
 *   source delivered (`last_data_day`). Later days are `null` ("bekleniyor"); a delivered day without a row is 0.
 * - **Baseline** (always estimated): the average daily new-subscription income of the screens' products over the days of
 *   the 7 before the start that have data (review 2 #10: a day every product's Adapty source delivered, marked by its
 *   end-of-day subscriber snapshot; a delivered day without income counts as 0, a day without data never does;
 *   `campaignBaselinePerDay`, categories of the basis from `businessBasisIncomeCategories`); null while those days are
 *   not complete, without screens, without a known start, or when none of them has data.
 * - **Verdict**, payback, ratios, budget use: the shared `campaignMoney` (§4.9: payback on total revenue, day 1 = the
 *   start; verdict by §4.5 with the total cost as spend, so a campaign stays "Erken" until it is `verdictDays` old).
 *
 * This file only reads. `PUT …/money-settings` (the screens and the target) is in `campaign-money-settings.ts`, split
 * out to keep both files under the 1,000-line cap, like `budgets.ts` and `budget-writes.ts`.
 *
 * Every query filters by `company_id` (H5). Nothing here pauses or stops anything (H4).
 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessDataSources,
  businessDecisionLinks,
  businessLedgerEntries,
  businessMeasures,
  costEvents,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_LEDGER_CATEGORIES,
  addDays,
  asOfDay as financeAsOfDay,
  businessBasisIncomeCategories,
  businessDayStartUtc,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  businessVerdictRule,
  campaignBaselinePerDay,
  campaignMoney,
  compareCents,
  dayDiff,
  localDay,
  monthWindow,
  normalizeCents,
  percent,
  sumCents,
  type BusinessBudgetStatus,
  type BusinessCampaignMoney,
  type BusinessCampaignMoneyCalc,
  type BusinessCents,
  type BusinessDay,
  type BusinessDecisionLinkKind,
  type BusinessIncomeBasis,
  type BusinessLedgerCategory,
  type BusinessMonth,
  type BusinessScreenFilter,
  type BusinessVerdictRule,
} from "@paperclipai/shared";
import type { AuthorizationActor } from "../authorization.js";
import { financeError, type BusinessFinanceSettingsRow, type FinanceViewer } from "./access.js";
import { hideUnreadableProjectNames } from "./areas.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";
import { inFinanceReadSnapshot } from "./summary.js";

export type BusinessCampaignItemRow = typeof roadmapItems.$inferSelect;
type BudgetRow = typeof businessBudgets.$inferSelect;
type CampaignRow = typeof businessCampaigns.$inferSelect;

/** The longest daily list one read returns (a longer campaign is paged with `?month=`). */
export const BUSINESS_CAMPAIGN_DAILY_MAX_DAYS = 92;
/** The label of agent cost that no agent ran (Paperclip's own model calls), the source name of the virtual AI rows. */
const PAPERCLIP_COST_LABEL = "Paperclip (otomatik)";
/** The Turkish fallback label of an agent whose name is not found in the company. */
const AGENT_FALLBACK_LABEL = "Ajan";
const SCREEN_METRICS: Record<BusinessIncomeBasis, "screen_revenue_net" | "screen_revenue_gross"> = {
  net: "screen_revenue_net",
  gross: "screen_revenue_gross",
};
/** The campaign budget rows that are live: the view shows one of them, and the target is written on all of them. */
export const BUSINESS_CAMPAIGN_LIVE_BUDGET_STATUSES: BusinessBudgetStatus[] = ["approved", "requested", "draft"];
/**
 * Review 2 #10: the measure that marks a day a product's Adapty source delivered: its end-of-day subscriber snapshot,
 * written for every day of every window, zeros kept (§8.8.2 #7).
 */
const DELIVERED_DAY_METRIC = "active_paid_subscribers";

/**
 * Review 2, decision E: the campaign's target-only row. A target saved before the campaign has any budget row is kept on
 * a draft of 0 $ that no person or agent drafted or requested (`campaign-money-settings.ts` writes it, under the
 * campaign budget lock). It gives the campaign's target and is never shown as a budget; a draft saved later reuses it
 * (keeping the target), and an approval or a request takes its target as every new campaign budget row does.
 */
export function isBusinessCampaignTargetRow(
  row: Pick<BudgetRow, "status" | "amountCents" | "draftedByUserId" | "draftedByAgentId" | "requestedByUserId">,
): boolean {
  return row.status === "draft"
    && compareCents(row.amountCents, 0) === 0
    && row.draftedByUserId === null
    && row.draftedByAgentId === null
    && row.requestedByUserId === null;
}

/**
 * Review 2 #12: the campaign's live draft while the view shows another row (an approved or a requested budget): its
 * newest draft that is not the target-only row, written after the approval when there is one. An approval leaves the
 * drafts in place, so a draft written before it is history, as on Bütçe (`liveDraft`); `writeTarget` leaves
 * `updated_at` alone, so a target change never moves a draft past an approval. Null while the shown row is the draft
 * itself, or without one. `rows` come newest first (`loadCampaignBudgets`).
 */
function businessCampaignLiveDraft(rows: readonly BudgetRow[], shown: BudgetRow | null, approved: BudgetRow | null): BudgetRow | null {
  if (!shown || shown.status === "draft") return null;
  const draft = rows.find((row) => row.status === "draft" && !isBusinessCampaignTargetRow(row));
  if (!draft) return null;
  return approved && draft.updatedAt.getTime() <= approved.updatedAt.getTime() ? null : draft;
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}
function minDay(a: BusinessDay, b: BusinessDay): BusinessDay {
  return a < b ? a : b;
}
function maxDay(a: BusinessDay, b: BusinessDay): BusinessDay {
  return a > b ? a : b;
}

/** The company's §4.5 verdict rule (settings, or the plan §11 defaults while the owner never saved one). */
export function businessCampaignVerdictRule(settings: BusinessFinanceSettingsRow | null): BusinessVerdictRule {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return businessVerdictRule({
    verdictDays: settings?.verdictDays ?? defaults.verdictDays,
    verdictProfitableMin: settings?.verdictProfitableMin ?? defaults.verdictProfitableMin,
    verdictBorderlineMin: settings?.verdictBorderlineMin ?? defaults.verdictBorderlineMin,
    earlyAgeDays: settings?.earlyAgeDays ?? defaults.earlyAgeDays,
    earlySpendMinCents: settings?.earlySpendMinCents ?? defaults.earlySpendMinCents,
  });
}

/**
 * The campaign of the path: a roadmap item of this company with `kind = 'campaign'` (archived ones included: their
 * money stays readable and their screens editable). 404 `not_found` for a missing item, another company's, or a release.
 */
export async function loadBusinessCampaignItem(
  executor: FinanceDbExecutor,
  companyId: string,
  roadmapItemId: string,
): Promise<BusinessCampaignItemRow> {
  const row = await executor
    .select()
    .from(roadmapItems)
    .where(and(eq(roadmapItems.companyId, companyId), eq(roadmapItems.id, roadmapItemId)))
    .then((rows) => rows[0] ?? null);
  if (!row || row.kind !== "campaign") throw financeError("not_found", "Kampanya bulunamadı");
  return row;
}

// ---------------------------------------------------------------------------
// The numbers (§4.9)
// ---------------------------------------------------------------------------

export interface BusinessCampaignManualGroup {
  category: BusinessLedgerCategory;
  areaId: string | null;
  enteredByUserId: string | null;
  cents: BusinessCents;
  entryCount: number;
}
export interface BusinessCampaignAdGroup {
  campaignId: string;
  areaId: string | null;
  cents: BusinessCents;
}
export interface BusinessCampaignAgentGroup {
  /** Null for Paperclip's own model calls (no agent). */
  agentId: string | null;
  cents: BusinessCents;
  taskCount: number;
}

/** Every number of one campaign, before names and the screen lists are added (`computeBusinessCampaignMoney`). */
export interface BusinessCampaignMoneyNumbers {
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  /** The start date, else the first day with screen revenue; null while neither is known. */
  startDay: BusinessDay | null;
  /** The target date, else the day it was completed; null for an open campaign. */
  endDay: BusinessDay | null;
  budgetRows: BudgetRow[];
  approvedBudget: BudgetRow | null;
  /**
   * The budget row whose target the view shows: approved, else requested, else the latest draft, else the target-only
   * row (review 2, decision E), which `budget` never shows as a budget (`isBusinessCampaignTargetRow`).
   */
  shownBudget: BudgetRow | null;
  /** Review 2 #12: the campaign's live draft next to an approved or requested `shownBudget` (`businessCampaignLiveDraft`). */
  liveDraft: BudgetRow | null;
  linked: CampaignRow[];
  screens: CampaignRow[];
  manual: BusinessCampaignManualGroup[];
  ad: BusinessCampaignAdGroup[];
  agent: BusinessCampaignAgentGroup[];
  manualCents: BusinessCents;
  adCents: BusinessCents;
  agentCents: BusinessCents;
  taskCount: number;
  /** The days the revenue totals cover; both null while no day is measured. */
  revenueFirstDay: BusinessDay | null;
  revenueThroughDay: BusinessDay | null;
  /** Revenue per measured day of the campaign (0 for a delivered day without a row). */
  revenueDays: Array<{ day: BusinessDay; cents: BusinessCents }>;
  revenueByProject: Array<{ projectId: string; cents: BusinessCents }>;
  baselinePerDayCents: BusinessCents | null;
  calc: BusinessCampaignMoneyCalc;
}

/** Live budget rows of the campaign, newest first. */
async function loadCampaignBudgets(executor: FinanceDbExecutor, companyId: string, roadmapItemId: string): Promise<BudgetRow[]> {
  return executor
    .select()
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        eq(businessBudgets.roadmapItemId, roadmapItemId),
        inArray(businessBudgets.status, BUSINESS_CAMPAIGN_LIVE_BUDGET_STATUSES),
      ),
    )
    .orderBy(desc(businessBudgets.updatedAt), desc(businessBudgets.id));
}

/** The last day every screen's live source delivered; with only archived sources, the latest day any of them did. */
async function deliveredThroughDay(executor: FinanceDbExecutor, companyId: string, screens: CampaignRow[]): Promise<BusinessDay | null> {
  const sourceIds = [...new Set(screens.map((screen) => screen.sourceId))];
  if (sourceIds.length === 0) return null;
  const sources = await executor
    .select({ lastDataDay: businessDataSources.lastDataDay, archivedAt: businessDataSources.archivedAt })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), inArray(businessDataSources.id, sourceIds)));
  const live = sources.filter((source) => source.archivedAt === null);
  if (live.length > 0) {
    if (live.some((source) => source.lastDataDay === null)) return null;
    return live.map((source) => source.lastDataDay as BusinessDay).reduce(minDay);
  }
  const days = sources.map((source) => source.lastDataDay).filter((day): day is BusinessDay => day !== null);
  return days.length === 0 ? null : days.reduce(maxDay);
}

async function loadManualAndAdCost(
  executor: FinanceDbExecutor,
  input: { companyId: string; itemId: string; adIds: string[]; asOf: BusinessDay; adFrom: BusinessDay | null; adTo: BusinessDay },
): Promise<{ manual: BusinessCampaignManualGroup[]; ad: BusinessCampaignAdGroup[] }> {
  const { companyId, itemId, adIds, asOf, adFrom, adTo } = input;
  const t = businessLedgerEntries;
  const inAdWindow = and(inArray(t.businessCampaignId, adIds), adFrom === null ? undefined : gte(t.day, adFrom), lte(t.day, adTo));
  const outsideAdWindow = or(
    isNull(t.businessCampaignId),
    notInArray(t.businessCampaignId, adIds),
    adFrom === null ? sql`false` : lt(t.day, adFrom),
    gt(t.day, adTo),
  );
  const manualRows = await executor
    .select({
      category: t.category,
      areaId: t.areaId,
      enteredByUserId: t.enteredByUserId,
      cents: sql<string>`sum(${t.usdCents})::text`,
      entryCount: sql<number>`count(*)::int`,
    })
    .from(t)
    .where(
      and(
        eq(t.companyId, companyId),
        isNull(t.voidedAt),
        eq(t.direction, "expense"),
        eq(t.roadmapItemId, itemId),
        lte(t.day, asOf),
        outsideAdWindow,
      ),
    )
    .groupBy(t.category, t.areaId, t.enteredByUserId);
  const adRows = adIds.length === 0
    ? []
    : await executor
      .select({ campaignId: t.businessCampaignId, areaId: t.areaId, cents: sql<string>`sum(${t.usdCents})::text` })
      .from(t)
      .where(and(eq(t.companyId, companyId), isNull(t.voidedAt), eq(t.direction, "expense"), lte(t.day, asOf), inAdWindow))
      .groupBy(t.businessCampaignId, t.areaId);
  return {
    manual: manualRows
      .map((row) => ({
        category: row.category as BusinessLedgerCategory,
        areaId: row.areaId,
        enteredByUserId: row.enteredByUserId,
        cents: normalizeCents(row.cents),
        entryCount: Number(row.entryCount),
      }))
      .filter((row) => compareCents(row.cents, 0) !== 0),
    ad: adRows
      .filter((row): row is typeof row & { campaignId: string } => row.campaignId !== null)
      .map((row) => ({ campaignId: row.campaignId, areaId: row.areaId, cents: normalizeCents(row.cents) }))
      .filter((row) => compareCents(row.cents, 0) !== 0),
  };
}

/**
 * The tasks linked directly to the campaign and their agents' cost (§4.9), from the month of the first linked task's
 * creation (no cost of a task can come earlier) to the end of `asOf` in the finance time zone.
 */
async function loadAgentCost(
  executor: FinanceDbExecutor,
  input: { companyId: string; itemId: string; asOf: BusinessDay; timeZone: string },
): Promise<{ taskCount: number; groups: BusinessCampaignAgentGroup[] }> {
  const { companyId, itemId, asOf, timeZone } = input;
  const linkCondition = and(
    eq(roadmapItemIssues.companyId, companyId),
    eq(roadmapItemIssues.roadmapItemId, itemId),
    eq(roadmapItemIssues.kind, "campaign"),
  );
  const [tasks] = await executor
    .select({
      count: sql<number>`count(*)::int`,
      firstCreatedEpoch: sql<string | null>`extract(epoch from min(${issues.createdAt}))::text`,
    })
    .from(roadmapItemIssues)
    .innerJoin(issues, and(eq(issues.id, roadmapItemIssues.issueId), eq(issues.companyId, companyId)))
    .where(linkCondition);
  const taskCount = Number(tasks?.count ?? 0);
  const epoch = tasks?.firstCreatedEpoch === null || tasks?.firstCreatedEpoch === undefined ? null : Number(tasks.firstCreatedEpoch);
  if (taskCount === 0 || epoch === null || !Number.isFinite(epoch)) return { taskCount, groups: [] };
  const from = monthWindow(businessMonthOfDay(localDay(new Date(epoch * 1000), timeZone)), timeZone).startUtc;
  const to = businessDayStartUtc(addDays(asOf, 1), timeZone);
  if (from >= to) return { taskCount, groups: [] };
  const rows = await executor
    .select({
      agentId: costEvents.agentId,
      taskCount: sql<number>`count(distinct ${costEvents.issueId})::int`,
      cents: sql<string>`coalesce(sum(${costEvents.costCents}), 0)::text`,
    })
    .from(costEvents)
    .innerJoin(roadmapItemIssues, and(eq(roadmapItemIssues.issueId, costEvents.issueId), linkCondition))
    .where(
      and(
        eq(costEvents.companyId, companyId),
        gte(costEvents.occurredAt, from),
        sql`${costEvents.occurredAt} < ${to.toISOString()}::timestamptz`,
      ),
    )
    .groupBy(costEvents.agentId);
  return {
    taskCount,
    groups: rows
      .map((row) => ({ agentId: row.agentId, cents: normalizeCents(row.cents), taskCount: Number(row.taskCount) }))
      .filter((row) => compareCents(row.cents, 0) !== 0),
  };
}

/**
 * Every §4.9 number of one campaign through `asOfDay` (yesterday in the finance time zone): budget rows, cost (manual,
 * linked ad spend, agent), screen revenue per measured day and product, the baseline and the shared `campaignMoney`
 * result. It only reads; `GET …/money` runs it in one read-only snapshot. Phase 2's Getiri rows of Paperclip campaigns
 * can read it too.
 */
export async function computeBusinessCampaignMoney(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; item: BusinessCampaignItemRow; now: Date },
): Promise<BusinessCampaignMoneyNumbers> {
  const { companyId, settings, item, now } = input;
  const timeZone = financeTimeZone(settings);
  const asOf = financeAsOfDay(now, timeZone);
  const basis = (settings?.incomeBasis ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.incomeBasis) as BusinessIncomeBasis;
  const startDate: BusinessDay | null = item.startDate ?? null;
  const endDay: BusinessDay | null = item.targetDate ?? (item.completedAt ? localDay(item.completedAt, timeZone) : null);
  const openEnd = minDay(endDay ?? asOf, asOf);

  const budgetRows = await loadCampaignBudgets(executor, companyId, item.id);
  const approvedBudget = budgetRows.find((row) => row.status === "approved") ?? null;
  const shownBudget = approvedBudget
    ?? budgetRows.find((row) => row.status === "requested")
    ?? budgetRows.find((row) => row.status === "draft" && !isBusinessCampaignTargetRow(row))
    ?? budgetRows.find((row) => isBusinessCampaignTargetRow(row))
    ?? null;
  const liveDraft = businessCampaignLiveDraft(budgetRows, shownBudget, approvedBudget);

  const linked = await executor
    .select()
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.roadmapItemId, item.id)))
    .orderBy(asc(businessCampaigns.createdAt), asc(businessCampaigns.name), asc(businessCampaigns.id));
  const adIds = linked.filter((row) => row.kind === "ad_campaign").map((row) => row.id);
  const screens = linked.filter((row) => row.kind === "adapty_screen");

  const { manual, ad } = await loadManualAndAdCost(executor, { companyId, itemId: item.id, adIds, asOf, adFrom: startDate, adTo: openEnd });
  const { taskCount, groups: agent } = await loadAgentCost(executor, { companyId, itemId: item.id, asOf, timeZone });

  // Revenue (§4.9): the screens' revenue on the campaign's measured days.
  const metric = SCREEN_METRICS[basis];
  const screenIds = screens.map((screen) => screen.id);
  const delivered = await deliveredThroughDay(executor, companyId, screens);
  let startDay = startDate;
  if (startDay === null && screenIds.length > 0) {
    startDay = await executor
      .select({ day: sql<string | null>`min(${businessMeasures.day})::text` })
      .from(businessMeasures)
      .where(
        and(
          eq(businessMeasures.companyId, companyId),
          inArray(businessMeasures.businessCampaignId, screenIds),
          eq(businessMeasures.metric, metric),
          gt(businessMeasures.value, "0"),
          lte(businessMeasures.day, openEnd),
        ),
      )
      .then((rows) => rows[0]?.day ?? null);
  }
  const revenueEnd = delivered === null ? null : minDay(openEnd, delivered);
  const revenueThroughDay = startDay !== null && revenueEnd !== null && revenueEnd >= startDay ? revenueEnd : null;
  const revenueFirstDay = revenueThroughDay === null ? null : startDay;
  const measureRows = revenueThroughDay === null || revenueFirstDay === null
    ? []
    : await executor
      .select({
        day: businessMeasures.day,
        projectId: businessMeasures.projectId,
        cents: sql<string>`sum(${businessMeasures.value})::text`,
      })
      .from(businessMeasures)
      .where(
        and(
          eq(businessMeasures.companyId, companyId),
          inArray(businessMeasures.businessCampaignId, screenIds),
          eq(businessMeasures.metric, metric),
          gte(businessMeasures.day, revenueFirstDay),
          lte(businessMeasures.day, revenueThroughDay),
        ),
      )
      .groupBy(businessMeasures.day, businessMeasures.projectId);
  const centsByDay = new Map<BusinessDay, string[]>();
  const centsByProject = new Map<string, string[]>();
  for (const row of measureRows) {
    centsByDay.set(row.day, [...(centsByDay.get(row.day) ?? []), row.cents]);
    if (row.projectId) centsByProject.set(row.projectId, [...(centsByProject.get(row.projectId) ?? []), row.cents]);
  }
  const revenueDays: Array<{ day: BusinessDay; cents: BusinessCents }> = [];
  if (revenueFirstDay !== null && revenueThroughDay !== null) {
    for (let day = revenueFirstDay; day <= revenueThroughDay; day = addDays(day, 1)) {
      revenueDays.push({ day, cents: sumCents(centsByDay.get(day) ?? []) });
    }
  }
  const revenueByProject = [...centsByProject]
    .map(([projectId, amounts]) => ({ projectId, cents: sumCents(amounts) }))
    .filter((entry) => compareCents(entry.cents, 0) !== 0);

  // Baseline (§4.9): the screens' products, the 7 complete days before the start, averaged over the days that have data
  // (review 2 #10): a day on which every product's Adapty source delivered (its subscriber snapshot of the day). A day
  // before a source's first pulled day has no row of any kind and is never averaged in as a day without income.
  const productIds = [...new Set(screens.map((screen) => screen.projectId).filter((id): id is string => id !== null))];
  let baselinePerDayCents: BusinessCents | null = null;
  if (startDay !== null && productIds.length > 0 && addDays(startDay, -1) <= asOf) {
    const baselineFrom = addDays(startDay, -7);
    const baselineTo = addDays(startDay, -1);
    const rows = await executor
      .select({ day: businessLedgerEntries.day, usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
      .from(businessLedgerEntries)
      .where(
        and(
          eq(businessLedgerEntries.companyId, companyId),
          isNull(businessLedgerEntries.voidedAt),
          eq(businessLedgerEntries.subscriptionKind, "new"),
          inArray(businessLedgerEntries.category, businessBasisIncomeCategories(basis)),
          inArray(businessLedgerEntries.projectId, productIds),
          gte(businessLedgerEntries.day, baselineFrom),
          lte(businessLedgerEntries.day, baselineTo),
        ),
      )
      .groupBy(businessLedgerEntries.day);
    const delivered = await executor
      .select({ projectId: businessMeasures.projectId, day: businessMeasures.day })
      .from(businessMeasures)
      .where(
        and(
          eq(businessMeasures.companyId, companyId),
          eq(businessMeasures.metric, DELIVERED_DAY_METRIC),
          inArray(businessMeasures.projectId, productIds),
          gte(businessMeasures.day, baselineFrom),
          lte(businessMeasures.day, baselineTo),
        ),
      )
      .groupBy(businessMeasures.projectId, businessMeasures.day);
    const productsByDay = new Map<BusinessDay, Set<string>>();
    for (const row of delivered) {
      if (row.projectId === null) continue;
      productsByDay.set(row.day, (productsByDay.get(row.day) ?? new Set<string>()).add(row.projectId));
    }
    const dataDays = [...productsByDay].filter(([, products]) => products.size === productIds.length).map(([day]) => day);
    baselinePerDayCents = campaignBaselinePerDay(rows, startDay, dataDays);
  }

  const manualCents = sumCents(manual.map((row) => row.cents));
  const adCents = sumCents(ad.map((row) => row.cents));
  const agentCents = sumCents(agent.map((row) => row.cents));
  const calc = campaignMoney({
    manualCents,
    agentCents,
    adCents,
    budgetCents: approvedBudget ? approvedBudget.amountCents : null,
    dailyRevenue: revenueDays,
    baselinePerDayCents,
    startDay,
    asOfDay: asOf,
    rule: businessCampaignVerdictRule(settings),
  });
  return {
    asOfDay: asOf,
    basis,
    startDay,
    endDay,
    budgetRows,
    approvedBudget,
    shownBudget,
    liveDraft,
    linked,
    screens,
    manual,
    ad,
    agent,
    manualCents,
    adCents,
    agentCents,
    taskCount,
    revenueFirstDay,
    revenueThroughDay,
    revenueDays,
    revenueByProject,
    baselinePerDayCents,
    calc,
  };
}

// ---------------------------------------------------------------------------
// GET /roadmap-items/:roadmapItemId/money (§6.4)
// ---------------------------------------------------------------------------

/** Who reads the view: product names (decision 6) and the screen-source list (writers only) depend on it. */
export interface BusinessCampaignMoneyAccess {
  actor: AuthorizationActor;
  viewer: Exclude<FinanceViewer, { role: "none" }>;
}

/**
 * The days `revenue.daily` lists: the campaign's days (its start, else its first revenue day, to its end, else
 * `asOfDay`), inside `month` when one is asked for, at most `BUSINESS_CAMPAIGN_DAILY_MAX_DAYS` (the most recent days
 * that have passed, or the first ones of a campaign that has not started).
 */
export function businessCampaignDailyRange(input: {
  startDay: BusinessDay | null;
  endDay: BusinessDay | null;
  asOfDay: BusinessDay;
  month?: BusinessMonth | null;
}): { from: BusinessDay; to: BusinessDay } | null {
  if (input.startDay === null) return null;
  let from = input.startDay;
  let to = input.endDay ?? input.asOfDay;
  if (input.month) {
    from = maxDay(from, businessMonthFirstDay(input.month));
    to = minDay(to, businessMonthLastDay(input.month));
  }
  if (to < from) return null;
  if (dayDiff(to, from) + 1 > BUSINESS_CAMPAIGN_DAILY_MAX_DAYS) {
    to = minDay(to, maxDay(input.asOfDay, addDays(from, BUSINESS_CAMPAIGN_DAILY_MAX_DAYS - 1)));
    from = addDays(to, -(BUSINESS_CAMPAIGN_DAILY_MAX_DAYS - 1));
  }
  return { from, to };
}

async function userNames(executor: FinanceDbExecutor, ids: Iterable<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set([...ids].filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (wanted.length === 0) return new Map();
  const rows = await executor.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, wanted));
  return new Map(rows.flatMap((row) => (row.name?.trim() ? [[row.id, row.name.trim()] as const] : [])));
}

function wantedIds(ids: Iterable<string | null>): string[] {
  return [...new Set([...ids].filter((id): id is string => typeof id === "string"))];
}
function nameMap(rows: Array<{ id: string; name: string }>): Map<string, string> {
  return new Map(rows.map((row) => [row.id, row.name] as const));
}
async function areaNamesOf(executor: FinanceDbExecutor, companyId: string, ids: Iterable<string | null>): Promise<Map<string, string>> {
  const wanted = wantedIds(ids);
  if (wanted.length === 0) return new Map();
  return nameMap(
    await executor
      .select({ id: businessAreas.id, name: businessAreas.name })
      .from(businessAreas)
      .where(and(eq(businessAreas.companyId, companyId), inArray(businessAreas.id, wanted))),
  );
}
async function agentNamesOf(executor: FinanceDbExecutor, companyId: string, ids: Iterable<string | null>): Promise<Map<string, string>> {
  const wanted = wantedIds(ids);
  if (wanted.length === 0) return new Map();
  return nameMap(
    await executor
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), inArray(agents.id, wanted))),
  );
}
async function projectNamesOf(executor: FinanceDbExecutor, companyId: string, ids: Iterable<string | null>): Promise<Map<string, string>> {
  const wanted = wantedIds(ids);
  if (wanted.length === 0) return new Map();
  return nameMap(
    await executor
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), inArray(projects.id, wanted))),
  );
}

/** Open decision cards of the campaign: on the item itself, on one of its budgets, or on one of its linked campaigns. */
async function loadPendingDecisions(
  executor: FinanceDbExecutor,
  input: { companyId: string; itemId: string; budgetIds: string[]; linkedIds: string[] },
): Promise<BusinessCampaignMoney["pendingDecisions"]> {
  const rows = await executor
    .select({ id: businessDecisionLinks.id, kind: businessDecisionLinks.kind, interactionId: businessDecisionLinks.interactionId })
    .from(businessDecisionLinks)
    .where(
      and(
        eq(businessDecisionLinks.companyId, input.companyId),
        eq(businessDecisionLinks.state, "open"),
        or(
          eq(businessDecisionLinks.roadmapItemId, input.itemId),
          inArray(businessDecisionLinks.budgetId, input.budgetIds),
          inArray(businessDecisionLinks.businessCampaignId, input.linkedIds),
        ),
      ),
    )
    .orderBy(asc(businessDecisionLinks.createdAt), asc(businessDecisionLinks.id));
  return rows.map((row) => ({ linkId: row.id, kind: row.kind as BusinessDecisionLinkKind, interactionId: row.interactionId }));
}

/**
 * The Adapty sources a screen may name (`PUT …/money-settings`), for owners and marketing deciders, who cannot read
 * `GET /sources`; a marketing decider sees only sources of products it may read (decision 6). Agents get none.
 */
async function screenSourcesFor(
  db: Db,
  companyId: string,
  access: BusinessCampaignMoneyAccess,
): Promise<NonNullable<BusinessCampaignMoney["screenSources"]> | undefined> {
  if (access.viewer.role === "agent_reader") return undefined;
  const rows = await db
    .select({ sourceId: businessDataSources.id, name: businessDataSources.name, projectId: businessDataSources.projectId })
    .from(businessDataSources)
    .where(
      and(
        eq(businessDataSources.companyId, companyId),
        eq(businessDataSources.service, "adapty"),
        isNull(businessDataSources.archivedAt),
      ),
    )
    .orderBy(asc(businessDataSources.name), asc(businessDataSources.id));
  const checked = await hideUnreadableProjectNames(
    db,
    { actor: access.actor, viewer: access.viewer, companyId },
    rows.map((row) => ({ ...row, projectName: row.projectId === null ? null : row.name })),
  );
  return checked
    .filter((row) => row.projectId === null || row.projectName !== null)
    .map((row) => ({ sourceId: row.sourceId, name: row.name, projectId: row.projectId }));
}

/**
 * `GET /roadmap-items/:roadmapItemId/money?month=` (§6.4): the campaign's `BusinessCampaignMoney`. The numbers are read
 * in one read-only snapshot; `month` limits only the daily list (the totals cover the whole campaign). A viewer who is
 * not an owner sees no name of a product it could not read (decision 6). The caller settles ended cards first, so
 * `pendingDecisions` lists live cards only.
 */
export async function buildBusinessCampaignMoney(
  db: Db,
  input: {
    companyId: string;
    settings: BusinessFinanceSettingsRow | null;
    item: BusinessCampaignItemRow;
    month?: BusinessMonth | null;
    now: Date;
    access: BusinessCampaignMoneyAccess;
  },
): Promise<BusinessCampaignMoney> {
  const { companyId, settings, item, month, now, access } = input;
  const read = await inFinanceReadSnapshot(db, async (tx) => {
    // One connection serves the transaction, so the lookups run one after another.
    const numbers = await computeBusinessCampaignMoney(tx, { companyId, settings, item, now });
    const areaNames = await areaNamesOf(tx, companyId, [...numbers.manual.map((row) => row.areaId), ...numbers.ad.map((row) => row.areaId)]);
    const agentNames = await agentNamesOf(tx, companyId, [...numbers.agent.map((row) => row.agentId), numbers.liveDraft?.draftedByAgentId ?? null]);
    const users = await userNames(tx, [...numbers.manual.map((row) => row.enteredByUserId), numbers.shownBudget?.decidedByUserId ?? null]);
    const productNames = await projectNamesOf(tx, companyId, numbers.revenueByProject.map((row) => row.projectId));
    const pendingDecisions = await loadPendingDecisions(tx, {
      companyId,
      itemId: item.id,
      budgetIds: numbers.budgetRows.map((row) => row.id),
      linkedIds: numbers.linked.map((row) => row.id),
    });
    return { numbers, areaNames, agentNames, users, productNames, pendingDecisions };
  });
  const { numbers, areaNames, agentNames, users, productNames, pendingDecisions } = read;
  const { calc } = numbers;
  const campaignNames = new Map(numbers.linked.map((row) => [row.id, row.name] as const));

  const byCents = <T extends { cents: string }>(a: T, b: T) => compareCents(b.cents, a.cents);
  const lines: BusinessCampaignMoney["cost"]["lines"] = [
    ...[...numbers.manual].sort(byCents).map((row) => ({
      label: BUSINESS_LEDGER_CATEGORIES[row.category]?.tr ?? row.category,
      cents: row.cents,
      source: "manual" as const,
      category: row.category,
      entryCount: row.entryCount,
      ...(row.areaId && areaNames.has(row.areaId) ? { areaName: areaNames.get(row.areaId) as string } : {}),
      ...(row.enteredByUserId ? { enteredByName: users.get(row.enteredByUserId) ?? row.enteredByUserId } : {}),
    })),
    ...[...numbers.agent].sort(byCents).map((row) => ({
      label: row.agentId === null ? PAPERCLIP_COST_LABEL : agentNames.get(row.agentId) ?? AGENT_FALLBACK_LABEL,
      cents: row.cents,
      source: "agent" as const,
      taskCount: row.taskCount,
    })),
    ...[...numbers.ad].sort(byCents).map((row) => ({
      label: campaignNames.get(row.campaignId) ?? row.campaignId,
      cents: row.cents,
      source: "ad" as const,
      ...(row.areaId && areaNames.has(row.areaId) ? { areaName: areaNames.get(row.areaId) as string } : {}),
    })),
  ];

  const revenueByDay = new Map(numbers.revenueDays.map((entry) => [entry.day, entry.cents] as const));
  const range = businessCampaignDailyRange({ startDay: numbers.startDay, endDay: numbers.endDay, asOfDay: numbers.asOfDay, month });
  const daily: BusinessCampaignMoney["revenue"]["daily"] = [];
  if (range) {
    for (let day = range.from; day <= range.to; day = addDays(day, 1)) daily.push({ day, cents: revenueByDay.get(day) ?? null });
  }

  const total = calc.revenueCents;
  const products = await (async () => {
    const named = [...numbers.revenueByProject]
      .sort(byCents)
      .map((entry) => ({ projectId: entry.projectId, projectName: productNames.get(entry.projectId) ?? null, cents: entry.cents }));
    // Decision 6 (phase 1b): a viewer who is not an owner sees no name of a product it could not read.
    const checked = await hideUnreadableProjectNames(db, { actor: access.actor, viewer: access.viewer, companyId }, named);
    return checked.map((entry) => ({
      projectId: entry.projectId,
      name: entry.projectName,
      cents: entry.cents,
      sharePercent: percent(entry.cents, total, 0),
    }));
  })();

  const shown = numbers.shownBudget;
  const screenSources = await screenSourcesFor(db, companyId, access);
  return {
    roadmapItemId: item.id,
    title: item.title,
    status: item.status,
    startDate: item.startDate ?? null,
    targetDate: item.targetDate ?? null,
    asOfDay: numbers.asOfDay,
    // Review 2, decision E: a target-only row is no budget (`budget: null`); its target shows in `verdict.target`.
    budget: shown && !isBusinessCampaignTargetRow(shown)
      ? {
        budgetId: shown.id,
        amountCents: normalizeCents(shown.amountCents),
        status: shown.status as BusinessBudgetStatus,
        decidedAt: iso(shown.decidedAt),
        decidedByName: shown.decidedByUserId ? users.get(shown.decidedByUserId) ?? null : null,
        targetRatio: shown.targetRatio ?? null,
      }
      : null,
    // Review 2 #12: the live draft next to an approved or requested budget (a person's or an authorized agent's).
    draft: numbers.liveDraft
      ? {
        budgetId: numbers.liveDraft.id,
        amountCents: normalizeCents(numbers.liveDraft.amountCents),
        updatedAt: numbers.liveDraft.updatedAt.toISOString(),
        draftedByAgentName: numbers.liveDraft.draftedByAgentId ? agentNames.get(numbers.liveDraft.draftedByAgentId) ?? null : null,
      }
      : null,
    cost: {
      manualCents: numbers.manualCents,
      agentCents: numbers.agentCents,
      adCents: numbers.adCents,
      totalCents: calc.totalCostCents,
      budgetUsePercent: calc.budgetUsePercent,
      budgetLeftCents: calc.budgetLeftCents,
      taskCount: numbers.taskCount,
      lines,
    },
    revenue: {
      totalCents: total,
      daily,
      baselinePerDayCents: numbers.baselinePerDayCents,
      extraCents: calc.extraCents,
      firstDay: numbers.revenueFirstDay,
      throughDay: numbers.revenueThroughDay,
    },
    byProduct: products,
    verdict: {
      verdict: calc.verdict.verdict,
      ratio: calc.ratio,
      extraRatio: calc.extraRatio,
      paybackDay: calc.paybackDay,
      target: shown?.targetRatio ?? null,
    },
    screens: numbers.screens.map((screen) => ({
      id: screen.id,
      sourceId: screen.sourceId,
      filter: screen.screenFilter as BusinessScreenFilter,
      externalId: screen.externalId,
      label: screen.name,
    })),
    pendingDecisions,
    basis: numbers.basis,
    ...(screenSources === undefined ? {} : { screenSources }),
  };
}

/** The path's campaign (404 unless a campaign of this company) and its `BusinessCampaignMoney`. */
export async function readBusinessCampaignMoney(
  db: Db,
  input: {
    companyId: string;
    settings: BusinessFinanceSettingsRow | null;
    roadmapItemId: string;
    month?: BusinessMonth | null;
    now: Date;
    access: BusinessCampaignMoneyAccess;
  },
): Promise<BusinessCampaignMoney> {
  const item = await loadBusinessCampaignItem(db, input.companyId, input.roadmapItemId);
  return buildBusinessCampaignMoney(db, { ...input, item });
}
