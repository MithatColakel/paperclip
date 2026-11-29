/**
 * Fork (finance): marketing budgets (doc/business-finance.md §6.3.5, §4.3, §2.3.3).
 *
 * - `loadBusinessBudgetMonth`: every §4.3 number of one month for the company's areas, computed by the shared
 *   `calc-budget` rules (`effectiveBudget` with carry-over, `areaDataThrough`, `budgetForecast`, `budgetPaceStatus`,
 *   `fillDay`, `budgetWarn`, `overrunCardNeeded`, `budgetTotals`, all through `budgetArea`) over the ledger's daily
 *   sums and the sources' data days; no calculation of its own. `GET /budgets`, the `GET /access` count `areasOver`
 *   (`countAreasOver` in settings.ts) and the summary read it, so they always agree.
 * - `loadBusinessBudgetAreaMonth`: one area's month from the same loader; the overrun and budget request cards read it
 *   (decision 4 of the phase-1b integration, 2026-11-29), so a card's numbers are Bütçe's numbers.
 * - `buildBusinessBudgetsView`: the `GET /budgets` body (names, children, next month, open cards, deciders).
 * - `businessBudgetView`, `businessBudgetActor`, `businessBudgetCurrentMonth`: helpers the writes (`budget-writes.ts`:
 *   set, draft, copy) and the routes share. The H2 number rule of agents' text is the shared `businessTextHasNumbers`.
 *
 * Marketing budgets never stop anything (H4): nothing here pauses an agent, a run or an ad campaign, and upstream
 * `budget_policies` are neither read nor written. Every query filters by `company_id` (H5). This file only reads.
 */
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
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
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  addDays,
  asOfDay as financeAsOfDay,
  budgetArea,
  budgetTotals,
  businessAddMonths,
  businessMonthDays,
  businessMonthOfDay,
  businessMonthProgress,
  compareCents,
  effectiveBudget,
  isCurrentBusinessMonth,
  localDay,
  normalizeCents,
  subtractCents,
  sumCents,
  type BusinessAreaChannel,
  type BusinessAreaReturnMeasure,
  type BusinessAreaStatus,
  type BusinessBudgetAreaCalc,
  type BusinessBudgetEvidence,
  type BusinessBudgetExpected,
  type BusinessBudgetLite,
  type BusinessBudgetRowLite,
  type BusinessBudgetStatus,
  type BusinessBudgetTotals,
  type BusinessBudgetView,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessCents,
  type BusinessDay,
  type BusinessDecisionLinkKind,
  type BusinessDecisionLinkState,
  type BusinessEffectivePlan,
  type BusinessMonth,
  type BusinessMonthDays,
  type BusinessPercent,
  type BusinessSourceConnectionState,
  type BusinessSourceMode,
  type BusinessSourceService,
} from "@paperclipai/shared";
import { departmentService } from "../departments/departments.js";
import type { BusinessFinanceSettingsRow, FinanceViewer } from "./access.js";
import { loadDefaultAreaSpend, type BusinessDefaultAreaSpendRow } from "./ledger-default-area.js";
import { buildBusinessBudgetHistory } from "./request-results.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";

/** Fork (finance, phase 2): `history` and `historySummary` of `GET /budgets` (`request-results.ts`, §4.8). */
async function budgetHistory(
  db: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; month: BusinessMonth; now: Date },
): Promise<Pick<BusinessBudgetsView, "history" | "historySummary">> {
  const { history, summary } = await buildBusinessBudgetHistory(db, input);
  return { history, historySummary: summary };
}

export type BusinessBudgetRow = typeof businessBudgets.$inferSelect;
type AreaRow = typeof businessAreas.$inferSelect;
/** The area fields the budget month carries. */
export type BusinessBudgetAreaRow = Pick<
  AreaRow,
  "id" | "key" | "name" | "channel" | "projectId" | "departmentId" | "status" | "returnMeasure" | "sortOrder"
>;

/** Who writes a budget: a person (owner or marketing decider) or an authorized agent (drafts only). */
export type BusinessBudgetActor =
  | { kind: "user"; userId: string }
  | { kind: "agent"; agentId: string; runId: string | null };

