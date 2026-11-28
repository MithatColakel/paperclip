import type {
  CreateRoadmapItem,
  ReleasePlatform,
  RoadmapChecklistTemplateItem,
  RoadmapItem,
  RoadmapItemDetail,
  RoadmapItemKind,
  RoadmapItemStatus,
  RoadmapResponse,
  RoadmapUnassignedPage,
  SetIssueRoadmapItem,
  UpdateRoadmapItem,
} from "@paperclipai/shared";
import { api } from "./client";

/** `GET /api/release-templates`: the checklist each new release or campaign starts from. */
export interface RoadmapTemplatesResponse {
  releases: Record<ReleasePlatform, RoadmapChecklistTemplateItem[]>;
  campaign: RoadmapChecklistTemplateItem[];
}

/** One release or campaign a task belongs to (`GET|PUT /api/issues/:id/roadmap-item(s)`). */
export interface IssueRoadmapLink {
  kind: RoadmapItemKind;
  id: string;
  title: string;
  label: string | null;
  status: RoadmapItemStatus;
  summary: string | null;
}

/**
 * Query keys of the roadmap screens (fork). Every key starts with "roadmap" so
 * one invalidation refreshes the timeline and any open release or campaign.
 */
export const roadmapKeys = {
  all: ["roadmap"] as const,
  list: (companyId: string) => ["roadmap", "list", companyId] as const,
  /** Fork (roadmap B4–B5): the roadmap page's list, with the tasks named (`include=tasks`). */
  listWithTasks: (companyId: string) => ["roadmap", "list", companyId, "tasks"] as const,
  /** Fork (roadmap B5): the next pages of one product's open tasks with no release. */
  unassigned: (companyId: string, projectId: string) => ["roadmap", "unassigned", companyId, projectId] as const,
  item: (itemId: string) => ["roadmap", "item", itemId] as const,
  templates: () => ["roadmap", "templates"] as const,
  issueDecisions: (companyId: string) => ["roadmap", "decisions", companyId] as const,
};

/**
 * Releases and campaigns (fork). Server routes live in
 * `server/src/routes/departments.ts`.
 */
export const roadmapApi = {
  /**
   * `includeTasks` (roadmap B4–B5): also each release's tasks and blocked
   * tasks and the open tasks with no release, named, when the viewer may read
   * company-wide task lists. `timeZone` (roadmap B3): the viewer's IANA time
   * zone, so estimated days match the timeline's "today".
   */
  list: (companyId: string, options: { includeTasks?: boolean; timeZone?: string | null } = {}) => {
    const query = new URLSearchParams();
    if (options.includeTasks) query.set("include", "tasks");
    if (options.timeZone) query.set("tz", options.timeZone);
    const search = query.toString();
    return api.get<RoadmapResponse>(`/companies/${encodeURIComponent(companyId)}/roadmap${search ? `?${search}` : ""}`);
  },
  /** Fork (roadmap B5): the next open tasks of one product with no release, from `offset` on. */
  unassigned: (companyId: string, projectId: string, offset: number) =>
    api.get<RoadmapUnassignedPage>(
      `/companies/${encodeURIComponent(companyId)}/roadmap/unassigned?${new URLSearchParams({
        projectId,
        offset: String(offset),
      }).toString()}`,
    ),
  templates: () => api.get<RoadmapTemplatesResponse>("/release-templates"),
  create: (companyId: string, body: CreateRoadmapItem) =>
    api.post<RoadmapItem>(`/companies/${encodeURIComponent(companyId)}/roadmap-items`, body),
  get: (itemId: string) => api.get<RoadmapItemDetail>(`/roadmap-items/${encodeURIComponent(itemId)}`),
  update: (itemId: string, body: UpdateRoadmapItem) =>
    api.patch<RoadmapItem>(`/roadmap-items/${encodeURIComponent(itemId)}`, body),
  issueItems: (issueId: string) =>
    api.get<IssueRoadmapLink[]>(`/issues/${encodeURIComponent(issueId)}/roadmap-items`),
  /** Puts a task into a release or campaign (or takes it out with `roadmapItemId: null`). */
  setIssueItem: (issueId: string, body: SetIssueRoadmapItem) =>
    api.put<IssueRoadmapLink[]>(`/issues/${encodeURIComponent(issueId)}/roadmap-item`, body),
};
