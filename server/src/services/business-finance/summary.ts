/**
 * Fork (finance): the company summary, Genel bakış (doc/business-finance.md §6.3.4), and the per-company row of the
 * owner's all-companies summary (§6.3.7, built in `summary-companies.ts` on the loaders here).
 *
 * Every number comes from the shared §4 rules: `computeProfitAndLoss`, `computeProducts`, `computeSixMonths`,
 * `monthComparisonWindow` with `compareMonths`, `computeSubscriberMovement` (lost from the `expired_subscribers`
 * measure, with the "geri dönen ve diğer" line), `totalPicture` and `attentionItems`. This file only loads rows and
 * maps results:
 *   - ledger rows are summed in SQL by day, category, product, area, kind, acquisition and certainty (country and
 *     campaign are not P&L dimensions), non-voided, from the first day of M − 5 to the view's last day (asOfDay);
 *   - AI and agent cost is read from `cost_events` by the days of the finance time zone (H8: read, never copied), through
 *     the ledger's per-day reader (Kayıtlar's virtual rows), and summed per month (the current month to asOfDay);
 *   - salaries and fixed costs count only while their switches are on (the shared rule reads the settings);
 *   - freshness, late and failing sources and the recurring invoice reminders come from the source cards
 *     (`buildSourceViews`), the budget items and totals from the budgets service's month loader
 *     (`loadBusinessBudgetMonth`, a read; `GET /budgets` and the `GET /access` count read the same numbers); phase 2 adds
 *     the ad spend without an area (`loadBusinessUnmappedAdSpend`) and the stop cards (`loadBusinessStopAttention`).
 * The reads run in one repeatable-read, read-only snapshot, so the lines agree and nothing can be written (H6).
 * Activity is not written: these are reads.
 */
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  businessAreas,
  businessDataSources,
  businessDecisionLinks,
  businessLedgerEntries,
  businessMeasures,
  businessMonthCloses,
  issueThreadInteractions,
  projects,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_SNAPSHOT_FALLBACK_DAYS,
  addDays,
  asOfDay as financeAsOfDay,
  attentionItems,
  businessAddMonths,
  businessMonthDays,
  businessMonthFirstDay,
  compareMonths,
  computeProducts,
  computeProfitAndLoss,
  computeSixMonths,
  computeSubscriberMovement,
  effectiveCertainty,
  isCurrentBusinessMonth,
  monthComparisonWindow,
  normalizeCents,
  sumCents,
  totalPicture,
  type BusinessAcquisition,
  type BusinessAttentionAreaInput,
  type BusinessAttentionReminderInput,
  type BusinessCents,
  type BusinessCertainty,
  type BusinessDay,
  type BusinessFinanceSummary,
  type BusinessIncomeBasis,
  type BusinessLedgerCategory,
  type BusinessLedgerDirection,
  type BusinessMonth,
  type BusinessMonthComparison,
  type BusinessMonthDays,
  type BusinessPnlRow,
  type BusinessSourceView,
  type BusinessSubscriberGain,
  type BusinessSubscriberLoss,
  type BusinessSubscriberSnapshot,
  type BusinessSubscriptionKind,
  type PnlInput,
  type PnlResult,
} from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { loadBusinessBudgetMonth, type BusinessBudgetMonth } from "./budgets.js";
import { loadBusinessUnmappedAdSpend } from "./campaigns.js";
import { loadBusinessAgentCostDays } from "./ledger.js";
import { buildSourceViews } from "./source-views.js";
import { loadBusinessStopAttention } from "./stop-attention.js";
import {
  computeSourceDisplayStatus,
  financeTimeZone,
  listBusinessSources,
  type FinanceDbExecutor,
  type FinanceTx,
} from "./sources.js";

// ---------------------------------------------------------------------------
// Context, clock and the read snapshot
// ---------------------------------------------------------------------------

/** What every summary read needs: the company, its settings row (null reads as the defaults), the month and the clock. */
export interface FinanceSummaryContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  month: BusinessMonth;
  now: Date;
}

/** The months the summary reads (M and the five before it, oldest first). */
export function summaryMonths(month: BusinessMonth): BusinessMonth[] {
  return [-5, -4, -3, -2, -1, 0].map((offset) => businessAddMonths(month, offset));
}

