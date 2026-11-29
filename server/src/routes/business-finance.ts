/**
 * Fork (finance): the Finans module's company routes, phase 1a (doc/business-finance.md §6.1–§6.2.4).
 *
 *   GET   /companies/:companyId/business-finance/access          any actor of the company: role, tabs, abilities
 *                                                               (role `none` hides the menu row; never 403 for a member);
 *                                                               settles ended cards before an owner's or decider's counts
 *   GET   /companies/:companyId/business-finance/settings        owner (also while the module is off)
 *   PUT   /companies/:companyId/business-finance/settings        owner
 *   POST  /companies/:companyId/business-finance/enable          owner: switch on (idempotent; default sources)
 *   POST  /companies/:companyId/business-finance/disable         owner: switch off (data stays)
 *   GET   /companies/:companyId/business-finance/sources?month=  owner: the source cards
 *   POST  /companies/:companyId/business-finance/sources         owner: add an Adapty or Apple Ads source for a product
 *   PATCH /companies/:companyId/business-finance/sources/:sourceId  owner: name, pull time, late hours, accounts,
 *                                                               Adapty mapping, expiry, provider locks
 *
 * Order of checks (§5.3): path ids (404 before any read), company access and role (`resolveFinanceViewer` and the
 * route's `require*`), the module switch for non-owners, the strict body, rows (company-scoped, 404), then 409/422
 * with codes from `BUSINESS_FINANCE_ERROR_CODES`. Every finance response is `Cache-Control: no-store`. Mutations
 * write one activity row unless nothing changed; details carry ids and field names only (H11). The key-entry
 * (§6.2.5) and device-setup (§6.2.6) routes live in their own files and reuse `services/business-finance/access.ts`
 * (context and checks), `sources.ts` (load a source with the company check) and `source-views.ts` (the cards).
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessFinanceEmptyBodySchema,
  businessFinanceSettingsUpdateSchema,
  businessSourceCreateSchema,
  businessSourceUpdateSchema,
  isBusinessMonth,
  type BusinessFinanceAccess,
  type BusinessFinanceSettings,
  type BusinessSourcesResponse,
  type BusinessSourceView,
} from "@paperclipai/shared";
import type { PluginWorkerManager } from "../services/plugin-worker-manager.js";
import {
  buildFinanceAccess,
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireOwner,
} from "../services/business-finance/access.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import {
  buildFinanceSettingsView,
  computeFinanceAccessCounts,
  currentFinanceMonth,
  disableBusinessFinance,
  enableBusinessFinance,
  financeAccessCountsShown,
  updateFinanceSettings,
} from "../services/business-finance/settings.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { buildSourceView, listBusinessSourceViews } from "../services/business-finance/source-views.js";
import { createBusinessSource, updateBusinessSource } from "../services/business-finance/sources.js";

export interface BusinessFinanceRoutesOptions {
  /** Runs woken from finance routes use the app's plugin workers (the device-setup routes of §6.2.6). */
  pluginWorkerManager?: PluginWorkerManager;
  /** Tests fix the clock; statuses, months and deadlines are computed from it. */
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

export function businessFinanceRoutes(db: Db, options: BusinessFinanceRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase 2 follow-up (2026-11-29): every money field leaves as the canonical cents string of the shared normalizer
  // (§3.1). Installed on both roots, so every company finance router mounted after this one shares it (app.ts mounts
  // this router first); a second install on the same request is a no-op.
  router.use(["/companies/:companyId/business-finance", "/me/business-finance"], noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/access", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const at = now();
    // §10.6, decision 1 (2026-11-29): ended cards are settled before the counts, as `GET /budgets` and `GET /summary`
    // do, so a card that expired unanswered is not counted as open. A viewer without counts settles nothing.
    if (financeAccessCountsShown(viewer, settings)) await settleBusinessDecisionLinks(db, companyId, at);
    const counts = await computeFinanceAccessCounts(db, { companyId, viewer, settings, now: at });
    const body: BusinessFinanceAccess = buildFinanceAccess(viewer, settings, counts);
    res.json(body);
  });

  router.get("/companies/:companyId/business-finance/settings", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const body: BusinessFinanceSettings = await buildFinanceSettingsView(db, companyId, settings, now());
    res.json(body);
  });

  // Owner routes work while the module is off (Kurulum): `requireEnabledFor` lets owners through, so it is not called.
  router.put("/companies/:companyId/business-finance/settings", async (req, res) => {
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessFinanceSettingsUpdateSchema.parse(req.body ?? {});
    const at = now();
    const { row } = await updateFinanceSettings(db, { companyId, userId: owner.userId, body: parsed, now: at });
    const body: BusinessFinanceSettings = await buildFinanceSettingsView(db, companyId, row, at);
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/enable", async (req, res) => {
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const { row } = await enableBusinessFinance(db, { companyId, userId: owner.userId, now: at });
    const body: BusinessFinanceSettings = await buildFinanceSettingsView(db, companyId, row, at);
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/disable", async (req, res) => {
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const { row } = await disableBusinessFinance(db, { companyId, userId: owner.userId, now: at });
    const body: BusinessFinanceSettings = await buildFinanceSettingsView(db, companyId, row, at);
    res.json(body);
  });

  router.get("/companies/:companyId/business-finance/sources", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const at = now();
    const month = monthQuery(req, currentFinanceMonth(settings, at));
    const body: BusinessSourcesResponse = await listBusinessSourceViews(db, companyId, { settings, month, now: at });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/sources", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessSourceCreateSchema.parse(req.body ?? {});
    const at = now();
    const row = await createBusinessSource(db, { companyId, userId: owner.userId, body: parsed, now: at });
    const body: BusinessSourceView = await buildSourceView(db, companyId, row, {
      settings,
      month: currentFinanceMonth(settings, at),
      now: at,
    });
    res.status(201).json(body);
  });

  router.patch("/companies/:companyId/business-finance/sources/:sourceId", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessSourceUpdateSchema.parse(req.body ?? {});
    const at = now();
    const { row } = await updateBusinessSource(db, { companyId, sourceId, userId: owner.userId, body: parsed, settings, now: at });
    const body: BusinessSourceView = await buildSourceView(db, companyId, row, {
      settings,
      month: currentFinanceMonth(settings, at),
      now: at,
    });
    res.json(body);
  });

  return router;
}
