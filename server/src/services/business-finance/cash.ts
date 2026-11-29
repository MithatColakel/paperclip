/**
 * Fork (finance, phase 3): the cash view, Nakit (doc/business-finance.md §6.5 "Cash", §13.3 item 27, §5.2).
 *
 * - `buildBusinessCashView`: the `GET /cash?month=&scenario=` body. It loads, in one repeatable-read, read-only
 *   snapshot, what the shared rules need: the complete months' non-voided ledger sums by category, the AI and agent cost
 *   of the months whose costs the view repeats (read from `cost_events` by the days of the finance time zone, H8), which
 *   months are closed, and the live areas' approved budgets and pending (requested or draft) budgets of months that are
 *   not over; then it computes the view with `computeBusinessCashView` and its helpers (calc-cash.ts). No calculation of
 *   its own: the store payout lag, the in-app ad payout day, the schedules, the scenarios, the weekly balances and the
 *   low point are the shared module's.
 * - `assertBusinessCashMonth`: the refusals that need no read: 400 `invalid_query` for a month more than 12 months after
 *   the current one, 409 `cash_balance_missing` while no balance was typed, and the same 409 (`details.reason:
 *   "balance_after_month"`) for a month that ends before the balance's day (the projection starts at that day).
 * - `setBusinessCashBalance`: `PUT /cash/balance`: the owner's bank balance (signed: an overdraft is negative) and its
 *   day, from 400 days back to today in the finance time zone (else 400 `cash_balance_day_out_of_range` with
 *   `{ field: "day", min, max }`, phase-3 integration decision 6). One activity row `business_finance.cash_balance_set
 *   { day }`, never the amount (H11); the same balance and day typed again writes nothing.
 *
 * The cash settings (`PUT /settings` `cashSettings`, §2.3.1) are read through `resolveBusinessCashSettings`, defaults
 * filled. Every query filters by company_id (H5). Both routes are owner-only, so they also work while the module is off.
 */
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessAreas, businessBudgets, businessFinanceSettings, businessLedgerEntries, businessMonthCloses } from "@paperclipai/db";
import {
  addDays,
  businessCashBalanceRange,
  businessCashLastViewMonth,
  businessCashMarketingPlan,
  businessCashMonthFigures,
  businessCashMonthsToRead,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  compareCents,
  computeBusinessCashView,
  localDay,
  normalizeCents,
  resolveBusinessCashSettings,
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  type BusinessBudgetRowLite,
  type BusinessBudgetStatus,
  type BusinessCashBalanceBody,
  type BusinessCashMonthFigures,
  type BusinessCashScenario,
  type BusinessCashView,
  type BusinessCents,
  type BusinessDay,
  type BusinessLedgerCategory,
  type BusinessMonth,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";
import { inFinanceReadSnapshot, loadFinanceAgentCost } from "./summary.js";

/** What a cash read needs: the company, its settings row (null reads as the defaults), the month, the scenario and the clock. */
export interface BusinessCashContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  month: BusinessMonth;
  scenario: BusinessCashScenario;
  now: Date;
}

/** The balance the owner typed (`PUT /cash/balance`), or null while none was typed. */
export function businessCashBalanceOf(settings: BusinessFinanceSettingsRow | null): { cents: BusinessCents; day: BusinessDay } | null {
  if (!settings || settings.cashBalanceCents === null || settings.cashBalanceDay === null) return null;
  return { cents: normalizeCents(settings.cashBalanceCents), day: settings.cashBalanceDay };
}

/** The clock and the balance a cash read starts from, after its refusals. */
export interface BusinessCashStart {
  timeZone: string;
  today: BusinessDay;
  currentMonth: BusinessMonth;
  balance: { cents: BusinessCents; day: BusinessDay };
}

/**
 * The refusals of `GET /cash` that need no read, in this order: 400 `invalid_query` for a month after the current month
 * + 12 (`details: { field: "month", max }`); 409 `cash_balance_missing` while no balance was typed; the same 409 with
 * `details: { reason: "balance_after_month", balanceDay }` for a month that ends before the balance's day.
 */
export function assertBusinessCashMonth(context: Pick<BusinessCashContext, "settings" | "month" | "now">): BusinessCashStart {
  const timeZone = financeTimeZone(context.settings);
  const today = localDay(context.now, timeZone);
  const currentMonth = businessMonthOfDay(today);
  const lastMonth = businessCashLastViewMonth(currentMonth);
  if (context.month > lastMonth) {
    throw financeError("invalid_query", `month must be ${lastMonth} or earlier`, { field: "month", max: lastMonth });
  }
  const balance = businessCashBalanceOf(context.settings);
  if (!balance) throw financeError("cash_balance_missing", "Önce banka bakiyesini gir");
  if (balance.day > businessMonthLastDay(context.month)) {
    throw financeError("cash_balance_missing", "Bakiye bu aydan sonraki bir güne girildi; nakit görünümü bakiyenin gününden başlar", {
      reason: "balance_after_month",
      balanceDay: balance.day,
    });
  }
  return { timeZone, today, currentMonth, balance };
}