/** One repeatable-read, read-only snapshot: the lines of a summary agree, and nothing can be written (H6). */
export function inFinanceReadSnapshot<T>(db: Db, work: (tx: FinanceTx) => Promise<T>): Promise<T> {
  return db.transaction(work, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** The finance time zone, asOfDay (yesterday there) and the viewed month's days. */
export interface FinanceSummaryClock {
  timeZone: string;
  asOf: BusinessDay;
  view: BusinessMonthDays;
}

function summaryClock(context: FinanceSummaryContext): FinanceSummaryClock {
  const timeZone = financeTimeZone(context.settings);
  const asOf = financeAsOfDay(context.now, timeZone);
  return { timeZone, asOf, view: businessMonthDays(context.month, asOf) };
}

/** The P&L switches of the settings row (or the plan §11 defaults while the owner never saved one); the month close reads them too. */
export function pnlSwitches(settings: BusinessFinanceSettingsRow | null): Pick<PnlInput, "incomeBasis" | "includeSalaries" | "includeFixedCosts"> {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return {
    incomeBasis: (settings?.incomeBasis ?? defaults.incomeBasis) as BusinessIncomeBasis,
    includeSalaries: settings?.includeSalaries ?? defaults.includeSalaries,
    includeFixedCosts: settings?.includeFixedCosts ?? defaults.includeFixedCosts,
  };
}

// ---------------------------------------------------------------------------
// Loaders (each filtered by company_id, H5)
// ---------------------------------------------------------------------------

/** A ledger sum as the P&L reads it, with the count of rows behind it and whether they used a last-known rate. */
export interface FinanceLedgerAggregate extends BusinessPnlRow {
  fxEstimated: boolean;
  entryCount: number;
}

/**
 * Non-voided ledger rows of the company from `from` to `to`, summed by every dimension the P&L rules read (day,
 * category, product, area, subscription kind, acquisition, certainty and the last-known-rate flag); `usd_cents` is
 * summed exactly in SQL and sent as text.
 */
export async function loadFinanceLedgerAggregates(
  executor: FinanceDbExecutor,
  companyId: string,
  from: BusinessDay,
  to: BusinessDay,
): Promise<FinanceLedgerAggregate[]> {
  if (to < from) return [];
  const entries = businessLedgerEntries;
  const rows = await executor
    .select({
      day: entries.day,
      direction: entries.direction,
      category: entries.category,
      projectId: entries.projectId,
      areaId: entries.areaId,
      subscriptionKind: entries.subscriptionKind,
      acquisition: entries.acquisition,
      certainty: entries.certainty,
      fxEstimated: entries.fxEstimated,
      usdCents: sql<string>`sum(${entries.usdCents})::text`,
      entryCount: sql<number>`count(*)::int`,
    })
    .from(entries)
    .where(and(eq(entries.companyId, companyId), isNull(entries.voidedAt), gte(entries.day, from), lte(entries.day, to)))
    .groupBy(
      entries.day,
      entries.direction,
      entries.category,
      entries.projectId,
      entries.areaId,
      entries.subscriptionKind,
      entries.acquisition,
      entries.certainty,
      entries.fxEstimated,
    );
  return rows.map((row) => ({
    day: row.day,
    direction: row.direction as BusinessLedgerDirection,
    category: row.category as BusinessLedgerCategory,
    usdCents: normalizeCents(row.usdCents),
    projectId: row.projectId,
    areaId: row.areaId,
    subscriptionKind: (row.subscriptionKind as BusinessSubscriptionKind | null) ?? null,
    acquisition: (row.acquisition as BusinessAcquisition | null) ?? null,
    effectiveCertainty: effectiveCertainty({ fxEstimated: row.fxEstimated, certainty: row.certainty as BusinessCertainty }),
    fxEstimated: row.fxEstimated,
    entryCount: Number(row.entryCount),
  }));
}

/** Finance days whose AI and agent cost is summed, both ends included (empty when `lastDay` is before `firstDay`). */
export interface FinanceCostWindow {
  key: string;
  firstDay: BusinessDay;
  lastDay: BusinessDay;
}

/**
 * The AI-cost windows of the six months (days 1 … min(lastDay, asOfDay): the current month ends at asOfDay like every
 * other line, a future month reads nothing) and, when given, the comparison window (the previous month's days
 * 1 … `previousAsOfDay`), keyed by month and "compare".
 */
export function financeCostWindows(
  months: readonly BusinessMonth[],
  asOf: BusinessDay,
  comparison: { previousMonth: BusinessMonth; previousAsOfDay: BusinessDay } | null,
): FinanceCostWindow[] {
  const windows: FinanceCostWindow[] = months.map((month) => {
    const view = businessMonthDays(month, asOf);
    return { key: month, firstDay: view.firstDay, lastDay: view.throughDay ?? addDays(view.firstDay, -1) };
  });
  if (comparison) {
    windows.push({ key: "compare", firstDay: businessMonthFirstDay(comparison.previousMonth), lastDay: comparison.previousAsOfDay });
  }
  return windows;
}

/**
 * Paperclip's own AI and agent cost inside each window (H8: read from `cost_events`, never copied), summed from the
 * ledger's per-day reader (`loadBusinessAgentCostDays`: the days of the finance time zone, Kayıtlar's virtual rows), so
 * the P&L line and Kayıtlar's daily rows always add up to the same amount.
 */
export async function loadFinanceAgentCost(
  executor: FinanceDbExecutor,
  companyId: string,
  timeZone: string,
  windows: readonly FinanceCostWindow[],
): Promise<Map<string, BusinessCents>> {
  const result = new Map<string, BusinessCents>(windows.map((window) => [window.key, normalizeCents("0")]));
  const live = windows.filter((window) => window.firstDay <= window.lastDay);
  if (live.length === 0) return result;
  const firstDay = live.reduce((first, window) => (window.firstDay < first ? window.firstDay : first), live[0]!.firstDay);
  const lastDay = live.reduce((last, window) => (window.lastDay > last ? window.lastDay : last), live[0]!.lastDay);
  const days = await loadBusinessAgentCostDays(executor, companyId, timeZone, firstDay, lastDay);
  for (const window of live) {
    result.set(window.key, sumCents(days.filter((entry) => entry.day >= window.firstDay && entry.day <= window.lastDay).map((entry) => entry.usdCents)));
  }
  return result;
}

/** Names of the company's products among `ids`, sorted by name (the order of the product table and the subscribers). */
async function loadProjectNames(executor: FinanceDbExecutor, companyId: string, ids: Iterable<string | null>): Promise<Array<{ id: string; name: string }>> {
  const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return [];
  const rows = await executor
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), inArray(projects.id, wanted)));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "tr") || (a.id < b.id ? -1 : 1));
}

