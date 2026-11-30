/**
 * Fork (finance): the decision-card routes of phase 1b (doc/business-finance.md §6.3.5, §6.3.6, §7.6, §10).
 *
 *   POST /companies/:companyId/business-finance/budget-requests              owner or marketing decider: an area budget,
 *                                                                            or (phase 2) a Paperclip campaign's own
 *                                                                            budget, as a card for the owners (201)
 *   POST /companies/:companyId/business-finance/budget-overruns              owner, or an authorized agent inside a run:
 *                                                                            the overrun card of an area this month (201)
 *   POST /companies/:companyId/business-finance/connection-requests          an authorized agent, or the source's bound
 *                                                                            device agent, inside a run; since 2026-11-30
 *                                                                            also a marketing decider (a person) (201)
 *   GET  /companies/:companyId/business-finance/decision-links/:interactionId  the card's money block: owners and the
 *                                                                            card's deciders; 404 for everyone else
 *
 * Order of checks (§5.3): path ids (404 before any read), company access and the role (`loadFinanceRequestContext`),
 * the route's actor rule, the module switch for non-owners, the strict body, company-scoped rows, then 409/422 codes
 * from `BUSINESS_FINANCE_ERROR_CODES`. A connection request names its source in the body, so the bound-agent rule is
 * checked after the body. The three card openers settle the company's cards after the body, before any row is read
 * (§10.6; phase-2 review decision B: an open card that refuses a new one is never hidden from its deciders). Every
 * response is `Cache-Control: no-store`. Answers go through the existing answer routes
 * (`recordDecisionOutcomeOnAnswer` → `decision-hook.ts`); host tasks are unassigned, so nothing is woken here.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessBudgetOverrunSchema,
  businessBudgetRequestSchema,
  businessConnectionAskSchema,
  businessConnectionRequestSchema,
  type BusinessBudgetRequestCreated,
  type BusinessCardOpenedResult,
  type BusinessDecisionMoneyBlock,
} from "@paperclipai/shared";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireAgentRun,
  requireBudgetWriter,
  requireEnabledFor,
  requireWithinReadBoundary,
} from "../services/business-finance/access.js";
import {
  openBudgetOverrunCard,
  openBudgetRequestCard,
  openConnectionRequestCard,
  settleBusinessDecisionLinks,
  type FinanceCardActor,
} from "../services/business-finance/decision-cards.js";
import { openCampaignBudgetRequestCard } from "../services/business-finance/campaign-budgets.js";
// Fork (finance, owner request 2026-11-30): a marketing decider asks the owners for a connection too.
import { openPersonConnectionRequestCard, requireConnectionAsker } from "../services/business-finance/connection-asks.js";
import { readDecisionMoneyBlock } from "../services/business-finance/decision-money-block.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { hasScopedAgentKey } from "./departments-read-boundary.js";

export interface BusinessFinanceCardRoutesOptions {
  /** Tests fix the clock: months, forecasts and card deadlines are computed from it. */
  now?: () => Date;
}

