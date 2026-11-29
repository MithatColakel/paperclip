/**
 * Fork (finance): the numbers and names the finance decision cards read (doc/business-finance.md §4.8, §10.2, §10.3,
 * §6.3.6). Database reads only, each filtered by `company_id`; every calculation is a shared §4 rule (`requestResult`).
 * An area's month numbers (plan, spent, forecast, pace status, fill day) come from the Bütçe loader itself,
 * `loadBusinessBudgetAreaMonth` in `budgets.ts` (decision 4 of the phase-1b integration, 2026-11-29), so the cards,
 * Bütçe and the money block agree; the area row from `loadBusinessArea` in `areas.ts`.
 *
 * - `previousAreaRequests`: the area's last two approved requests with their results (§4.8), on the actuals of
 *   `request-results.ts` (phase 2: spend, new paid subscribers and the 60-day ratio once final).
 * - `overrunToWholeDollars`: the overrun of §10.3, rounded up to whole dollars.
 * - `businessBudgetView`, `userName`, `agentName`, `cardActorName`: rows and names for the responses.
 */
import { and, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { agents, authUsers, businessBudgets, businessDecisionLinks, businessLedgerEntries } from "@paperclipai/db";
import {
  MONEY_SCALE,
  centsToUnits,
  normalizeCents,
  requestResult,
  unitsToCents,
  type BusinessBudgetExpected,
  type BusinessBudgetStatus,
  type BusinessBudgetView,
  type BusinessRequestResult,
} from "@paperclipai/shared";
import { businessCompanyIncomeBasis, businessRequestActualKey, loadBusinessRequestActuals } from "./request-results.js";
import type { FinanceDbExecutor } from "./sources.js";

type BudgetRow = typeof businessBudgets.$inferSelect;

const DOLLAR_UNITS = MONEY_SCALE * 100n;

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Σ of the area's non-voided ledger rows in `[from, to]` (all ledger rows carrying an area are marketing spend). */
export async function areaSpend(executor: FinanceDbExecutor, companyId: string, areaId: string, from: string, to: string): Promise<string> {
  const [row] = await executor
    .select({ total: sql<string>`coalesce(sum(${businessLedgerEntries.usdCents}), 0)::text` })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        eq(businessLedgerEntries.areaId, areaId),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, from),
        lte(businessLedgerEntries.day, to),
      ),
    );
  return normalizeCents(row?.total ?? "0");
}

/** An overrun rounded up to whole dollars (§10.3). */
export function overrunToWholeDollars(cents: string): string {
  const units = centsToUnits(cents);
  if (units <= 0n) return unitsToCents(0n);
  return unitsToCents(((units + DOLLAR_UNITS - 1n) / DOLLAR_UNITS) * DOLLAR_UNITS);
}

export async function userName(executor: FinanceDbExecutor, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const [row] = await executor.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId));
  return row?.name ?? null;
}

export async function agentName(executor: FinanceDbExecutor, companyId: string, agentId: string | null): Promise<string | null> {
  if (!agentId) return null;
  const [row] = await executor.select({ name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
  return row?.name ?? null;
}

/** The person's or the agent's name, as the card footer and the money block name the opener. */
export async function cardActorName(executor: FinanceDbExecutor, companyId: string, actorType: string, actorId: string): Promise<string | null> {
  return actorType === "agent" ? agentName(executor, companyId, actorId) : userName(executor, actorId);
}

/**
 * The last two approved requests of the area before this one, with their §4.8 results (phase 1b: spend only). Only
 * budgets a budget request card created count (review #15, 2026-11-29): an approved overrun card's budget also carries
 * `requested_at` but is no request; request links name their budget, overrun links do not.
 */
export async function previousAreaRequests(
  executor: FinanceDbExecutor,
  input: {
    companyId: string;
    areaId: string;
    excludeBudgetId: string | null;
    asOf: string;
    /** Only requests decided before this instant (a card read later lists what came before it). */
    decidedBefore?: Date | null;
  },
): Promise<Array<{ budgetId: string; month: string; fromCents: string | null; toCents: string; result: BusinessRequestResult; expected: BusinessBudgetExpected; actual: { spentCents: string; newSubscribers: number | null; ratio60: string | null } }>> {
  const rows = await executor
    .select()
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, input.companyId),
        eq(businessBudgets.areaId, input.areaId),
        inArray(businessBudgets.status, ["approved", "superseded"]),
        isNotNull(businessBudgets.requestedAt),
        isNotNull(businessBudgets.decidedAt),
        isNotNull(businessBudgets.month),
        input.excludeBudgetId ? ne(businessBudgets.id, input.excludeBudgetId) : undefined,
        input.decidedBefore ? lt(businessBudgets.decidedAt, input.decidedBefore) : undefined,
        exists(
          executor
            .select({ id: businessDecisionLinks.id })
            .from(businessDecisionLinks)
            .where(
              and(
                eq(businessDecisionLinks.companyId, input.companyId),
                eq(businessDecisionLinks.kind, "budget_request"),
                eq(businessDecisionLinks.budgetId, businessBudgets.id),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(businessBudgets.month), desc(businessBudgets.decidedAt))
    .limit(2);
  const previousIds = rows.map((row) => row.previousBudgetId).filter((id): id is string => Boolean(id));
  const previous = previousIds.length === 0
    ? new Map<string, string>()
    : new Map(
      (await executor
        .select({ id: businessBudgets.id, amountCents: businessBudgets.amountCents })
        .from(businessBudgets)
        .where(and(eq(businessBudgets.companyId, input.companyId), inArray(businessBudgets.id, previousIds))))
        .map((row) => [row.id, normalizeCents(row.amountCents)]),
    );
  // Fork (finance, phase 2): what each request's area and month measured (`request-results.ts`, the reader of Bütçe's
  // history too): the spend, the new paid subscribers and, once final, the 60-day ratio.
  const actuals = await loadBusinessRequestActuals(executor, {
    companyId: input.companyId,
    basis: await businessCompanyIncomeBasis(executor, input.companyId),
    asOf: input.asOf,
    requests: rows.map((row) => ({ areaId: input.areaId, month: row.month as string })),
  });
  const out = [];
  for (const row of rows) {
    const month = row.month as string;
    const actual = actuals.get(businessRequestActualKey(input.areaId, month)) ?? { spentCents: normalizeCents("0"), newSubscribers: null, ratio60: null };
    const expected = (row.expected ?? {}) as BusinessBudgetExpected;
    out.push({
      budgetId: row.id,
      month,
      fromCents: row.previousBudgetId ? previous.get(row.previousBudgetId) ?? null : null,
      toCents: normalizeCents(row.amountCents),
      result: requestResult({ budget: { month, expected }, actuals: actual, asOfDay: input.asOf }).result,
      expected,
      actual,
    });
  }
  return out;
}

/** `BusinessBudgetView` of a budget row (§6.3.5). */
export function businessBudgetView(row: BudgetRow): BusinessBudgetView {
  return {
    id: row.id,
    areaId: row.areaId,
    roadmapItemId: row.roadmapItemId,
    month: row.month,
    amountCents: normalizeCents(row.amountCents),
    status: row.status as BusinessBudgetStatus,
    reason: row.reason,
    expected: (row.expected ?? {}) as BusinessBudgetView["expected"],
    evidence: (row.evidence ?? {}) as BusinessBudgetView["evidence"],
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
    createdAt: iso(row.createdAt) as string,
    updatedAt: iso(row.updatedAt) as string,
  };
}
