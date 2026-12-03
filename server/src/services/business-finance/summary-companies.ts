/**
 * Fork (finance): the owner's all-companies summary, Şirketler (doc/business-finance.md §6.3.7, H6).
 *
 * A per-person read across companies (the AGENTS.md §5.1 exception of §12.4): the companies are the caller's active
 * memberships with role `owner` or `admin` (`FINANCE_OWNER_MEMBERSHIP_ROLES`, owner 2026-12-03), archived companies
 * left out; the implicit local board reads every live company in which its own membership is an active owner or admin
 * (the Kararlarım rule, `server/src/routes/my-decisions.ts`). Each company
 * is read with that company's own owner check (`resolveFinanceViewer` + `requireOwner`), in its own read-only snapshot,
 * by the same loaders and shared rules as `GET /summary` (`summary.ts`); a company the check refuses is left out, and
 * the first 50 companies that pass it, by name, are read (decision C of the phase-1b review, 2026-11-29: the cap comes
 * after the checks, so a refused company never shortens the list). Nothing is written: no card is settled here (a
 * card that ended without an answer is not counted as waiting), and no activity row is logged.
 */
import type { Request } from "express";
import { and, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { companies, companyMemberships } from "@paperclipai/db";
import {
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  BUSINESS_FINANCE_FEATURES,
  businessMonthOfDay,
  localDay,
  sumCents,
  type BusinessFinanceCompaniesSummary,
  type BusinessMonth,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import {
  FINANCE_OWNER_MEMBERSHIP_ROLES,
  financeEnabled,
  isFinanceOwnerMembershipRole,
  loadFinanceSettings,
  requireOwner,
  resolveFinanceViewer,
  type BusinessFinanceSettingsRow,
} from "./access.js";
import { loadBusinessBudgetMonth } from "./budgets.js";
import { businessReturnsViewOf, loadBusinessReturnsData } from "./returns.js";
import { financeTimeZone } from "./sources.js";
import {
  countSourceHealth,
  countWaitingMoneyDecisions,
  financeComparisonOf,
  financePnlOf,
  inFinanceReadSnapshot,
  loadFinancePnlData,
  type FinanceSummaryContext,
} from "./summary.js";

/** At most this many companies are read (§6.3.7): the first ones by name that pass their owner check. */
export const BUSINESS_FINANCE_COMPANIES_LIMIT = 50;

export type BusinessFinanceCompanyRow = BusinessFinanceCompaniesSummary["companies"][number];

export interface OwnedFinanceCompany {
  id: string;
  name: string;
  issuePrefix: string | null;
}

/** The local board's user id, as the Kararlarım route reads it. */
function localBoardUserId(req: Request): string {
  return req.actor.userId ?? "local-board";
}

/**
 * The live companies the caller owns, by name (all of them: the summary applies its cap after each company's owner
 * check). A signed-in user: the active `owner` memberships the actor carries (the ones each company's owner check
 * reads). The implicit local board: every live company where its own membership is an active owner, read from the
 * database.
 */
export async function listOwnedFinanceCompanies(db: Db, req: Request): Promise<OwnedFinanceCompany[]> {
  if (req.actor.type !== "board") return [];
  let ownedIds: string[];
  if (req.actor.source === "local_implicit") {
    const rows = await db
      .select({ companyId: companyMemberships.companyId })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, localBoardUserId(req)),
          eq(companyMemberships.status, "active"),
          inArray(companyMemberships.membershipRole, [...FINANCE_OWNER_MEMBERSHIP_ROLES]),
        ),
      );
    ownedIds = rows.map((row) => row.companyId);
  } else {
    ownedIds = (req.actor.memberships ?? [])
      .filter((membership) => membership.status === "active" && isFinanceOwnerMembershipRole(membership.membershipRole))
      .map((membership) => membership.companyId);
  }
  const unique = [...new Set(ownedIds)];
  if (unique.length === 0) return [];
  const rows = await db
    .select({ id: companies.id, name: companies.name, issuePrefix: companies.issuePrefix })
    .from(companies)
    .where(and(inArray(companies.id, unique), ne(companies.status, "archived")));
  return rows
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || (a.id < b.id ? -1 : 1))
    .map((row) => ({ id: row.id, name: row.name, issuePrefix: row.issuePrefix ?? null }));
}

/**
 * The month a request without `?month=` reads: the current month of the companies' finance time zone when they share
 * one, else of the default zone (Europe/Istanbul, plan §11 item 4). Each company still ends its view at its own
 * asOfDay.
 */
export function defaultCompaniesMonth(settingsList: ReadonlyArray<BusinessFinanceSettingsRow | null>, now: Date): BusinessMonth {
  const zones = new Set(settingsList.map((settings) => financeTimeZone(settings)));
  const zone = zones.size === 1 ? [...zones][0]! : BUSINESS_FINANCE_DEFAULT_TIME_ZONE;
  return businessMonthOfDay(localDay(now, zone));
}

