import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { and, eq, isNull, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  agentIntegrationGrants,
  agents,
  authUsers,
  companies,
  companyIntegrationDefinitions,
  companyMemberships,
  createDb,
} from "@paperclipai/db";
import {
  AGENT_INTEGRATION_CATALOG,
  AGENT_INTEGRATION_MESSAGE_CODES,
  createCompanyIntegrationDefinitionSchema,
  customAgentIntegrationKeyFromName,
  isAgentIntegrationKey,
  isReservedAgentIntegrationEnvName,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { agentIntegrationRoutes } from "../routes/agent-integrations.js";
import { composeAgentPermissionBrief } from "../services/agent-integration-brief.js";
import { agentIntegrationMessage, parseAgentIntegrationMessage } from "../services/agent-integration-messages.js";
import { deliverAgentRunBrief, withRunBrief } from "../services/agent-integration-run-brief.js";
import { secretService } from "../services/secrets.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("agent integration messages", () => {
  it("writes every code as Turkish text and reads the stored text back into the same code and parameters", () => {
    const params = { system: "Örnek Sistem", status: 503, names: "A_KEY, B_ID", days: 7 };
    for (const code of AGENT_INTEGRATION_MESSAGE_CODES) {
      const message = agentIntegrationMessage(code, params);
      expect(message.text.length, code).toBeGreaterThan(0);
      expect(message.text, code).not.toMatch(/\{(system|status|names|days)\}/);
      const parsed = parseAgentIntegrationMessage(message.text);
      expect(parsed?.code, code).toBe(code);
      for (const [name, value] of Object.entries(parsed?.params ?? {})) {
        expect(params[name as keyof typeof params], `${code}.${name}`).toBe(value);
      }
    }
  });

  it("uses the informal register and keeps unknown stored wording without a code", () => {
    const texts = AGENT_INTEGRATION_MESSAGE_CODES.map((code) => agentIntegrationMessage(code, { system: "X", status: 401, names: "A", days: 2 }).text);
    // The formal imperative ("-yin/-in" endings such as yenileyin, deneyin, girin, silin) is gone.
    expect(texts.join(" ")).not.toMatch(/\b(yenileyin|deneyin|girin|silin|ekleyin|bağlamayın)\b/);
    expect(parseAgentIntegrationMessage("Bir sağlayıcının kendi sözleri")).toBeNull();
    expect(parseAgentIntegrationMessage(null)).toBeNull();
  });
});

describe("agent permission brief text", () => {
  const now = new Date("2026-11-26T12:00:00Z");

  it("is null when nothing is held, so runs get nothing", () => {
    expect(composeAgentPermissionBrief([])).toBeNull();
    expect(composeAgentPermissionBrief([{
      name: "X", status: "not_connected", keyType: "api_token", keyless: false, variables: [], allowed: [], needsDecision: [],
      note: null, expiresAt: null, reasonCode: null,
    }])).toBeNull();
  });

  it("names the system, its state, variable names, limits and expiry warnings in plain Turkish", () => {
    const items: Parameters<typeof composeAgentPermissionBrief>[0] = [
      {
        name: "DigitalOcean", status: "expiring", keyType: "api_token", keyless: false,
        variables: ["DIGITALOCEAN_ACCESS_TOKEN"], allowed: ["Kayıtları okuma", "Yeniden yayınlama."],
        needsDecision: ["Silme"], note: "Yalnız VPN uygulaması", expiresAt: new Date(now.getTime() + 8 * DAY_MS), reasonCode: null,
      },
      {
        name: "Adapty", status: "connected", keyType: "device_session", keyless: true,
        variables: [], allowed: [], needsDecision: [], note: null, expiresAt: null, reasonCode: null,
      },
      {
        name: "Firebase", status: "error", keyType: "service_account", keyless: false,
        variables: ["FIREBASE_PROJECT_ID"], allowed: ["Okuma"], needsDecision: [], note: null, expiresAt: null, reasonCode: "expired",
      },
    ];
    const text = composeAgentPermissionBrief(items)!;
    expect(text.split("\n")[0]).toBe("## Yetkilerin");
    expect(text).toContain("- DigitalOcean (bağlı, süresi doluyor) · ortam değişkeni: DIGITALOCEAN_ACCESS_TOKEN");
    expect(text).toContain("  Kendi başına yapabilirsin: Kayıtları okuma; Yeniden yayınlama.");
    expect(text).toContain("  Önce karar iste: Silme.");
    expect(text).toContain("  Not: Yalnız VPN uygulaması.");
    expect(text).toContain("  Uyarı: anahtarın süresi 4 Aralık 2026 tarihinde doluyor (Türkiye saati); yenilenmesi için görevde haber ver.");
    expect(text).toContain("- Adapty (bağlı) · anahtar yok; çalıştığın cihazdaki oturumla erişirsin");
    expect(text).toContain("  Sınır yazılmamış; emin olmadığın işte önce karar iste.");
    expect(text).toContain("- Firebase (çalışmıyor)");
    expect(text).toContain("bu yetki şu an çalışmıyor (anahtarın süresi doldu)");
    // No day count: the same permissions give the same text on every run (a stable run context digest).
    expect(text).not.toMatch(/gün içinde/);
    expect(composeAgentPermissionBrief(items)).toBe(text);
  });

  it("names the expiry day in Turkey time, as the owner's screens show it", () => {
    // 22:30 UTC on 4 December is already 5 December in Turkey.
    const text = composeAgentPermissionBrief([{
      name: "Cloudflare", status: "expiring", keyType: "api_token", keyless: false, variables: ["CLOUDFLARE_API_TOKEN"],
      allowed: [], needsDecision: [], note: null, expiresAt: new Date("2026-12-04T22:30:00Z"), reasonCode: null,
    }])!;
    expect(text).toContain("anahtarın süresi 5 Aralık 2026 tarihinde doluyor (Türkiye saati)");
  });
});

