import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  agentConfigRevisions,
  agentIntegrationGrants,
  agents,
  authUsers,
  companies,
  companyMemberships,
  companySecretBindings,
  companySecretVersions,
  companySecrets,
  createDb,
} from "@paperclipai/db";
import {
  AGENT_INTEGRATION_CATALOG,
  AGENT_INTEGRATION_KEYS,
  agentIntegrationDisplayStatus,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { redactSensitive } from "../middleware/redact-sensitive.js";
import { agentIntegrationRoutes } from "../routes/agent-integrations.js";
import { agentIntegrationService } from "../services/agent-integrations.js";
import { secretService } from "../services/secrets.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("agent integration display status", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  it("derives the shown status from the stored grant and its expiry", () => {
    expect(agentIntegrationDisplayStatus({ grantStatus: null, expiresAt: null, now })).toBe("not_connected");
    expect(agentIntegrationDisplayStatus({ grantStatus: "revoked", expiresAt: null, now })).toBe("not_connected");
    expect(agentIntegrationDisplayStatus({ grantStatus: "partial", expiresAt: null, now })).toBe("partial");
    expect(agentIntegrationDisplayStatus({ grantStatus: "connected", expiresAt: null, now })).toBe("connected");
    expect(agentIntegrationDisplayStatus({ grantStatus: "error", expiresAt: null, now })).toBe("error");
    const inFiveDays = new Date(now.getTime() + 5 * DAY_MS);
    const inThirtyDays = new Date(now.getTime() + 30 * DAY_MS);
    const yesterday = new Date(now.getTime() - DAY_MS);
    expect(agentIntegrationDisplayStatus({ grantStatus: "connected", expiresAt: inFiveDays, now })).toBe("expiring");
    expect(agentIntegrationDisplayStatus({ grantStatus: "connected", expiresAt: inThirtyDays.toISOString(), now })).toBe("connected");
    expect(agentIntegrationDisplayStatus({ grantStatus: "connected", expiresAt: yesterday, now })).toBe("error");
    expect(agentIntegrationDisplayStatus({ grantStatus: "partial", expiresAt: yesterday, now })).toBe("error");
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("agent integrations (agent permissions)", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const secretsTmpDir = path.join(os.tmpdir(), `paperclip-agent-integrations-${randomUUID()}`);

  const companyA = randomUUID();
  const companyB = randomUUID();
  const users = { owner: `u-${randomUUID()}`, operator: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agentActorId = randomUUID();

  const actors: Record<string, Express.Request["actor"]> = {};
  const fetchCalls: Array<{ url: string; authorization: string | null }> = [];
  let respond: () => Response = () => new Response("{}", { status: 200 });
  const fakeFetch: typeof fetch = async (input, init) => {
    fetchCalls.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
    return respond();
  };

  function app() {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      req.actor = actors[String(req.header("x-actor"))] ?? { type: "none", source: "none" };
      next();
    });
    server.use("/api", agentIntegrationRoutes(db, { fetch: fakeFetch }));
    server.use(errorHandler);
    return server;
  }

  async function seedAgent(companyId: string, name: string, env: Record<string, unknown> = {}) {
    const id = randomUUID();
    await db.insert(agents).values({
      id,
      companyId,
      name,
      role: "engineer",
      status: "idle",
      adapterType: "process",
      adapterConfig: { command: "echo", env },
    });
    return id;
  }

  function grantVia(agentId: string, key: string, body: Record<string, unknown>, actor = "owner") {
    return request(app()).post(`/api/agents/${agentId}/integrations/${key}`).set("x-actor", actor).send(body);
  }

  async function agentEnv(agentId: string) {
    const [row] = await db.select({ adapterConfig: agents.adapterConfig }).from(agents).where(eq(agents.id, agentId));
    return ((row?.adapterConfig ?? {}) as { env?: Record<string, unknown> }).env ?? {};
  }

  async function agentBindings(agentId: string) {
    return db
      .select()
      .from(companySecretBindings)
      .where(and(eq(companySecretBindings.targetType, "agent"), eq(companySecretBindings.targetId, agentId)));
  }

  async function grantRow(grantId: string) {
    const [row] = await db.select().from(agentIntegrationGrants).where(eq(agentIntegrationGrants.id, grantId));
    return row!;
  }

  beforeAll(async () => {
    mkdirSync(secretsTmpDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(secretsTmpDir, "master.key");
    const started = await startEmbeddedPostgresTestDatabase("paperclip-agent-integrations-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyA, name: "VPN test", issuePrefix: `I${companyA.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyB, name: "Other company", issuePrefix: `J${companyB.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: companyA, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: companyA, principalType: "user", principalId: users.operator, status: "active", membershipRole: "operator" },
      { companyId: companyB, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values({ id: agentActorId, companyId: companyA, name: "Project Manager", role: "pm", status: "idle" });
    const board = (userId: string, companyId: string, membershipRole: string): Express.Request["actor"] => ({
      type: "board",
      source: "session",
      userId,
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole, status: "active" }],
      isInstanceAdmin: false,
    });
    actors.owner = board(users.owner, companyA, "owner");
    actors.operator = board(users.operator, companyA, "operator");
    actors.ownerB = board(users.ownerB, companyB, "owner");
    actors.agentA = { type: "agent", agentId: agentActorId, companyId: companyA, source: "agent_key" };
    actors.local = { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true };
  }, 60_000);

  beforeEach(() => {
    fetchCalls.length = 0;
    respond = () => new Response("{}", { status: 200 });
  });

  afterAll(async () => {
    await stopDb?.();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(secretsTmpDir, { recursive: true, force: true });
  });

  it("serves the catalog to board users and refuses agents", async () => {
    const res = await request(app()).get("/api/integrations/catalog").set("x-actor", "owner");
    expect(res.status).toBe(200);
    expect(res.body.map((entry: { key: string }) => entry.key)).toEqual([...AGENT_INTEGRATION_KEYS]);
    expect(res.body.find((entry: { key: string }) => entry.key === "adapty").envVars).toEqual([]);
    expect(res.body.find((entry: { key: string }) => entry.key === "digitalocean").instructions.tr.length).toBeGreaterThan(3);
    const denied = await request(app()).get("/api/integrations/catalog").set("x-actor", "agentA");
    expect(denied.status).toBe(403);
  });

  it("grants DigitalOcean: own secret, env binding and grant row, and no response or record carries the value", async () => {
    const agentId = await seedAgent(companyA, "BackendEngineer", { EXISTING_FLAG: { type: "plain", value: "keep" } });
    const token = "dop_v1_backend_SECRET_value_0001";
    const res = await grantVia(agentId, "digitalocean", {
      credentials: { DIGITALOCEAN_ACCESS_TOKEN: token },
      limits: { allowed: ["App Platform yeniden yayınlama"], needsDecision: ["Yeni sunucu açma"] },
    });
    expect(res.status, res.text).toBe(201);
    expect(res.text).not.toContain(token);
    expect(res.body).toMatchObject({
      key: "digitalocean",
      source: "builtin",
      status: "partial",
      statusMessage: "Anahtar kaydedildi, henüz denenmedi.",
      statusCode: "partial_untested",
      grant: {
        status: "partial",
        limits: { allowed: ["App Platform yeniden yayınlama"], needsDecision: ["Yeni sunucu açma"] },
        envVars: [{ name: "DIGITALOCEAN_ACCESS_TOKEN", secret: true, required: true, inAgentEnv: true }],
        grantedBy: { userId: users.owner, name: "owner" },
        lastCheckOk: null,
      },
    });
    // No expiry given: DigitalOcean's 90 renewal days apply.
    const expiresInDays = (new Date(res.body.grant.expiresAt).getTime() - Date.now()) / DAY_MS;
    expect(Math.round(expiresInDays)).toBe(90);

    const grant = await grantRow(res.body.grant.id);
    expect(grant).toMatchObject({ companyId: companyA, agentId, integrationKey: "digitalocean", status: "partial", grantedByUserId: users.owner });
    expect(grant.secretIds).toHaveLength(1);
    const secretId = grant.secretIds[0]!;
    const [secret] = await db.select().from(companySecrets).where(eq(companySecrets.id, secretId));
    expect(secret).toMatchObject({ companyId: companyA, scope: "company", status: "active", name: "BackendEngineer · DigitalOcean" });
    expect(await secretService(db).resolveSecretValue(companyA, secretId, "latest")).toBe(token);
    expect(await agentBindings(agentId)).toEqual([
      expect.objectContaining({ companyId: companyA, secretId, configPath: "env.DIGITALOCEAN_ACCESS_TOKEN" }),
    ]);
    expect(await agentEnv(agentId)).toMatchObject({
      EXISTING_FLAG: { type: "plain", value: "keep" },
      DIGITALOCEAN_ACCESS_TOKEN: { type: "secret_ref", secretId, version: "latest" },
    });

    const list = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    expect(list.status).toBe(200);
    expect(list.body.integrations).toHaveLength(AGENT_INTEGRATION_CATALOG.length);
    expect(list.body.integrations.find((item: { key: string }) => item.key === "digitalocean").status).toBe("partial");
    expect(list.body.integrations.find((item: { key: string }) => item.key === "cloudflare").status).toBe("not_connected");
    expect(list.text).not.toContain(token);

    // The agent's runs receive the key through the existing runtime resolution; another agent cannot.
    const [agentRow] = await db.select().from(agents).where(eq(agents.id, agentId));
    const runtimeContext = { consumerType: "agent" as const, consumerId: agentId, actorType: "agent" as const, actorId: agentId };
    const runtime = await secretService(db).resolveAdapterConfigForRuntime(
      companyA,
      agentRow!.adapterConfig,
      runtimeContext,
      { adapterType: "process" },
    );
    expect(runtime.config.env).toMatchObject({ DIGITALOCEAN_ACCESS_TOKEN: token, EXISTING_FLAG: "keep" });
    expect(runtime.secretKeys.has("DIGITALOCEAN_ACCESS_TOKEN")).toBe(true);
    await expect(secretService(db).resolveAdapterConfigForRuntime(
      companyA,
      agentRow!.adapterConfig,
      { ...runtimeContext, consumerId: agentActorId, actorId: agentActorId },
      { adapterType: "process" },
    )).rejects.toMatchObject({ status: 422 });

    const activity = await db.select().from(activityLog).where(eq(activityLog.entityId, agentId));
    expect(activity.map((row) => row.action)).toEqual(expect.arrayContaining(["agent.integration.granted", "secret.binding.created"]));
    const revisions = await db.select().from(agentConfigRevisions).where(eq(agentConfigRevisions.agentId, agentId));
    expect(revisions.length).toBeGreaterThan(0);
    const versions = await db.select().from(companySecretVersions).where(eq(companySecretVersions.secretId, secretId));
    expect(JSON.stringify({ activity, revisions, grant, secret, versions })).not.toContain(token);
  });

  it("gives each agent its own secret and refuses a second active grant", async () => {
    const panel = await seedAgent(companyA, "PanelEngineer");
    const qa = await seedAgent(companyA, "QA");
    const first = await grantVia(panel, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_panel_SECRET" } });
    const second = await grantVia(qa, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_qa_SECRET" } });
    expect(first.status, first.text).toBe(201);
    expect(second.status, second.text).toBe(201);
    const [panelGrant, qaGrant] = [await grantRow(first.body.grant.id), await grantRow(second.body.grant.id)];
    expect(panelGrant.secretIds[0]).not.toBe(qaGrant.secretIds[0]);
    expect((await agentBindings(panel)).map((binding) => binding.secretId)).toEqual(panelGrant.secretIds);
    expect((await agentBindings(qa)).map((binding) => binding.secretId)).toEqual(qaGrant.secretIds);
    expect(await secretService(db).resolveSecretValue(companyA, qaGrant.secretIds[0]!, "latest")).toBe("dop_v1_qa_SECRET");

    const secretCount = (await db.select().from(companySecrets).where(eq(companySecrets.companyId, companyA))).length;
    const duplicate = await grantVia(panel, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_panel_again" } });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe("agent_integration_exists");
    expect((await db.select().from(companySecrets).where(eq(companySecrets.companyId, companyA))).length).toBe(secretCount);
  });

  it("lets only one of two simultaneous grants win and removes the loser's secret", async () => {
    const agentId = await seedAgent(companyA, "RaceEngineer");
    const secretsBefore = (await db.select().from(companySecrets).where(eq(companySecrets.companyId, companyA))).length;
    const results = await Promise.all([
      grantVia(agentId, "cloudflare", { credentials: { CLOUDFLARE_API_TOKEN: "cf_race_one_SECRET" } }),
      grantVia(agentId, "cloudflare", { credentials: { CLOUDFLARE_API_TOKEN: "cf_race_two_SECRET" } }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const loser = results.find((res) => res.status === 409)!;
    expect(loser.text).not.toContain("_SECRET");
    const grants = await db.select().from(agentIntegrationGrants).where(eq(agentIntegrationGrants.agentId, agentId));
    expect(grants).toHaveLength(1);
    const secretsAfter = await db.select().from(companySecrets).where(eq(companySecrets.companyId, companyA));
    expect(secretsAfter.length).toBe(secretsBefore + 1);
    expect((await agentBindings(agentId)).map((binding) => binding.secretId)).toEqual(grants[0]!.secretIds);
  });

  it("shows a variable set by hand before the grant and replaces it when the permission is given", async () => {
    const agentId = await seedAgent(companyA, "LegacyBackend", { DIGITALOCEAN_ACCESS_TOKEN: { type: "plain", value: "dop_v1_by_hand_SECRET" } });
    const before = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    const digitalocean = before.body.integrations.find((item: { key: string }) => item.key === "digitalocean");
    expect(digitalocean).toMatchObject({ status: "not_connected", unmanagedEnvVars: ["DIGITALOCEAN_ACCESS_TOKEN"], grant: null });
    expect(before.text).not.toContain("dop_v1_by_hand_SECRET");

    const granted = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_managed_SECRET" } });
    expect(granted.status, granted.text).toBe(201);
    expect(granted.body.unmanagedEnvVars).toEqual([]);
    expect(await agentEnv(agentId)).toMatchObject({ DIGITALOCEAN_ACCESS_TOKEN: { type: "secret_ref" } });
    const [activity] = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, agentId), eq(activityLog.action, "agent.integration.granted")));
    expect(activity!.details).toMatchObject({ replacedVariables: ["DIGITALOCEAN_ACCESS_TOKEN"] });
  });

  it("checks DigitalOcean through the agent's binding: 200 is connected, 401 is error, and the read is recorded", async () => {
    const agentId = await seedAgent(companyA, "OpsEngineer");
    const token = "dop_v1_ops_SECRET_check";
    const granted = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: token } });
    const grantId = granted.body.grant.id as string;
    const secretId = (await grantRow(grantId)).secretIds[0]!;

    respond = () => new Response(JSON.stringify({ account: { status: "active" } }), { status: 200 });
    const ok = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body).toMatchObject({
      status: "connected",
      statusMessage: "DigitalOcean anahtarı çalışıyor.",
      statusCode: "provider_ok",
      statusParams: { system: "DigitalOcean" },
      grant: { status: "connected", lastCheckOk: true, lastCheckCode: "provider_ok", lastCheckParams: { system: "DigitalOcean" } },
    });
    expect(fetchCalls).toEqual([{ url: "https://api.digitalocean.com/v2/account", authorization: `Bearer ${token}` }]);
    expect(ok.text).not.toContain(token);
    const events = await secretService(db).listAccessEvents(companyA, secretId);
    expect(events[0]).toMatchObject({
      outcome: "success",
      consumerType: "agent",
      consumerId: agentId,
      actorType: "user",
      actorId: users.owner,
      configPath: "env.DIGITALOCEAN_ACCESS_TOKEN",
    });

    respond = () => new Response(JSON.stringify({ id: "Unauthorized", message: "Unable to authenticate you" }), { status: 401 });
    const bad = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(bad.status).toBe(200);
    expect(bad.body).toMatchObject({
      status: "error",
      statusCode: "provider_rejected",
      statusParams: { system: "DigitalOcean", status: 401 },
      grant: { status: "error", lastCheckOk: false, lastCheckCode: "provider_rejected" },
    });
    expect(bad.body.statusMessage).toContain("401");
    expect(bad.text).not.toContain(token);
    expect(await grantRow(grantId)).toMatchObject({ status: "error", lastCheckOk: false });

    respond = () => {
      throw new TypeError("network down");
    };
    const unreachable = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(unreachable.body).toMatchObject({ status: "error", statusCode: "provider_unreachable", grant: { lastCheckOk: false } });

    const tested = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, agentId), eq(activityLog.action, "agent.integration.tested")));
    expect(tested).toHaveLength(3);
    expect(tested.map((row) => (row.details as { messageCode?: string }).messageCode).sort()).toEqual([
      "provider_ok",
      "provider_rejected",
      "provider_unreachable",
    ]);
    expect(JSON.stringify(tested)).not.toContain(token);
  });

  it("checks Cloudflare with the token verify endpoint", async () => {
    const agentId = await seedAgent(companyA, "EdgeEngineer");
    const token = "cf_SECRET_token_value";
    const granted = await grantVia(agentId, "cloudflare", { credentials: { CLOUDFLARE_API_TOKEN: token } });
    expect(granted.status, granted.text).toBe(201);
    const grantId = granted.body.grant.id as string;

    respond = () => new Response(JSON.stringify({ success: true, result: { id: "t", status: "active" } }), { status: 200 });
    const ok = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(ok.body).toMatchObject({ status: "connected", grant: { lastCheckOk: true } });
    expect(fetchCalls).toEqual([
      { url: "https://api.cloudflare.com/client/v4/user/tokens/verify", authorization: `Bearer ${token}` },
    ]);

    respond = () => new Response(JSON.stringify({ success: true, result: { id: "t", status: "expired" } }), { status: 200 });
    const expired = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(expired.body).toMatchObject({ status: "error", statusCode: "token_expired", grant: { lastCheckOk: false } });

    respond = () => new Response(JSON.stringify({ success: false, errors: [{ code: 1000, message: "Invalid API Token" }] }), { status: 401 });
    const rejected = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(rejected.body).toMatchObject({ status: "error", grant: { lastCheckOk: false } });
    expect(rejected.text).not.toContain(token);
  });

  it("records a system without an automatic check as connected and keeps identifiers as plain values", async () => {
    const agentId = await seedAgent(companyA, "SecurefieldiOS");
    const privateKey = "-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49AgEG_SECRET_APPLE_KEY\n-----END PRIVATE KEY-----";
    const res = await grantVia(agentId, "apple_ads", {
      credentials: {
        APPLE_ADS_CLIENT_ID: "SEARCHADS.client-1",
        APPLE_ADS_TEAM_ID: "SEARCHADS.team-1",
        APPLE_ADS_KEY_ID: "key-1",
        APPLE_ADS_ORG_ID: "1234567",
        APPLE_ADS_PRIVATE_KEY: privateKey,
      },
    });
    expect(res.status, res.text).toBe(201);
    expect(res.text).not.toContain("SECRET_APPLE_KEY");
    expect(res.body).toMatchObject({
      status: "connected",
      statusMessage: "Otomatik deneme yok",
      statusCode: "no_auto_test",
      grant: { status: "connected", lastCheckMessage: "Otomatik deneme yok", lastCheckCode: "no_auto_test" },
    });
    const grant = await grantRow(res.body.grant.id);
    expect(grant.secretIds).toHaveLength(1);
    expect(await agentEnv(agentId)).toMatchObject({
      APPLE_ADS_ORG_ID: { type: "plain", value: "1234567" },
      APPLE_ADS_KEY_ID: { type: "plain", value: "key-1" },
      APPLE_ADS_PRIVATE_KEY: { type: "secret_ref", secretId: grant.secretIds[0] },
    });
    expect(JSON.stringify(await agentEnv(agentId))).not.toContain("SECRET_APPLE_KEY");

    const untestable = await request(app()).post(`/api/agent-integrations/${grant.id}/test`).set("x-actor", "owner");
    expect(untestable.status).toBe(422);
    expect(untestable.body.code).toBe("agent_integration_test_unavailable");

    // A key pasted into an identifier field is refused and never stored in plain text.
    const other = await seedAgent(companyA, "SecurezoneiOS");
    const misplaced = await grantVia(other, "apple_ads", {
      credentials: {
        APPLE_ADS_CLIENT_ID: "SEARCHADS.client-2",
        APPLE_ADS_TEAM_ID: "SEARCHADS.team-2",
        APPLE_ADS_KEY_ID: privateKey,
        APPLE_ADS_ORG_ID: "7654321",
        APPLE_ADS_PRIVATE_KEY: privateKey,
      },
    });
    expect(misplaced.status).toBe(422);
    expect(misplaced.body.code).toBe("agent_integration_identifier_invalid");
    expect(misplaced.text).not.toContain("SECRET_APPLE_KEY");
    expect(await agentEnv(other)).toEqual({});
    expect(await db.select().from(agentIntegrationGrants).where(eq(agentIntegrationGrants.agentId, other))).toEqual([]);
  });

  it("grants Adapty and GitHub as recorded permissions with no stored value", async () => {
    const agentId = await seedAgent(companyA, "AdaptyDesigner", { KEEP: { type: "plain", value: "1" } });
    const res = await grantVia(agentId, "adapty", { limits: { allowed: ["Taslak akış"], needsDecision: ["Yayına alma"] } });
    expect(res.status, res.text).toBe(201);
    expect(res.body).toMatchObject({ key: "adapty", status: "connected", grant: { envVars: [], status: "connected" } });
    expect((await grantRow(res.body.grant.id)).secretIds).toEqual([]);
    expect(await agentEnv(agentId)).toEqual({ KEEP: { type: "plain", value: "1" } });

    const withKey = await grantVia(agentId, "github", { credentials: { GITHUB_TOKEN: "ghp_SECRET" } });
    expect(withKey.status).toBe(422);
    expect(withKey.body.code).toBe("agent_integration_keyless");
    expect(withKey.text).not.toContain("ghp_SECRET");

    const rotate = await request(app()).post(`/api/agent-integrations/${res.body.grant.id}/rotate`).set("x-actor", "owner")
      .send({ credentials: { ADAPTY_KEY: "x" } });
    expect(rotate.status).toBe(422);
    expect(rotate.body.code).toBe("agent_integration_keyless");
  });

  it("shows expiring within 14 days and error once expired", async () => {
    const agentId = await seedAgent(companyA, "FirebaseReader");
    const soon = new Date(Date.now() + 5 * DAY_MS).toISOString();
    const res = await grantVia(agentId, "firebase", {
      credentials: { FIREBASE_PROJECT_ID: "securefield-app", FIREBASE_SERVICE_ACCOUNT_JSON: "{\"private_key\":\"SECRET_FIREBASE\"}" },
      expiresAt: soon,
    });
    expect(res.status, res.text).toBe(201);
    expect(res.body.status).toBe("expiring");
    expect(res.body.statusMessage).toContain("gün içinde");
    expect(res.body).toMatchObject({ statusCode: "expiring", statusParams: { days: 5 } });
    expect(res.text).not.toContain("SECRET_FIREBASE");

    await db.update(agentIntegrationGrants)
      .set({ expiresAt: new Date(Date.now() - DAY_MS) })
      .where(eq(agentIntegrationGrants.id, res.body.grant.id));
    const list = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    const firebase = list.body.integrations.find((item: { key: string }) => item.key === "firebase");
    expect(firebase.status).toBe("error");
    expect(firebase.statusMessage).toContain("süresi doldu");
    expect(firebase.statusCode).toBe("expired");

    const past = await grantVia(await seedAgent(companyA, "Late"), "firebase", {
      credentials: { FIREBASE_PROJECT_ID: "p", FIREBASE_SERVICE_ACCOUNT_JSON: "{}" },
      expiresAt: new Date(Date.now() - DAY_MS).toISOString(),
    });
    expect(past.status).toBe(422);
    expect(past.body.code).toBe("agent_integration_expiry_invalid");
  });

  it("rotates to a new secret version on the same binding and goes back to partial", async () => {
    const agentId = await seedAgent(companyA, "RotatingEngineer");
    const granted = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_first_SECRET" } });
    const grantId = granted.body.grant.id as string;
    const secretId = (await grantRow(grantId)).secretIds[0]!;
    await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect((await grantRow(grantId)).status).toBe("connected");

    const rotated = await request(app()).post(`/api/agent-integrations/${grantId}/rotate`).set("x-actor", "owner")
      .send({ credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_second_SECRET" } });
    expect(rotated.status, rotated.text).toBe(200);
    expect(rotated.text).not.toContain("dop_v1_second_SECRET");
    expect(rotated.body).toMatchObject({ status: "partial", grant: { status: "partial", lastCheckOk: null, lastCheckedAt: null } });
    const [secret] = await db.select().from(companySecrets).where(eq(companySecrets.id, secretId));
    expect(secret!.latestVersion).toBe(2);
    expect(await secretService(db).resolveSecretValue(companyA, secretId, "latest")).toBe("dop_v1_second_SECRET");
    expect((await agentBindings(agentId)).map((binding) => binding.secretId)).toEqual([secretId]);
    expect((await grantRow(grantId)).secretIds).toEqual([secretId]);

    fetchCalls.length = 0;
    await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(fetchCalls[0]?.authorization).toBe("Bearer dop_v1_second_SECRET");

    const unknown = await request(app()).post(`/api/agent-integrations/${grantId}/rotate`).set("x-actor", "owner")
      .send({ credentials: { SOMETHING_ELSE: "x" } });
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe("agent_integration_unknown_variables");

    // Someone took the variable out of the agent by hand: it shows as an error and renewing puts it back.
    const [row] = await db.select({ adapterConfig: agents.adapterConfig }).from(agents).where(eq(agents.id, agentId));
    const config = row!.adapterConfig as { env: Record<string, unknown> };
    const { DIGITALOCEAN_ACCESS_TOKEN: _removed, ...restEnv } = config.env;
    await db.update(agents).set({ adapterConfig: { ...config, env: restEnv } }).where(eq(agents.id, agentId));
    const broken = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    const brokenState = broken.body.integrations.find((item: { key: string }) => item.key === "digitalocean");
    expect(brokenState).toMatchObject({
      status: "error",
      statusCode: "missing_env",
      statusParams: { names: "DIGITALOCEAN_ACCESS_TOKEN" },
      grant: { envVars: [{ name: "DIGITALOCEAN_ACCESS_TOKEN", inAgentEnv: false }] },
    });
    const repaired = await request(app()).post(`/api/agent-integrations/${grantId}/rotate`).set("x-actor", "owner")
      .send({ credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_third_SECRET" } });
    expect(repaired.status, repaired.text).toBe(200);
    expect(repaired.body).toMatchObject({ status: "partial", grant: { envVars: [{ inAgentEnv: true }] } });
    expect(await agentEnv(agentId)).toMatchObject({ DIGITALOCEAN_ACCESS_TOKEN: { type: "secret_ref", secretId } });
    expect((await agentBindings(agentId)).map((binding) => binding.configPath)).toEqual(["env.DIGITALOCEAN_ACCESS_TOKEN"]);
    const rotatedActivity = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, agentId), eq(activityLog.action, "agent.integration.rotated")));
    expect(rotatedActivity).toHaveLength(2);
    expect(JSON.stringify(rotatedActivity)).not.toContain("_SECRET");
    expect(rotatedActivity.some((item) => (item.details as { reboundVariables?: string[] }).reboundVariables?.length === 1)).toBe(true);
  });

  it("revokes: removes the env binding, archives the secret, keeps its history and allows a new grant", async () => {
    const agentId = await seedAgent(companyA, "RevokedEngineer", { EXISTING_FLAG: { type: "plain", value: "keep" } });
    const granted = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_revoke_SECRET" } });
    const grantId = granted.body.grant.id as string;
    const secretId = (await grantRow(grantId)).secretIds[0]!;
    await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(await secretService(db).listAccessEvents(companyA, secretId)).toHaveLength(1);

    const revoked = await request(app()).delete(`/api/agent-integrations/${grantId}`).set("x-actor", "owner");
    expect(revoked.status, revoked.text).toBe(200);
    expect(revoked.body.integration).toMatchObject({ key: "digitalocean", status: "not_connected", grant: null });
    expect(revoked.body.message).toContain("DigitalOcean");
    expect(revoked.body).toMatchObject({ messageCode: "revoked_keyed", messageParams: { system: "DigitalOcean" } });
    expect(await agentBindings(agentId)).toEqual([]);
    expect(await agentEnv(agentId)).toEqual({ EXISTING_FLAG: { type: "plain", value: "keep" } });
    expect(await grantRow(grantId)).toMatchObject({ status: "revoked", revokedByUserId: users.owner });
    expect((await grantRow(grantId)).revokedAt).toBeInstanceOf(Date);
    const [secret] = await db.select().from(companySecrets).where(eq(companySecrets.id, secretId));
    expect(secret!.status).toBe("archived");
    expect(secret!.name).toContain("kaldırıldı");
    expect(await secretService(db).listAccessEvents(companyA, secretId)).toHaveLength(1);
    await expect(secretService(db).resolveSecretValue(companyA, secretId, "latest")).rejects.toMatchObject({ status: 422 });

    const again = await request(app()).delete(`/api/agent-integrations/${grantId}`).set("x-actor", "owner");
    expect(again.status).toBe(409);
    const testRevoked = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(testRevoked.status).toBe(409);

    const regrant = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_new_SECRET" } });
    expect(regrant.status, regrant.text).toBe(201);
    const newSecretId = (await grantRow(regrant.body.grant.id)).secretIds[0]!;
    expect(newSecretId).not.toBe(secretId);
    const [newSecret] = await db.select().from(companySecrets).where(eq(companySecrets.id, newSecretId));
    expect(newSecret!.name).toBe("RevokedEngineer · DigitalOcean");
    const revokedActivity = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, agentId), eq(activityLog.action, "agent.integration.revoked")));
    expect(revokedActivity).toHaveLength(1);
  });

  it("refuses agents, lets members who are not owner or admin only read, and refuses other companies", async () => {
    const agentId = await seedAgent(companyA, "Guarded");
    const otherAgent = await seedAgent(companyB, "OtherCompanyAgent");
    const body = { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_guard_SECRET" } };

    expect((await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "agentA")).status).toBe(403);
    expect((await request(app()).get(`/api/agents/${agentId}/integrations/brief`).set("x-actor", "agentA")).status).toBe(403);
    expect((await grantVia(agentId, "digitalocean", body, "agentA")).status).toBe(403);
    expect((await request(app()).get(`/api/companies/${companyA}/agent-integrations`).set("x-actor", "agentA")).status).toBe(403);
    // A member who is not owner or admin sees the permissions but cannot change them.
    const memberView = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "operator");
    expect(memberView.status).toBe(200);
    expect(memberView.body.canManage).toBe(false);
    const memberMatrix = await request(app()).get(`/api/companies/${companyA}/agent-integrations`).set("x-actor", "operator");
    expect(memberMatrix.status).toBe(200);
    expect(memberMatrix.body.canManage).toBe(false);
    expect((await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner")).body.canManage).toBe(true);
    expect((await grantVia(agentId, "digitalocean", body, "operator")).status).toBe(403);
    expect((await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "nobody")).status).toBe(401);
    expect((await request(app()).get("/api/integrations/catalog").set("x-actor", "nobody")).status).toBe(401);

    expect((await request(app()).get(`/api/agents/${otherAgent}/integrations`).set("x-actor", "owner")).status).toBe(404);
    expect((await request(app()).get(`/api/agents/${otherAgent}/integrations/brief`).set("x-actor", "owner")).status).toBe(404);
    expect((await grantVia(otherAgent, "digitalocean", body)).status).toBe(404);
    expect((await request(app()).get(`/api/companies/${companyB}/agent-integrations`).set("x-actor", "owner")).status).toBe(403);
    const otherGrant = await grantVia(otherAgent, "adapty", {}, "ownerB");
    expect(otherGrant.status, otherGrant.text).toBe(201);
    expect((await request(app()).post(`/api/agent-integrations/${otherGrant.body.grant.id}/test`).set("x-actor", "owner")).status).toBe(404);
    expect((await request(app()).delete(`/api/agent-integrations/${otherGrant.body.grant.id}`).set("x-actor", "owner")).status).toBe(404);
    expect((await request(app()).post(`/api/agent-integrations/${otherGrant.body.grant.id}/rotate`).set("x-actor", "owner")
      .send(body)).status).toBe(404);
    await expect(agentIntegrationService(db).grant({
      companyId: companyA,
      agentId: otherAgent,
      key: "adapty",
      values: {},
      actorUserId: users.owner,
    })).rejects.toMatchObject({ status: 404 });
    expect(await db.select().from(agentIntegrationGrants).where(eq(agentIntegrationGrants.agentId, agentId))).toEqual([]);

    expect((await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "local")).status).toBe(200);
  });

  it("validates the integration, variable names and values", async () => {
    const agentId = await seedAgent(companyA, "Validated");
    const unknownKey = await grantVia(agentId, "heroku", { credentials: {} });
    expect(unknownKey.status).toBe(404);
    const missing = await grantVia(agentId, "app_store_connect", { credentials: { APP_STORE_CONNECT_KEY_ID: "ABC123" } });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: "agent_integration_missing_values" });
    const unknownVar = await grantVia(agentId, "digitalocean", {
      credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_x_SECRET", DO_TOKEN: "dop_v1_y_SECRET" },
    });
    expect(unknownVar.status).toBe(422);
    expect(unknownVar.body.code).toBe("agent_integration_unknown_variables");
    expect(unknownVar.text).not.toContain("_SECRET");
    const empty = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "   " } });
    expect(empty.status).toBe(400);
    const extra = await grantVia(agentId, "digitalocean", { credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_z_SECRET" }, values: {} });
    expect(extra.status).toBe(400);
    expect(extra.text).not.toContain("dop_v1_z_SECRET");
    expect(await db.select().from(agentIntegrationGrants).where(eq(agentIntegrationGrants.agentId, agentId))).toEqual([]);
    expect(await agentEnv(agentId)).toEqual({});
  });

  it("lists agents × systems for the company only", async () => {
    const agentId = await seedAgent(companyA, "MatrixAgent");
    await grantVia(agentId, "github", {});
    const otherAgent = await seedAgent(companyB, "MatrixOther");
    const res = await request(app()).get(`/api/companies/${companyA}/agent-integrations`).set("x-actor", "owner");
    expect(res.status, res.text).toBe(200);
    expect(res.body.integrations.map((item: { key: string }) => item.key)).toEqual([...AGENT_INTEGRATION_KEYS]);
    const row = res.body.agents.find((item: { agentId: string }) => item.agentId === agentId);
    expect(row.integrations.github).toMatchObject({ status: "connected" });
    expect(row.integrations.digitalocean).toEqual({ status: "not_connected", grantId: null, expiresAt: null });
    expect(res.body.agents.some((item: { agentId: string }) => item.agentId === otherAgent)).toBe(false);
    expect(res.text).not.toContain("SECRET");
  });

  it("keeps catalog identifiers valid in strict secret mode and redacts request bodies in failure logs", async () => {
    const identifiers = Object.fromEntries(
      AGENT_INTEGRATION_CATALOG.flatMap((entry) =>
        entry.envVars.filter((envVar) => !envVar.secret).map((envVar) => [envVar.name, { type: "plain", value: "id-1" }])),
    );
    expect(Object.keys(identifiers).length).toBeGreaterThan(0);
    // A later agent edit re-validates the whole env in strict mode; plain identifiers must pass.
    await expect(secretService(db).normalizeEnvBindingsForPersistence(companyA, identifiers, { strictMode: true }))
      .resolves.toMatchObject(identifiers);
    await expect(secretService(db).normalizeEnvBindingsForPersistence(
      companyA,
      { DIGITALOCEAN_ACCESS_TOKEN: { type: "plain", value: "x" } },
      { strictMode: true },
    )).rejects.toMatchObject({ status: 422 });
    expect(JSON.stringify(redactSensitive({ credentials: { DIGITALOCEAN_ACCESS_TOKEN: "dop_v1_LOGGED_SECRET" } })))
      .not.toContain("dop_v1_LOGGED_SECRET");
  });
});