/** Non-voided ledger sums per month and category, from the first day of `from` to the last day of `to`. */
async function loadLedgerMonthSums(
  executor: FinanceDbExecutor,
  companyId: string,
  from: BusinessMonth,
  to: BusinessMonth,
): Promise<Map<BusinessMonth, Array<{ category: BusinessLedgerCategory; usdCents: BusinessCents }>>> {
  const entries = businessLedgerEntries;
  const rows = await executor
    .select({
      month: sql<string>`to_char(${entries.day}, 'YYYY-MM')`,
      category: entries.category,
      usdCents: sql<string>`sum(${entries.usdCents})::text`,
    })
    .from(entries)
    .where(
      and(
        eq(entries.companyId, companyId),
        isNull(entries.voidedAt),
        gte(entries.day, businessMonthFirstDay(from)),
        lte(entries.day, businessMonthLastDay(to)),
      ),
    )
    .groupBy(sql`1`, entries.category);
  const byMonth = new Map<BusinessMonth, Array<{ category: BusinessLedgerCategory; usdCents: BusinessCents }>>();
  for (const row of rows) {
    const list = byMonth.get(row.month) ?? [];
    list.push({ category: row.category as BusinessLedgerCategory, usdCents: normalizeCents(row.usdCents) });
    byMonth.set(row.month, list);
  }
  return byMonth;
}

/** Months closed by the month close among `from` … `to` (their income is final). */
async function loadClosedMonths(executor: FinanceDbExecutor, companyId: string, from: BusinessMonth, to: BusinessMonth): Promise<BusinessMonth[]> {
  const rows = await executor
    .select({ month: businessMonthCloses.month })
    .from(businessMonthCloses)
    .where(
      and(
        eq(businessMonthCloses.companyId, companyId),
        eq(businessMonthCloses.state, "closed"),
        gte(businessMonthCloses.month, from),
        lte(businessMonthCloses.month, to),
      ),
    );
  return rows.map((row) => row.month).sort();
}

/**
 * The live areas (draft and active; an archived area plans nothing) with their approved budgets up to M and their
 * pending budgets (requested, draft) of the current month to M: a stale draft of a past month proposes nothing.
 */
async function loadCashBudgets(
  executor: FinanceDbExecutor,
  companyId: string,
  month: BusinessMonth,
  currentMonth: BusinessMonth,
): Promise<{ areaIds: string[]; approved: BusinessBudgetRowLite[]; proposals: BusinessBudgetRowLite[] }> {
  const areaIds = (
    await executor
      .select({ id: businessAreas.id })
      .from(businessAreas)
      .where(and(eq(businessAreas.companyId, companyId), inArray(businessAreas.status, ["draft", "active"])))
      .orderBy(asc(businessAreas.sortOrder), asc(businessAreas.id))
  ).map((row) => row.id);
  if (areaIds.length === 0) return { areaIds, approved: [], proposals: [] };
  const rows = await executor
    .select({
      id: businessBudgets.id,
      areaId: businessBudgets.areaId,
      month: businessBudgets.month,
      amountCents: businessBudgets.amountCents,
      status: businessBudgets.status,
      decidedAt: businessBudgets.decidedAt,
    })
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        inArray(businessBudgets.areaId, areaIds),
        lte(businessBudgets.month, month),
        or(
          eq(businessBudgets.status, "approved"),
          and(inArray(businessBudgets.status, ["requested", "draft"]), gte(businessBudgets.month, currentMonth)),
        ),
      ),
    );
  const lite = rows.map((row): BusinessBudgetRowLite => ({
    id: row.id,
    areaId: row.areaId,
    month: row.month,
    amountCents: row.amountCents,
    status: row.status as BusinessBudgetStatus,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
  }));
  return {
    areaIds,
    approved: lite.filter((row) => row.status === "approved"),
    proposals: lite.filter((row) => row.status === "requested" || row.status === "draft"),
  };
}

/**
 * `GET /cash` (§6.5): the month's cash in the asked scenario, with the other scenario's totals and the payout table.
 * The caller settles ended finance cards first (§10.6), so a request whose card ended no longer counts as a proposal.
 */
