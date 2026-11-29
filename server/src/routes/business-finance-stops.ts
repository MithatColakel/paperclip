/**
 * Fork (finance, phase 2): the stop-or-continue card route (doc/business-finance.md §6.4, §10.4, §5.2).
 *
 *   POST /companies/:companyId/business-finance/campaign-stops   owner, marketing decider, or an authorized agent inside
 *                                                               a run: a stop card for an ad campaign whose verdict is
 *                                                               "Zararda", decided by the deciders of the room that
 *                                                               decides marketing, else the owners; an area's own room
 *                                                               is not used (201 `{ link, issue }`)
 *
 * Order of checks (§5.3): company id (404 before any read), company access and the role (`loadFinanceRequestContext`):
 * owners and marketing deciders open the card as themselves, an authorized agent needs a run (401
 * `agent_run_required`), everyone else gets 403 `business_finance_forbidden` (a low-trust run reads as role `none`);
 * then the module switch for non-owners (409 `business_finance_disabled`), the strict body `{ campaignId }` (400; ids
 * only, H2), settle-on-read so a card that ended without an answer never blocks a new one (§10.6), and the service's
 * codes: 409 `stop_cards_off`, 404 `not_found`, 409 `stop_card_exists`, `stop_card_too_soon`, `not_losing`, 422
 * `decision_card_invalid`, and upstream's run codes for an agent whose run may not write. Every response is
 * `Cache-Control: no-store`. The answer goes through the existing answer routes (`decision-hook.ts`); the host task is
 * unassigned, so nothing is woken. `app.ts` mounts the router and `openapi.ts` registers the route.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { businessCampaignStopSchema, type BusinessCardOpenedResult } from "@paperclipai/shared";
import {
  financeError,
  loadFinanceRequestContext,
  requireAgentRun,
  requireEnabledFor,
} from "../services/business-finance/access.js";
import { settleBusinessDecisionLinks, type FinanceCardActor } from "../services/business-finance/decision-cards.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { openCampaignStopCard } from "../services/business-finance/stop-cards.js";

export interface BusinessFinanceStopRoutesOptions {
  /** Tests fix the clock: the month, the verdicts, the 14-day wait and the card deadline are computed from it. */
  now?: () => Date;
}

const STOP_PATH = "/companies/:companyId/business-finance/campaign-stops";

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** A person opens the card (the local board reads as `local-board`). */
function personCardActor(req: Request, userId: string): FinanceCardActor {
  return { actorType: "user", userId, agentId: null, runId: null, identityContextId: req.actor.identityContextId ?? null, agentApiKeyId: null };
}

/** An agent opens the card inside its run; the card records the run as its source. */
function agentCardActor(req: Request, run: { agentId: string; runId: string }): FinanceCardActor {
  return {
    actorType: "agent",
    userId: null,
    agentId: run.agentId,
    runId: run.runId,
    identityContextId: req.actor.identityContextId ?? null,
    agentApiKeyId: req.actor.type === "agent" ? req.actor.keyId ?? null : null,
  };
}

export function businessFinanceStopRoutes(db: Db, options: BusinessFinanceStopRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields (refusal details too) leave canonical whatever the mount order (§3.1).
  router.use(STOP_PATH, noStore, businessFinanceMoneyResponses);

  router.post("/companies/:companyId/business-finance/campaign-stops", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    let actor: FinanceCardActor;
    if (viewer.role === "owner" || viewer.role === "marketing_decider") actor = personCardActor(req, viewer.userId);
    else if (viewer.role === "agent_reader") actor = agentCardActor(req, requireAgentRun(req));
    else throw financeError("business_finance_forbidden", "Owners, marketing deciders and authorized agents open stop cards");
    requireEnabledFor(viewer, settings);
    const body = businessCampaignStopSchema.parse(req.body ?? {});
    const at = now();
    await settleBusinessDecisionLinks(db, companyId, at);
    const result: BusinessCardOpenedResult = await openCampaignStopCard(db, { companyId, actor, body, settings, now: at });
    res.status(201).json(result);
  });

  return router;
}
