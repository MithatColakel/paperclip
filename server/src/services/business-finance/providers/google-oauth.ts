/**
 * Fork (finance) AdMob (doc/business-finance.md §8.10.2): Finance's own Google OAuth, apart from the tool-access OAuth
 * (whose connections reach agents). The owner's own Google Cloud web client signs in once; Finance keeps only
 * `{"v":1,"clientId","clientSecret","refreshToken"}` in the company vault (through `connectBusinessSource`) and asks for a
 * short-lived access token on every claim and "Dene". Access tokens are never stored.
 *
 * Google facts (G1, G5 of the design note): the authorization endpoint takes `access_type=offline` and `prompt=consent`
 * (a refresh token comes on consent), PKCE S256 (documented for installed apps; Google accepts it for web clients too);
 * the token endpoint answers `invalid_grant` for an expired or revoked grant, and users may untick a scope.
 *
 * Hygiene (H3): the client secret, the code, the verifier and every token stay in local variables; errors carry a mapped
 * code only and nothing here logs.
 */
import {
  BUSINESS_ADMOB_OAUTH_SCOPE,
  BUSINESS_GOOGLE_CLIENT_ID_PATTERN,
} from "@paperclipai/shared";
import type { BusinessPullFetcher } from "../pull-schedule.js";
import {
  ProviderShapeError,
  discardBody,
  isRecord,
  jsonFieldNames,
  providerFailure,
  providerRequest,
  providerRetryAfterMs,
  readErrorJson,
  readJsonBody,
  type ProviderCallContext,
} from "./provider-http.js";

export const GOOGLE_AUTHORIZATION_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKEN_TIMEOUT_MS = 30_000;
const TOKEN_MAX_BYTES = 64_000;
const MAX_SECRET_LENGTH = 200;
const MAX_REFRESH_TOKEN_LENGTH = 2048;
/** An access token is refreshed this long before Google says it expires. */
const ACCESS_TOKEN_MARGIN_MS = 60_000;

/** What an AdMob source keeps in the vault (`credentials.value` of `connect`, `v: 1`). */
export interface AdmobCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

function usableSecret(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && /^\S+$/.test(value);
}

/** The vault value of an AdMob source, or null when it is not `{"v":1,"clientId","clientSecret","refreshToken"}`. */
export function parseAdmobCredentials(value: string): AdmobCredentials | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== 1) return null;
  const { clientId, clientSecret, refreshToken } = parsed;
  if (typeof clientId !== "string" || !BUSINESS_GOOGLE_CLIENT_ID_PATTERN.test(clientId)) return null;
  if (!usableSecret(clientSecret, MAX_SECRET_LENGTH) || !usableSecret(refreshToken, MAX_REFRESH_TOKEN_LENGTH)) return null;
  const extra = Object.keys(parsed).filter((key) => !["v", "clientId", "clientSecret", "refreshToken"].includes(key));
  return extra.length === 0 ? { clientId, clientSecret, refreshToken } : null;
}

/** The vault value written after the owner's consent (never logged; `connectBusinessSource` stores it). */
export function admobCredentialsValue(credentials: AdmobCredentials): string {
  return JSON.stringify({ v: 1, clientId: credentials.clientId, clientSecret: credentials.clientSecret, refreshToken: credentials.refreshToken });
}

