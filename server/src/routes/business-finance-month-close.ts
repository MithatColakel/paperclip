/**
 * Fork (finance, phase 3): the month close routes, Ay kapanışı (doc/business-finance.md §6.5; service
 * `services/business-finance/month-close.ts`). Owner only.
 *
 *   GET  /companies/:companyId/business-finance/month-closes/:month                               the checklist, the
 *                                                                                                  estimated-against-final
 *                                                                                                  lines and the summary
 *   POST /companies/:companyId/business-finance/month-closes/:month/close                         close the month ({})
 *   POST /companies/:companyId/business-finance/month-closes/:month/reopen                        reopen it ({ reason })
 *   POST /companies/:companyId/business-finance/month-closes/:month/reminders/:recurringKey/dismiss   "Girildi say" ({})
 *
 * Order of checks (§5.3): the path's month (400 `invalid_query` before any read) and recurring key (a malformed one is an
 * unknown key: 404), company access and role (`loadFinanceRequestContext`, `requireOwner`: agents 403
 * `business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`), then the strict body (400
 * `invalid_body` with `details.issues`, phase-3 integration decision 6: every refusal here carries a code), then the
 * service's 404/409/422 codes from `BUSINESS_FINANCE_ERROR_CODES`. Owner routes work while
 * the module is off, like the other owner routes. Every response is `Cache-Control: no-store` with money in the canonical
 * form (`businessFinanceMoneyResponses`). Activity rows (`month_closed`, `month_reopened`, `reminder_dismissed`) carry the
 * month, counts and a category only (H11). The router is mounted by the integration step, which also registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { businessMonthReopenSchema, businessMonthSchema, type BusinessMonth, type BusinessMonthClose } from "@paperclipai/shared";
import { financeError, loadFinanceRequestContext, parseFinanceBody, requireOwner } from "../services/business-finance/access.js";
import {
  closeBusinessMonth,
  dismissBusinessMonthReminder,
  getBusinessMonthClose,
  reopenBusinessMonth,
} from "../services/business-finance/month-close.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";

export interface BusinessFinanceMonthCloseRoutesOptions {
  /** Tests fix the clock; the current month, `asOfDay` and the readiness are computed from it. */
  now?: () => Date;
}

/** The close and the dismissal take no field: `{}` or no body; anything else is a 400 `invalid_body`. */
const emptyBodySchema = z.object({}).strict();

/** `<category>:<vendor slug>` (`businessRecurringKey`), or `<category>:-` for a vendor that slugs to nothing. */
const RECURRING_KEY = /^[a-z_]{1,40}:(?:[a-z0-9]+(?:-[a-z0-9]+)*|-)$/;

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** The path's month; a malformed one answers 400 `invalid_query` before any read (§5.3 step 1). */
function monthParam(req: Request): BusinessMonth {
  const parsed = businessMonthSchema.safeParse(req.params.month);
  if (!parsed.success) {
    throw financeError("invalid_query", "Geçersiz ay", { issues: [{ path: "month", message: "Use a month as YYYY-MM" }] });
  }
  return parsed.data;
}

/** The path's recurring key; a malformed one is a key the month does not expect (404 before any read). */
function recurringKeyParam(req: Request): string {
  const key = req.params.recurringKey;
  if (typeof key !== "string" || key.length > 120 || !RECURRING_KEY.test(key)) throw financeError("not_found", "Bu ayın faturaları arasında böyle bir kayıt yok");
  return key;
}

export function businessFinanceMonthCloseRoutes(db: Db, options: BusinessFinanceMonthCloseRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  router.use("/companies/:companyId/business-finance/month-closes", noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/month-closes/:month", async (req, res) => {
    const month = monthParam(req);
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const body: BusinessMonthClose = await getBusinessMonthClose(db, { companyId, settings, now: now() }, month);
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/month-closes/:month/close", async (req, res) => {
    const month = monthParam(req);
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    parseFinanceBody(emptyBodySchema, req.body);
    const body: BusinessMonthClose = await closeBusinessMonth(db, { companyId, settings, now: now(), userId: owner.userId, month });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/month-closes/:month/reopen", async (req, res) => {
    const month = monthParam(req);
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = parseFinanceBody(businessMonthReopenSchema, req.body);
    const body: BusinessMonthClose = await reopenBusinessMonth(db, { companyId, settings, now: now(), userId: owner.userId, month, reason: parsed.reason });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/month-closes/:month/reminders/:recurringKey/dismiss", async (req, res) => {
    const month = monthParam(req);
    const recurringKey = recurringKeyParam(req);
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    parseFinanceBody(emptyBodySchema, req.body);
    const body: BusinessMonthClose = await dismissBusinessMonthReminder(db, { companyId, settings, now: now(), userId: owner.userId, month, recurringKey });
    res.json(body);
  });

  return router;
}
