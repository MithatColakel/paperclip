/**
 * Fork (finance): device setup routes, phase 1a (doc/business-finance.md §6.2.6, §7.4, §9.3).
 *
 *   GET  /companies/:companyId/business-finance/sources/:sourceId/device-candidates  owner: pinned agent × environment pairs
 *   POST /companies/:companyId/business-finance/sources/:sourceId/device-setup       owner: "Bu cihazda başlat" (201)
 *   GET  /companies/:companyId/business-finance/sources/:sourceId/setup              owner: the source and its displayed setup
 *   POST /companies/:companyId/business-finance/device-setups/:setupId/report        the setup agent's run: the kit's report
 *   POST /companies/:companyId/business-finance/device-setups/:setupId/provider-done owner: "Yaptım"
 *   POST /companies/:companyId/business-finance/device-setups/:setupId/recheck       owner: "Tekrar kontrol et"
 *   POST /companies/:companyId/business-finance/device-setups/:setupId/cancel        owner: "Kurulumu iptal et"
 *
 * Mounted under `/api` after `actorMiddleware`, like `businessFinanceRoutes`. Owner routes follow §5.3: path ids (404
 * before any read), company access and the owner check, the strict body, company-scoped rows, then 409/422 codes.
 * They work while the module is off (Kurulum). The report route accepts only the bound run (`assertBoundSetupRun`):
 * any other caller, and any caller naming a missing or another company's setup, gets the same 403
 * `setup_agent_required`. The setup read shows `displayedDeviceSetup` (the open setup, else the one holding the live
 * key, else the newest). Every response is `Cache-Control: no-store`.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessDeviceSetupStartSchema,
  businessFinanceEmptyBodySchema,
  type BusinessDeviceCandidatesResponse,
  type BusinessDeviceSetupView,
  type BusinessSourceSetupResponse,
} from "@paperclipai/shared";
import { heartbeatService } from "../services/heartbeat.js";
import type { IssueAssignmentWakeupDeps } from "../services/issue-assignment-wakeup.js";
import type { PluginWorkerManager } from "../services/plugin-worker-manager.js";
import {
  financeCompanyIdParam,
  financeError,
  financeIdParam,
  loadFinanceRequestContext,
  requireOwner,
  type BusinessFinanceSettingsRow,
} from "../services/business-finance/access.js";
import { reportDeviceSetup } from "../services/business-finance/device-report.js";
import { buildDeviceSetupView, displayedDeviceSetup, listDeviceCandidates } from "../services/business-finance/device-setup-view.js";
import {
  cancelDeviceSetup,
  confirmDeviceProviderDone,
  requestDeviceRecheck,
  startDeviceSetup,
  type BusinessDeviceSetupRow,
} from "../services/business-finance/device-setup.js";
import { businessFinanceMoneyResponses } from "../services/business-finance/response-money.js";
import { currentFinanceMonth } from "../services/business-finance/settings.js";
import { buildSourceView } from "../services/business-finance/source-views.js";
import { loadBusinessSource, type FinanceDbExecutor } from "../services/business-finance/sources.js";
import { resolveBaseUrl } from "./access.js";

export interface BusinessFinanceDeviceSetupRoutesOptions {
  /** The setup agent is woken through a heartbeat built with the app's plugin workers (a Mac Fleet run needs them). */
  pluginWorkerManager?: PluginWorkerManager;
  /** Tests replace the wake call. */
  heartbeat?: IssueAssignmentWakeupDeps;
  /** The server's public URL handed to the kit in the report answer (§9.3). */
  authPublicBaseUrl?: string;
  /** Tests fix the clock. */
  now?: () => Date;
}

function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

