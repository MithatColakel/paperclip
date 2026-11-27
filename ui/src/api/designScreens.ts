import type {
  CreateDesignScreenComment,
  DesignBuildTaskResult,
  DesignScreenCommentResult,
  DesignScreenDetail,
  DesignScreensResponse,
  IssueCreativeItem,
  ProjectDesignRoles,
  SetProjectDesignRoles,
} from "@paperclipai/shared";
import { api } from "./client";

/**
 * Query keys of a product's design screens (fork, design revisions). Every
 * key sits under `["designs"]`, so one invalidation refreshes the page.
 */
export const designScreenKeys = {
  all: ["designs"] as const,
  /** A product's screens, roles and deciders. */
  list: (projectId: string) => ["designs", "project", projectId] as const,
  /** One screen with every revision, its chat and the open proposal. */
  detail: (screenId: string) => ["designs", "screen", screenId] as const,
  /** The piece a task is (a design proposal or a creative piece). */
  creativeItemOfIssue: (issueId: string) => ["designs", "issue-piece", issueId] as const,
};

/**
 * A product's design screens, each with a chat and every revision (fork).
 * Server routes live in `server/src/routes/departments.ts`.
 */
export const designScreensApi = {
  list: (projectId: string) =>
    api.get<DesignScreensResponse>(`/projects/${encodeURIComponent(projectId)}/design-screens`),
  detail: (screenId: string) => api.get<DesignScreenDetail>(`/design-screens/${encodeURIComponent(screenId)}`),
  /** A message in the screen's chat: it goes to the open proposal or opens one for the designer. */
  comment: (screenId: string, body: CreateDesignScreenComment) =>
    api.post<DesignScreenCommentResult>(`/design-screens/${encodeURIComponent(screenId)}/comments`, body),
  /** Owners and admins: who designs and builds the product, and how its designs are decided. */
  setRoles: (projectId: string, body: SetProjectDesignRoles) =>
    api.put<ProjectDesignRoles>(`/projects/${encodeURIComponent(projectId)}/design-roles`, body),
  /** Opens the build task of an approved design when the approval could not. */
  retryBuildTask: (creativeItemId: string) =>
    api.post<DesignBuildTaskResult>(`/creative-items/${encodeURIComponent(creativeItemId)}/build-task`, {}),
  creativeItemOfIssue: (issueId: string) =>
    api.get<IssueCreativeItem>(`/issues/${encodeURIComponent(issueId)}/creative-item`),
};
