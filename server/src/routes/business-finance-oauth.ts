/**
 * Fork (finance) AdMob (doc/business-finance.md §8.10.2): Finance's own Google sign-in for an AdMob source.
 *
 *   GET  /companies/:companyId/business-finance/sources/:sourceId/oauth/google         owner: the redirect URI the
 *                                                                                    owner's Google web client lists
 *   POST /companies/:companyId/business-finance/sources/:sourceId/oauth/google/start   owner: keep the pending sign-in
 *                                                                                    (10 minutes, once) and answer
 *                                                                                    Google's sign-in URL
 *   GET  /business-finance/oauth/google/callback                                      Google sends the owner's browser
 *                                                                                    here; it redirects to the source's
 *                                                                                    key page with `?google=<result>`
 *
 * Owner-only like every key-entry route (agents 403 `business_finance_agent_forbidden`, other people 403
 * `business_finance_owner_required`, before the body is read); no agent path exists. The callback checks the person
 * itself (the same user, still an owner) and answers only redirects. Every path is secret-sensitive for every method in
 * the HTTP log policy (the start body carries the client secret, the callback's query the code and the state), and every
 * response is `Cache-Control: no-store`; the callback's also `Referrer-Policy: no-referrer`. Mounted under `/api` after
 * `actorMiddleware`, right after the key-entry router. The pending sign-ins live in this router's memory (one process).
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  businessGoogleOauthStartSchema,
  type BusinessGoogleOauthInfo,
  type BusinessGoogleOauthStartResult,
} from "@paperclipai/shared";
import { isCrossSiteOAuthCallbackNavigation, oauthCallbackInterstitialHtml } from "../lib/oauth-browser-return.js";
import { runtimeCanonicalOrigin } from "../services/cloud-runtime-identity.js";
import { financeIdParam, loadFinanceRequestContext, requireOwner } from "../services/business-finance/access.js";
import {
  businessGoogleOauthInfo,
  createGoogleOauthStateStore,
  finishBusinessGoogleOauth,
  startBusinessGoogleOauth,
  type GoogleOauthStateStore,
} from "../services/business-finance/google-oauth-flow.js";
import type { BusinessPullFetcher } from "../services/business-finance/pull-schedule.js";
import { resolveBaseUrl } from "./access.js";

export interface BusinessFinanceOauthRoutesOptions {
  /** The instance's public address (`authPublicBaseUrl`); the redirect URI needs it to be https. */
  authPublicBaseUrl?: string;
  /** Tests fix the clock. */
  now?: () => Date;
  /** Google's token endpoint `fetch` (tests inject a fake; production uses the global `fetch`). */
  fetcher?: BusinessPullFetcher;
  /** The pending sign-ins; one per router (one per process in production). */
  store?: GoogleOauthStateStore;
}

function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

export function businessFinanceOauthRoutes(db: Db, options: BusinessFinanceOauthRoutesOptions = {}) {
  const router = Router();
  const now = options.now ?? (() => new Date());
  const store = options.store ?? createGoogleOauthStateStore();

  /** The configured public address only (`resolveBaseUrl` never falls back to request headers here). */
  function publicBaseUrl(req: Request): string | null {
    if (!runtimeCanonicalOrigin() && !options.authPublicBaseUrl) return null;
    return resolveBaseUrl(req, options.authPublicBaseUrl) || null;
  }

  router.use("/companies/:companyId/business-finance/sources/:sourceId/oauth", noStore);
  router.use("/business-finance/oauth", noStore);

  router.get("/companies/:companyId/business-finance/sources/:sourceId/oauth/google", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    requireOwner(viewer);
    const body: BusinessGoogleOauthInfo = await businessGoogleOauthInfo(db, { companyId, sourceId, publicBaseUrl: publicBaseUrl(req) });
    res.json(body);
  });

  router.post("/companies/:companyId/business-finance/sources/:sourceId/oauth/google/start", async (req, res) => {
    const sourceId = financeIdParam(req, "sourceId", "Kaynak bulunamadı");
    const { companyId, viewer } = await loadFinanceRequestContext(db, req);
    const owner = requireOwner(viewer);
    const parsed = businessGoogleOauthStartSchema.parse(req.body ?? {});
    const body: BusinessGoogleOauthStartResult = await startBusinessGoogleOauth(db, {
      companyId,
      sourceId,
      userId: owner.userId,
      body: parsed,
      publicBaseUrl: publicBaseUrl(req),
      store,
      now: now(),
    });
    res.json(body);
  });

  router.get("/business-finance/oauth/google/callback", async (req, res) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    // A cross-site navigation from Google's consent page gets a Paperclip page that repeats the request same-origin (the
    // repo's OAuth callback pattern, `oauth-browser-return.ts`); the state is not taken until that repeat.
    if (req.get("accept")?.includes("text/html") && isCrossSiteOAuthCallbackNavigation(req)) {
      res.type("html").send(oauthCallbackInterstitialHtml());
      return;
    }
    const { location } = await finishBusinessGoogleOauth(db, req, { store, now: now(), fetcher: options.fetcher });
    res.redirect(303, location);
  });

  return router;
}
