/**
 * Fork (finance): the Adapty transport of the server pull (doc/business-finance.md §8.8.5–§8.8.6): one request
 * spacer for the whole process, the POST with its timeouts and its one in-claim retry, the bounded body read and
 * the error classification. Split out of `adapty.ts`, which re-exports the public names.
 *
 * Hygiene: the key travels only in the Authorization header of a POST with `redirect: "error"`; URLs, headers and
 * bodies are never logged, stored or put in an error (errors carry a mapped code only).
 */
import { BusinessPullError, businessPullFailure, type BusinessPullFetcher } from "../pull-schedule.js";

/** ≤ 2 requests per second per app (shared by every key of the app), with margin (§8.8.6; Phase 0 ran at 0.65 s). */
export const ADAPTY_MIN_INTERVAL_MS = 550;
export const ADAPTY_REQUEST_TIMEOUT_MS = 30_000;
export const ADAPTY_MAX_BODY_BYTES = 2_000_000;
/** A `Retry-After` this short is waited out once inside the claim; a longer one ends the attempt. */
export const ADAPTY_SHORT_RETRY_AFTER_MS = 5_000;
/** Adapty sends no `Retry-After` on 429 (its docs: wait, then back off): the one in-claim wait is this long. */
export const ADAPTY_RATE_LIMIT_WAIT_MS = 2_000;

// ---------------------------------------------------------------------------
// §8.8.6 Rate limiting: one spacer for the whole process, shared by the pull and "Dene"
// ---------------------------------------------------------------------------

export interface AdaptyRequestSpacer {
  slot(signal: AbortSignal): Promise<void>;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

/** An abortable wait on the global `setTimeout` (fake timers drive it in tests). */
function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Slots are reserved synchronously, so concurrent callers stay `minIntervalMs` apart. */
export function createAdaptyRequestSpacer(minIntervalMs = ADAPTY_MIN_INTERVAL_MS): AdaptyRequestSpacer {
  let nextSlot = 0;
  return {
    async slot(signal: AbortSignal) {
      if (signal.aborted) throw abortReason(signal);
      const now = Date.now();
      const at = Math.max(now, nextSlot);
      nextSlot = at + minIntervalMs;
      if (at > now) await waitFor(at - now, signal);
    },
  };
}

const processSpacer = createAdaptyRequestSpacer();

// ---------------------------------------------------------------------------
// §8.8.5 Requests and errors
// ---------------------------------------------------------------------------

export function failure(code: Parameters<typeof businessPullFailure>[0], extra?: { retryAfterMs?: number }): BusinessPullError {
  return new BusinessPullError(businessPullFailure(code, extra));
}
export function shapeError(): BusinessPullError {
  return failure("response_shape");
}

/** Claim-scoped state: the one in-claim wait after a 429. */
export interface AdaptyClaimState {
  shortRetryUsed: boolean;
}

interface CallContext {
  apiKey: string;
  timeZone: string;
  signal: AbortSignal;
  fetcher: BusinessPullFetcher;
  spacer: AdaptyRequestSpacer;
  state: AdaptyClaimState;
}

export interface CallInput {
  apiKey: string;
  timeZone: string;
  signal?: AbortSignal;
  fetcher?: BusinessPullFetcher;
  spacer?: AdaptyRequestSpacer;
  claimState?: object;
}

export function callContext(input: CallInput): CallContext {
  return {
    apiKey: input.apiKey,
    timeZone: input.timeZone,
    signal: input.signal ?? new AbortController().signal,
    fetcher: input.fetcher ?? fetch,
    spacer: input.spacer ?? processSpacer,
    state: (input.claimState as AdaptyClaimState | undefined) ?? { shortRetryUsed: false },
  };
}

/** `Retry-After` in seconds or as an HTTP date; undefined when absent or unreadable. */
export function parseRetryAfterMs(header: string | null, nowMs: number): number | undefined {
  if (header === null) return undefined;
  const text = header.trim();
  if (/^\d{1,9}$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return undefined;
  return Math.max(0, at - nowMs);
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to release.
  }
}

/** The body as JSON, read with a 2 MB cap (a copy of provider-billing-import's module-private boundedJson). */
async function readBoundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const body = response.body;
  if (!body) throw shapeError();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > ADAPTY_MAX_BODY_BYTES) throw failure("response_too_large");
      chunks.push(next.value);
    }
  } catch (error) {
    if (error instanceof BusinessPullError) throw error;
    if (signal.aborted) throw abortReason(signal);
    throw failure("provider_unavailable");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw shapeError();
  }
}

/**
 * One POST to an Adapty metrics endpoint. 401/403 → permanent `auth_rejected`; 429 → `rate_limited` after one
 * in-claim wait (the `Retry-After` when it is 5 s or shorter, else 2 s when Adapty sends none, as its docs say it
 * never does); 5xx, network errors and timeouts → `provider_unavailable`; any other status → `bad_request`.
 */
export async function postAdapty(ctx: CallContext, url: string, body: Record<string, unknown>): Promise<unknown> {
  for (;;) {
    await ctx.spacer.slot(ctx.signal);
    let response: Response;
    try {
      response = await ctx.fetcher(url, {
        method: "POST",
        headers: {
          Authorization: `Api-Key ${ctx.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Adapty-Tz": ctx.timeZone,
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(ADAPTY_REQUEST_TIMEOUT_MS)]),
      });
    } catch {
      if (ctx.signal.aborted) throw abortReason(ctx.signal);
      throw failure("provider_unavailable");
    }
    if (response.ok) return readBoundedJson(response, ctx.signal);
    await discardBody(response);
    if (response.status === 401 || response.status === 403) throw failure("auth_rejected");
    if (response.status === 429) {
      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"), Date.now());
      const waitMs = retryAfterMs ?? ADAPTY_RATE_LIMIT_WAIT_MS;
      if (waitMs <= ADAPTY_SHORT_RETRY_AFTER_MS && !ctx.state.shortRetryUsed) {
        ctx.state.shortRetryUsed = true;
        await waitFor(waitMs, ctx.signal);
        continue;
      }
      throw failure("rate_limited", retryAfterMs === undefined ? undefined : { retryAfterMs });
    }
    if (response.status >= 500) throw failure("provider_unavailable");
    throw failure("bad_request");
  }
}
