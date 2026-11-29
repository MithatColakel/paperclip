/**
 * Fork (finance): the returns routes of phase 2, Getiri (doc/business-finance.md §6.4, §4.4–§4.7, §5.2).
 *
 *   GET /companies/:companyId/business-finance/returns?month=&projectId=&areaId=        owner, marketing decider,
 *                                                                                      authorized agent: every ad
 *                                                                                      campaign, Paperclip campaign and
 *                                                                                      row without ads of the month with
 *                                                                                      its ratios, payback and verdict,
 *                                                                                      the summary, the total picture per
 *                                                                                      product and the sources
 *   GET /companies/:companyId/business-finance/returns/campaigns/:campaignId?month=   the same readers: one ad
 *                                                                                      campaign's row, curve, funnel,
 *                                                                                      country table, links, freshness
 *                                                                                      and linked Paperclip campaign money
 *
 * Order of checks (§5.3): path ids (a malformed id 404 before any read), company access and role
 * (`loadFinanceRequestContext`, `requireBudgetReader`: other members, viewers and other agents 403
 * `business_finance_forbidden`, a listed agent's low-trust run included), the module switch for non-owners
 * (`requireEnabledFor`, 409 `business_finance_disabled`), the query (400 `invalid_query`), then the rows (company-scoped;
 * an unknown, another company's or a non-ad campaign 404). Both routes settle ended cards first (§10.6), so a stop card
 * that expired shows no open decision; the reads write nothing else and no activity row. A viewer who is not an owner
 * sees no name of a product they could not read (decision 6 of phase 1b, as on Bütçe; since decision A of the phase-2
 * review also not in the name of that product's sources, which show their service's label). Every response, refusals
 * included, is `Cache-Control: no-store`, with its amounts in the canonical cents form. Agents carry no numbers here
 * (H2): they read them. The router is mounted by the integration step (with the other finance routers), which also
 * registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { businessReturnsQuerySchema, type BusinessReturnDetail, type BusinessReturnsQuery, type BusinessReturnsView } from "@paperclipai/shared";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireBudgetReader,
  requireEnabledFor,
} from "../services/business-finance/access.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { buildBusinessReturnDetail, buildBusinessReturnsView } from "../services/business-finance/returns.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";

export interface BusinessFinanceReturnRoutesOptions {
  /** Tests fix the clock; months, asOfDay, ages and statuses are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=&projectId=&areaId=` through the shared schema; a bad value (or a repeated one) is 400 `invalid_query`. */
function returnsQuery(req: Request): BusinessReturnsQuery {
  const raw: Record<string, unknown> = {};
  for (const key of ["month", "projectId", "areaId"] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = businessReturnsQuerySchema.safeParse(raw);
  if (!parsed.success) throw financeError("invalid_query", "Invalid returns query", { issues: parsed.error.issues });
  return parsed.data;
}

export function businessFinanceReturnRoutes(db: Db, options: BusinessFinanceReturnRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Every amount leaves in the canonical cents form whatever the mount order (`businessFinanceMoneyResponses`).
  router.use("/companies/:companyId/business-finance/returns", noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/returns", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const query = returnsQuery(req);
    const at = now();
    const month = query.month ?? currentFinanceMonth(settings, at);
    // §10.6: cards that ended without an answer route are settled first, so no row shows an ended stop card as open.
    await settleBusinessDecisionLinks(db, companyId, at);
    // Decision 6 (and decision A of the phase-2 review): a viewer who is not an owner gets no name of a product they may
    // not read, neither in `products` nor in the name of that product's sources.
    const body: BusinessReturnsView = await buildBusinessReturnsView(db, {
      companyId,
      settings,
      month,
      now: at,
      filters: { projectId: query.projectId, areaId: query.areaId },
      reader: { actor: req.actor, viewer },
    });
    res.json(body);
  });

  router.get("/companies/:companyId/business-finance/returns/campaigns/:campaignId", async (req, res) => {
    const campaignId = financeIdParam(req, "campaignId", "Kampanya bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const query = returnsQuery(req);
    const at = now();
    const month = query.month ?? currentFinanceMonth(settings, at);
    await settleBusinessDecisionLinks(db, companyId, at);
    const body: BusinessReturnDetail = await buildBusinessReturnDetail(db, { companyId, settings, month, now: at, campaignId });
    res.json(body);
  });

  return router;
}
