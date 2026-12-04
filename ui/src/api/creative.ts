import type {
  CreateCreativeComment,
  CreateCreativeItem,
  CreativeComment,
  CreativeItem,
  CreativeItemDetail,
  CreativeItemKind,
  CreativeItemsResponse,
  CreativeMediaVerdict,
  CreativeStage,
  RoadmapResponse,
  SetCreativeMediaVerdict,
  UpdateCreativeItem,
} from "@paperclipai/shared";
import { api } from "./client";

export interface CreativeListFilter {
  kind?: CreativeItemKind;
  stage?: CreativeStage;
  sourceItemId?: string;
  projectId?: string;
  /** Leaves out pieces closed longer ago than this many days; the response counts them. */
  closedWithinDays?: number;
}

function listQuery(filter: CreativeListFilter = {}) {
  const params = new URLSearchParams();
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.stage) params.set("stage", filter.stage);
  if (filter.sourceItemId) params.set("sourceItemId", filter.sourceItemId);
  if (filter.projectId) params.set("projectId", filter.projectId);
  if (filter.closedWithinDays) params.set("closedWithinDays", String(filter.closedWithinDays));
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * Query keys of the creative pipeline (fork). Everything sits under
 * `["creative"]`, so one invalidation refreshes the board and the open item.
 */
export const creativeKeys = {
  all: ["creative"] as const,
  /** The board's list: with `closedWithinDays` (old closed pieces left out) or all of them. */
  list: (companyId: string, closedWithinDays?: number) =>
    ["creative", companyId, "items", closedWithinDays ?? "all"] as const,
  detail: (itemId: string) => ["creative", "item", itemId] as const,
  /** Releases and campaigns a piece can be made for (form select, context chips). */
  roadmapOptions: (companyId: string) => ["creative", companyId, "roadmap-options"] as const,
  /** The newest comments of a piece's task, read when "Ajan konuşmaları" is opened. */
  agentMessages: (issueId: string) => ["creative", "agent-messages", issueId] as const,
};

/**
 * Creative pieces and design proposals (fork). Each one is a task with a
 * context, versions, comments and a decision. Server routes live in
 * `server/src/routes/departments.ts`.
 */
export const creativeApi = {
  list: (companyId: string, filter?: CreativeListFilter) =>
    api.get<CreativeItemsResponse>(
      `/companies/${encodeURIComponent(companyId)}/creative-items${listQuery(filter)}`,
    ),
  get: (itemId: string) => api.get<CreativeItemDetail>(`/creative-items/${encodeURIComponent(itemId)}`),
  /** With a `sourceItemId`, the server also lists the task in that release or campaign. */
  create: (companyId: string, body: CreateCreativeItem) =>
    api.post<CreativeItem>(`/companies/${encodeURIComponent(companyId)}/creative-items`, body),
  update: (itemId: string, body: UpdateCreativeItem) =>
    api.patch<CreativeItem>(`/creative-items/${encodeURIComponent(itemId)}`, body),
  addComment: (itemId: string, body: CreateCreativeComment) =>
    api.post<CreativeComment>(`/creative-items/${encodeURIComponent(itemId)}/comments`, body),
  /** Fork (creative sets): a decider's look at one picture of a set, with an optional note on it. */
  setMediaVerdict: (mediaId: string, body: SetCreativeMediaVerdict) =>
    api.put<{ id: string; verdict: CreativeMediaVerdict | null; verdictAt: string | null; commentId: string | null }>(
      `/creative-version-media/${encodeURIComponent(mediaId)}/verdict`,
      body,
    ),
  roadmap: (companyId: string) =>
    api.get<RoadmapResponse>(`/companies/${encodeURIComponent(companyId)}/roadmap`),
};
