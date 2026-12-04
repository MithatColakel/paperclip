/**
 * Fork (design revisions, plan §7.3, §7.14): the one comment path of a
 * creative piece or design proposal, shared by `POST /creative-items/:id/comments`
 * and `POST /design-screens/:id/comments`.
 *
 * A comment is stored on the piece. When the caller asks for it (a person's
 * comment; the screen route also for an agent that is not the piece's
 * assignee, such as the PM relaying a request from a chat), it is copied to
 * the piece's task thread ("Tasarım sohbeti …" / "Kreatif sohbeti …") and
 * wakes the task's assignee by the rule of the task comment route.
 *
 * Contract C1 (chat-lane): the wake keeps `requestedByActorType` of the
 * author (`user` for a person), on the piece's own task. An agent's comment
 * is never marked as a person's.
 */
import type { Db } from "@paperclipai/db";
import type { creativeItems } from "@paperclipai/db";
import type { CreateCreativeComment } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import type { heartbeatService } from "../heartbeat.js";
import { shouldWakeAssigneeForIssueComment } from "../issue-comment-wakeup.js";
import { issueService } from "../issues.js";
import { creativeService, type CreativeTaskRef } from "./creative.js";
import { getMediaRow, mediaCopyLabel } from "./creative-sets.js";

type CreativeRow = typeof creativeItems.$inferSelect;

export type PieceCommentHeartbeat = Pick<ReturnType<typeof heartbeatService>, "wakeup">;

/** Who writes: a person (`userId`) or an agent (`agentId`, with its run when it has one). */
export interface PieceCommentAuthor {
  actorType: "user" | "agent";
  /** The user id or the agent id, as the activity log names the actor. */
  actorId: string;
  userId: string | null;
  agentId: string | null;
  runId: string | null;
}

/** Writes one activity row as the caller of the route. */
export type PieceCommentAudit = (
  companyId: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
) => Promise<void>;

/** The words a task copy starts with: neutral, so a question reads as a question too. */
export function pieceCommentPrefix(kind: string): string {
  return kind === "design" ? "Tasarım sohbeti" : "Kreatif sohbeti";
}

/** The task copy of a piece comment: "Tasarım sohbeti (v2; 12. saniye; görselde %40 / %60): …". */
export function pieceCommentCopy(input: {
  kind: string;
  body: string;
  versionLabel?: string | null;
  /** Fork (creative sets): the picture of a set the comment is about ("görsel 3 · he"). */
  mediaLabel?: string | null;
  mediaTimeSec?: number | null;
  pinX?: number | null;
  pinY?: number | null;
}): string {
  const where = [
    input.versionLabel || null,
    input.mediaLabel || null,
    input.mediaTimeSec !== undefined && input.mediaTimeSec !== null ? `${input.mediaTimeSec}. saniye` : null,
    input.pinX !== undefined && input.pinX !== null && input.pinY !== undefined && input.pinY !== null
      ? `görselde %${Math.round(input.pinX * 100)} / %${Math.round(input.pinY * 100)}`
      : null,
  ]
    .filter(Boolean)
    .join("; ");
  return `${pieceCommentPrefix(input.kind)}${where ? ` (${where})` : ""}: ${input.body}`;
}

/**
 * The assignee wake of the task comment route (routes/issues.ts, POST
 * /issues/:id/comments): reason `issue_commented`, the same payload and
 * context, and the same rule (no wake for a closed task or the agent's own
 * comment). It is read after the comment exists, so a task that was just
 * closed or handed over wakes nobody, or the new assignee. Returns whether a
 * wake was asked for.
 */
