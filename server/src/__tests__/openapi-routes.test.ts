import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { MUSE_ASSET_VERSION, MUSE_PUBLIC_ROUTES } from "@paperclipai/shared";
import { COMPANY_IMPORT_TRANSFERS_ROUTE_PATH } from "@paperclipai/shared/company-import-transfer";
// Fork (finance): the code table and the log policy the finance contract tests check against.
import { BUSINESS_FINANCE_ERROR_CODES } from "@paperclipai/shared";
import { isPrivateBusinessFinanceHttpRequest, isSecretSensitiveHttpRequest } from "../middleware/http-log-policy.js";
import { errorHandler } from "../middleware/index.js";
import { buildOpenApiSpec, openApiRoutes } from "../routes/openapi.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROUTES_DIR = path.resolve(__dirname, "../routes");

const apiPrefixes: Record<string, string> = {
  "cases.ts": "/api",
  "case-handoffs.ts": "/api",
  "workflows.ts": "/api",
  "smoke-lab.ts": "/api",
  "access.ts": "/api",
  "activity.ts": "/api",
  "adapters.ts": "/api",
  "agents.ts": "/api",
  "agent-commentary.ts": "/api",
  "agent-avatars.ts": "/api",
  "agent-profile-avatar.ts": "/api",
  "announcements.ts": "/api",
  "ai-connections.ts": "/api",
  "decision-models.ts": "/api",
  "agent-observability.ts": "/api",
  "fast-responses.ts": "/api",
  "prompt-injection-prevention.ts": "/api",
  "attention.ts": "/api",
  "approvals.ts": "/api",
  "assets.ts": "/api",
  "auth.ts": "/api/auth",
  "board-chat.ts": "/api",
  "browser-use.ts": "/api",
  "built-in-agents.ts": "/api",
  "chat-channels.ts": "/api",
  "slack-tools.ts": "/api",
  "email.ts": "/api",
  "cloud.ts": "/api/cloud",
  "customer-success.ts": "/api/customer-success/v1",
  "companies.ts": "/api/companies",
  "company-skills.ts": "/api",
  "company-skill-policy.ts": "/api",
  "connection-intents.ts": "/api",
  "costs.ts": "/api",
  "dashboard.ts": "/api",
  "dot-runner.ts": "/api",
  "muse.ts": "/api",
  "muse-qualification.ts": "/api",
  "grok-bot.ts": "/api",
  "decision-queues.ts": "/api",
  "decisions.ts": "/api",
  "decision-training.ts": "/api",
  "environments.ts": "/api",
  "execution-workspaces.ts": "/api",
  "task-workspaces.ts": "/api",
  "file-resources.ts": "/api",
  "folders.ts": "/api",
  "goals.ts": "/api",
  "health.ts": "/api/health",
  "liveness.ts": "/api/liveness",
  "inbox-agent-policy.ts": "/api",
  "inbox-dismissals.ts": "/api",
  "instance-database-backups.ts": "/api",
  "instance-settings.ts": "/api",
  "ai-account-hosts.ts": "/api",
  "ai-account-pool.ts": "/api",
  "ai-account-pool-migration.ts": "/api",
  "execution-devices.ts": "/api",
  "issues.ts": "/api",
  "issue-tree-control.ts": "/api",
  "llms.ts": "/api",
  "managed-agent-profiles.ts": "/api",
  "onboarding-seed.ts": "/api",
  "openapi.ts": "/api",
  "plugin-ui-static.ts": "/api",
  "plugins.ts": "/api",
  "projects.ts": "/api",
  "primary-agent.ts": "/api",
  "public-mcp.ts": "/api",
  "project-tools.ts": "/api",
  "resource-memberships.ts": "/api",
  "remote-agent-profiles.ts": "/api",
  "routines.ts": "/api",
  "secrets.ts": "/api",
  "sidebar-badges.ts": "/api",
  "sidebar-preferences.ts": "/api",
  "summary-slots.ts": "/api",
  "status-cards.ts": "/api",
  "teams-catalog.ts": "/api",
  "tool-access.ts": "/api",
  "voice-sessions.ts": "/api",
  "tool-gateway.ts": "/api",
  "user-profiles.ts": "/api",
  // Fork route files (doc/departments.md, doc/password-reset-links.md).
  "agent-integrations.ts": "/api",
  "agent-knowledge.ts": "/api",
  "business-finance-campaign-chat.ts": "/api",
  "agent-work.ts": "/api",
  "business-finance.ts": "/api", // Fork (finance): doc/business-finance.md §12.2.
  // Fork (finance): the device router is mounted with app.use("/api", …) before actorMiddleware.
  "business-finance-device.ts": "/api",
  "business-finance-device-setup.ts": "/api",
  "business-finance-key-entry.ts": "/api",
  // Fork (finance): phase 1b routers (§6.3), mounted with api.use(…) next to the other finance routers.
  "business-finance-areas.ts": "/api",
  "business-finance-budgets.ts": "/api",
  "business-finance-cards.ts": "/api",
  "business-finance-ledger.ts": "/api",
  "business-finance-summary.ts": "/api",
  // Fork (finance): phase 2 routers (§6.4): returns, campaign mapping, stop cards, campaign money.
  "business-finance-returns.ts": "/api",
  "business-finance-campaigns.ts": "/api",
  "business-finance-stops.ts": "/api",
  "business-finance-campaign-money.ts": "/api",
  // Fork (finance): phase 3 routers (§6.5): month close, cash view, beyond 60 days.
  "business-finance-month-close.ts": "/api",
  "business-finance-cash.ts": "/api",
  "business-finance-long-term.ts": "/api",
  "business-finance-forecast.ts": "/api",
  // Fork (finance) AppsFlyer: the attribution read (§8.9).
  "business-finance-attribution.ts": "/api",
  // Fork (finance) AdMob: Finance's own Google sign-in and its callback (§8.10.2).
  "business-finance-oauth.ts": "/api",
  "departments.ts": "/api",
  "my-decisions.ts": "/api",
  "requests.ts": "/api",
  "password-reset-links.ts": "/api",
  "release-work.ts": "/api",
  "releases.ts": "/api",
};

