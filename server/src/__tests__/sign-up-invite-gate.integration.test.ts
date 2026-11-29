/**
 * Invite-only sign-up, driven through the real Better Auth mount with the gate
 * in front of it, against a migrated Postgres. The gate has to refuse an
 * account before Better Auth writes one, and has to leave every other auth
 * request alone.
 */

import { createHash, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authUsers, createDb, invites } from "@paperclipai/db";
import { SIGN_UP_INVITE_TOKEN_HEADER } from "@paperclipai/shared";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { createBetterAuthHandler, createBetterAuthInstance } from "../auth/better-auth.js";
import {
  inviteOnlySignUpGate,
  isSignUpRequestPath,
  SIGN_UP_INVITE_REQUIRED_CODE,
} from "../auth/sign-up-invite-gate.js";
import { resolveAuthSignUpMode, type Config } from "../config.js";

const ORIGIN = "http://127.0.0.1:41998";
const PASSWORD = "correct-horse-battery-staple";
const HOUR_MS = 60 * 60 * 1000;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

function testConfig(): Config {
  return {
    deploymentMode: "authenticated",
    deploymentExposure: "public",
    authBaseUrlMode: "explicit",
    authPublicBaseUrl: ORIGIN,
    // `invite_only` leaves Better Auth's own switch off; the gate decides.
    authDisableSignUp: false,
    authSignUpMode: "invite_only",
    allowedHostnames: ["127.0.0.1"],
    port: 41998,
  } as unknown as Config;
}

describe("resolveAuthSignUpMode", () => {
  it("keeps the older switch working when no mode is set", () => {
    expect(resolveAuthSignUpMode({ modeFromEnv: undefined, modeFromFile: undefined, legacyDisableSignUp: false })).toBe("open");
    expect(resolveAuthSignUpMode({ modeFromEnv: undefined, modeFromFile: undefined, legacyDisableSignUp: true })).toBe("closed");
  });

  it("prefers the environment, then the config file", () => {
    expect(resolveAuthSignUpMode({ modeFromEnv: " Invite_Only ", modeFromFile: "open", legacyDisableSignUp: true })).toBe("invite_only");
    expect(resolveAuthSignUpMode({ modeFromEnv: "", modeFromFile: "invite_only", legacyDisableSignUp: false })).toBe("invite_only");
  });

  it("fails closed on a value it does not know", () => {
    expect(resolveAuthSignUpMode({ modeFromEnv: "invites", modeFromFile: "open", legacyDisableSignUp: false })).toBe("closed");
  });
});

describe("isSignUpRequestPath", () => {
  it("matches sign-up however it is spelled, and nothing else", () => {
    expect(isSignUpRequestPath("/sign-up/email")).toBe(true);
    expect(isSignUpRequestPath("/Sign-Up/email")).toBe(true);
    expect(isSignUpRequestPath("/sign%2Dup/email")).toBe(true);
    expect(isSignUpRequestPath("/sign-up%")).toBe(true);
    expect(isSignUpRequestPath("/sign-in/email")).toBe(false);
    expect(isSignUpRequestPath("/get-session")).toBe(false);
    expect(isSignUpRequestPath("/request-password-reset")).toBe(false);
  });
});

describeEmbeddedPostgres("invite-only sign-up through the real Better Auth mount", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let db!: ReturnType<typeof createDb>;
  let app!: express.Express;
  const originalEnv = {
    secret: process.env.BETTER_AUTH_SECRET,
    rateLimit: process.env.PAPERCLIP_AUTH_RATE_LIMIT_ENABLED,
  };

  async function createInvite(overrides: Partial<typeof invites.$inferInsert> = {}) {
    const token = `pcp_invite_${randomUUID()}`;
    await db.insert(invites).values({
      tokenHash: createHash("sha256").update(token).digest("hex"),
      allowedJoinTypes: "human",
      expiresAt: new Date(Date.now() + HOUR_MS),
      ...overrides,
    });
    return token;
  }

  function signUp(email: string, token?: string, path = "/api/auth/sign-up/email") {
    const call = request(app).post(path).set("origin", ORIGIN);
    if (token !== undefined) call.set(SIGN_UP_INVITE_TOKEN_HEADER, token);
    return call.send({ email, password: PASSWORD, name: "New Person" });
  }

  async function userEmails() {
    return (await db.select({ email: authUsers.email }).from(authUsers)).map((row) => row.email);
  }

  beforeAll(async () => {
    process.env.BETTER_AUTH_SECRET = "better-auth-secret-for-invite-gate-tests";
    process.env.PAPERCLIP_AUTH_RATE_LIMIT_ENABLED = "false";

    database = await startEmbeddedPostgresTestDatabase("paperclip-sign-up-invite-gate-");
    db = createDb(database.connectionString);

    const auth = createBetterAuthInstance(db, testConfig(), [ORIGIN]);
    app = express();
    // The same order `createApp` uses for `invite_only`.
    app.use("/api/auth", inviteOnlySignUpGate(db));
    app.all("/api/auth/{*authPath}", createBetterAuthHandler(auth));
  }, 30_000);

  afterAll(async () => {
    await database?.cleanup();
    if (originalEnv.secret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = originalEnv.secret;
    if (originalEnv.rateLimit === undefined) delete process.env.PAPERCLIP_AUTH_RATE_LIMIT_ENABLED;
    else process.env.PAPERCLIP_AUTH_RATE_LIMIT_ENABLED = originalEnv.rateLimit;
  });

  it("refuses a sign-up that carries no invite and creates no user", async () => {
    const response = await signUp("scanner@example.com");

    expect(response.status).toBe(403);
    expect(response.body?.code).toBe(SIGN_UP_INVITE_REQUIRED_CODE);
    expect(await userEmails()).not.toContain("scanner@example.com");
  });

  it("refuses an unknown token and an encoded spelling of the path", async () => {
    const unknown = await signUp("unknown@example.com", "pcp_invite_not-a-real-invite");
    expect(unknown.status).toBe(403);

    const encoded = await signUp("encoded@example.com", undefined, "/api/auth/sign%2Dup/email");
    expect(encoded.status).toBe(403);

    const emails = await userEmails();
    expect(emails).not.toContain("unknown@example.com");
    expect(emails).not.toContain("encoded@example.com");
  });

  it.each([
    ["expired", { expiresAt: new Date(Date.now() - HOUR_MS) }],
    ["revoked", { revokedAt: new Date() }],
    ["already accepted", { acceptedAt: new Date() }],
    ["agent-only", { allowedJoinTypes: "agent" }],
  ] as const)("refuses an invite that is %s", async (label, overrides) => {
    const token = await createInvite(overrides);
    const email = `${label.replace(/[^a-z]/g, "")}@example.com`;

    const response = await signUp(email, token);

    expect(response.status).toBe(403);
    expect(await userEmails()).not.toContain(email);
  });

  it("creates the account for an active invite, and sign-in needs no invite", async () => {
    const token = await createInvite({ allowedJoinTypes: "both" });

    const created = await signUp("invited@example.com", token);
    expect(created.status).toBe(200);
    expect(created.body?.user?.email).toBe("invited@example.com");
    expect(await userEmails()).toContain("invited@example.com");

    const signIn = await request(app)
      .post("/api/auth/sign-in/email")
      .set("origin", ORIGIN)
      .send({ email: "invited@example.com", password: PASSWORD });
    expect(signIn.status).toBe(200);
    expect(signIn.body?.user?.email).toBe("invited@example.com");
  });
});
