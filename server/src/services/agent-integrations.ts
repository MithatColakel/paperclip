/**
 * Fork: agent permissions ("ajan izinleri"). An agent gets its own key for an
 * outside system. Secret values become company secrets (the existing secret
 * service: encryption, versions, access events); they reach the agent as
 * `adapterConfig.env` secret references, saved through the agent configuration
 * write, which also syncs `company_secret_bindings` and records a revision.
 * Identifiers that are not secret are plain env values. The grant row records
 * the permission, its limits and the last check; it never holds a value, and no
 * response, activity row or log line written here carries one.
 *
 * Systems come from the built-in catalog and from the company's own
 * definitions (`custom-<slug>` keys, see agent-integration-definitions.ts).
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, like } from "drizzle-orm";
import { activityLog, agentIntegrationGrants, agents, authUsers, companySecrets, type Db } from "@paperclipai/db";
import {
  AGENT_INTEGRATION_CATALOG,
  agentIntegrationDisplayStatus,
  getAgentIntegration,
  isAgentIntegrationKey,
  isKeylessAgentIntegration,
  isUuidLike,
  type ActivityEvent,
  type AgentIntegrationBriefResponse,
  type AgentIntegrationCatalogEntry,
  type AgentIntegrationCatalogEnvVar,
  type AgentIntegrationDisplayStatus,
  type AgentIntegrationGrantStatus,
  type AgentIntegrationGrantView,
  type AgentIntegrationKey,
  type AgentIntegrationLimits,
  type AgentIntegrationMatrixCell,
  type AgentIntegrationMessageCode,
  type AgentIntegrationMessageParams,
  type AgentIntegrationRevokeResponse,
  type AgentIntegrationState,
  type AgentIntegrationsResponse,
  type CompanyAgentIntegrationsResponse,
} from "@paperclipai/shared";
import { conflict, HttpError, notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { getConfiguredSecretProvider } from "../secrets/configured-provider.js";
import { logActivity } from "./activity-log.js";
import { composeAgentPermissionBrief, type PermissionBriefItem } from "./agent-integration-brief.js";
import { companyIntegrationDefinitionService } from "./agent-integration-definitions.js";
import { agentIntegrationMessage, parseAgentIntegrationMessage, type AgentIntegrationMessage } from "./agent-integration-messages.js";
import { agentService } from "./agents.js";
import { secretService } from "./secrets.js";

type GrantRow = typeof agentIntegrationGrants.$inferSelect;
type AgentRow = Pick<
  typeof agents.$inferSelect,
  "id" | "companyId" | "name" | "role" | "status" | "adapterType" | "adapterConfig" | "runtimeConfig" | "defaultEnvironmentId"
>;
type Entry = AgentIntegrationCatalogEntry;
type CheckResult = { ok: boolean; message: AgentIntegrationMessage; httpStatus: number | null };

export interface AgentIntegrationActor {
  userId: string;
  source?: "local_implicit" | "session" | "board_key" | "mcp_oauth" | "cloud_tenant";
}

export interface AgentIntegrationServiceOptions {
  /** Provider checks go through this; tests pass a fake. */
  fetch?: typeof fetch;
  now?: () => Date;
  /** A provider check stops waiting after this long. */
  testTimeoutMs?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_GRANT_UNIQUE_INDEX = "agent_integration_grants_active_agent_key_uq";
const SECRET_KEY_PREFIX = "agent-integration";
const EVENT_ACTION_PREFIX = "agent.integration.";
/** Identifiers are short single-line values; this also stops a key pasted into an ID field. */
const IDENTIFIER_VALUE_RE = /^\S{1,200}$/;

const PROVIDER_CHECK_URLS = {
  digitalocean_account: "https://api.digitalocean.com/v2/account",
  cloudflare_token_verify: "https://api.cloudflare.com/client/v4/user/tokens/verify",
} as const;
type ProviderCheckKind = keyof typeof PROVIDER_CHECK_URLS;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function toIso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function envOf(agent: Pick<AgentRow, "adapterConfig">): Record<string, unknown> {
  return asRecord(asRecord(agent.adapterConfig)?.env) ?? {};
}

function secretRefId(binding: unknown): string | null {
  const record = asRecord(binding);
  return record?.type === "secret_ref" && typeof record.secretId === "string" ? record.secretId : null;
}

function secretKeyBase(grantId: string, envName: string): string {
  return `${SECRET_KEY_PREFIX}.${grantId}.${envName.toLowerCase()}`;
}

function normalizeLimits(raw: unknown): AgentIntegrationLimits {
  const record = asRecord(raw);
  const note = typeof record?.note === "string" ? record.note.trim() : "";
  return {
    allowed: asStringArray(record?.allowed),
    needsDecision: asStringArray(record?.needsDecision),
    ...(note ? { note } : {}),
  };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}