/** The actor of a budget write from the viewer a `require*` helper returned. */
export function businessBudgetActor(viewer: Exclude<FinanceViewer, { role: "none" }>): BusinessBudgetActor {
  return viewer.role === "agent_reader"
    ? { kind: "agent", agentId: viewer.agentId, runId: viewer.runId }
    : { kind: "user", userId: viewer.userId };
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

/** The current month of the finance time zone (the month of today, not of yesterday): the default `?month=`. */
export function businessBudgetCurrentMonth(settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null, now: Date): BusinessMonth {
  return businessMonthOfDay(localDay(now, financeTimeZone(settings)));
}

/** One `business_budgets` row as the API returns it (`BusinessBudgetView`). */
export function businessBudgetView(row: BusinessBudgetRow): BusinessBudgetView {
  return {
    id: row.id,
    areaId: row.areaId,
    roadmapItemId: row.roadmapItemId,
    month: row.month,
    amountCents: normalizeCents(row.amountCents),
    status: row.status as BusinessBudgetStatus,
    reason: row.reason,
    expected: { ...(row.expected ?? {}) } as BusinessBudgetExpected,
    evidence: { ...(row.evidence ?? {}) } as Partial<BusinessBudgetEvidence>,
    expectedEffect: row.expectedEffect ?? null,
    targetRatio: row.targetRatio,
    previousBudgetId: row.previousBudgetId,
    draftedByAgentId: row.draftedByAgentId,
    draftedByUserId: row.draftedByUserId,
    requestedByUserId: row.requestedByUserId,
    requestedAt: iso(row.requestedAt),
    decidedByUserId: row.decidedByUserId,
    decidedAt: iso(row.decidedAt),
    decisionNote: row.decisionNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// The month loader (§4.3)
// ---------------------------------------------------------------------------

export interface BusinessBudgetLoadInput {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  /** Defaults to the current month of the finance time zone. */
  month?: BusinessMonth;
  now: Date;
  /**
   * Only these areas of the company (the cards read one, `loadBusinessBudgetAreaMonth`). The totals then cover them
   * only, and `unmappedSpentCents` (a company-wide line) is null.
   */
  areaIds?: readonly string[];
}

/** One area's month: its effective plan (§4.3 item 1) and every §4.3 number. */
export interface BusinessBudgetAreaMonth {
  area: BusinessBudgetAreaRow;
  plan: BusinessEffectivePlan | null;
  /** Who approved the effective plan (`local-board` for the implicit local board; null when nobody is recorded). */
  planDecidedByUserId: string | null;
  calc: BusinessBudgetAreaCalc;
  /** The area's overrun links of this month, any state (§4.3 item 8 reads them; the open one is the card to show). */
  overrunLinks: Array<{ linkId: string; state: BusinessDecisionLinkState; interactionId: string | null }>;
}

export interface BusinessBudgetMonth {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  isCurrentMonth: boolean;
  daysInMonth: number;
  daysElapsed: number;
  monthElapsedPercent: BusinessPercent;
  /** Live areas (draft and active) in Bütçe order, plus archived areas that spent in this month. */
  areas: BusinessBudgetAreaMonth[];
  totals: BusinessBudgetTotals;
  /**
   * Ad spend of the month without an area ("Alana bağlı değil", §4.3 item 9); null when there is none. Rows an area
   * counts by the default-area rule (`defaultAreaRows`) are left out.
   */
  unmappedSpentCents: BusinessCents | null;
  /**
   * Fork (finance), decision B of the phase-1b review: unassigned ad spend counted in the loaded areas, because only that
   * live area holds its channel and product (`loadDefaultAreaSpend`); from the first day minus 7 to the last complete day.
   */
  defaultAreaRows: BusinessDefaultAreaSpendRow[];
}

const AREA_COLUMNS = {
  id: businessAreas.id,
  key: businessAreas.key,
  name: businessAreas.name,
  channel: businessAreas.channel,
  projectId: businessAreas.projectId,
  departmentId: businessAreas.departmentId,
  status: businessAreas.status,
  returnMeasure: businessAreas.returnMeasure,
  sortOrder: businessAreas.sortOrder,
};

/**
 * Every §4.3 number of `month` (default: the current month) for the company's areas. Spent and the last 7 days come
 * from the non-voided ledger rows of each area (the last 7 days may reach into the previous month), plus the ad spend
 * without an area of the channel and product only that live area holds (decision B, `loadDefaultAreaSpend`); the
 * data-through day from the area's connected automatic sources; the plan from the approved budgets (carry-over
 * included). An archived area is listed only when it spent in the month, never needs an overrun card, and keeps its plan.
 */
export async function loadBusinessBudgetMonth(executor: FinanceDbExecutor, input: BusinessBudgetLoadInput): Promise<BusinessBudgetMonth> {
  const { companyId, settings, now } = input;
  const asOf = financeAsOfDay(now, financeTimeZone(settings));
  const month = input.month ?? businessBudgetCurrentMonth(settings, now);
  const view = businessMonthDays(month, asOf);
  const progress = businessMonthProgress(month, asOf);
  const throughDay = view.throughDay;

  const onlyAreas = input.areaIds === undefined
    ? undefined
    : input.areaIds.length === 0
      ? sql`false`
      : inArray(businessAreas.id, [...input.areaIds]);
  const areaRows: BusinessBudgetAreaRow[] = await executor
    .select(AREA_COLUMNS)
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, companyId), onlyAreas))
    .orderBy(asc(businessAreas.sortOrder), asc(businessAreas.name), asc(businessAreas.id));
  const areaIds = areaRows.map((area) => area.id);

  const budgetRows = areaIds.length === 0
    ? []
    : await executor
      .select({
        id: businessBudgets.id,
        areaId: businessBudgets.areaId,
        month: businessBudgets.month,
        amountCents: businessBudgets.amountCents,
        status: businessBudgets.status,
        decidedAt: businessBudgets.decidedAt,
        decidedByUserId: businessBudgets.decidedByUserId,
      })
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, companyId),
          eq(businessBudgets.status, "approved"),
          inArray(businessBudgets.areaId, areaIds),
          lte(businessBudgets.month, month),
        ),
      );
  const approved: BusinessBudgetRowLite[] = budgetRows.map((row) => ({
    id: row.id,
    areaId: row.areaId,
    month: row.month,
    amountCents: row.amountCents,
    status: row.status as BusinessBudgetStatus,
    decidedAt: iso(row.decidedAt),
  }));
  const decidedBy = new Map(budgetRows.map((row) => [row.id, row.decidedByUserId]));

  const sources = (
    await executor
      .select({
        mode: businessDataSources.mode,
        service: businessDataSources.service,
        projectId: businessDataSources.projectId,
        connectionStatus: businessDataSources.connectionStatus,
        lastDataDay: businessDataSources.lastDataDay,
      })
      .from(businessDataSources)
      .where(
        and(
          eq(businessDataSources.companyId, companyId),
          isNull(businessDataSources.archivedAt),
          inArray(businessDataSources.mode, ["server_pull", "device_push"]),
        ),
      )
  ).map((source) => ({
    mode: source.mode as BusinessSourceMode,
    service: source.service as BusinessSourceService,
    projectId: source.projectId,
    connectionStatus: source.connectionStatus as BusinessSourceConnectionState,
    lastDataDay: source.lastDataDay,
  }));

  // Daily sums per area from firstDay − 7 (the earliest last-7 window, d ≥ firstDay − 1) to the month's last
  // complete day; a month without a complete day has no rows.
  const daily = throughDay === null || areaIds.length === 0
    ? []
    : await executor
      .select({
        areaId: businessLedgerEntries.areaId,
        day: businessLedgerEntries.day,
        usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
      })
      .from(businessLedgerEntries)
      .where(
        and(
          eq(businessLedgerEntries.companyId, companyId),
          inArray(businessLedgerEntries.areaId, areaIds),
          isNull(businessLedgerEntries.voidedAt),
          gte(businessLedgerEntries.day, addDays(view.firstDay, -7)),
          lte(businessLedgerEntries.day, throughDay),
        ),
      )
      .groupBy(businessLedgerEntries.areaId, businessLedgerEntries.day);
  // Fork (finance), decision B of the phase-1b review: an area also counts the ad spend without an area of the channel
  // and product only it holds among the live areas (rows written before it existed), over the same days.
  const defaultAreaRows = throughDay === null || areaIds.length === 0
    ? []
    : await loadDefaultAreaSpend(executor, { companyId, from: addDays(view.firstDay, -7), to: throughDay, areaIds });
  const rowsByArea = new Map<string, Array<{ day: BusinessDay; usdCents: string }>>();
  for (const entry of [...daily, ...defaultAreaRows]) {
    if (!entry.areaId) continue;
    const list = rowsByArea.get(entry.areaId) ?? [];
    list.push({ day: entry.day, usdCents: entry.usdCents });
    rowsByArea.set(entry.areaId, list);
  }

  const overrunRows = areaIds.length === 0
    ? []
    : await executor
      .select({
        id: businessDecisionLinks.id,
        areaId: businessDecisionLinks.areaId,
        state: businessDecisionLinks.state,
        interactionId: businessDecisionLinks.interactionId,
      })
      .from(businessDecisionLinks)
      .where(
        and(
          eq(businessDecisionLinks.companyId, companyId),
          eq(businessDecisionLinks.kind, "budget_overrun"),
          eq(businessDecisionLinks.month, month),
          inArray(businessDecisionLinks.areaId, areaIds),
        ),
      )
      .orderBy(asc(businessDecisionLinks.createdAt), asc(businessDecisionLinks.id));
  const overrunsByArea = new Map<string, BusinessBudgetAreaMonth["overrunLinks"]>();
  for (const link of overrunRows) {
    if (!link.areaId) continue;
    const list = overrunsByArea.get(link.areaId) ?? [];
    list.push({ linkId: link.id, state: link.state as BusinessDecisionLinkState, interactionId: link.interactionId });
    overrunsByArea.set(link.areaId, list);
  }

  const unmappedSpentCents = throughDay === null || input.areaIds !== undefined
    ? null
    : await executor
      .select({ cents: sql<string | null>`sum(${businessLedgerEntries.usdCents})::text` })
      .from(businessLedgerEntries)
      .where(
        and(
          eq(businessLedgerEntries.companyId, companyId),
          isNull(businessLedgerEntries.areaId),
          eq(businessLedgerEntries.category, "ad_spend"),
          isNull(businessLedgerEntries.voidedAt),
          gte(businessLedgerEntries.day, view.firstDay),
          lte(businessLedgerEntries.day, throughDay),
        ),
      )
      .then((rows) => {
        // Decision B: the rows an area counts by the default-area rule are not "Alana bağlı değil".
        const counted = sumCents(defaultAreaRows.filter((row) => row.day >= view.firstDay).map((row) => row.usdCents));
        const cents = rows[0]?.cents === null || rows[0]?.cents === undefined ? null : subtractCents(rows[0].cents, counted);
        return cents === null || compareCents(cents, 0) === 0 ? null : normalizeCents(cents);
      });

  const calcSettings = {
    budgetWarnPercent: settings?.budgetWarnPercent ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.budgetWarnPercent,
    budgetWarnEnabled: settings?.budgetWarnEnabled ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.budgetWarnEnabled,
    overrunCardsEnabled: settings?.overrunCardsEnabled ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.overrunCardsEnabled,
  };
  const areas: BusinessBudgetAreaMonth[] = [];
  for (const area of areaRows) {
    const plan = effectiveBudget(area.id, month, approved);
    const overrunLinks = overrunsByArea.get(area.id) ?? [];
    const calc = budgetArea({
      month,
      asOfDay: asOf,
      area: { channel: area.channel as BusinessAreaChannel, projectId: area.projectId },
      plan: plan ? { amountCents: plan.amountCents } : null,
      rows: rowsByArea.get(area.id) ?? [],
      sources,
      settings: calcSettings,
      overrunLinkStates: overrunLinks.map((link) => link.state),
    });
    if (area.status === "archived") {
      // An archived area is listed only for the spend it still has in this month; no card is opened for it.
      if (compareCents(calc.spentCents, 0) === 0) continue;
      calc.cardNeeded = false;
    }
    areas.push({ area, plan, planDecidedByUserId: plan ? decidedBy.get(plan.budgetId) ?? null : null, calc, overrunLinks });
  }

  return {
    month,
    asOfDay: asOf,
    isCurrentMonth: isCurrentBusinessMonth(month, asOf),
    ...progress,
    areas,
    totals: budgetTotals(
      areas.map((entry) => ({
        plan: entry.plan,
        spentCents: entry.calc.spentCents,
        forecastCents: entry.calc.forecastCents,
        paceStatus: entry.calc.paceStatus,
      })),
    ),
    unmappedSpentCents,
    defaultAreaRows,
  };
}