describe("company-defined variable names", () => {
  const parse = (name: string, secret = false) =>
    createCompanyIntegrationDefinitionSchema.safeParse({ name: "Kontrol", envVars: [{ name, secret }] });

  it("refuses names that change how a program starts or what it loads", () => {
    for (const name of [
      "BASH_ENV", "ENV", "PROMPT_COMMAND", "IFS", "JAVA_TOOL_OPTIONS", "PERL5OPT", "PERL5LIB", "RUBYOPT", "RUBYLIB",
      "GOOGLE_APPLICATION_CREDENTIALS", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "KUBECONFIG", "DOCKER_HOST",
      "GIT_DIR", "GIT_EXEC_PATH", "GIT_CONFIG_COUNT", "NPM_CONFIG_REGISTRY", "PIP_INDEX_URL", "XDG_CONFIG_HOME",
      "PAPERCLIP_API_URL", "NODE_OPTIONS", "LD_PRELOAD", "PATH",
    ]) {
      expect(isReservedAgentIntegrationEnvName(name), name).toBe(true);
      expect(parse(name).success, name).toBe(false);
    }
    // _JAVA_OPTIONS never passes the name pattern (it starts with "_").
    expect(parse("_JAVA_OPTIONS").success).toBe(false);
  });

  it("keeps ordinary system names allowed", () => {
    for (const name of ["JIRA_BASE_URL", "GITLAB_URL", "SENTRY_ORG", "ENVIRONMENT_NAME", "PIPELINE_ID", "DOCKERHUB_USER"]) {
      expect(isReservedAgentIntegrationEnvName(name), name).toBe(false);
      expect(parse(name).success, name).toBe(true);
    }
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("company-defined systems, the run summary and permission events", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const secretsTmpDir = path.join(os.tmpdir(), `paperclip-agent-integration-definitions-${randomUUID()}`);

  const companyA = randomUUID();
  const companyB = randomUUID();
  const users = { owner: `u-${randomUUID()}`, operator: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agentActorId = randomUUID();
  const actors: Record<string, Express.Request["actor"]> = {};
  let fetchCalls = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response("{}", { status: 200 });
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

  async function agentEnv(agentId: string) {
    const [row] = await db.select({ adapterConfig: agents.adapterConfig }).from(agents).where(eq(agents.id, agentId));
    return ((row?.adapterConfig ?? {}) as { env?: Record<string, unknown> }).env ?? {};
  }

  function define(body: Record<string, unknown>, actor = "owner", companyId = companyA) {
    return request(app()).post(`/api/companies/${companyId}/integration-definitions`).set("x-actor", actor).send(body);
  }

  const sentry = {
    name: "Sentry Hata Kayıtları",
    description: "Hata kayıtlarını okumak.",
    envVars: [
      { name: "SENTRY_AUTH_TOKEN", label: { tr: "Erişim anahtarı", en: "Auth token" }, secret: true, required: true },
      { name: "SENTRY_ORG", label: { tr: "Kuruluş", en: "" }, secret: false, required: true },
      { name: "SENTRY_REGION", secret: false, required: false },
    ],
    instructions: { tr: ["sentry.io'da Settings → Auth Tokens sayfasını aç."], en: [] },
    recommendedLimits: {
      allowed: [{ tr: "Hata kayıtlarını okuma", en: "Reading error events" }],
      needsDecision: [{ tr: "Ayar değiştirme ve silme", en: "" }],
    },
    renewDays: 90,
  };

  beforeAll(async () => {
    mkdirSync(secretsTmpDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(secretsTmpDir, "master.key");
    const started = await startEmbeddedPostgresTestDatabase("paperclip-agent-integration-definitions-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyA, name: "VPN test", issuePrefix: `K${companyA.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyB, name: "Other company", issuePrefix: `L${companyB.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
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
  }, 60_000);

  beforeEach(() => {
    fetchCalls = 0;
  });

  afterAll(async () => {
    await stopDb?.();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(secretsTmpDir, { recursive: true, force: true });
  });

  it("derives a URL-safe custom key from a Turkish name", () => {
    expect(customAgentIntegrationKeyFromName("Sentry Hata Kayıtları")).toBe("custom-sentry-hata-kayitlari");
    expect(customAgentIntegrationKeyFromName("İş Takibi / Jira")).toBe("custom-is-takibi-jira");
    expect(customAgentIntegrationKeyFromName("***")).toBe("custom-system");
    expect(isAgentIntegrationKey("custom-sentry")).toBe(true);
    expect(isAgentIntegrationKey("custom-")).toBe(false);
    expect(isAgentIntegrationKey("Custom-Jira")).toBe(false);
    expect(isAgentIntegrationKey("heroku")).toBe(false);
  });

  it("defines a system: owners and admins only, logged, and every agent of the company sees it", async () => {
    expect((await define(sentry, "operator")).status).toBe(403);
    expect((await define(sentry, "agentA")).status).toBe(403);
    expect((await define(sentry, "ownerB")).status).toBe(403);
    expect((await define(sentry, "nobody")).status).toBe(401);

    const created = await define(sentry);
    expect(created.status, created.text).toBe(201);
    expect(created.body).toMatchObject({
      companyId: companyA,
      key: "custom-sentry-hata-kayitlari",
      name: "Sentry Hata Kayıtları",
      renewDays: 90,
      archivedAt: null,
      agents: [],
      envVars: [
        { name: "SENTRY_AUTH_TOKEN", secret: true, required: true, label: { tr: "Erişim anahtarı", en: "Auth token" } },
        // An empty language is filled from the other one; a missing label is the variable name.
        { name: "SENTRY_ORG", secret: false, required: true, label: { tr: "Kuruluş", en: "Kuruluş" } },
        { name: "SENTRY_REGION", secret: false, required: false, label: { tr: "SENTRY_REGION", en: "SENTRY_REGION" } },
      ],
      recommendedLimits: {
        allowed: [{ tr: "Hata kayıtlarını okuma", en: "Reading error events" }],
        needsDecision: [{ tr: "Ayar değiştirme ve silme", en: "Ayar değiştirme ve silme" }],
      },
    });
    const [activity] = await db.select().from(activityLog).where(eq(activityLog.entityId, created.body.id));
    expect(activity).toMatchObject({
      action: "company.integration_definition.created",
      entityType: "company_integration_definition",
      actorId: users.owner,
    });
    expect(activity!.details).toMatchObject({ key: "custom-sentry-hata-kayitlari", secretVariables: ["SENTRY_AUTH_TOKEN"] });

    // The catalog every screen reads merges it after the built-in systems.
    const catalog = await request(app()).get(`/api/companies/${companyA}/integrations/catalog`).set("x-actor", "operator");
    expect(catalog.status).toBe(200);
    expect(catalog.body).toHaveLength(AGENT_INTEGRATION_CATALOG.length + 1);
    expect(catalog.body.at(-1)).toMatchObject({
      key: "custom-sentry-hata-kayitlari",
      source: "company",
      definitionId: created.body.id,
      keyType: "api_token",
      test: "env_binding",
      purpose: { tr: "Hata kayıtlarını okumak." },
    });
    const agentId = await seedAgent(companyA, "Observer");
    const list = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    expect(list.body.integrations.map((item: { key: string }) => item.key)).toContain("custom-sentry-hata-kayitlari");
    const matrix = await request(app()).get(`/api/companies/${companyA}/agent-integrations`).set("x-actor", "owner");
    expect(matrix.body.integrations.map((item: { key: string }) => item.key)).toContain("custom-sentry-hata-kayitlari");
    const row = matrix.body.agents.find((item: { agentId: string }) => item.agentId === agentId);
    expect(row.integrations["custom-sentry-hata-kayitlari"]).toEqual({ status: "not_connected", grantId: null, expiresAt: null });

    // Another company sees none of it.
    const otherCatalog = await request(app()).get(`/api/companies/${companyB}/integrations/catalog`).set("x-actor", "ownerB");
    expect(otherCatalog.body).toHaveLength(AGENT_INTEGRATION_CATALOG.length);
    expect((await request(app()).get(`/api/companies/${companyA}/integration-definitions`).set("x-actor", "ownerB")).status).toBe(403);
    const members = await request(app()).get(`/api/companies/${companyA}/integration-definitions`).set("x-actor", "operator");
    expect(members.status).toBe(200);
    expect(members.body).toMatchObject({ companyId: companyA, canManage: false });
    expect(members.body.definitions.map((item: { key: string }) => item.key)).toEqual(["custom-sentry-hata-kayitlari"]);
  });

  it("validates variable names: format, reserved names, built-in and other systems' names, and key-like names stay secret", async () => {
    const base = { name: "Kontrol", envVars: [] as unknown[] };
    const lower = await define({ ...base, envVars: [{ name: "token", secret: true }] });
    expect(lower.status).toBe(400);
    const paperclip = await define({ ...base, envVars: [{ name: "PAPERCLIP_API_KEY", secret: true }] });
    expect(paperclip.status).toBe(400);
    const runtime = await define({ ...base, envVars: [{ name: "ANTHROPIC_API_KEY", secret: true }] });
    expect(runtime.status).toBe(400);
    const path_ = await define({ ...base, envVars: [{ name: "PATH", secret: false }] });
    expect(path_.status).toBe(400);
    const twice = await define({ ...base, envVars: [{ name: "JIRA_URL", secret: false }, { name: "JIRA_URL", secret: false }] });
    expect(twice.status).toBe(400);
    const plainToken = await define({ ...base, envVars: [{ name: "JIRA_API_TOKEN", secret: false }] });
    expect(plainToken.status).toBe(400);
    const builtIn = await define({ ...base, envVars: [{ name: "DIGITALOCEAN_ACCESS_TOKEN", secret: true }] });
    expect(builtIn.status).toBe(422);
    expect(builtIn.body).toMatchObject({ code: "agent_integration_definition_variable_taken" });
    const otherSystem = await define({ ...base, envVars: [{ name: "SENTRY_ORG", secret: false }] });
    expect(otherSystem.status).toBe(422);
    expect(otherSystem.body.details).toMatchObject({ variable: "SENTRY_ORG", system: "Sentry Hata Kayıtları" });
    const extra = await define({ ...base, values: {} });
    expect(extra.status).toBe(400);
    const badKey = await define({ ...base, key: "github" });
    expect(badKey.status).toBe(400);
    const count = await db.select().from(companyIntegrationDefinitions).where(eq(companyIntegrationDefinitions.name, "Kontrol"));
    expect(count).toEqual([]);
  });

  it("grants, checks, renews and takes back a company system without calling any provider", async () => {
    const agentId = await seedAgent(companyA, "SentryReader", { KEEP: { type: "plain", value: "1" } });
    const key = "custom-sentry-hata-kayitlari";
    const missing = await request(app()).post(`/api/agents/${agentId}/integrations/${key}`).set("x-actor", "owner")
      .send({ credentials: { SENTRY_AUTH_TOKEN: "sntrys_SECRET_value" } });
    expect(missing.status).toBe(422);
    expect(missing.body).toMatchObject({ code: "agent_integration_missing_values" });
    expect(missing.text).not.toContain("sntrys_SECRET_value");

    // The optional SENTRY_REGION may be left out.
    const granted = await request(app()).post(`/api/agents/${agentId}/integrations/${key}`).set("x-actor", "owner")
      .send({
        credentials: { SENTRY_AUTH_TOKEN: "sntrys_SECRET_value", SENTRY_ORG: "securezone" },
        limits: { allowed: ["Hata kayıtlarını okuma"], needsDecision: ["Ayar değiştirme"] },
      });
    expect(granted.status, granted.text).toBe(201);
    expect(granted.text).not.toContain("sntrys_SECRET_value");
    expect(granted.body).toMatchObject({
      key,
      source: "company",
      status: "connected",
      grant: {
        status: "connected",
        envVars: [
          { name: "SENTRY_AUTH_TOKEN", secret: true, required: true, inAgentEnv: true },
          { name: "SENTRY_ORG", secret: false, required: true, inAgentEnv: true },
          { name: "SENTRY_REGION", secret: false, required: false, inAgentEnv: false },
        ],
      },
    });
    // 90 renewal days from the definition.
    expect(Math.round((new Date(granted.body.grant.expiresAt).getTime() - Date.now()) / DAY_MS)).toBe(90);
    const env = await agentEnv(agentId);
    expect(env).toMatchObject({
      KEEP: { type: "plain", value: "1" },
      SENTRY_ORG: { type: "plain", value: "securezone" },
      SENTRY_AUTH_TOKEN: { type: "secret_ref" },
    });
    expect(env.SENTRY_REGION).toBeUndefined();
    const grantId = granted.body.grant.id as string;
    const [grantRow] = await db.select().from(agentIntegrationGrants).where(eq(agentIntegrationGrants.id, grantId));
    expect(await secretService(db).resolveSecretValue(companyA, grantRow!.secretIds[0]!, "latest")).toBe("sntrys_SECRET_value");

    const tested = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(tested.status, tested.text).toBe(200);
    expect(tested.body).toMatchObject({ status: "connected", statusCode: "bindings_ok", grant: { lastCheckOk: true, lastCheckCode: "bindings_ok" } });
    expect(fetchCalls).toBe(0);

    // Someone took a required variable out by hand: the check says which one.
    const [agentRow] = await db.select({ adapterConfig: agents.adapterConfig }).from(agents).where(eq(agents.id, agentId));
    const config = agentRow!.adapterConfig as { env: Record<string, unknown> };
    const { SENTRY_ORG: _org, ...rest } = config.env;
    await db.update(agents).set({ adapterConfig: { ...config, env: rest } }).where(eq(agents.id, agentId));
    const broken = await request(app()).post(`/api/agent-integrations/${grantId}/test`).set("x-actor", "owner");
    expect(broken.body).toMatchObject({ status: "error", statusCode: "missing_env", grant: { lastCheckOk: false, lastCheckCode: "bindings_missing", lastCheckParams: { names: "SENTRY_ORG" } } });

    const renewed = await request(app()).post(`/api/agent-integrations/${grantId}/rotate`).set("x-actor", "owner")
      .send({ credentials: { SENTRY_ORG: "securezone", SENTRY_REGION: "de" } });
    expect(renewed.status, renewed.text).toBe(200);
    expect(renewed.body).toMatchObject({ status: "connected" });
    expect(await agentEnv(agentId)).toMatchObject({ SENTRY_ORG: { type: "plain", value: "securezone" }, SENTRY_REGION: { type: "plain", value: "de" } });

    const brief = await request(app()).get(`/api/agents/${agentId}/integrations/brief`).set("x-actor", "operator");
    expect(brief.status).toBe(200);
    expect(brief.body).toMatchObject({ agentId, agentName: "SentryReader", systems: 1 });
    expect(brief.body.text).toContain("- Sentry Hata Kayıtları (bağlı) · ortam değişkenleri: SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_REGION");
    expect(brief.body.text).toContain("Kendi başına yapabilirsin: Hata kayıtlarını okuma.");
    expect(brief.body.text).toContain("Önce karar iste: Ayar değiştirme.");
    expect(brief.text).not.toContain("sntrys_SECRET_value");
    expect(brief.text).not.toContain("securezone");

    // Archiving refuses while an agent holds it and names the agent.
    const definitionId = (await db.select().from(companyIntegrationDefinitions).where(eq(companyIntegrationDefinitions.key, key)))[0]!.id;
    const held = await request(app()).post(`/api/integration-definitions/${definitionId}/archive`).set("x-actor", "owner");
    expect(held.status).toBe(409);
    expect(held.body).toMatchObject({ code: "agent_integration_definition_in_use" });
    expect(held.body.details.agents).toEqual([{ agentId, name: "SentryReader" }]);
    // Renaming or dropping a variable an agent holds is refused too; adding one is fine.
    const strand = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner")
      .send({ envVars: [{ name: "SENTRY_AUTH_TOKEN", secret: true }] });
    expect(strand.status).toBe(409);
    expect(strand.body.details.variables).toEqual(["SENTRY_ORG", "SENTRY_REGION"]);
    const operatorEdit = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "operator")
      .send({ description: "x" });
    expect(operatorEdit.status).toBe(403);
    const edited = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner")
      .send({
        description: "Hata kayıtlarını ve sürümleri okumak.",
        envVars: [...sentry.envVars, { name: "SENTRY_PROJECT", secret: false, required: false }],
      });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body.envVars.map((envVar: { name: string }) => envVar.name)).toEqual([
      "SENTRY_AUTH_TOKEN", "SENTRY_ORG", "SENTRY_REGION", "SENTRY_PROJECT",
    ]);
    expect(edited.body.agents).toEqual([{ agentId, name: "SentryReader" }]);
    const [updatedActivity] = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, definitionId), eq(activityLog.action, "company.integration_definition.updated")));
    expect(updatedActivity!.details).toMatchObject({ changed: ["description", "envVars"] });

    // The edit form sends every field: only what really changed is saved and logged.
    const updatesLogged = async () => (await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, definitionId), eq(activityLog.action, "company.integration_definition.updated")))).length;
    const fullBody = {
      name: sentry.name,
      description: "Hata kayıtlarını ve sürümleri okumak.",
      envVars: [...sentry.envVars, { name: "SENTRY_PROJECT", secret: false, required: false }],
      instructions: sentry.instructions,
      recommendedLimits: sentry.recommendedLimits,
      renewDays: sentry.renewDays,
    };
    const unchanged = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner").send(fullBody);
    expect(unchanged.status, unchanged.text).toBe(200);
    expect(await updatesLogged()).toBe(1);
    const renamed = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner")
      .send({ ...fullBody, renewDays: 60 });
    expect(renamed.status, renamed.text).toBe(200);
    const updates = await db.select().from(activityLog)
      .where(and(eq(activityLog.entityId, definitionId), eq(activityLog.action, "company.integration_definition.updated")));
    expect(updates.map((row) => (row.details as { changed: string[] }).changed)).toEqual(
      expect.arrayContaining([["description", "envVars"], ["renewDays"]]),
    );
    expect(updates).toHaveLength(2);

    // A variable becomes required only when every holder has it; otherwise the holder's permission would stop working.
    const requireMissing = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner")
      .send({ envVars: fullBody.envVars.map((envVar) => (envVar.name === "SENTRY_PROJECT" ? { ...envVar, required: true } : envVar)) });
    expect(requireMissing.status).toBe(409);
    expect(requireMissing.body).toMatchObject({ code: "agent_integration_definition_required_missing" });
    expect(requireMissing.body.details).toMatchObject({ variables: ["SENTRY_PROJECT"], agents: [{ agentId, name: "SentryReader" }] });
    const addRequired = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner")
      .send({ envVars: [...fullBody.envVars, { name: "SENTRY_TEAM", secret: false, required: true }] });
    expect(addRequired.status).toBe(409);
    expect(addRequired.body.details).toMatchObject({ variables: ["SENTRY_TEAM"] });
    // SENTRY_REGION was given when the key was renewed, so it may become required.
    const requireHeld = await request(app()).patch(`/api/integration-definitions/${definitionId}`).set("x-actor", "owner")
      .send({ envVars: fullBody.envVars.map((envVar) => (envVar.name === "SENTRY_REGION" ? { ...envVar, required: true } : envVar)) });
    expect(requireHeld.status, requireHeld.text).toBe(200);
    const stillWorks = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    expect(stillWorks.body.integrations.find((item: { key: string }) => item.key === key)).toMatchObject({ status: "connected" });

    const revoked = await request(app()).delete(`/api/agent-integrations/${grantId}`).set("x-actor", "owner");
    expect(revoked.status, revoked.text).toBe(200);
    expect(revoked.body).toMatchObject({ messageCode: "revoked_keyed", messageParams: { system: "Sentry Hata Kayıtları" } });
    expect(await agentEnv(agentId)).toEqual({ KEEP: { type: "plain", value: "1" } });

    const archived = await request(app()).post(`/api/integration-definitions/${definitionId}/archive`).set("x-actor", "owner");
    expect(archived.status, archived.text).toBe(200);
    expect(archived.body.archivedAt).toEqual(expect.any(String));
    expect((await request(app()).post(`/api/integration-definitions/${definitionId}/archive`).set("x-actor", "owner")).status).toBe(409);
    const afterArchive = await request(app()).get(`/api/agents/${agentId}/integrations`).set("x-actor", "owner");
    expect(afterArchive.body.integrations.map((item: { key: string }) => item.key)).not.toContain(key);
    const regrant = await request(app()).post(`/api/agents/${agentId}/integrations/${key}`).set("x-actor", "owner")
      .send({ credentials: { SENTRY_AUTH_TOKEN: "x", SENTRY_ORG: "y" } });
    expect(regrant.status).toBe(404);
    const archivedList = await request(app()).get(`/api/companies/${companyA}/integration-definitions?includeArchived=true`).set("x-actor", "owner");
    expect(archivedList.body.definitions.find((item: { id: string }) => item.id === definitionId)?.archivedAt).toEqual(expect.any(String));
    // The archived key stays taken: the same name gets a new key, so old grants never point at another system.
    const again = await define(sentry);
    expect(again.status, again.text).toBe(201);
    expect(again.body.key).toBe("custom-sentry-hata-kayitlari-2");
    const archiveLog = await db.select().from(activityLog).where(like(activityLog.action, "company.integration_definition.%"));
    expect(archiveLog.map((row) => row.action)).toEqual(expect.arrayContaining([
      "company.integration_definition.created",
      "company.integration_definition.updated",
      "company.integration_definition.archived",
    ]));
  });

  it("grants a company system without variables as a recorded permission", async () => {
    const created = await define({ name: "Mağaza paneli", description: "Elle verilen erişim." });
    expect(created.status, created.text).toBe(201);
    const agentId = await seedAgent(companyA, "PanelUser");
    const granted = await request(app()).post(`/api/agents/${agentId}/integrations/${created.body.key}`).set("x-actor", "owner")
      .send({});
    expect(granted.status, granted.text).toBe(201);
    expect(granted.body).toMatchObject({ keyType: "recorded_permission", test: "none", status: "connected", statusCode: "no_auto_test" });
    const test = await request(app()).post(`/api/agent-integrations/${granted.body.grant.id}/test`).set("x-actor", "owner");
    expect(test.status).toBe(422);
    const brief = await request(app()).get(`/api/agents/${agentId}/integrations/brief`).set("x-actor", "owner");
    expect(brief.body.text).toContain("- Mağaza paneli (bağlı) · anahtar yok; erişim sistemin kendi tarafında verilir");
  });

  it("lets only one of two systems defined at the same moment take a variable name", async () => {
    const results = await Promise.all([
      define({ name: "Yarış A", envVars: [{ name: "RACE_SHARED_URL", secret: false }] }),
      define({ name: "Yarış B", envVars: [{ name: "RACE_SHARED_URL", secret: false }] }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 422]);
    expect(results.find((result) => result.status === 422)!.body).toMatchObject({ code: "agent_integration_definition_variable_taken" });
  });

  it("never lets a grant and an archive of the same system both succeed", async () => {
    for (let round = 0; round < 3; round += 1) {
      // The last round is a system without variables (a recorded permission).
      const variable = `RACE_${round}_ID`;
      const created = await define({
        name: `Yarış sistemi ${round}`,
        envVars: round < 2 ? [{ name: variable, secret: false }] : [],
      });
      expect(created.status, created.text).toBe(201);
      const agentId = await seedAgent(companyA, `Racer ${round}`);
      const [grant, archive] = await Promise.all([
        request(app()).post(`/api/agents/${agentId}/integrations/${created.body.key}`).set("x-actor", "owner")
          .send(round < 2 ? { credentials: { [variable]: "id-1" } } : {}),
        request(app()).post(`/api/integration-definitions/${created.body.id}/archive`).set("x-actor", "owner"),
      ]);
      expect([grant.status, archive.status].filter((status) => status < 300), `${grant.text} | ${archive.text}`).toHaveLength(1);
      const [row] = await db.select().from(companyIntegrationDefinitions).where(eq(companyIntegrationDefinitions.id, created.body.id));
      const live = await db.select().from(agentIntegrationGrants).where(and(
        eq(agentIntegrationGrants.integrationKey, created.body.key),
        isNull(agentIntegrationGrants.revokedAt),
      ));
      // Never an archived system with a live grant.
      expect(row!.archivedAt === null || live.length === 0).toBe(true);
    }
  });

  it("builds the summary every run gets, adds nothing without permissions and lists only permission changes", async () => {
    const agentId = await seedAgent(companyA, "BriefedEngineer");
    const empty = await request(app()).get(`/api/agents/${agentId}/integrations/brief`).set("x-actor", "owner");
    expect(empty.body).toMatchObject({ text: null, systems: 0 });
    const upstream = { text: "## Connection instructions\n\nupstream", digest: "d" };
    const untouched: Record<string, unknown> = { connectionInstructions: upstream };
    expect(await deliverAgentRunBrief(db, { companyId: companyA, agentId, native: false }, { context: untouched, runtimeConfig: {} }))
      .toEqual({ runtimeConfig: {}, carrier: "none" });
    expect(untouched).toEqual({ connectionInstructions: upstream });

    const token = "dop_v1_BRIEF_SECRET_value";
    const granted = await request(app()).post(`/api/agents/${agentId}/integrations/digitalocean`).set("x-actor", "owner")
      .send({ credentials: { DIGITALOCEAN_ACCESS_TOKEN: token }, limits: { allowed: ["Kayıtları okuma"], needsDecision: ["Silme"], note: "Yalnız VPN" } });
    expect(granted.status, granted.text).toBe(201);
    await request(app()).post(`/api/agents/${agentId}/integrations/github`).set("x-actor", "owner").send({});
    await request(app()).post(`/api/agent-integrations/${granted.body.grant.id}/test`).set("x-actor", "owner");

    const brief = await request(app()).get(`/api/agents/${agentId}/integrations/brief`).set("x-actor", "owner");
    expect(brief.body.systems).toBe(2);
    const text = brief.body.text as string;
    expect(text).toContain("- DigitalOcean (bağlı) · ortam değişkeni: DIGITALOCEAN_ACCESS_TOKEN");
    expect(text).toContain("  Not: Yalnız VPN.");
    expect(text).toContain("- GitHub (bağlı) · anahtar yok; her çalışmaya kısa ömürlü giriş verilir");
    expect(text).not.toContain(token);

    // A run gets exactly this text: after the connection instructions, and as its task context.
    const context: Record<string, unknown> = { connectionInstructions: upstream, paperclipWake: { connectionInstructions: upstream } };
    const delivered = await deliverAgentRunBrief(db, { companyId: companyA, agentId, native: false }, { context, runtimeConfig: {} });
    expect(delivered.carrier).toBe("task_context");
    expect(context.paperclipTaskMarkdown).toBe(text);
    expect((context.connectionInstructions as { text: string }).text).toBe(`${upstream.text}\n\n${text}`);
    expect((delivered.runtimeConfig.paperclipConnectionInstructions as { text: string }).text).toBe(`${upstream.text}\n\n${text}`);
    // The wake is left as it was.
    expect(context.paperclipWake).toEqual({ connectionInstructions: upstream });
    const merged = withRunBrief(upstream, text);
    expect(merged.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(merged.digest).not.toBe(upstream.digest);
    expect(withRunBrief(null, text).text).toBe(text);

    // A summary that cannot be built never stops the run.
    const failing = await deliverAgentRunBrief(db, { companyId: companyA, agentId: "not-a-uuid", native: false }, { context: {}, runtimeConfig: {} });
    expect(failing.carrier).toBe("none");

    await db.insert(activityLog).values({
      companyId: companyA, actorType: "user", actorId: users.owner, action: "agent.updated", entityType: "agent", entityId: agentId,
    });
    const events = await request(app()).get(`/api/agents/${agentId}/integrations/events`).set("x-actor", "operator");
    expect(events.status).toBe(200);
    expect(events.body.map((event: { action: string }) => event.action)).toEqual([
      "agent.integration.tested",
      "agent.integration.granted",
      "agent.integration.granted",
    ]);
    expect(events.body[0].details).toMatchObject({ integrationName: "DigitalOcean", ok: true });
    expect(events.text).not.toContain(token);
    expect((await request(app()).get(`/api/agents/${agentId}/integrations/events`).set("x-actor", "agentA")).status).toBe(403);
  });
});