/** Area names for the ad-spend lines (archived areas too: past rows may point at them). */
async function loadAreaNames(executor: FinanceDbExecutor, companyId: string): Promise<Record<string, string>> {
  const rows = await executor.select({ id: businessAreas.id, name: businessAreas.name }).from(businessAreas).where(eq(businessAreas.companyId, companyId));
  return Object.fromEntries(rows.map((row) => [row.id, row.name]));
}

const SUBSCRIBER_METRICS = ["active_paid_subscribers", "new_paid_subscribers", "expired_subscribers"] as const;

/**
 * The §4.2 measures of the view: `active_paid_subscribers` snapshots from the day before the month (three days back for
 * a missing one) to the view's last day, and the `new_paid_subscribers` and `expired_subscribers` days, summed per day,
 * product and acquisition. Exported for the month close's summary (phase 3, `month-close.ts`).
 */
export async function loadSubscriberMeasures(
  executor: FinanceDbExecutor,
  companyId: string,
  view: BusinessMonthDays,
): Promise<{ snapshots: BusinessSubscriberSnapshot[]; gained: BusinessSubscriberGain[]; expired: BusinessSubscriberLoss[] }> {
  const empty = { snapshots: [], gained: [], expired: [] };
  if (view.throughDay === null) return empty;
  const from = addDays(view.firstDay, -(1 + BUSINESS_SNAPSHOT_FALLBACK_DAYS));
  const rows = await executor
    .select({
      day: businessMeasures.day,
      metric: businessMeasures.metric,
      projectId: businessMeasures.projectId,
      acquisition: businessMeasures.acquisition,
      value: sql<string>`sum(${businessMeasures.value})::text`,
    })
    .from(businessMeasures)
    .where(
      and(
        eq(businessMeasures.companyId, companyId),
        inArray(businessMeasures.metric, [...SUBSCRIBER_METRICS]),
        gte(businessMeasures.day, from),
        lte(businessMeasures.day, view.throughDay),
      ),
    )
    .groupBy(businessMeasures.day, businessMeasures.metric, businessMeasures.projectId, businessMeasures.acquisition);
  const snapshots: BusinessSubscriberSnapshot[] = [];
  const gained: BusinessSubscriberGain[] = [];
  const expired: BusinessSubscriberLoss[] = [];
  for (const row of rows) {
    // Counts are whole numbers (§8.8.4); a stray fraction is rounded.
    const value = Math.round(Number(row.value));
    if (row.metric === "active_paid_subscribers") snapshots.push({ day: row.day, projectId: row.projectId, value });
    else if (row.metric === "new_paid_subscribers") {
      gained.push({ day: row.day, projectId: row.projectId, acquisition: (row.acquisition as BusinessAcquisition | null) ?? null, value });
    } else expired.push({ day: row.day, projectId: row.projectId, value });
  }
  return { snapshots, gained, expired };
}