/** Google's sign-in page for the owner's client: the AdMob report scope only, offline, consent, PKCE S256. */
export function googleAuthorizationUrl(input: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: BUSINESS_ADMOB_OAUTH_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${GOOGLE_AUTHORIZATION_URL}?${params.toString()}`;
}

async function postToken(ctx: ProviderCallContext, form: Record<string, string>): Promise<Response> {
  return providerRequest(
    ctx,
    GOOGLE_TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
    },
    TOKEN_TIMEOUT_MS,
  );
}

/** Google's error id of a refused token request (`invalid_grant`, `invalid_client`, …), or null. */
async function tokenErrorId(response: Response, signal: AbortSignal): Promise<string | null> {
  const body = await readErrorJson(response, signal);
  return isRecord(body) && typeof body.error === "string" ? body.error : null;
}

/** The granted scopes of a token answer (`scope` is space-separated). */
function grantedScopes(body: Record<string, unknown>): string[] {
  return typeof body.scope === "string" ? body.scope.split(/\s+/).filter((scope) => scope.length > 0) : [];
}

export type GoogleCodeExchangeResult =
  | { ok: true; refreshToken: string | null; scopes: string[] }
  | { ok: false; reason: "exchange_failed" };

/**
 * The callback's code exchange (authorization code + PKCE verifier). Only the refresh token and the granted scopes are
 * kept; the access token of the answer is dropped. Any refusal or odd answer is `exchange_failed`.
 */
export async function exchangeGoogleCode(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  fetcher?: BusinessPullFetcher;
  signal?: AbortSignal;
  now?: () => Date;
}): Promise<GoogleCodeExchangeResult> {
  const ctx: ProviderCallContext = {
    signal: input.signal ?? new AbortController().signal,
    fetcher: input.fetcher ?? fetch,
    now: input.now ?? (() => new Date()),
  };
  let response: Response;
  try {
    response = await postToken(ctx, {
      grant_type: "authorization_code",
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    });
  } catch {
    return { ok: false, reason: "exchange_failed" };
  }
  if (response.status !== 200) {
    await discardBody(response);
    return { ok: false, reason: "exchange_failed" };
  }
  let body: unknown;
  try {
    body = await readJsonBody(response, TOKEN_MAX_BYTES, ctx.signal);
  } catch {
    return { ok: false, reason: "exchange_failed" };
  }
  if (!isRecord(body) || typeof body.access_token !== "string") return { ok: false, reason: "exchange_failed" };
  const refreshToken = usableSecret(body.refresh_token, MAX_REFRESH_TOKEN_LENGTH) ? body.refresh_token : null;
  return { ok: true, refreshToken, scopes: grantedScopes(body) };
}

/** A short-lived access token, kept for one claim or one "Dene" only. */
export interface GoogleAccessToken {
  accessToken: string;
  expiresAtMs: number;
}

/**
 * A new access token from the stored refresh token. `invalid_grant` (expired, revoked, or a "Testing" consent screen's
 * 7-day token), `invalid_client` and 401 are a permanent `auth_rejected` ("Google'a yeniden bağlan"); 429 is
 * `rate_limited`; another 400 is `bad_request`; 5xx, network and timeouts are `provider_unavailable`; an answer without
 * an access token or without the AdMob report scope is `auth_rejected` (the owner consents again, scope ticked).
 */
export async function refreshGoogleAccessToken(ctx: ProviderCallContext, credentials: AdmobCredentials): Promise<GoogleAccessToken> {
  const response = await postToken(ctx, {
    grant_type: "refresh_token",
    refresh_token: credentials.refreshToken,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
  });
  if (response.status !== 200) {
    const status = response.status;
    if (status >= 500) {
      await discardBody(response);
      throw providerFailure("provider_unavailable");
    }
    if (status === 429) {
      const retryAfterMs = providerRetryAfterMs(response, ctx.now());
      await discardBody(response);
      throw providerFailure("rate_limited", retryAfterMs === undefined ? {} : { retryAfterMs });
    }
    const error = await tokenErrorId(response, ctx.signal);
    if (status === 401 || status === 403 || error === "invalid_grant" || error === "invalid_client" || error === "unauthorized_client") {
      throw providerFailure("auth_rejected");
    }
    throw providerFailure(status === 400 ? "bad_request" : "response_shape");
  }
  const body = await readJsonBody(response, TOKEN_MAX_BYTES, ctx.signal);
  // An answer of another shape names only its field names (never a value: a token answer carries secrets).
  if (!isRecord(body) || !usableSecret(body.access_token, 4096)) throw new ProviderShapeError("token", jsonFieldNames(body));
  const scopes = grantedScopes(body);
  if (scopes.length > 0 && !scopes.includes(BUSINESS_ADMOB_OAUTH_SCOPE)) throw providerFailure("auth_rejected");
  const expiresIn = typeof body.expires_in === "number" && Number.isFinite(body.expires_in) && body.expires_in > 0 ? body.expires_in : 3600;
  return { accessToken: body.access_token, expiresAtMs: ctx.now().getTime() + expiresIn * 1000 - ACCESS_TOKEN_MARGIN_MS };
}
