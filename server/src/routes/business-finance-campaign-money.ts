/**
 * Fork (finance): the campaign "Para" tab routes of phase 2 (doc/business-finance.md §4.9, §6.4, §5.2).
 *
 *   GET /companies/:companyId/business-finance/roadmap-items/:roadmapItemId/money?month=          owner, marketing
 *                                                                                                 decider, authorized
 *                                                                                                 agent: the campaign's
 *                                                                                                 budget, cost, revenue,
 *                                                                                                 verdict, screens and
 *                                                                                                 open cards
 *   PUT /companies/:companyId/business-finance/roadmap-items/:roadmapItemId/money-settings        owner, marketing
 *                                                                                                 decider: replace the
 *                                                                                                 screens, set the target
 *
 * Order of checks (§5.3): path ids (a malformed id 404, a malformed `?month=` 400 `invalid_query`, before any read),
 * company access and role (`loadFinanceRequestContext`, then `requireBudgetReader` / `requireBudgetWriter`: other members
 * 403 `business_finance_forbidden`, agents on the write 403 `business_finance_agent_forbidden`, a low-trust run reads as
 * role `none`), the module switch for non-owners (409 `business_finance_disabled`), the strict body (400), then the
 * service's rows (404 unless the item is a campaign of this company) and its 404/422/400 refusals. Both routes settle
 * ended cards first (§10.6), so `pendingDecisions` lists live cards only. Every response is `Cache-Control: no-store`.
 * The router is mounted by the integration step (with the other finance routers), which also registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { businessCampaignMoneySettingsSchema, isBusinessMonth, type BusinessCampaignMoney } from "@paperclipai/shared";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireBudgetReader,
  requireBudgetWriter,
  requireEnabledFor,
} from "../services/business-finance/access.js";
import { readBusinessCampaignMoney } from "../services/business-finance/campaign-money.js";
import { updateBusinessCampaignMoneySettings } from "../services/business-finance/campaign-money-settings.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";

export interface BusinessFinanceCampaignMoneyRoutesOptions {
  /** Tests fix the clock; the last complete day, the campaign's age and the revenue days are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=YYYY-MM` (optional: it limits the daily revenue list); anything else is 400 `invalid_query`. */
function monthQuery(req: Request): string | null {
  const value = req.query.month;
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !isBusinessMonth(value)) throw financeError("invalid_query", "month must be YYYY-MM");
  return value;
}

export function businessFinanceCampaignMoneyRoutes(db: Db, options: BusinessFinanceCampaignMoneyRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
  router.use("/companies/:companyId/business-finance/roadmap-items", noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/roadmap-items/:roadmapItemId/money", async (req, res) => {
    const roadmapItemId = financeIdParam(req, "roadmapItemId", "Kampanya bulunamadı");
    const month = monthQuery(req);
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const reader = requireBudgetReader(viewer);
    requireEnabledFor(reader, settings);
    const at = now();
    await settleBusinessDecisionLinks(db, companyId, at);
    const body: BusinessCampaignMoney = await readBusinessCampaignMoney(db, {
      companyId,
      settings,
      roadmapItemId,
      month,
      now: at,
      access: { actor: req.actor, viewer: reader },
    });
    res.json(body);
  });

  router.put("/companies/:companyId/business-finance/roadmap-items/:roadmapItemId/money-settings", async (req, res) => {
    const roadmapItemId = financeIdParam(req, "roadmapItemId", "Kampanya bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const writer = requireBudgetWriter(viewer);
    requireEnabledFor(writer, settings);
    const parsed = businessCampaignMoneySettingsSchema.parse(req.body ?? {});
    const at = now();
    await updateBusinessCampaignMoneySettings(db, { companyId, roadmapItemId, userId: writer.userId, body: parsed, now: at });
    await settleBusinessDecisionLinks(db, companyId, at);
    const body: BusinessCampaignMoney = await readBusinessCampaignMoney(db, {
      companyId,
      settings,
      roadmapItemId,
      now: at,
      access: { actor: req.actor, viewer: writer },
    });
    res.json(body);
  });

  return router;
}
