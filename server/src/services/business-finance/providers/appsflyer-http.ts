/**
 * Fork (finance) AppsFlyer (doc/business-finance.md §8.9): the transport of the AppsFlyer provider. The GET with the API
 * token, the report's redirect followed by hand, the bounded body read and the error classification. `appsflyer.ts`
 * holds the protocol (URLs, the CSV header, the app list) and re-exports what callers need.
 *
 * Hygiene (H3): the token travels only in the `Authorization` header of a request to AppsFlyer's API host. A redirect
 * is followed by hand, `https` only, to an allowlisted host, without the header, so the token never reaches the file
 * host. URLs (a redirect's carries a signature), headers and bodies are never logged, stored, returned or put in an
 * error: errors carry a mapped code only, and logs a code and a fixed reason token.
 *
 * Classification (facts D1, D7; the 403 and 429 cases are not documented, so they are read with care):
 * - 401 → `auth_rejected`; 403 → `rate_limited` when its body names a call limit (one puller saw a 403 for the quota,
 *   T3), else `auth_rejected`;
 * - 404 → `app_not_found` ("App ID wasn't found": a wrong id, a missing `id` prefix or a token of another account);
 * - 400 → `rate_limited` when its body names the call limit ("Your API call limit has been reached for the given report
 *   type"), else `bad_request`; 429 → `rate_limited`. A quota is retried after the next 00:00 UTC, when it resets (S7);
 * - 5xx, network errors and timeouts → `provider_unavailable`; any other answer → `response_shape`.
 */
import { logger } from "../../../middleware/logger.js";
import { BusinessPullError, businessPullFailure, type BusinessPullFetcher } from "../pull-schedule.js";

/** AppsFlyer's API host (Pull API and app list, facts D1, D9). */
export const APPSFLYER_API_ORIGIN = "https://hq1.appsflyer.com";
/**
 * Hosts a report redirect may lead to (fact D1: the answer is a redirect to a `text/csv` file; the host is not named
 * there). The first real "Dene" shows whether the file host is on this list: when it is not, the test answers
 * `response_shape` and the server log has the reason `redirect_host` (never the URL), and the list grows here.
 */
export const APPSFLYER_REDIRECT_HOST_SUFFIXES = ["appsflyer.com", "amazonaws.com", "cloudfront.net", "googleapis.com"] as const;
export const APPSFLYER_MAX_REDIRECTS = 3;
/** The report's CSV body is read up to this size; more is `response_too_large`. */
export const APPSFLYER_MAX_BODY_BYTES = 5_000_000;
/** The app list's JSON body cap. */
export const APPSFLYER_MAX_JSON_BYTES = 2_000_000;
/** An error body is read only this far, to tell a quota answer from another refusal (never logged or returned). */
const ERROR_BODY_BYTES = 16_000;
export const APPSFLYER_REQUEST_TIMEOUT_MS = 60_000;
const QUOTA_TEXT = /limit\s+has\s+been\s+reached|call\s+limit|quota/i;
const DAY_MS = 86_400_000;

export function appsflyerFailure(code: Parameters<typeof businessPullFailure>[0], extra?: { retryAfterMs?: number }): BusinessPullError {
  return new BusinessPullError(businessPullFailure(code, extra));
}

/** Milliseconds from `now` to the next 00:00 UTC, when AppsFlyer's daily quotas reset (fact S7). */
export function appsflyerQuotaResetMs(now: Date): number {
  const nowMs = now.getTime();
  return Math.floor(nowMs / DAY_MS) * DAY_MS + DAY_MS - nowMs;
}

/** Whether a redirect target may be fetched: `https`, an allowlisted host, no credentials in the URL. */
export function appsflyerRedirectAllowed(target: URL): boolean {
  if (target.protocol !== "https:" || target.username !== "" || target.password !== "") return false;
  const host = target.hostname.toLowerCase();
  return APPSFLYER_REDIRECT_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export interface AppsflyerCallContext {
  apiToken: string;
  signal: AbortSignal;
  fetcher: BusinessPullFetcher;
  now: () => Date;
  /** For the log line of a refused redirect (ids only). */
  sourceId?: string;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to release.
  }
}