const ROUTE_LITERAL_PATTERN =
  /router\.(get|head|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/g;
const ROUTE_ARRAY_PATTERN = /router\.(get|head|post|put|patch|delete)\(\s*\[([^\]]+)\]/g;
const ROUTER_METHOD_PATTERN = /router\.(get|head|post|put|patch|delete)\(/;
const HTTP_METHODS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);
const explicitOpenApiCoverageExclusions = new Set<string>();

const explicitOpenApiOperationCoverageExclusions = new Set([
  // Muse uses its closed, versioned receiver protocol and dedicated credentials,
  // documented in doc/muse-personal-agent.md and the shared protocol contract.
  // Board connection/qualification management remains in this OpenAPI document.
  ...MUSE_PUBLIC_ROUTES.map(route => `${route.method} ${route.path}`),
  // Inspection uses its own versioned Cloud-permit/managed-run protocol,
  // documented in CUSTOMER-SUCCESS-INSPECTION.md and the shared contract.
  // Ordinary board sessions and agent API keys cannot invoke these endpoints.
  "GET /api/customer-success/v1/run-authority",
  "POST /api/customer-success/v1/read",
  // OAuth discovery and protocol endpoints have their own metadata contract;
  // browser connection-management operations remain documented in the board API.
  // Markdown rendering of the separately documented assistant setup page.
  "GET /api/mcp/setup.md",
  "GET /.well-known/oauth-authorization-server",
  "POST /mcp/oauth/register",
  "POST /mcp/oauth/device_authorization",
  "GET /mcp/oauth/authorize",
  "POST /mcp/oauth/token",
  "POST /mcp/oauth/revoke",
  "GET /.well-known/oauth-authorization-server/mcp/runner/oauth",
  "POST /mcp/runner/oauth/register",
  "POST /mcp/runner/oauth/device_authorization",
  "GET /mcp/runner/oauth/authorize",
  "POST /mcp/runner/oauth/token",
  "POST /mcp/runner/oauth/revoke",
  // This endpoint is authenticated by the provider signature rather than by a
  // Paperclip board/agent credential. It intentionally stays out of the public
  // board API document, while this exact exclusion keeps route coverage honest.
  "POST /api/chat-webhooks/agentmail/{publicId}",
  "POST /api/chat-webhooks/{publicId}/{provider}",
  "POST /api/voice-webhooks/{publicId}/events",
  "POST /api/voice-webhooks/{publicId}/tools",
]);

// The set of contract-first routes whose OpenAPI document leads the mounted
// request handler. The company-and-environment Claude setup-token login routes
// now have request handlers, so the set is empty. A new contract-first route
// belongs here only until its handler lands.
const specOnlyContractFirstRoutes = new Set<string>([]);

function createApp() {
  const app = express();
  app.use("/api", openApiRoutes());
  app.use(errorHandler);
  return app;
}

// Route files may compose paths from shared path constants inside template
// literals; substitute the constants' values before normalizing.
const routePathConstantSubstitutions: Record<string, string> = {
  "${COMPANY_IMPORT_TRANSFERS_ROUTE_PATH}": COMPANY_IMPORT_TRANSFERS_ROUTE_PATH,
  // Fork (finance): the device router builds its four paths from DEVICE_PATH; read it from the file so it cannot drift.
  "${DEVICE_PATH}": routeFileConstant("business-finance-device.ts", "DEVICE_PATH"),
};

/** A string constant (`const NAME = "…";`) declared in a route file. */
function routeFileConstant(file: string, name: string): string {
  const source = fs.readFileSync(path.join(ROUTES_DIR, file), "utf8");
  const value = new RegExp(`\\bconst ${name} = "([^"]+)";`).exec(source)?.[1];
  if (!value) throw new Error(`${file} no longer declares ${name}`);
  return value;
}

function normalizeExpressPath(routePath: string) {
  let substituted = routePath;
  for (const [placeholder, value] of Object.entries(
    routePathConstantSubstitutions,
  )) {
    substituted = substituted.split(placeholder).join(value);
  }
  return substituted
    .replace(/\*([A-Za-z0-9_]+)/g, "{$1}")
    .replace(/:([A-Za-z0-9_]+)/g, "{$1}")
    .replace(/\/+/g, "/");
}

function resolveMountedPath(file: string, prefix: string, routePath: string) {
  if (file === "public-mcp.ts" && (routePath.startsWith("/mcp/oauth/") || routePath.startsWith("/.well-known/"))) return routePath;
  if (
    (file === "chat-channels.ts" || file === "email.ts") &&
    routePath.startsWith("/api/chat-webhooks/")
  ) {
    return routePath;
  }
  if (file === "voice-sessions.ts" && routePath.startsWith("/api/voice-webhooks/")) return routePath;
  if (file === "tool-gateway.ts" && routePath.startsWith("/mcp/gateways/")) {
    return routePath;
  }
  if (
    file === "connection-intents.ts" &&
    (routePath.startsWith("/mcp/") || routePath.startsWith("/runtime-tools/"))
  ) {
    return routePath;
  }
  if ((file === "companies.ts" || file === "health.ts" || file === "liveness.ts") && routePath === "/") {
    return prefix;
  }
  if (file === "companies.ts" || file === "health.ts") {
    return `${prefix}${routePath}`;
  }
  if (file === "auth.ts") {
    return `${prefix}${routePath === "/" ? "" : routePath}`;
  }
  return `${prefix}${routePath}`;
}

function loadActualRoutes() {
  const routes = new Set<string>();
  const excludedRoutes = new Set<string>();
  const unknownRouteFiles: string[] = [];

  for (const file of fs
    .readdirSync(ROUTES_DIR)
    .filter((entry) => entry.endsWith(".ts"))) {
    if (explicitOpenApiCoverageExclusions.has(file)) continue;
    const prefix = apiPrefixes[file];
    const source = fs.readFileSync(path.join(ROUTES_DIR, file), "utf8");
    if (!prefix) {
      if (ROUTER_METHOD_PATTERN.test(source)) {
        unknownRouteFiles.push(file);
      }
      continue;
    }

    for (const match of source.matchAll(ROUTE_LITERAL_PATTERN)) {
      const method = match[1].toUpperCase();
      const routePath = match[2];
      const operation = `${method} ${normalizeExpressPath(resolveMountedPath(file, prefix, routePath))}`;
      if (explicitOpenApiOperationCoverageExclusions.has(operation)) {
        excludedRoutes.add(operation);
      } else {
        routes.add(operation);
      }
    }

    for (const match of source.matchAll(ROUTE_ARRAY_PATTERN)) {
      for (const literal of match[2].matchAll(/["'`]([^"'`]+)["'`]/g)) {
        const operation = `${match[1].toUpperCase()} ${normalizeExpressPath(resolveMountedPath(file, prefix, literal[1]))}`;
        if (explicitOpenApiOperationCoverageExclusions.has(operation)) excludedRoutes.add(operation);
        else routes.add(operation);
      }
    }

    if (file === "public-mcp.ts") {
      // The shared gateway mounts these protocol paths for each OAuth resource.
      if (source.includes("router.get(metadataPath,")) {
        excludedRoutes.add("GET /.well-known/oauth-authorization-server");
        excludedRoutes.add("GET /.well-known/oauth-authorization-server/mcp/runner/oauth");
      }
      for (const match of source.matchAll(/router\.(get|post)\(oauthPath \+ "([^"]+)"/g)) {
        for (const oauthPath of ["/mcp/oauth", "/mcp/runner/oauth"]) {
          const operation = `${match[1].toUpperCase()} ${oauthPath}${match[2]}`;
          if (explicitOpenApiOperationCoverageExclusions.has(operation)) excludedRoutes.add(operation);
          else routes.add(operation);
        }
      }
    }
    const variablePaths = file === "dot-runner.ts" ? ["path", "invitePath"]
      : file === "grok-bot.ts" ? ["path"]
      : file === "muse.ts" ? ["path", "invite"]
      : file === "muse-qualification.ts" ? ["path"] : [];
    for (const name of variablePaths) {
      const basePath = new RegExp(`\\b${name}\\s*=\\s*"([^"]+)"`).exec(source)?.[1];
      if (!basePath) throw new Error(`${file} ${name} route prefix is missing`);
      const methods = new RegExp(`router\\.(get|post|put|delete)\\(\\s*${name}(?:\\s*\\+\\s*"([^"]+)")?\\s*,`, "g");
      for (const match of source.matchAll(methods)) {
        routes.add(`${match[1].toUpperCase()} ${normalizeExpressPath(prefix + basePath + (match[2] ?? ""))}`);
      }
    }
    if (file === "muse.ts" && /for\s*\(const route of MUSE_PUBLIC_ROUTES\)/.test(source)) {
      for (const route of MUSE_PUBLIC_ROUTES) excludedRoutes.add(`${route.method} ${route.path}`);
    }

    if (
      file === "companies.ts" &&
      source.includes("router.post(COMPANY_IMPORT_ROUTE_PATH")
    ) {
      routes.add("POST /api/companies/import");
    }
    if (
      file === "companies.ts" &&
      source.includes("router.post(COMPANY_IMPORT_TRANSFERS_ROUTE_PATH")
    ) {
      routes.add(`POST /api/companies${COMPANY_IMPORT_TRANSFERS_ROUTE_PATH}`);
    }
  }

  return {
    routes,
    excludedRoutes,
    unknownRouteFiles: unknownRouteFiles.sort(),
  };
}

function loadSpecRoutes() {
  const spec = buildOpenApiSpec();
  const routes = new Set<string>();

  for (const [routePath, pathItem] of Object.entries<
    Record<string, Record<string, unknown>>
  >(spec.paths ?? {})) {
    for (const method of Object.keys(pathItem)) {
      if (HTTP_METHODS.has(method)) {
        routes.add(`${method.toUpperCase()} ${routePath}`);
      }
    }
  }

  return { spec, routes };
}

describe("openapi routes", () => {
  it("removes Pipelines discovery while retaining Cases and Routines", () => {
    const spec = buildOpenApiSpec() as any;
    const paths = Object.keys(spec.paths);
    expect(paths.filter((path) => /pipelines|review-cases|case-events/.test(path))).toEqual([]);
    // Standalone handoffs also use caseId; that parameter name no longer
    // identifies a removed Pipeline operation. Retain only their live paths.
    expect(paths.filter((path) => path.startsWith("/api/cases/{caseId}")).sort()).toEqual([
      "/api/cases/{caseId}/handoffs",
      "/api/cases/{caseId}/handoffs/{handoffId}/cancel",
      "/api/cases/{caseId}/handoffs/{handoffId}/retry",
    ]);
    expect(spec.paths["/api/companies/{companyId}/cases"].post).toBeDefined();
    expect(spec.paths["/api/companies/{companyId}/case-handoffs"].post).toBeDefined();
    expect(spec.paths["/api/cases/{id}"].get).toBeDefined();
    expect(spec.paths["/api/routines/{id}/run"].post).toBeDefined();
  });

  it("documents anonymous liveness separately from database readiness", () => {
    const spec = buildOpenApiSpec() as any;
    for (const method of ["get", "head"]) {
      const operation = spec.paths["/api/liveness"][method];
      expect(operation.security).toEqual([]);
      expect(operation.responses[503]).toBeDefined();
    }
    expect(Object.keys(spec.paths["/api/liveness"].get.responses[200].content["application/json"].schema.properties))
      .toEqual(["status", "commit"]);
    expect(spec.paths["/api/health"].get.responses[503]).toBeDefined();
  });
  it("documents only writable agent update fields and lifecycle status requests", () => {
    const document = buildOpenApiSpec() as any;
    const properties = document.paths["/api/agents/{id}"].patch.requestBody.content["application/json"].schema.properties;
    expect(properties).not.toHaveProperty("spentMonthlyCents");
    expect(properties.status.enum).toEqual(["paused", "idle", "terminated"]);
    expect(properties).toHaveProperty("name");
    expect(properties).toHaveProperty("budgetMonthlyCents");
  });

  it("documents public Dot pairing capabilities while ordinary consent keeps board authentication", () => {
    const spec = buildOpenApiSpec() as any;
    for (const [method, path] of [
      ["get", "/api/dot-mcp/requests/{id}"],
      ["post", "/api/dot-mcp/requests/{id}/dot-pairing"],
      ["post", "/api/dot-mcp/requests/{id}/dot-pairing/preview"],
    ]) {
      expect(spec.paths[path][method].security).toEqual([]);
      expect(spec.paths[path][method].responses["404"]).toBeDefined();
    }
    expect(spec.paths["/api/mcp/requests/{id}/consent"].post.security).not.toEqual([]);
  });

  it("documents manager-only task privacy hints without protected scope identity", () => {
    const spec = buildOpenApiSpec() as any;
    const operation = spec.paths["/api/issues/{id}/privacy-constraints"].get;
    const schema = operation.responses["200"].content["application/json"].schema;
    expect(schema.properties).toEqual({
      publicBlockedBy: { type: "string", enum: ["parent", "project"], nullable: true },
      leavesPersonalProject: { type: "boolean" },
    });
    expect(schema.required).toEqual(["publicBlockedBy", "leavesPersonalProject"]);
    expect(operation.responses["403"]).toBeDefined();
    expect(operation.responses["404"]).toBeDefined();
  });

  it("documents strict run-attributed feedback and board-only commentary reads", () => {
    const { spec } = loadSpecRoutes();
    const path = spec.paths["/api/companies/{companyId}/agent-commentary"];
    expect(Object.keys(path)).toEqual(["get", "post"]);
    const detail = spec.paths["/api/companies/{companyId}/agent-commentary/{id}"].get;
    for (const read of [path.get, detail]) {
      expect(read.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
      expect(read.responses["403"]).toBeDefined();
      expect(read.responses["404"]).toBeDefined();
    }
    expect(path.get.parameters.map((parameter: { name: string }) => parameter.name)).toEqual(
      expect.arrayContaining(["agentId", "kind", "q", "limit", "offset"]),
    );
    const operation = path.post;
    expect(operation.security).toEqual([{ AgentBearerAuth: [] }]);
    expect(operation["x-paperclip-authorization"]).toEqual({ actor: "agent", heartbeatBound: true });
    expect(operation.description).toContain("X-Paperclip-Run-Id");
    const body = operation.requestBody.content["application/json"].schema;
    expect(body.additionalProperties).toBe(false);
    expect(Object.keys(body.properties).sort()).toEqual(["body", "idempotencyKey", "kind"]);
    expect(body.properties.body.maxLength).toBe(524288);
    for (const code of ["200", "201"]) {
      const result = operation.responses[code].content["application/json"].schema;
      expect(result.additionalProperties).toBe(false);
      expect(Object.keys(result.properties).sort()).toEqual(["createdAt", "id", "kind", "replayed"]);
    }
    expect(operation.responses["409"]).toBeDefined();
    expect(operation.responses["503"]).toBeDefined();
  });

  it("documents board-only pool management with revision-checked deletion", () => {
    const { spec } = loadSpecRoutes();
    const pools = spec.paths["/api/companies/{companyId}/ai-connection-pools"];
    const remove = spec.paths["/api/companies/{companyId}/ai-connection-pools/{poolId}"].delete;
    const inspection = spec.paths["/api/companies/{companyId}/ai-connection-pools/{poolId}/inspection"].get;
    for (const operation of [pools.get, pools.post, remove, inspection]) {
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    }
    expect(remove.requestBody.required).toBe(true);
    expect(remove.requestBody.content["application/json"].schema).toMatchObject({
      required: ["expectedRevision"], additionalProperties: false,
      properties: { expectedRevision: { type: "integer", minimum: 0, exclusiveMinimum: true } },
    });
    expect(Object.keys(remove.responses)).toEqual(expect.arrayContaining(["200", "400", "401", "403", "404", "409"]));
  });

  it("documents masked board-only agent export settings and revision-checked writes", () => {
    const { spec } = loadSpecRoutes();
    const settings = spec.paths["/api/companies/{companyId}/observability"];
    const test = spec.paths["/api/companies/{companyId}/observability/test"].post;
    for (const operation of [settings.get, settings.put, settings.delete, test]) {
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    }
    expect(settings.delete.requestBody.content["application/json"].schema).toMatchObject({ required: ["expectedRevision"], additionalProperties: false });
    expect(test.responses["409"]).toBeDefined();
    expect(JSON.stringify(settings.get.responses)).not.toMatch(/credentialsSecretId|ciphertext|apiKey/);
    expect(test.responses["200"].content["application/json"].schema.properties.source).toMatchObject({ enum: ["control_plane"] });
  });

  it("documents personal board-only announcements and private responses", () => {
    const { spec } = loadSpecRoutes();
    const current = spec.paths["/api/announcements/current"].get;
    const image = spec.paths["/api/announcements/{id}/image"].get;
    const animation = spec.paths["/api/announcements/{id}/animation"].get;
    const dismiss = spec.paths["/api/announcements/{id}/dismiss"].post;
    for (const operation of [current, image, animation, dismiss]) {
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
      expect(operation["x-paperclip-authorization"]).toEqual({ actor: "board" });
      const success = operation.responses["200"] ?? operation.responses["204"];
      expect(success.headers["Cache-Control"].schema.enum).toEqual(["private, no-store"]);
    }
    expect(current.responses["200"].content["application/json"].schema.nullable).toBe(true);
    expect(Object.keys(image.responses["200"].content)).toEqual(["image/png", "image/jpeg", "image/webp"]);
    expect(dismiss.requestBody.content["application/json"].schema).toMatchObject({
      required: ["companyId"], additionalProperties: false,
    });
    expect(dismiss.description).toContain("viewers may dismiss their own");
  });

  it("documents exact failed-run selection and durable accepted retry responses", async () => {
    const res = await request(createApp()).get("/api/openapi.json");
    const wake = res.body.paths["/api/agents/{id}/wakeup"].post;
    expect(
      wake.requestBody.content["application/json"].schema.properties
        .failedRunId,
    ).toMatchObject({ type: "string", format: "uuid" });
    expect(wake.responses["202"]).toBeDefined();
    expect(wake.responses["409"]).toBeDefined();
    expect(wake.description).toContain("durable queued/deferred receipt");
  });
  it("advertises the guarded prepared-task promotion contract to API clients", async () => {
    const res = await request(createApp()).get("/api/openapi.json");
    const patch = res.body.paths["/api/issues/{id}"].patch;
    expect(patch.requestBody.content["application/json"].schema.properties.expectedStatusVersion)
      .toMatchObject({ type: "integer", minimum: 0 });
    expect(patch.responses["409"]).toBeDefined();
    expect(patch.description).toContain("send exactly status=todo and expectedStatusVersion");
  });
  it("serves the generated OpenAPI document", async () => {
    const res = await request(createApp()).get("/api/openapi.json");

    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe("3.0.0");
    expect(res.body.info.title).toBe("Paperclip API");
    expect(res.body.paths["/api/openapi.json"].get.summary).toBe(
      "Get the generated OpenAPI document",
    );
    expect(
      res.body.paths["/api/companies/{companyId}/agents"].get.summary,
    ).toBe("List agents in a company");
    expect(res.body.paths["/api/agents/{id}/keys"].post.summary).toBe(
      "Create an agent API key",
    );
    expect(res.body.components.securitySchemes).toMatchObject({
      BoardSessionAuth: { type: "apiKey", in: "cookie" },
      BoardApiKeyAuth: { type: "http", scheme: "bearer" },
      AgentBearerAuth: { type: "http", scheme: "bearer" },
    });
    expect(res.body.paths["/api/health"].get.security).toEqual([]);
    expect(res.body.paths["/api/mcp/project-tools"].post.security).toEqual([{ AgentRunAuth: [] }]);
    expect(res.body.paths["/api/mcp/project-tools"].post["x-paperclip-authorization"]).toEqual({ actor: "agent", heartbeatBound: true, taskBound: true });
    expect(res.body.paths["/mcp/gateways/{gatewayPublicId}"].post.security).toEqual([]);
    expect(res.body.paths["/api/mcp/gateways/{gatewayPublicId}"]).toBeUndefined();
    expect(res.body.paths["/api/companies"].get.parameters).toContainEqual({
      name: "scope",
      in: "query",
      required: false,
      schema: { type: "string", enum: ["accessible"] },
    });
    expect(res.body.paths["/api/companies"].get.responses["403"]).toBeDefined();
    expect(res.body.paths["/api/companies"].get.responses["400"]).toBeDefined();
    expect(
      res.body.paths["/api/companies"].post.responses["201"],
    ).toBeDefined();
    expect(
      res.body.paths["/api/companies"].post.requestBody.content[
        "application/json"
      ].schema,
    ).toMatchObject({
      type: "object",
      properties: {
        name: { type: "string", minLength: 1 },
      },
      required: ["name"],
    });
    expect(
      JSON.stringify(res.body.paths["/api/companies"].post.responses),
    ).not.toContain("candidates");
    expect(
      res.body.paths["/api/companies/{companyId}/skills/scan-projects"].post
        .responses["200"].content["application/json"].schema,
    ).toMatchObject({
      type: "object",
      properties: {
        candidates: { type: "array" },
      },
      required: expect.arrayContaining(["candidates"]),
    });
    expect(
      res.body.paths["/api/agents/{id}/keys"].post.requestBody.content[
        "application/json"
      ].schema,
    ).toMatchObject({
      type: "object",
      properties: {
        name: { type: "string" },
      },
    });
    expect(
      res.body.paths["/api/companies/{companyId}/folders"].post.responses[
        "201"
      ],
    ).toBeDefined();
    expect(
      Object.keys(
        res.body.paths[
          "/api/issues/{id}/work-products/{workProductId}/review-document"
        ].post.responses,
      ).sort(),
    ).toEqual(["200", "201", "401", "403", "404", "409", "413", "415", "422"]);
    expect(
      res.body.paths["/api/issues/{id}/interactions/{interactionId}/withdraw"]
        .post.summary,
    ).toBe("Withdraw a pending issue thread interaction");
    const createInteraction =
      res.body.paths["/api/issues/{id}/interactions"].post;
    expect(createInteraction.description).toContain(
      "defaults to canonical `anyone`",
    );
    const createInteractionSchema = JSON.stringify(
      createInteraction.requestBody.content["application/json"].schema,
    );
    for (const resolverPolicy of [
      "anyone",
      "not_creator",
      "human_only",
      "board_or_agents",
      "board_only",
    ]) {
      expect(createInteractionSchema).toContain(`\"${resolverPolicy}\"`);
    }
    expect(
      res.body.paths["/api/companies/{companyId}/folders/items/move"].post
        .summary,
    ).toBe("Move an item into or out of a folder");
    const createQueue =
      res.body.paths["/api/companies/{companyId}/decision-queues"].post;
    expect(createQueue.security).toContainEqual({ AgentBearerAuth: [] });
    expect(createQueue.responses["200"]).toBeDefined();
    expect(createQueue.responses["201"]).toBeDefined();
    expect(
      createQueue.requestBody.content["application/json"].schema,
    ).toMatchObject({
      type: "object",
      properties: {
        key: { type: "string", minLength: 1, maxLength: 80 },
        title: { type: "string", minLength: 1, maxLength: 120 },
      },
      required: ["key", "title"],
    });
    const updateTriage =
      res.body.paths[
        "/api/companies/{companyId}/decision-triage/{sourceKind}/{sourceId}"
      ].put;
    expect(updateTriage.responses["422"]).toBeDefined();
    expect(
      updateTriage.requestBody.content["application/json"].schema.properties,
    ).toMatchObject({
      decideBy: { nullable: true },
      snoozedUntil: { type: "string", format: "date-time", nullable: true },
    });
    expect(
      JSON.stringify(res.body.paths["/api/tool-gateway/tools"].get),
    ).not.toContain("sessionToken");
    expect(
      JSON.stringify(res.body.paths["/api/tool-gateway/tools/call"].post),
    ).not.toContain("sessionToken");
  });

  it("publishes the complete board contract for chat channels", () => {
    const { spec } = loadSpecRoutes();
    const boardSecurity = [{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }];
    const operations = [
      ["get", "/api/companies/{companyId}/chat-endpoints"],
      ["post", "/api/companies/{companyId}/chat-endpoints"],
      ["get", "/api/chat-endpoints/{endpointId}"],
      ["get", "/api/chat-endpoints/{endpointId}/github/configuration"],
      ["put", "/api/chat-endpoints/{endpointId}/github/configuration"],
      ["post", "/api/chat-endpoints/{endpointId}/github/verify"],
      ["put", "/api/chat-endpoints/{endpointId}/github/progress"],
      ["get", "/api/chat-endpoints/{endpointId}/github/reviews"],
      ["get", "/api/chat-endpoints/{endpointId}/github/personal-connections"],
      ["post", "/api/chat-endpoints/{endpointId}/github/identity"],
      ["post", "/api/chat-endpoints/{endpointId}/github/people/lookup"],
      ["post", "/api/chat-endpoints/{endpointId}/github/registration"],
      ["post", "/api/chat-endpoints/{endpointId}/github/app"],
      ["post", "/api/chat-endpoints/{endpointId}/github/repositories/refresh"],
      ["patch", "/api/chat-endpoints/{endpointId}"],
      ["post", "/api/chat-endpoints/{endpointId}/setup"],
      ["post", "/api/chat-endpoints/{endpointId}/setup-secret"],
      ["post", "/api/chat-endpoints/{endpointId}/test"],
      ["post", "/api/chat-endpoints/{endpointId}/photon/inspect"],
      ["get", "/api/chat-endpoints/{endpointId}/resources"],
      ["put", "/api/chat-endpoints/{endpointId}/resources"],
      ["get", "/api/chat-endpoints/{endpointId}/principals"],
      [
        "post",
        "/api/chat-endpoints/{endpointId}/principals/{principalId}/link-intent",
      ],
      [
        "delete",
        "/api/chat-endpoints/{endpointId}/principals/{principalId}/link",
      ],
      ["get", "/api/chat-identity-links/preview"],
      ["post", "/api/chat-identity-links/confirm"],
      ["get", "/api/chat-endpoints/{endpointId}/conversations"],
      ["get", "/api/chat-endpoints/{endpointId}/activity"],
      [
        "post",
        "/api/chat-endpoints/{endpointId}/deliveries/{deliveryId}/replay",
      ],
      [
        "post",
        "/api/chat-endpoints/{endpointId}/publications/{publicationId}/replay",
      ],
      [
        "post",
        "/api/chat-endpoints/{endpointId}/publications/{publicationId}/resolve",
      ],
      ["post", "/api/chat-endpoints/{endpointId}/actions/{actionId}/resolve"],
      [
        "post",
        "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications",
      ],
      ["get", "/api/issues/{issueId}/chat-binding"],
      [
        "get",
        "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications/{publicationId}/status",
      ],
    ] as const;

    for (const [method, routePath] of operations) {
      const operation = spec.paths[routePath]?.[method];
      expect(
        operation,
        `${method.toUpperCase()} ${routePath} is documented`,
      ).toBeDefined();
      expect(
        operation.security,
        `${method.toUpperCase()} ${routePath} is board-only`,
      ).toEqual(boardSecurity);
      expect(operation["x-paperclip-authorization"]).toEqual({
        actor: "board",
      });
      expect(operation.tags).toContain("chat-channels");
    }

    const create = spec.paths["/api/companies/{companyId}/chat-endpoints"].post;
    expect(create.responses["201"]).toBeDefined();
    expect(create.requestBody.content["application/json"].schema).toMatchObject(
      {
        type: "object",
        additionalProperties: false,
        properties: {
          provider: {
            type: "string",
            enum: ["slack", "github", "discord", "microsoft-teams", "telegram", "speko", "imessage-photon"],
          },
          assignedAgentId: { type: "string", format: "uuid" },
        },
        required: ["provider", "assignedAgentId"],
      },
    );

    const endpointResponse =
      spec.paths["/api/chat-endpoints/{endpointId}"].get.responses["200"]
        .content["application/json"].schema;
    expect(endpointResponse).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: {
        assignedAgentId: { type: "string", format: "uuid" },
        status: {
          type: "string",
          enum: [
            "draft",
            "verifying",
            "active",
            "paused",
            "attention",
            "revoked",
            "archived",
          ],
        },
        capabilities: { type: "object", additionalProperties: false },
        setup: { type: "object", additionalProperties: false },
      },
    });
    expect(JSON.stringify(endpointResponse)).not.toContain('"credentials":');
    expect(JSON.stringify(endpointResponse)).not.toContain("privateKey");
    expect(JSON.stringify(endpointResponse)).not.toContain("signingSecret");
    expect(
      endpointResponse.properties.setup.properties.callbacksNeedUpdate,
    ).toEqual({ type: "boolean" });
    expect(
      endpointResponse.properties.setup.properties.callbackSurfaces.properties
        .events.properties.status.enum,
    ).toEqual(["current", "stale", "unverified"]);

    const setup = spec.paths["/api/chat-endpoints/{endpointId}/setup"].post;
    expect(
      setup.requestBody.content["application/json"].schema.properties.action
        .enum,
    ).toEqual([
      "configure",
      "verify",
      "pause",
      "resume",
      "reconnect",
      "remove",
    ]);
    expect(setup.description).toContain(
      "Discord: `applicationId`, `guildId`, `botToken`",
    );
    expect(setup.responses["409"]).toBeDefined();
    expect(setup.responses["422"]).toBeDefined();
    expect(setup.responses["502"]).toBeDefined();
    expect(setup.responses["503"]).toBeDefined();

    const photon = spec.paths["/api/chat-endpoints/{endpointId}/photon/inspect"].post;
    expect(photon.requestBody.content["application/json"].schema.required).toEqual([
      "projectId", "projectSecret",
    ]);
    const photonResponse = photon.responses["200"].content["application/json"].schema;
    expect(photonResponse.properties.allocation.enum).toEqual(["dedicated", "shared"]);
    expect(photonResponse.properties.lines.items.additionalProperties).toBe(false);
    expect(JSON.stringify(photonResponse)).not.toMatch(/projectSecret|token/);
    expect(photon.responses["422"]).toBeDefined();
    expect(photon.responses["429"]).toBeDefined();
    expect(photon.responses["502"]).toBeDefined();
    expect(photon.responses["503"]).toBeDefined();

    const setupSecret =
      spec.paths["/api/chat-endpoints/{endpointId}/setup-secret"].post;
    expect(
      setupSecret.responses["201"].content["application/json"].schema,
    ).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["webhookSecret"],
    });
    expect(setupSecret.responses["409"]).toBeDefined();
    expect(setupSecret.responses["422"]).toBeDefined();

    const resolveAction =
      spec.paths["/api/chat-endpoints/{endpointId}/actions/{actionId}/resolve"]
        .post;
    expect(
      resolveAction.requestBody.content["application/json"].schema.properties
        .action.enum,
    ).toEqual(["mark_delivered", "retry_anyway", "cancel"]);
    expect(resolveAction.responses["409"]).toBeDefined();
    expect(resolveAction.responses["422"]).toBeDefined();

    const activity =
      spec.paths["/api/chat-endpoints/{endpointId}/activity"].get.responses[
        "200"
      ].content["application/json"].schema.oneOf[0].items;
    expect(activity.properties.actionType.enum).toEqual([
      "slash_task_start",
      "provider_effect",
      "github_webhook_ingress",
      "slack_session_sync",
      "slack_session_stop",
    ]);
    const fileTransfer = activity.properties.fileTransfer;
    expect(fileTransfer).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["provider", "phase", "filename", "version"],
      properties: {
        provider: { type: "string", enum: ["microsoft-teams"] },
        version: { type: "integer", minimum: 0, exclusiveMinimum: true },
      },
    });
    expect(Object.keys(fileTransfer.properties).sort()).toEqual([
      "expiresAt",
      "filename",
      "phase",
      "provider",
      "version",
    ]);
    expect(fileTransfer.properties.phase.enum).toHaveLength(15);
    const boardSend =
      spec.paths[
        "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications"
      ].post;
    expect(boardSend.responses["409"]).toBeDefined();
    expect(boardSend.responses["422"]).toBeDefined();
    expect(boardSend.description).toContain(
      "chat_board_send_attachments_already_bound",
    );
    expect(boardSend.description).toContain(
      "Other errors do not establish non-delivery",
    );
    const batchStatus =
      spec.paths[
        "/api/chat-endpoints/{endpointId}/conversations/{conversationId}/publications/{publicationId}/status"
      ].get.responses["200"].content["application/json"].schema;
    expect(batchStatus.required).toEqual(
      expect.arrayContaining([
        "publication",
        "parts",
        "total",
        "published",
        "awaitingConsent",
        "declined",
        "expired",
        "cancelled",
        "settled",
        "canDismiss",
      ]),
    );
    expect(batchStatus.properties.parts.items.properties.fileTransfer).toEqual(
      fileTransfer,
    );
    expect(batchStatus.properties.publication.properties.state.enum).toContain(
      "awaiting_consent",
    );
    const resolvePublication =
      spec.paths[
        "/api/chat-endpoints/{endpointId}/publications/{publicationId}/resolve"
      ].post.requestBody.content["application/json"].schema;
    expect(resolvePublication.properties.fileTransfer).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["phase", "version"],
      properties: {
        phase: { enum: fileTransfer.properties.phase.enum },
        version: { type: "integer", minimum: 0, exclusiveMinimum: true },
      },
    });
    expect(JSON.stringify(batchStatus)).not.toMatch(
      /uploadUrl|privateState|tokenSha256|credentialFingerprint/,
    );

    const replaceResources =
      spec.paths["/api/chat-endpoints/{endpointId}/resources"].put;
    expect(
      replaceResources.requestBody.content["application/json"].schema,
    ).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["resources"],
    });
    expect(replaceResources.responses["409"]).toBeDefined();
    expect(replaceResources.responses["422"]).toBeDefined();

    expect(
      spec.paths[
        "/api/chat-endpoints/{endpointId}/principals/{principalId}/link"
      ].delete.responses["204"],
    ).toBeDefined();
    expect(
      spec.paths[
        "/api/chat-endpoints/{endpointId}/deliveries/{deliveryId}/replay"
      ].post.responses["204"],
    ).toBeDefined();
    expect(
      spec.paths[
        "/api/chat-endpoints/{endpointId}/publications/{publicationId}/replay"
      ].post.responses["204"],
    ).toBeDefined();

    const endpointScopedOperations = operations.filter(
      ([, routePath]) =>
        routePath.includes("{endpointId}") ||
        routePath === "/api/issues/{issueId}/chat-binding",
    );
    for (const [method, routePath] of endpointScopedOperations) {
      expect(
        spec.paths[routePath][method].responses["404"],
        `${method.toUpperCase()} ${routePath} preserves the non-member 404 boundary`,
      ).toBeDefined();
    }

    expect(
      spec.paths["/api/chat-webhooks/{publicId}/{provider}"],
    ).toBeUndefined();
  });

  it("documents session-bound voice authority without durable credentials", () => {
    const {spec} = loadSpecRoutes();
    const start = spec.paths["/api/companies/{companyId}/voice-sessions"].post;
    expect(start.security).toEqual([{BoardSessionAuth: []}]);
    expect(start["x-paperclip-authorization"]).toEqual({actor: "board", sessionBound: true});
    expect(start.requestBody.content["application/json"].schema.required).toEqual(expect.arrayContaining(["endpointId", "idempotencyKey"]));
    expect(start.responses["201"]).toBeDefined();
    expect(JSON.stringify(start.responses)).not.toContain("signingSecret");
    expect(spec.paths["/api/voice-webhooks/{publicId}/tools"]).toBeUndefined();
    expect(spec.paths["/api/voice-webhooks/{publicId}/events"]).toBeUndefined();
    const decision=spec.paths["/api/companies/{companyId}/voice-phone/{endpointId}/incoming/{callId}"].post;
    expect(decision.requestBody.content["application/json"].schema.required).toEqual(expect.arrayContaining(["approve", "approvalCode"]));
  });

  it("documents board-only prompt injection settings and fixed-sample testing", () => {
    const { spec } = loadSpecRoutes();
    const base = "/api/companies/{companyId}/prompt-injection-prevention";
    for (const [method, suffix] of [["get", ""], ["put", ""], ["get", "/models"], ["post", "/test"]]) {
      expect(spec.paths[base + suffix][method]["x-paperclip-authorization"]).toEqual({ actor: "board" });
      expect(spec.paths[base + suffix][method].security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    }
    expect(spec.paths[base].put.requestBody.content["application/json"].schema).toMatchObject({
      additionalProperties: false, required: ["enabled", "connectionId", "grantId", "model"],
    });
    expect(spec.paths[base + "/test"].post.requestBody.content["application/json"].schema).toMatchObject({
      type: "object", additionalProperties: false, properties: {},
    });
  });

  it("covers the mounted server routes exactly", () => {
    const {
      routes: actualRoutes,
      excludedRoutes,
      unknownRouteFiles,
    } = loadActualRoutes();
    const { routes: specRoutes } = loadSpecRoutes();

    const missingInSpec = [...actualRoutes]
      .filter((route) => !specRoutes.has(route))
      .sort();
    const extraInSpec = [...specRoutes]
      .filter(
        (route) =>
          !actualRoutes.has(route) && !specOnlyContractFirstRoutes.has(route),
      )
      .sort();

    expect({
      unknownRouteFiles,
      missingInSpec,
      extraInSpec,
      excludedRoutes: [...excludedRoutes].sort(),
    }).toEqual({
      unknownRouteFiles: [],
      missingInSpec: [],
      extraInSpec: [],
      excludedRoutes: [...explicitOpenApiOperationCoverageExclusions].sort(),
    });
  });

  it("documents the Claude account pool, device and wait routes with their error codes", () => {
    const { spec } = loadSpecRoutes();
    const board = [{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }];
    const codesOf = (response: { content: Record<string, { schema: { properties: { code: { enum: string[] } } } }> }) =>
      response.content["application/json"].schema.properties.code.enum;

    for (const [method, path] of [
      ["get", "/api/me/ai-accounts"],
      ["post", "/api/me/ai-accounts"],
      ["put", "/api/me/ai-accounts/{accountId}/credential"],
      ["get", "/api/companies/{companyId}/ai-accounts"],
      ["put", "/api/agents/{agentId}/ai-account"],
      ["get", "/api/companies/{companyId}/devices"],
      ["post", "/api/companies/{companyId}/devices/{deviceId}/check-now"],
      ["put", "/api/companies/{companyId}/execution-wait-settings"],
    ] as const) {
      expect(spec.paths[path][method].security, `${method} ${path}`).toEqual(board);
      expect(spec.paths[path][method]["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board" });
    }
    // An agent reads its own binding.
    expect(spec.paths["/api/agents/{agentId}/ai-account"].get["x-paperclip-authorization"]).toEqual({ actor: "board_or_agent" });
    for (const [method, path] of [
      ["patch", "/api/instance/ai-accounts/{accountId}"],
      ["post", "/api/instance/ai-accounts/migration/run"],
      ["patch", "/api/instance/devices/{deviceId}"],
      ["put", "/api/instance/ai-hosts/{hostId}/environments"],
    ] as const) {
      expect(spec.paths[path][method]["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board", instanceAdmin: true });
    }

    const created = spec.paths["/api/me/ai-accounts"].post;
    expect(created.responses["201"]).toBeDefined();
    expect(created.requestBody.content["application/json"].schema.properties).toMatchObject({
      credentialType: { type: "string", enum: ["subscription", "api_key"] },
      importFrom: { oneOf: expect.any(Array) },
    });
    expect(codesOf(created.responses["409"])).toEqual(["ai_account_duplicate"]);

    const bind = spec.paths["/api/agents/{agentId}/ai-account"].put;
    expect(codesOf(bind.responses["403"])).toEqual(["ai_account_binding_forbidden"]);
    expect(codesOf(bind.responses["409"])).toEqual(["device_account_limit"]);
    expect(codesOf(bind.responses["422"])).toEqual([
      "ai_account_not_eligible",
      "ai_account_incompatible",
      "ai_account_auto_order_empty",
      "ai_account_auto_order_unplaceable",
    ]);
    // Fork (2026-12-02): the company's automatic account order.
    const orderPath = spec.paths["/api/companies/{companyId}/ai-account-order"];
    expect(orderPath.get.responses["200"]).toBeDefined();
    expect(orderPath.put.requestBody.content["application/json"].schema.properties).toMatchObject({ accountIds: { type: "array" } });
    expect(codesOf(orderPath.put.responses["409"])).toEqual(["ai_account_auto_order_in_use"]);
    expect(codesOf(orderPath.put.responses["422"])).toEqual(["ai_account_not_eligible"]);
    expect(bind.responses["409"].content["application/json"].schema.properties.details.properties).toMatchObject({
      limit: { type: "integer" },
      accounts: { type: "array" },
      otherCompaniesAccounts: { type: "integer" },
    });
    expect(codesOf(spec.paths["/api/me/ai-accounts/{accountId}"].delete.responses["409"])).toEqual(["ai_account_in_use"]);
    expect(spec.paths["/api/me/ai-accounts/{accountId}"].delete.parameters).toContainEqual({
      name: "release", in: "query", required: false, schema: { type: "string", enum: ["true"] },
    });
    expect(codesOf(spec.paths["/api/instance/ai-accounts/{accountId}"].patch.responses["422"])).toEqual(["ai_account_owner_unknown"]);

    // The retired routes answer every caller with 410 and take no body.
    for (const [method, path] of [
      ["post", "/api/instance/ai-hosts/{hostId}/accounts"],
      ["put", "/api/instance/ai-accounts/{accountId}/projects"],
    ] as const) {
      const operation = spec.paths[path][method];
      expect(operation.requestBody, `${method} ${path}`).toBeUndefined();
      expect(operation.security).toEqual([]);
      expect(Object.keys(operation.responses)).toEqual(["410"]);
      expect(codesOf(operation.responses["410"])).toEqual(["ai_account_route_moved"]);
      expect(operation.responses["410"].content["application/json"].schema.properties.details.properties.replacements).toMatchObject({ type: "array" });
    }

    // The legacy list's other environments are those without an explicit mapping; most still reach a derived device.
    const hosts = spec.paths["/api/instance/ai-hosts"].get;
    expect(hosts.description).toContain("active environments without an explicit mapping");
    expect(hosts.description).not.toContain("mapped to no device");

    const checkNow = spec.paths["/api/companies/{companyId}/devices/{deviceId}/check-now"].post;
    expect(codesOf(checkNow.responses["429"])).toEqual(["check_now_rate_limited"]);
    expect(checkNow.responses["429"].headers["Retry-After"]).toBeDefined();
    const retryNow = spec.paths["/api/issues/{id}/scheduled-retry/retry-now"].post;
    expect(codesOf(retryNow.responses["409"])).toEqual(["resource_still_unavailable"]);
    expect(codesOf(retryNow.responses["429"])).toEqual(["check_now_rate_limited"]);

    // Saves that move an agent are refused under the account pool's placement rules. Those
    // upstream routes answer the same statuses with codes of their own too, so `code` and
    // `details` stay open there and the fork's codes are listed beside them.
    type UpstreamCoded = {
      content: Record<string, { schema: { properties: Record<string, unknown> } }>;
      "x-paperclip-error-codes": string[];
      "x-paperclip-error-details": Record<string, { properties: Record<string, unknown> }>;
    };
    const forkCodesOf = (response: UpstreamCoded) => {
      const schema = response.content["application/json"].schema;
      expect(schema.properties.code).toEqual({ type: "string" });
      expect(schema.properties.details).toEqual({ type: "object", additionalProperties: {} });
      return response["x-paperclip-error-codes"];
    };
    const save = spec.paths["/api/agents/{id}"].patch;
    expect(forkCodesOf(save.responses["403"])).toEqual(["ai_account_binding_forbidden"]);
    expect(forkCodesOf(save.responses["409"])).toEqual(["placement_conflict", "device_account_limit"]);
    expect(save.responses["409"]["x-paperclip-error-details"].device_account_limit.properties).toMatchObject({
      limit: { type: "integer" },
      accounts: { type: "array" },
    });
    // Fork (2026-12-03): plus the rooms' agent tree rule for a new `reportsTo`.
    expect(forkCodesOf(save.responses["422"])).toEqual([
      "ai_account_incompatible",
      "ai_connection_company_pool_retired",
      "ai_connection_router_unsupported",
      "room_agent_manager_outside_room",
      "room_agent_manager_required",
      "room_lead_manager_not_lead",
    ]);
    expect(forkCodesOf(spec.paths["/api/approvals/{id}/approve"].post.responses["409"])).toContain("device_account_limit");
    expect(forkCodesOf(spec.paths["/api/agents/{id}/config-revisions/{revisionId}/rollback"].post.responses["422"])).toEqual(["ai_account_incompatible"]);
    for (const path of ["/api/companies/{companyId}/agents", "/api/companies/{companyId}/agent-hires"] as const) {
      expect(forkCodesOf(spec.paths[path].post.responses["422"]), path).toEqual([
        "ai_connection_company_pool_retired",
        "ai_connection_router_unsupported",
      ]);
    }
  });

  it("documents the authenticated personal primary-agent contract", () => {
    const { spec } = loadSpecRoutes();
    const path = spec.paths["/api/companies/{companyId}/primary-agent/me"];
    for (const operation of [path.get, path.put]) {
      expect(operation["x-paperclip-authorization"]).toEqual({ actor: "board" });
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
      expect(operation.responses["200"].content["application/json"].schema.required).toEqual([
        "companyId", "userId", "primaryAgentId", "initialized",
      ]);
    }
    expect(path.put.requestBody.content["application/json"].schema).toMatchObject({
      additionalProperties: false,
      required: ["primaryAgentId"],
      properties: { primaryAgentId: { type: "string", format: "uuid" } },
    });
    expect(path.put.responses["422"]).toBeDefined();
  });

  it("documents Muse operator management separately from receiver credentials", () => {
    const { spec } = loadSpecRoutes();
    const base = "/api/companies/{companyId}/agents/{agentId}/muse-binding";
    const operations = [
      ["get", "/api/companies/{companyId}/muse-invitations"],
      ["post", "/api/companies/{companyId}/muse-invitations"],
      ["get", base], ["post", base], ["post", `${base}/verify`],
      ["post", `${base}/revoke`], ["post", `${base}/attest-stop`],
      ["post", `${base}/attest-detector-cleanup`],
      ["get", `${base}/qualification`], ["post", `${base}/qualification`], ["delete", `${base}/qualification`],
    ];
    for (const [method, routePath] of operations) {
      const operation = spec.paths[routePath][method];
      expect(operation["x-paperclip-authorization"]).toEqual({ actor: "board" });
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
      expect(operation.responses["403"]).toBeDefined();
    }
    expect(spec.paths[base].post.responses["201"]).toBeDefined();
    expect(spec.paths[base].post.responses["201"].content["application/json"].schema.properties.assetVersion.enum).toEqual([MUSE_ASSET_VERSION]);
    expect(spec.paths[`${base}/revoke`].post.responses["204"]).toBeDefined();
    expect(spec.paths[`${base}/qualification`].delete.responses["204"]).toBeDefined();
    expect(spec.paths[`${base}/qualification`].get.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "bindingId", in: "query", required: true }),
      expect.objectContaining({ name: "qualificationId", in: "query", required: true }),
    ]));
    for (const route of MUSE_PUBLIC_ROUTES) expect(spec.paths[route.path]).toBeUndefined();
  });

  it("documents operator Dot invitations and current pairing and event-test fields", () => {
    const { spec } = loadSpecRoutes();
    const invitations = spec.paths["/api/companies/{companyId}/dot-invitations"];
    for (const operation of [invitations.get, invitations.post]) {
      expect(operation["x-paperclip-authorization"]).toEqual({ actor: "board" });
      expect(operation.responses["200"]).toBeDefined();
    }
    expect(invitations.post.requestBody.content["application/json"].schema.additionalProperties).toBe(false);
    const base = "/api/companies/{companyId}/agents/{agentId}/dot-binding";
    expect(spec.paths[base].post.requestBody.content["application/json"].schema.properties.replaceBindingId).toMatchObject({ type: "string", format: "uuid" });
    expect(spec.paths[base + "/event-test"].post.requestBody.content["application/json"].schema.properties.bindingId).toMatchObject({ type: "string", format: "uuid" });
  });

  it("documents board-only repository discovery and selection", () => {
    const { spec } = loadSpecRoutes();
    const discovery = spec.paths["/api/companies/{companyId}/project-repositories"].get;
    const replacement = spec.paths["/api/projects/{id}/repositories"].put;
    for (const operation of [discovery, replacement]) {
      expect(operation["x-paperclip-authorization"]).toEqual({ actor: "board" });
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    }
    expect(replacement.requestBody.content["application/json"].schema.required).toContain("repositoryIds");
    expect(replacement.responses["422"]).toBeDefined();
  });

  it("documents the manager-only GitHub wizard and compatible owner-aware registration", () => {
    const { spec } = loadSpecRoutes();
    for (const [suffix, method] of [["draft", "put"], ["setup", "post"], ["identity/start", "post"], ["identity/confirm", "post"]]) {
      const operation = spec.paths[`/api/chat-endpoints/{endpointId}/github/${suffix}`][method];
      expect(operation["x-paperclip-authorization"]).toEqual({ actor: "board" });
      expect(operation.security).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    }
    const registration = spec.paths["/api/chat-endpoints/{endpointId}/github/registration"].post;
    const input = registration.requestBody.content["application/json"].schema;
    expect(input.properties.ownerType.enum).toEqual(["personal", "organization"]);
    expect(input.required).not.toContain("ownerType");
    const response = registration.responses["200"].content["application/json"].schema;
    expect(response.oneOf ?? response.anyOf).toHaveLength(2);
  });

  it("documents GitHub recovery, draft receipts, paged repositories and old review lookups", () => {
    const { spec } = loadSpecRoutes();
    const root = "/api/chat-endpoints/{endpointId}/github/";
    const setup = spec.paths[root + "setup"].post.responses["200"].content["application/json"].schema;
    expect(setup.properties.restartableRegistrationId.format).toBe("uuid");
    const restart = spec.paths[root + "registration/restart"].post;
    expect(restart["x-paperclip-authorization"]).toEqual({ actor: "board" });
    const restartInput = restart.requestBody.content["application/json"].schema;
    expect(restartInput.required).toEqual(expect.arrayContaining(["registrationId", "appNotCreated"]));
    expect(restartInput.properties.appNotCreated.enum ?? [restartInput.properties.appNotCreated.const]).toEqual([true]);
    const receipt = spec.paths[root + "draft"].put.responses["200"].content["application/json"].schema;
    expect(receipt.required).toEqual(["saved"]);
    expect(receipt.properties).not.toHaveProperty("state");
    const app = spec.paths[root + "app"].post.requestBody.content["application/json"].schema;
    expect(app.properties.clientId).toBeDefined();
    expect(app.properties.clientSecret).toBeDefined();
    expect(app.required).not.toContain("clientId");
    const page = spec.paths[root + "repositories"].get;
    expect(page.parameters.map((param: { name: string }) => param.name)).toEqual(expect.arrayContaining(["endpointId", "offset", "limit", "search"]));
    expect(page.responses["200"].content["application/json"].schema.properties).toHaveProperty("totalCount");
    expect(spec.paths[root + "repositories/access"].put["x-paperclip-authorization"]).toEqual({ actor: "board" });
    const review = spec.paths[root + "reviews/{reviewId}"].get;
    expect(review.parameters.map((param: { name: string }) => param.name)).toEqual(["endpointId", "reviewId"]);
    expect(review.responses["404"]).toBeDefined();
  });

  it("documents auth and reviewed response-code invariants", () => {
    const { spec } = loadSpecRoutes();

    expect(spec.paths["/api/openapi.json"].get.security).toEqual([]);
    expect(
      spec.paths["/runtime-tools/github/credentials"].post.security,
    ).toEqual([{ RuntimeToolsBearerAuth: [] }]);
    expect(spec.paths["/api/plugins/install"].post.security).toEqual([
      { BoardSessionAuth: [] },
      { BoardApiKeyAuth: [] },
    ]);
    expect(
      spec.paths["/api/plugins/install"].post["x-paperclip-authorization"],
    ).toEqual({
      actor: "board",
      instanceAdmin: true,
    });
    expect(
      spec.paths["/api/execution-workspaces/{id}/reconcile-branch"].post
        .security,
    ).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    expect(
      spec.paths["/api/execution-workspaces/{id}/reconcile-branch"].post[
        "x-paperclip-authorization"
      ],
    ).toEqual({
      actor: "board",
    });
    expect(
      spec.paths["/api/companies/{companyId}/cost-events"].post.responses[
        "201"
      ],
    ).toBeDefined();
    expect(
      spec.paths["/api/companies/{companyId}/cost-events"].post.responses[
        "403"
      ],
    ).toBeDefined();
    expect(
      spec.paths["/api/companies/{companyId}/managed-agent-profiles"].post
        .security,
    ).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    expect(
      spec.paths["/api/companies/{companyId}/remote-agent-profiles"].get
        .security,
    ).toEqual([{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }]);
    const remoteAgentProfileBody =
      spec.paths["/api/companies/{companyId}/remote-agent-profiles"].post
        .requestBody.content["application/json"].schema;
    expect(remoteAgentProfileBody.properties.service).toMatchObject({
      type: "string",
      enum: ["aws_bedrock_agentcore_harness"],
    });
    expect(
      remoteAgentProfileBody.properties.credentialSecretId,
    ).toBeUndefined();
    expect(
      spec.paths["/api/instance/database-backups"].post.responses["201"],
    ).toBeDefined();
    expect(
      spec.paths["/api/invites/{token}/accept"].post.responses["202"],
    ).toBeDefined();
    expect(
      spec.paths["/api/board-api-keys"].post.responses["201"],
    ).toBeDefined();
    expect(
      spec.paths["/api/companies/import"].post.responses["202"],
    ).toBeDefined();
    expect(
      spec.paths["/api/routines/{id}/run"].post.responses["422"],
    ).toBeDefined();
  });

  it("publishes the Claude browser-code grammar and strict setup-token response shapes", () => {
    const { spec } = loadSpecRoutes();
    const base = "/api/companies/{companyId}/setup-token-login-sessions";

    // The submitted browser code carries the bounded printable-ASCII grammar.
    const codeBody =
      spec.paths[`${base}/{sessionId}/code`].post.requestBody.content[
        "application/json"
      ].schema;
    const browserCode = codeBody.properties.browserCode;
    expect(browserCode.minLength).toBe(1);
    expect(browserCode.maxLength).toBe(512);
    expect(typeof browserCode.pattern).toBe("string");
    expect(browserCode.pattern.length).toBeGreaterThan(0);

    // Every Claude request object forbids an unknown property.
    const startBody =
      spec.paths[base].post.requestBody.content["application/json"].schema;
    expect(startBody.additionalProperties).toBe(false);
    expect(codeBody.additionalProperties).toBe(false);

    // The four contract-first routes carry typed strict response schemas.
    const responseSchemas: Record<string, Record<string, unknown>> = {
      start:
        spec.paths[base].post.responses["201"].content["application/json"]
          .schema,
      status:
        spec.paths[`${base}/{sessionId}`].get.responses["200"].content[
          "application/json"
        ].schema,
      prompt:
        spec.paths[`${base}/{sessionId}/prompt`].get.responses["200"].content[
          "application/json"
        ].schema,
      code: spec.paths[`${base}/{sessionId}/code`].post.responses["200"]
        .content["application/json"].schema,
    };
    const forbiddenProperties = ["token", "accountId", "leaseId"];
    for (const [name, schema] of Object.entries(responseSchemas)) {
      expect(schema.type, `${name} response is a typed object`).toBe("object");
      expect(schema.additionalProperties, `${name} response is strict`).toBe(
        false,
      );
      const properties = (schema.properties ?? {}) as Record<string, unknown>;
      expect(
        Object.keys(properties).length,
        `${name} response lists properties`,
      ).toBeGreaterThan(0);
      for (const forbidden of forbiddenProperties) {
        expect(
          properties[forbidden],
          `${name} response hides ${forbidden}`,
        ).toBeUndefined();
      }
      // No property name looks like a raw prompt secret or a token.
      for (const property of Object.keys(properties)) {
        expect(
          /token|secret|accountId|leaseId/i.test(property),
          `${name}.${property} is not secret-adjacent`,
        ).toBe(false);
      }
    }

    // The status and code routes share the public response; it hides the prompt.
    expect(responseSchemas.status.properties).toEqual(
      responseSchemas.code.properties,
    );
    expect(
      (responseSchemas.status.properties as Record<string, unknown>).prompt,
    ).toBeUndefined();
    // The owner start response adds the panel mode and the one-time prompt.
    expect(
      (responseSchemas.start.properties as Record<string, unknown>).panelMode,
    ).toBeDefined();
    expect(
      (responseSchemas.start.properties as Record<string, unknown>).prompt,
    ).toBeDefined();
    // The prompt route returns the authorization URL and the optional transport
    // advisory. The advisory is present on a non-confidential transport, so the
    // client can show a non-blocking disclaimer.
    expect(
      Object.keys(responseSchemas.prompt.properties as Record<string, unknown>),
    ).toEqual(["authorizationUrl", "transportAdvisory"]);
  });

  it("documents the 404 non-member gate on the Claude setup-token cancel route", () => {
    const { spec } = loadSpecRoutes();
    const cancel =
      spec.paths[
        "/api/companies/{companyId}/setup-token-login-sessions/{sessionId}/cancel"
      ].post;
    // The 404 is reachable at run time. The company-access gate returns a fixed
    // 404 for a non-member before the cancel logic runs, so the spec declares
    // it. The idempotent cancel still returns 200 for an owner-scoped missing,
    // terminal, or foreign session id.
    const codes = Object.keys(cancel.responses).sort();
    expect(codes).toEqual(["200", "401", "403", "404"]);
  });
});


