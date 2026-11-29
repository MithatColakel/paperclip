/**
 * Fork (finance): the long-term returns route of phase 3, "60 günden sonrası" (doc/business-finance.md §6.5, §5.2,
 * §13.3 item 27; the screen FinansUzunVade, §11.1).
 *
 *   GET /companies/:companyId/business-finance/returns/long-term?month=&projectId=&areaId=   owner, marketing decider,
 *                                                                                            authorized agent: the month's
 *                                                                                            ad campaigns with their 60-day
 *                                                                                            value, measured points at 120,
 *                                                                                            180, 270 and 365 days, the
 *                                                                                            12-month forecast and its
 *                                                                                            expected verdict
 *
 * Order of checks (§5.3): company access and role (`loadFinanceRequestContext`, `requireBudgetReader`: other members,
 * viewers and other agents 403 `business_finance_forbidden`, a listed agent's low-trust run included), the module switch
 * for non-owners (`requireEnabledFor`, 409 `business_finance_disabled`), then the query (400 `invalid_query`, the shared
 * `businessReturnsQuerySchema` of Getiri). The read settles nothing and writes no activity row; every number comes from
 * the shared rules (`calc-long-term.ts`) over company-scoped rows. A viewer who is not an owner sees no name of a product
 * they could not read (decision 6 of phase 1b). Every response, refusals included, is `Cache-Control: no-store`, with its
 * amounts in the canonical cents form. Agents carry no numbers here (H2): they read them. The integration step mounts the
 * router (next to the returns router) and registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { businessReturnsQuerySchema, type BusinessLongTermView, type BusinessReturnsQuery } from "@paperclipai/shared";
import { financeError, loadFinanceRequestContext, requireBudgetReader, requireEnabledFor } from "../services/business-finance/access.js";
import { buildBusinessLongTermView } from "../services/business-finance/long-term.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";

export interface BusinessFinanceLongTermRoutesOptions {
  /** Tests fix the clock; months, asOfDay and cohort ages are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=&projectId=&areaId=` through Getiri's schema; a bad value (or a repeated one) is 400 `invalid_query`. */
function longTermQuery(req: Request): BusinessReturnsQuery {
  const raw: Record<string, unknown> = {};
  for (const key of ["month", "projectId", "areaId"] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = businessReturnsQuerySchema.safeParse(raw);
  if (!parsed.success) throw financeError("invalid_query", "Invalid long-term returns query", { issues: parsed.error.issues });
  return parsed.data;
}

export function businessFinanceLongTermRoutes(db: Db, options: BusinessFinanceLongTermRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Every amount leaves in the canonical cents form whatever the mount order (`businessFinanceMoneyResponses`).
  router.use("/companies/:companyId/business-finance/returns/long-term", noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/returns/long-term", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const query = longTermQuery(req);
    const at = now();
    const body: BusinessLongTermView = await buildBusinessLongTermView(db, {
      companyId,
      settings,
      month: query.month ?? currentFinanceMonth(settings, at),
      now: at,
      filters: { projectId: query.projectId, areaId: query.areaId },
      reader: { actor: req.actor, viewer },
    });
    res.json(body);
  });

  return router;
}