/** "Kesin" only after the month close (phase 3, H7); every month before it is "Tahmini". */
async function loadMonthCertainty(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth): Promise<BusinessCertainty> {
  const [row] = await executor
    .select({ state: businessMonthCloses.state })
    .from(businessMonthCloses)
    .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.month, month)));
  return row?.state === "closed" ? "final" : "estimated";
}

/** Money cards waiting for an answer: open budget request, overrun and stop links whose card is still pending. */
export async function countWaitingMoneyDecisions(executor: FinanceDbExecutor, companyId: string): Promise<number> {
  const [row] = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(businessDecisionLinks)
    .innerJoin(
      issueThreadInteractions,
      and(eq(issueThreadInteractions.id, businessDecisionLinks.interactionId), eq(issueThreadInteractions.companyId, companyId)),
    )
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        eq(businessDecisionLinks.state, "open"),
        inArray(businessDecisionLinks.kind, ["budget_request", "budget_overrun", "campaign_stop"]),
        eq(issueThreadInteractions.status, "pending"),
      ),
    );
  return Number(row?.count ?? 0);
}

/** Late and failing sources now (the computed statuses of §7.2; "Gecikti" counts whatever the late warning says). */
export async function countSourceHealth(executor: FinanceDbExecutor, companyId: string, now: Date): Promise<{ lateSources: number; errorSources: number }> {
  const rows = await executor
    .select({
      mode: businessDataSources.mode,
      connectionStatus: businessDataSources.connectionStatus,
      expiresAt: businessDataSources.expiresAt,
      lastSuccessAt: businessDataSources.lastSuccessAt,
      connectedAt: businessDataSources.connectedAt,
      lateAfterHours: businessDataSources.lateAfterHours,
      statusCode: businessDataSources.statusCode,
    })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), isNull(businessDataSources.archivedAt)));
  let lateSources = 0;
  let errorSources = 0;
  for (const row of rows) {
    const { displayStatus } = computeSourceDisplayStatus(row, now);
    if (displayStatus === "late") lateSources += 1;
    else if (displayStatus === "error") errorSources += 1;
  }
  return { lateSources, errorSources };
}

// ---------------------------------------------------------------------------
// The P&L part both summaries share
// ---------------------------------------------------------------------------

/** The rows, costs and names every P&L of the summary month and the five before it is computed from. */
export interface FinancePnlData {
  clock: FinanceSummaryClock;
  base: Omit<PnlInput, "aiCostCents">;
  aiCost: Map<string, BusinessCents>;
  rows: FinanceLedgerAggregate[];
  comparisonWindow: ReturnType<typeof monthComparisonWindow>;
}

/**
 * Loads the ledger sums from the first day of M − 5 to min(lastDay(M), asOfDay) (a future month still reads the months
 * before it) and the AI-cost windows, inside the caller's snapshot.
 */
export async function loadFinancePnlData(executor: FinanceDbExecutor, context: FinanceSummaryContext): Promise<FinancePnlData> {
  const clock = summaryClock(context);
  const months = summaryMonths(context.month);
  const comparisonWindow = monthComparisonWindow(context.month, clock.asOf);
  const from = businessMonthFirstDay(months[0]!);
  const to = clock.asOf < clock.view.lastDay ? clock.asOf : clock.view.lastDay;
  const rows = await loadFinanceLedgerAggregates(executor, context.companyId, from, to);
  const aiCost = await loadFinanceAgentCost(executor, context.companyId, clock.timeZone, financeCostWindows(months, clock.asOf, comparisonWindow));
  return {
    clock,
    base: { month: context.month, asOfDay: clock.asOf, ...pnlSwitches(context.settings), rows },
    aiCost,
    rows,
    comparisonWindow,
  };
}