describe("heartbeat run ID OpenAPI contract", () => {
  it("publishes the runtime UUID constraint and 400 response on all agent-router run endpoints", async () => {
    const response = await request(createApp()).get("/api/openapi.json");
    expect(response.status).toBe(200);
    const paths = response.body.paths;
    let checked = 0;
    for (const [path, operations] of Object.entries(paths)) {
      if (!path.startsWith("/api/heartbeat-runs/{runId}") || path.endsWith("/issues")) continue;
      for (const operation of Object.values(operations as Record<string, any>)) {
        const parameter = operation.parameters.find((param: { name: string }) => param.name === "runId");
        expect(parameter.schema.pattern).toEqual(expect.any(String));
        const pattern = new RegExp(parameter.schema.pattern);
        for (const id of [
          "aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa",
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          "AAAAAAAA-AAAA-5AAA-BAAA-AAAAAAAAAAAA",
        ]) expect(pattern.test(id), id).toBe(true);
        for (const id of [
          "undefined", "not-a-uuid", " aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa ",
          "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa", "aaaaaaaa-aaaa-4aaa-0aaa-aaaaaaaaaaaa",
          "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\n",
        ]) expect(pattern.test(id), JSON.stringify(id)).toBe(false);
        expect(operation.responses["400"]).toBeDefined();
        checked++;
      }
    }
    expect(checked).toBe(12);
  });
});

