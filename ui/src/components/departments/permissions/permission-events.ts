import { CUSTOM_AGENT_INTEGRATION_KEY_PREFIX, getAgentIntegration, type ActivityEvent } from "@paperclipai/shared";
import { auditSectionHref } from "@/pages/audit/audit-navigation";

/** The agent's permission changes, read from its activity log ("Son değişiklikler"). */

const EVENT_PREFIX = "agent.integration.";

/**
 * The Activity page for these changes. A person makes them, so they are logged
 * against the agent's record (entity), not as the agent's own actions: the
 * "agents" mode with `agentId` would show none of them.
 */
export function permissionActivityHref(agentId: string): string {
  const href = auditSectionHref("activity", { entityType: "agent", entityId: agentId });
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  params.set("action", "agent.");
  return `${path}?${params.toString()}`;
}

export interface PermissionEventView {
  id: string;
  at: string;
  /** Translation key under `permissions.events.`. */
  messageKey: "granted" | "testedOk" | "testedFailed" | "checkedOk" | "checkedFailed" | "rotated" | "revoked";
  system: string;
  tone: "ok" | "danger" | "neutral";
}

/** The name written with the change (company systems too), else the built-in catalog's, else the key. */
function systemName(details: Record<string, unknown> | null): string {
  if (typeof details?.integrationName === "string" && details.integrationName.trim()) return details.integrationName;
  const key = typeof details?.integrationKey === "string" ? details.integrationKey : "";
  return getAgentIntegration(key)?.name ?? key;
}

/**
 * A company system's check reads only the agent's variables; no system is called.
 * Its result code says so, and older rows without a code are told by the key.
 */
function isVariableCheck(details: Record<string, unknown> | null): boolean {
  const code = details?.messageCode;
  if (code === "bindings_ok" || code === "bindings_missing") return true;
  if (typeof code === "string") return false;
  const key = details?.integrationKey;
  return typeof key === "string" && key.startsWith(CUSTOM_AGENT_INTEGRATION_KEY_PREFIX);
}

function toIso(value: unknown): string | null {
  const date = new Date(value as string | number | Date);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function permissionEvents(activity: readonly ActivityEvent[] | undefined, limit = 5): PermissionEventView[] {
  if (!activity) return [];
  const views: PermissionEventView[] = [];
  for (const event of activity) {
    if (!event.action.startsWith(EVENT_PREFIX)) continue;
    const at = toIso(event.createdAt);
    if (!at) continue;
    const kind = event.action.slice(EVENT_PREFIX.length);
    const system = systemName(event.details);
    if (kind === "granted") views.push({ id: event.id, at, messageKey: "granted", system, tone: "neutral" });
    else if (kind === "tested") {
      const ok = event.details?.ok === true;
      const messageKey = isVariableCheck(event.details)
        ? (ok ? "checkedOk" : "checkedFailed")
        : (ok ? "testedOk" : "testedFailed");
      views.push({ id: event.id, at, messageKey, system, tone: ok ? "ok" : "danger" });
    } else if (kind === "rotated") views.push({ id: event.id, at, messageKey: "rotated", system, tone: "neutral" });
    else if (kind === "revoked") views.push({ id: event.id, at, messageKey: "revoked", system, tone: "danger" });
  }
  return views.sort((left, right) => right.at.localeCompare(left.at)).slice(0, limit);
}