/**
 * One company's row: nothing but its name (and a null comparison) while Finance is off there ("Kurulumu başlat");
 * otherwise the month's P&L (left out while the month has no complete day) with the same-days comparison of
 * `GET /summary`, the marketing totals of the budget month, the money cards waiting for an answer, the late and failing
 * sources and the six months' profit; once returns ship (phase 2), the month's `adReturn30` and verdict counts of Getiri.
 */
export async function buildFinanceCompanyRow(
  db: Db,
  company: OwnedFinanceCompany,
  context: FinanceSummaryContext,
): Promise<BusinessFinanceCompanyRow> {
  const head = { companyId: company.id, name: company.name, issuePrefix: company.issuePrefix };
  // `comparison` is on every row (decision 9 of the phase-1b integration, 2026-11-29): null while Finance is off.
  if (!financeEnabled(context.settings)) return { ...head, enabled: false, comparison: null };
  return inFinanceReadSnapshot(db, async (tx) => {
    const data = await loadFinancePnlData(tx, context);
    const { view } = data.clock;
    const { pnl, sixMonths } = financePnlOf(data);
    const budget = view.throughDay === null ? null : await loadBusinessBudgetMonth(tx, context);
    const row: BusinessFinanceCompanyRow = {
      ...head,
      enabled: true,
      waitingMoneyDecisions: await countWaitingMoneyDecisions(tx, company.id),
      dataHealth: await countSourceHealth(tx, company.id, context.now),
      sixMonths: sixMonths.map((point) => ({ month: point.month, profitCents: point.profitCents })),
      comparison: financeComparisonOf(data, pnl),
    };
    if (view.throughDay !== null) {
      row.pnl = {
        incomeCents: pnl.income.totalCents,
        expenseCents: pnl.expense.totalCents,
        profitCents: pnl.profitCents,
        marginPercent: pnl.marginPercent,
        partial: view.throughDay < view.lastDay,
        throughDay: view.throughDay,
      };
    }
    if (budget) {
      row.marketing = { spentCents: budget.totals.spentCents, planCents: budget.totals.planCents, forecastCents: budget.totals.forecastCents };
    }
    if (BUSINESS_FINANCE_FEATURES.returns) {
      // Phase 2 (integration, 2026-11-29): the company's Getiri summary of the month, by the same loader and rules as
      // `GET /returns` (unfiltered), in this snapshot; nothing is settled here (H6).
      const returns = businessReturnsViewOf(await loadBusinessReturnsData(tx, context));
      row.adReturn30 = returns.summary.adReturn30;
      row.verdictCounts = returns.summary.verdictCounts;
    }
    return row;
  });
}

/** Totals over the companies whose row carries figures (Finance on); every listed company is counted. */
export function financeCompaniesTotals(rows: readonly BusinessFinanceCompanyRow[]): BusinessFinanceCompaniesSummary["totals"] {
  const withPnl = rows.filter((row) => row.pnl);
  return {
    incomeCents: sumCents(withPnl.map((row) => row.pnl!.incomeCents)),
    expenseCents: sumCents(withPnl.map((row) => row.pnl!.expenseCents)),
    profitCents: sumCents(withPnl.map((row) => row.pnl!.profitCents)),
    waitingMoneyDecisions: rows.reduce((total, row) => total + (row.waitingMoneyDecisions ?? 0), 0),
    companyCount: rows.length,
    enabledCount: rows.filter((row) => row.enabled).length,
  };
}

/** True for the refusal of a company's owner check (403), which leaves that company out. */
function isOwnerRefusal(error: unknown): boolean {
  return error instanceof HttpError && error.status === 403;
}

/**
 * `GET /api/me/business-finance/summary?month=` (§6.3.7) for a signed-in board user (the route refuses everyone else).
 * Each owned company is read with its own owner check, in name order, until 50 have passed it (decision C); a person
 * who owns nothing gets an empty list.
 */
export async function buildBusinessFinanceCompaniesSummary(
  db: Db,
  req: Request,
  input: { month?: BusinessMonth; now: Date },
): Promise<BusinessFinanceCompaniesSummary> {
  const owned = await listOwnedFinanceCompanies(db, req);
  const checked: Array<{ company: OwnedFinanceCompany; settings: BusinessFinanceSettingsRow | null }> = [];
  for (const company of owned) {
    if (checked.length >= BUSINESS_FINANCE_COMPANIES_LIMIT) break;
    const settings = await loadFinanceSettings(db, company.id);
    try {
      requireOwner(await resolveFinanceViewer(db, req, company.id, settings));
    } catch (error) {
      if (isOwnerRefusal(error)) continue;
      throw error;
    }
    checked.push({ company, settings });
  }
  const month = input.month ?? defaultCompaniesMonth(checked.map((entry) => entry.settings), input.now);
  const rows: BusinessFinanceCompanyRow[] = [];
  for (const { company, settings } of checked) {
    rows.push(await buildFinanceCompanyRow(db, company, { companyId: company.id, settings, month, now: input.now }));
  }
  return { month, companies: rows, totals: financeCompaniesTotals(rows) };
}
