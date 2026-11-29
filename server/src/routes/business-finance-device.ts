/**
 * Fork (finance): the signed device routes (doc/business-finance.md §6.2.7, §9.4–§9.8).
 *
 *   POST /companies/:companyId/business-finance/device/check    pending or active key: the scope proof (§9.5)
 *   POST /companies/:companyId/business-finance/device/ingest   active key: a day batch (§9.6)
 *   POST /companies/:companyId/business-finance/device/rotate   active key: a new key (§9.7)
 *   GET  /companies/:companyId/business-finance/device/status   active key: schedule and resume day (§9.8)
 *
 * The device signature is the only credential: the router is mounted with `app.use("/api", …)` BEFORE
 * `actorMiddleware` (like `voiceWebhookRoutes`), so no Authorization header is ever interpreted and `local_trusted`
 * does not turn a device into the board. The global JSON parser runs before it and keeps the exact body bytes in
 * `req.rawBody` (`captureRawBody` in app.ts), which the signature covers. Company and source come from the key row;
 * a path company that differs is refused. Every response is `Cache-Control: no-store`.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessDeviceCheckSchema,
  businessDeviceIngestSchema,
  type BusinessDeviceCheckResponse,
  type BusinessDeviceIngestResponse,
  type BusinessDeviceRotateResponse,
  type BusinessDeviceStatusResponse,
} from "@paperclipai/shared";
import type { InviteRateLimiter } from "../services/invite-rate-limit.js";
import {
  businessDeviceAuthStore,
  createBusinessDeviceAuth,
  type BusinessDeviceAuthStore,
} from "../services/business-finance/device-auth.js";
import { deviceStatus, evaluateDeviceCheck, ingestDeviceBatch, rotateDeviceKey } from "../services/business-finance/device-channel.js";

export interface BusinessFinanceDeviceRoutesOptions {
  /** Tests fix the clock (timestamp window, expiry, resume day). */
  now?: () => Date;
  /** Tests pass their own limiters or key store. */
  ipLimiter?: InviteRateLimiter;
  keyLimiter?: InviteRateLimiter;
  store?: BusinessDeviceAuthStore;
}

const DEVICE_PATH = "/companies/:companyId/business-finance/device";

function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

export function businessFinanceDeviceRoutes(db: Db, options: BusinessFinanceDeviceRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());
  const auth = createBusinessDeviceAuth({
    store: options.store ?? businessDeviceAuthStore(db),
    now,
    ipLimiter: options.ipLimiter,
    keyLimiter: options.keyLimiter,
  });

  router.use([`${DEVICE_PATH}/check`, `${DEVICE_PATH}/ingest`, `${DEVICE_PATH}/rotate`, `${DEVICE_PATH}/status`], noStore);

  router.post(`${DEVICE_PATH}/check`, async (req, res) => {
    const verified = await auth.authenticate(req, res, "check");
    const body = businessDeviceCheckSchema.parse(req.body);
    const answer: BusinessDeviceCheckResponse = await evaluateDeviceCheck(db, { auth: verified, body, now: now() });
    res.json(answer);
  });

  router.post(`${DEVICE_PATH}/ingest`, async (req, res) => {
    const verified = await auth.authenticate(req, res, "ingest");
    const body = businessDeviceIngestSchema.parse(req.body);
    const answer: BusinessDeviceIngestResponse = await ingestDeviceBatch(db, { auth: verified, body, now: now() });
    res.json(answer);
  });

  router.post(`${DEVICE_PATH}/rotate`, async (req, res) => {
    const verified = await auth.authenticate(req, res, "rotate");
    const answer: BusinessDeviceRotateResponse = await rotateDeviceKey(db, { auth: verified, body: req.body, now: now() });
    res.json(answer);
  });

  router.get(`${DEVICE_PATH}/status`, async (req, res) => {
    const verified = await auth.authenticate(req, res, "status");
    const answer: BusinessDeviceStatusResponse = await deviceStatus(db, { auth: verified, now: now() });
    res.json(answer);
  });

  return router;
}