export function businessFinanceDeviceSetupRoutes(db: Db, options: BusinessFinanceDeviceSetupRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());
  let heartbeat: IssueAssignmentWakeupDeps | null = options.heartbeat ?? null;
  const wakeups = (): IssueAssignmentWakeupDeps => {
    heartbeat ??= heartbeatService(db, { pluginWorkerManager: options.pluginWorkerManager });
    return heartbeat;
  };

  router.use(
    ["/companies/:companyId/business-finance/sources/:sourceId/device-candidates",
      "/companies/:companyId/business-finance/sources/:sourceId/device-setup",
      "/companies/:companyId/business-finance/sources/:sourceId/setup",
      "/companies/:companyId/business-finance/device-setups/:setupId"],
    noStore,
    // Phase-2 integration, decision 1: money fields leave canonical whatever the mount order (§3.1).
    businessFinanceMoneyResponses,
  );

  async function setupView(
    executor: FinanceDbExecutor,
    companyId: string,
    setup: BusinessDeviceSetupRow,
    settings: BusinessFinanceSettingsRow | null,
    at: Date,
  ): Promise<BusinessDeviceSetupView> {
    const source = await loadBusinessSource(executor, companyId, setup.sourceId, { includeArchived: true });
    return buildDeviceSetupView(executor, companyId, setup, { now: at, settings, sourceKey: source.key });
  }

  router.get("/companies/:companyId/business-finance/sources/:sourceId/device-candidates", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const source = await loadBusinessSource(db, companyId, sourceId);
    if (source.mode !== "device_push") throw financeError("source_wrong_mode", "Bu kaynak cihazda kurulmaz", { mode: source.mode });
    const body: BusinessDeviceCandidatesResponse = await listDeviceCandidates(db, { companyId, source, now: now() });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/device-setup", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessDeviceSetupStartSchema.parse(req.body ?? {});
    const at = now();
    const setup = await startDeviceSetup(db, { companyId, sourceId, ownerUserId: owner.userId, body: parsed, now: at, heartbeat: wakeups() });
    res.status(201).json(await setupView(db, companyId, setup, settings, at));
  });

  router.get("/companies/:companyId/business-finance/sources/:sourceId/setup", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const at = now();
    const source = await loadBusinessSource(db, companyId, sourceId);
    if (source.mode !== "device_push") throw financeError("source_wrong_mode", "Bu kaynak cihazda kurulmaz", { mode: source.mode });
    const shown = await displayedDeviceSetup(db, companyId, source.id, at);
    const body: BusinessSourceSetupResponse = {
      source: await buildSourceView(db, companyId, source, { settings, month: currentFinanceMonth(settings, at), now: at }),
      setup: shown ? await buildDeviceSetupView(db, companyId, shown, { now: at, settings, sourceKey: source.key }) : null,
    };
    res.json(body);
  });

  // The kit's report through the agent's run identity (§7.4.3); the caller is checked before the setup is read, and
  // company access is part of the bound-run proof.
  router.post("/companies/:companyId/business-finance/device-setups/:setupId/report", async (req, res) => {
    const companyId = financeCompanyIdParam(req);
    const setupId = financeIdParam(req, "setupId", "Kurulum bulunamadı");
    const body = await reportDeviceSetup(db, req, {
      companyId,
      setupId,
      body: req.body ?? {},
      now: now(),
      publicBaseUrl: resolveBaseUrl(req, options.authPublicBaseUrl),
    });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/device-setups/:setupId/provider-done", async (req, res) => {
    const setupId = financeIdParam(req, "setupId", "Kurulum bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const setup = await confirmDeviceProviderDone(db, { companyId, setupId, ownerUserId: owner.userId, now: at });
    res.json(await setupView(db, companyId, setup, settings, at));
  });

  router.post("/companies/:companyId/business-finance/device-setups/:setupId/recheck", async (req, res) => {
    const setupId = financeIdParam(req, "setupId", "Kurulum bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const setup = await requestDeviceRecheck(db, { companyId, setupId, ownerUserId: owner.userId, now: at, heartbeat: wakeups() });
    res.json(await setupView(db, companyId, setup, settings, at));
  });

  router.post("/companies/:companyId/business-finance/device-setups/:setupId/cancel", async (req, res) => {
    const setupId = financeIdParam(req, "setupId", "Kurulum bulunamadı");
    const { companyId, settings, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    businessFinanceEmptyBodySchema.parse(req.body ?? {});
    const at = now();
    const setup = await cancelDeviceSetup(db, { companyId, setupId, ownerUserId: owner.userId, now: at });
    res.json(await setupView(db, companyId, setup, settings, at));
  });

  return router;
}