export async function wakeAssigneeForTaskComment(
  db: Db,
  heartbeat: PieceCommentHeartbeat,
  input: {
    issueId: string;
    comment: { id: string; createdByRunId?: string | null };
    actor: { actorType: "user" | "agent" | "system"; actorId: string };
  },
): Promise<boolean> {
  const task = await issueService(db).getById(input.issueId).catch((err) => {
    logger.warn({ err, issueId: input.issueId }, "failed to read the task for a creative comment wake");
    return null;
  });
  const assigneeId = task?.assigneeAgentId ?? null;
  if (!task || !assigneeId) return false;
  const shouldWake = shouldWakeAssigneeForIssueComment({
    selfComment: input.actor.actorType === "agent" && input.actor.actorId === assigneeId,
    resumeRequested: false,
    commentCreatedByRunId: input.comment.createdByRunId ?? null,
    issueAtCommentStart: task,
    reopened: false,
    currentStatus: task.status,
  });
  if (!shouldWake) return false;
  void heartbeat
    .wakeup(assigneeId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_commented",
      payload: { issueId: input.issueId, commentId: input.comment.id, mutation: "comment" },
      requestedByActorType: input.actor.actorType,
      requestedByActorId: input.actor.actorId,
      contextSnapshot: {
        issueId: input.issueId,
        taskId: input.issueId,
        commentId: input.comment.id,
        wakeCommentId: input.comment.id,
        source: "issue.comment",
        wakeReason: "issue_commented",
      },
    })
    .catch((err) => logger.warn({ err, issueId: input.issueId, agentId: assigneeId }, "failed to wake agent on issue comment"));
  return true;
}

/**
 * Stores a comment on a piece; with `copyToTask`, copies it to the task
 * thread (activity `issue.comment_added`) and wakes the task's assignee.
 * Always logs `creative_item.commented`. `versionLabel` names a version the
 * comment is about when it is not stored on the comment (a version of
 * another proposal of the same screen); else the stored version's "vN".
 */
export async function addPieceComment(
  db: Db,
  deps: { heartbeat: PieceCommentHeartbeat; audit: PieceCommentAudit },
  input: {
    piece: CreativeRow;
    task: CreativeTaskRef;
    comment: CreateCreativeComment;
    author: PieceCommentAuthor;
    copyToTask: boolean;
    versionLabel?: string | null;
    /** Where the comment was written: the piece page or a screen's chat. */
    source?: "creative_item" | "design_screen";
    screenId?: string | null;
  },
) {
  const creative = creativeService(db);
  const { piece, task, author } = input;
  const comment = await creative.addComment(piece, input.comment, { userId: author.userId, agentId: author.agentId });
  let taskCommentId: string | null = null;
  let woke = false;
  if (input.copyToTask) {
    const storedVersion = comment.versionId ? await creative.getVersion(comment.versionId) : null;
    const versionLabel = input.versionLabel ?? (storedVersion ? `v${storedVersion.versionNumber}` : null);
    const media = comment.mediaId ? await getMediaRow(db, comment.mediaId) : null;
    const copy = pieceCommentCopy({
      kind: piece.kind,
      body: input.comment.body,
      versionLabel,
      mediaLabel: media ? mediaCopyLabel(media) : null,
      mediaTimeSec: input.comment.mediaTimeSec ?? null,
      pinX: input.comment.pinX ?? null,
      pinY: input.comment.pinY ?? null,
    });
    const taskComment = await issueService(db).addComment(
      piece.issueId,
      copy,
      author.userId ? { userId: author.userId } : { agentId: author.agentId ?? undefined, runId: author.runId },
    );
    taskCommentId = taskComment.id;
    // The task's own log and live feed show the copy, like a comment written on the task.
    await deps.audit(piece.companyId, "issue.comment_added", "issue", piece.issueId, {
      commentId: taskComment.id,
      bodySnippet: taskComment.body.slice(0, 120),
      identifier: task.identifier,
      issueTitle: task.title,
      source: input.source ?? "creative_item",
      creativeItemId: piece.id,
      ...(input.screenId ? { screenId: input.screenId } : {}),
    });
    woke = await wakeAssigneeForTaskComment(db, deps.heartbeat, {
      issueId: piece.issueId,
      comment: taskComment,
      actor: { actorType: author.actorType, actorId: author.actorId },
    });
  }
  await deps.audit(piece.companyId, "creative_item.commented", "issue", piece.issueId, {
    creativeItemId: piece.id,
    commentId: comment.id,
    versionId: comment.versionId,
    mediaId: comment.mediaId ?? null,
    taskCommentId,
    ...(input.screenId ? { screenId: input.screenId } : {}),
  });
  return { comment, taskCommentId, woke };
}
