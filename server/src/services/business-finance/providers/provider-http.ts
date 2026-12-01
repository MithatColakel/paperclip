/**
 * Fork (finance) AdMob and DigitalOcean (doc/business-finance.md §8.10, §8.11): the transport both JSON providers share:
 * one request with a timeout and no automatic redirect, the bounded body read, the JSON parse and the provider's
 * `Retry-After`. Each provider classifies its own answers (`admob.ts`, `digitalocean.ts`).
 *
 * Hygiene (H3): the caller puts the credential in a header of a request to the provider's own host; nothing here logs or
 * stores a URL, a header or a body, and every failure is a `BusinessPullError` with a mapped code only.
 */
import type { BusinessProviderShapeSeen, BusinessSourceErrorCode } from "@paperclipai/shared";
import { BusinessPullError, businessPullFailure, type BusinessPullFetcher } from "../pull-schedule.js";

export interface ProviderCallContext {
  signal: AbortSignal;
  fetcher: BusinessPullFetcher;
  now: () => Date;
}

export function providerFailure(code: Parameters<typeof businessPullFailure>[0], extra?: { retryAfterMs?: number }): BusinessPullError {
  return new BusinessPullError(businessPullFailure(code, extra));
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

export async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to release.
  }
}

/**
 * One request to a provider (never follows a redirect: a provider host that redirects is an unexpected answer). A
 * network error or a timeout is `provider_unavailable`; the caller's own abort is rethrown as it is.
 */
export async function providerRequest(
  ctx: ProviderCallContext,
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
  timeoutMs: number,
): Promise<Response> {
  try {
    return await ctx.fetcher(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      redirect: "manual",
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)]),
    });
  } catch {
    if (ctx.signal.aborted) throw abortReason(ctx.signal);
    throw providerFailure("provider_unavailable");
  }
}

/** The body as bytes, read up to `limit`; `null` when it is longer (the rest is not read). */
export async function readBoundedBody(response: Response, limit: number, signal: AbortSignal): Promise<Uint8Array | null> {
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
    throw providerFailure("provider_unavailable");
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks);
}

/** A 200 answer's JSON (at most `limit` bytes, else `response_too_large`); `undefined` when it is not JSON. */
export async function readJsonBody(response: Response, limit: number, signal: AbortSignal): Promise<unknown> {
  const bytes = await readBoundedBody(response, limit, signal);
  if (bytes === null) throw providerFailure("response_too_large");
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    return undefined;
  }
}

/** A small error body's JSON (read only to find a fixed error id; never logged or returned); null when unreadable. */
export async function readErrorJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const bytes = await readBoundedBody(response, 16_000, signal).catch((error: unknown) => {
    if (signal.aborted) throw error;
    return null;
  });
  if (!bytes) return null;
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * The provider's wait before the next try, in milliseconds: `Retry-After` (seconds or an HTTP date), else a
 * `ratelimit-reset` epoch in seconds (DigitalOcean); undefined when neither is usable.
 */
export function providerRetryAfterMs(response: Response, now: Date): number | undefined {
  const retryAfter = response.headers.get("retry-after")?.trim();
  if (retryAfter) {
    if (/^\d{1,7}$/.test(retryAfter)) return Number(retryAfter) * 1000;
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.max(0, at - now.getTime());
  }
  const reset = response.headers.get("ratelimit-reset")?.trim();
  if (reset && /^\d{9,11}$/.test(reset)) return Math.max(0, Number(reset) * 1000 - now.getTime());
  return undefined;
}

/** The field names of a JSON value (an object's keys, or the keys of an array's first object), cleaned, at most 80. */
export function jsonFieldNames(value: unknown): string[] {
  const object = Array.isArray(value) ? value.find((item) => item !== null && typeof item === "object" && !Array.isArray(item)) : value;
  if (object === null || typeof object !== "object" || Array.isArray(object)) return [];
  return Object.keys(object as Record<string, unknown>).map(cleanFieldName).filter((name) => name.length > 0).slice(0, 80);
}

/** A field name as "Dene" may show it: printable, at most 80 characters (a name, never a value). */
export function cleanFieldName(name: string): string {
  return name.replace(/[^\p{L}\p{N} _./:()~-]/gu, "").trim().slice(0, 80);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * An answer whose shape the parser does not know, or (DigitalOcean `project_not_found`) a "Dene" whose chosen project
 * names were not in the invoice items: it carries only the names it saw (`seen`: field names, or project names),
 * cleaned and capped, never a value or a URL. Its failure code is `response_shape` unless the caller names another.
 */
export class ProviderShapeError extends BusinessPullError {
  readonly seen: BusinessProviderShapeSeen;
  constructor(part: BusinessProviderShapeSeen["part"], names: readonly string[], code: BusinessSourceErrorCode = "response_shape") {
    super(businessPullFailure(code));
    this.name = "ProviderShapeError";
    this.seen = { part, names: names.slice(0, 80).map(cleanSeenName).filter((name) => name.length > 0) };
  }
}

/** A seen name as it may leave: control and format characters dropped, at most 80 characters. */
function cleanSeenName(name: string): string {
  return Array.from(String(name).replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).slice(0, 80).join("");
}
