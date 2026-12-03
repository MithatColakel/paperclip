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
import {
  addDays,
  asOfDay as financeAsOfDay,
  businessReturnDetailQuerySchema,
  businessReturnsQuerySchema,
  type BusinessCampaignKeywordsView,
  type BusinessReturnDetail,
  type BusinessReturnDetailQuery,
  type BusinessReturnsQuery,
  type BusinessReturnsView,
} from "@paperclipai/shared";
import { and, eq } from "drizzle-orm";
import { businessCampaigns } from "@paperclipai/db";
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
import { loadCampaignKeywords } from "../services/business-finance/campaign-panel.js";
import { financeTimeZone, type FinanceDbExecutor } from "../services/business-finance/sources.js";
import { inFinanceReadSnapshot } from "../services/business-finance/summary.js";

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

/** Fork (finance campaign panel): the detail's query, with the picked install days (`from` and `to`). */
function detailQuery(req: Request): BusinessReturnDetailQuery {
  const raw: Record<string, unknown> = {};
  for (const key of ["month", "projectId", "areaId", "from", "to"] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = businessReturnDetailQuerySchema.safeParse(raw);
  if (!parsed.success) throw financeError("invalid_query", "Invalid returns query", { issues: parsed.error.issues });
  return parsed.data;
}

/** The ad campaign of the company, or 404 `not_found` (another company's, a missing one or a screen row). */
async function adCampaignExists(executor: FinanceDbExecutor, companyId: string, campaignId: string): Promise<void> {
  const [campaign] = await executor
    .select({ id: businessCampaigns.id })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, campaignId), eq(businessCampaigns.kind, "ad_campaign")));
  if (!campaign) throw financeError("not_found", "Kampanya bulunamadı");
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
    const query = detailQuery(req);
    const at = now();
    const month = query.month ?? currentFinanceMonth(settings, at);
    await settleBusinessDecisionLinks(db, companyId, at);
    const window = query.from && query.to ? { fromDay: query.from, throughDay: query.to } : null;
    const body: BusinessReturnDetail = await buildBusinessReturnDetail(db, { companyId, settings, month, now: at, campaignId, window });
    res.json(body);
  });

  // Fork (finance campaign panel, 2026-12-03): the campaign's Apple Ads keywords over the picked install days (default:
  // the last 30 complete days). The same readers as the detail; nothing is written.
  router.get("/companies/:companyId/business-finance/returns/campaigns/:campaignId/keywords", async (req, res) => {
    const campaignId = financeIdParam(req, "campaignId", "Kampanya bulunamadı").toLowerCase();
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const query = detailQuery(req);
    const asOf = financeAsOfDay(now(), financeTimeZone(settings));
    const window = query.from && query.to
      ? { fromDay: query.from, throughDay: query.to < asOf ? query.to : asOf }
      : { fromDay: addDays(asOf, -29), throughDay: asOf };
    const body: BusinessCampaignKeywordsView = await inFinanceReadSnapshot(db, async (tx) => {
      await adCampaignExists(tx, companyId, campaignId);
      const keywords = await loadCampaignKeywords(tx, { companyId, campaignId, window });
      return { campaignId, window, ...keywords };
    });
    res.json(body);
  });

  return router;
}
