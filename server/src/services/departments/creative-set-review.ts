/**
 * Fork (creative sets, owner 2026-12-04): when a set version's card is
 * rejected or sent back for changes, the deciders' look at each picture
 * (`fix`, `ok`, not looked at) and their notes on the pictures go to the
 * designer as one comment on the piece's task, written as the decider. The
 * card's own `wake_assignee` continuation wakes the designer; this comment is
 * what it reads. Inert for a version that is not a set. Errors are logged,
 * never thrown.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { creativeItems, creativeVersions, issueThreadInteractions, issues } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../activity-log.js";
import { issueService } from "../issues.js";
import { setReviewComment, setReviewPictures } from "./creative-sets.js";
import type { DecisionOutcomeActor } from "./decision-outcome.js";

const REJECTED_OUTCOMES: ReadonlySet<string> = new Set(["rejected", "changes_requested"]);

function readReason(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const reason = (result as Record<string, unknown>).reason;
  return typeof reason === "string" && reason.trim() ? reason.trim() : null;
}

export async function onSetVersionRejected(
  db: Db,
  input: { interactionId: string; outcome: string; actor: DecisionOutcomeActor },
): Promise<void> {
  if (!REJECTED_OUTCOMES.has(input.outcome)) return;
  try {
    const [version] = await db
      .select({ id: creativeVersions.id, versionNumber: creativeVersions.versionNumber, creativeItemId: creativeVersions.creativeItemId })
      .from(creativeVersions)
      .where(eq(creativeVersions.decisionInteractionId, input.interactionId));
    if (!version) return;
    const pictures = await setReviewPictures(db, version.id);
    if (pictures.length === 0) return;
    const [piece] = await db.select().from(creativeItems).where(eq(creativeItems.id, version.creativeItemId));
    if (!piece) return;
    const author = input.actor.actorType === "user"
      ? { userId: input.actor.actorId }
      : input.actor.actorType === "agent" && input.actor.agentId
        ? { agentId: input.actor.agentId, runId: input.actor.runId ?? null }
        : null;
    if (!author) return;
    const [card] = await db
      .select({ result: issueThreadInteractions.result })
      .from(issueThreadInteractions)
      .where(and(eq(issueThreadInteractions.id, input.interactionId), eq(issueThreadInteractions.companyId, piece.companyId)));
    const body = setReviewComment({
      versionNumber: version.versionNumber,
      outcome: input.outcome,
      reason: readReason(card?.result),
      pictures,
    });
    const comment = await issueService(db).addComment(piece.issueId, body, author);
    const [task] = await db
      .select({ identifier: issues.identifier, title: issues.title })
      .from(issues)
      .where(and(eq(issues.id, piece.issueId), eq(issues.companyId, piece.companyId)));
    await logActivity(db, {
      companyId: piece.companyId,
      actorType: input.actor.actorType,
      actorId: input.actor.actorId,
      agentId: input.actor.agentId ?? null,
      runId: input.actor.runId ?? null,
      action: "issue.comment_added",
      entityType: "issue",
      entityId: piece.issueId,
      details: {
        commentId: comment.id,
        bodySnippet: comment.body.slice(0, 120),
        identifier: task?.identifier ?? null,
        issueTitle: task?.title ?? null,
        source: "creative_set_review",
        creativeItemId: piece.id,
        versionId: version.id,
        interactionId: input.interactionId,
        outcome: input.outcome,
        fixCount: pictures.filter((picture) => picture.verdict === "fix").length,
      },
    });
  } catch (err) {
    logger.warn({ err, interactionId: input.interactionId }, "failed to post a set version's picture review");
  }
}