export async function buildBusinessCashView(db: Db, context: BusinessCashContext): Promise<BusinessCashView> {
  const start = assertBusinessCashMonth(context);
  const { companyId, settings, month } = context;
  const months = businessCashMonthsToRead({ month, balanceDay: start.balance.day, currentMonth: start.currentMonth });
  const firstFigureMonth = months.figureMonths[0]!;
  const lastFigureMonth = months.figureMonths[months.figureMonths.length - 1]!;
  const includeSalaries = settings?.includeSalaries ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.includeSalaries;
  const includeFixedCosts = settings?.includeFixedCosts ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.includeFixedCosts;

  return inFinanceReadSnapshot(db, async (tx) => {
    const sums = await loadLedgerMonthSums(tx, companyId, firstFigureMonth, lastFigureMonth);
    const aiCost = await loadFinanceAgentCost(
      tx,
      companyId,
      start.timeZone,
      months.costMonths.map((costMonth) => ({ key: costMonth, firstDay: businessMonthFirstDay(costMonth), lastDay: businessMonthLastDay(costMonth) })),
    );
    const closedMonths = await loadClosedMonths(tx, companyId, firstFigureMonth, lastFigureMonth);
    const budgets = await loadCashBudgets(tx, companyId, month, start.currentMonth);

    const figures: Record<BusinessMonth, BusinessCashMonthFigures> = {};
    for (const figureMonth of months.figureMonths) {
      figures[figureMonth] = businessCashMonthFigures({
        month: figureMonth,
        categories: sums.get(figureMonth) ?? [],
        aiCostCents: aiCost.get(figureMonth) ?? "0",
        includeSalaries,
        includeFixedCosts,
      });
    }
    const marketingPlans: Record<BusinessCashScenario, Record<BusinessMonth, BusinessCents>> = { approved: {}, proposal: {} };
    for (const planMonth of months.planMonths) {
      marketingPlans.approved[planMonth] = businessCashMarketingPlan({ month: planMonth, scenario: "approved", areaIds: budgets.areaIds, approved: budgets.approved }).totalCents;
      marketingPlans.proposal[planMonth] = businessCashMarketingPlan({
        month: planMonth,
        scenario: "proposal",
        areaIds: budgets.areaIds,
        approved: budgets.approved,
        proposals: budgets.proposals,
      }).totalCents;
    }

    const view: BusinessCashView = computeBusinessCashView({
      currentMonth: start.currentMonth,
      settings: resolveBusinessCashSettings(settings?.cashSettings),
      figures,
      closedMonths,
      month,
      scenario: context.scenario,
      asOfDay: addDays(start.today, -1),
      balance: start.balance,
      marketingPlans,
    });
    return view;
  });
}

/**
 * `PUT /cash/balance` (§6.5): stores the owner's bank balance and its day on the settings row (created when missing)
 * with who typed it. 400 `cash_balance_day_out_of_range` (`{ field: "day", min, max }`) for a day after today or more than
 * 400 days back (finance time zone). Activity `business_finance.cash_balance_set { day }` (no amount, H11) only when the balance or its day changed.
 */
export async function setBusinessCashBalance(
  db: Db,
  input: { companyId: string; userId: string; body: BusinessCashBalanceBody; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<{ row: BusinessFinanceSettingsRow; changed: boolean }> {
  const { companyId, userId, body, now } = input;
  const range = businessCashBalanceRange(localDay(now, financeTimeZone(input.settings)));
  if (body.day < range.min || body.day > range.max) {
    throw financeError("cash_balance_day_out_of_range", `Gün ${range.min} ile ${range.max} arasında olmalı`, { field: "day", min: range.min, max: range.max });
  }
  const amountCents = normalizeCents(body.amountCents);
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    await tx.insert(businessFinanceSettings).values({ companyId, createdAt: now, updatedAt: now }).onConflictDoNothing();
    const row = await tx
      .select()
      .from(businessFinanceSettings)
      .where(eq(businessFinanceSettings.companyId, companyId))
      .for("update")
      .then((rows) => rows[0] ?? null);
    if (!row) throw new Error("Finance settings row is missing after insert");
    if (row.cashBalanceCents !== null && compareCents(row.cashBalanceCents, amountCents) === 0 && row.cashBalanceDay === body.day) {
      return { row, changed: false };
    }
    const [updated] = await tx
      .update(businessFinanceSettings)
      .set({ cashBalanceCents: amountCents, cashBalanceDay: body.day, cashBalanceEnteredByUserId: userId, updatedAt: now })
      .where(eq(businessFinanceSettings.companyId, companyId))
      .returning();
    if (!updated) throw new Error("Finance settings update returned no row");
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.cash_balance_set",
        entityType: "business_finance_settings",
        entityId: companyId,
        details: { day: body.day },
      },
      publications,
    );
    return { row: updated, changed: true };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}
