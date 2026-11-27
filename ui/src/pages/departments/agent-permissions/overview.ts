import {
  AGENT_INTEGRATION_EXPIRING_DAYS,
  AGENT_ROLES,
  type AgentIntegrationCatalogEntry,
  type AgentIntegrationDisplayStatus,
  type AgentIntegrationMatrixCell,
  type CompanyAgentIntegrationsResponse,
} from "@paperclipai/shared";

/**
 * Pure helpers of Settings › Ajan yetkileri: the agents × systems overview.
 * Permissions are given only on each agent's own page; this page reads.
 */

export type MatrixAgent = CompanyAgentIntegrationsResponse["agents"][number];

/** "granted": holds a permission · "problem": half done, expiring or failing · "notConnected": holds none. */
export const STATUS_FILTERS = ["all", "granted", "problem", "connected", "notConnected"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

const PROBLEM_STATUSES: ReadonlySet<AgentIntegrationDisplayStatus> = new Set(["partial", "expiring", "error"]);

export function isProblem(status: AgentIntegrationDisplayStatus) {
  return PROBLEM_STATUSES.has(status);
}

const NOT_CONNECTED_CELL: AgentIntegrationMatrixCell = { status: "not_connected", grantId: null, expiresAt: null };

export function cellOf(agent: MatrixAgent, key: string): AgentIntegrationMatrixCell {
  return agent.integrations[key] ?? NOT_CONNECTED_CELL;
}

/** The translation key of a known agent role; null for any other value, which is shown as stored. */
export function agentRoleKey(role: string | null | undefined): string | null {
  return role && (AGENT_ROLES as readonly string[]).includes(role) ? `permissions.overview.roles.${role}` : null;
}

export interface OverviewStats {
  systems: number;
  agents: number;
  /** Working permissions (connected cells). */
  connected: number;
  /** Half-done, expiring or failing permissions. */
  problem: number;
}

export function overviewStats(response: Pick<CompanyAgentIntegrationsResponse, "integrations" | "agents">): OverviewStats {
  const stats: OverviewStats = { systems: response.integrations.length, agents: response.agents.length, connected: 0, problem: 0 };
  for (const agent of response.agents) {
    for (const system of response.integrations) {
      const status = cellOf(agent, system.key).status;
      if (status === "connected") stats.connected += 1;
      else if (isProblem(status)) stats.problem += 1;
    }
  }
  return stats;
}

/** The columns: every system, or the one picked in the filter. */
export function visibleSystems(
  systems: readonly AgentIntegrationCatalogEntry[],
  systemKey: string,
): AgentIntegrationCatalogEntry[] {
  return systemKey === "all" ? [...systems] : systems.filter((system) => system.key === systemKey);
}

function matches(statuses: AgentIntegrationDisplayStatus[], filter: StatusFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "granted":
      return statuses.some((status) => status !== "not_connected");
    case "problem":
      return statuses.some(isProblem);
    case "connected":
      return statuses.some((status) => status === "connected");
    case "notConnected":
      return statuses.every((status) => status === "not_connected");
  }
}

/** The rows that pass the system and status filters (judged on the visible columns). */
export function filterAgents(
  response: Pick<CompanyAgentIntegrationsResponse, "integrations" | "agents">,
  filters: { systemKey: string; status: StatusFilter },
): MatrixAgent[] {
  const columns = visibleSystems(response.integrations, filters.systemKey);
  return response.agents.filter((agent) =>
    matches(columns.map((system) => cellOf(agent, system.key).status), filters.status),
  );
}

export interface ExpiringPermission {
  agentId: string;
  agentName: string;
  systemKey: string;
  systemName: string;
  expiresAt: string;
  /** 0 once expired. */
  daysLeft: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Keys that expired or expire within the warning window, soonest first. */
export function expiringPermissions(
  response: Pick<CompanyAgentIntegrationsResponse, "integrations" | "agents">,
  now: Date = new Date(),
  windowDays: number = AGENT_INTEGRATION_EXPIRING_DAYS,
): ExpiringPermission[] {
  const items: ExpiringPermission[] = [];
  for (const agent of response.agents) {
    for (const system of response.integrations) {
      const cell = cellOf(agent, system.key);
      if (!cell.grantId || !cell.expiresAt) continue;
      const at = new Date(cell.expiresAt).getTime();
      if (!Number.isFinite(at)) continue;
      const diff = at - now.getTime();
      if (diff > windowDays * DAY_MS) continue;
      items.push({
        agentId: agent.agentId,
        agentName: agent.name,
        systemKey: system.key,
        systemName: system.name,
        expiresAt: cell.expiresAt,
        daysLeft: diff <= 0 ? 0 : Math.max(1, Math.ceil(diff / DAY_MS)),
      });
    }
  }
  return items.sort((left, right) => left.expiresAt.localeCompare(right.expiresAt));
}
