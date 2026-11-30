/**
 * Fork (finance) AppsFlyer (2026-11-30): the attribution read (doc/business-finance.md §8.9, §5.2).
 *
 *   GET /companies/:companyId/business-finance/attribution?month=   owner, marketing decider, authorized agent: what
 *                                                                    AppsFlyer counted per product and channel in the
 *                                                                    month (installs, clicks, impressions, cost in the
 *                                                                    app's currency and in USD at the owner's rates, the
 *                                                                    top campaigns), with each AppsFlyer source's status
 *                                                                    and newest day; not P&L
 *
 * Order of checks (§5.3), as `GET /returns`: company access and role (`loadFinanceRequestContext`, `requireBudgetReader`:
 * other members, viewers and other agents 403 `business_finance_forbidden`, a listed agent's low-trust run included), the
 * module switch for non-owners (`requireEnabledFor`, 409 `business_finance_disabled`), then the query (400
 * `invalid_query`). Agents never get the AppsFlyer token: they read the figures here (H2, H3). The read writes nothing and
 * no activity row. Every response, refusals included, is `Cache-Control: no-store`, with its amounts in the canonical
 * cents form.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { businessAttributionQuerySchema, type BusinessAttributionQuery, type BusinessAttributionView } from "@paperclipai/shared";
import { financeError, loadFinanceRequestContext, requireBudgetReader, requireEnabledFor } from "../services/business-finance/access.js";
import { buildBusinessAttributionView } from "../services/business-finance/attribution.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";

export interface BusinessFinanceAttributionRoutesOptions {
  /** Tests fix the clock; the month's UTC days and the sources' statuses are computed from it. */
  now?: () => Date;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** `?month=` through the shared schema; a bad, repeated or unknown parameter is 400 `invalid_query`. */
function attributionQuery(req: Request): BusinessAttributionQuery {
  const raw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(req.query)) {
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = businessAttributionQuerySchema.safeParse(raw);
  if (!parsed.success) throw financeError("invalid_query", "Invalid attribution query", { issues: parsed.error.issues });
  return parsed.data;
}

export function businessFinanceAttributionRoutes(db: Db, options: BusinessFinanceAttributionRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Every amount leaves in the canonical cents form whatever the mount order (`businessFinanceMoneyResponses`).
  router.use("/companies/:companyId/business-finance/attribution", noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/attribution", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const query = attributionQuery(req);
    const at = now();
    const body: BusinessAttributionView = await buildBusinessAttributionView(db, {
      companyId,
      month: query.month ?? currentFinanceMonth(settings, at),
      now: at,
      reader: { actor: req.actor, viewer },
    });
    res.json(body);
  });

  return router;
}