const CARD_PATHS = [
  "/companies/:companyId/business-finance/budget-requests",
  "/companies/:companyId/business-finance/budget-overruns",
  "/companies/:companyId/business-finance/connection-requests",
  "/companies/:companyId/business-finance/decision-links",
];

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** A person opens the card (the local board reads as `local-board`). */
function personCardActor(req: Request, userId: string): FinanceCardActor {
  return {
    actorType: "user",
    userId,
    agentId: null,
    runId: null,
    identityContextId: req.actor.identityContextId ?? null,
    agentApiKeyId: null,
  };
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

export function businessFinanceCardRoutes(db: Db, options: BusinessFinanceCardRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
  router.use(CARD_PATHS, noStore, businessFinanceMoneyResponses);

  router.post("/companies/:companyId/business-finance/budget-requests", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const writer = requireBudgetWriter(viewer);
    requireEnabledFor(viewer, settings);
    const body = businessBudgetRequestSchema.parse(req.body ?? {});
    const at = now();
    // Phase-2 review decision B: settle first (§10.6), as `POST /campaign-stops` does, so an open card for the same work
    // that refuses this one is visible to the people who decide it (`repairFinanceCardAudiences`), and an ended card or
    // a stale request no longer refuses it.
    await settleBusinessDecisionLinks(db, companyId, at);
    const input = { companyId, actor: personCardActor(req, writer.userId), body, settings, now: at };
    // Fork (finance, phase-2 integration): a Paperclip campaign's own budget (`roadmapItemId`) opens its card too.
    const result: BusinessBudgetRequestCreated = body.roadmapItemId !== undefined
      ? await openCampaignBudgetRequestCard(db, input)
      : await openBudgetRequestCard(db, input);
    res.status(201).json(result);
  });

  router.post("/companies/:companyId/business-finance/budget-overruns", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    let actor: FinanceCardActor;
    if (viewer.role === "owner") actor = personCardActor(req, viewer.userId);
    else if (viewer.role === "agent_reader") actor = agentCardActor(req, requireAgentRun(req));
    else if (viewer.role === "none" && viewer.actorType === "agent") throw financeError("business_finance_forbidden");
    else throw financeError("business_finance_owner_required", "Aşım kartını sahip ya da yetkili ajan açar");
    requireEnabledFor(viewer, settings);
    const body = businessBudgetOverrunSchema.parse(req.body ?? {});
    const at = now();
    // Phase-2 review decision B: settle first, as for budget requests above.
    await settleBusinessDecisionLinks(db, companyId, at);
    const result: BusinessCardOpenedResult = await openBudgetOverrunCard(db, { companyId, actor, body, settings, now: at });
    res.status(201).json(result);
  });

  router.post("/companies/:companyId/business-finance/connection-requests", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    // Fork (finance, owner request 2026-11-30): a person who decides marketing asks the owners too (the product is
    // optional); owners connect a source themselves on Kaynaklar and every other person is refused, 403
    // `business_finance_forbidden` (`requireConnectionAsker`). The agents' rules below are unchanged.
    if (req.actor.type !== "agent") {
      const asker = requireConnectionAsker(viewer);
      requireEnabledFor(viewer, settings);
      const body = businessConnectionAskSchema.parse(req.body ?? {});
      const at = now();
      // Phase-2 review decision B: settle first, as for budget requests above.
      await settleBusinessDecisionLinks(db, companyId, at);
      const result: BusinessCardOpenedResult = await openPersonConnectionRequestCard(db, {
        companyId,
        actor: personCardActor(req, asker.userId),
        body,
        now: at,
      });
      res.status(201).json(result);
      return;
    }
    // People connect sources themselves on Kaynaklar; a task-scoped or skill-test key never asks (§5.1 item 4).
    if (req.actor.type !== "agent" || hasScopedAgentKey(req)) {
      throw financeError("business_finance_forbidden", "Only authorized agents and a source's device agent ask for a connection");
    }
    // Fork (finance), review 1b #9: nor does a low-trust run, the bound device agent's included (it reads as role `none`).
    requireWithinReadBoundary(viewer);
    const run = requireAgentRun(req);
    requireEnabledFor(viewer, settings);
    const body = businessConnectionRequestSchema.parse(req.body ?? {});
    const at = now();
    // Phase-2 review decision B: settle first, as for budget requests above.
    await settleBusinessDecisionLinks(db, companyId, at);
    const result: BusinessCardOpenedResult = await openConnectionRequestCard(db, {
      companyId,
      actor: agentCardActor(req, run),
      authorizedAgent: viewer.role === "agent_reader",
      body,
      now: at,
    });
    res.status(201).json(result);
  });

  router.get("/companies/:companyId/business-finance/decision-links/:interactionId", async (req, res) => {
    const interactionId = financeIdParam(req, "interactionId", "Decision link not found");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const body: BusinessDecisionMoneyBlock = await readDecisionMoneyBlock(db, { companyId, interactionId, viewer, settings, now: now() });
    res.json(body);
  });

  return router;
}