/** One area's month as Bütçe computes it (`loadBusinessBudgetAreaMonth`). */
export interface BusinessBudgetAreaMonthResult {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  /** The month's days: its first day and the last complete day the spend was read through. */
  view: BusinessMonthDays;
  /** Null when the loader leaves the area out (an archived area that did not spend in the month). */
  entry: BusinessBudgetAreaMonth | null;
}

/**
 * One area's §4.3 numbers of `month` from `loadBusinessBudgetMonth` itself (decision 4 of the phase-1b integration,
 * 2026-11-29): the overrun card freezes, and the budget request card shows, exactly what Bütçe shows for the area.
 */
export async function loadBusinessBudgetAreaMonth(
  executor: FinanceDbExecutor,
  input: Omit<BusinessBudgetLoadInput, "areaIds"> & { areaId: string },
): Promise<BusinessBudgetAreaMonthResult> {
  const { areaId, ...rest } = input;
  const loaded = await loadBusinessBudgetMonth(executor, { ...rest, areaIds: [areaId] });
  return {
    month: loaded.month,
    asOfDay: loaded.asOfDay,
    view: businessMonthDays(loaded.month, loaded.asOfDay),
    entry: loaded.areas.find((entry) => entry.area.id === areaId) ?? null,
  };
}

// ---------------------------------------------------------------------------
// GET /budgets (§6.3.5)
// ---------------------------------------------------------------------------

