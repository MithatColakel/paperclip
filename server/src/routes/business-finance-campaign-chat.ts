/**
 * Fork (finance campaign chat, owner 2026-12-03): the campaign panel's chat with the campaign agent.
 *
 *   GET  /companies/:companyId/business-finance/campaigns/:campaignId/chat   owners and marketing deciders: the caller's
 *                                                                            conversation about the ad campaign (null
 *                                                                            until opened), the agent in effect and why
 *                                                                            it cannot answer now, if so
 *   POST /companies/:companyId/business-finance/campaigns/:campaignId/chat   the same, opening the conversation when
 *                                                                            missing (on the first message)
 *
 * People only (agents 403 `business_finance_agent_forbidden`); the module must be on for non-owners. Messages go
 * through `POST /issues/:id/comments` like every Agent Chat; opening is logged as `issue.conversation_opened`.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { financeIdParam, loadFinanceRequestContext, requireBudgetWriter, requireEnabledFor } from "../services/business-finance/access.js";
import { businessCampaignChatView } from "../services/business-finance/campaign-chat.js";

function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

export function businessFinanceCampaignChatRoutes(db: Db) {
  const router = Router();
  router.use("/companies/:companyId/business-finance/campaigns/:campaignId/chat", noStore);

  async function answer(req: Request, res: Response, create: boolean) {
    const campaignId = financeIdParam(req, "campaignId", "Kampanya bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const writer = requireBudgetWriter(viewer);
    requireEnabledFor(writer, settings);
    res.json(await businessCampaignChatView(db, { companyId, campaignId: campaignId.toLowerCase(), userId: writer.userId, settings, create }));
  }

  // GET stays read-only; POST opens the conversation on the first message (the panel's "Gönder").
  router.get("/companies/:companyId/business-finance/campaigns/:campaignId/chat", (req, res) => answer(req, res, false));
  router.post("/companies/:companyId/business-finance/campaigns/:campaignId/chat", (req, res) => answer(req, res, true));

  return router;
}