function aiCostByMonth(data: FinancePnlData): Record<string, BusinessCents> {
  return Object.fromEntries(summaryMonths(data.base.month).map((month) => [month, data.aiCost.get(month) ?? normalizeCents("0")]));
}

/** The month's P&L (ad-spend lines named by area when names are given) and its six months, from the shared rules. */
export function financePnlOf(data: FinancePnlData, areaNames?: Readonly<Record<string, string>>) {
  const pnl = computeProfitAndLoss({ ...data.base, areaNames, aiCostCents: data.aiCost.get(data.base.month) ?? "0" });
  const sixMonths = computeSixMonths({ ...data.base, aiCostByMonth: aiCostByMonth(data) });
  return { pnl, sixMonths };
}

/**
 * "Ekim'in aynı gününe göre" (§4.1.2): the month against the previous month's same days (its whole month for a past
 * month), with that window's own AI cost; null while the month has no complete day.
 */
export function financeComparisonOf(data: FinancePnlData, pnl: PnlResult): BusinessMonthComparison | null {
  const window = data.comparisonWindow;
  if (!window) return null;
  const previous = computeProfitAndLoss({
    ...data.base,
    month: window.previousMonth,
    asOfDay: window.previousAsOfDay,
    aiCostCents: data.aiCost.get("compare") ?? "0",
  });
  return compareMonths(pnl, previous, window);
}

// ---------------------------------------------------------------------------
// GET /summary
// ---------------------------------------------------------------------------

/**
 * "Rakamlar ne kadar güncel?": one row per source card. Decision 7 of the phase-1b integration (2026-11-29): every row
 * names the source's way (`mode`), and a manual source's row lists the vendors of its recurring invoices not entered
 * this month (its card's reminders), so the screen reads "Elle girilir" / "2 fatura girilmedi (…)".
 */
function freshnessOf(views: readonly BusinessSourceView[]): BusinessFinanceSummary["freshness"] {
  return views.map((view) => ({
    sourceId: view.id,
    name: view.name,
    displayStatus: view.displayStatus,
    lastDataDay: view.lastDataDay,
    lastSuccessAt: view.lastSuccessAt,
    missingDays: view.coverage?.missingDays.length ?? 0,
    mode: view.mode,
    ...(view.mode === "manual" ? { reminders: view.reminders.map((reminder) => reminder.vendor) } : {}),
  }));
}

/** The recurring invoices without an entry this month (§4.1.3), as the manual-expenses card lists them. */
function remindersOf(views: readonly BusinessSourceView[]): BusinessAttentionReminderInput[] {
  const seen = new Map<string, BusinessAttentionReminderInput>();
  for (const view of views) {
    for (const reminder of view.reminders) {
      if (!seen.has(reminder.recurringKey)) {
        seen.set(reminder.recurringKey, {
          recurringKey: reminder.recurringKey,
          vendor: reminder.vendor,
          category: reminder.category as BusinessLedgerCategory,
          lastEnteredDay: reminder.lastEnteredDay,
        });
      }
    }
  }
  return [...seen.values()];
}

/** The budget month's areas as the attention rule reads them (the open overrun link is the card to show). */
function attentionAreasOf(budgets: BusinessBudgetMonth | null): BusinessAttentionAreaInput[] {
  return (budgets?.areas ?? []).map(({ area, calc, overrunLinks }) => ({
    areaId: area.id,
    name: area.name,
    paceStatus: calc.paceStatus,
    planCents: calc.planCents,
    spentCents: calc.spentCents,
    spentPercent: calc.spentPercent,
    forecastCents: calc.forecastCents,
    overByCents: calc.overByCents,
    fillDay: calc.fillDay,
    filled: calc.filled,
    warn: calc.warn,
    cardNeeded: calc.cardNeeded,
    openOverrunInteractionId: overrunLinks.find((link) => link.state === "open" && link.interactionId)?.interactionId ?? null,
  }));
}

/**
 * `GET /summary?month=` (§6.3.4) for an owner: the P&L of §4.1, products, six months, the same-days comparison, the
 * subscriber movement of §4.2, the total picture, freshness per source and the attention list. Month views end at
 * asOfDay (yesterday in the finance time zone). Call it after the route settled ended cards (§10.6): it writes nothing.
 */
