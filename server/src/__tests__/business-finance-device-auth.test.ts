import { generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { buildBusinessDeviceCanonicalString } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { createInviteRateLimiter } from "../services/invite-rate-limit.js";
import {
  BUSINESS_DEVICE_ROTATE_GRACE_MS,
  businessDeviceBodySha256,
  createBusinessDeviceAuth,
  decodeBusinessDeviceSignature,
  parseBusinessDevicePublicKey,
  verifyBusinessDeviceSignature,
  type BusinessDeviceAuthStore,
  type BusinessDeviceKeyRecord,
  type BusinessDeviceRoute,
  type BusinessDeviceSourceState,
} from "../services/business-finance/device-auth.js";

/**
 * Fork (finance): device-signed requests (doc/business-finance.md §9.4), without a database: the checks run in
 * their documented order against an in-memory key store, through an express app mounted at `/api` with the same
 * raw-body capture as app.ts. Keys are generated here; no real key, company or figure is used.
 */

const NOW = new Date("2026-11-28T05:00:00.000Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
const COMPANY = "11111111-2222-4333-8444-555555555555";
const OTHER_COMPANY = "99999999-2222-4333-8444-555555555555";
const SOURCE = randomUUID();
const EXAMPLE_BODY = '{"batchKey":"0f6d7c1e-3b7a-4a55-9d1e-2c8f7f9b1a20","window":{"from":"2026-11-21","to":"2026-11-27"},"currency":"USD","accountTimeZone":"America/New_York","rows":[]}';

interface KeyFixture { record: BusinessDeviceKeyRecord; privateKey: KeyObject }

function makeKey(overrides: Partial<BusinessDeviceKeyRecord> = {}): KeyFixture {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = String(publicKey.export({ type: "spki", format: "pem" }));
  const parsed = parseBusinessDevicePublicKey(pem);
  if (!parsed) throw new Error("generated key did not parse");
  return {
    privateKey,
    record: {
      id: randomUUID(),
      companyId: COMPANY,
      sourceId: SOURCE,
      setupId: randomUUID(),
      publicKeySpki: parsed.pem,
      fingerprint: parsed.fingerprint,
      state: "active",
      revokedAt: null,
      revokedReason: null,
      replacedByKeyId: null,
      ...overrides,
    },
  };
}

function devicePath(route: string, company = COMPANY) {
  return `/api/companies/${company}/business-finance/device/${route}`;
}

function signedHeaders(input: {
  key: KeyFixture;
  method: "GET" | "POST";
  path: string;
  body?: string;
  timestamp?: number;
  nonce?: string;
  signWith?: KeyObject;
  signedPath?: string;
  signedBody?: string;
  signedMethod?: string;
}): Record<string, string> {
  const timestamp = String(input.timestamp ?? NOW_S);
  const nonce = input.nonce ?? randomBytes(18).toString("base64url");
  const canonical = buildBusinessDeviceCanonicalString({
    method: input.signedMethod ?? input.method,
    pathWithQuery: input.signedPath ?? input.path,
    timestamp,
    nonce,
    bodySha256Hex: businessDeviceBodySha256(input.signedBody ?? input.body ?? ""),
  });
  const signature = sign("sha256", Buffer.from(canonical, "utf8"), { key: input.signWith ?? input.key.privateKey, dsaEncoding: "ieee-p1363" });
  return {
    "X-Paperclip-Source-Key": input.key.record.id,
    "X-Paperclip-Timestamp": timestamp,
    "X-Paperclip-Nonce": nonce,
    "X-Paperclip-Signature": signature.toString("base64url"),
  };
}

function harness(input: {
  keys: KeyFixture[];
  source?: Partial<BusinessDeviceSourceState>;
  ipMax?: number;
  keyMax?: number;
  now?: () => Date;
}) {
  const keys = new Map(input.keys.map((key) => [key.record.id, key.record]));
  const source: BusinessDeviceSourceState = { id: SOURCE, companyId: COMPANY, mode: "device_push", archivedAt: null, moduleEnabled: true, ...input.source };
  const rejections: Array<{ code: string; keyFingerprint: string; companyId: string }> = [];
  const touched: string[] = [];
  const store: BusinessDeviceAuthStore = {
    findKey: vi.fn(async (keyId: string) => keys.get(keyId) ?? null),
    loadSource: vi.fn(async (companyId: string, sourceId: string) => (companyId === source.companyId && sourceId === source.id ? source : null)),
    logRejection: vi.fn(async (entry) => {
      rejections.push({ code: entry.code, keyFingerprint: entry.keyFingerprint, companyId: entry.companyId });
    }),
    touchKey: vi.fn(async (entry) => {
      touched.push(entry.keyId);
    }),
  };
  const clock = { now: input.now ?? (() => NOW) };
  const auth = createBusinessDeviceAuth({
    store,
    now: () => clock.now(),
    ipLimiter: createInviteRateLimiter({ windowMs: 60_000, maxRequests: input.ipMax ?? 1_000, now: () => clock.now().getTime() }),
    keyLimiter: createInviteRateLimiter({ windowMs: 3_600_000, maxRequests: input.keyMax ?? 1_000, now: () => clock.now().getTime() }),
  });
  const app = express();
  app.use(express.json({ limit: "10mb", verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  const router = express.Router();
  const answer = (route: BusinessDeviceRoute) => async (req: express.Request, res: express.Response) => {
    const result = await auth.authenticate(req, res, route);
    res.json({ keyId: result.key.id, companyId: result.companyId, rotateRepeat: result.rotateRepeat, bodyBytes: result.rawBody.length });
  };
  for (const route of ["check", "ingest", "rotate"] as const) router.post(`/companies/:companyId/business-finance/device/${route}`, answer(route));
  router.get("/companies/:companyId/business-finance/device/status", answer("status"));
  app.use("/api", router);
  app.use(errorHandler);
  return { app, store, rejections, touched, clock, keys };
}

function post(app: express.Express, path: string, headers: Record<string, string>, body = "{}", contentType = "application/json") {
  return request(app).post(path).set(headers).set("Content-Type", contentType).send(body);
}

describe("device signatures: the canonical string and its pieces (§9.4)", () => {
  it("builds the documented canonical string and both body hashes", () => {
    const canonical = buildBusinessDeviceCanonicalString({
      method: "get",
      pathWithQuery: `/api/companies/${COMPANY}/business-finance/device/status`,
      timestamp: "1795842000",
      nonce: "q1w2e3r4t5y6u7i8o9p0aZ",
      bodySha256Hex: businessDeviceBodySha256(""),
    });
    expect(canonical).toBe([
      "PCF1",
      "GET",
      "/api/companies/11111111-2222-4333-8444-555555555555/business-finance/device/status",
      "1795842000",
      "q1w2e3r4t5y6u7i8o9p0aZ",
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    ].join("\n"));
    expect(canonical.endsWith("\n")).toBe(false);
    expect(Math.floor(Date.UTC(2026, 10, 28, 5, 0, 0) / 1000)).toBe(1795842000);
    expect(businessDeviceBodySha256(undefined)).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(businessDeviceBodySha256(EXAMPLE_BODY)).toBe("225784b95242ded1802e415f43b7568bdf4985b1a05af4e9c9f5fe60495b1cc3");
    expect(businessDeviceBodySha256(Buffer.from(EXAMPLE_BODY, "utf8"))).toBe("225784b95242ded1802e415f43b7568bdf4985b1a05af4e9c9f5fe60495b1cc3");
  });

  it("verifies P1363 signatures made with a generated P-256 key and nothing else", () => {
    const key = makeKey();
    const canonical = buildBusinessDeviceCanonicalString({ method: "POST", pathWithQuery: devicePath("ingest"), timestamp: String(NOW_S), nonce: "n".repeat(24), bodySha256Hex: businessDeviceBodySha256(EXAMPLE_BODY) });
    const signature = sign("sha256", Buffer.from(canonical, "utf8"), { key: key.privateKey, dsaEncoding: "ieee-p1363" });
    expect(signature).toHaveLength(64);
    expect(verifyBusinessDeviceSignature({ publicKeySpki: key.record.publicKeySpki, canonical, signature })).toBe(true);
    expect(verifyBusinessDeviceSignature({ publicKeySpki: key.record.publicKeySpki, canonical: canonical.replace("ingest", "check"), signature })).toBe(false);
    expect(verifyBusinessDeviceSignature({ publicKeySpki: makeKey().record.publicKeySpki, canonical, signature })).toBe(false);
    // DER (the default encoding) is not P1363 and does not verify.
    const der = sign("sha256", Buffer.from(canonical, "utf8"), key.privateKey);
    expect(verifyBusinessDeviceSignature({ publicKeySpki: key.record.publicKeySpki, canonical, signature: der })).toBe(false);
    expect(verifyBusinessDeviceSignature({ publicKeySpki: "not a key", canonical, signature })).toBe(false);
  });

  it("decodes only canonical unpadded base64url of 64 bytes", () => {
    const bytes = randomBytes(64);
    expect(decodeBusinessDeviceSignature(bytes.toString("base64url"))?.equals(bytes)).toBe(true);
    expect(decodeBusinessDeviceSignature(bytes.toString("base64"))).toBeNull();
    expect(decodeBusinessDeviceSignature(`${bytes.toString("base64url")}==`)).toBeNull();
    expect(decodeBusinessDeviceSignature(randomBytes(63).toString("base64url"))).toBeNull();
    expect(decodeBusinessDeviceSignature(randomBytes(72).toString("base64url"))).toBeNull();
  });

  it("parses only EC prime256v1 SPKI public keys", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const spki = String(publicKey.export({ type: "spki", format: "pem" }));
    const parsed = parseBusinessDevicePublicKey(spki);
    expect(parsed?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(parseBusinessDevicePublicKey(spki.replace(/\n/g, "\r\n"))?.fingerprint).toBe(parsed?.fingerprint);
    expect(parseBusinessDevicePublicKey(String(privateKey.export({ type: "pkcs8", format: "pem" })))).toBeNull();
    const p384 = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey;
    expect(parseBusinessDevicePublicKey(String(p384.export({ type: "spki", format: "pem" })))).toBeNull();
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey;
    expect(parseBusinessDevicePublicKey(String(rsa.export({ type: "spki", format: "pem" })))).toBeNull();
    expect(parseBusinessDevicePublicKey("-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----\n")).toBeNull();
  });
});

describe("device signatures: the request checks in order (§9.4)", () => {
  it("accepts a signed request, covers the path with its query and the exact body, and touches the key", async () => {
    const key = makeKey();
    const { app, touched, rejections } = harness({ keys: [key] });
    const status = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status") }));
    expect(status.status, JSON.stringify(status.body)).toBe(200);
    expect(status.body).toEqual({ keyId: key.record.id, companyId: COMPANY, rotateRepeat: false, bodyBytes: 0 });
    const withQuery = `${devicePath("status")}?probe=1`;
    expect((await request(app).get(withQuery).set(signedHeaders({ key, method: "GET", path: withQuery }))).status).toBe(200);
    const ingest = await post(app, devicePath("ingest"), signedHeaders({ key, method: "POST", path: devicePath("ingest"), body: EXAMPLE_BODY }), EXAMPLE_BODY);
    expect(ingest.status, JSON.stringify(ingest.body)).toBe(200);
    expect(ingest.body.bodyBytes).toBe(Buffer.byteLength(EXAMPLE_BODY));
    expect(touched).toEqual([key.record.id, key.record.id, key.record.id]);
    expect(rejections).toEqual([]);
  });

  it("refuses malformed or missing headers with 401 device_signature_missing before any lookup", async () => {
    const key = makeKey();
    const { app, store } = harness({ keys: [key] });
    const good = signedHeaders({ key, method: "GET", path: devicePath("status") });
    const variants: Array<Record<string, string>> = [
      { ...good, "X-Paperclip-Source-Key": "not-a-uuid" },
      { ...good, "X-Paperclip-Timestamp": "17958420000000" },
      { ...good, "X-Paperclip-Timestamp": "-1" },
      { ...good, "X-Paperclip-Nonce": "short" },
      { ...good, "X-Paperclip-Nonce": "has spaces in it, too long?" },
      { ...good, "X-Paperclip-Signature": randomBytes(63).toString("base64url") },
      { ...good, "X-Paperclip-Signature": `${randomBytes(64).toString("base64")}` },
    ];
    for (const headers of variants) {
      const res = await request(app).get(devicePath("status")).set(headers);
      expect(res.status, JSON.stringify(headers)).toBe(401);
      expect(res.body.code).toBe("device_signature_missing");
    }
    const { "X-Paperclip-Signature": _signature, ...unsigned } = good;
    expect((await request(app).get(devicePath("status")).set(unsigned)).body.code).toBe("device_signature_missing");
    expect((await request(app).get(devicePath("status"))).body.code).toBe("device_signature_missing");
    expect(store.findKey).not.toHaveBeenCalled();
  });

  it("refuses another credential next to the signature (403 device_sole_credential)", async () => {
    const key = makeKey();
    const { app, store } = harness({ keys: [key] });
    for (const extra of [{ Authorization: "Bearer pcp_board_x" }, { Cookie: "session=1" }, { Origin: "https://example.test" }]) {
      const res = await request(app).get(devicePath("status")).set({ ...signedHeaders({ key, method: "GET", path: devicePath("status") }), ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(403);
      expect(res.body.code).toBe("device_sole_credential");
    }
    expect(store.findKey).not.toHaveBeenCalled();
  });

  it("limits per IP before any database work (429 with Retry-After)", async () => {
    const key = makeKey();
    const { app, store } = harness({ keys: [key], ipMax: 2 });
    for (let index = 0; index < 2; index++) {
      expect((await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status") }))).status).toBe(200);
    }
    const limited = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status") }));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(store.findKey).toHaveBeenCalledTimes(2);
  });

  it("refuses an unknown key (401) and another company's path (403) without logging", async () => {
    const key = makeKey();
    const stranger = makeKey();
    const { app, rejections } = harness({ keys: [key] });
    const unknown = await request(app).get(devicePath("status")).set(signedHeaders({ key: stranger, method: "GET", path: devicePath("status") }));
    expect(unknown.status).toBe(401);
    expect(unknown.body.code).toBe("device_key_unknown");
    const otherPath = devicePath("status", OTHER_COMPANY);
    const wrongCompany = await request(app).get(otherPath).set(signedHeaders({ key, method: "GET", path: otherPath }));
    expect(wrongCompany.status).toBe(403);
    expect(wrongCompany.body.code).toBe("device_key_wrong_company");
    const malformedPath = "/api/companies/not-a-company/business-finance/device/status";
    expect((await request(app).get(malformedPath).set(signedHeaders({ key, method: "GET", path: malformedPath }))).body.code).toBe("device_key_wrong_company");
    expect(rejections).toEqual([]);
  });

  it("refuses a revoked key (401, logged once per key per hour) and a pending key outside the check (403, not logged)", async () => {
    const revoked = makeKey({ state: "revoked", revokedAt: new Date(NOW.getTime() - 60_000), revokedReason: "disconnected" });
    const pending = makeKey({ state: "pending" });
    const { app, rejections, clock } = harness({ keys: [revoked, pending] });
    for (let index = 0; index < 2; index++) {
      const res = await request(app).get(devicePath("status")).set(signedHeaders({ key: revoked, method: "GET", path: devicePath("status") }));
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("device_key_revoked");
    }
    expect(rejections.filter((entry) => entry.keyFingerprint === revoked.record.fingerprint)).toHaveLength(1);
    clock.now = () => new Date(NOW.getTime() + 3_600_000);
    const later = await request(app).get(devicePath("status")).set(signedHeaders({ key: revoked, method: "GET", path: devicePath("status"), timestamp: NOW_S + 3600 }));
    expect(later.body.code).toBe("device_key_revoked");
    expect(rejections.filter((entry) => entry.keyFingerprint === revoked.record.fingerprint)).toHaveLength(2);
    clock.now = () => NOW;

    for (const route of ["ingest", "rotate"]) {
      const res = await post(app, devicePath(route), signedHeaders({ key: pending, method: "POST", path: devicePath(route), body: "{}" }));
      expect(res.status, route).toBe(403);
      expect(res.body.code).toBe("device_key_pending");
    }
    expect((await request(app).get(devicePath("status")).set(signedHeaders({ key: pending, method: "GET", path: devicePath("status") }))).body.code).toBe("device_key_pending");
    const check = await post(app, devicePath("check"), signedHeaders({ key: pending, method: "POST", path: devicePath("check"), body: "{}" }));
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    // Board decision 2026-11-28: device_key_pending is the expected daily refusal of a key a failed check stopped, not a
    // leak signal. It logs nothing and leaves the key's hourly slot free, so a real rejection right after is logged.
    expect(rejections.filter((entry) => entry.keyFingerprint === pending.record.fingerprint)).toEqual([]);
    const forged = await post(app, devicePath("check"), signedHeaders({ key: pending, method: "POST", path: devicePath("check"), body: "{}", signWith: makeKey().privateKey }));
    expect(forged.status).toBe(401);
    expect(forged.body.code).toBe("device_signature_invalid");
    expect(rejections.filter((entry) => entry.keyFingerprint === pending.record.fingerprint)).toEqual([
      { code: "device_signature_invalid", keyFingerprint: pending.record.fingerprint, companyId: COMPANY },
    ]);
  });

  it("refuses a timestamp outside ±300 s (401 device_timestamp_skew)", async () => {
    const key = makeKey();
    const { app } = harness({ keys: [key] });
    for (const offset of [-300, 300]) {
      expect((await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), timestamp: NOW_S + offset }))).status).toBe(200);
    }
    for (const offset of [-301, 301, -86_400]) {
      const res = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), timestamp: NOW_S + offset }));
      expect(res.status, String(offset)).toBe(401);
      expect(res.body.code).toBe("device_timestamp_skew");
    }
  });

  it("refuses a signature over another path, body, method or key (401 device_signature_invalid)", async () => {
    const key = makeKey();
    const { app } = harness({ keys: [key] });
    const path = devicePath("ingest");
    const cases: Array<Record<string, string>> = [
      signedHeaders({ key, method: "POST", path, body: EXAMPLE_BODY, signedPath: devicePath("check") }),
      signedHeaders({ key, method: "POST", path, body: EXAMPLE_BODY, signedPath: path.replace("/api", "") }),
      signedHeaders({ key, method: "POST", path, body: EXAMPLE_BODY, signedBody: EXAMPLE_BODY.replace("USD", "EUR") }),
      signedHeaders({ key, method: "POST", path, body: EXAMPLE_BODY, signedMethod: "PUT" }),
      signedHeaders({ key, method: "POST", path, body: EXAMPLE_BODY, signWith: makeKey().privateKey }),
    ];
    for (const headers of cases) {
      const res = await post(app, path, headers, EXAMPLE_BODY);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe("device_signature_invalid");
    }
    // The body is hashed as sent: re-serialized JSON with other spacing is another body.
    const respaced = JSON.stringify(JSON.parse(EXAMPLE_BODY), null, 2);
    const res = await post(app, path, signedHeaders({ key, method: "POST", path, body: EXAMPLE_BODY }), respaced);
    expect(res.body.code).toBe("device_signature_invalid");
  });

  it("refuses a reused nonce after the signature (401 device_nonce_reused) and forgets it after 10 minutes", async () => {
    const key = makeKey();
    const { app, clock } = harness({ keys: [key] });
    const nonce = "abcdefghijklmnopqrstuvwx";
    expect((await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), nonce }))).status).toBe(200);
    const replay = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), nonce }));
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("device_nonce_reused");
    // A forged request with the same nonce fails at the signature and does not reach the cache.
    const forged = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), nonce: "zyxwvutsrqponmlkjihgfedc", signWith: makeKey().privateKey }));
    expect(forged.body.code).toBe("device_signature_invalid");
    expect((await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), nonce: "zyxwvutsrqponmlkjihgfedc" }))).status).toBe(200);
    clock.now = () => new Date(NOW.getTime() + 10 * 60_000 + 1_000);
    const afterTtl = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status"), nonce, timestamp: NOW_S + 601 }));
    expect(afterTtl.status, JSON.stringify(afterTtl.body)).toBe(200);
  });

  it("limits per key (429)", async () => {
    const key = makeKey();
    const { app } = harness({ keys: [key], keyMax: 2 });
    for (let index = 0; index < 2; index++) {
      expect((await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status") }))).status).toBe(200);
    }
    const limited = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status") }));
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
  });

  it("refuses a POST that is not JSON (415) and a body over 2 MB (413 device_body_too_large)", async () => {
    const key = makeKey();
    const { app } = harness({ keys: [key] });
    const path = devicePath("ingest");
    // The JSON parser keeps no bytes of a text body, so the request is signed over the empty string.
    const text = await post(app, path, signedHeaders({ key, method: "POST", path, body: "" }), "", "text/plain");
    expect(text.status, JSON.stringify(text.body)).toBe(415);
    const big = JSON.stringify({ padding: "x".repeat(2_000_001) });
    const tooLarge = await post(app, path, signedHeaders({ key, method: "POST", path, body: big }), big);
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.code).toBe("device_body_too_large");
  });

  it("refuses a source that accepts nothing (409 source_not_accepting) on every route", async () => {
    const key = makeKey();
    for (const source of [{ archivedAt: NOW }, { mode: "server_pull" }] as const) {
      const { app, touched } = harness({ keys: [key], source });
      const res = await request(app).get(devicePath("status")).set(signedHeaders({ key, method: "GET", path: devicePath("status") }));
      expect(res.status, JSON.stringify(source)).toBe(409);
      expect(res.body.code).toBe("source_not_accepting");
      const check = await post(app, devicePath("check"), signedHeaders({ key, method: "POST", path: devicePath("check"), body: "{}" }));
      expect(check.body.code).toBe("source_not_accepting");
      expect(touched).toEqual([]);
    }
  });

  it("refuses only batches while the module is off (409 business_finance_disabled); the check, status and rotation pass", async () => {
    // Review 1a #5: a device setup started during Kurulum must be able to activate, like a server-pull source.
    // Review 1a decision 1: turning Finance off refuses device batches only (§6.2.3), so a key can still be replaced.
    const active = makeKey();
    const pending = makeKey({ state: "pending" });
    const { app, touched } = harness({ keys: [active, pending], source: { moduleEnabled: false } });
    const batch = await post(app, devicePath("ingest"), signedHeaders({ key: active, method: "POST", path: devicePath("ingest"), body: "{}" }));
    expect(batch.status).toBe(409);
    expect(batch.body.code).toBe("business_finance_disabled");
    expect(touched).toEqual([]);
    const rotate = await post(app, devicePath("rotate"), signedHeaders({ key: active, method: "POST", path: devicePath("rotate"), body: "{}" }));
    expect(rotate.status, JSON.stringify(rotate.body)).toBe(200);
    expect(rotate.body).toMatchObject({ keyId: active.record.id, rotateRepeat: false });
    const status = await request(app).get(devicePath("status")).set(signedHeaders({ key: active, method: "GET", path: devicePath("status") }));
    expect(status.status, JSON.stringify(status.body)).toBe(200);
    for (const key of [pending, active]) {
      const check = await post(app, devicePath("check"), signedHeaders({ key, method: "POST", path: devicePath("check"), body: "{}" }));
      expect(check.status, JSON.stringify(check.body)).toBe(200);
    }
    expect(touched).toEqual([active.record.id, active.record.id, pending.record.id, active.record.id]);
  });

  it("lets the old key of a rotation repeat its rotate call for 10 minutes, and nothing else", async () => {
    const successor = randomUUID();
    const rotated = makeKey({ state: "revoked", revokedReason: "rotated", revokedAt: new Date(NOW.getTime() - 5 * 60_000), replacedByKeyId: successor });
    const { app, clock } = harness({ keys: [rotated] });
    const repeat = await post(app, devicePath("rotate"), signedHeaders({ key: rotated, method: "POST", path: devicePath("rotate"), body: "{}" }));
    expect(repeat.status, JSON.stringify(repeat.body)).toBe(200);
    expect(repeat.body.rotateRepeat).toBe(true);
    const status = await request(app).get(devicePath("status")).set(signedHeaders({ key: rotated, method: "GET", path: devicePath("status") }));
    expect(status.body.code).toBe("device_key_revoked");
    clock.now = () => new Date(rotated.record.revokedAt!.getTime() + BUSINESS_DEVICE_ROTATE_GRACE_MS + 1_000);
    const late = await post(app, devicePath("rotate"), signedHeaders({ key: rotated, method: "POST", path: devicePath("rotate"), body: "{}", timestamp: Math.floor(clock.now().getTime() / 1000) }));
    expect(late.status).toBe(401);
    expect(late.body.code).toBe("device_key_revoked");
    // A key revoked for another reason gets no grace.
    const disconnected = makeKey({ state: "revoked", revokedReason: "disconnected", revokedAt: NOW, replacedByKeyId: successor });
    const second = harness({ keys: [disconnected] });
    const refused = await post(second.app, devicePath("rotate"), signedHeaders({ key: disconnected, method: "POST", path: devicePath("rotate"), body: "{}" }));
    expect(refused.body.code).toBe("device_key_revoked");
  });
});
