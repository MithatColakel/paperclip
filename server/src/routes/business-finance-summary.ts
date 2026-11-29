/**
 * Fork (finance): the company summary and the owner's all-companies summary, phase 1b (doc/business-finance.md §6.3.4,
 * §6.3.7, §5.2).
 *
 *   GET /companies/:companyId/business-finance/summary?month=  owner (also while the module is off): the month's P&L
 *                                                              (§4.1), products, six months, the same-days comparison,
 *                                                              subscriber movement (§4.2), total picture, freshness per
 *                                                              source and the attention list (§4.1.4)
 *   GET /me/business-finance/summary?month=                    signed-in board user: every live company the person owns,
 *                                                              each read with that company's own owner check (an empty
 *                                                              list for a person who owns none); agents 403
 *
 * Order of checks (§5.3): the path's company id (404 before any read), company access and role
 * (`loadFinanceRequestContext`, `requireOwner`: agents 403 `business_finance_agent_forbidden`, other people 403
 * `business_finance_owner_required`), then `?month=` (400 `invalid_query`). The company summary settles ended finance
 * cards first (§10.6) and then reads in one read-only snapshot; the all-companies read settles nothing and writes
 * nothing (H6). Both are reads: no activity row. Every response, refusals included, is `Cache-Control: no-store`. The
 * router is mounted by the integration step (with the other finance routers), which also registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { isBusinessMonth, type BusinessFinanceCompaniesSummary, type BusinessFinanceSummary } from "@paperclipai/shared";
import { assertAuthenticated } from "./authz.js";
import { financeError, loadFinanceRequestContext, requireOwner } from "../services/business-finance/access.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";
import { buildBusinessFinanceCompaniesSummary } from "../services/business-finance/summary-companies.js";
import { buildBusinessFinanceSummary } from "../services/business-finance/summary.js";

export interface BusinessFinanceSummaryRoutesOptions {
  /** Tests fix the clock; months, asOfDay, statuses and windows are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=YYYY-MM` or nothing; anything else is 400 `invalid_query`. */
function optionalMonthQuery(req: Request): string | undefined {
  const value = req.query.month;
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !isBusinessMonth(value)) throw financeError("invalid_query", "month must be YYYY-MM");
  return value;
}

/**
 * The all-companies read is one person's: a signed-in board user or the implicit local board. No caller 401; an agent
 * 403 `business_finance_agent_forbidden`; a board actor without a user 403 `business_finance_forbidden`.
 */
function requireSummaryPerson(req: Request): void {
  assertAuthenticated(req);
  if (req.actor.type === "agent") throw financeError("business_finance_agent_forbidden");
  if (req.actor.type !== "board" || (!req.actor.userId && req.actor.source !== "local_implicit")) {
    throw financeError("business_finance_forbidden");
  }
}

export function businessFinanceSummaryRoutes(db: Db, options: BusinessFinanceSummaryRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
  router.use(["/companies/:companyId/business-finance/summary", "/me/business-finance/summary"], noStore, businessFinanceMoneyResponses);

  // Owner routes work while the module is off (Kurulum): `requireEnabledFor` lets owners through, so it is not called.
  router.get("/companies/:companyId/business-finance/summary", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const at = now();
    const month = optionalMonthQuery(req) ?? currentFinanceMonth(settings, at);
    // §10.6: cards that ended without an answer route are settled before the read, so the attention list never
    // links to an ended card.
    await settleBusinessDecisionLinks(db, companyId, at);
    const body: BusinessFinanceSummary = await buildBusinessFinanceSummary(db, { companyId, settings, month, now: at });
    res.json(body);
  });

  router.get("/me/business-finance/summary", async (req, res) => {
    requireSummaryPerson(req);
    const month = optionalMonthQuery(req);
    const body: BusinessFinanceCompaniesSummary = await buildBusinessFinanceCompaniesSummary(db, req, { month, now: now() });
    res.json(body);
  });

  return router;
}
