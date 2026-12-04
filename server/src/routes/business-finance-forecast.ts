/**
 * Fork (finance) plan 2026-12-04 Faz 2 (doc/business-finance.md §4.12, §6.6): the 1-year forecast of the ad spend.
 *
 *   GET /companies/:companyId/business-finance/returns/forecast?month=&projectId=   owner, marketing decider, authorized
 *                                                                                  agent: per product the models (app,
 *                                                                                  ad countries, plan types, backtest),
 *                                                                                  the campaigns of the last 30 days with
 *                                                                                  their forecasts, the keywords of the
 *                                                                                  last four weeks, billing problems and
 *                                                                                  the month's "Reklam kârı"
 *   GET /companies/:companyId/business-finance/returns/forecast/proposal?projectId=&country=&cpiCents=&spendCents=
 *                                                                                  same readers: a new campaign's
 *                                                                                  outlook from its country's behaviour
 *                                                                                  (plan §4.12), with a test budget
 *
 * Order of checks (§5.3), as `GET /returns/long-term`: company access and role (`loadFinanceRequestContext`,
 * `requireBudgetReader`: other members, viewers and other agents 403 `business_finance_forbidden`), the module switch for
 * non-owners (`requireEnabledFor`, 409 `business_finance_disabled`), then the query (400 `invalid_query`, Getiri's
 * `businessReturnsQuerySchema`; `areaId` is accepted and has no effect). The read settles nothing and writes no activity
 * row; every number comes from the shared rules (`calc-forecast.ts`) over company-scoped rows. A viewer who is not an owner
 * sees no name of a product they could not read. Every response, refusals included, is `Cache-Control: no-store`, with its
 * amounts in the canonical cents form. Agents carry no numbers here (H2): they read them.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessForecastProposalQuerySchema,
  businessReturnsQuerySchema,
  type BusinessForecastProposalView,
  type BusinessForecastView,
  type BusinessReturnsQuery,
} from "@paperclipai/shared";
import { financeError, loadFinanceRequestContext, requireBudgetReader, requireEnabledFor } from "../services/business-finance/access.js";
import { buildBusinessForecastView } from "../services/business-finance/forecast.js";
import { buildBusinessForecastProposal } from "../services/business-finance/forecast-proposal.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";

export interface BusinessFinanceForecastRoutesOptions {
  /** Tests fix the clock; months and asOfDay are computed from it. */
  now?: () => Date;
}

function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

function forecastQuery(req: Request): BusinessReturnsQuery {
  const raw: Record<string, unknown> = {};
  for (const key of ["month", "projectId", "areaId"] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = businessReturnsQuerySchema.safeParse(raw);
  if (!parsed.success) throw financeError("invalid_query", "Invalid forecast query", { issues: parsed.error.issues });
  return parsed.data;
}

export function businessFinanceForecastRoutes(db: Db, options: BusinessFinanceForecastRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  router.use("/companies/:companyId/business-finance/returns/forecast", noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/returns/forecast", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const query = forecastQuery(req);
    const at = now();
    const body: BusinessForecastView = await buildBusinessForecastView(db, {
      companyId,
      settings,
      month: query.month ?? currentFinanceMonth(settings, at),
      now: at,
      ...(query.projectId ? { projectId: query.projectId } : {}),
    }, { actor: req.actor, viewer });
    res.json(body);
  });

  // Fork (finance) plan 2026-12-04 Faz 4: a new campaign's outlook (the Marketing Manager's proposals use it).
  router.get("/companies/:companyId/business-finance/returns/forecast/proposal", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireEnabledFor(requireBudgetReader(viewer), settings);
    const raw: Record<string, unknown> = {};
    for (const key of ["projectId", "country", "cpiCents", "spendCents"] as const) {
      const value = req.query[key];
      if (value === undefined || value === "") continue;
      raw[key] = value;
    }
    const parsed = businessForecastProposalQuerySchema.safeParse(raw);
    if (!parsed.success) throw financeError("invalid_query", "Invalid forecast proposal query", { issues: parsed.error.issues });
    const body: BusinessForecastProposalView = await buildBusinessForecastProposal(db, {
      companyId,
      settings,
      now: now(),
      projectId: parsed.data.projectId,
      country: parsed.data.country ?? null,
      ...(parsed.data.cpiCents ? { cpiCents: parsed.data.cpiCents } : {}),
      ...(parsed.data.spendCents ? { spendCents: parsed.data.spendCents } : {}),
    });
    res.json(body);
  });

  return router;
}