async function userNames(db: FinanceDbExecutor, userIds: Iterable<string | null>): Promise<Map<string, string>> {
  const ids = [...new Set([...userIds].filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, ids));
  return new Map(rows.flatMap((row) => (row.name?.trim() ? [[row.id, row.name.trim()] as const] : [])));
}

/**
 * Deciders of in-budget marketing decisions per area (§2.3.2 `department_id`): the deciders of the area's own room
 * when it names a live room of this company (its owners when that room has none, as routing does), else those of
 * the room that decides `marketing` (`resolveRoutingTarget`, which falls back to the owners). Budget cards always go
 * to the owners (§10.1), hence `budget: "owners"`.
 */
async function marketingDeciders(db: FinanceDbExecutor, companyId: string, areas: BusinessBudgetAreaRow[]): Promise<Map<string | null, string[]>> {
  // The departments service only reads here, so it may run inside the caller's transaction.
  const departments = departmentService(db as unknown as Db);
  const result = new Map<string | null, string[]>();
  result.set(null, (await departments.resolveRoutingTarget(companyId, { category: "marketing" })).deciderUserIds);
  for (const departmentId of new Set(areas.map((area) => area.departmentId).filter((id): id is string => id !== null))) {
    const room = await departments.getById(departmentId);
    if (!room || room.companyId !== companyId || room.archivedAt) continue;
    const deciders = await departments.deciderUserIds(room.id);
    result.set(departmentId, deciders.length > 0 ? deciders : await departments.activeOwnerUserIds(companyId));
  }
  return result;
}

