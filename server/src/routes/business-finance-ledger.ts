/**
 * Fork (finance): the ledger and exchange-rate routes of phase 1b (doc/business-finance.md §6.3.2, §6.3.3). Owner only.
 *
 *   GET  /companies/:companyId/business-finance/entries                 Kayıtlar: filters, paging and totals; the
 *                                                                       virtual daily AI-cost rows from cost_events;
 *                                                                       `format=csv` exports the filter (text/csv)
 *   GET  /companies/:companyId/business-finance/entries/:entryId        one entry: history, replacement chain, links
 *   POST /companies/:companyId/business-finance/entries                 a manual expense or income row (201)
 *   POST /companies/:companyId/business-finance/entries/:entryId/void   void a row, with an optional replacement
 *   GET  /companies/:companyId/business-finance/fx-rates                the typed exchange rates
 *   PUT  /companies/:companyId/business-finance/fx-rates                store rates and recompute the rows they price
 *
 * Order of checks (§5.3): path ids (404 before any read), company access and role (`loadFinanceRequestContext`,
 * `requireOwner`: agents 403 `business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`),
 * then the query (400 `invalid_query`) or the strict body (400 Validation error), rows (company-scoped, 404), then
 * 409/422 with codes from `BUSINESS_FINANCE_ERROR_CODES`. Owner routes work while the module is off, like the other
 * owner routes. Every response is `Cache-Control: no-store`. Activity rows (`entry_created`, `entry_voided`,
 * `entries_exported`, `fx_rates_set`) carry ids and keys only, never amounts, vendors or names (H11). The router is
 * mounted by the integration step, which also registers OpenAPI.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { ZodTypeAny, z } from "zod";
import type { Db } from "@paperclipai/db";
import {
  businessEntriesQuerySchema,
  businessEntryCreateSchema,
  businessEntryVoidSchema,
  businessFxRatesQuerySchema,
  businessFxRatesSetSchema,
  type BusinessEntriesResponse,
  type BusinessEntryVoidResult,
  type BusinessFxRatesResponse,
  type BusinessFxRatesSetResult,
  type BusinessLedgerEntryDetail,
  type BusinessLedgerEntryView,
} from "@paperclipai/shared";
import { financeError, financeIdParam, loadFinanceRequestContext, requireOwner } from "../services/business-finance/access.js";
import { listBusinessFxRates, setBusinessFxRates } from "../services/business-finance/fx.js";
import {
  decodeEntriesCursor,
  exportBusinessEntries,
  getBusinessEntryDetail,
  listBusinessEntries,
} from "../services/business-finance/ledger.js";
import { createBusinessEntry, voidBusinessEntry } from "../services/business-finance/ledger-write.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";

export interface BusinessFinanceLedgerRoutesOptions {
  /** Tests fix the clock; months, `asOfDay` and the virtual AI-cost rows are computed from it. */
  now?: () => Date;
  /** Tests lower the CSV row cap (50,000 otherwise, §6.3.2). */
  csvRowLimit?: number;
  /** Tests lower the recompute cap of `PUT /fx-rates` (20,000 otherwise, §3.5). */
  fxRecomputeLimit?: number;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

/** A query string through its schema; a malformed one answers 400 `invalid_query` with the fields at fault. */
function parseQuery<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    throw financeError("invalid_query", "Geçersiz süzgeç", {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  return parsed.data;
}

export function businessFinanceLedgerRoutes(db: Db, options: BusinessFinanceLedgerRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());

  // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
  router.use(["/companies/:companyId/business-finance/entries", "/companies/:companyId/business-finance/fx-rates"], noStore, businessFinanceMoneyResponses);

  router.get("/companies/:companyId/business-finance/entries", async (req, res) => {
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const query = parseQuery(businessEntriesQuerySchema, req.query);
    const at = now();
    if (query.format === "csv") {
      const csv = await exportBusinessEntries(db, { companyId, userId: owner.userId, settings, query, now: at, rowLimit: options.csvRowLimit });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${csv.filename}"`);
      if (csv.truncated) res.setHeader("X-Paperclip-Truncated", "true");
      res.status(200).send(csv.body);
      return;
    }
    const cursor = query.cursor ? decodeEntriesCursor(query.cursor) : null;
    const body: BusinessEntriesResponse = await listBusinessEntries(db, { companyId, settings, query, cursor, now: at });
    res.json(body);
  });

  router.get("/companies/:companyId/business-finance/entries/:entryId", async (req, res) => {
    const entryId = financeIdParam(req, "entryId", "Kayıt bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const body: BusinessLedgerEntryDetail = await getBusinessEntryDetail(db, { companyId, entryId, settings, now: now() });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/entries", async (req, res) => {
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessEntryCreateSchema.parse(req.body ?? {});
    const body: BusinessLedgerEntryView = await createBusinessEntry(db, { companyId, userId: owner.userId, body: parsed, now: now() });
    res.status(201).json(body);
  });

  router.post("/companies/:companyId/business-finance/entries/:entryId/void", async (req, res) => {
    const entryId = financeIdParam(req, "entryId", "Kayıt bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessEntryVoidSchema.parse(req.body ?? {});
    const body: BusinessEntryVoidResult = await voidBusinessEntry(db, { companyId, userId: owner.userId, entryId, body: parsed, now: now() });
    res.json(body);
  });

  router.get("/companies/:companyId/business-finance/fx-rates", async (req, res) => {
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const query = parseQuery(businessFxRatesQuerySchema, req.query);
    const body: BusinessFxRatesResponse = await listBusinessFxRates(db, companyId, query);
    res.json(body);
  });

  router.put("/companies/:companyId/business-finance/fx-rates", async (req, res) => {
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessFxRatesSetSchema.parse(req.body ?? {});
    const body: BusinessFxRatesSetResult = await setBusinessFxRates(db, {
      companyId,
      userId: owner.userId,
      body: parsed,
      now: now(),
      recomputeLimit: options.fxRecomputeLimit,
    });
    res.json(body);
  });

  return router;
}