function isActiveGrantConflict(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    const candidate = current as { code?: string; constraint?: string; constraint_name?: string; cause?: unknown };
    if (candidate.code === "23505" && (candidate.constraint_name ?? candidate.constraint) === ACTIVE_GRANT_UNIQUE_INDEX) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

/** A grant whose system is no longer defined anywhere: shown so it can still be taken back. */
function unknownEntry(key: string): Entry {
  return {
    key: key as AgentIntegrationKey,
    name: key,
    purpose: { tr: "", en: "" },
    keyType: "recorded_permission",
    envVars: [],
    instructions: { tr: [], en: [] },
    recommendedLimits: { allowed: [], needsDecision: [] },
    renewDays: null,
    test: "none",
    skillKey: null,
    source: "company",
    definitionId: null,
    archived: true,
  };
}

/** The status a grant gets when it is saved: provable systems start half-done until their check runs. */
function statusAfterWrite(entry: Entry): "partial" | "connected" {
  return entry.test === "none" || entry.test === "env_binding" ? "connected" : "partial";
}

/** Checks names against the system and returns trimmed values. Never echoes a value or an unknown name. */
function checkValues(
  entry: Entry,
  raw: Record<string, string> | null | undefined,
  mode: "grant" | "rotate",
): Record<string, string> {
  const input = raw ?? {};
  const names = Object.keys(input);
  if (isKeylessAgentIntegration(entry)) {
    if (mode === "rotate") {
      throw unprocessable(`${entry.name} is granted without a key; there is nothing to renew`, {
        code: "agent_integration_keyless",
      });
    }
    if (names.length > 0) {
      throw unprocessable(`${entry.name} is granted without a key; send no credentials`, {
        code: "agent_integration_keyless",
      });
    }
    return {};
  }
  const byName = new Map(entry.envVars.map((envVar) => [envVar.name, envVar]));
  const expected = entry.envVars.map((envVar) => envVar.name);
  const unknownCount = names.filter((name) => !byName.has(name)).length;
  if (unknownCount > 0) {
    throw unprocessable(`Use only the variables of ${entry.name}: ${expected.join(", ")}`, {
      code: "agent_integration_unknown_variables",
      expected,
    });
  }
  if (mode === "grant") {
    const missing = entry.envVars
      .filter((envVar) => envVar.required && !Object.prototype.hasOwnProperty.call(input, envVar.name))
      .map((envVar) => envVar.name);
    if (missing.length > 0) {
      throw unprocessable(`Missing values for ${entry.name}: ${missing.join(", ")}`, {
        code: "agent_integration_missing_values",
        missing,
      });
    }
  } else if (names.length === 0) {
    throw unprocessable("Enter at least one new value", { code: "agent_integration_missing_values" });
  }
  const values: Record<string, string> = {};
  for (const name of names) {
    const envVar = byName.get(name)!;
    const value = typeof input[name] === "string" ? input[name].trim() : "";
    if (!value) {
      throw unprocessable(`${name} is empty`, { code: "agent_integration_missing_values", missing: [name] });
    }
    if (!envVar.secret && !IDENTIFIER_VALUE_RE.test(value)) {
      throw unprocessable(`${name} must be a short single-line identifier`, {
        code: "agent_integration_identifier_invalid",
        variable: name,
      });
    }
    values[name] = value;
  }
  return values;
}

function resolveExpiry(entry: Entry, requested: Date | null | undefined, now: Date): Date | null {
  if (requested === null) return null;
  if (requested instanceof Date) {
    if (!Number.isFinite(requested.getTime()) || requested.getTime() <= now.getTime()) {
      throw unprocessable("expiresAt must be in the future", { code: "agent_integration_expiry_invalid" });
    }
    return requested;
  }
  return entry.renewDays ? new Date(now.getTime() + entry.renewDays * DAY_MS) : null;
}

function resolutionFailureMessage(error: unknown): AgentIntegrationMessage {
  const code = error instanceof HttpError ? asRecord(error.details)?.code : null;
  if (code === "binding_missing") return agentIntegrationMessage("key_binding_missing");
  if (code === "secret_inactive" || code === "secret_deleted") return agentIntegrationMessage("key_secret_inactive");
  if (code === "version_missing" || code === "version_inactive") return agentIntegrationMessage("key_version_unavailable");
  return agentIntegrationMessage("key_read_failed");
}

function unexpectedStatusMessage(system: string, status: number): AgentIntegrationMessage {
  if (status === 429) return agentIntegrationMessage("provider_rate_limited", { system });
  if (status >= 500) return agentIntegrationMessage("provider_server_error", { system, status });
  return agentIntegrationMessage("provider_unexpected", { system, status });
}

/** Reads only the HTTP status and, for Cloudflare, the documented success fields. Never the token. */
async function readProviderResponse(kind: ProviderCheckKind, system: string, response: Response): Promise<CheckResult> {
  const status = response.status;
  if (kind === "digitalocean_account") {
    await response.body?.cancel().catch(() => undefined);
    if (status === 200) return { ok: true, httpStatus: status, message: agentIntegrationMessage("provider_ok", { system }) };
    if (status === 401) {
      return { ok: false, httpStatus: status, message: agentIntegrationMessage("provider_rejected", { system, status }) };
    }
    if (status === 403) {
      return { ok: false, httpStatus: status, message: agentIntegrationMessage("provider_forbidden_account", { system, status }) };
    }
    return { ok: false, httpStatus: status, message: unexpectedStatusMessage(system, status) };
  }
  let body: Record<string, unknown> | null = null;
  try {
    body = asRecord(await response.json());
  } catch {
    body = null;
  }
  if (status === 200 && body?.success === true) {
    const tokenStatus = asRecord(body.result)?.status;
    if (tokenStatus === undefined || tokenStatus === "active") {
      return { ok: true, httpStatus: status, message: agentIntegrationMessage("provider_ok", { system }) };
    }
    const code: AgentIntegrationMessageCode =
      tokenStatus === "expired" ? "token_expired" : tokenStatus === "disabled" ? "token_disabled" : "token_inactive";
    return { ok: false, httpStatus: status, message: agentIntegrationMessage(code, { system }) };
  }
  if (status === 200 || status === 400 || status === 401 || status === 403) {
    return { ok: false, httpStatus: status, message: agentIntegrationMessage("provider_rejected", { system, status }) };
  }
  return { ok: false, httpStatus: status, message: unexpectedStatusMessage(system, status) };
}

/** A shown text: its code when a template wrote it (an older stored wording has none). */
interface ShownMessage {
  code: AgentIntegrationMessageCode | null;
  params: AgentIntegrationMessageParams | null;
  text: string;
}

interface Described {
  status: AgentIntegrationDisplayStatus;
  message: ShownMessage | null;
  envVars: AgentIntegrationGrantView["envVars"];
  unmanagedEnvVars: string[];
}

/** The status shown for one system on one agent, with a short reason (code + Turkish text). */
function describe(entry: Entry, grant: GrantRow | null, env: Record<string, unknown>, now: Date): Described {
  if (!grant) {
    const unmanagedEnvVars = entry.envVars.filter((envVar) => env[envVar.name] !== undefined).map((envVar) => envVar.name);
    return {
      status: "not_connected",
      message: unmanagedEnvVars.length > 0 ? agentIntegrationMessage("unmanaged_env", { names: unmanagedEnvVars.join(", ") }) : null,
      envVars: [],
      unmanagedEnvVars,
    };
  }
  const grantSecretIds = new Set(asStringArray(grant.secretIds));
  const envVars = entry.envVars.map((envVar: AgentIntegrationCatalogEnvVar) => {
    const binding = env[envVar.name];
    const refId = secretRefId(binding);
    const inAgentEnv = envVar.secret ? refId !== null && grantSecretIds.has(refId) : binding !== undefined && binding !== null;
    return { name: envVar.name, secret: envVar.secret, required: envVar.required, inAgentEnv };
  });
  const status = agentIntegrationDisplayStatus({
    grantStatus: grant.status as AgentIntegrationGrantStatus,
    expiresAt: grant.expiresAt,
    now,
  });
  // An optional variable left out at grant time is not missing.
  const missing = envVars.filter((envVar) => envVar.required && !envVar.inAgentEnv).map((envVar) => envVar.name);
  if (missing.length > 0) {
    return {
      status: "error",
      message: agentIntegrationMessage("missing_env", { names: missing.join(", ") }),
      envVars,
      unmanagedEnvVars: [],
    };
  }
  const expiresInMs = grant.expiresAt ? grant.expiresAt.getTime() - now.getTime() : null;
  const lastCheck = parsedLastCheck(grant);
  let message: ShownMessage | null = lastCheck;
  if (expiresInMs !== null && expiresInMs <= 0) {
    message = agentIntegrationMessage("expired");
  } else if (status === "error") {
    message = lastCheck ?? agentIntegrationMessage("check_failed");
  } else if (status === "partial") {
    message = agentIntegrationMessage("partial_untested");
  } else if (status === "expiring" && expiresInMs !== null) {
    message = agentIntegrationMessage("expiring", { days: Math.max(1, Math.ceil(expiresInMs / DAY_MS)) });
  }
  return { status, message, envVars, unmanagedEnvVars: [] };
}

/** The stored check text with its code when a template wrote it, else the text alone. */
function parsedLastCheck(grant: Pick<GrantRow, "lastCheckMessage">): ShownMessage | null {
  if (!grant.lastCheckMessage) return null;
  return parseAgentIntegrationMessage(grant.lastCheckMessage) ?? { code: null, params: null, text: grant.lastCheckMessage };
}

function codeOf(message: ShownMessage | null): AgentIntegrationMessageCode | null {
  return message?.code ?? null;
}

function paramsOf(message: ShownMessage | null): AgentIntegrationMessageParams | null {
  return message?.code ? message.params : null;
}

export function agentIntegrationService(db: Db, options: AgentIntegrationServiceOptions = {}) {
  const clock = options.now ?? (() => new Date());
  const fetchImpl = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
  const testTimeoutMs = options.testTimeoutMs ?? 10_000;
  const definitions = companyIntegrationDefinitionService(db, { now: clock });

  async function loadAgent(agentId: string): Promise<AgentRow | null> {
    if (!isUuidLike(agentId)) return null;
    return db
      .select({
        id: agents.id,
        companyId: agents.companyId,
        name: agents.name,
        role: agents.role,
        status: agents.status,
        adapterType: agents.adapterType,
        adapterConfig: agents.adapterConfig,
        runtimeConfig: agents.runtimeConfig,
        defaultEnvironmentId: agents.defaultEnvironmentId,
      })
      .from(agents)
      .where(eq(agents.id, agentId))
      .then((rows) => rows[0] ?? null);
  }

  async function requireAgentInCompany(companyId: string, agentId: string): Promise<AgentRow> {
    const agent = await loadAgent(agentId);
    if (!agent || agent.companyId !== companyId) throw notFound("Agent not found");
    return agent;
  }

  async function findGrant(grantId: string): Promise<GrantRow | null> {
    if (!isUuidLike(grantId)) return null;
    return db
      .select()
      .from(agentIntegrationGrants)
      .where(eq(agentIntegrationGrants.id, grantId))
      .then((rows) => rows[0] ?? null);
  }

  async function requireActiveGrant(grantId: string): Promise<GrantRow> {
    const grant = await findGrant(grantId);
    if (!grant) throw notFound("Agent permission not found");
    if (grant.revokedAt) throw conflict("This permission is already revoked", { code: "agent_integration_revoked" });
    return grant;
  }

  async function activeGrantsOf(agentId: string): Promise<GrantRow[]> {
    return db
      .select()
      .from(agentIntegrationGrants)
      .where(and(eq(agentIntegrationGrants.agentId, agentId), isNull(agentIntegrationGrants.revokedAt)))
      .orderBy(asc(agentIntegrationGrants.createdAt));
  }

  async function activeGrantFor(agentId: string, key: string): Promise<GrantRow | null> {
    return db
      .select()
      .from(agentIntegrationGrants)
      .where(and(
        eq(agentIntegrationGrants.agentId, agentId),
        eq(agentIntegrationGrants.integrationKey, key),
        isNull(agentIntegrationGrants.revokedAt),
      ))
      .then((rows) => rows[0] ?? null);
  }

  async function userNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
    if (unique.length === 0) return new Map();
    const rows = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(inArray(authUsers.id, unique));
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  /** Built-in systems, then the company's active definitions. */
  async function catalogFor(companyId: string): Promise<Entry[]> {
    return [...AGENT_INTEGRATION_CATALOG, ...(await definitions.activeEntries(companyId))];
  }

  /** A system that can be granted now: built-in or an active company definition. */
  async function requireEntry(companyId: string, key: string): Promise<Entry> {
    const entry = getAgentIntegration(key) ?? (await definitions.entryForKey(companyId, key));
    if (!entry) throw notFound("Unknown integration", { code: "agent_integration_unknown" });
    return entry;
  }

  /** The system of an existing grant, even when its definition was archived since. */
  async function entryForGrant(grant: Pick<GrantRow, "companyId" | "integrationKey">): Promise<Entry> {
    return getAgentIntegration(grant.integrationKey)
      ?? (await definitions.entryForKey(grant.companyId, grant.integrationKey, { includeArchived: true }))
      ?? unknownEntry(grant.integrationKey);
  }

  /** Catalog entries, plus a fallback entry for each active grant whose system is not in it. */
  async function entriesWithGrants(companyId: string, grants: GrantRow[]): Promise<Entry[]> {
    const catalog = await catalogFor(companyId);
    const known = new Set<string>(catalog.map((entry) => entry.key));
    const extra: Entry[] = [];
    for (const grant of grants) {
      if (known.has(grant.integrationKey)) continue;
      known.add(grant.integrationKey);
      extra.push(await entryForGrant(grant));
    }
    return [...catalog, ...extra];
  }

  function buildState(
    entry: Entry,
    grant: GrantRow | null,
    env: Record<string, unknown>,
    names: Map<string, string>,
    now: Date,
  ): AgentIntegrationState {
    const described = describe(entry, grant, env, now);
    const lastCheck = grant ? parsedLastCheck(grant) : null;
    return {
      ...entry,
      status: described.status,
      statusMessage: described.message?.text ?? null,
      statusCode: codeOf(described.message),
      statusParams: paramsOf(described.message),
      unmanagedEnvVars: described.unmanagedEnvVars,
      grant: grant
        ? {
          id: grant.id,
          agentId: grant.agentId,
          integrationKey: grant.integrationKey as AgentIntegrationKey,
          status: grant.status as AgentIntegrationGrantStatus,
          limits: normalizeLimits(grant.limits),
          envVars: described.envVars,
          expiresAt: toIso(grant.expiresAt),
          lastCheckedAt: toIso(grant.lastCheckedAt),
          lastCheckOk: grant.lastCheckOk ?? null,
          lastCheckMessage: grant.lastCheckMessage ?? null,
          lastCheckCode: codeOf(lastCheck),
          lastCheckParams: paramsOf(lastCheck),
          grantedBy: {
            userId: grant.grantedByUserId ?? null,
            name: grant.grantedByUserId ? names.get(grant.grantedByUserId) ?? null : null,
          },
          createdAt: grant.createdAt.toISOString(),
          updatedAt: grant.updatedAt.toISOString(),
        }
        : null,
    };
  }

  async function stateFor(agentId: string, entry: Entry): Promise<AgentIntegrationState> {
    const agent = await loadAgent(agentId);
    if (!agent) throw notFound("Agent not found");
    const grant = await activeGrantFor(agentId, entry.key);
    const names = await userNames([grant?.grantedByUserId]);
    return buildState(entry, grant, envOf(agent), names, clock());
  }

  /**
   * Saves the agent's environment through the agent configuration write, which
   * normalizes it, syncs the secret bindings and records a revision. `inTransaction`
   * runs in the same transaction, so the grant row and the environment change
   * commit together. A concurrent edit of the agent fails with 409 instead of
   * being overwritten.
   */
  async function writeAgentEnv(
    agent: AgentRow,
    change: { set?: Record<string, unknown>; remove?: string[] },
    actorUserId: string,
    inTransaction: (tx: Db) => Promise<void>,
  ): Promise<void> {
    const config = asRecord(agent.adapterConfig) ?? {};
    const nextEnv: Record<string, unknown> = { ...envOf(agent) };
    for (const name of change.remove ?? []) delete nextEnv[name];
    Object.assign(nextEnv, change.set ?? {});
    const updated = await agentService(db).update(
      agent.id,
      { adapterConfig: { ...config, env: nextEnv } },
      {
        expectedConfiguration: {
          adapterType: agent.adapterType,
          adapterConfig: agent.adapterConfig,
          runtimeConfig: agent.runtimeConfig,
          defaultEnvironmentId: agent.defaultEnvironmentId,
        },
        recordRevision: { createdByUserId: actorUserId, source: "agent_integration" },
        beforeWrite: inTransaction,
      },
    );
    if (!updated) throw notFound("Agent not found");
  }

  /** One company secret per agent, system and variable; never reused by another agent. */
  async function createKeySecret(input: {
    agent: AgentRow;
    entry: Entry;
    envVar: AgentIntegrationCatalogEnvVar;
    grantId: string;
    value: string;
    actorUserId: string;
    keySuffix?: string;
  }) {
    const secrets = secretService(db);
    const secretVarCount = input.entry.envVars.filter((envVar) => envVar.secret).length;
    const baseName = `${input.agent.name} · ${input.entry.name}${secretVarCount > 1 ? ` · ${input.envVar.name}` : ""}`;
    const nameTaken = await secrets.getByName(input.agent.companyId, baseName);
    const name = nameTaken ? `${baseName} (${input.grantId.slice(0, 8)}${input.keySuffix ? `-${input.keySuffix}` : ""})` : baseName;
    const key = `${secretKeyBase(input.grantId, input.envVar.name)}${input.keySuffix ? `.${input.keySuffix}` : ""}`;
    return secrets.create(
      input.agent.companyId,
      {
        name,
        key,
        provider: getConfiguredSecretProvider(),
        value: input.value,
        description: `${input.agent.name} ajanının ${input.entry.name} izni (${input.envVar.name}). Ajan yetkileri ekranından yönetilir; başka ajana bağlama.`,
      },
      { userId: input.actorUserId, agentId: null },
    );
  }

  /** Removes secrets made for a write that did not commit; nothing ever read them. */
  async function discardSecrets(companyId: string, secretIds: string[]) {
    for (const secretId of secretIds) {
      try {
        await secretService(db).remove(secretId);
      } catch (error) {
        logger.warn({ companyId, secretId, err: errorName(error) }, "agent integration: could not remove an unused key");
      }
    }
  }

  /** The secret currently serving a variable: the agent's env reference, else the newest active one of the grant. */
  async function currentSecretFor(grant: GrantRow, env: Record<string, unknown>, envName: string): Promise<string | null> {
    const grantSecretIds = asStringArray(grant.secretIds);
    if (grantSecretIds.length === 0) return null;
    const rows = await db
      .select({ id: companySecrets.id, key: companySecrets.key, status: companySecrets.status, createdAt: companySecrets.createdAt })
      .from(companySecrets)
      .where(and(eq(companySecrets.companyId, grant.companyId), inArray(companySecrets.id, grantSecretIds)));
    const active = rows.filter((row) => row.status === "active");
    const refId = secretRefId(env[envName]);
    if (refId && active.some((row) => row.id === refId)) return refId;
    const base = secretKeyBase(grant.id, envName);
    const matching = active
      .filter((row) => row.key === base || row.key.startsWith(`${base}.`))
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    return matching[0]?.id ?? null;
  }

  async function audit(
    companyId: string,
    actorUserId: string,
    action: string,
    agentId: string,
    details: Record<string, unknown>,
  ) {
    await logActivity(db, {
      companyId,
      actorType: "user",
      actorId: actorUserId,
      action,
      entityType: "agent",
      entityId: agentId,
      details,
    });
  }

  /** A company-defined system: no provider call; passes when every required variable is bound to this grant. */
  async function runBindingCheck(grant: GrantRow, entry: Entry): Promise<CheckResult> {
    const agent = await loadAgent(grant.agentId);
    if (!agent) return { ok: false, httpStatus: null, message: agentIntegrationMessage("key_record_missing") };
    const described = describe(entry, grant, envOf(agent), clock());
    const missing = described.envVars.filter((envVar) => envVar.required && !envVar.inAgentEnv).map((envVar) => envVar.name);
    if (missing.length > 0) {
      return { ok: false, httpStatus: null, message: agentIntegrationMessage("bindings_missing", { names: missing.join(", ") }) };
    }
    return { ok: true, httpStatus: null, message: agentIntegrationMessage("bindings_ok") };
  }

  async function runProviderCheck(
    grant: GrantRow,
    entry: Entry,
    kind: ProviderCheckKind,
    actor: AgentIntegrationActor,
  ): Promise<CheckResult> {
    const tokenVar = entry.envVars.find((envVar) => envVar.secret);
    const agent = await loadAgent(grant.agentId);
    if (!tokenVar || !agent) return { ok: false, httpStatus: null, message: agentIntegrationMessage("key_record_missing") };
    // Check exactly what the agent's runs receive: its env reference to this grant's secret.
    const secretId = secretRefId(envOf(agent)[tokenVar.name]);
    if (!secretId || !asStringArray(grant.secretIds).includes(secretId)) {
      return { ok: false, httpStatus: null, message: agentIntegrationMessage("key_not_in_env") };
    }
    let token: string;
    try {
      // Binding-checked read: it fails unless the secret is bound to this agent at
      // this variable, and it records the read in secret_access_events.
      const context = {
        consumerType: "agent" as const,
        consumerId: grant.agentId,
        configPath: `env.${tokenVar.name}`,
        actorType: "user" as const,
        actorId: actor.userId,
        actorSource: actor.source ?? "session",
      };
      token = (await secretService(db).resolveSecretValue(grant.companyId, secretId, "latest", {
        bindingContext: context,
        accessContext: context,
      })).trim();
    } catch (error) {
      const code = error instanceof HttpError ? asRecord(error.details)?.code ?? null : null;
      logger.warn({ grantId: grant.id, code, err: errorName(error) }, "agent integration check could not read its key");
      return { ok: false, httpStatus: null, message: resolutionFailureMessage(error) };
    }
    let response: Response;
    try {
      response = await fetchImpl(PROVIDER_CHECK_URLS[kind], {
        method: "GET",
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(testTimeoutMs),
      });
    } catch {
      return { ok: false, httpStatus: null, message: agentIntegrationMessage("provider_unreachable", { system: entry.name }) };
    }
    return readProviderResponse(kind, entry.name, response);
  }

  /** What every run of the agent is told about its permissions. Never a value. */
  async function briefFor(companyId: string, agentId: string): Promise<AgentIntegrationBriefResponse> {
    const agent = await requireAgentInCompany(companyId, agentId);
    const grants = await activeGrantsOf(agent.id);
    if (grants.length === 0) {
      return { companyId: agent.companyId, agentId: agent.id, agentName: agent.name, text: null, systems: 0 };
    }
    const entries = await entriesWithGrants(agent.companyId, grants);
    const env = envOf(agent);
    const now = clock();
    const items: PermissionBriefItem[] = [];
    for (const entry of entries) {
      const grant = grants.find((item) => item.integrationKey === entry.key);
      if (!grant) continue;
      const described = describe(entry, grant, env, now);
      const limits = normalizeLimits(grant.limits);
      items.push({
        name: entry.name,
        status: described.status,
        keyType: entry.keyType,
        keyless: isKeylessAgentIntegration(entry),
        variables: described.envVars.filter((envVar) => envVar.inAgentEnv).map((envVar) => envVar.name),
        allowed: limits.allowed,
        needsDecision: limits.needsDecision,
        note: limits.note ?? null,
        expiresAt: grant.expiresAt ?? null,
        reasonCode: codeOf(described.message),
      });
    }
    const text = composeAgentPermissionBrief(items);
    return {
      companyId: agent.companyId,
      agentId: agent.id,
      agentName: agent.name,
      text,
      systems: text ? items.filter((item) => item.status !== "not_connected").length : 0,
    };
  }

  return {
    /** The built-in catalog (company-independent). */
    catalog: () => AGENT_INTEGRATION_CATALOG,

    /** Built-in systems and the company's own active definitions. */
    catalogFor,

    /** For route access checks: the agent's company, or null. */
    findAgent: async (agentId: string) => {
      const agent = await loadAgent(agentId);
      return agent ? { id: agent.id, companyId: agent.companyId } : null;
    },

    /** For route access checks: the grant (active or revoked), or null. */
    findGrant,

    listForAgent: async (companyId: string, agentId: string, opts: { canManage?: boolean } = {}): Promise<AgentIntegrationsResponse> => {
      const agent = await requireAgentInCompany(companyId, agentId);
      const grants = await activeGrantsOf(agent.id);
      const entries = await entriesWithGrants(agent.companyId, grants);
      const names = await userNames(grants.map((grant) => grant.grantedByUserId));
      const env = envOf(agent);
      const now = clock();
      return {
        companyId: agent.companyId,
        agentId: agent.id,
        agentName: agent.name,
        canManage: opts.canManage === true,
        integrations: entries.map((entry) =>
          buildState(entry, grants.find((grant) => grant.integrationKey === entry.key) ?? null, env, names, now)),
      };
    },

    listForCompany: async (companyId: string, opts: { canManage?: boolean } = {}): Promise<CompanyAgentIntegrationsResponse> => {
      const [agentRows, grants] = await Promise.all([
        db
          .select({
            id: agents.id,
            name: agents.name,
            role: agents.role,
            status: agents.status,
            adapterConfig: agents.adapterConfig,
          })
          .from(agents)
          .where(eq(agents.companyId, companyId))
          .orderBy(asc(agents.name)),
        db
          .select()
          .from(agentIntegrationGrants)
          .where(and(eq(agentIntegrationGrants.companyId, companyId), isNull(agentIntegrationGrants.revokedAt))),
      ]);
      const entries = await entriesWithGrants(companyId, grants);
      const now = clock();
      const grantsByAgent = new Map<string, GrantRow[]>();
      for (const grant of grants) {
        grantsByAgent.set(grant.agentId, [...(grantsByAgent.get(grant.agentId) ?? []), grant]);
      }
      return {
        companyId,
        canManage: opts.canManage === true,
        integrations: entries,
        // A closed agent still shows while it holds a permission, so it can be taken back.
        agents: agentRows
          .filter((agent) => agent.status !== "terminated" || grantsByAgent.has(agent.id))
          .map((agent) => {
            const env = envOf(agent);
            const agentGrants = grantsByAgent.get(agent.id) ?? [];
            const cells: Record<string, AgentIntegrationMatrixCell> = {};
            for (const entry of entries) {
              const grant = agentGrants.find((item) => item.integrationKey === entry.key) ?? null;
              cells[entry.key] = {
                status: describe(entry, grant, env, now).status,
                grantId: grant?.id ?? null,
                expiresAt: toIso(grant?.expiresAt),
              };
            }
            return { agentId: agent.id, name: agent.name, role: agent.role, status: agent.status, integrations: cells };
          }),
      };
    },

    grant: async (input: {
      companyId: string;
      agentId: string;
      key: string;
      values: Record<string, string> | null | undefined;
      limits?: AgentIntegrationLimits | null;
      /** undefined: the integration's renewDays; null: no expiry. */
      expiresAt?: Date | null;
      actorUserId: string;
    }): Promise<AgentIntegrationState> => {
      if (!isAgentIntegrationKey(input.key)) throw notFound("Unknown integration", { code: "agent_integration_unknown" });
      const agent = await requireAgentInCompany(input.companyId, input.agentId);
      const entry = await requireEntry(agent.companyId, input.key);
      if (agent.status === "terminated") {
        throw conflict("This agent is closed; permissions cannot be granted", { code: "agent_terminated" });
      }
      if (agent.status === "pending_approval") {
        throw conflict("This agent is waiting for approval; grant permissions after it is approved", {
          code: "agent_pending_approval",
        });
      }
      const values = checkValues(entry, input.values, "grant");
      const now = clock();
      const expiresAt = resolveExpiry(entry, input.expiresAt, now);
      const limits = normalizeLimits(input.limits);
      const existing = await activeGrantFor(agent.id, entry.key);
      if (existing) {
        throw conflict(`This agent already has ${entry.name}; renew the key or revoke the permission first`, {
          code: "agent_integration_exists",
          grantId: existing.id,
        });
      }

      const grantId = randomUUID();
      const env = envOf(agent);
      const replacedEnvVars = entry.envVars.filter((envVar) => env[envVar.name] !== undefined).map((envVar) => envVar.name);
      const createdSecretIds: string[] = [];
      const envSet: Record<string, unknown> = {};
      const status = statusAfterWrite(entry);
      try {
        for (const envVar of entry.envVars) {
          const value = values[envVar.name];
          if (value === undefined) continue; // an optional variable left out
          if (envVar.secret) {
            const secret = await createKeySecret({ agent, entry, envVar, grantId, value, actorUserId: input.actorUserId });
            createdSecretIds.push(secret.id);
            envSet[envVar.name] = { type: "secret_ref", secretId: secret.id, version: "latest" };
          } else {
            envSet[envVar.name] = { type: "plain", value };
          }
        }
        const row: typeof agentIntegrationGrants.$inferInsert = {
          id: grantId,
          companyId: agent.companyId,
          agentId: agent.id,
          integrationKey: entry.key,
          // Keyless and untestable systems cannot be proven; the recorded grant is the state.
          status,
          limits,
          secretIds: createdSecretIds,
          expiresAt,
          lastCheckMessage: entry.test === "none" ? agentIntegrationMessage("no_auto_test").text : null,
          grantedByUserId: input.actorUserId,
          createdAt: now,
          updatedAt: now,
        };
        const insertGrant = async (executor: Db) => {
          // A company system is read FOR SHARE in this transaction: archived or changed meanwhile, no
          // grant; archived or changed later, the archive or edit waits for this grant and sees it.
          if (entry.source === "company") {
            await companyIntegrationDefinitionService(executor).lockForGrant(agent.companyId, entry.key, entry.envVars);
          }
          await executor.insert(agentIntegrationGrants).values(row);
        };
        if (Object.keys(envSet).length === 0) {
          await db.transaction(async (transaction) => insertGrant(transaction as unknown as Db));
        } else {
          await writeAgentEnv(agent, { set: envSet }, input.actorUserId, insertGrant);
        }
      } catch (error) {
        await discardSecrets(agent.companyId, createdSecretIds);
        if (isActiveGrantConflict(error)) {
          throw conflict(`This agent already has ${entry.name}; renew the key or revoke the permission first`, {
            code: "agent_integration_exists",
          });
        }
        throw error;
      }

      await audit(agent.companyId, input.actorUserId, "agent.integration.granted", agent.id, {
        grantId,
        integrationKey: entry.key,
        integrationName: entry.name,
        source: entry.source,
        variables: Object.keys(envSet),
        secretCount: createdSecretIds.length,
        replacedVariables: replacedEnvVars,
        status,
        expiresAt: toIso(expiresAt),
        limits,
      });
      return stateFor(agent.id, entry);
    },

    test: async (grantId: string, actor: AgentIntegrationActor): Promise<AgentIntegrationState> => {
      const grant = await requireActiveGrant(grantId);
      const entry = await entryForGrant(grant);
      if (entry.test === "none") {
        throw unprocessable(`${entry.name} cannot be checked automatically`, { code: "agent_integration_test_unavailable" });
      }
      const result = entry.test === "env_binding"
        ? await runBindingCheck(grant, entry)
        : await runProviderCheck(grant, entry, entry.test, actor);
      const now = clock();
      const updated = await db
        .update(agentIntegrationGrants)
        .set({
          status: result.ok ? "connected" : "error",
          lastCheckedAt: now,
          lastCheckOk: result.ok,
          lastCheckMessage: result.message.text,
          updatedAt: now,
        })
        .where(and(eq(agentIntegrationGrants.id, grant.id), isNull(agentIntegrationGrants.revokedAt)))
        .returning({ id: agentIntegrationGrants.id });
      if (updated.length === 0) {
        throw conflict("This permission was revoked during the check", { code: "agent_integration_revoked" });
      }
      await audit(grant.companyId, actor.userId, "agent.integration.tested", grant.agentId, {
        grantId: grant.id,
        integrationKey: entry.key,
        integrationName: entry.name,
        ok: result.ok,
        httpStatus: result.httpStatus,
        messageCode: result.message.code,
      });
      return stateFor(grant.agentId, entry);
    },

    rotate: async (input: {
      grantId: string;
      values: Record<string, string> | null | undefined;
      /** undefined: the integration's renewDays from now; null: no expiry. */
      expiresAt?: Date | null;
      actorUserId: string;
    }): Promise<AgentIntegrationState> => {
      const grant = await requireActiveGrant(input.grantId);
      const entry = await entryForGrant(grant);
      const values = checkValues(entry, input.values, "rotate");
      const now = clock();
      const expiresAt = resolveExpiry(entry, input.expiresAt, now);
      const agent = await requireAgentInCompany(grant.companyId, grant.agentId);
      const env = envOf(agent);
      const secrets = secretService(db);
      const createdSecretIds: string[] = [];
      const envSet: Record<string, unknown> = {};
      const reboundVariables: string[] = [];
      try {
        for (const envVar of entry.envVars) {
          const value = values[envVar.name];
          if (!envVar.secret) {
            if (value !== undefined) envSet[envVar.name] = { type: "plain", value };
            continue;
          }
          let secretId = await currentSecretFor(grant, env, envVar.name);
          if (value !== undefined) {
            if (secretId) {
              await secrets.rotate(secretId, { value }, { userId: input.actorUserId, agentId: null });
            } else {
              // The grant's secret is gone (or this optional variable was never set); make one for this grant.
              const created = await createKeySecret({
                agent,
                entry,
                envVar,
                grantId: grant.id,
                value,
                actorUserId: input.actorUserId,
                keySuffix: randomUUID().slice(0, 8),
              });
              createdSecretIds.push(created.id);
              secretId = created.id;
            }
          }
          // Put a missing or stale env reference back in place.
          if (secretId && secretRefId(env[envVar.name]) !== secretId) {
            envSet[envVar.name] = { type: "secret_ref", secretId, version: "latest" };
            if (!createdSecretIds.includes(secretId)) reboundVariables.push(envVar.name);
          }
        }
        const patch = {
          status: statusAfterWrite(entry),
          secretIds: [...new Set([...asStringArray(grant.secretIds), ...createdSecretIds])],
          expiresAt,
          lastCheckedAt: null,
          lastCheckOk: null,
          lastCheckMessage: entry.test === "none" ? agentIntegrationMessage("no_auto_test").text : null,
          updatedAt: now,
        };
        const updateGrant = async (executor: Db) => {
          const rows = await executor
            .update(agentIntegrationGrants)
            .set(patch)
            .where(and(eq(agentIntegrationGrants.id, grant.id), isNull(agentIntegrationGrants.revokedAt)))
            .returning({ id: agentIntegrationGrants.id });
          if (rows.length === 0) {
            throw conflict("This permission was revoked while it was being renewed", { code: "agent_integration_revoked" });
          }
        };
        if (Object.keys(envSet).length > 0) await writeAgentEnv(agent, { set: envSet }, input.actorUserId, updateGrant);
        else await updateGrant(db);
      } catch (error) {
        await discardSecrets(grant.companyId, createdSecretIds);
        throw error;
      }

      await audit(grant.companyId, input.actorUserId, "agent.integration.rotated", grant.agentId, {
        grantId: grant.id,
        integrationKey: entry.key,
        integrationName: entry.name,
        variables: Object.keys(values),
        reboundVariables,
        newSecretCount: createdSecretIds.length,
        expiresAt: toIso(expiresAt),
      });
      return stateFor(grant.agentId, entry);
    },

    revoke: async (grantId: string, actor: AgentIntegrationActor): Promise<AgentIntegrationRevokeResponse> => {
      const grant = await requireActiveGrant(grantId);
      const entry = await entryForGrant(grant);
      const agent = await requireAgentInCompany(grant.companyId, grant.agentId);
      const env = envOf(agent);
      const grantSecretIds = new Set(asStringArray(grant.secretIds));
      // Take out the references to this grant's secrets and the integration's identifiers.
      const removeVariables = Object.entries(env)
        .filter(([, binding]) => {
          const refId = secretRefId(binding);
          return refId !== null && grantSecretIds.has(refId);
        })
        .map(([name]) => name);
      for (const envVar of entry.envVars) {
        if (!envVar.secret && env[envVar.name] !== undefined && !removeVariables.includes(envVar.name)) {
          removeVariables.push(envVar.name);
        }
      }
      const now = clock();
      const markRevoked = async (executor: Db) => {
        const rows = await executor
          .update(agentIntegrationGrants)
          .set({ status: "revoked", revokedAt: now, revokedByUserId: actor.userId, updatedAt: now })
          .where(and(eq(agentIntegrationGrants.id, grant.id), isNull(agentIntegrationGrants.revokedAt)))
          .returning({ id: agentIntegrationGrants.id });
        if (rows.length === 0) throw conflict("This permission is already revoked", { code: "agent_integration_revoked" });
      };
      if (removeVariables.length > 0) await writeAgentEnv(agent, { remove: removeVariables }, actor.userId, markRevoked);
      else await markRevoked(db);

      // Archive rather than delete: the secret's access history stays, nothing can resolve it,
      // and the rename frees its name for a later grant.
      const secrets = secretService(db);
      let archivedSecrets = 0;
      for (const secretId of grantSecretIds) {
        try {
          const secret = await secrets.getById(secretId);
          if (!secret || secret.companyId !== grant.companyId || secret.status === "deleted" || secret.status === "archived") {
            continue;
          }
          await secrets.update(secretId, { status: "archived", name: `${secret.name} · kaldırıldı ${grant.id.slice(0, 8)}` });
          archivedSecrets += 1;
        } catch (error) {
          logger.warn({ grantId: grant.id, secretId, err: errorName(error) }, "agent integration revoke could not archive a key");
        }
      }

      await audit(grant.companyId, actor.userId, "agent.integration.revoked", grant.agentId, {
        grantId: grant.id,
        integrationKey: entry.key,
        integrationName: entry.name,
        removedVariables: removeVariables,
        archivedSecrets,
      });
      const message = isKeylessAgentIntegration(entry)
        ? agentIntegrationMessage("revoked_keyless")
        : agentIntegrationMessage("revoked_keyed", { system: entry.name });
      return {
        integration: await stateFor(grant.agentId, entry),
        message: message.text,
        messageCode: message.code,
        messageParams: message.params,
      };
    },

    briefFor,

    /**
     * The permission summary for a run, or null when the agent holds no
     * permission. Same text as {@link briefFor}.
     */
    briefTextForRun: async (companyId: string, agentId: string): Promise<string | null> =>
      (await briefFor(companyId, agentId)).text,

    /** The agent's permission changes, newest first, straight from the activity log. */
    eventsFor: async (companyId: string, agentId: string, limit = 20): Promise<ActivityEvent[]> => {
      const agent = await requireAgentInCompany(companyId, agentId);
      const rows = await db
        .select()
        .from(activityLog)
        .where(and(
          eq(activityLog.companyId, agent.companyId),
          eq(activityLog.entityType, "agent"),
          eq(activityLog.entityId, agent.id),
          like(activityLog.action, `${EVENT_ACTION_PREFIX}%`),
        ))
        .orderBy(desc(activityLog.createdAt))
        .limit(Math.min(Math.max(1, limit), 100));
      return rows.map((row) => ({
        id: row.id,
        companyId: row.companyId,
        actorType: row.actorType as ActivityEvent["actorType"],
        actorId: row.actorId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        agentId: row.agentId ?? null,
        runId: row.runId ?? null,
        details: (row.details as Record<string, unknown> | null) ?? null,
        createdAt: row.createdAt,
      }));
    },
  };
}

export type AgentIntegrationService = ReturnType<typeof agentIntegrationService>;