type BudgetChild = BusinessBudgetsAreaView["children"][number];

/**
 * The "other entries" child's name: the Turkish fallback of a fixed label. The screen labels the child by its kind
 * (`entries`) in the viewer's language; the name keeps it from showing blank (review 1b #10).
 */
export const BUSINESS_BUDGET_ENTRIES_CHILD_NAME = "Diğer kayıtlar";

/**
 * The area's spend in the month split into its ad campaigns, its Paperclip campaigns (rows with a roadmap item but no
 * ad campaign) and one `entries` child for the rest. The `entries` child has no id and the fixed name
 * `BUSINESS_BUDGET_ENTRIES_CHILD_NAME`; ledger details (vendors, notes) never reach this view, which agents may read.
 * `defaultAreaRows` (decision B) add the unassigned ad spend the loader counted in an area, so the children add up to
 * the area's spend.
 */
async function areaChildren(
  db: FinanceDbExecutor,
  companyId: string,
  areaIds: string[],
  window: { firstDay: BusinessDay; throughDay: BusinessDay | null },
  defaultAreaRows: readonly BusinessDefaultAreaSpendRow[] = [],
): Promise<Map<string, BudgetChild[]>> {
  const result = new Map<string, BudgetChild[]>();
  if (window.throughDay === null || areaIds.length === 0) return result;
  const throughDay = window.throughDay;
  const areaRows = await db
    .select({
      areaId: businessLedgerEntries.areaId,
      campaignId: businessLedgerEntries.businessCampaignId,
      roadmapItemId: businessLedgerEntries.roadmapItemId,
      usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
    })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.areaId, areaIds),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, window.firstDay),
        lte(businessLedgerEntries.day, window.throughDay),
      ),
    )
    .groupBy(businessLedgerEntries.areaId, businessLedgerEntries.businessCampaignId, businessLedgerEntries.roadmapItemId);
  const rows: Array<{ areaId: string | null; campaignId: string | null; roadmapItemId: string | null; usdCents: string }> = [
    ...areaRows,
    ...defaultAreaRows.filter((row) => row.day >= window.firstDay && row.day <= throughDay),
  ];
  const campaignIds = [...new Set(rows.map((row) => row.campaignId).filter((id): id is string => id !== null))];
  const itemIds = [...new Set(rows.filter((row) => row.campaignId === null).map((row) => row.roadmapItemId).filter((id): id is string => id !== null))];
  const campaigns = campaignIds.length === 0
    ? new Map<string, { name: string; brandSearch: boolean }>()
    : new Map(
      (
        await db
          .select({ id: businessCampaigns.id, name: businessCampaigns.name, brandSearch: businessCampaigns.brandSearch })
          .from(businessCampaigns)
          .where(and(eq(businessCampaigns.companyId, companyId), inArray(businessCampaigns.id, campaignIds)))
      ).map((row) => [row.id, { name: row.name, brandSearch: row.brandSearch }] as const),
    );
  const items = itemIds.length === 0
    ? new Map<string, string>()
    : new Map(
      (
        await db
          .select({ id: roadmapItems.id, title: roadmapItems.title })
          .from(roadmapItems)
          .where(and(eq(roadmapItems.companyId, companyId), inArray(roadmapItems.id, itemIds)))
      ).map((row) => [row.id, row.title] as const),
    );

  const sums = new Map<string, Map<string, { child: Omit<BudgetChild, "spentCents">; amounts: string[] }>>();
  for (const row of rows) {
    if (!row.areaId) continue;
    const byKey = sums.get(row.areaId) ?? new Map();
    sums.set(row.areaId, byKey);
    let key: string;
    let child: Omit<BudgetChild, "spentCents">;
    const campaign = row.campaignId ? campaigns.get(row.campaignId) : undefined;
    const title = row.roadmapItemId ? items.get(row.roadmapItemId) : undefined;
    if (row.campaignId && campaign) {
      key = `c:${row.campaignId}`;
      child = { kind: "ad_campaign", id: row.campaignId, name: campaign.name, brandSearch: campaign.brandSearch };
    } else if (!row.campaignId && row.roadmapItemId && title !== undefined) {
      key = `r:${row.roadmapItemId}`;
      child = { kind: "paperclip_campaign", id: row.roadmapItemId, name: title };
    } else {
      key = "e";
      child = { kind: "entries", id: null, name: BUSINESS_BUDGET_ENTRIES_CHILD_NAME };
    }
    const entry = byKey.get(key) ?? { child, amounts: [] };
    entry.amounts.push(row.usdCents);
    byKey.set(key, entry);
  }
  for (const [areaId, byKey] of sums) {
    const children: BudgetChild[] = [];
    for (const { child, amounts } of byKey.values()) {
      const spentCents = sumCents(amounts);
      if (compareCents(spentCents, 0) === 0) continue;
      children.push({ ...child, spentCents });
    }
    children.sort((a, b) => {
      if ((a.kind === "entries") !== (b.kind === "entries")) return a.kind === "entries" ? 1 : -1;
      const bySpend = compareCents(b.spentCents, a.spentCents);
      return bySpend !== 0 ? bySpend : a.name.localeCompare(b.name, "tr");
    });
    result.set(areaId, children);
  }
  return result;
}

