/**
 * Fork (finance): marketing areas, phase 1b (doc/business-finance.md §6.3.1, §5.2, §12.1).
 *
 *   GET    /companies/:companyId/business-finance/areas?includeArchived=true  owner, marketing decider, authorized agent
 *                                                                          (non-owners only while the module is on, and
 *                                                                          without the name of a product they could not
 *                                                                          read: decision 6)
 *   POST   /companies/:companyId/business-finance/areas                     owner: add a draft area (201)
 *   PATCH  /companies/:companyId/business-finance/areas/:areaId             owner: change an area (the key never changes)
 *   POST   /companies/:companyId/business-finance/areas/:areaId/archive     owner: archive (409 `area_has_open_request`)
 *   DELETE /companies/:companyId/business-finance/areas/:areaId             owner: delete an unused draft (204; 409
 *                                                                          `area_in_use`)
 *   POST   /companies/:companyId/business-finance/areas/apply-template      owner: `{ template: "app_company" }`, the
 *                                                                          default areas, skipping what exists
 *
 * Order of checks (§5.3): path ids (404 before any read), company access and role (`loadFinanceRequestContext` and the
 * route's `require*`: agents 403 `business_finance_agent_forbidden` on owner routes, other people 403
 * `business_finance_owner_required`; `GET` refuses everyone else with 403 `business_finance_forbidden`), the module
 * switch for non-owners (409 `business_finance_disabled`), the strict body (400), then the service's rows (404), state
 * conflicts (409) and semantic problems (422), each coded from `BUSINESS_FINANCE_ERROR_CODES`. Owner routes work while
 * the module is off (Kurulum). Every response is `Cache-Control: no-store`. The service
 * (`services/business-finance/areas.ts`) writes one activity row per change. The integration step mounts the router
 * (`api.use(businessFinanceAreaRoutes(db))`, after `businessFinanceRoutes`) and registers it in OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessAreaCreateSchema,
  businessAreasQuerySchema,
  businessAreaTemplateSchema,
  businessAreaUpdateSchema,
  businessFinanceEmptyBodySchema,
  type BusinessArea,
  type BusinessAreasResponse,
  type BusinessAreaTemplateResult,
} from "@paperclipai/shared";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireBudgetReader,
  requireEnabledFor,
  requireOwner,
  type BusinessFinanceSettingsRow,
} from "../services/business-finance/access.js";
import {
  applyBusinessAreaTemplate,
  archiveBusinessArea,
  buildBusinessAreaViews,
  createBusinessArea,
  deleteBusinessArea,
  hideUnreadableProjectNames,
  listBusinessAreaViews,
  updateBusinessArea,
  type BusinessAreaRow,
} from "../services/business-finance/areas.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";

export interface BusinessFinanceAreaRoutesOptions {
  /** Tests fix the clock; the current month of `currentPlan` and the timestamps come from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?includeArchived=true`; an empty value is absent, anything else 400 `invalid_query`. */
function includeArchivedQuery(req: Request): boolean {
  const query = { ...req.query };
  if (query.includeArchived === "") delete query.includeArchived;
  const parsed = businessAreasQuerySchema.safeParse(query);
  if (!parsed.success) throw financeError("invalid_query", "includeArchived must be true when given");
  return parsed.data.includeArchived === "true";
}

export function businessFinanceAreaRoutes(db: Db, options: BusinessFinanceAreaRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
  router.use("/companies/:companyId/business-finance/areas", noStore, businessFinanceMoneyResponses);

  async function areaView(companyId: string, settings: BusinessFinanceSettingsRow | null, row: BusinessAreaRow, at: Date): Promise<BusinessArea> {
    const [view] = await buildBusinessAreaViews(db, companyId, [row], { settings, now: at });
    if (!view) throw new Error("Area view missing");
    return view;
  }

  router.get("/companies/:companyId/business-finance/areas", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireBudgetReader(viewer);
    requireEnabledFor(viewer, settings);
    const includeArchived = includeArchivedQuery(req);
    const areas = await listBusinessAreaViews(db, companyId, { includeArchived, settings, now: now() });
    // Decision 6 (2026-11-29): a viewer who is not an owner sees no name of a product it could not read.
    const body: BusinessAreasResponse = { areas: await hideUnreadableProjectNames(db, { actor: req.actor, viewer, companyId }, areas) };
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/areas", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessAreaCreateSchema.parse(req.body ?? {});
    const at = now();
    const row = await createBusinessArea(db, { companyId, userId: owner.userId, body: parsed, now: at });
    res.status(201).json(await areaView(companyId, settings, row, at));
  });

  // Registered before the `:areaId` routes for readability; "apply-template" is never a uuid, so the order is not load-bearing.
  router.post("/companies/:companyId/business-finance/areas/apply-template", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessAreaTemplateSchema.parse(req.body ?? {});
    const at = now();
    const result = await applyBusinessAreaTemplate(db, { companyId, userId: owner.userId, template: parsed.template, now: at });
    const body: BusinessAreaTemplateResult = {
      created: await buildBusinessAreaViews(db, companyId, result.created, { settings, now: at }),
      skipped: result.skipped,
    };
    res.json(body);
  });

  router.patch("/companies/:companyId/business-finance/areas/:areaId", async (req, res) => {
    const areaId = financeIdParam(req, "areaId", "Alan bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessAreaUpdateSchema.parse(req.body ?? {});
    const at = now();
    const { row } = await updateBusinessArea(db, { companyId, areaId, userId: owner.userId, body: parsed, now: at });
    res.json(await areaView(companyId, settings, row, at));
  });

  router.post("/companies/:companyId/business-finance/areas/:areaId/archive", async (req, res) => {
    const areaId = financeIdParam(req, "areaId", "Alan bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const { row } = await archiveBusinessArea(db, { companyId, areaId, userId: owner.userId, now: at });
    res.json(await areaView(companyId, settings, row, at));
  });

  router.delete("/companies/:companyId/business-finance/areas/:areaId", async (req, res) => {
    const areaId = financeIdParam(req, "areaId", "Alan bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    await deleteBusinessArea(db, { companyId, areaId, userId: owner.userId });
    res.status(204).end();
  });

  return router;
}
