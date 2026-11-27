import type {
  Issue,
  IssueReleaseTag,
  IssueReleaseTagsResponse,
  IssueWaitReasonInput,
  ReleaseLabelSyncResult,
} from "@paperclipai/shared";
import { ISSUE_RELEASE_TAGS_MAX_IDS } from "@paperclipai/shared";
import { api } from "./client";

/**
 * Release tags on tasks and what blocked tasks wait for (fork, release-work).
 * Server routes live in `server/src/routes/release-work.ts`; setting a task
 * blocked with a wait is `PATCH /issues/:id` with `waitReason`.
 */
export const releaseWorkKeys = {
  all: ["release-work"] as const,
  /** One task's tag; keyed by the task's status, so it is asked again when the task enters or leaves blocked. */
  issueTag: (companyId: string, issueId: string, status: string) =>
    ["release-work", "issue-tag", companyId, issueId, status] as const,
};

export interface IssueWaitReasonResult {
  issueId: string;
  kind: IssueWaitReasonInput["kind"];
  note: string;
  untilAt: string | null;
  waitingOnUserId: string | null;
  updatedAt: string | null;
}

export const releaseWorkApi = {
  issueTags: (companyId: string, issueIds: string[]) =>
    api.get<IssueReleaseTagsResponse>(
      `/companies/${encodeURIComponent(companyId)}/issue-release-tags?issueIds=${issueIds
        .map((id) => encodeURIComponent(id))
        .join(",")}`,
    ),
  /** Puts a task on hold and says what it waits for, in one request. */
  blockWithReason: (issueId: string, waitReason: IssueWaitReasonInput) =>
    api.patch<Issue>(`/issues/${encodeURIComponent(issueId)}`, { status: "blocked", waitReason }),
  /** Changes what an already blocked task waits for. */
  setWaitReason: (issueId: string, waitReason: IssueWaitReasonInput) =>
    api.put<IssueWaitReasonResult>(`/issues/${encodeURIComponent(issueId)}/wait-reason`, waitReason),
  clearWaitReason: (issueId: string) =>
    api.delete<{ issueId: string; removed: boolean }>(`/issues/${encodeURIComponent(issueId)}/wait-reason`),
  syncLabels: (companyId: string) =>
    api.post<ReleaseLabelSyncResult>(`/companies/${encodeURIComponent(companyId)}/release-labels/sync`, {}),
};

type Pending = {
  resolve: (tag: IssueReleaseTag | null) => void;
  reject: (error: unknown) => void;
};

/** How long rows of one render wait for each other before their tags are fetched together. */
const BATCH_DELAY_MS = 12;

const queues = new Map<string, { waiting: Map<string, Pending[]>; timer: ReturnType<typeof setTimeout> | null }>();

async function flush(companyId: string) {
  const queue = queues.get(companyId);
  if (!queue) return;
  queues.delete(companyId);
  const entries = Array.from(queue.waiting.entries());
  for (let start = 0; start < entries.length; start += ISSUE_RELEASE_TAGS_MAX_IDS) {
    const chunk = entries.slice(start, start + ISSUE_RELEASE_TAGS_MAX_IDS);
    try {
      const response = await releaseWorkApi.issueTags(
        companyId,
        chunk.map(([issueId]) => issueId),
      );
      const byIssue = new Map(response.tags.map((tag) => [tag.issueId, tag]));
      for (const [issueId, waiters] of chunk) {
        for (const waiter of waiters) waiter.resolve(byIssue.get(issueId) ?? null);
      }
    } catch (error) {
      for (const [, waiters] of chunk) {
        for (const waiter of waiters) waiter.reject(error);
      }
    }
  }
}

/**
 * The tag of one task. Calls made during one render are sent as one request
 * per company (`GET /companies/:id/issue-release-tags?issueIds=...`), so a
 * task list asks once, not once per row.
 */
export function loadIssueReleaseTag(companyId: string, issueId: string): Promise<IssueReleaseTag | null> {
  return new Promise((resolve, reject) => {
    let queue = queues.get(companyId);
    if (!queue) {
      queue = { waiting: new Map(), timer: null };
      queues.set(companyId, queue);
    }
    const waiters = queue.waiting.get(issueId) ?? [];
    waiters.push({ resolve, reject });
    queue.waiting.set(issueId, waiters);
    if (!queue.timer) queue.timer = setTimeout(() => void flush(companyId), BATCH_DELAY_MS);
  });
}
