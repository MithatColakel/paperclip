import type { CSSProperties } from "react";
import {
  AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE,
  isAgentIntegrationMessageCode,
  type AgentIntegrationDisplayStatus,
  type AgentIntegrationKey,
  type AgentIntegrationMessageCode,
  type AgentIntegrationMessageParams,
  type AgentIntegrationState,
  type AgentIntegrationsResponse,
  type AgentIntegrationText,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";

/**
 * Pure helpers for the agent permissions tab ("Yetkiler ve bağlantılar"):
 * status colors, summary counts, localized status reasons and error messages.
 * The server sends each of its texts with a stable code and parameters; the
 * tab shows the code in the person's language and falls back to the server's
 * stored (Turkish) words only for a text without a code.
 */

export type PermissionLanguage = "tr" | "en";

export function permissionLanguage(language: string | undefined): PermissionLanguage {
  return language?.toLowerCase().startsWith("tr") ? "tr" : "en";
}

export function localeFor(language: PermissionLanguage) {
  return language === "tr" ? "tr-TR" : "en-US";
}

/** A catalog text in the person's language, falling back to the other language. */
export function localizedText(text: AgentIntegrationText | null | undefined, language: PermissionLanguage): string {
  if (!text) return "";
  const own = text[language]?.trim();
  return own || (language === "tr" ? text.en : text.tr)?.trim() || "";
}

/** Base hue per status; the `.status-chip` / `.status-fill` helpers derive fill, text and border. */
export const STATUS_COLOR_VARS: Record<AgentIntegrationDisplayStatus, string> = {
  connected: "--status-task-done",
  partial: "--status-task-todo",
  expiring: "--status-task-todo",
  error: "--status-task-blocked",
  not_connected: "--status-task-backlog",
};

/** Inline `--sc` local var for `.status-chip` / `.status-fill`. */
export function statusColorStyle(status: AgentIntegrationDisplayStatus): CSSProperties {
  return { "--sc": `var(${STATUS_COLOR_VARS[status]})` } as CSSProperties;
}

/** Inline `--sc` for the amber "needs a decision" marker. */
export const DECISION_COLOR_STYLE = { "--sc": "var(--status-task-todo)" } as CSSProperties;

/** A grant is "active" while it exists; `not_connected` means no grant. */
export function hasGrant(state: Pick<AgentIntegrationState, "grant">) {
  return state.grant !== null;
}

/** True for a system the company defined itself ("Başka bir sistem tanımla"). */
export function isCompanyDefined(state: Pick<AgentIntegrationState, "source">) {
  return state.source === "company";
}

/** Problems first so they are seen, then working grants, then systems not given. */
const STATUS_ORDER: Record<AgentIntegrationDisplayStatus, number> = {
  error: 0,
  partial: 1,
  expiring: 2,
  connected: 3,
  not_connected: 4,
};

/** Granted systems first (problems first), each group in catalog order. */
export function sortIntegrations<T extends Pick<AgentIntegrationState, "status">>(list: readonly T[]): T[] {
  return list
    .map((item, index) => ({ item, index }))
    .sort((left, right) => STATUS_ORDER[left.item.status] - STATUS_ORDER[right.item.status] || left.index - right.index)
    .map(({ item }) => item);
}

export interface IntegrationSummaryCounts {
  /** Working: the key is in place and not about to expire. */
  connected: number;
  notConnected: number;
  /** Needs attention: an error, a half-done setup or a key about to expire. */
  problem: number;
  total: number;
}

export function summarizeIntegrations(list: readonly Pick<AgentIntegrationState, "status">[]): IntegrationSummaryCounts {
  const counts: IntegrationSummaryCounts = { connected: 0, notConnected: 0, problem: 0, total: list.length };
  for (const item of list) {
    if (item.status === "connected") counts.connected += 1;
    else if (item.status === "not_connected") counts.notConnected += 1;
    else counts.problem += 1;
  }
  return counts;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days until `iso` (rounded up, at least 1 while in the future); 0 once passed; null without a date. */
export function daysUntil(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return null;
  const diff = at - now.getTime();
  if (diff <= 0) return 0;
  return Math.max(1, Math.ceil(diff / DAY_MS));
}

export function isPast(iso: string | null | undefined, now: Date = new Date()) {
  if (!iso) return false;
  const at = new Date(iso).getTime();
  return Number.isFinite(at) && at <= now.getTime();
}

/** Extra words after a message: a server message shown by its code, or the server's own words. */
export type PermissionDetail =
  | { key: string; values?: Record<string, string | number> }
  | { text: string };

/** A translation key under `permissions.` with its interpolation values. */
export interface PermissionMessage {
  key: string;
  values?: Record<string, string | number>;
  detail?: PermissionDetail;
}

/** The translation key of a server message code (`permissions.serverMessage.<code>`). */
export function serverMessageKey(code: AgentIntegrationMessageCode): string {
  return `serverMessage.${code}`;
}

/**
 * A server text as a message: by its code when the server sent one, else its
 * stored words. Null when there is nothing to show.
 */
export function serverDetail(
  code: AgentIntegrationMessageCode | string | null | undefined,
  params: AgentIntegrationMessageParams | null | undefined,
  text: string | null | undefined,
): PermissionDetail | null {
  if (isAgentIntegrationMessageCode(code)) {
    // Day counts pick the singular or plural wording through i18next's `count`.
    const values = params ? { ...params, ...(typeof params.days === "number" ? { count: params.days } : {}) } : undefined;
    return { key: serverMessageKey(code), values };
  }
  return text ? { text } : null;
}

/** Same message shown twice? Used to print a provider's words once per card. */
export function sameDetail(left: PermissionDetail | null | undefined, right: PermissionDetail | null | undefined): boolean {
  if (!left || !right) return false;
  if ("text" in left || "text" in right) return "text" in left && "text" in right && left.text === right.text;
  return left.key === right.key && JSON.stringify(left.values ?? {}) === JSON.stringify(right.values ?? {});
}

/**
 * Check results that only restate a status reason in other words: the same
 * fact under another code (a variable missing from the agent's environment, an
 * expired key). Keyed by the reason's translation key.
 */
const RESTATED_BY_REASON: Readonly<Record<string, ReadonlySet<string>>> = {
  "statusReason.missingEnv": new Set([
    serverMessageKey("bindings_missing"),
    serverMessageKey("key_not_in_env"),
    serverMessageKey("key_binding_missing"),
  ]),
  "statusReason.expired": new Set([serverMessageKey("token_expired"), serverMessageKey("expired")]),
};

/**
 * Whether a check result says nothing the card's reason line does not already
 * say, so the card prints that fact once.
 */
export function restatesReason(
  detail: PermissionDetail | null | undefined,
  reason: PermissionMessage | null | undefined,
): boolean {
  if (!detail || !reason) return false;
  if (sameDetail(detail, reason.detail ?? { key: reason.key, values: reason.values })) return true;
  return "key" in detail && (RESTATED_BY_REASON[reason.key]?.has(detail.key) ?? false);
}

/** A translate function bound to the fork namespace (i18next `t` or a test double). */
export type PermissionTranslate = (key: string, values?: Record<string, string | number>) => string;

/** The words of a detail in the person's language. */
export function detailText(detail: PermissionDetail, t: PermissionTranslate): string {
  return "text" in detail ? detail.text : t(`permissions.${detail.key}`, detail.values);
}

/**
 * The short reason shown next to a system's status, mirroring the server's
 * `describe()` but in the person's language. Null when there is nothing to say.
 */
export function describeIntegrationStatus(state: AgentIntegrationState, now: Date = new Date()): PermissionMessage | null {
  const grant = state.grant;
  if (!grant) {
    if (state.unmanagedEnvVars.length > 0) {
      return { key: "statusReason.unmanaged", values: { names: state.unmanagedEnvVars.join(", ") } };
    }
    return null;
  }
  const missing = grant.envVars.filter((envVar) => envVar.required !== false && !envVar.inAgentEnv).map((envVar) => envVar.name);
  if (missing.length > 0) {
    return { key: "statusReason.missingEnv", values: { names: missing.join(", ") } };
  }
  if (isPast(grant.expiresAt, now)) return { key: "statusReason.expired" };
  if (state.status === "error") {
    const coded = serverDetail(grant.lastCheckCode, grant.lastCheckParams, null);
    if (coded && "key" in coded) return { key: coded.key, values: coded.values };
    return grant.lastCheckMessage
      ? { key: "statusReason.checkFailed", detail: { text: grant.lastCheckMessage } }
      : { key: "statusReason.lastCheckFailed" };
  }
  if (state.status === "partial") return { key: "statusReason.partial" };
  if (state.status === "expiring") {
    return { key: "statusReason.expiring", values: { count: daysUntil(grant.expiresAt, now) ?? 1 } };
  }
  if (grant.lastCheckOk === true) return { key: "statusReason.works" };
  if (grant.lastCheckCode === "no_auto_test" || grant.lastCheckMessage === AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE) {
    return { key: "statusReason.noAutoTest" };
  }
  return null;
}

/** The "last check" line of a granted system. */
export function describeLastCheck(state: AgentIntegrationState): PermissionMessage & { at: string | null } {
  const grant = state.grant;
  if (!grant) return { key: "lastCheck.never", at: null };
  if (!grant.lastCheckedAt) {
    if (state.test === "none") return { key: "lastCheck.noAutoTest", at: null };
    return { key: "lastCheck.never", at: null };
  }
  if (grant.lastCheckOk === true) return { key: "lastCheck.ok", at: grant.lastCheckedAt };
  const detail = serverDetail(grant.lastCheckCode, grant.lastCheckParams, grant.lastCheckMessage);
  return { key: "lastCheck.failed", at: grant.lastCheckedAt, ...(detail ? { detail } : {}) };
}

/** Puts one system's new state into the cached list response. */
export function replaceIntegration(
  response: AgentIntegrationsResponse | undefined,
  next: AgentIntegrationState,
): AgentIntegrationsResponse | undefined {
  if (!response) return response;
  return {
    ...response,
    integrations: response.integrations.map((item) => (item.key === next.key ? next : item)),
  };
}

export function findIntegration(
  response: AgentIntegrationsResponse | undefined,
  key: AgentIntegrationKey | null,
): AgentIntegrationState | null {
  if (!response || !key) return null;
  return response.integrations.find((item) => item.key === key) ?? null;
}

/** Error codes the server sends for this area, mapped to `permissions.errors.*`. */
const KNOWN_ERROR_CODES: Record<string, string> = {
  agent_terminated: "agentTerminated",
  agent_pending_approval: "agentPendingApproval",
  agent_integration_exists: "exists",
  agent_integration_keyless: "keyless",
  agent_integration_missing_values: "missingValues",
  agent_integration_identifier_invalid: "identifierInvalid",
  agent_integration_unknown_variables: "unknownVariables",
  agent_integration_expiry_invalid: "expiryInvalid",
  agent_integration_revoked: "revoked",
  agent_integration_test_unavailable: "testUnavailable",
  agent_integration_unknown: "unknownSystem",
  agent_integration_definition_variable_taken: "definitionVariableTaken",
  agent_integration_definition_in_use: "definitionInUse",
  agent_integration_definition_required_missing: "definitionRequiredMissing",
  agent_integration_definition_changed: "definitionChanged",
  agent_integration_definition_archived: "definitionArchived",
  agent_integration_definition_exists: "definitionExists",
};

function readDetails(body: unknown): Record<string, unknown> | null {
  const details = (body as { details?: unknown } | null)?.details;
  return typeof details === "object" && details !== null && !Array.isArray(details) ? (details as Record<string, unknown>) : null;
}

/** Agent names from a 409 that lists who still holds a system. */
export function holderNames(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [];
  const agents = readDetails(error.body)?.agents;
  return Array.isArray(agents)
    ? agents.flatMap((agent) => (typeof (agent as { name?: unknown })?.name === "string" ? [(agent as { name: string }).name] : []))
    : [];
}

/**
 * A plain message for a failed call: a known code, an access problem, a
 * concurrent change or a refused input, else the server's own words.
 */
export function describeIntegrationError(error: unknown): PermissionMessage {
  if (error instanceof ApiError) {
    const body = error.body as { code?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code : null;
    if (code && KNOWN_ERROR_CODES[code]) {
      const details = readDetails(error.body);
      const values: Record<string, string | number> = {};
      if (typeof details?.variable === "string") values.variable = details.variable;
      if (typeof details?.system === "string") values.system = details.system;
      const names = holderNames(error);
      if (names.length > 0) values.agents = names.join(", ");
      if (Array.isArray(details?.variables)) values.variables = (details.variables as unknown[]).filter((item) => typeof item === "string").join(", ");
      return { key: `errors.${KNOWN_ERROR_CODES[code]}`, values };
    }
    if (error.status === 401 || error.status === 403) return { key: "errors.forbidden" };
    if (error.status === 404) return { key: "errors.notFound" };
    // e.g. "Agent configuration changed while saving" when the agent was edited at the same time.
    if (error.status === 409) return { key: "errors.conflict" };
    // e.g. the request schema's "Validation error"; the server's text is English.
    if (error.status === 400 || error.status === 422) return { key: "errors.validation" };
    return { key: "errors.generic", values: { message: error.message } };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { key: "errors.generic", values: { message } };
}

export function isAccessDenied(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}
