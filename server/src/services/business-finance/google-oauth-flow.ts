/**
 * Fork (finance) AdMob (doc/business-finance.md §8.10.2): "Google'a bağlan", Finance's own Google OAuth for an AdMob
 * source. Not the tool-access OAuth (`services/tool-access/oauth/`): its states belong to tool connections, which reach
 * agents (H3), and Finance keys are owner-only and never bound to an agent.
 *
 * - `startBusinessGoogleOauth` (owner, `POST /sources/:id/oauth/google/start`): an AdMob server-pull source and an https
 *   public address (else 409 `oauth_public_url_missing`; the owner can paste the credentials JSON through `connect`
 *   instead). The pending sign-in (company, source, user, the owner's client id and secret, the PKCE verifier, the
 *   redirect URI) is kept in this process's memory under the SHA-256 of a random state, for 10 minutes, once; the
 *   answer is Google's sign-in URL (scope `admob.report`, `access_type=offline`, `prompt=consent`, S256).
 * - `finishBusinessGoogleOauth` (the callback, `GET /api/business-finance/oauth/google/callback`): takes the state once,
 *   needs the same user to still own the company, exchanges the code, refuses an answer without a refresh token or
 *   without the AdMob report scope, and saves `{"v":1,"clientId","clientSecret","refreshToken"}` through
 *   `connectBusinessSource` (the vault, the binding, `business_finance.source_key_saved`). Access tokens are dropped.
 *   It answers where the browser goes next: the source's key page with `?google=<result>`.
 *
 * Risks the design names: a restart forgets pending sign-ins (the owner presses the button again), and two server
 * processes would not share them (the fork runs one). No timer: expired entries are dropped when the store is used.
 */