/** The body as bytes, read up to `limit`; `null` when it is longer (the rest is not read). */
async function readBounded(response: Response, limit: number, signal: AbortSignal): Promise<Uint8Array | null> {
  const body = response.body;
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) return null;
      chunks.push(next.value);
    }
  } catch {
    if (signal.aborted) throw abortReason(signal);
    throw appsflyerFailure("provider_unavailable");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks);
}

async function send(ctx: AppsflyerCallContext, url: string, headers: Record<string, string>): Promise<Response> {
  try {
    return await ctx.fetcher(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(APPSFLYER_REQUEST_TIMEOUT_MS)]),
    });
  } catch {
    if (ctx.signal.aborted) throw abortReason(ctx.signal);
    throw appsflyerFailure("provider_unavailable");
  }
}

/** A refused answer → its classified failure (the error body is read a little, only to find quota text). */
async function refusal(ctx: AppsflyerCallContext, response: Response): Promise<BusinessPullError> {
  const status = response.status;
  if (status >= 500) {
    await discardBody(response);
    return appsflyerFailure("provider_unavailable");
  }
  const quota = { retryAfterMs: appsflyerQuotaResetMs(ctx.now()) };
  if (status === 429) {
    await discardBody(response);
    return appsflyerFailure("rate_limited", quota);
  }
  if (status === 401) {
    await discardBody(response);
    return appsflyerFailure("auth_rejected");
  }
  if (status === 404) {
    await discardBody(response);
    return appsflyerFailure("app_not_found");
  }
  if (status === 400 || status === 403) {
    const bytes = await readBounded(response, ERROR_BODY_BYTES, ctx.signal).catch((error: unknown) => {
      if (ctx.signal.aborted) throw error;
      return null;
    });
    const text = bytes ? Buffer.from(bytes).toString("utf8") : "";
    if (QUOTA_TEXT.test(text)) return appsflyerFailure("rate_limited", quota);
    return appsflyerFailure(status === 403 ? "auth_rejected" : "bad_request");
  }
  await discardBody(response);
  return appsflyerFailure("response_shape");
}

function refusedRedirect(ctx: AppsflyerCallContext): BusinessPullError {
  // A fixed reason token and the source id only: the target URL carries a signature and is never logged.
  logger.warn({ sourceId: ctx.sourceId ?? null, code: "response_shape", reason: "redirect_host" }, "AppsFlyer report redirect was refused");
  return appsflyerFailure("response_shape");
}

/**
 * GET an AppsFlyer API URL with the token and answer the final body as bytes (at most `maxBytes`, else
 * `response_too_large`). A 3xx is followed by hand to an allowlisted `https` host, at most `APPSFLYER_MAX_REDIRECTS`
 * times, without the `Authorization` header.
 */
export async function getAppsflyer(
  ctx: AppsflyerCallContext,
  url: string,
  options: { accept: string; maxBytes: number },
): Promise<{ bytes: Uint8Array; contentType: string }> {
  let response = await send(ctx, url, { Authorization: `Bearer ${ctx.apiToken}`, Accept: options.accept });
  let current = new URL(url);
  for (let hops = 0; response.status >= 300 && response.status < 400; hops++) {
    const location = response.headers.get("location");
    await discardBody(response);
    if (!location || hops >= APPSFLYER_MAX_REDIRECTS) throw refusedRedirect(ctx);
    let target: URL;
    try {
      target = new URL(location, current);
    } catch {
      throw refusedRedirect(ctx);
    }
    if (!appsflyerRedirectAllowed(target)) throw refusedRedirect(ctx);
    current = target;
    // The token stays on AppsFlyer's API host: the file host gets no Authorization header.
    response = await send(ctx, target.toString(), { Accept: options.accept });
  }
  if (response.status !== 200) throw await refusal(ctx, response);
  const bytes = await readBounded(response, options.maxBytes, ctx.signal);
  if (bytes === null) throw appsflyerFailure("response_too_large");
  return { bytes, contentType: response.headers.get("content-type") ?? "" };
}
