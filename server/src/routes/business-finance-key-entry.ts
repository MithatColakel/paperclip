/**
 * Fork (finance): key entry and the source actions of phase 1a (doc/business-finance.md §6.2.5, §7.3, §7.5, §8.6).
 *
 *   GET  /companies/:companyId/business-finance/sources/:sourceId/secret-options  owner: vault secrets that may be
 *                                                                               picked (never a value)
 *   POST /companies/:companyId/business-finance/sources/:sourceId/connect         owner: save a key or pick a vault
 *                                                                               secret (secret-sensitive route)
 *   POST /companies/:companyId/business-finance/sources/:sourceId/test            owner: "Dene" (secret-sensitive; 5
 *                                                                               per minute per source, 1 for an
 *                                                                               AppsFlyer source, doc §8.9)
 *   POST /companies/:companyId/business-finance/sources/:sourceId/activate        owner: "Geçmişi doldur" (needs an active
 *                                                                               key and a passing "Dene" of its current
 *                                                                               version)
 *   POST /companies/:companyId/business-finance/sources/:sourceId/pull-now        owner: pull at once
 *   POST /companies/:companyId/business-finance/sources/:sourceId/disconnect      owner: server pull or device
 *   POST /companies/:companyId/business-finance/sources/:sourceId/resend          owner: "Şu günden yeniden çek"
 *
 * Order of checks (§5.3): path ids (404 before any read), company access and role (`loadFinanceRequestContext`,
 * `requireOwner`: agents 403 `business_finance_agent_forbidden`, other people 403 `business_finance_owner_required`), the
 * strict body (400), the source (company-scoped, 404), then 409/422 with codes from `BUSINESS_FINANCE_ERROR_CODES`.
 * Owner routes work while the module is off, like the other owner routes. Every response is `Cache-Control: no-store`.
 * No response carries a key value or a raw secret row. The router is mounted by the integration step (with
 * `businessFinanceRoutes`), which also registers OpenAPI and adds `connect`/`test` to the secret-sensitive paths.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  BUSINESS_APPSFLYER_TESTS_PER_MINUTE,
  businessFinanceEmptyBodySchema,
  businessSourceActivateSchema,
  businessSourceConnectSchema,
  businessSourceDisconnectSchema,
  businessSourceResendSchema,
  type BusinessSecretOptionsResponse,
  type BusinessSourceTestResult,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { HttpError } from "../errors.js";
import {
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireOwner,
  type BusinessFinanceSettingsRow,
} from "../services/business-finance/access.js";
import type { AdaptyRequestSpacer } from "../services/business-finance/providers/adapty.js";
import type { BusinessPullFetcher } from "../services/business-finance/pull-schedule.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";
import {
  activateBusinessSource,
  connectBusinessSource,
  createBusinessSourceTestLimiter,
  archiveBusinessSource,
  disconnectBusinessSource,
  loadTestableSource,
  requestBusinessSourcePull,
  requestBusinessSourceResend,
  testBusinessSource,
  type BusinessSourceTestLimiter,
} from "../services/business-finance/source-actions.js";
import { listBusinessSecretOptions } from "../services/business-finance/source-credentials.js";
import { buildSourceView } from "../services/business-finance/source-views.js";
import { loadBusinessSource, type BusinessDataSourceRow } from "../services/business-finance/sources.js";

export interface BusinessFinanceKeyEntryRoutesOptions {
  /** Tests fix the clock; deadlines, days and the "Dene" limit use it. */
  now?: () => Date;
  /** Provider `fetch` for "Dene" (tests inject a fake; production uses the global `fetch`). */
  fetcher?: BusinessPullFetcher;
  /** Adapty request spacing for "Dene" (tests pass a zero spacer; production shares the process spacer). */
  adaptySpacer?: AdaptyRequestSpacer;
  /** The in-memory "Dene" limit; one per router (one per process in production). */
  testLimiter?: BusinessSourceTestLimiter;
  /** Fork (finance) AppsFlyer (doc §8.9): its own limit, one test a minute per source (its one-day report's bucket). */
  appsflyerTestLimiter?: BusinessSourceTestLimiter;
}

/** Every finance response, errors included, is private and never cached (§6.1). */
function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

