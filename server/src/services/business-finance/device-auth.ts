/**
 * Fork (finance): device-signed requests (doc/business-finance.md §9.4).
 *
 * Every call to `/companies/:companyId/business-finance/device/*` carries four headers and no other credential:
 * `X-Paperclip-Source-Key` (the key id), `X-Paperclip-Timestamp` (Unix seconds), `X-Paperclip-Nonce` and
 * `X-Paperclip-Signature` (ECDSA P-256 / SHA-256, IEEE P1363, base64url). The signature covers
 * `PCF1\n{METHOD}\n{path+query}\n{timestamp}\n{nonce}\n{sha256hex(body)}`; Paperclip stores only the public key, so
 * nothing secret exists on the server side (H3).
 *
 * `authenticate` runs the §9.4 checks in exactly this order:
 *   1. the four headers well formed (401 `device_signature_missing`), then no `Authorization`, `Cookie` or `Origin`
 *      header (403 `device_sole_credential`);
 *   2. the per-IP limiter, before any database work (429 with `Retry-After`);
 *   3. the key by id (401 `device_key_unknown`);
 *   4. the key's company equals the path company, compared in JavaScript (403 `device_key_wrong_company`);
 *   5. the key state: `revoked` → 401 `device_key_revoked` (the old key of a rotation may repeat its rotate call for
 *      10 minutes), `pending` → only `POST /device/check` (403 `device_key_pending`);
 *   6. the timestamp within ±300 s (401 `device_timestamp_skew`);
 *   7. the signature over the canonical string built from `req.method`, `req.originalUrl` and sha256 of
 *      `req.rawBody` (401 `device_signature_invalid`);
 *   8. the nonce unused, checked after the signature so unsigned calls cannot fill the cache (401 `device_nonce_reused`);
 *   9. the per-key limiter (429);
 *  10. a POST body is `application/json` (415) and at most 2 MB (413 `device_body_too_large`);
 *  11. the source accepts device data (409 `source_not_accepting`) and, for `ingest` only, the module is on (409
 *      `business_finance_disabled`). `check`, `status` and `rotate` work while the module is off (review 1a #5 and
 *      decision 1): a device setup started during Kurulum activates like a server-pull source, and a key can be
 *      replaced; only the batches wait for the switch (§6.2.3: turning Finance off refuses device batches).
 * Rejections of a known key in steps 5–8 write `business_finance.device_request_rejected` at most once per key per
 * hour (a leak signal); unknown keys write nothing, and neither does `device_key_pending`: a key that a failed check
 * put back to pending is refused once a day by the kit's scheduled run, an expected refusal and no leak signal (board
 * decision, 2026-11-28). An accepted request updates the key's `last_used_at`.
 *
 * The nonce cache, the limiters and the rejection throttle are in memory and pruned on use (no timer, so an idle
 * server stays idle); a second server replica would need a shared nonce store. `parseBusinessDevicePublicKey` (EC
 * prime256v1 SPKI only) serves the setup report and the rotation.
 */