// Fork: rooms, the Decision Center, releases, creative work, agent work, agent
// permissions and password reset links (doc/departments.md).
describe("fork departments OpenAPI contract", () => {
  const board = [{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }];
  const codesOf = (response: { content: Record<string, { schema: { properties: { code: { enum: string[] } } } }> }) =>
    response.content["application/json"].schema.properties.code.enum;

  it("marks people-only operations as board and keeps agent reads and writes open", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path] of [
      ["post", "/api/companies/{companyId}/departments/setup"],
      ["put", "/api/departments/{id}/members"],
      ["patch", "/api/department-standing-rules/{id}"],
      ["get", "/api/companies/{companyId}/decision-center"],
      ["post", "/api/companies/{companyId}/release-labels/sync"],
      ["delete", "/api/roadmap-items/{id}/release-notes/store/{locale}"],
      ["post", "/api/roadmap-items/{id}/release-notes/store/{locale}/approve"],
      ["get", "/api/agents/{agentId}/integrations/brief"],
      ["post", "/api/agents/{agentId}/integrations/{key}"],
      ["post", "/api/integration-definitions/{id}/archive"],
      ["post", "/api/companies/{companyId}/members/{memberId}/password-reset-links"],
    ] as const) {
      expect(spec.paths[path][method].security, `${method} ${path}`).toEqual(board);
      expect(spec.paths[path][method]["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board" });
    }
    for (const [method, path] of [
      ["get", "/api/companies/{companyId}/departments"],
      ["get", "/api/departments/{id}/open-work"],
      ["get", "/api/issues/{id}/decision-outcomes"],
      ["post", "/api/companies/{companyId}/roadmap-items"],
      ["put", "/api/issues/{id}/roadmap-item"],
      ["put", "/api/issues/{id}/wait-reason"],
      ["get", "/api/companies/{companyId}/issue-release-tags"],
      ["put", "/api/roadmap-items/{id}/release-notes/store/{locale}"],
      ["patch", "/api/roadmap-items/{id}/checklist/{stepKey}"],
      ["get", "/api/projects/{id}/version-history"],
      ["post", "/api/creative-items/{id}/comments"],
      ["get", "/api/companies/{companyId}/agent-work"],
    ] as const) {
      expect(spec.paths[path][method]["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board_or_agent" });
    }
    for (const method of ["get", "post"] as const) {
      const operation = spec.paths["/api/password-reset/{token}"][method];
      expect(operation.security).toEqual([]);
      expect(operation.responses["429"]).toBeDefined();
      expect(operation.responses["200"].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    }
  });

  it("publishes the fork's error codes, optional bodies and the blocked-task wait", () => {
    const { spec } = loadSpecRoutes();
    expect(codesOf(spec.paths["/api/departments/{id}/open-work"].get.responses["404"])).toEqual(["not_found"]);
    expect(codesOf(spec.paths["/api/issues/{id}/roadmap-item"].put.responses["422"])).toContain("release_wait_is_not_blocked");
    expect(codesOf(spec.paths["/api/issues/{id}/wait-reason"].delete.responses["422"])).toEqual(["wait_reason_still_needed"]);
    expect(codesOf(spec.paths["/api/companies/{companyId}/creative-items"].get.responses["400"])).toEqual(["invalid_id", "invalid_query"]);
    expect(spec.paths["/api/companies/{companyId}/creative-items"].get.parameters).toContainEqual(expect.objectContaining({
      name: "closedWithinDays", in: "query", required: false, schema: expect.objectContaining({ type: "integer", minimum: 1, maximum: 3650 }),
    }));
    expect(codesOf(spec.paths["/api/roadmap-items/{id}/release-notes/internal/generate"].post.responses["409"]))
      .toEqual(["release_note_overwrite_required", "release_note_changed"]);
    expect(codesOf(spec.paths["/api/roadmap-items/{id}/release-notes/store/{locale}/approve"].post.responses["403"]))
      .toContain("release_note_approve_requires_person");
    for (const path of [
      "/api/roadmap-items/{id}/release-notes/internal/generate",
      "/api/roadmap-items/{id}/release-notes/store/{locale}/approve",
    ]) {
      const body = spec.paths[path].post.requestBody;
      expect(body.required, path).toBe(false);
      expect(body.content["application/json"].schema.properties, path).toHaveProperty("expectedUpdatedAt");
    }
    expect(codesOf(spec.paths["/api/integration-definitions/{id}/archive"].post.responses["409"]))
      .toContain("agent_integration_definition_in_use");
    expect(JSON.stringify(spec.paths["/api/agents/{agentId}/integrations/{key}"].post.responses)).not.toMatch(/secretIds|secret_ids/);

    // Upstream routes the fork hooks into: the wait on PATCH /issues/{id}, the card on questions and approvals.
    const patch = spec.paths["/api/issues/{id}"].patch;
    expect(patch.requestBody.content["application/json"].schema.properties.waitReason.properties.kind.enum)
      .toEqual(["task", "person", "device", "date", "other"]);
    expect(patch.responses["422"]["x-paperclip-error-codes"]).toEqual(expect.arrayContaining(["release_wait_is_not_blocked", "blocked_needs_wait"]));
    expect(spec.paths["/api/issues/{id}/interactions"].post.responses["422"]["x-paperclip-error-codes"]).toEqual(["decision_card_invalid"]);
    expect(spec.paths["/api/companies/{companyId}/approvals"].post.responses["422"]["x-paperclip-error-codes"]).toEqual(["decision_card_invalid"]);
    expect(spec.paths["/api/issues/{id}/interactions/{interactionId}/reject"].post.requestBody.content["application/json"].schema.properties)
      .toHaveProperty("decisionChangesRequested");
  });

  // Fork (room setup): Settings › Odalar.
  it("lists the room setup operations as board-only with their refusal codes", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path] of [
      ["get", "/api/companies/{companyId}/departments/setup-preview"],
      ["get", "/api/companies/{companyId}/departments/settings"],
      ["put", "/api/companies/{companyId}/departments/order"],
      ["put", "/api/departments/{id}/categories"],
      ["get", "/api/departments/{id}/archive-blockers"],
      ["post", "/api/departments/{id}/archive"],
    ] as const) {
      expect(spec.paths[path][method].security, `${method} ${path}`).toEqual(board);
      expect(spec.paths[path][method]["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board" });
    }
    expect(spec.paths["/api/departments/{id}/archive-blockers"].get.responses).toHaveProperty("200");
    expect(codesOf(spec.paths["/api/departments/{id}/members"].put.responses["422"]))
      .toEqual(["member_not_active", "decider_cannot_decide"]);
    expect(codesOf(spec.paths["/api/departments/{id}/archive"].post.responses["409"])).toEqual(["department_not_empty"]);
    expect(spec.paths["/api/departments/{id}/archive"].post.requestBody.required).toBe(false);
    expect(codesOf(spec.paths["/api/companies/{companyId}/departments/order"].put.responses["409"])).toEqual(["room_order_stale"]);
    expect(codesOf(spec.paths["/api/companies/{companyId}/departments/order"].put.responses["422"])).toEqual(["room_order_invalid"]);
    expect(codesOf(spec.paths["/api/departments/{id}/categories"].put.responses["409"])).toEqual(["department_archived"]);
    expect(codesOf(spec.paths["/api/departments/{id}/agents"].put.responses["409"])).toEqual(["agent_leads_other_room"]);
    expect(codesOf(spec.paths["/api/departments/{id}"].patch.responses["409"]))
      .toEqual(["department_key_taken", "agent_leads_other_room", "department_not_empty"]);
    expect(codesOf(spec.paths["/api/companies/{companyId}/departments"].post.responses["409"]))
      .toEqual(["agent_leads_other_room", "department_key_taken"]);
  });
});

