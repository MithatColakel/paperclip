import type {
  CreateRoadmapItem,
  ReleasePlatform,
  RoadmapChecklistTemplateItem,
  RoadmapItem,
  RoadmapItemDetail,
  RoadmapItemKind,
  RoadmapItemStatus,
  RoadmapResponse,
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
  item: (itemId: string) => ["roadmap", "item", itemId] as const,
  templates: () => ["roadmap", "templates"] as const,
  issueDecisions: (companyId: string) => ["roadmap", "decisions", companyId] as const,
};

/**
 * Releases and campaigns (fork). Server routes live in
 * `server/src/routes/departments.ts`.
 */
export const roadmapApi = {
  list: (companyId: string) =>
    api.get<RoadmapResponse>(`/companies/${encodeURIComponent(companyId)}/roadmap`),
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