export function businessFinanceKeyEntryRoutes(db: Db, options: BusinessFinanceKeyEntryRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());
  const testLimiter = options.testLimiter ?? createBusinessSourceTestLimiter();
  const appsflyerTestLimiter = options.appsflyerTestLimiter ?? createBusinessSourceTestLimiter(BUSINESS_APPSFLYER_TESTS_PER_MINUTE);

  // Phase-2 integration, decision 1: money fields ("Dene" amounts) leave canonical whatever the mount order (§3.1).
  router.use("/companies/:companyId/business-finance/sources/:sourceId", noStore, businessFinanceMoneyResponses);

  async function sourceView(companyId: string, settings: BusinessFinanceSettingsRow | null, row: BusinessDataSourceRow, at: Date) {
    const view: BusinessSourceView = await buildSourceView(db, companyId, row, { settings, month: currentFinanceMonth(settings, at), now: at });
    return view;
  }

  router.get("/companies/:companyId/business-finance/sources/:sourceId/secret-options", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const source = await loadBusinessSource(db, companyId, sourceId);
    if (source.mode !== "server_pull") {
      throw financeError("source_wrong_mode", "Kasadan anahtar yalnız Paperclip'in kendisinin çektiği kaynaklara seçilir", { mode: source.mode });
    }
    const body: BusinessSecretOptionsResponse = { options: await listBusinessSecretOptions(db, companyId, source.id, source.service) };
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/connect", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessSourceConnectSchema.parse(req.body ?? {});
    const at = now();
    const { row } = await connectBusinessSource(db, { companyId, sourceId, userId: owner.userId, body: parsed, settings, now: at });
    res.json(await sourceView(companyId, settings, row, at));
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/test", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const source = await loadTestableSource(db, companyId, sourceId);
    const appsflyer = source.service === "appsflyer";
    const allowed = (appsflyer ? appsflyerTestLimiter : testLimiter).take(source.id, at);
    if (!allowed.ok) {
      res.setHeader("Retry-After", String(allowed.retryAfterSeconds));
      // No `code`: the UI shows its own "too many tries" text for a bare 429 (a source code would blame the provider).
      throw new HttpError(429, `Bir dakikada en çok ${appsflyer ? BUSINESS_APPSFLYER_TESTS_PER_MINUTE : 5} deneme yapılabilir; biraz bekleyip yeniden deneyin`, {
        retryAfterSeconds: allowed.retryAfterSeconds,
      });
    }
    const { result } = await testBusinessSource(db, {
      companyId,
      source,
      userId: owner.userId,
      settings,
      now: at,
      fetcher: options.fetcher,
      spacer: options.adaptySpacer,
    });
    const body: BusinessSourceTestResult = result;
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/activate", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessSourceActivateSchema.parse(req.body ?? {});
    const at = now();
    const row = await activateBusinessSource(db, { companyId, sourceId, userId: owner.userId, settings, backfill: parsed.backfill, now: at });
    res.json(await sourceView(companyId, settings, row, at));
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/pull-now", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const row = await requestBusinessSourcePull(db, { companyId, sourceId, userId: owner.userId, now: at });
    res.json(await sourceView(companyId, settings, row, at));
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/disconnect", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessSourceDisconnectSchema.parse(req.body ?? {});
    const at = now();
    const row = await disconnectBusinessSource(db, {
      companyId,
      sourceId,
      userId: owner.userId,
      reason: parsed.reason,
      settings,
      now: at,
    });
    res.json(await sourceView(companyId, settings, row, at));
  });

  // Fork (owner 2026-12-03): "Kaynağı kaldır" — a source that takes no data leaves Kaynaklar; its rows stay.
  router.post("/companies/:companyId/business-finance/sources/:sourceId/archive", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    await archiveBusinessSource(db, { companyId, sourceId, userId: owner.userId, now: now() });
    res.status(204).end();
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/resend", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessSourceResendSchema.parse(req.body ?? {});
    const at = now();
    const row = await requestBusinessSourceResend(db, { companyId, sourceId, userId: owner.userId, settings, from: parsed.from, now: at });
    res.json(await sourceView(companyId, settings, row, at));
  });

  return router;
}
