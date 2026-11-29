/**
 * Fork (finance, phase 2): what an approved budget request expected against what happened (doc/business-finance.md
 * §4.8; the `history` of `GET /budgets`, §6.3.5; an area's earlier requests on a new budget card, §10.2).
 *
 * The actuals of an area's month M (`loadBusinessRequestActuals`):
 *   - spend: the area's non-voided ledger rows from M's first day to its last complete day (the rows the earlier
 *     requests of phase 1b read);
 *   - new subscribers: Σ `new_paid_by_install` of the area's campaigns with install day in M, null while no such row
 *     exists (so "no data" never reads as zero);
 *   - the 60-day ratio: the aggregate r(60) of those campaigns' cohorts installed in M (the shared `returnCurve` over the
 *     campaigns' ad spend of M's days and their 60-day cohort rows, summed revenue over summed spend), only once
 *     lastDay(M) + 60 ≤ asOfDay; null before that and while no cohort row exists.
 * The area's campaigns in M are those mapped to it plus those whose ad spend rows of M carry it. The result is the shared
 * `requestResult` (Tuttu, Kısmen, Tutmadı, Sürüyor, Başlamadı, Ölçülmedi) and the summary line "Sonuçlanan 2 istek: 1
 * tuttu · 1 kısmen" the shared `summarizeRequestResults`; nothing is calculated here besides the sums they take.
 *
 * Only budgets a `budget_request` link names count as requests (review 1b #15): an approved overrun card's budget is not
 * one. Every query filters by `company_id` (H5); the file only reads.
 */