function budgetLite(row: BusinessBudgetRow, agentNames: Map<string, string>): BusinessBudgetLite {
  return {
    budgetId: row.id,
    amountCents: normalizeCents(row.amountCents),
    status: row.status as BusinessBudgetStatus,
    reason: row.reason,
    draftedByAgentName: row.draftedByAgentId ? agentNames.get(row.draftedByAgentId) ?? null : null,
    updatedAt: row.updatedAt.toISOString(),
    // Review #6 (2026-11-29): a draft's targets fill the request form, so a card opened from it keeps them.
    expected: { ...(row.expected ?? {}) } as BusinessBudgetExpected,
  };
}

const AREA_LINK_KINDS: BusinessDecisionLinkKind[] = ["budget_request", "budget_overrun"];

/**
 * `GET /budgets?month=` (§6.3.5). The caller settles ended cards first (§10.6), so `openLinks` and `next.requested`
 * show live cards only. `history` lists approved requests with their results (phase 2, `request-results.ts`). It only reads, so it also runs inside a
 * read-only snapshot: the summary passes it as its `readBudgets` hook with its transaction and context
 * (`{ companyId, settings, month, now }`).
 */
export async function buildBusinessBudgetsView(
  db: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; month: BusinessMonth; now: Date },
): Promise<BusinessBudgetsView> {
  const { companyId, month } = input;
  const loaded = await loadBusinessBudgetMonth(db, input);
  const areaIds = loaded.areas.map((entry) => entry.area.id);
  const view = businessMonthDays(month, loaded.asOfDay);
  const nextMonth = businessAddMonths(month, 1);

  const projectIds = [...new Set(loaded.areas.map((entry) => entry.area.projectId).filter((id): id is string => id !== null))];
  const projectNames = projectIds.length === 0
    ? new Map<string, string>()
    : new Map(
      (
        await db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)))
      ).map((row) => [row.id, row.name] as const),
    );

  const nextRows: BusinessBudgetRow[] = areaIds.length === 0
    ? []
    : await db
      .select()
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, companyId),
          inArray(businessBudgets.areaId, areaIds),
          eq(businessBudgets.month, nextMonth),
          inArray(businessBudgets.status, ["draft", "requested", "approved"]),
        ),
      );
  const draftedByAgentIds = [...new Set(nextRows.map((row) => row.draftedByAgentId).filter((id): id is string => id !== null))];
  const agentNames = draftedByAgentIds.length === 0
    ? new Map<string, string>()
    : new Map(
      (
        await db
          .select({ id: agents.id, name: agents.name })
          .from(agents)
          .where(and(eq(agents.companyId, companyId), inArray(agents.id, draftedByAgentIds)))
      ).map((row) => [row.id, row.name] as const),
    );

  // Open budget cards of the company; a request link names its area directly or through its budget (§2.3.11).
  const openLinkRows = await db
    .select({
      id: businessDecisionLinks.id,
      kind: businessDecisionLinks.kind,
      interactionId: businessDecisionLinks.interactionId,
      state: businessDecisionLinks.state,
      areaId: businessDecisionLinks.areaId,
      month: businessDecisionLinks.month,
      budgetId: businessDecisionLinks.budgetId,
      budgetAreaId: businessBudgets.areaId,
    })
    .from(businessDecisionLinks)
    .leftJoin(
      businessBudgets,
      and(eq(businessBudgets.id, businessDecisionLinks.budgetId), eq(businessBudgets.companyId, companyId)),
    )
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        eq(businessDecisionLinks.state, "open"),
        inArray(businessDecisionLinks.kind, AREA_LINK_KINDS),
      ),
    )
    .orderBy(asc(businessDecisionLinks.createdAt), asc(businessDecisionLinks.id));
  const interactionByBudget = new Map<string, string>();
  const openLinksByArea = new Map<string, BusinessBudgetsAreaView["openLinks"]>();
  for (const link of openLinkRows) {
    if (link.kind === "budget_request" && link.budgetId && link.interactionId) interactionByBudget.set(link.budgetId, link.interactionId);
    const areaId = link.areaId ?? link.budgetAreaId;
    if (!areaId) continue;
    const list = openLinksByArea.get(areaId) ?? [];
    list.push({
      linkId: link.id,
      kind: link.kind as BusinessDecisionLinkKind,
      interactionId: link.interactionId,
      state: link.state as BusinessDecisionLinkState,
      // The link's own month (review 1b #8): a card left open when the month turned is never the viewed month's.
      month: (link.month as BusinessMonth | null) ?? null,
    });
    openLinksByArea.set(areaId, list);
  }

  const children = await areaChildren(db, companyId, areaIds, { firstDay: view.firstDay, throughDay: view.throughDay }, loaded.defaultAreaRows);
  const deciders = await marketingDeciders(db, companyId, loaded.areas.map((entry) => entry.area));
  const names = await userNames(db, [
    ...loaded.areas.map((entry) => entry.planDecidedByUserId),
    ...[...deciders.values()].flat(),
  ]);

  const areas: BusinessBudgetsAreaView[] = loaded.areas.map(({ area, plan, planDecidedByUserId, calc }) => {
    const next = nextRows.filter((row) => row.areaId === area.id);
    const draft = next.find((row) => row.status === "draft") ?? null;
    const requested = next.find((row) => row.status === "requested") ?? null;
    const approvedNext = next.find((row) => row.status === "approved") ?? null;
    const requestedInteraction = requested ? interactionByBudget.get(requested.id) ?? null : null;
    const marketing = deciders.get(area.departmentId) ?? deciders.get(null) ?? [];
    return {
      areaId: area.id,
      key: area.key,
      name: area.name,
      channel: area.channel as BusinessAreaChannel,
      projectId: area.projectId,
      projectName: area.projectId ? projectNames.get(area.projectId) ?? null : null,
      status: area.status as BusinessAreaStatus,
      returnMeasure: area.returnMeasure as BusinessAreaReturnMeasure,
      plan: plan
        ? {
          budgetId: plan.budgetId,
          amountCents: plan.amountCents,
          carriedOverFrom: plan.carriedOverFrom,
          decidedAt: plan.decidedAt,
          decidedByName: planDecidedByUserId ? names.get(planDecidedByUserId) ?? null : null,
        }
        : null,
      spentCents: calc.spentCents,
      spentPercent: calc.spentPercent,
      dataThroughDay: calc.dataThroughDay,
      missingDays: calc.missingDays,
      paceCentsPerDay: calc.paceCentsPerDay,
      forecastCents: calc.forecastCents,
      forecastPercent: calc.forecastPercent,
      paceStatus: calc.paceStatus,
      overByCents: calc.overByCents,
      fillDay: calc.fillDay,
      filled: calc.filled,
      warn: calc.warn,
      cardNeeded: calc.cardNeeded,
      deciders: {
        budget: "owners",
        marketing: marketing.map((userId) => ({ userId, name: names.get(userId) ?? userId })),
      },
      children: children.get(area.id) ?? [],
      next: {
        month: nextMonth,
        draft: draft ? budgetLite(draft, agentNames) : null,
        // A request whose card is not created yet (the compensation window of §10.1) has no interaction to open.
        requested: requested && requestedInteraction ? { ...budgetLite(requested, agentNames), interactionId: requestedInteraction } : null,
        approved: approvedNext ? budgetLite(approvedNext, agentNames) : null,
      },
      openLinks: openLinksByArea.get(area.id) ?? [],
    };
  });

  return {
    month,
    asOfDay: loaded.asOfDay,
    daysInMonth: loaded.daysInMonth,
    daysElapsed: loaded.daysElapsed,
    monthElapsedPercent: loaded.monthElapsedPercent,
    totals: loaded.totals,
    areas,
    unmapped: loaded.unmappedSpentCents === null ? null : { spentCents: loaded.unmappedSpentCents },
    // Fork (finance, phase 2): approved requests' expected against actual, with the settled ones' summary (§4.8).
    ...(await budgetHistory(db, input)),
  };
}