// Fork (finance): the Finans module's company routes (doc/business-finance.md §6, §12.2).
describe("fork business-finance OpenAPI contract", () => {
  const board = [{ BoardSessionAuth: [] }, { BoardApiKeyAuth: [] }];
  const root = "/api/companies/{companyId}/business-finance";
  const codesOf = (response: { content: Record<string, { schema: { properties: { code: { enum: string[] } } } }> }) =>
    response.content["application/json"].schema.properties.code.enum;

  it("lists the owner routes as board-only and keeps the access read open to agents", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path] of [
      ["get", `${root}/settings`],
      ["put", `${root}/settings`],
      ["post", `${root}/enable`],
      ["post", `${root}/disable`],
      ["get", `${root}/sources`],
      ["post", `${root}/sources`],
      ["patch", `${root}/sources/{sourceId}`],
    ] as const) {
      const operation = spec.paths[path][method];
      expect(operation.tags, `${method} ${path}`).toEqual(["business-finance"]);
      expect(operation.security, `${method} ${path}`).toEqual(board);
      expect(operation["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board" });
      expect(codesOf(operation.responses["403"]), `${method} ${path}`)
        .toEqual(["business_finance_owner_required", "business_finance_agent_forbidden"]);
      const success = operation.responses[method === "post" && path.endsWith("/sources") ? "201" : "200"];
      expect(success.headers["Cache-Control"].schema.enum, `${method} ${path}`).toEqual(["no-store"]);
    }
    const access = spec.paths[`${root}/access`].get;
    expect(access["x-paperclip-authorization"]).toEqual({ actor: "board_or_agent" });
    expect(access.responses["200"].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    expect(codesOf(access.responses["404"])).toEqual(["not_found"]);
  });

  it("publishes the finance error codes and optional switch bodies", () => {
    const { spec } = loadSpecRoutes();
    expect(codesOf(spec.paths[`${root}/settings`].put.responses["422"]))
      .toEqual(["reporting_currency_fixed", "invalid_time_zone", "thresholds_invalid", "forecast_thresholds_invalid", "agent_not_in_company"]);
    expect(codesOf(spec.paths[`${root}/sources`].get.responses["400"])).toEqual(["invalid_query"]);
    // Fork (finance) AppsFlyer (§8.9): one live source per AppsFlyer app.
    expect(codesOf(spec.paths[`${root}/sources`].post.responses["409"])).toEqual(["source_exists", "source_app_taken"]);
    // Fork (finance, review 1a decision 8): a typed name that cleans to empty answers 422 source_name_invalid.
    expect(codesOf(spec.paths[`${root}/sources`].post.responses["422"])).toEqual(["source_name_invalid", "service_not_available", "link_not_in_company"]);
    expect(codesOf(spec.paths[`${root}/sources/{sourceId}`].patch.responses["422"])).toEqual(["source_name_invalid"]);
    // Fork (finance) DigitalOcean (2026-12-01): a replaced invoice set over manual rows of it answers manual_overlap.
    expect(codesOf(spec.paths[`${root}/sources/{sourceId}`].patch.responses["409"])).toEqual(["source_wrong_mode", "manual_overlap"]);
    expect(codesOf(spec.paths[`${root}/sources/{sourceId}`].patch.responses["404"])).toEqual(["not_found"]);
    for (const action of ["enable", "disable"]) {
      expect(spec.paths[`${root}/${action}`].post.requestBody.required, action).toBe(false);
    }
    const pullTime = spec.paths[`${root}/sources/{sourceId}`].patch.requestBody.content["application/json"].schema.properties.pullLocalTime;
    expect(pullTime.pattern).toBe("^(0[4-9]|10):[0-5][0-9]$");
    // No secret value, version material or binding id is part of any finance request or response contract.
    expect(JSON.stringify(Object.entries(spec.paths).filter(([path]) => path.startsWith(root)))).not.toMatch(/material|secretValue|valueSha256/);
  });

  // Round 3: key entry (§6.2.5), device setup (§6.2.6) and the signed device routes (§6.2.7, §9.4).
  const ownerOperations = [
    ["get", `${root}/sources/{sourceId}/secret-options`, "200"],
    ["post", `${root}/sources/{sourceId}/connect`, "200"],
    ["post", `${root}/sources/{sourceId}/test`, "200"],
    ["post", `${root}/sources/{sourceId}/activate`, "200"],
    ["post", `${root}/sources/{sourceId}/pull-now`, "200"],
    ["post", `${root}/sources/{sourceId}/disconnect`, "200"],
    ["post", `${root}/sources/{sourceId}/resend`, "200"],
    ["get", `${root}/sources/{sourceId}/device-candidates`, "200"],
    ["post", `${root}/sources/{sourceId}/device-setup`, "201"],
    ["get", `${root}/sources/{sourceId}/setup`, "200"],
    ["post", `${root}/device-setups/{setupId}/provider-done`, "200"],
    ["post", `${root}/device-setups/{setupId}/recheck`, "200"],
    ["post", `${root}/device-setups/{setupId}/cancel`, "200"],
  ] as const;
  const deviceOperations = [
    ["post", `${root}/device/check`],
    ["post", `${root}/device/ingest`],
    ["post", `${root}/device/rotate`],
    ["get", `${root}/device/status`],
  ] as const;
  const deviceUnauthorizedCodes = [
    "device_signature_missing",
    "device_key_unknown",
    "device_key_revoked",
    "device_timestamp_skew",
    "device_signature_invalid",
    "device_nonce_reused",
  ];

  it("lists the key-entry and device-setup owner routes as board-only with the owner refusals", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path, success] of ownerOperations) {
      const operation = spec.paths[path][method];
      expect(operation.tags, `${method} ${path}`).toEqual(["business-finance"]);
      expect(operation.security, `${method} ${path}`).toEqual(board);
      expect(operation["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board" });
      expect(codesOf(operation.responses["403"]), `${method} ${path}`)
        .toEqual(["business_finance_owner_required", "business_finance_agent_forbidden"]);
      expect(codesOf(operation.responses["404"]), `${method} ${path}`).toEqual(["not_found"]);
      expect(operation.responses[success].headers["Cache-Control"].schema.enum, `${method} ${path}`).toEqual(["no-store"]);
      expect(operation.description, `${method} ${path}`).toMatch(/Company owners only/);
    }
    // Every write names its activity action; the reads say they are read-only.
    for (const [method, path] of ownerOperations) {
      expect(spec.paths[path][method].description, `${method} ${path}`).toMatch(method === "get" ? /[Rr]ead-only/ : /Activity: `business_finance\./);
    }
  });

  it("publishes the key-entry and device-setup refusal codes and body rules", () => {
    const { spec } = loadSpecRoutes();
    const sources = `${root}/sources/{sourceId}`;
    expect(codesOf(spec.paths[`${sources}/secret-options`].get.responses["409"])).toEqual(["source_wrong_mode"]);
    const connect = spec.paths[`${sources}/connect`].post;
    expect(codesOf(connect.responses["409"])).toEqual(["source_wrong_mode", "business_finance_secret_shared"]);
    expect(codesOf(connect.responses["422"])).toEqual(["secret_not_selectable"]);
    expect(connect.requestBody.required).toBe(true);
    const variants = connect.requestBody.content["application/json"].schema.oneOf;
    expect(variants.map((variant: { required: string[] }) => variant.required)).toEqual([["credentials"], ["secretId"]]);
    expect(variants.every((variant: { additionalProperties: boolean }) => variant.additionalProperties === false)).toBe(true);
    const test = spec.paths[`${sources}/test`].post;
    expect(codesOf(test.responses["409"])).toEqual(["source_wrong_mode", "secret_missing"]);
    expect(test.responses["429"].headers["Retry-After"].schema.type).toBe("integer");
    // Fork (finance, review 1a D5): a designated key archived, disabled or deleted after its test answers secret_missing;
    // decision 7: a key bound elsewhere too, or no longer bound to the source, is refused from the binding rows.
    expect(codesOf(spec.paths[`${sources}/activate`].post.responses["409"]))
      .toEqual(["source_wrong_mode", "source_not_tested", "secret_missing", "business_finance_secret_shared", "binding_missing", "manual_overlap"]);
    expect(spec.paths[`${sources}/activate`].post.requestBody.content["application/json"].schema.properties.backfill.enum)
      .toEqual(["month", "6m", "12m"]);
    expect(codesOf(spec.paths[`${sources}/pull-now`].post.responses["409"]))
      .toEqual(["source_wrong_mode", "source_not_connected", "source_pull_running"]);
    expect(codesOf(spec.paths[`${sources}/disconnect`].post.responses["409"])).toEqual(["source_wrong_mode"]);
    const resend = spec.paths[`${sources}/resend`].post;
    expect(codesOf(resend.responses["409"])).toEqual(["source_wrong_mode", "source_not_connected"]);
    expect(resend.responses["400"]).toBeDefined();
    expect(resend.requestBody.content["application/json"].schema).toMatchObject({ required: ["from"], additionalProperties: false });
    for (const action of ["test", "pull-now", "disconnect"]) {
      expect(spec.paths[`${sources}/${action}`].post.requestBody.required, action).toBe(false);
    }

    expect(codesOf(spec.paths[`${sources}/device-candidates`].get.responses["409"])).toEqual(["source_wrong_mode"]);
    expect(codesOf(spec.paths[`${sources}/setup`].get.responses["409"])).toEqual(["source_wrong_mode"]);
    const start = spec.paths[`${sources}/device-setup`].post;
    expect(start.responses["200"]).toBeUndefined();
    expect(codesOf(start.responses["409"])).toEqual(["device_setup_open", "source_wrong_mode"]);
    expect(codesOf(start.responses["422"]))
      .toEqual(["agent_not_pinned", "agent_inactive", "environment_not_allowed", "apple_device_in_use", "link_not_in_company"]);
    expect(start.description).toContain("node ~/growth-pull/growth-pull.mjs setup --setup <setupId>");
    const setups = `${root}/device-setups/{setupId}`;
    expect(codesOf(spec.paths[`${setups}/provider-done`].post.responses["409"])).toEqual(["device_setup_wrong_state"]);
    expect(codesOf(spec.paths[`${setups}/recheck`].post.responses["409"])).toEqual(["device_setup_wrong_state", "device_recheck_open"]);
    // Fork (finance, review 1a decision 3): an activated setup is not cancelled (disconnect stops it).
    expect(codesOf(spec.paths[`${setups}/cancel`].post.responses["409"])).toEqual(["device_setup_closed", "device_setup_wrong_state"]);
    for (const action of ["provider-done", "cancel"]) {
      expect(spec.paths[`${setups}/${action}`].post.description, action).toContain("`{ setupId, sourceId }`");
    }
    for (const action of ["provider-done", "recheck", "cancel"]) {
      expect(spec.paths[`${setups}/${action}`].post.requestBody.required, action).toBe(false);
    }
  });

  it("keeps the setup report open to the setup run and documents its refusals", () => {
    const { spec } = loadSpecRoutes();
    const report = spec.paths[`${root}/device-setups/{setupId}/report`].post;
    expect(report.tags).toEqual(["business-finance"]);
    expect(report.security).toEqual([...board, { AgentBearerAuth: [] }]);
    expect(report["x-paperclip-authorization"]).toEqual({ actor: "board_or_agent" });
    expect(report.description).toContain("Only the setup agent's run");
    expect(codesOf(report.responses["403"])).toEqual(["setup_agent_required"]);
    // Fork (finance, review 1a #7): one 403 for a wrong caller and for a missing or another company's setup.
    expect(report.responses["403"].description).toContain("the setup is missing or another company's");
    expect(codesOf(report.responses["409"]))
      .toEqual(["device_setup_closed", "device_keys_already_reported", "device_provider_key_in_use", "device_key_in_use"]);
    expect(codesOf(report.responses["422"])).toEqual(["device_report_invalid"]);
    expect(report.responses["200"].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    const kinds = report.requestBody.content["application/json"].schema.oneOf
      .map((variant: { properties: { kind: { enum: string[] } } }) => variant.properties.kind.enum[0]);
    expect(kinds).toEqual(["keys", "failure"]);
  });

  it("signs the device routes with the device key scheme and documents their refusals", () => {
    const { spec } = loadSpecRoutes();
    const scheme = spec.components.securitySchemes.BusinessFinanceDeviceSignature;
    expect(scheme).toMatchObject({ type: "apiKey", in: "header", name: "X-Paperclip-Signature" });
    for (const text of ["X-Paperclip-Source-Key", "X-Paperclip-Timestamp", "X-Paperclip-Nonce", "X-Paperclip-Signature", "PCF1", "sha256"]) {
      expect(scheme.description, text).toContain(text);
    }
    for (const [method, path] of deviceOperations) {
      const operation = spec.paths[path][method];
      const label = `${method} ${path}`;
      expect(operation.tags, label).toEqual(["business-finance"]);
      expect(operation.security, label).toEqual([{ BusinessFinanceDeviceSignature: [] }]);
      expect(operation["x-paperclip-authorization"], label).toEqual({ actor: "device_key" });
      expect(operation.description, label).toContain("the device signature is the credential");
      expect(operation.responses["200"].headers["Cache-Control"].schema.enum, label).toEqual(["no-store"]);
      expect(codesOf(operation.responses["401"]), label).toEqual(deviceUnauthorizedCodes);
      expect(codesOf(operation.responses["403"]).slice(0, 2), label).toEqual(["device_sole_credential", "device_key_wrong_company"]);
      expect(codesOf(operation.responses["409"]), label).toEqual(expect.arrayContaining(["source_not_accepting"]));
      // Fork (finance, review 1a #5 and decision 1): a module that is off refuses batches only; the check, status and
      // rotation stay open.
      expect(codesOf(operation.responses["409"]).includes("business_finance_disabled"), label).toBe(/\/ingest$/.test(path));
      expect(operation.responses["429"].headers["Retry-After"].schema.type, label).toBe("integer");
      expect(operation.responses["503"], label).toBeDefined();
      if (method === "post") {
        expect(operation.requestBody.required, label).toBe(true);
        expect(codesOf(operation.responses["413"]), label).toEqual(["device_body_too_large"]);
        expect(operation.responses["415"], label).toBeDefined();
      } else {
        expect(operation.requestBody, label).toBeUndefined();
        expect(operation.responses["413"], label).toBeUndefined();
      }
    }
    const check = spec.paths[`${root}/device/check`].post;
    expect(codesOf(check.responses["403"])).toEqual(["device_sole_credential", "device_key_wrong_company"]);
    expect(codesOf(check.responses["409"])).toEqual(["device_setup_closed", "source_not_accepting"]);
    expect(check.description).toContain("works while the module is off");
    expect(check.responses["422"]).toBeUndefined();
    expect(check.requestBody.content["application/json"].schema).toMatchObject({ required: ["kit", "scope"], additionalProperties: false });
    expect(check.requestBody.content["application/json"].schema.properties).not.toHaveProperty("egress");
    // Fork (finance, round 4): after a failed read the kit sends 0, [] or null for what it did not read (§9.5).
    const checkScope = check.requestBody.content["application/json"].schema.properties.scope;
    expect(checkScope).toMatchObject({ required: ["readOk"], additionalProperties: false });
    expect(checkScope.properties.currency.nullable).toBe(true);
    const ingest = spec.paths[`${root}/device/ingest`].post;
    expect(codesOf(ingest.responses["403"])).toEqual(["device_sole_credential", "device_key_wrong_company", "device_key_pending", "source_scope"]);
    expect(codesOf(ingest.responses["409"])).toEqual(["source_not_accepting", "business_finance_disabled", "currency_changed", "timezone_changed"]);
    expect(codesOf(ingest.responses["422"])).toEqual(["ingest_rows_invalid", "fx_rate_missing"]);
    const rotate = spec.paths[`${root}/device/rotate`].post;
    expect(codesOf(rotate.responses["403"])).toEqual(["device_sole_credential", "device_key_wrong_company", "device_key_pending"]);
    expect(codesOf(rotate.responses["409"])).toEqual(["device_key_in_use", "source_not_accepting"]);
    expect(rotate.description).toContain("works while the module is off");
    expect(codesOf(rotate.responses["422"])).toEqual(["device_report_invalid"]);
    const status = spec.paths[`${root}/device/status`].get;
    expect(codesOf(status.responses["403"])).toEqual(["device_sole_credential", "device_key_wrong_company", "device_key_pending"]);
    expect(codesOf(status.responses["409"])).toEqual(["source_not_accepting"]);
    // Board and agent schemes never appear on a device route, and nothing here carries a private key.
    expect(JSON.stringify(deviceOperations.map(([method, path]) => spec.paths[path][method]))).not.toMatch(/BoardSessionAuth|AgentBearerAuth|PRIVATE KEY/);
  });

  // Phase 1b (§6.3, §12.2): areas, ledger and rates, budgets, decision cards and summaries.
  const phase1bOwnerOperations = [
    ["post", `${root}/areas`, "201"],
    ["post", `${root}/areas/apply-template`, "200"],
    ["patch", `${root}/areas/{areaId}`, "200"],
    ["post", `${root}/areas/{areaId}/archive`, "200"],
    ["delete", `${root}/areas/{areaId}`, "204"],
    ["get", `${root}/entries`, "200"],
    ["get", `${root}/entries/{entryId}`, "200"],
    ["post", `${root}/entries`, "201"],
    ["post", `${root}/entries/{entryId}/void`, "200"],
    ["get", `${root}/fx-rates`, "200"],
    ["put", `${root}/fx-rates`, "200"],
    ["put", `${root}/budgets/areas/{areaId}/months/{month}`, "200"],
    // Phase-2 integration: the direct approval of a Paperclip campaign's own budget is owner-only like the area's.
    ["put", `${root}/budgets/campaigns/{roadmapItemId}`, "200"],
    ["get", `${root}/summary`, "200"],
  ] as const;
  const phase1bOpenOperations = [
    ["get", `${root}/areas`, "200"],
    ["get", `${root}/budgets`, "200"],
    ["put", `${root}/budget-drafts`, "200"],
    ["post", `${root}/budgets/copy-month`, "200"],
    ["post", `${root}/budget-requests`, "201"],
    ["post", `${root}/budget-overruns`, "201"],
    ["post", `${root}/connection-requests`, "201"],
    ["get", `${root}/decision-links/{interactionId}`, "200"],
  ] as const;

  it("lists the phase 1b owner routes as board-only and keeps the budget routes and cards open to agents", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path, success] of phase1bOwnerOperations) {
      const operation = spec.paths[path][method];
      const label = `${method} ${path}`;
      expect(operation.tags, label).toEqual(["business-finance"]);
      expect(operation.security, label).toEqual(board);
      expect(operation["x-paperclip-authorization"], label).toEqual({ actor: "board" });
      expect(codesOf(operation.responses["403"]), label).toEqual(["business_finance_owner_required", "business_finance_agent_forbidden"]);
      expect(codesOf(operation.responses["404"]), label).toEqual(["not_found"]);
      expect(Object.keys(operation.responses).filter((status) => status.startsWith("2")), label).toEqual([success]);
      expect(operation.responses[success].headers["Cache-Control"].schema.enum, label).toEqual(["no-store"]);
      expect(operation.description, label).toMatch(/^Company owners only; works while the module is off\./);
      // Every write names its activity action; the reads say they are read-only.
      expect(operation.description, label).toMatch(method === "get" ? /[Rr]ead-only/ : /Activity: `business_finance\./);
    }
    for (const [method, path, success] of phase1bOpenOperations) {
      const operation = spec.paths[path][method];
      const label = `${method} ${path}`;
      expect(operation.tags, label).toEqual(["business-finance"]);
      expect(operation.security, label).toEqual([...board, { AgentBearerAuth: [] }]);
      expect(operation["x-paperclip-authorization"], label).toEqual({ actor: "board_or_agent" });
      expect(codesOf(operation.responses["404"]), label).toEqual(["not_found"]);
      expect(Object.keys(operation.responses).filter((status) => status.startsWith("2")), label).toEqual([success]);
      expect(operation.responses[success].headers["Cache-Control"].schema.enum, label).toEqual(["no-store"]);
      // Non-owners use these only while the module is on; the money block answers them 404 instead.
      if (path.endsWith("{interactionId}")) expect(operation.responses["409"], label).toBeUndefined();
      else expect(codesOf(operation.responses["409"]), label).toContain("business_finance_disabled");
    }
    const me = spec.paths["/api/me/business-finance/summary"].get;
    expect(me.tags).toEqual(["business-finance"]);
    expect(me.security).toEqual(board);
    expect(me["x-paperclip-authorization"]).toEqual({ actor: "board" });
    expect(codesOf(me.responses["403"])).toEqual(["business_finance_agent_forbidden", "business_finance_forbidden"]);
    expect(codesOf(me.responses["400"])).toEqual(["invalid_query"]);
    expect(me.responses["404"]).toBeUndefined();
    expect(me.responses["200"].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    expect(me.description).toContain("Read-only: no card is settled and no activity row is written");
    expect(me.parameters).toContainEqual(expect.objectContaining({ name: "month", in: "query", required: false }));
  });

  it("publishes the phase 1b refusal codes, bodies and the ledger's CSV export", () => {
    const { spec } = loadSpecRoutes();
    const areas = `${root}/areas`;
    expect(codesOf(spec.paths[areas].get.responses["400"])).toEqual(["invalid_query"]);
    expect(codesOf(spec.paths[areas].get.responses["403"])).toEqual(["business_finance_forbidden"]);
    expect(spec.paths[areas].get.parameters).toContainEqual(expect.objectContaining({ name: "includeArchived", in: "query", required: false }));
    // Decision 5 (2026-11-29): a second live area of the same channel and product is refused, naming the area that holds it.
    expect(codesOf(spec.paths[areas].post.responses["409"])).toEqual(["area_key_taken", "area_channel_product_taken"]);
    const pairTaken = spec.paths[areas].post.responses["409"].content["application/json"].schema.properties.details.oneOf[1];
    expect(pairTaken).toMatchObject({ required: ["code", "areaId"], properties: { areaId: { type: "string", format: "uuid" } } });
    // Phase 2 (2026-11-29): an Apple Ads, Meta, Google Ads or TikTok area names its product.
    expect(codesOf(spec.paths[areas].post.responses["422"])).toEqual(["link_not_in_company", "area_product_required"]);
    expect(spec.paths[areas].post.requestBody.content["application/json"].schema)
      .toMatchObject({ required: ["name", "channel", "projectId"], additionalProperties: false });
    const area = spec.paths[`${areas}/{areaId}`];
    expect(codesOf(area.patch.responses["409"])).toEqual(["area_archived", "area_channel_product_taken"]);
    expect(codesOf(area.patch.responses["422"])).toEqual(["link_not_in_company", "area_channel_mismatch", "area_product_required"]);
    expect(area.patch.requestBody.content["application/json"].schema).toMatchObject({ additionalProperties: false });
    expect(area.patch.requestBody.content["application/json"].schema.properties).not.toHaveProperty("key");
    expect(codesOf(area.delete.responses["409"])).toEqual(["area_in_use"]);
    expect(area.delete.requestBody).toBeUndefined();
    expect(spec.paths[`${areas}/{areaId}/archive`].post.requestBody.required).toBe(false);
    expect(codesOf(spec.paths[`${areas}/{areaId}/archive`].post.responses["409"])).toEqual(["area_has_open_request"]);
    expect(spec.paths[`${areas}/apply-template`].post.requestBody.content["application/json"].schema.properties.template.enum)
      .toEqual(["app_company"]);

    // GET /entries documents the CSV export next to JSON (§12.2).
    const entries = spec.paths[`${root}/entries`];
    const listed = entries.get.responses["200"];
    expect(Object.keys(listed.content)).toEqual(["application/json", "text/csv"]);
    expect(listed.content["text/csv"].schema).toEqual({ type: "string" });
    expect(Object.keys(listed.headers)).toEqual(["Cache-Control", "Content-Disposition", "X-Paperclip-Truncated"]);
    expect(entries.get.parameters).toContainEqual({ name: "format", in: "query", required: false, schema: { type: "string", enum: ["csv"] } });
    expect(codesOf(entries.get.responses["400"])).toEqual(["invalid_query"]);
    expect(entries.get.description).toContain("`business_finance.entries_exported`");
    const entryCodes = ["category_not_manual", "area_required", "area_not_allowed", "area_channel_mismatch", "link_not_in_company", "vendor_required", "fx_rate_missing"];
    // Fork (finance) AdMob and DigitalOcean (2026-12-01): a day a connected source owns is not typed again.
    expect(codesOf(entries.post.responses["409"])).toEqual(["area_archived", "month_closed", "source_covers_entry"]);
    expect(codesOf(entries.post.responses["422"])).toEqual(entryCodes);
    const voiding = spec.paths[`${root}/entries/{entryId}/void`].post;
    expect(codesOf(voiding.responses["409"])).toEqual(["entry_already_voided", "month_closed", "area_archived", "source_covers_entry"]);
    expect(codesOf(voiding.responses["422"])).toEqual(entryCodes);
    expect(voiding.requestBody.content["application/json"].schema).toMatchObject({ required: ["reason"], additionalProperties: false });
    expect(codesOf(spec.paths[`${root}/fx-rates`].get.responses["400"])).toEqual(["invalid_query"]);
    expect(codesOf(spec.paths[`${root}/fx-rates`].put.responses["422"])).toEqual(["fx_recompute_too_large"]);

    const budgets = `${root}/budgets`;
    // Decision 1: GET /access (before counts), GET /budgets, GET /summary and the money block settle ended cards first.
    for (const path of [`${root}/access`, budgets, `${root}/summary`, `${root}/decision-links/{interactionId}`]) {
      expect(spec.paths[path].get.description, path).toContain("system actor `business-finance-decisions`");
    }
    const direct = spec.paths[`${budgets}/areas/{areaId}/months/{month}`].put;
    expect(codesOf(direct.responses["400"])).toEqual(["invalid_query"]);
    expect(codesOf(direct.responses["409"])).toEqual(["area_archived", "budget_request_open"]);
    expect(codesOf(direct.responses["422"])).toEqual(["budget_month_past"]);
    const drafts = spec.paths[`${root}/budget-drafts`].put;
    expect(codesOf(drafts.responses["403"])).toEqual(["business_finance_forbidden"]);
    expect(codesOf(drafts.responses["409"])).toEqual(["business_finance_disabled", "area_archived"]);
    expect(codesOf(drafts.responses["422"])).toEqual(["reason_has_numbers", "budget_month_past", "link_not_in_company"]);
    expect(codesOf(spec.paths[`${budgets}/copy-month`].post.responses["422"])).toEqual(["budget_month_past"]);

    const requests = spec.paths[`${root}/budget-requests`].post;
    expect(codesOf(requests.responses["403"])).toEqual(["business_finance_agent_forbidden", "business_finance_forbidden"]);
    expect(codesOf(requests.responses["409"])).toEqual(["business_finance_disabled", "budget_request_open", "area_archived"]);
    // Phase-2 integration: a campaign budget request opens its card, so `area_required` is no longer an answer here.
    expect(codesOf(requests.responses["422"])).toEqual(["budget_month_past", "campaign_not_in_area", "decision_card_invalid"]);
    const overruns = spec.paths[`${root}/budget-overruns`].post;
    expect(codesOf(overruns.responses["401"])).toEqual(["agent_run_required"]);
    expect(codesOf(overruns.responses["403"]))
      .toEqual(["business_finance_owner_required", "business_finance_forbidden", "agent_run_cancelled", "case_handoff_run_yielded"]);
    expect(codesOf(overruns.responses["409"]))
      .toEqual(["business_finance_disabled", "overrun_cards_off", "area_archived", "no_overrun", "overrun_card_exists"]);
    expect(codesOf(overruns.responses["422"])).toEqual(["decision_card_invalid"]);
    const connections = spec.paths[`${root}/connection-requests`].post;
    expect(codesOf(connections.responses["401"])).toEqual(["agent_run_required"]);
    expect(codesOf(connections.responses["403"])).toEqual(["business_finance_forbidden", "agent_run_cancelled", "case_handoff_run_yielded"]);
    expect(codesOf(connections.responses["409"])).toEqual(["business_finance_disabled", "connection_request_open", "source_already_connected"]);
    expect(codesOf(connections.responses["422"]))
      .toEqual(["service_not_available", "reason_has_numbers", "link_not_in_company", "decision_card_invalid"]);
    // Fork (finance, owner request 2026-11-30): a marketing decider asks too, and may leave the product out.
    expect(connections.description).toContain("also a marketing decider");
    expect(connections.description).toContain("Owners connect a source themselves on Kaynaklar");
    expect(connections.requestBody.content["application/json"].schema).toMatchObject({ required: ["service"], additionalProperties: false });
    expect(Object.keys(connections.requestBody.content["application/json"].schema.properties).sort()).toEqual(["projectId", "reason", "service"]);
    expect(codesOf(spec.paths[`${root}/summary`].get.responses["400"])).toEqual(["invalid_query"]);
    // Decision 6: the readers open to non-owners leave out the names of products the caller may not read.
    for (const path of [areas, budgets]) {
      expect(spec.paths[path].get.description, path).toContain("the name of a product the caller may not read in the company");
    }
  });

  it("documents only codes of the finance code table, each under its own status", () => {
    const { spec } = loadSpecRoutes();
    // Codes outside the table: activation's source error code and the upstream run checks of the card routes.
    const extra: Record<string, string> = { binding_missing: "409", agent_run_cancelled: "403", case_handoff_run_yielded: "403" };
    const table = BUSINESS_FINANCE_ERROR_CODES as Record<string, number>;
    let documented = 0;
    for (const [path, item] of Object.entries<Record<string, { responses: Record<string, any> }>>(spec.paths)) {
      if (!path.includes("/business-finance")) continue;
      for (const [method, operation] of Object.entries(item)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          for (const code of response.content?.["application/json"]?.schema?.properties?.code?.enum ?? []) {
            documented += 1;
            expect(table[code] !== undefined ? String(table[code]) : extra[code], `${method} ${path} ${status} ${code}`).toBe(status);
          }
        }
      }
    }
    expect(documented).toBeGreaterThan(200);
  });

  it("documents every code of the finance code table under its status", () => {
    const { spec } = loadSpecRoutes();
    const table = BUSINESS_FINANCE_ERROR_CODES as Record<string, number>;
    const documented = new Set<string>();
    for (const [path, item] of Object.entries<Record<string, { responses: Record<string, any> }>>(spec.paths)) {
      if (!path.includes("/business-finance")) continue;
      for (const operation of Object.values(item)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          for (const code of response.content?.["application/json"]?.schema?.properties?.code?.enum ?? []) {
            if (String(table[code]) === status) documented.add(code);
          }
        }
      }
    }
    // Phase 3 (§6.5): the month close and the cash view document their codes, so no code is exempt any more; a new code
    // fails here until a route documents it under its status.
    expect(Object.keys(table).filter((code) => !documented.has(code)).sort()).toEqual([]);
  });

  // Phase 2 (§6.4, §12.2): returns, campaign mapping, stop cards and campaign money. No route of these four routers is
  // owner-only (the campaign budget's direct approval, in the budgets router, is: see phase1bOwnerOperations).
  const phase2Readers = [
    ["get", `${root}/returns`],
    ["get", `${root}/returns/campaigns/{campaignId}`],
    ["get", `${root}/roadmap-items/{roadmapItemId}/money`],
  ] as const;
  const phase2Writers = [
    ["get", `${root}/campaigns`, "200"],
    ["patch", `${root}/campaigns/{campaignId}`, "200"],
    ["put", `${root}/roadmap-items/{roadmapItemId}/money-settings`, "200"],
  ] as const;
  const stops = `${root}/campaign-stops`;

  it("keeps the phase 2 routes authenticated and documents each group's callers and refusals", () => {
    const { spec } = loadSpecRoutes();
    const open = (operation: any, label: string, success: string) => {
      expect(operation.tags, label).toEqual(["business-finance"]);
      expect(operation.security, label).toEqual([...board, { AgentBearerAuth: [] }]);
      expect(operation["x-paperclip-authorization"], label).toEqual({ actor: "board_or_agent" });
      expect(codesOf(operation.responses["404"]), label).toEqual(["not_found"]);
      expect(Object.keys(operation.responses).filter((status) => status.startsWith("2")), label).toEqual([success]);
      expect(operation.responses[success].headers["Cache-Control"].schema.enum, label).toEqual(["no-store"]);
      expect(codesOf(operation.responses["409"]), label).toContain("business_finance_disabled");
    };
    for (const [method, path] of phase2Readers) {
      const operation = spec.paths[path][method];
      const label = `${method} ${path}`;
      open(operation, label, "200");
      expect(codesOf(operation.responses["403"]), label).toEqual(["business_finance_forbidden"]);
      expect(codesOf(operation.responses["400"]), label).toEqual(["invalid_query"]);
      expect(operation.description, label).toMatch(/^Company owners, deciders of the room that decides marketing and authorized agents/);
      expect(operation.description, label).toContain("system actor `business-finance-decisions`");
      expect(operation.description, label).toMatch(/Read-only apart from settling ended cards; no activity row\.$/);
    }
    for (const [method, path, success] of phase2Writers) {
      const operation = spec.paths[path][method];
      const label = `${method} ${path}`;
      open(operation, label, success);
      expect(codesOf(operation.responses["403"]).slice(0, 2), label).toEqual(["business_finance_agent_forbidden", "business_finance_forbidden"]);
      expect(operation.description, label).toMatch(/^Company owners and deciders of the room that decides marketing; agents get 403\./);
      expect(operation.description, label).toMatch(method === "get" ? /Read-only\.$/ : /Activity: `business_finance\./);
    }
    const stop = spec.paths[stops].post;
    open(stop, `post ${stops}`, "201");
    expect(codesOf(stop.responses["401"])).toEqual(["agent_run_required"]);
    expect(codesOf(stop.responses["403"])).toEqual(["business_finance_forbidden", "agent_run_cancelled", "case_handoff_run_yielded"]);
    expect(codesOf(stop.responses["409"])).toEqual(["business_finance_disabled", "stop_cards_off", "stop_card_exists", "stop_card_too_soon", "not_losing"]);
    expect(codesOf(stop.responses["422"])).toEqual(["decision_card_invalid"]);
    expect(stop.description).toMatch(/^Company owners and deciders of the room that decides marketing, or an authorized agent inside a run/);
    expect(stop.description).toContain("Activity: `business_finance.stop_card_opened` `{ linkId, campaignId }`");
    // Decision 4 of phase 2: stop cards go to the deciders of the room that decides marketing, never to an area's room.
    expect(stop.description).toContain("asks the deciders of the room that decides marketing");
  });

  it("publishes the phase 2 queries, bodies, refusal details and privacy notes", () => {
    const { spec } = loadSpecRoutes();
    const queryNames = (operation: { parameters?: Array<{ in: string; name: string; required: boolean }> }) =>
      (operation.parameters ?? []).filter((parameter) => parameter.in === "query").map((parameter) => [parameter.name, parameter.required]);
    expect(queryNames(spec.paths[`${root}/returns`].get)).toEqual([["month", false], ["projectId", false], ["areaId", false]]);
    // Fork (finance campaign panel, 2026-12-03): the detail also takes the install days of the curve (`from`/`to`).
    expect(queryNames(spec.paths[`${root}/returns/campaigns/{campaignId}`].get)).toEqual([["month", false], ["from", false], ["to", false]]);
    expect(queryNames(spec.paths[`${root}/returns/campaigns/{campaignId}/keywords`].get)).toEqual([["month", false], ["from", false], ["to", false]]);
    expect(queryNames(spec.paths[`${root}/roadmap-items/{roadmapItemId}/money`].get)).toEqual([["month", false]]);
    expect(queryNames(spec.paths[`${root}/campaigns`].get)).toEqual([["sourceId", false], ["unmapped", false]]);
    expect(spec.paths[`${root}/campaigns`].get.parameters).toContainEqual({ name: "unmapped", in: "query", required: false, schema: { type: "string", enum: ["true"] } });

    const mapping = spec.paths[`${root}/campaigns/{campaignId}`].patch;
    expect(codesOf(mapping.responses["403"])).toEqual(["business_finance_agent_forbidden", "business_finance_forbidden", "business_finance_owner_required"]);
    expect(codesOf(mapping.responses["409"])).toEqual(["business_finance_disabled", "area_archived"]);
    expect(codesOf(mapping.responses["422"])).toEqual(["link_not_in_company", "area_channel_mismatch", "campaign_not_in_area", "attribution_key_invalid"]);
    // Decision F of the phase-2 review: a key the Adapty pull cannot read is refused with its reason, and nothing moves.
    expect(mapping.responses["422"].content["application/json"].schema.properties.details.oneOf[3].properties.reason.enum)
      .toEqual(["pattern", "test_campaign"]);
    expect(mapping.responses["422"].description).toContain("nothing is changed or unlinked");
    expect(mapping.requestBody.content["application/json"].schema).toMatchObject({ additionalProperties: false });
    expect(Object.keys(mapping.requestBody.content["application/json"].schema.properties)).toEqual(["areaId", "roadmapItemId", "brandSearch", "attributionKey"]);
    expect(mapping.description).toContain("Activity: `business_finance.campaign_mapped` `{ campaignId, changed, movedEntries?, relinkedRows? }`");
    // Decision 3 of phase 2: a new attribution key relinks the returns rows and never counts a day twice.
    expect(mapping.description).toContain("so no day counts twice");
    // Phase-2 review: the Getiri decision's 14-day wait (decision C), the sources of a hidden product (decision A) and the
    // read grants of a private product's card (decision B).
    const returnsText = spec.paths[`${root}/returns`].get.description;
    for (const text of ["`reopenAfter` is when its 14-day wait ends", "named by its service only"]) expect(returnsText, text).toContain(text);
    expect(spec.paths[stops].post.description).toContain("`issue_access_grant.created` per grant");

    const stop = spec.paths[stops].post;
    expect(stop.requestBody.required).toBe(true);
    expect(stop.requestBody.content["application/json"].schema).toMatchObject({ required: ["campaignId"], additionalProperties: false });
    const stopDetails = stop.responses["409"].content["application/json"].schema.properties.details.oneOf;
    expect(stopDetails[3]).toMatchObject({ required: ["code", "linkId", "reopenAfter"] });
    expect(stopDetails[4].properties.verdict.enum).toEqual(["profitable", "borderline", "losing", "early"]);

    const settings = spec.paths[`${root}/roadmap-items/{roadmapItemId}/money-settings`].put;
    expect(settings.requestBody.required).toBe(false);
    expect(settings.requestBody.content["application/json"].schema).toMatchObject({ additionalProperties: false });
    // The converter keeps no array bounds, so the cap of 10 screens is in the text.
    expect(settings.requestBody.content["application/json"].schema.properties.screens.items)
      .toMatchObject({ required: ["sourceId", "filter", "externalId", "label"], additionalProperties: false });
    expect(settings.description).toContain("at most 10");
    for (const reason of ["screen_in_other_campaign", "not_a_screen"]) {
      expect(settings.responses["400"].description, reason).toContain(reason);
    }
    // Review 2, decision E: a target is kept while the campaign has no budget; nothing refuses it any more.
    expect(settings.responses["400"].description).not.toContain("campaign_budget_missing");
    expect(settings.description).toContain("a campaign without a budget keeps the target until its first budget row takes it");
    expect(codesOf(settings.responses["422"])).toEqual(["link_not_in_company", "source_name_invalid"]);
    expect(settings.responses["422"].content["application/json"].schema.properties.details.oneOf[0].properties.reason.enum)
      .toEqual(["other_company", "not_adapty", "archived"]);
    expect(settings.description).toContain("Activity: `business_finance.campaign_money_settings_updated` `{ roadmapItemId, screenCount, changed }`");

    // Decision 6 of phase 1b on the readers open to non-owners; the vault's sources only for people.
    for (const path of [`${root}/returns`, `${root}/roadmap-items/{roadmapItemId}/money`]) {
      expect(spec.paths[path].get.description, path).toContain("the name of a product the caller may not read");
    }
    expect(spec.paths[`${root}/roadmap-items/{roadmapItemId}/money`].get.description).toContain("`screenSources` goes to people only, never to agents");
  });

  it("brings the phase 1b texts in line with phase 2 and the review decisions", () => {
    const { spec } = loadSpecRoutes();
    // Decision A: a budget left `requested` with no open card no longer blocks an archive.
    const archive = spec.paths[`${root}/areas/{areaId}/archive`].post;
    expect(archive.description).toContain("A budget left `requested` with no open card does not block");
    expect(`${archive.description} ${archive.responses["409"].description}`).not.toMatch(/still `requested`|waits as `requested`/);
    // Decision B: earlier ad spend joins a new or changed area, counted in the activity row.
    for (const [method, path] of [["post", `${root}/areas`], ["patch", `${root}/areas/{areaId}`], ["post", `${root}/areas/apply-template`]] as const) {
      expect(spec.paths[path][method].description, `${method} ${path}`).toContain("plus `attachedEntries` (a count) when earlier ad spend joined");
    }
    // Phase 2 numbers in Bütçe's history and in the money block.
    const budgets = spec.paths[`${root}/budgets`].get.description;
    for (const text of ["`history`", "`finalOn`", "`historySummary`"]) expect(budgets, text).toContain(text);
    const block = spec.paths[`${root}/decision-links/{interactionId}`].get.description;
    for (const text of ["a stop card's frozen numbers (`stop`", "`reopenAfter`", "7/30/60-day ratios"]) expect(block, text).toContain(text);
  });

  it("documents the phase-2 integration: campaign budgets, Bütçe's verdicts, stop-card attention and the companies' returns", () => {
    const { spec } = loadSpecRoutes();
    const direct = spec.paths[`${root}/budgets/campaigns/{roadmapItemId}`].put;
    expect(codesOf(direct.responses["409"])).toEqual(["budget_request_open"]);
    expect(direct.responses["422"]).toBeUndefined();
    expect(direct.requestBody.content["application/json"].schema).toMatchObject({ required: ["amountCents"], additionalProperties: false });
    expect(Object.keys(direct.requestBody.content["application/json"].schema.properties)).toEqual(["amountCents", "targetRatio", "note"]);
    expect(direct.description).toContain("Activity: `business_finance.budget_set` `{ budgetId, roadmapItemId, previousBudgetId }`");
    expect(direct.responses["404"].description).toContain("archived campaign");
    const requests = spec.paths[`${root}/budget-requests`].post;
    for (const text of ["A Paperclip campaign's own budget (`roadmapItemId`", "`evidence.campaign`", "never the campaign"]) {
      expect(requests.description, text).toContain(text);
    }
    expect(requests.responses["404"].description).toContain("(or of that campaign)");
    expect(spec.paths[`${root}/decision-links/{interactionId}`].get.description).toContain("frozen money as `campaign`");
    expect(spec.paths[`${root}/budgets`].get.description).toContain("carry their `verdict` by Getiri's rule");
    const summary = spec.paths[`${root}/summary`].get.description;
    for (const text of ["`stop_card` items", "every open stop card", "mapping list on Getiri"]) expect(summary, text).toContain(text);
    const companies = spec.paths["/api/me/business-finance/summary"].get.description;
    for (const text of ["`adReturn30`", "`verdictCounts`"]) expect(companies, text).toContain(text);
  });

  // Phase 3 (§6.5, §12.2): the month close and the cash view are owner-only; beyond 60 days is a reader route.
  const closes = `${root}/month-closes/{month}`;
  const phase3OwnerOperations = [
    ["get", closes],
    ["post", `${closes}/close`],
    ["post", `${closes}/reopen`],
    ["post", `${closes}/reminders/{recurringKey}/dismiss`],
    ["get", `${root}/cash`],
    ["put", `${root}/cash/balance`],
  ] as const;
  const longTerm = `${root}/returns/long-term`;

  it("lists the phase 3 owner routes as board-only and keeps beyond 60 days open to readers", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path] of phase3OwnerOperations) {
      const operation = spec.paths[path][method];
      const label = `${method} ${path}`;
      expect(operation.tags, label).toEqual(["business-finance"]);
      expect(operation.security, label).toEqual(board);
      expect(operation["x-paperclip-authorization"], label).toEqual({ actor: "board" });
      expect(codesOf(operation.responses["403"]), label).toEqual(["business_finance_owner_required", "business_finance_agent_forbidden"]);
      expect(codesOf(operation.responses["404"]), label).toEqual(["not_found"]);
      expect(Object.keys(operation.responses).filter((status) => status.startsWith("2")), label).toEqual(["200"]);
      expect(operation.responses["200"].headers["Cache-Control"].schema.enum, label).toEqual(["no-store"]);
      expect(operation.description, label).toMatch(/^Company owners only; works while the module is off\b/);
      expect(operation.description, label).toMatch(method === "get" ? /Read-only/ : /Activity: `business_finance\./);
    }
    const reader = spec.paths[longTerm].get;
    expect(reader.tags).toEqual(["business-finance"]);
    expect(reader.security).toEqual([...board, { AgentBearerAuth: [] }]);
    expect(reader["x-paperclip-authorization"]).toEqual({ actor: "board_or_agent" });
    expect(codesOf(reader.responses["400"])).toEqual(["invalid_query"]);
    expect(codesOf(reader.responses["403"])).toEqual(["business_finance_forbidden"]);
    expect(codesOf(reader.responses["404"])).toEqual(["not_found"]);
    expect(codesOf(reader.responses["409"])).toEqual(["business_finance_disabled"]);
    expect(reader.responses["200"].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    expect(reader.description).toMatch(/^Company owners, deciders of the room that decides marketing and authorized agents/);
    expect(reader.description).toContain("the name of a product the caller may not read");
    // Decision 2 of the phase-3 integration: an unverified long-term read never stops the daily P&L feed. `reads` lists
    // the connected, unarchived Adapty sources (`long-term-reads.ts`) with both times, and names the pull's activity row.
    expect(reader.description).toContain("never changes the source's status, failure count or next pull");
    expect(reader.description).toContain("that was connected and is not archived");
    expect(reader.description).toContain("`readAt` and `failedAt` are the latest success and failure");
    expect(reader.description).toContain("`business_finance.long_term_read_failed` `{ sourceId, code, failedAt }`");
    expect(reader.description).toMatch(/Read-only: it settles no card and writes no activity row\.$/);
  });

  it("publishes the phase 3 refusal codes, bodies, queries and activity details", () => {
    const { spec } = loadSpecRoutes();
    const queryNames = (operation: { parameters?: Array<{ in: string; name: string; required: boolean }> }) =>
      (operation.parameters ?? []).filter((parameter) => parameter.in === "query").map((parameter) => [parameter.name, parameter.required]);
    const detailsOf = (response: any) => response.content["application/json"].schema.properties.details;

    // The path's month answers 400 `invalid_query` on every month close route, and (decision 6 of the phase-3
    // integration) a refused body `invalid_body`: every refusal of these routes carries a code.
    expect(codesOf(spec.paths[closes].get.responses["400"])).toEqual(["invalid_query"]);
    for (const [method, path] of phase3OwnerOperations.slice(1, 4)) {
      expect(codesOf(spec.paths[path][method].responses["400"]), path).toEqual(["invalid_query", "invalid_body"]);
      expect(detailsOf(spec.paths[path][method].responses["400"]).oneOf[1], path).toMatchObject({ required: ["code", "issues"] });
    }
    const close = spec.paths[`${closes}/close`].post;
    expect(close.requestBody.required).toBe(false);
    expect(close.requestBody.content["application/json"].schema).toMatchObject({ additionalProperties: false });
    expect(codesOf(close.responses["409"])).toEqual(["month_closed", "previous_month_open", "month_not_ready"]);
    expect(codesOf(close.responses["422"])).toEqual(["month_not_past", "fx_rate_missing"]);
    const notReady = detailsOf(close.responses["409"]).oneOf[2];
    expect(Object.keys(notReady.properties.missing.properties)).toEqual(["sources", "invoices", "storeReports", "inAppAds"]);
    expect(detailsOf(close.responses["409"]).oneOf[1]).toMatchObject({ required: ["code", "month", "previousMonth"] });
    expect(detailsOf(close.responses["422"]).oneOf[1]).toMatchObject({ required: ["code", "currency", "day"] });
    expect(close.description).toContain("Activity: `business_finance.month_closed` `{ month, adjustments }`");
    expect(close.description).toContain("month lock taken exclusive");
    // Decision 4 of the phase-3 integration: a late store report corrects the first open month, never the closed one.
    expect(close.description).toContain("store payout report that arrives after the close");
    const reopen = spec.paths[`${closes}/reopen`].post;
    expect(reopen.requestBody.required).toBe(true);
    expect(reopen.requestBody.content["application/json"].schema).toMatchObject({ required: ["reason"], additionalProperties: false });
    expect(codesOf(reopen.responses["409"])).toEqual(["next_month_closed"]);
    expect(detailsOf(reopen.responses["409"])).toMatchObject({ required: ["code", "month", "nextMonth"] });
    expect(reopen.description).toContain("`business_finance.month_reopened` `{ month }`, plus `foldedAdjustments`");
    const dismiss = spec.paths[`${closes}/reminders/{recurringKey}/dismiss`].post;
    expect(dismiss.requestBody.required).toBe(false);
    expect(codesOf(dismiss.responses["409"])).toEqual(["month_closed"]);
    expect(dismiss.responses["404"].description).toContain("not one the month expects");
    // H11: the recurring key holds the vendor's slug, so the activity row names the category only.
    expect(dismiss.description).toContain("`business_finance.reminder_dismissed` `{ month, category }`");
    expect(spec.paths[closes].get.description).toContain("`closeBlocker`");

    const cash = spec.paths[`${root}/cash`].get;
    expect(queryNames(cash)).toEqual([["month", false], ["scenario", false]]);
    expect(cash.parameters).toContainEqual({ name: "scenario", in: "query", required: false, schema: { type: "string", enum: ["approved", "proposal"] } });
    expect(codesOf(cash.responses["400"])).toEqual(["invalid_query"]);
    expect(codesOf(cash.responses["409"])).toEqual(["cash_balance_missing"]);
    expect(detailsOf(cash.responses["409"]).properties.reason.enum).toEqual(["balance_after_month"]);
    expect(cash.description).toContain("system actor `business-finance-decisions`");
    expect(cash.description).toMatch(/Read-only apart from settling ended cards; no activity row\.$/);
    const balance = spec.paths[`${root}/cash/balance`].put;
    expect(balance.requestBody.required).toBe(true);
    expect(balance.requestBody.content["application/json"].schema).toMatchObject({ required: ["amountCents", "day"], additionalProperties: false });
    expect(codesOf(balance.responses["400"])).toEqual(["invalid_body", "cash_balance_day_out_of_range"]);
    expect(detailsOf(balance.responses["400"]).oneOf[1]).toMatchObject({ required: ["code", "field", "min", "max"] });
    expect(balance.description).toContain("Activity: `business_finance.cash_balance_set` `{ day }`, never the amount");
    expect(queryNames(spec.paths[longTerm].get)).toEqual([["month", false], ["projectId", false], ["areaId", false]]);

    // Phase 3 on the phase 1b ledger routes: closed months book adjustments, and every writer holds the month lock.
    const rates = spec.paths[`${root}/fx-rates`].put.description;
    for (const text of ["`adjustedEntries`", "month lock (shared)"]) expect(rates, text).toContain(text);
    expect(spec.paths[`${root}/entries`].post.description).toContain("month lock (shared)");
    expect(spec.paths[`${root}/entries/{entryId}/void`].post.description).toContain("month lock (shared)");
    // A device batch never changes a closed month's row either (§6.6.6 step 6): the answer counts the adjustments.
    const ingest = spec.paths[`${root}/device/ingest`].post.description;
    for (const text of ["a ledger row of a closed month never changes", "`ledger.adjusted`", "month lock (shared)"]) expect(ingest, text).toContain(text);
    // The area writers' attach of earlier ad spend leaves a closed month's rows alone (`ledger-default-area.ts`).
    for (const [method, path] of [["post", `${root}/areas`], ["post", `${root}/areas/apply-template`], ["patch", `${root}/areas/{areaId}`]] as const) {
      expect(spec.paths[path][method].description, `${method} ${path}`).toContain("A closed month's rows stay as they are; the attach holds the company's month lock (shared)");
    }
    // Decisions 3 and 5 of the phase-3 integration: a campaign's spend move holds the month lock, and a partial
    // `cashSettings` keeps the stored keys it leaves out.
    expect(spec.paths[`${root}/campaigns/{campaignId}`].patch.description).toContain("month lock (shared)");
    expect(spec.paths[`${root}/settings`].put.description).toContain("A partial `cashSettings` merges into the stored one");
  });

  // Fork (finance) AppsFlyer (2026-11-30, §8.9): the attribution read and the AppsFlyer parts of the source routes.
  const attribution = `${root}/attribution`;

  it("keeps the AppsFlyer attribution read open to readers like Getiri, and names what it is not", () => {
    const { spec } = loadSpecRoutes();
    const read = spec.paths[attribution].get;
    expect(read.tags).toEqual(["business-finance"]);
    expect(read.security).toEqual([...board, { AgentBearerAuth: [] }]);
    expect(read["x-paperclip-authorization"]).toEqual({ actor: "board_or_agent" });
    expect(codesOf(read.responses["400"])).toEqual(["invalid_query"]);
    expect(codesOf(read.responses["403"])).toEqual(["business_finance_forbidden"]);
    expect(codesOf(read.responses["404"])).toEqual(["not_found"]);
    expect(codesOf(read.responses["409"])).toEqual(["business_finance_disabled"]);
    expect(read.responses["200"].headers["Cache-Control"].schema.enum).toEqual(["no-store"]);
    expect((read.parameters ?? []).filter((parameter: { in: string }) => parameter.in === "query").map((parameter: { name: string }) => parameter.name))
      .toEqual(["month"]);
    expect(read.description).toMatch(/^Company owners, deciders of the room that decides marketing and authorized agents/);
    for (const text of ["UTC", "never reach the ledger, the P&L, Bütçe or Getiri", "`unconverted`", "`projectName: null`"]) {
      expect(read.description, text).toContain(text);
    }
    expect(read.description).toMatch(/Read-only: it settles no card and writes no activity row\.$/);
    // The test read names an answer's shape by its names only, and the key rules name the one sharing exception.
    const test = spec.paths[`${root}/sources/{sourceId}/test`].post.description;
    for (const text of ["`app_not_found`", "never a value or a URL", "for an AppsFlyer source"]) expect(test, text).toContain(text);
    expect(spec.paths[`${root}/sources/{sourceId}/secret-options`].get.description).toContain("other AppsFlyer sources may be picked");
    expect(spec.paths[`${root}/sources`].post.description).toContain("`appId`");
  });

  // Fork (finance) AdMob (2026-12-01, §8.10.2): Finance's own Google sign-in, owner only, no agent path.
  const google = `${root}/sources/{sourceId}/oauth/google`;
  const callback = "/api/business-finance/oauth/google/callback";

  it("lists the Google sign-in routes as board-only owner routes and documents the callback's outcomes", () => {
    const { spec } = loadSpecRoutes();
    for (const [method, path] of [["get", google], ["post", `${google}/start`]] as const) {
      const operation = spec.paths[path][method];
      expect(operation.tags, `${method} ${path}`).toEqual(["business-finance"]);
      expect(operation.security, `${method} ${path}`).toEqual(board);
      expect(operation["x-paperclip-authorization"], `${method} ${path}`).toEqual({ actor: "board" });
      expect(codesOf(operation.responses["403"]), `${method} ${path}`).toEqual(["business_finance_owner_required", "business_finance_agent_forbidden"]);
      expect(operation.responses["200"].headers["Cache-Control"].schema.enum, `${method} ${path}`).toEqual(["no-store"]);
      expect(operation.description, `${method} ${path}`).toMatch(/^Company owners only/);
    }
    expect(codesOf(spec.paths[`${google}/start`].post.responses["409"])).toEqual(["source_wrong_mode", "oauth_public_url_missing"]);
    expect(Object.keys(spec.paths[`${google}/start`].post.requestBody.content["application/json"].schema.properties).sort())
      .toEqual(["clientId", "clientSecret"]);
    const back = spec.paths[callback].get;
    expect(back.tags).toEqual(["business-finance"]);
    expect(back.security).toEqual(board);
    // The 303 back to the key page and the same-origin continuation page (the board-only 403 is the generator's own).
    expect(Object.keys(back.responses)).toEqual(expect.arrayContaining(["200", "303"]));
    for (const text of ["`state_invalid`", "`owner_required`", "`refresh_token_missing`", "`scope_missing`", "access tokens are never stored", "never logged"]) {
      expect(back.description, text).toContain(text);
    }
    // The other AdMob and DigitalOcean parts of the source routes.
    expect(codesOf(spec.paths[`${root}/sources/{sourceId}/connect`].post.responses["400"])).toEqual(["invalid_body"]);
    const test = spec.paths[`${root}/sources/{sourceId}/test`].post.description;
    for (const text of ["`scope_too_broad`", "code: \"project_not_found\"", "kind: \"admob\"", "only the chosen projects' amounts"]) expect(test, text).toContain(text);
    expect(spec.paths[`${root}/sources`].post.description).toContain("`projectNames`");
  });

  it("keeps every finance operation out of failure logs (§12.3)", () => {
    const { spec } = loadSpecRoutes();
    const paths = Object.keys(spec.paths).filter((path) => path.includes("/business-finance"));
    expect(paths).toEqual(expect.arrayContaining([`${root}/entries`, `${root}/summary`, "/api/me/business-finance/summary"]));
    // Phase 2: the roadmap-item money routes sit under the company finance root too, so the same rule covers them.
    expect(paths).toEqual(expect.arrayContaining([
      ...phase2Readers.map(([, path]) => path),
      ...phase2Writers.map(([, path]) => path),
      stops,
      // Phase 3: the month close, the cash view and beyond 60 days sit under the company finance root too.
      ...phase3OwnerOperations.map(([, path]) => path),
      longTerm,
      // AppsFlyer (§8.9): the attribution read sits under the company finance root too.
      attribution,
      // AdMob (§8.10.2): the Google sign-in routes, and the callback outside the company root.
      google,
      `${google}/start`,
      callback,
    ]));
    for (const path of paths) {
      const url = `${path.replace(/\{[^}]+\}/g, "00000000-0000-4000-8000-000000000001")}?month=2026-11`;
      expect(isPrivateBusinessFinanceHttpRequest(url), path).toBe(true);
      for (const method of Object.keys(spec.paths[path])) {
        expect(isSecretSensitiveHttpRequest(method.toUpperCase(), url), `${method} ${path}`).toBe(true);
      }
    }
  });
});
