import type {
  ApproveReleaseNote,
  CreativeItemsResponse,
  GenerateInternalReleaseNote,
  ProductVersionHistoryResponse,
  ReleaseNoteMutationResponse,
  RoadmapItem,
  RoadmapReleaseNotesResponse,
  SetRoadmapChecklistStep,
  UpdateInternalReleaseNote,
  UpsertStoreReleaseNote,
} from "@paperclipai/shared";
import { api } from "./client";

/**
 * Query keys of release notes, the version history and a plan's creatives
 * (fork). They start with "roadmap", so the roadmap's own invalidation
 * (`roadmapKeys.all`) refreshes them too.
 */
export const releaseKeys = {
  notes: (itemId: string) => ["roadmap", "release-notes", itemId] as const,
  versions: (projectId: string) => ["roadmap", "versions", projectId] as const,
  creatives: (companyId: string, itemId: string) => ["roadmap", "creatives", companyId, itemId] as const,
};

const notesPath = (itemId: string) => `/roadmap-items/${encodeURIComponent(itemId)}/release-notes`;

/**
 * Release notes, single checklist steps and a product's version history
 * (fork). Server routes live in `server/src/routes/releases.ts`.
 */
export const releasesApi = {
  notes: (itemId: string) => api.get<RoadmapReleaseNotesResponse>(notesPath(itemId)),
  /** Drafts the internal note from the tasks; `overwrite` replaces a note someone already wrote. */
  generateInternal: (itemId: string, body: GenerateInternalReleaseNote = {}) =>
    api.post<ReleaseNoteMutationResponse>(`${notesPath(itemId)}/internal/generate`, body),
  saveInternal: (itemId: string, body: UpdateInternalReleaseNote) =>
    api.put<ReleaseNoteMutationResponse>(`${notesPath(itemId)}/internal`, body),
  saveStore: (itemId: string, locale: string, body: UpsertStoreReleaseNote) =>
    api.put<ReleaseNoteMutationResponse>(`${notesPath(itemId)}/store/${encodeURIComponent(locale)}`, body),
  deleteStore: (itemId: string, locale: string) =>
    api.delete<ReleaseNoteMutationResponse>(`${notesPath(itemId)}/store/${encodeURIComponent(locale)}`),
  approveStore: (itemId: string, locale: string, body: ApproveReleaseNote = {}) =>
    api.post<ReleaseNoteMutationResponse>(`${notesPath(itemId)}/store/${encodeURIComponent(locale)}/approve`, body),
  /** Ticks or unticks one checklist step; the other steps stay as they are on the server. */
  setChecklistStep: (itemId: string, stepKey: string, body: SetRoadmapChecklistStep) =>
    api.patch<RoadmapItem>(
      `/roadmap-items/${encodeURIComponent(itemId)}/checklist/${encodeURIComponent(stepKey)}`,
      body,
    ),
  versionHistory: (projectId: string) =>
    api.get<ProductVersionHistoryResponse>(`/projects/${encodeURIComponent(projectId)}/version-history`),
  /** Creative pieces made for a release or campaign. */
  creatives: (companyId: string, sourceItemId: string) =>
    api.get<CreativeItemsResponse>(
      `/companies/${encodeURIComponent(companyId)}/creative-items?sourceItemId=${encodeURIComponent(sourceItemId)}`,
    ),
};