import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from "node:crypto";
import type { Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { businessDataSources, businessFinanceSettings, businessSourceKeys, type Db } from "@paperclipai/db";
import {
  BUSINESS_DEVICE_HEADERS,
  BUSINESS_DEVICE_MAX_SKEW_SECONDS,
  BUSINESS_DEVICE_NONCE_PATTERN,
  BUSINESS_DEVICE_TIMESTAMP_PATTERN,
  BUSINESS_INGEST_LIMITS,
  buildBusinessDeviceCanonicalString,
  type BusinessFinanceErrorCode,
  type BusinessSourceKeyState,
} from "@paperclipai/shared";
import { tooManyRequests, unsupportedMediaType } from "../../errors.js";
import { createInviteRateLimiter, type InviteRateLimiter } from "../invite-rate-limit.js";
import { logActivity } from "../activity-log.js";
import { financeError } from "./access.js";

/** The four signed device routes (§6.2.7). */
export type BusinessDeviceRoute = "check" | "ingest" | "rotate" | "status";

/** §9.4 step 2: per IP, before any database work. */
export const BUSINESS_DEVICE_IP_LIMIT = { windowMs: 60_000, maxRequests: 60 } as const;
/** §9.4 step 9: per key. */
export const BUSINESS_DEVICE_KEY_LIMIT = { windowMs: 3_600_000, maxRequests: 120 } as const;
/** §9.4 step 8: a nonce is remembered this long (longer than the ±300 s timestamp window). */
export const BUSINESS_DEVICE_NONCE_TTL_MS = 10 * 60_000;
/** §9.7: the old key of a rotation may repeat the identical rotate call this long. */
export const BUSINESS_DEVICE_ROTATE_GRACE_MS = 10 * 60_000;
/** §9.4: at most one rejection activity row per key in this interval. */
export const BUSINESS_DEVICE_REJECTION_LOG_INTERVAL_MS = 3_600_000;
/** §9.4 step 11: the routes a module that is off refuses (409 `business_finance_disabled`): batches only. */
export const BUSINESS_DEVICE_MODULE_GATED_ROUTES: ReadonlySet<BusinessDeviceRoute> = new Set<BusinessDeviceRoute>(["ingest"]);
const NONCE_CACHE_MAX_ENTRIES = 100_000;
const REJECTION_THROTTLE_MAX_ENTRIES = 10_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const P1363_SIGNATURE_BYTES = 64;
const SPKI_PEM_PATTERN = /^-----BEGIN PUBLIC KEY-----\r?\n(?:[A-Za-z0-9+/=]+\r?\n)+-----END PUBLIC KEY-----\r?\n?$/;

/** The key row the checks need (no other column is read). */
export interface BusinessDeviceKeyRecord {
  id: string;
  companyId: string;
  sourceId: string;
  setupId: string | null;
  publicKeySpki: string;
  fingerprint: string;
  state: BusinessSourceKeyState;
  revokedAt: Date | null;
  revokedReason: string | null;
  replacedByKeyId: string | null;
}

/** What step 11 reads about the key's source. */
export interface BusinessDeviceSourceState {
  id: string;
  companyId: string;
  mode: string;
  archivedAt: Date | null;
  moduleEnabled: boolean;
}

/** The database side of the checks; tests pass an in-memory one. */
export interface BusinessDeviceAuthStore {
  findKey(keyId: string): Promise<BusinessDeviceKeyRecord | null>;
  loadSource(companyId: string, sourceId: string): Promise<BusinessDeviceSourceState | null>;
  logRejection(input: { companyId: string; sourceId: string; keyFingerprint: string; code: BusinessFinanceErrorCode; at: Date }): Promise<void>;
  touchKey(input: { companyId: string; keyId: string; at: Date }): Promise<void>;
}

export interface BusinessDeviceAuthResult {
  companyId: string;
  route: BusinessDeviceRoute;
  key: BusinessDeviceKeyRecord;
  source: BusinessDeviceSourceState;
  /** The old key of a rotation repeating its rotate call inside the grace; the rotate handler answers it or refuses it. */
  rotateRepeat: boolean;
  /** The exact bytes that were signed (empty for a body-less request). */
  rawBody: Buffer;
}

export interface BusinessDeviceAuthOptions {
  store: BusinessDeviceAuthStore;
  /** The application clock (tests pass their own). */
  now?: () => Date;
  ipLimiter?: InviteRateLimiter;
  keyLimiter?: InviteRateLimiter;
}

export interface BusinessDeviceAuth {
  authenticate(req: Request, res: Response, route: BusinessDeviceRoute): Promise<BusinessDeviceAuthResult>;
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for the kit contract tests)
// ---------------------------------------------------------------------------

/** sha256 hex of the exact body bytes; of the empty string for a body-less request (§9.4). */
export function businessDeviceBodySha256(rawBody: Buffer | string | null | undefined): string {
  return createHash("sha256").update(rawBody ?? "").digest("hex");
}

/** The 64-byte P1363 signature of a well-formed header, or null (base64url without padding, canonical form). */
export function decodeBusinessDeviceSignature(header: string): Buffer | null {
  if (!BASE64URL_PATTERN.test(header)) return null;
  const bytes = Buffer.from(header, "base64url");
  if (bytes.length !== P1363_SIGNATURE_BYTES || bytes.toString("base64url") !== header) return null;
  return bytes;
}

/** ECDSA P-256 / SHA-256 verification of a P1363 signature; a key that does not parse verifies nothing. */
export function verifyBusinessDeviceSignature(input: { publicKeySpki: string | KeyObject; canonical: string; signature: Buffer }): boolean {
  try {
    const key = typeof input.publicKeySpki === "string" ? createPublicKey(input.publicKeySpki) : input.publicKeySpki;
    return verifySignature("sha256", Buffer.from(input.canonical, "utf8"), { key, dsaEncoding: "ieee-p1363" }, input.signature);
  } catch {
    return false;
  }
}

/**
 * An ECDSA P-256 (`prime256v1`) public key in SPKI PEM form ("-----BEGIN PUBLIC KEY-----"), re-exported in canonical
 * PEM with the sha256 hex of its DER SPKI; null for anything else (another curve or algorithm, a certificate, a
 * private key, malformed text). Callers refuse private keys before this (`createPublicKey` would derive one).
 */
export function parseBusinessDevicePublicKey(pem: string): { pem: string; fingerprint: string } | null {
  if (typeof pem !== "string" || pem.length > 4_000 || !SPKI_PEM_PATTERN.test(pem.trim() + "\n")) return null;
  try {
    const key = createPublicKey({ key: pem, format: "pem" });
    if (key.type !== "public" || key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    const der = key.export({ type: "spki", format: "der" });
    return {
      pem: String(key.export({ type: "spki", format: "pem" })),
      fingerprint: createHash("sha256").update(der).digest("hex"),
    };
  } catch {
    return null;
  }
}

function headerValue(req: Request, name: string): string | null {
  const value = req.headers[name.toLowerCase()];
  return typeof value === "string" ? value : null;
}

function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function limited(res: Response, result: { limit: number; remaining: number; retryAfterSeconds: number }, message: string): never {
  res.setHeader("Retry-After", String(result.retryAfterSeconds));
  res.setHeader("X-RateLimit-Limit", String(result.limit));
  res.setHeader("X-RateLimit-Remaining", "0");
  throw tooManyRequests(message, { retryAfterSeconds: result.retryAfterSeconds });
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

export function createBusinessDeviceAuth(options: BusinessDeviceAuthOptions): BusinessDeviceAuth {
  const now = options.now ?? (() => new Date());
  const nowMs = () => now().getTime();
  const ipLimiter = options.ipLimiter ?? createInviteRateLimiter({ ...BUSINESS_DEVICE_IP_LIMIT, now: nowMs });
  const keyLimiter = options.keyLimiter ?? createInviteRateLimiter({ ...BUSINESS_DEVICE_KEY_LIMIT, now: nowMs });
  const { store } = options;
  // `<keyId>:<nonce>` → expiry. The TTL is constant, so insertion order is expiry order and pruning stops at the
  // first live entry.
  const nonces = new Map<string, number>();
  const lastRejectionLog = new Map<string, number>();

  function pruneNonces(at: number) {
    for (const [entry, expiresAt] of nonces) {
      if (expiresAt > at && nonces.size <= NONCE_CACHE_MAX_ENTRIES) break;
      nonces.delete(entry);
    }
  }

  async function rejectKnownKey(key: BusinessDeviceKeyRecord, code: BusinessFinanceErrorCode, message: string): Promise<never> {
    const at = now();
    const last = lastRejectionLog.get(key.id);
    if (last === undefined || at.getTime() - last >= BUSINESS_DEVICE_REJECTION_LOG_INTERVAL_MS) {
      lastRejectionLog.set(key.id, at.getTime());
      if (lastRejectionLog.size > REJECTION_THROTTLE_MAX_ENTRIES) {
        for (const [keyId, loggedAt] of lastRejectionLog) {
          if (at.getTime() - loggedAt < BUSINESS_DEVICE_REJECTION_LOG_INTERVAL_MS) break;
          lastRejectionLog.delete(keyId);
        }
      }
      await store.logRejection({ companyId: key.companyId, sourceId: key.sourceId, keyFingerprint: key.fingerprint, code, at });
    }
    throw financeError(code, message);
  }

  return {
    async authenticate(req, res, route) {
      // 1. Header shapes, then the sole-credential rule.
      const keyId = headerValue(req, BUSINESS_DEVICE_HEADERS.keyId);
      const timestamp = headerValue(req, BUSINESS_DEVICE_HEADERS.timestamp);
      const nonce = headerValue(req, BUSINESS_DEVICE_HEADERS.nonce);
      const signatureHeader = headerValue(req, BUSINESS_DEVICE_HEADERS.signature);
      const signature = signatureHeader ? decodeBusinessDeviceSignature(signatureHeader) : null;
      if (
        !keyId || !UUID_PATTERN.test(keyId)
        || !timestamp || !BUSINESS_DEVICE_TIMESTAMP_PATTERN.test(timestamp)
        || !nonce || !BUSINESS_DEVICE_NONCE_PATTERN.test(nonce)
        || !signature
      ) {
        throw financeError("device_signature_missing", "A device request needs the four X-Paperclip signature headers");
      }
      if (req.headers.authorization !== undefined || req.headers.cookie !== undefined || req.headers.origin !== undefined) {
        throw financeError("device_sole_credential", "A device request carries no other credential (no Authorization, Cookie or Origin)");
      }

      // 2. Per-IP limiter, before any database work.
      const ipResult = ipLimiter.consume(clientIp(req));
      if (!ipResult.allowed) limited(res, ipResult, "Too many device requests from this address");

      // 3. The key.
      const key = await store.findKey(keyId.toLowerCase());
      if (!key) throw financeError("device_key_unknown", "Unknown device key");

      // 4. The company, compared in JavaScript (the path parameter is never cast in SQL).
      const companyId = typeof req.params.companyId === "string" ? req.params.companyId.toLowerCase() : "";
      if (key.companyId.toLowerCase() !== companyId) {
        throw financeError("device_key_wrong_company", "This device key belongs to another company");
      }

      // 5. The key state.
      let rotateRepeat = false;
      if (key.state === "revoked") {
        const inGrace = route === "rotate"
          && key.revokedReason === "rotated"
          && key.replacedByKeyId !== null
          && key.revokedAt !== null
          && nowMs() - key.revokedAt.getTime() <= BUSINESS_DEVICE_ROTATE_GRACE_MS;
        if (!inGrace) return rejectKnownKey(key, "device_key_revoked", "This device key was revoked");
        rotateRepeat = true;
      } else if (key.state === "pending" && route !== "check") {
        // Not logged and no throttle slot used: an expected daily refusal, not a leak signal (§9.4).
        throw financeError("device_key_pending", "This device key is not active yet; only the check is open to it");
      }

      // 6. The timestamp.
      const skew = Math.abs(nowMs() / 1000 - Number(timestamp));
      if (!(skew <= BUSINESS_DEVICE_MAX_SKEW_SECONDS)) {
        return rejectKnownKey(key, "device_timestamp_skew", "The request timestamp is outside the allowed window");
      }

      // 7. The signature over the exact request.
      // The global JSON parser keeps the exact bytes (`captureRawBody` in app.ts); a body it did not parse hashes as "".
      const captured = (req as Request & { rawBody?: unknown }).rawBody;
      const rawBody: Buffer = Buffer.isBuffer(captured) ? captured : Buffer.alloc(0);
      const canonical = buildBusinessDeviceCanonicalString({
        method: req.method,
        pathWithQuery: req.originalUrl,
        timestamp,
        nonce,
        bodySha256Hex: businessDeviceBodySha256(rawBody),
      });
      if (!verifyBusinessDeviceSignature({ publicKeySpki: key.publicKeySpki, canonical, signature })) {
        return rejectKnownKey(key, "device_signature_invalid", "The request signature does not verify");
      }

      // 8. The nonce, after the signature.
      const at = nowMs();
      pruneNonces(at);
      const nonceKey = `${key.id}:${nonce}`;
      const seenUntil = nonces.get(nonceKey);
      if (seenUntil !== undefined && seenUntil > at) {
        return rejectKnownKey(key, "device_nonce_reused", "This nonce was already used");
      }
      nonces.set(nonceKey, at + BUSINESS_DEVICE_NONCE_TTL_MS);

      // 9. Per-key limiter.
      const keyResult = keyLimiter.consume(key.id);
      if (!keyResult.allowed) limited(res, keyResult, "Too many requests with this device key");

      // 10. Body type and size.
      if (req.method !== "GET" && req.method !== "HEAD") {
        if (!req.is("application/json")) throw unsupportedMediaType("Send the body as application/json");
        const declared = Number(req.headers["content-length"] ?? 0);
        if ((Number.isFinite(declared) && declared > BUSINESS_INGEST_LIMITS.deviceBodyBytes) || rawBody.length > BUSINESS_INGEST_LIMITS.deviceBodyBytes) {
          throw financeError("device_body_too_large", "Device bodies are at most 2 MB; send fewer days per request");
        }
      }

      // 11. The source, and the module for the route that writes data (batches).
      const source = await store.loadSource(key.companyId, key.sourceId);
      if (!source || source.archivedAt || source.mode !== "device_push") {
        throw financeError("source_not_accepting", "This source does not accept device data");
      }
      if (!source.moduleEnabled && BUSINESS_DEVICE_MODULE_GATED_ROUTES.has(route)) throw financeError("business_finance_disabled");

      await store.touchKey({ companyId: key.companyId, keyId: key.id, at: now() });
      return { companyId: key.companyId, route, key, source, rotateRepeat, rawBody };
    },
  };
}

/** The database store of the checks; every query filters by the key's or the source's company. */
export function businessDeviceAuthStore(db: Db): BusinessDeviceAuthStore {
  return {
    async findKey(keyId) {
      const [row] = await db
        .select({
          id: businessSourceKeys.id,
          companyId: businessSourceKeys.companyId,
          sourceId: businessSourceKeys.sourceId,
          setupId: businessSourceKeys.setupId,
          publicKeySpki: businessSourceKeys.publicKeySpki,
          fingerprint: businessSourceKeys.fingerprint,
          state: businessSourceKeys.state,
          revokedAt: businessSourceKeys.revokedAt,
          revokedReason: businessSourceKeys.revokedReason,
          replacedByKeyId: businessSourceKeys.replacedByKeyId,
        })
        .from(businessSourceKeys)
        .where(eq(businessSourceKeys.id, keyId));
      return row ? { ...row, state: row.state as BusinessSourceKeyState } : null;
    },
    async loadSource(companyId, sourceId) {
      const [row] = await db
        .select({
          id: businessDataSources.id,
          companyId: businessDataSources.companyId,
          mode: businessDataSources.mode,
          archivedAt: businessDataSources.archivedAt,
          enabledAt: businessFinanceSettings.enabledAt,
        })
        .from(businessDataSources)
        .leftJoin(businessFinanceSettings, eq(businessFinanceSettings.companyId, businessDataSources.companyId))
        .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)));
      if (!row) return null;
      return { id: row.id, companyId: row.companyId, mode: row.mode, archivedAt: row.archivedAt, moduleEnabled: Boolean(row.enabledAt) };
    },
    async logRejection(input) {
      await logActivity(db, {
        companyId: input.companyId,
        actorType: "system",
        actorId: "business-finance-device",
        action: "business_finance.device_request_rejected",
        entityType: "business_data_source",
        entityId: input.sourceId,
        details: { sourceId: input.sourceId, keyFingerprint: input.keyFingerprint, code: input.code },
      });
    },
    async touchKey(input) {
      await db
        .update(businessSourceKeys)
        .set({ lastUsedAt: input.at })
        .where(and(eq(businessSourceKeys.companyId, input.companyId), eq(businessSourceKeys.id, input.keyId)));
    },
  };
}