import { and, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import {
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessCohortReturns,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMeasures,
} from "@paperclipai/db";
import {
  BUSINESS_REQUEST_RESULT_DAYS,
  addDays,
  asOfDay as financeAsOfDay,
  businessAddMonths,
  businessMonthDays,
  businessMonthLastDay,
  dayDiff,
  normalizeCents,
  requestResult,
  returnCurve,
  summarizeRequestResults,
  type BusinessBudgetExpected,
  type BusinessBudgetsView,
  type BusinessCents,
  type BusinessCohortInput,
  type BusinessDay,
  type BusinessIncomeBasis,
  type BusinessMonth,
  type BusinessRatio,
  type BusinessSpendInput,
} from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { businessIncomeBasisOf } from "./campaign-numbers.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";

/** What happened in a request's area and month (§4.8). */
export interface BusinessRequestActual {
  spentCents: BusinessCents;
  newSubscribers: number | null;
  ratio60: BusinessRatio | null;
}

/** The months of requests `GET /budgets` lists: the viewed month and the eleven before it. */
export const BUSINESS_BUDGET_HISTORY_MONTHS = 12;
/** At most this many requests in `history`, newest month first. */
export const BUSINESS_BUDGET_HISTORY_LIMIT = 50;

export function businessRequestActualKey(areaId: string, month: BusinessMonth): string {
  return `${areaId}|${month}`;
}

/** The day the 60-day result of month M is final: lastDay(M) + 60 (the shared rule's `finalOn`). */
export function businessRequestFinalOn(month: BusinessMonth): BusinessDay {
  return addDays(businessMonthLastDay(month), BUSINESS_REQUEST_RESULT_DAYS);
}

/** The company's income basis from its settings row (`net` while it has none). */
export async function businessCompanyIncomeBasis(executor: FinanceDbExecutor, companyId: string): Promise<BusinessIncomeBasis> {
  const [row] = await executor
    .select({ incomeBasis: businessFinanceSettings.incomeBasis })
    .from(businessFinanceSettings)
    .where(eq(businessFinanceSettings.companyId, companyId));
  return businessIncomeBasisOf(row ?? null);
}

function countOf(text: string | null | undefined): number {
  if (text === null || text === undefined) return 0;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** The actuals of one month for the given areas (see the file comment). */
async function monthActuals(
  executor: FinanceDbExecutor,
  input: { companyId: string; basis: BusinessIncomeBasis; asOf: BusinessDay; month: BusinessMonth; areaIds: string[] },
): Promise<Map<string, BusinessRequestActual>> {
  const { companyId, asOf, month, areaIds } = input;
  const out = new Map<string, BusinessRequestActual>();
  const zero = normalizeCents("0");
  const view = businessMonthDays(month, asOf);
  if (view.throughDay === null) {
    for (const areaId of areaIds) out.set(areaId, { spentCents: zero, newSubscribers: null, ratio60: null });
    return out;
  }
  const from = view.firstDay;
  const through = view.throughDay;
  const inMonth = and(gte(businessLedgerEntries.day, from), lte(businessLedgerEntries.day, through));

  const spendRows = await executor
    .select({ areaId: businessLedgerEntries.areaId, total: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
    .from(businessLedgerEntries)
    .where(and(eq(businessLedgerEntries.companyId, companyId), inArray(businessLedgerEntries.areaId, areaIds), isNull(businessLedgerEntries.voidedAt), inMonth))
    .groupBy(businessLedgerEntries.areaId);
  const spend = new Map(spendRows.map((row) => [row.areaId as string, normalizeCents(row.total)]));

  // The area's campaigns in M: mapped to it, or with ad spend rows of M in it.
  const campaignsByArea = new Map<string, Set<string>>();
  const addCampaign = (areaId: string | null, campaignId: string | null) => {
    if (!areaId || !campaignId) return;
    const set = campaignsByArea.get(areaId) ?? new Set<string>();
    set.add(campaignId);
    campaignsByArea.set(areaId, set);
  };
  const rowCampaigns = await executor
    .selectDistinct({ areaId: businessLedgerEntries.areaId, campaignId: businessLedgerEntries.businessCampaignId })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.areaId, areaIds),
        isNotNull(businessLedgerEntries.businessCampaignId),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        inMonth,
      ),
    );
  for (const row of rowCampaigns) addCampaign(row.areaId, row.campaignId);
  const mapped = await executor
    .select({ id: businessCampaigns.id, areaId: businessCampaigns.areaId })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), inArray(businessCampaigns.areaId, areaIds), eq(businessCampaigns.kind, "ad_campaign")));
  for (const row of mapped) addCampaign(row.areaId, row.id);
  const campaignIds = [...new Set([...campaignsByArea.values()].flatMap((set) => [...set]))];

  const paid = new Map<string, number>();
  if (campaignIds.length > 0) {
    const paidRows = await executor
      .select({ campaignId: businessMeasures.businessCampaignId, total: sql<string>`sum(${businessMeasures.value})::text` })
      .from(businessMeasures)
      .where(
        and(
          eq(businessMeasures.companyId, companyId),
          eq(businessMeasures.metric, "new_paid_by_install"),
          inArray(businessMeasures.businessCampaignId, campaignIds),
          gte(businessMeasures.day, from),
          lte(businessMeasures.day, through),
        ),
      )
      .groupBy(businessMeasures.businessCampaignId);
    for (const row of paidRows) paid.set(row.campaignId as string, countOf(row.total));
  }

  // The 60-day ratio only once every install day of M is 60 days old (§4.8).
  const settled = businessRequestFinalOn(month) <= asOf;
  let cohorts: BusinessCohortInput[] = [];
  let campaignSpend: BusinessSpendInput[] = [];
  if (settled && campaignIds.length > 0) {
    cohorts = (
      await executor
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
            inArray(businessCohortReturns.businessCampaignId, campaignIds),
            eq(businessCohortReturns.ageDays, BUSINESS_REQUEST_RESULT_DAYS),
            gte(businessCohortReturns.installDay, from),
            lte(businessCohortReturns.installDay, through),
          ),
        )
    ).map((row) => ({ ...row, campaignId: row.campaignId as string }));
    campaignSpend = (
      await executor
        .select({
          campaignId: businessLedgerEntries.businessCampaignId,
          day: businessLedgerEntries.day,
          usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
        })
        .from(businessLedgerEntries)
        .where(
          and(
            eq(businessLedgerEntries.companyId, companyId),
            inArray(businessLedgerEntries.businessCampaignId, campaignIds),
            eq(businessLedgerEntries.category, "ad_spend"),
            isNull(businessLedgerEntries.voidedAt),
            inMonth,
          ),
        )
        .groupBy(businessLedgerEntries.businessCampaignId, businessLedgerEntries.day)
    ).map((row) => ({ ...row, campaignId: row.campaignId as string }));
  }

  for (const areaId of areaIds) {
    const own = campaignsByArea.get(areaId) ?? new Set<string>();
    const counted = [...own].filter((id) => paid.has(id));
    let ratio60: BusinessRatio | null = null;
    if (settled && own.size > 0) {
      const { curve } = returnCurve({
        cohorts: cohorts.filter((row) => own.has(row.campaignId as string)),
        spend: campaignSpend.filter((row) => own.has(row.campaignId as string)),
        asOfDay: asOf,
        basis: input.basis,
        // The window covers M itself, however long ago it was (the curve's own lookback is 120 days).
        lookbackDays: dayDiff(asOf, from) + 1,
        ages: [BUSINESS_REQUEST_RESULT_DAYS],
      });
      ratio60 = curve[0]?.ratio ?? null;
    }
    out.set(areaId, {
      spentCents: spend.get(areaId) ?? zero,
      newSubscribers: counted.length === 0 ? null : counted.reduce((sum, id) => sum + (paid.get(id) ?? 0), 0),
      ratio60,
    });
  }
  return out;
}

/**
 * The actuals of each requested area and month, keyed by `businessRequestActualKey(areaId, month)`. One batch of reads
 * per distinct month.
 */