import { eq } from "drizzle-orm";
import type { Request } from "express";
import { companies, type Db } from "@paperclipai/db";
import {
  BUSINESS_ADMOB_OAUTH_SCOPE,
  BUSINESS_GOOGLE_OAUTH_STATE_TTL_MS,
  type BusinessGoogleOauthInfo,
  type BusinessGoogleOauthResult,
  type BusinessGoogleOauthStartBody,
  type BusinessGoogleOauthStartResult,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { base64UrlSha256, randomOauthToken } from "../tool-access/oauth/authorization-constraints.js";
import { financeError, loadFinanceSettings, resolveFinanceViewer } from "./access.js";
import { admobCredentialsValue, exchangeGoogleCode, googleAuthorizationUrl } from "./providers/google-oauth.js";
import type { BusinessPullFetcher } from "./pull-schedule.js";
import { connectBusinessSource } from "./source-actions.js";
import { loadBusinessSource, type BusinessDataSourceRow } from "./sources.js";

/** The callback's path under the public address (the owner's Google web client lists exactly this redirect URI). */
export const BUSINESS_GOOGLE_OAUTH_CALLBACK_PATH = "/api/business-finance/oauth/google/callback";
/** Pending sign-ins kept at most (the oldest goes first); one owner needs one at a time. */
const MAX_PENDING = 200;
/**
 * Pending sign-ins one person may hold (their oldest goes first), so no one can push other companies' sign-ins out of
 * the shared store by pressing start again and again.
 */
const MAX_PENDING_PER_USER = 3;

interface PendingGoogleSignIn {
  companyId: string;
  sourceId: string;
  userId: string;
  clientId: string;
  clientSecret: string;
  codeVerifier: string;
  redirectUri: string;
  expiresAtMs: number;
}

/** In-memory, single-use pending sign-ins, keyed by the SHA-256 of their state (the state itself is never kept). */
export function createGoogleOauthStateStore(ttlMs = BUSINESS_GOOGLE_OAUTH_STATE_TTL_MS) {
  const pending = new Map<string, PendingGoogleSignIn>();
  // Expired entries (each holds a client secret) go whenever the store is used.
  const dropExpired = (nowMs: number) => {
    for (const [key, entry] of pending) if (entry.expiresAtMs <= nowMs) pending.delete(key);
  };
  return {
    ttlMs,
    put(state: string, entry: Omit<PendingGoogleSignIn, "expiresAtMs">, nowMs: number): number {
      dropExpired(nowMs);
      const own = [...pending].filter(([, held]) => held.userId === entry.userId).map(([key]) => key);
      for (const key of own.slice(0, Math.max(0, own.length - MAX_PENDING_PER_USER + 1))) pending.delete(key);
      while (pending.size >= MAX_PENDING) {
        const oldest = pending.keys().next().value;
        if (oldest === undefined) break;
        pending.delete(oldest);
      }
      const expiresAtMs = nowMs + ttlMs;
      pending.set(base64UrlSha256(state), { ...entry, expiresAtMs });
      return expiresAtMs;
    },
    /** The pending sign-in of `state`, removed whatever happens next (single use); null when unknown or expired. */
    take(state: string, nowMs: number): PendingGoogleSignIn | null {
      dropExpired(nowMs);
      const key = base64UrlSha256(state);
      const entry = pending.get(key) ?? null;
      pending.delete(key);
      if (!entry || entry.expiresAtMs <= nowMs) return null;
      return entry;
    },
    size(): number {
      return pending.size;
    },
  };
}
export type GoogleOauthStateStore = ReturnType<typeof createGoogleOauthStateStore>;

/**
 * The redirect URI of this server, or null without an https public address. The public address comes from the
 * instance's configuration only (`resolveBaseUrl`'s runtime origin, then `authPublicBaseUrl`), never from request
 * headers, so a forged `Host` cannot choose where Google sends the code.
 */
export function businessGoogleRedirectUri(publicBaseUrl: string | null | undefined): string | null {
  if (!publicBaseUrl) return null;
  let url: URL;
  try {
    url = new URL(publicBaseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}${BUSINESS_GOOGLE_OAUTH_CALLBACK_PATH}`;
}

function assertAdmobSource(source: BusinessDataSourceRow): void {
  if (source.mode !== "server_pull" || source.service !== "admob") {
    throw financeError("source_wrong_mode", "Google'a bağlanma yalnız AdMob kaynaklarında var", { mode: source.mode });
  }
}

/** `GET /sources/:id/oauth/google`: the redirect URI to list in the owner's Google web client, or why there is none. */
export async function businessGoogleOauthInfo(
  db: Db,
  input: { companyId: string; sourceId: string; publicBaseUrl: string | null },
): Promise<BusinessGoogleOauthInfo> {
  assertAdmobSource(await loadBusinessSource(db, input.companyId, input.sourceId));
  const redirectUri = businessGoogleRedirectUri(input.publicBaseUrl);
  return { available: redirectUri !== null, redirectUri, code: redirectUri === null ? "oauth_public_url_missing" : null, scope: BUSINESS_ADMOB_OAUTH_SCOPE };
}

/** `POST /sources/:id/oauth/google/start` (owner): keep the pending sign-in and answer Google's sign-in URL. */
export async function startBusinessGoogleOauth(
  db: Db,
  input: {
    companyId: string;
    sourceId: string;
    userId: string;
    body: BusinessGoogleOauthStartBody;
    publicBaseUrl: string | null;
    store: GoogleOauthStateStore;
    now: Date;
  },
): Promise<BusinessGoogleOauthStartResult> {
  assertAdmobSource(await loadBusinessSource(db, input.companyId, input.sourceId));
  const redirectUri = businessGoogleRedirectUri(input.publicBaseUrl);
  if (!redirectUri) {
    throw financeError(
      "oauth_public_url_missing",
      "Google'a bağlanmak için Paperclip'in https ile açılan bir adresi olmalı; adres yoksa bağlantı bilgisini (JSON) elle yapıştırın",
    );
  }
  const state = randomOauthToken();
  const codeVerifier = randomOauthToken(48);
  const expiresAtMs = input.store.put(state, {
    companyId: input.companyId,
    sourceId: input.sourceId,
    userId: input.userId,
    clientId: input.body.clientId,
    clientSecret: input.body.clientSecret,
    codeVerifier,
    redirectUri,
  }, input.now.getTime());
  return {
    authorizationUrl: googleAuthorizationUrl({ clientId: input.body.clientId, redirectUri, state, codeChallenge: base64UrlSha256(codeVerifier) }),
    redirectUri,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

function queryText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 ? value : null;
}

/** Where the browser goes: the source's key page with the result, or Kaynaklar when the sign-in is unknown. */
async function landing(db: Db, pending: PendingGoogleSignIn | null, result: BusinessGoogleOauthResult): Promise<string> {
  if (!pending) return `/finance/sources?google=${result}`;
  const [company] = await db.select({ issuePrefix: companies.issuePrefix }).from(companies).where(eq(companies.id, pending.companyId)).limit(1);
  const path = `/finance/sources/${encodeURIComponent(pending.sourceId)}/connect?google=${result}`;
  return company ? `/${company.issuePrefix}${path}` : path;
}

/** Whether the callback's caller is the user who started the sign-in and still owns the company. */
async function sameOwner(db: Db, req: Request, pending: PendingGoogleSignIn): Promise<boolean> {
  try {
    const settings = await loadFinanceSettings(db, pending.companyId);
    const viewer = await resolveFinanceViewer(db, req, pending.companyId, settings);
    return viewer.role === "owner" && viewer.userId === pending.userId;
  } catch {
    // No access to the company at all (signed out, or no longer a member).
    return false;
  }
}

/**
 * The callback: the result and where the browser goes. Never throws for a provider or a state problem; a database
 * error while saving reads `save_failed` and is logged with its error name only.
 */
export async function finishBusinessGoogleOauth(
  db: Db,
  req: Request,
  input: { store: GoogleOauthStateStore; now: Date; fetcher?: BusinessPullFetcher },
): Promise<{ result: BusinessGoogleOauthResult; location: string }> {
  const state = queryText(req.query.state);
  const pending = state ? input.store.take(state, input.now.getTime()) : null;
  const finish = async (result: BusinessGoogleOauthResult) => ({ result, location: await landing(db, pending, result) });
  if (!pending) return finish("state_invalid");
  if (!(await sameOwner(db, req, pending))) return finish("owner_required");
  if (queryText(req.query.error)) return finish("denied");
  const code = queryText(req.query.code);
  if (!code) return finish("exchange_failed");
  // The source must still be this company's AdMob source (it may have been archived meanwhile): checked before Google
  // mints a refresh token that would only be dropped.
  try {
    assertAdmobSource(await loadBusinessSource(db, pending.companyId, pending.sourceId));
  } catch {
    return finish("save_failed");
  }
  const exchanged = await exchangeGoogleCode({
    clientId: pending.clientId,
    clientSecret: pending.clientSecret,
    code,
    codeVerifier: pending.codeVerifier,
    redirectUri: pending.redirectUri,
    fetcher: input.fetcher,
    now: () => input.now,
  });
  if (!exchanged.ok) return finish("exchange_failed");
  if (!exchanged.refreshToken) return finish("refresh_token_missing");
  if (!exchanged.scopes.includes(BUSINESS_ADMOB_OAUTH_SCOPE)) return finish("scope_missing");
  try {
    const settings = await loadFinanceSettings(db, pending.companyId);
    await connectBusinessSource(db, {
      companyId: pending.companyId,
      sourceId: pending.sourceId,
      userId: pending.userId,
      body: {
        credentials: {
          value: admobCredentialsValue({ clientId: pending.clientId, clientSecret: pending.clientSecret, refreshToken: exchanged.refreshToken }),
        },
        expiresAt: null,
      },
      settings,
      now: input.now,
    });
  } catch (error) {
    logger.warn({ sourceId: pending.sourceId, err: error instanceof Error ? error.name : "unknown" }, "Finance Google sign-in could not save the AdMob key");
    return finish("save_failed");
  }
  return finish("connected");
}
