import type {
  DecisionCategory,
  Department,
  DepartmentArchiveBlockers,
  DepartmentArchiveResult,
  DepartmentMemberRole,
  DepartmentSettingsResponse,
  DepartmentSummary,
  DepartmentsResponse,
  OrganizationSetupPreview,
} from "@paperclipai/shared";
import { api } from "./client";

/** Fields of a room the settings page changes with PATCH /departments/:id. */
export interface RoomDetailsPatch {
  name?: string;
  description?: string | null;
  color?: string | null;
  leadAgentId?: string | null;
  archived?: boolean;
}

export interface NewRoomInput {
  name: string;
  description?: string | null;
  color?: string | null;
}

/**
 * Settings › Odalar (fork): setting up and changing a company's rooms. The
 * room list itself comes from `departmentsApi.list`; server routes live in
 * `server/src/routes/departments.ts`.
 */
export const roomSettingsApi = {
  settings: (companyId: string) =>
    api.get<DepartmentSettingsResponse>(`/companies/${encodeURIComponent(companyId)}/departments/settings`),
  setupPreview: (companyId: string, preset: string) =>
    api.get<OrganizationSetupPreview>(
      `/companies/${encodeURIComponent(companyId)}/departments/setup-preview?preset=${encodeURIComponent(preset)}`,
    ),
  applyPreset: (companyId: string, preset: string) =>
    api.post<DepartmentsResponse>(`/companies/${encodeURIComponent(companyId)}/departments/setup`, { preset }),
  createRoom: (companyId: string, input: NewRoomInput) =>
    api.post<Department>(`/companies/${encodeURIComponent(companyId)}/departments`, input),
  updateRoom: (departmentId: string, patch: RoomDetailsPatch) =>
    api.patch<Department>(`/departments/${encodeURIComponent(departmentId)}`, patch),
  setMembers: (departmentId: string, members: Array<{ userId: string; role: DepartmentMemberRole }>) =>
    api.put<DepartmentSummary>(`/departments/${encodeURIComponent(departmentId)}/members`, { members }),
  setAgents: (departmentId: string, agentIds: string[]) =>
    api.put<DepartmentSummary>(`/departments/${encodeURIComponent(departmentId)}/agents`, { agentIds }),
  setProjects: (departmentId: string, projectIds: string[]) =>
    api.put<DepartmentSummary>(`/departments/${encodeURIComponent(departmentId)}/projects`, { projectIds }),
  setCategories: (departmentId: string, categories: DecisionCategory[]) =>
    api.put<DepartmentsResponse>(`/departments/${encodeURIComponent(departmentId)}/categories`, { categories }),
  reorder: (companyId: string, departmentIds: string[]) =>
    api.put<DepartmentsResponse>(`/companies/${encodeURIComponent(companyId)}/departments/order`, { departmentIds }),
  /** What the room still holds, as the archive checks it (read-only; owners and admins). */
  archiveBlockers: (departmentId: string) =>
    api.get<DepartmentArchiveBlockers>(`/departments/${encodeURIComponent(departmentId)}/archive-blockers`),
  archiveRoom: (departmentId: string, force = false) =>
    api.post<DepartmentArchiveResult>(`/departments/${encodeURIComponent(departmentId)}/archive`, force ? { force: true } : {}),
};

/**
 * Query keys of this module, all under `["departments"]`, so the refresh after
 * any room change (or a decision answered elsewhere) reaches them too.
 */
export const roomSettingsKeys = {
  settings: (companyId: string) => ["departments", companyId, "settings"] as const,
  setupPreview: (companyId: string, preset: string) => ["departments", companyId, "setup-preview", preset] as const,
  archiveBlockers: (companyId: string, departmentId: string) =>
    ["departments", companyId, "archive-blockers", departmentId] as const,
};
