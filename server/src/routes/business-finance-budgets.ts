/**
 * Fork (finance): the budget routes of phase 1b (doc/business-finance.md §6.3.5, §4.3, §5.2).
 *
 *   GET  /companies/:companyId/business-finance/budgets?month=                     owner, marketing decider, authorized
 *                                                                                 agent: the month's areas, totals,
 *                                                                                 children (phase 2: with Getiri's
 *                                                                                 verdicts), next month and open cards
 *                                                                                 (non-owners: no name of a product they
 *                                                                                 could not read, decision 6)
 *   PUT  /companies/:companyId/business-finance/budgets/areas/:areaId/months/:month  owner: approve an area's budget
 *                                                                                 directly (current or later month)
 *   PUT  /companies/:companyId/business-finance/budgets/campaigns/:roadmapItemId  owner (phase 2): approve a Paperclip
 *                                                                                 campaign's own budget directly
 *   PUT  /companies/:companyId/business-finance/budget-drafts                      owner, marketing decider, authorized
 *                                                                                 agent: save a draft (never a card)
 *   POST /companies/:companyId/business-finance/budgets/copy-month                 owner, marketing decider, authorized
 *                                                                                 agent: a month's plans as drafts
 *
 * Order of checks (§5.3): path ids (a malformed id 404, a malformed month 400 `invalid_query`, before any read),
 * company access and role (`loadFinanceRequestContext`, the route's `require*`), the module switch for non-owners
 * (`requireEnabledFor`), the strict body (400), then the service's rows (company-scoped, 404) and its 409/422 codes
 * from `BUSINESS_FINANCE_ERROR_CODES`. `GET /budgets` and the direct approval settle ended cards first (§10.6), so a
 * card that expired without an answer neither shows as open nor blocks the owner with `budget_request_open`. Every
 * response is `Cache-Control: no-store`. Marketing budgets never stop anything (H4). The router is mounted by the
 * integration step (with the other finance routers), which also registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessBudgetCopyMonthSchema,
  businessBudgetDraftSchema,
  businessBudgetSetSchema,
  businessCampaignBudgetSetSchema,
  isBusinessMonth,
  type BusinessBudgetView,
  type BusinessBudgetsCopyResult,
  type BusinessBudgetsView,
} from "@paperclipai/shared";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireBudgetReader,
  requireDraftWriter,
  requireEnabledFor,
  requireOwner,
} from "../services/business-finance/access.js";
import { hideUnreadableProjectNames } from "../services/business-finance/areas.js";
import { copyBusinessBudgetMonth, saveBusinessBudgetDraft, setBusinessAreaBudget } from "../services/business-finance/budget-writes.js";
import { addBusinessBudgetVerdicts } from "../services/business-finance/budget-verdicts.js";
import {
  businessBudgetActor,
  businessBudgetCurrentMonth,
  businessBudgetView,
  buildBusinessBudgetsView,
} from "../services/business-finance/budgets.js";
import { setBusinessCampaignBudget } from "../services/business-finance/campaign-budgets.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";

export interface BusinessFinanceBudgetRoutesOptions {
  /** Tests fix the clock; months, the last complete day and the forecasts are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=YYYY-MM`, defaulting to the current month of the finance time zone; anything else is 400 `invalid_query`. */
function monthQuery(req: Request, fallback: string): string {
  const value = req.query.month;
  if (value === undefined || value === "") return fallback;
  if (typeof value !== "string" || !isBusinessMonth(value)) throw financeError("invalid_query", "month must be YYYY-MM");
  return value;
}

/** The path's `:month`; a malformed one answers 400 `invalid_query` before any read (§5.3 step 1). */
function monthParam(req: Request): string {
  const value = req.params.month;
  if (typeof value !== "string" || !isBusinessMonth(value)) throw financeError("invalid_query", "month must be YYYY-MM");
  return value;
}

export function businessFinanceBudgetRoutes(db: Db, options: BusinessFinanceBudgetRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
  router.use(
    ["/companies/:companyId/business-finance/budgets", "/companies/:companyId/business-finance/budget-drafts"],
    noStore,
    businessFinanceMoneyResponses,
  );

  router.get("/companies/:companyId/business-finance/budgets", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const at = now();
    const month = monthQuery(req, businessBudgetCurrentMonth(settings, at));
    await settleBusinessDecisionLinks(db, companyId, at);
    const built = await buildBusinessBudgetsView(db, { companyId, settings, month, now: at });
    // Fork (finance, phase-2 integration): each campaign child carries Getiri's verdict (§6.3.5, `budget-verdicts.ts`).
    const view = await addBusinessBudgetVerdicts(db, { companyId, settings, now: at, view: built });
    // Decision 6 (2026-11-29): a viewer who is not an owner sees no name of a product it could not read.
    const body: BusinessBudgetsView = { ...view, areas: await hideUnreadableProjectNames(db, { actor: req.actor, viewer, companyId }, view.areas) };
    res.json(body);
  });

  // Fork (finance, phase-2 integration): the owner approves a Paperclip campaign's own budget directly (§6.4); works while
  // the module is off, like the area approval.
  router.put("/companies/:companyId/business-finance/budgets/campaigns/:roadmapItemId", async (req, res) => {
    const roadmapItemId = financeIdParam(req, "roadmapItemId", "Kampanya bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessCampaignBudgetSetSchema.parse(req.body ?? {});
    const at = now();
    // §10.6: an expired card or a stale request no longer blocks the owner with `budget_request_open`.
    await settleBusinessDecisionLinks(db, companyId, at);
    const { budget } = await setBusinessCampaignBudget(db, { companyId, roadmapItemId, userId: owner.userId, body: parsed, now: at });
    const body: BusinessBudgetView = businessBudgetView(budget);
    res.json(body);
  });

  // Owner routes work while the module is off (Kurulum): `requireEnabledFor` lets owners through, so it is not called.
  router.put("/companies/:companyId/business-finance/budgets/areas/:areaId/months/:month", async (req, res) => {
    const areaId = financeIdParam(req, "areaId", "Alan bulunamadı");
    const month = monthParam(req);
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessBudgetSetSchema.parse(req.body ?? {});
    const at = now();
    await settleBusinessDecisionLinks(db, companyId, at);
    const { budget } = await setBusinessAreaBudget(db, { companyId, areaId, month, userId: owner.userId, body: parsed, settings, now: at });
    const body: BusinessBudgetView = businessBudgetView(budget);
    res.json(body);
  });

  router.put("/companies/:companyId/business-finance/budget-drafts", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const writer = requireDraftWriter(viewer);
    requireEnabledFor(writer, settings);
    const parsed = businessBudgetDraftSchema.parse(req.body ?? {});
    const { budget } = await saveBusinessBudgetDraft(db, {
      companyId,
      actor: businessBudgetActor(writer),
      body: parsed,
      settings,
      now: now(),
    });
    const body: BusinessBudgetView = businessBudgetView(budget);
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/budgets/copy-month", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const writer = requireDraftWriter(viewer);
    requireEnabledFor(writer, settings);
    const parsed = businessBudgetCopyMonthSchema.parse(req.body ?? {});
    const { created } = await copyBusinessBudgetMonth(db, {
      companyId,
      actor: businessBudgetActor(writer),
      body: parsed,
      settings,
      now: now(),
    });
    const body: BusinessBudgetsCopyResult = { created };
    res.json(body);
  });

  return router;
}
