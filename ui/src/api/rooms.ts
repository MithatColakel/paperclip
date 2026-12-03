import type {
  DepartmentFlowWaits,
  DepartmentOpenWork,
  DepartmentSummary,
  RoadmapItemKind,
  RoadmapResponse,
} from "@paperclipai/shared";
import { api } from "./client";

/** A standing rule as the server returns it after a create or an update. */
export interface StandingRuleRecord {
  id: string;
  companyId: string;
  departmentId: string;
  body: string;
  createdByUserId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomRoadmapFilter {
  kind?: RoadmapItemKind;
  projectId?: string;
}

function roadmapQuery(filter: RoomRoadmapFilter) {
  const params = new URLSearchParams();
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.projectId) params.set("projectId", filter.projectId);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * The Building page and the room pages (fork). Rooms themselves and the
 * decision center come from `departmentsApi`; this module adds the roadmap
 * reads and the standing-rule writes these pages need.
 */
export const roomsApi = {
  roadmap: (companyId: string, filter: RoomRoadmapFilter = {}) =>
    api.get<RoadmapResponse>(`/companies/${encodeURIComponent(companyId)}/roadmap${roadmapQuery(filter)}`),
  createStandingRule: (departmentId: string, body: string) =>
    api.post<StandingRuleRecord>(`/departments/${encodeURIComponent(departmentId)}/standing-rules`, { body }),
  updateStandingRule: (ruleId: string, patch: { body?: string; archived?: boolean }) =>
    api.patch<StandingRuleRecord>(`/department-standing-rules/${encodeURIComponent(ruleId)}`, patch),
  /** The room's open tasks by priority and the first few ("Önceliğe göre açık işler"). */
  openWork: (departmentId: string) =>
    api.get<DepartmentOpenWork>(`/departments/${encodeURIComponent(departmentId)}/open-work`),
  /**
   * Fork (flow-waits): the room's unassigned tasks and the build work its coordinator holds ("Bekleyen işler").
   * `limit` names more tasks of each list than the default five (at most DEPARTMENT_FLOW_WAIT_MAX_LIMIT).
   */
  flowWaits: (departmentId: string, limit?: number) =>
    api.get<DepartmentFlowWaits>(
      `/departments/${encodeURIComponent(departmentId)}/flow-waits${limit ? `?limit=${encodeURIComponent(String(limit))}` : ""}`,
    ),
  /**
   * Fork (owner decision 2026-12-03, the agent tree lives in the room): who one of the room's agents reports to
   * (null: nobody, allowed for the room lead or in a room without a lead). Returns the room summary; 422 with
   * `room_agent_manager_outside_room`, `room_agent_manager_required` or `room_lead_manager_not_lead`.
   */
  setAgentManager: (departmentId: string, agentId: string, reportsTo: string | null) =>
    api.put<DepartmentSummary>(
      `/departments/${encodeURIComponent(departmentId)}/agents/${encodeURIComponent(agentId)}/manager`,
      { reportsTo },
    ),
};

/**
 * Query keys of this module. Roadmap reads start with `["roadmap", companyId]`
 * so a roadmap screen that invalidates that prefix refreshes these too.
 */
export const roomsKeys = {
  roadmap: (companyId: string, filter: RoomRoadmapFilter = {}) =>
    ["roadmap", companyId, "rooms", filter.kind ?? "all", filter.projectId ?? "all"] as const,
  /** Under `["departments"]`, so the refresh after a room change or an answer reaches it too. */
  openWork: (departmentId: string) => ["departments", "open-work", departmentId] as const,
  /** Under `["departments"]` like `openWork`, so a room change refreshes it too (with or without a `limit`). */
  flowWaits: (departmentId: string, limit?: number) =>
    limit
      ? (["departments", "flow-waits", departmentId, limit] as const)
      : (["departments", "flow-waits", departmentId] as const),
};
