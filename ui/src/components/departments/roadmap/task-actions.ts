/**
 * Pure helpers of the task actions on a release or campaign page (fork):
 * reopen a task the device test or the store rejected, open a fix task for
 * it, move it to another release, or add a task to the plan.
 */
import {
  ROADMAP_TERMINAL_STATUSES,
  type ReleasePlatform,
  type RoadmapItemDetail,
  type RoadmapItemSummary,
} from "@paperclipai/shared";
import { ISSUE_TITLE_MAX, clip } from "./release-notes-model";
import { planPlatform } from "./roadmap-status";

const CLOSED = ["done", "cancelled"];
/** Statuses the add-task search offers: open work only. */
export const OPEN_TASK_STATUSES = ["backlog", "todo", "in_progress", "in_review", "blocked"] as const;

/** Finished work the device test or the store rejected is reopened or gets a fix task. */
export function canReworkTask(status: string): boolean {
  return status === "done";
}

/** Open work of a release can slip to another release of the same product. */
export function canMoveTask(item: Pick<RoadmapItemDetail, "kind">, status: string): boolean {
  return item.kind === "release" && !CLOSED.includes(status);
}

/** A release's name in the move list: its one name (as its tasks' label reads), else its title. */
export function moveTargetName(item: Pick<RoadmapItemSummary, "displayLabel" | "title">): string {
  return item.displayLabel?.trim() ? item.displayLabel : item.title;
}

/** Two releases ship to the same place, or one of them does not say where it ships. */
function samePlatform(a: ReleasePlatform | null, b: ReleasePlatform | null): boolean {
  return !a || !b || a === "other" || b === "other" || a === b;
}

/**
 * Other open releases of the same product and platform (an iOS task does not
 * slip to the macOS release), soonest target first; undated ones last, in
 * version order ("9.9" before "9.10").
 */
export function moveTargets(
  items: readonly RoadmapItemSummary[],
  item: Pick<RoadmapItemDetail, "id" | "kind" | "projectId"> & { metadata?: Record<string, unknown> | null },
): RoadmapItemSummary[] {
  if (item.kind !== "release" || !item.projectId) return [];
  const platform = planPlatform({ kind: item.kind, metadata: item.metadata ?? null });
  return items
    .filter(
      (candidate) =>
        candidate.kind === "release" &&
        candidate.id !== item.id &&
        candidate.projectId === item.projectId &&
        !candidate.archivedAt &&
        !ROADMAP_TERMINAL_STATUSES.includes(candidate.status) &&
        samePlatform(platform, planPlatform({ kind: candidate.kind, metadata: candidate.metadata ?? null })),
    )
    .sort((a, b) => {
      if (a.targetDate !== b.targetDate) {
        if (!a.targetDate) return 1;
        if (!b.targetDate) return -1;
        return a.targetDate.localeCompare(b.targetDate);
      }
      return moveTargetName(a).localeCompare(moveTargetName(b), undefined, { numeric: true });
    });
}

/** The fields a fix task copies from the task it fixes. */
export interface FixSource {
  projectId: string | null;
  goalId?: string | null;
  priority: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
}

/**
 * Body of `POST /companies/:id/issues` for a fix task: the new title and
 * description, the same product, goal, priority and assignee, and an
 * idempotency key so a retry after a failed second step reuses the task.
 */
export function fixTaskCreateBody(input: {
  source: FixSource;
  title: string;
  description: string;
  idempotencyKey: string;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: clip(input.title, ISSUE_TITLE_MAX),
    description: input.description,
    priority: input.source.priority,
    idempotencyKey: input.idempotencyKey,
  };
  if (input.source.projectId) body.projectId = input.source.projectId;
  if (input.source.goalId) body.goalId = input.source.goalId;
  if (input.source.assigneeAgentId) body.assigneeAgentId = input.source.assigneeAgentId;
  else if (input.source.assigneeUserId) body.assigneeUserId = input.source.assigneeUserId;
  return body;
}

/** "SZ-12 Black Friday ekranı", or the title alone when the task has no identifier. */
export function taskReference(task: { identifier: string | null; title: string }): string {
  return task.identifier ? `${task.identifier} ${task.title}` : task.title;
}

/** A fix task that was opened for a task of a plan. */
export interface CreatedFixTask {
  id: string;
  identifier: string | null;
  title: string;
}

/** A fix in progress: its idempotency key, the note, and the task once it was opened. */
export interface PendingFix {
  idempotencyKey: string;
  note: string;
  created: CreatedFixTask | null;
}

/**
 * Fixes in progress on this page, per plan and task. The idempotency key stays
 * until the fix task is linked to the plan, so a retry, also after the dialog
 * was closed, reuses the task the server already opened instead of a second one.
 */
const pendingFixes = new Map<string, PendingFix>();
const fixKey = (itemId: string, taskId: string) => `${itemId}:${taskId}`;

export function pendingFix(itemId: string, taskId: string): PendingFix | null {
  return pendingFixes.get(fixKey(itemId, taskId)) ?? null;
}

/** Starts or resumes the fix of a task: the key (and an opened task) stay; the note follows the latest try until the task is opened. */
export function startFix(itemId: string, taskId: string, note: string, newKey: () => string): PendingFix {
  const key = fixKey(itemId, taskId);
  const existing = pendingFixes.get(key);
  const next: PendingFix = existing
    ? { ...existing, note: existing.created ? existing.note : note }
    : { idempotencyKey: newKey(), note, created: null };
  pendingFixes.set(key, next);
  return next;
}

export function rememberFixCreated(itemId: string, taskId: string, created: CreatedFixTask): void {
  const key = fixKey(itemId, taskId);
  const existing = pendingFixes.get(key);
  if (existing) pendingFixes.set(key, { ...existing, created });
}

/** The fix task is in the plan: a later fix of the same task is a new one. */
export function finishFix(itemId: string, taskId: string): void {
  pendingFixes.delete(fixKey(itemId, taskId));
}

/** The fix task was opened, but linking it to the plan failed; it exists and can be linked again. */
export class FixLinkError extends Error {
  readonly created: CreatedFixTask;
  readonly linkError: unknown;

  constructor(created: CreatedFixTask, linkError: unknown) {
    super(linkError instanceof Error ? linkError.message : String(linkError ?? ""));
    this.name = "FixLinkError";
    this.created = created;
    this.linkError = linkError;
  }
}
