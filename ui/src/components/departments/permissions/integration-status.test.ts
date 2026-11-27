import { describe, expect, it } from "vitest";
import {
  AGENT_INTEGRATION_CATALOG,
  AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE,
  type AgentIntegrationGrantView,
  type AgentIntegrationKey,
  type AgentIntegrationState,
  type AgentIntegrationsResponse,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { FORK_NAMESPACE, i18n } from "../../../i18n";
import {
  STATUS_COLOR_VARS,
  daysUntil,
  describeIntegrationError,
  describeIntegrationStatus,
  describeLastCheck,
  detailText,
  findIntegration,
  holderNames,
  isAccessDenied,
  isCompanyDefined,
  isPast,
  localizedText,
  permissionLanguage,
  replaceIntegration,
  restatesReason,
  sameDetail,
  serverDetail,
  sortIntegrations,
  statusColorStyle,
  summarizeIntegrations,
} from "./integration-status";

const NOW = new Date("2026-11-26T09:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function grant(key: AgentIntegrationKey, overrides: Partial<AgentIntegrationGrantView> = {}): AgentIntegrationGrantView {
  const entry = AGENT_INTEGRATION_CATALOG.find((item) => item.key === key)!;
  return {
    id: `grant-${key}`,
    agentId: "agent-1",
    integrationKey: key,
    status: "connected",
    limits: { allowed: [], needsDecision: [] },
    envVars: entry.envVars.map((envVar) => ({ name: envVar.name, secret: envVar.secret, required: true, inAgentEnv: true })),
    expiresAt: null,
    lastCheckedAt: null,
    lastCheckOk: null,
    lastCheckMessage: null,
    lastCheckCode: null,
    lastCheckParams: null,
    grantedBy: { userId: "user-1", name: "Deniz" },
    createdAt: "2026-11-02T09:00:00.000Z",
    updatedAt: "2026-11-02T09:00:00.000Z",
    ...overrides,
  };
}

function state(key: AgentIntegrationKey, overrides: Partial<AgentIntegrationState> = {}): AgentIntegrationState {
  const entry = AGENT_INTEGRATION_CATALOG.find((item) => item.key === key)!;
  return {
    ...entry,
    status: "not_connected",
    statusMessage: null,
    statusCode: null,
    statusParams: null,
    grant: null,
    unmanagedEnvVars: [],
    ...overrides,
  };
}

describe("permission language", () => {
  it("uses Turkish catalog text for Turkish and English for everything else", () => {
    expect(permissionLanguage("tr")).toBe("tr");
    expect(permissionLanguage("tr-TR")).toBe("tr");
    expect(permissionLanguage("en")).toBe("en");
    expect(permissionLanguage("de")).toBe("en");
    expect(permissionLanguage(undefined)).toBe("en");
  });
});

describe("status colors", () => {
  it("maps every display status to an existing status hue", () => {
    expect(STATUS_COLOR_VARS).toEqual({
      connected: "--status-task-done",
      partial: "--status-task-todo",
      expiring: "--status-task-todo",
      error: "--status-task-blocked",
      not_connected: "--status-task-backlog",
    });
    expect(statusColorStyle("connected")).toEqual({ "--sc": "var(--status-task-done)" });
  });
});

describe("summary counts", () => {
  it("counts working, missing and problem systems separately", () => {
    const counts = summarizeIntegrations([
      { status: "connected" },
      { status: "connected" },
      { status: "not_connected" },
      { status: "partial" },
      { status: "expiring" },
      { status: "error" },
    ]);
    expect(counts).toEqual({ connected: 2, notConnected: 1, problem: 3, total: 6 });
  });

  it("is all zero for an empty list", () => {
    expect(summarizeIntegrations([])).toEqual({ connected: 0, notConnected: 0, problem: 0, total: 0 });
  });
});

describe("card order", () => {
  it("puts problems first, then working grants, then systems not given, keeping catalog order inside a group", () => {
    const sorted = sortIntegrations([
      { key: "a", status: "not_connected" },
      { key: "b", status: "connected" },
      { key: "c", status: "error" },
      { key: "d", status: "not_connected" },
      { key: "e", status: "partial" },
      { key: "f", status: "connected" },
      { key: "g", status: "expiring" },
    ] as const);
    expect(sorted.map((item) => item.key)).toEqual(["c", "e", "g", "b", "f", "a", "d"]);
  });
});

describe("days until expiry", () => {
  it("rounds up whole days and stays at least one while in the future", () => {
    expect(daysUntil(new Date(NOW.getTime() + 64 * DAY).toISOString(), NOW)).toBe(64);
    expect(daysUntil(new Date(NOW.getTime() + 63.2 * DAY).toISOString(), NOW)).toBe(64);
    expect(daysUntil(new Date(NOW.getTime() + 60 * 1000).toISOString(), NOW)).toBe(1);
  });

  it("is zero once passed and null without a date", () => {
    expect(daysUntil(new Date(NOW.getTime() - DAY).toISOString(), NOW)).toBe(0);
    expect(daysUntil(null, NOW)).toBeNull();
    expect(daysUntil("not a date", NOW)).toBeNull();
    expect(isPast(new Date(NOW.getTime() - 1).toISOString(), NOW)).toBe(true);
    expect(isPast(null, NOW)).toBe(false);
  });
});

describe("status reasons", () => {
  it("explains a variable added by hand when nothing is granted", () => {
    expect(describeIntegrationStatus(state("digitalocean", { unmanagedEnvVars: ["DIGITALOCEAN_ACCESS_TOKEN"] }), NOW)).toEqual({
      key: "statusReason.unmanaged",
      values: { names: "DIGITALOCEAN_ACCESS_TOKEN" },
    });
    expect(describeIntegrationStatus(state("digitalocean"), NOW)).toBeNull();
  });

  it("reports a key missing from the agent's environment before anything else", () => {
    const missing = grant("apple_ads");
    missing.envVars = missing.envVars.map((envVar) =>
      envVar.name === "APPLE_ADS_PRIVATE_KEY" ? { ...envVar, inAgentEnv: false } : envVar,
    );
    expect(describeIntegrationStatus(state("apple_ads", { status: "error", grant: missing }), NOW)).toEqual({
      key: "statusReason.missingEnv",
      values: { names: "APPLE_ADS_PRIVATE_KEY" },
    });
  });

  it("covers expired, failed, half-done and expiring grants", () => {
    const expired = grant("digitalocean", { expiresAt: new Date(NOW.getTime() - DAY).toISOString() });
    expect(describeIntegrationStatus(state("digitalocean", { status: "error", grant: expired }), NOW)?.key).toBe(
      "statusReason.expired",
    );

    const failed = grant("digitalocean", { status: "error", lastCheckOk: false, lastCheckMessage: "Sağlayıcı reddetti." });
    expect(describeIntegrationStatus(state("digitalocean", { status: "error", grant: failed }), NOW)).toEqual({
      key: "statusReason.checkFailed",
      detail: { text: "Sağlayıcı reddetti." },
    });
    // With the server's code the reason is the check message itself, in the person's language.
    const coded = grant("digitalocean", {
      status: "error",
      lastCheckOk: false,
      lastCheckMessage: "DigitalOcean anahtarı kabul etmedi (HTTP 401): anahtar yanlış, silinmiş veya süresi dolmuş.",
      lastCheckCode: "provider_rejected",
      lastCheckParams: { system: "DigitalOcean", status: 401 },
    });
    expect(describeIntegrationStatus(state("digitalocean", { status: "error", grant: coded }), NOW)).toEqual({
      key: "serverMessage.provider_rejected",
      values: { system: "DigitalOcean", status: 401 },
    });
    expect(
      describeIntegrationStatus(state("digitalocean", { status: "error", grant: grant("digitalocean", { status: "error" }) }), NOW),
    ).toEqual({ key: "statusReason.lastCheckFailed" });

    expect(describeIntegrationStatus(state("digitalocean", { status: "partial", grant: grant("digitalocean") }), NOW)).toEqual({
      key: "statusReason.partial",
    });

    const expiring = grant("firebase", { expiresAt: new Date(NOW.getTime() + 5 * DAY).toISOString() });
    expect(describeIntegrationStatus(state("firebase", { status: "expiring", grant: expiring }), NOW)).toEqual({
      key: "statusReason.expiring",
      values: { count: 5 },
    });
  });

  it("says a connected key works, or that the system has no automatic check", () => {
    const works = grant("digitalocean", { lastCheckOk: true, lastCheckedAt: NOW.toISOString() });
    expect(describeIntegrationStatus(state("digitalocean", { status: "connected", grant: works }), NOW)).toEqual({
      key: "statusReason.works",
    });
    const keyless = grant("github", { lastCheckMessage: AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE });
    expect(describeIntegrationStatus(state("github", { status: "connected", grant: keyless }), NOW)).toEqual({
      key: "statusReason.noAutoTest",
    });
  });
});

describe("last check line", () => {
  it("distinguishes never tested, no automatic test, success and failure", () => {
    expect(describeLastCheck(state("digitalocean", { status: "partial", grant: grant("digitalocean") }))).toEqual({
      key: "lastCheck.never",
      at: null,
    });
    expect(describeLastCheck(state("github", { status: "connected", grant: grant("github") }))).toEqual({
      key: "lastCheck.noAutoTest",
      at: null,
    });
    const at = NOW.toISOString();
    expect(
      describeLastCheck(state("cloudflare", { status: "connected", grant: grant("cloudflare", { lastCheckedAt: at, lastCheckOk: true }) })),
    ).toEqual({ key: "lastCheck.ok", at });
    expect(
      describeLastCheck(
        state("cloudflare", {
          status: "error",
          grant: grant("cloudflare", { lastCheckedAt: at, lastCheckOk: false, lastCheckMessage: "Anahtar kabul edilmedi." }),
        }),
      ),
    ).toEqual({ key: "lastCheck.failed", at, detail: { text: "Anahtar kabul edilmedi." } });
    expect(
      describeLastCheck(
        state("cloudflare", {
          status: "error",
          grant: grant("cloudflare", {
            lastCheckedAt: at,
            lastCheckOk: false,
            lastCheckMessage: "Cloudflare anahtarının süresi dolmuş; yeni anahtar gir.",
            lastCheckCode: "token_expired",
            lastCheckParams: { system: "Cloudflare" },
          }),
        }),
      ),
    ).toEqual({ key: "lastCheck.failed", at, detail: { key: "serverMessage.token_expired", values: { system: "Cloudflare" } } });
  });
});

describe("cache helpers", () => {
  it("replaces one system in the cached list and finds systems by key", () => {
    const response: AgentIntegrationsResponse = {
      companyId: "company-1",
      agentId: "agent-1",
      agentName: "Test ajanı",
      canManage: true,
      integrations: [state("digitalocean"), state("github")],
    };
    const next = state("github", { status: "connected", grant: grant("github") });
    const replaced = replaceIntegration(response, next);
    expect(replaced?.integrations.map((item) => item.status)).toEqual(["not_connected", "connected"]);
    expect(response.integrations[1]?.status).toBe("not_connected");
    expect(replaceIntegration(undefined, next)).toBeUndefined();
    expect(findIntegration(replaced, "github")?.grant?.id).toBe("grant-github");
    expect(findIntegration(replaced, null)).toBeNull();
  });
});

describe("error messages", () => {
  it("maps the server's codes to plain messages", () => {
    const exists = new ApiError("exists", 409, { error: "exists", code: "agent_integration_exists" });
    expect(describeIntegrationError(exists)).toEqual({ key: "errors.exists", values: {} });
    const pending = new ApiError("pending", 409, { error: "pending", code: "agent_pending_approval" });
    expect(describeIntegrationError(pending)).toEqual({ key: "errors.agentPendingApproval", values: {} });
  });

  it("explains access problems and falls back to the server's words", () => {
    const forbidden = new ApiError("Company owner or admin access required", 403, { error: "x" });
    expect(describeIntegrationError(forbidden)).toEqual({ key: "errors.forbidden" });
    expect(isAccessDenied(forbidden)).toBe(true);
    expect(describeIntegrationError(new ApiError("gone", 404, null))).toEqual({ key: "errors.notFound" });
    expect(describeIntegrationError(new ApiError("Boom", 500, { error: "Boom" }))).toEqual({
      key: "errors.generic",
      values: { message: "Boom" },
    });
    expect(describeIntegrationError(new Error("offline"))).toEqual({ key: "errors.generic", values: { message: "offline" } });
    expect(isAccessDenied(new Error("x"))).toBe(false);
  });

  it("never puts the server's English words in a sentence for a conflict or a refused input", () => {
    const changed = new ApiError("Agent configuration changed while saving. Refresh the roster", 409, { error: "x" });
    expect(describeIntegrationError(changed)).toEqual({ key: "errors.conflict" });
    expect(describeIntegrationError(new ApiError("Validation error", 400, { error: "Validation error" }))).toEqual({
      key: "errors.validation",
    });
    expect(describeIntegrationError(new ApiError("Unprocessable", 422, null))).toEqual({ key: "errors.validation" });
    // A known code still wins over the status.
    const revoked = new ApiError("revoked", 409, { error: "x", code: "agent_integration_revoked" });
    expect(describeIntegrationError(revoked)).toEqual({ key: "errors.revoked", values: {} });
  });

  it("names the agents that still hold a company system and the variable another system uses", () => {
    const inUse = new ApiError("in use", 409, {
      error: "x",
      code: "agent_integration_definition_in_use",
      details: { agents: [{ agentId: "a", name: "BackendEngineer" }, { agentId: "b", name: "NodeOps" }], variables: ["A_KEY"] },
    });
    expect(describeIntegrationError(inUse)).toEqual({
      key: "errors.definitionInUse",
      values: { agents: "BackendEngineer, NodeOps", variables: "A_KEY" },
    });
    expect(holderNames(inUse)).toEqual(["BackendEngineer", "NodeOps"]);
    const taken = new ApiError("taken", 422, {
      error: "x",
      code: "agent_integration_definition_variable_taken",
      details: { variable: "SENTRY_ORG", system: "Sentry" },
    });
    expect(describeIntegrationError(taken)).toEqual({
      key: "errors.definitionVariableTaken",
      values: { variable: "SENTRY_ORG", system: "Sentry" },
    });
    expect(holderNames(new Error("x"))).toEqual([]);
  });

  it("says which agents lack a variable that would become required, and when a system changed meanwhile", () => {
    const required = new ApiError("required", 409, {
      error: "x",
      code: "agent_integration_definition_required_missing",
      details: { agents: [{ agentId: "a", name: "Deneme2" }], variables: ["JIRA_PROJECT", "JIRA_TEAM"] },
    });
    expect(describeIntegrationError(required)).toEqual({
      key: "errors.definitionRequiredMissing",
      values: { agents: "Deneme2", variables: "JIRA_PROJECT, JIRA_TEAM" },
    });
    const changed = new ApiError("changed", 409, { error: "x", code: "agent_integration_definition_changed" });
    expect(describeIntegrationError(changed)).toEqual({ key: "errors.definitionChanged", values: {} });
  });
});

describe("server messages", () => {
  const tr = i18n.getFixedT("tr", FORK_NAMESPACE);
  const en = i18n.getFixedT("en", FORK_NAMESPACE);
  const translate = (t: typeof tr) => (key: string, values?: Record<string, string | number>) => t(key, values);

  it("shows a coded message in the person's language and keeps an uncoded one as written", () => {
    const rejected = serverDetail("provider_rejected", { system: "DigitalOcean", status: 401 }, "eski metin")!;
    expect(detailText(rejected, translate(en))).toBe(
      "DigitalOcean did not accept the key (HTTP 401): it is wrong, deleted or expired.",
    );
    expect(detailText(rejected, translate(tr))).toBe(
      "DigitalOcean anahtarı kabul etmedi (HTTP 401): anahtar yanlış, silinmiş veya süresi dolmuş.",
    );
    expect(detailText(serverDetail(null, null, "Sağlayıcının kendi sözleri")!, translate(en))).toBe("Sağlayıcının kendi sözleri");
    expect(serverDetail("not_a_code", null, null)).toBeNull();
    // Day counts choose the singular or plural wording.
    expect(detailText(serverDetail("expiring", { days: 1 }, null)!, translate(en))).toBe("The key expires within 1 day; renew it.");
    expect(detailText(serverDetail("expiring", { days: 3 }, null)!, translate(en))).toBe("The key expires within 3 days; renew it.");
  });

  it("compares details so a provider's words are shown once", () => {
    expect(sameDetail({ text: "a" }, { text: "a" })).toBe(true);
    expect(sameDetail({ text: "a" }, { key: "x" })).toBe(false);
    expect(sameDetail({ key: "x", values: { a: 1 } }, { key: "x", values: { a: 1 } })).toBe(true);
    expect(sameDetail({ key: "x", values: { a: 1 } }, { key: "x", values: { a: 2 } })).toBe(false);
    expect(sameDetail(null, { text: "a" })).toBe(false);
  });

  it("drops a check result that only restates the reason line in other words", () => {
    const missing = { key: "statusReason.missingEnv", values: { names: "JIRA_BASE_URL" } };
    // A company system's failed variable check says the same as "missing from the environment".
    expect(restatesReason(serverDetail("bindings_missing", { names: "JIRA_BASE_URL" }, null), missing)).toBe(true);
    expect(restatesReason(serverDetail("key_not_in_env", null, null), missing)).toBe(true);
    expect(restatesReason(serverDetail("token_expired", { system: "Cloudflare" }, null), { key: "statusReason.expired" })).toBe(true);
    // A provider refusal adds something the reason line does not say.
    expect(restatesReason(serverDetail("provider_rejected", { system: "DigitalOcean", status: 401 }, null), missing)).toBe(false);
    expect(restatesReason({ text: "Sağlayıcının sözleri" }, { key: "statusReason.checkFailed", detail: { text: "Sağlayıcının sözleri" } })).toBe(true);
    expect(restatesReason(serverDetail("bindings_missing", { names: "A" }, null), null)).toBe(false);
    expect(restatesReason(null, missing)).toBe(false);
  });

  it("picks catalog text in the person's language with a fallback and tells company systems apart", () => {
    expect(localizedText({ tr: "Okuma", en: "" }, "en")).toBe("Okuma");
    expect(localizedText({ tr: "", en: "Reading" }, "tr")).toBe("Reading");
    expect(localizedText(null, "tr")).toBe("");
    expect(isCompanyDefined({ source: "company" })).toBe(true);
    expect(isCompanyDefined({ source: "builtin" })).toBe(false);
  });
});