export async function loadBusinessRequestActuals(
  executor: FinanceDbExecutor,
  input: { companyId: string; basis: BusinessIncomeBasis; asOf: BusinessDay; requests: ReadonlyArray<{ areaId: string; month: BusinessMonth }> },
): Promise<Map<string, BusinessRequestActual>> {
  const byMonth = new Map<BusinessMonth, Set<string>>();
  for (const request of input.requests) {
    const set = byMonth.get(request.month) ?? new Set<string>();
    set.add(request.areaId);
    byMonth.set(request.month, set);
  }
  const out = new Map<string, BusinessRequestActual>();
  for (const [month, areas] of byMonth) {
    const actuals = await monthActuals(executor, { companyId: input.companyId, basis: input.basis, asOf: input.asOf, month, areaIds: [...areas] });
    for (const [areaId, actual] of actuals) out.set(businessRequestActualKey(areaId, month), actual);
  }
  return out;
}

export type BusinessBudgetHistoryRow = BusinessBudgetsView["history"][number];

/**
 * `GET /budgets` `history` (§6.3.5, the Bütçe table "Önceki bütçe istekleri: beklenen ne idi, ne oldu?"): the approved
 * (or since superseded) area budgets born from a budget request, for the viewed month and the eleven before it, newest
 * month first, at most 50; each with its plan before, what it expected, what happened and the shared result, plus the
 * summary of the settled ones. Read-only.
 */
export async function buildBusinessBudgetHistory(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; month: BusinessMonth; now: Date },
): Promise<{ history: BusinessBudgetHistoryRow[]; summary: ReturnType<typeof summarizeRequestResults> }> {
  const { companyId, month } = input;
  const asOf = financeAsOfDay(input.now, financeTimeZone(input.settings));
  const rows = await executor
    .select()
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        isNotNull(businessBudgets.areaId),
        inArray(businessBudgets.status, ["approved", "superseded"]),
        isNotNull(businessBudgets.requestedAt),
        isNotNull(businessBudgets.decidedAt),
        gte(businessBudgets.month, businessAddMonths(month, -(BUSINESS_BUDGET_HISTORY_MONTHS - 1))),
        lte(businessBudgets.month, month),
        exists(
          executor
            .select({ id: businessDecisionLinks.id })
            .from(businessDecisionLinks)
            .where(
              and(
                eq(businessDecisionLinks.companyId, companyId),
                eq(businessDecisionLinks.kind, "budget_request"),
                eq(businessDecisionLinks.budgetId, businessBudgets.id),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(businessBudgets.month), desc(businessBudgets.decidedAt), desc(businessBudgets.id))
    .limit(BUSINESS_BUDGET_HISTORY_LIMIT);
  if (rows.length === 0) return { history: [], summary: summarizeRequestResults([]) };

  const areaIds = [...new Set(rows.map((row) => row.areaId as string))];
  const areaNames = new Map(
    (
      await executor
        .select({ id: businessAreas.id, name: businessAreas.name })
        .from(businessAreas)
        .where(and(eq(businessAreas.companyId, companyId), inArray(businessAreas.id, areaIds)))
    ).map((row) => [row.id, row.name] as const),
  );
  const previousIds = [...new Set(rows.map((row) => row.previousBudgetId).filter((id): id is string => id !== null))];
  const previous = new Map(
    previousIds.length === 0
      ? []
      : (
        await executor
          .select({ id: businessBudgets.id, amountCents: businessBudgets.amountCents })
          .from(businessBudgets)
          .where(and(eq(businessBudgets.companyId, companyId), inArray(businessBudgets.id, previousIds)))
      ).map((row) => [row.id, normalizeCents(row.amountCents)] as const),
  );
  const deciderIds = [...new Set(rows.map((row) => row.decidedByUserId).filter((id): id is string => typeof id === "string" && id.length > 0))];
  const deciderNames = new Map(
    deciderIds.length === 0
      ? []
      : (await executor.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, deciderIds)))
        .flatMap((row) => (row.name?.trim() ? [[row.id, row.name.trim()] as const] : [])),
  );
  const actuals = await loadBusinessRequestActuals(executor, {
    companyId,
    basis: businessIncomeBasisOf(input.settings),
    asOf,
    requests: rows.map((row) => ({ areaId: row.areaId as string, month: row.month as string })),
  });

  const history = rows.map((row): BusinessBudgetHistoryRow => {
    const areaId = row.areaId as string;
    const rowMonth = row.month as string;
    const expected = { ...(row.expected ?? {}) } as BusinessBudgetExpected;
    const actual = actuals.get(businessRequestActualKey(areaId, rowMonth)) ?? { spentCents: normalizeCents("0"), newSubscribers: null, ratio60: null };
    const { result, finalOn } = requestResult({ budget: { month: rowMonth, expected }, actuals: actual, asOfDay: asOf });
    return {
      budgetId: row.id,
      areaId,
      areaName: areaNames.get(areaId) ?? "—",
      month: rowMonth,
      previousAmountCents: row.previousBudgetId ? previous.get(row.previousBudgetId) ?? null : null,
      amountCents: normalizeCents(row.amountCents),
      decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
      decidedByName: row.decidedByUserId ? deciderNames.get(row.decidedByUserId) ?? null : null,
      expected,
      actual,
      result,
      finalOn,
    };
  });
  return { history, summary: summarizeRequestResults(history.map((row) => row.result)) };
}