export async function buildBusinessFinanceSummary(db: Db, context: FinanceSummaryContext): Promise<BusinessFinanceSummary> {
  return inFinanceReadSnapshot(db, async (tx) => {
    const data = await loadFinancePnlData(tx, context);
    const { clock } = data;
    const areaNames = await loadAreaNames(tx, context.companyId);
    const { pnl, sixMonths } = financePnlOf(data, areaNames);
    const subscriberData = await loadSubscriberMeasures(tx, context.companyId, clock.view);
    const inView = (day: BusinessDay) => clock.view.throughDay !== null && day >= clock.view.firstDay && day <= clock.view.throughDay;
    const productIds = [
      ...data.rows.filter((row) => inView(row.day)).map((row) => row.projectId),
      ...subscriberData.snapshots.map((row) => row.projectId),
      ...subscriberData.gained.map((row) => row.projectId),
      ...subscriberData.expired.map((row) => row.projectId),
    ];
    const productNames = await loadProjectNames(tx, context.companyId, productIds);
    const { products, shared } = computeProducts({ ...data.base, aiCostCents: data.aiCost.get(context.month) ?? "0", projects: productNames });
    const comparison = financeComparisonOf(data, pnl);
    const subscribers = computeSubscriberMovement({ month: context.month, asOfDay: clock.asOf, ...subscriberData, projects: productNames });
    const picture = totalPicture({
      month: context.month,
      asOfDay: clock.asOf,
      incomeBasis: data.base.incomeBasis,
      rows: data.rows,
      newSubscribers: subscriberData.gained,
    });

    const views = await buildSourceViews(tx, context.companyId, await listBusinessSources(tx, context.companyId), {
      settings: context.settings,
      month: context.month,
      now: context.now,
    });
    const isCurrent = isCurrentBusinessMonth(context.month, clock.asOf);
    // Budget items speak of the month in progress (§4.1.4: "an area of the current month").
    const budgets = isCurrent ? await loadBusinessBudgetMonth(tx, context) : null;
    const fxEstimatedEntries = data.rows
      .filter((row) => row.fxEstimated && inView(row.day))
      .reduce((total, row) => total + row.entryCount, 0);
    // Phase 2 (campaign mapping): the viewed month's ad spend that no area counts, Bütçe's "Alana bağlı değil" line.
    const unmappedSpend = clock.view.throughDay === null
      ? null
      : await loadBusinessUnmappedAdSpend(tx, { companyId: context.companyId, from: clock.view.firstDay, to: clock.view.throughDay });
    // Phase 2 (stop cards, integration 2026-11-29): every open stop card, and for the current month the losing ad
    // campaigns that need one (`stop-attention.ts`).
    const stopCards = BUSINESS_FINANCE_FEATURES.returns
      ? await loadBusinessStopAttention(tx, { companyId: context.companyId, settings: context.settings, now: context.now, includeNeeded: isCurrent })
      : [];
    const attention = attentionItems({
      month: context.month,
      asOfDay: clock.asOf,
      lateSourceWarningEnabled: context.settings?.lateSourceWarningEnabled ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.lateSourceWarningEnabled,
      sources: views.map((view) => ({
        sourceId: view.id,
        name: view.name,
        mode: view.mode,
        displayStatus: view.displayStatus,
        statusCode: view.statusCode,
        lastDataDay: view.lastDataDay,
        expiresInDays: view.expiresInDays,
      })),
      areas: attentionAreasOf(budgets),
      reminders: remindersOf(views),
      fxEstimatedEntries,
      unmappedSpend,
      stopCards,
    });

    return {
      month: context.month,
      asOfDay: clock.asOf,
      partial: clock.view.throughDay !== null && clock.view.throughDay < clock.view.lastDay,
      financeTimeZone: clock.timeZone,
      pnl,
      comparison,
      products,
      shared,
      subscribers,
      totalPicture: {
        ratio: picture.ratio,
        adRatio: picture.adRatio,
        newIncomeCents: picture.newIncomeCents,
        marketingSpendCents: picture.marketingSpendCents,
        adSpendCents: picture.adSpendCents,
      },
      sixMonths,
      freshness: freshnessOf(views),
      attention,
      certainty: await loadMonthCertainty(tx, context.companyId, context.month),
    };
  });
}
