/**
 * Fork (design fix, owner 2026-12-03; plan doc/plans/2026-12-03-tasarim-duzeltme-kurali.md):
 * a screen chat message opens a proposal that is a fix (`brief.intent: "fix"`,
 * the default: bring the screen back to its intended design) or a design
 * change (`"change"`). A proposal from before intents has none and keeps the
 * old rules (as a change), except the reason rule, which holds for every
 * design version card.
 *
 * - Every design version card needs a reason to be rejected: the card says so
 *   (`designCardPayload`), the Decision Center forces it for cards made before
 *   the flag (`designVersionCards`), and the reject route refuses a blank
 *   reason with 422 `design_reject_reason_required` before upstream's own check
 *   (`assertDesignCardRejectReason`).
 * - A rejected fix (plain "no" or "change it") stays open: the piece stays in
 *   (or goes back to) `revision` and the reason is posted on the proposal task
 *   as the decider's comment (`onDesignFixRejected`). The reject route's
 *   `wake_assignee` continuation already wakes the designer with the reason, so
 *   no second wake is queued for such a card.
 * - An agent may not close an open fix that has a version: neither the piece
 *   (`assertAgentMayCloseDesignPiece`, the creative routes' stage rule) nor its
 *   task (`assertDesignFixTaskClosable`, PATCH /issues/:id and a review comment
 *   that closes it): 403 `design_fix_open`. People (owners, admins, deciders)
 *   still may; a fix with no version yet (a question) may still be closed by
 *   its agent; a task whose newest card was just approved may be closed (the
 *   approval's own continuation can run before the approval hook moves the
 *   piece on).
 * - An approved fix becomes the screen's current picture and label; the
 *   picture it replaced is kept on the piece (`brief.replacedBaseline`) so it
 *   stays in the screen's history (`applyApprovedFix`).
 *
 * The task-close guard and the reject pre-check read nothing unless they can
 * apply (an agent closing a task; a blank reason), and pass silently when the
 * rows they read do not look real or cannot be read (upstream route tests use
 * generic database doubles).
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  creativeItems,
  creativeVersions,
  decisionRoutes,
  designScreens,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import {
  CREATIVE_CLOSED_STAGES,
  DESIGN_OPEN_PROPOSAL_STAGES,
  designProposalIntentOf,
  type DesignProposalIntent,
  type DesignReplacedBaseline,
} from "@paperclipai/shared";
import { forbidden, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../activity-log.js";
import type { IssueAssignmentWakeupDeps } from "../issue-assignment-wakeup.js";
import { issueService } from "../issues.js";
import { isApprovedDesignStage, revisionLabel, versionVerdict } from "./creative-extras.js";
import type { DecisionOutcomeActor } from "./decision-outcome.js";
import { wakeAssigneeForTaskComment, type PieceCommentHeartbeat } from "./piece-comments.js";

type CreativeRow = typeof creativeItems.$inferSelect;

/** 403: an agent closing an open fix (the piece or its task). */
export const DESIGN_FIX_OPEN_CODE = "design_fix_open";
/** 422: a design version card rejected without a reason. */
export const DESIGN_REJECT_REASON_REQUIRED_CODE = "design_reject_reason_required";
/** What the reason box of a design card asks (fixed Turkish, as the card's labels). */
export const DESIGN_REJECT_REASON_LABEL = "Neden? Tasarımcı bir sonraki sürümü buna göre hazırlar.";

const OPEN_STAGES: ReadonlySet<string> = new Set(DESIGN_OPEN_PROPOSAL_STAGES);
const CLOSED_STAGES: ReadonlySet<string> = new Set(CREATIVE_CLOSED_STAGES);
const CLOSED_TASK_STATUSES: ReadonlySet<string> = new Set(["done", "cancelled"]);
const REJECTED_OUTCOMES: ReadonlySet<string> = new Set(["rejected", "changes_requested"]);

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readText(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function activityActor(actor: DecisionOutcomeActor) {
  return { actorType: actor.actorType, actorId: actor.actorId, agentId: actor.agentId ?? null, runId: actor.runId ?? null };
}

function designFixOpen(pieceId: string) {
  return forbidden(
    "This design fix is still open. Post the next revision from the decider's reason (POST /api/creative-items/:id/versions " +
      "with a decision card); do not cancel the fix or close its task. Only a person (an owner, an admin or a decider) can cancel a fix.",
    { code: DESIGN_FIX_OPEN_CODE, params: { creativeItemId: pieceId } },
  );
}

/**
 * The payload of a design version card: the reject button says "Düzelt" for a
 * fix and "Reddet" for a change or a proposal from before intents; rejecting
 * always needs a reason.
 */
export function designCardPayload(prompt: string, intent: DesignProposalIntent | null) {
  return {
    version: 1 as const,
    prompt,
    acceptLabel: "Onayla",
    rejectLabel: intent === "fix" ? "Düzelt" : "Reddet",
    rejectRequiresReason: true as const,
    rejectReasonLabel: DESIGN_REJECT_REASON_LABEL,
  };
}

/**
 * The cards among `interactionIds` that decide a version of a design piece of
 * the company, with the piece's intent (null before intents).
 */
export async function designVersionCards(
  db: Db,
  companyId: string,
  interactionIds: readonly string[],
): Promise<Map<string, { intent: DesignProposalIntent | null }>> {
  const ids = Array.from(new Set(interactionIds));
  const cards = new Map<string, { intent: DesignProposalIntent | null }>();
  if (ids.length === 0) return cards;
  const rows = await db
    .select({ interactionId: creativeVersions.decisionInteractionId, kind: creativeItems.kind, companyId: creativeItems.companyId, brief: creativeItems.brief })
    .from(creativeVersions)
    .innerJoin(creativeItems, eq(creativeItems.id, creativeVersions.creativeItemId))
    .where(
      and(
        inArray(creativeVersions.decisionInteractionId, ids),
        eq(creativeVersions.companyId, companyId),
        eq(creativeItems.companyId, companyId),
        eq(creativeItems.kind, "design"),
      ),
    );
  for (const row of rows) {
    // Only a real row counts (a generic test double row has no ids).
    if (!row?.interactionId || row.kind !== "design" || row.companyId !== companyId) continue;
    cards.set(row.interactionId, { intent: designProposalIntentOf(row.brief) });
  }
  return cards;
}

/**
 * POST /issues/:id/interactions/:interactionId/reject: a design version card
 * is rejected with a reason (422 `design_reject_reason_required`). It covers
 * cards made before the payload carried `rejectRequiresReason`. Reads nothing
 * when a reason is given; inert for every other card.
 */
export async function assertDesignCardRejectReason(
  db: Db,
  issue: { id: string; companyId: string },
  interactionId: string,
  body: unknown,
): Promise<void> {
  if (readText(readRecord(body), "reason")) return;
  let designCard = false;
  try {
    designCard = (await designVersionCards(db, issue.companyId, [interactionId])).has(interactionId);
  } catch (err) {
    logger.warn({ err, interactionId }, "failed to check whether a rejected card is a design card");
    return;
  }
  if (!designCard) return;
  throw unprocessable("A design card needs a short reason to be rejected: the designer makes the next revision from it.", {
    code: DESIGN_REJECT_REASON_REQUIRED_CODE,
    params: { interactionId },
  });
}

async function hasVersion(db: Db, pieceId: string): Promise<boolean> {
  const rows = await db
    .select({ id: creativeVersions.id, creativeItemId: creativeVersions.creativeItemId })
    .from(creativeVersions)
    .where(eq(creativeVersions.creativeItemId, pieceId))
    .limit(1);
  return rows.some((row) => row?.creativeItemId === pieceId);
}

/** True for an open fix: a design piece with intent `fix` in an open stage (brief to revision). */
function isOpenFix(piece: { kind: string; stage?: string | null; brief?: unknown }): boolean {
  return piece.kind === "design"
    && Boolean(piece.stage && OPEN_STAGES.has(piece.stage))
    && designProposalIntentOf(piece.brief) === "fix";
}

/**
 * The creative routes' stage rule (routes/departments.ts `assertMayMoveToStage`):
 * an agent may not move an open fix that has a version (or gets one in the same
 * call, `addsVersion`) into a closed stage (403 `design_fix_open`).
 */
export async function assertAgentMayCloseDesignPiece(
  db: Db,
  actorType: string,
  piece: { id?: string; kind: string; stage?: string | null; brief?: unknown },
  stage: string | null | undefined,
  options: { addsVersion?: boolean } = {},
): Promise<void> {
  if (actorType !== "agent" || !stage || !CLOSED_STAGES.has(stage) || !piece.id || !isOpenFix(piece)) return;
  if (!options.addsVersion && !(await hasVersion(db, piece.id))) return;
  throw designFixOpen(piece.id);
}

/** The verdict of a piece's newest version, or null when it has none. */
async function newestVersionVerdict(db: Db, pieceId: string) {
  const [newest] = await db
    .select({
      creativeItemId: creativeVersions.creativeItemId,
      decisionInteractionId: creativeVersions.decisionInteractionId,
      interactionKind: issueThreadInteractions.kind,
      interactionStatus: issueThreadInteractions.status,
      interactionResult: issueThreadInteractions.result,
      routeOutcome: decisionRoutes.outcome,
    })
    .from(creativeVersions)
    .leftJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
    .leftJoin(
      decisionRoutes,
      and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, creativeVersions.decisionInteractionId)),
    )
    .where(eq(creativeVersions.creativeItemId, pieceId))
    .orderBy(desc(creativeVersions.versionNumber))
    .limit(1);
  return newest?.creativeItemId === pieceId ? versionVerdict(newest) : null;
}

/**
 * PATCH /issues/:id (and a review comment that closes the task): an agent may
 * not set a proposal task `done` or `cancelled` while its piece is an open fix
 * with a version, unless that version's card was just approved (403
 * `design_fix_open`). Persons are not affected; inert for every other task,
 * status and actor.
 */
export async function assertDesignFixTaskClosable(
  db: Db,
  actor: { type?: string } | null | undefined,
  issue: { id: string; companyId: string; status: string },
  nextStatus: unknown,
): Promise<void> {
  if (actor?.type !== "agent") return;
  if (typeof nextStatus !== "string" || !CLOSED_TASK_STATUSES.has(nextStatus) || CLOSED_TASK_STATUSES.has(issue.status)) return;
  let openFixId: string | null = null;
  try {
    const rows = await db
      .select({ id: creativeItems.id, issueId: creativeItems.issueId, companyId: creativeItems.companyId, kind: creativeItems.kind, stage: creativeItems.stage, brief: creativeItems.brief })
      .from(creativeItems)
      .where(and(eq(creativeItems.issueId, issue.id), eq(creativeItems.companyId, issue.companyId)))
      .limit(1);
    const piece = rows.find((row) => row?.issueId === issue.id && row.companyId === issue.companyId);
    if (!piece || !isOpenFix(piece)) return;
    const verdict = await newestVersionVerdict(db, piece.id);
    if (verdict === null || verdict === "approved") return;
    openFixId = piece.id;
  } catch (err) {
    logger.warn({ err, issueId: issue.id }, "failed to check a task against an open design fix");
    return;
  }
  if (openFixId) throw designFixOpen(openFixId);
}

/** The version a card decides and its piece; null for every other card. */
async function versionOfCard(db: Db, interactionId: string) {
  const version = await db
    .select({
      id: creativeVersions.id,
      creativeItemId: creativeVersions.creativeItemId,
      versionNumber: creativeVersions.versionNumber,
      attachmentId: creativeVersions.attachmentId,
      decisionInteractionId: creativeVersions.decisionInteractionId,
    })
    .from(creativeVersions)
    .where(eq(creativeVersions.decisionInteractionId, interactionId))
    .then((rows) => rows.find((row) => row?.decisionInteractionId === interactionId) ?? null);
  if (!version) return null;
  const piece = await db.select().from(creativeItems).where(eq(creativeItems.id, version.creativeItemId)).then((rows) => rows[0] ?? null);
  return piece && piece.id === version.creativeItemId ? { version, piece } : null;
}

/** The task comment that carries a rejected fix's reason to the designer (fixed Turkish). */
export function rejectedFixComment(input: { outcome: string; versionNumber: number; reason: string }): string {
  const what = input.outcome === "changes_requested" ? "değişiklik istendi" : "reddedildi";
  return [
    `Düzeltme v${input.versionNumber} ${what}. Gerekçe: ${input.reason}`,
    "",
    "Bir sonraki revizyonu bu gerekçeye göre hazırla ve karar kartıyla gönder. Düzeltmeyi iptal etme, görevi kapatma; " +
      "gerekçe açık değilse ekran sohbetinde sor.",
  ].join("\n");
}

/**
 * A fix whose card was rejected or sent back for changes (called by
 * design-approval.ts `onDecisionRecorded`): unless the piece is closed, it
 * stays in (or goes back to) `revision` (`creative_item.updated`), and the
 * decider's reason is posted on the proposal task as their comment
 * (`issue.comment_added`, source `design_fix_rejected`). The designer is woken
 * by the card's `wake_assignee` continuation; only a card with another policy
 * gets the comment wake. A change, or a proposal from before intents, gets
 * nothing here. Errors are logged, never thrown.
 */
export async function onDesignFixRejected(
  db: Db,
  input: { interactionId: string; outcome: string; actor: DecisionOutcomeActor },
  deps: { heartbeat: IssueAssignmentWakeupDeps | null },
): Promise<void> {
  if (!REJECTED_OUTCOMES.has(input.outcome)) return;
  try {
    const found = await versionOfCard(db, input.interactionId);
    if (!found) return;
    const { version, piece } = found;
    if (piece.kind !== "design" || designProposalIntentOf(piece.brief) !== "fix" || CLOSED_STAGES.has(piece.stage)) return;
    const actor = activityActor(input.actor);
    if (piece.stage !== "revision" && !isApprovedDesignStage(piece.stage)) {
      const [moved] = await db
        .update(creativeItems)
        .set({ stage: "revision", updatedAt: new Date() })
        .where(and(eq(creativeItems.id, piece.id), eq(creativeItems.stage, piece.stage)))
        .returning({ id: creativeItems.id });
      if (moved) {
        await logActivity(db, {
          companyId: piece.companyId,
          ...actor,
          action: "creative_item.updated",
          entityType: "issue",
          entityId: piece.issueId,
          details: { creativeItemId: piece.id, stage: "revision", previousStage: piece.stage, versionId: version.id, source: "design_fix_rejected" },
        });
      }
    }

    const [card] = await db
      .select({ result: issueThreadInteractions.result, continuationPolicy: issueThreadInteractions.continuationPolicy })
      .from(issueThreadInteractions)
      .where(and(eq(issueThreadInteractions.id, input.interactionId), eq(issueThreadInteractions.companyId, piece.companyId)));
    const reason = readText(readRecord(card?.result), "reason");
    const author = input.actor.actorType === "user"
      ? { userId: input.actor.actorId }
      : input.actor.actorType === "agent" && input.actor.agentId
        ? { agentId: input.actor.agentId, runId: input.actor.runId ?? null }
        : null;
    if (!reason || !author) return;
    const [task] = await db
      .select({ identifier: issues.identifier, title: issues.title })
      .from(issues)
      .where(and(eq(issues.id, piece.issueId), eq(issues.companyId, piece.companyId)));
    const comment = await issueService(db).addComment(
      piece.issueId,
      rejectedFixComment({ outcome: input.outcome, versionNumber: version.versionNumber, reason }),
      author,
    );
    await logActivity(db, {
      companyId: piece.companyId,
      ...actor,
      action: "issue.comment_added",
      entityType: "issue",
      entityId: piece.issueId,
      details: {
        commentId: comment.id,
        bodySnippet: comment.body.slice(0, 120),
        identifier: task?.identifier ?? null,
        issueTitle: task?.title ?? null,
        source: "design_fix_rejected",
        creativeItemId: piece.id,
        versionId: version.id,
        interactionId: input.interactionId,
        outcome: input.outcome,
      },
    });
    // The card's own continuation woke the designer with the reason; a card without it needs the comment wake.
    if (card?.continuationPolicy !== "wake_assignee" && deps.heartbeat) {
      // The app's heartbeat (departmentRoutes registers heartbeatService's) takes the comment wake's options.
      await wakeAssigneeForTaskComment(db, deps.heartbeat as unknown as PieceCommentHeartbeat, {
        issueId: piece.issueId,
        comment,
        actor: { actorType: input.actor.actorType, actorId: input.actor.actorId },
      });
    }
  } catch (err) {
    logger.warn({ err, interactionId: input.interactionId }, "failed to keep a rejected design fix open");
  }
}

/**
 * An approved fix with a screen and a picture (called by design-approval.ts
 * before the build task opens): in one transaction, with the screen row
 * locked, the screen's current picture, label and last proposal become the
 * approved version's. The picture it replaces is kept on the piece
 * (`brief.replacedBaseline`) when it is not itself a version of the screen
 * (those stay listed anyway). Logs `design_screen.updated` (source
 * `design_fix_approved`). A change, a closed piece or a version without a
 * picture changes nothing. Errors are logged, never thrown.
 */
export async function applyApprovedFix(
  db: Db,
  input: { piece: CreativeRow; versionId: string; actor: DecisionOutcomeActor },
): Promise<void> {
  const { piece } = input;
  const screenId = piece.designScreenId;
  if (piece.kind !== "design" || !screenId || designProposalIntentOf(piece.brief) !== "fix" || CLOSED_STAGES.has(piece.stage)) return;
  try {
    const [version] = await db
      .select({ id: creativeVersions.id, versionNumber: creativeVersions.versionNumber, attachmentId: creativeVersions.attachmentId })
      .from(creativeVersions)
      .where(and(eq(creativeVersions.id, input.versionId), eq(creativeVersions.creativeItemId, piece.id)));
    const attachmentId = version?.attachmentId;
    if (!version || !attachmentId) return;
    const changed = await db.transaction(async (tx) => {
      const [screen] = await tx
        .select()
        .from(designScreens)
        .where(and(eq(designScreens.id, screenId), eq(designScreens.companyId, piece.companyId)))
        .for("update");
      if (!screen) return null;
      // The piece's brief is read under its row lock, so a brief update cannot drop what is written here.
      const [locked] = await tx
        .select({ brief: creativeItems.brief, stage: creativeItems.stage })
        .from(creativeItems)
        .where(eq(creativeItems.id, piece.id))
        .for("update");
      if (!locked || CLOSED_STAGES.has(locked.stage)) return null;
      // Ordinals as the screen's history counts them (creative-extras.ts designScreenStates).
      const proposals = await tx
        .select({ id: creativeItems.id })
        .from(creativeItems)
        .where(and(eq(creativeItems.designScreenId, screen.id), eq(creativeItems.companyId, piece.companyId), eq(creativeItems.kind, "design")))
        .orderBy(asc(creativeItems.createdAt), asc(creativeItems.id));
      const ordinal = proposals.findIndex((proposal) => proposal.id === piece.id) + 1;
      const label = revisionLabel(Math.max(ordinal, 1), version.versionNumber);
      let replaced: DesignReplacedBaseline | null = null;
      const brief = readRecord(locked.brief);
      if (screen.currentAttachmentId && screen.currentAttachmentId !== attachmentId && !brief.replacedBaseline) {
        const [asVersion] = await tx
          .select({ id: creativeVersions.id })
          .from(creativeVersions)
          .innerJoin(creativeItems, eq(creativeItems.id, creativeVersions.creativeItemId))
          .where(and(eq(creativeVersions.attachmentId, screen.currentAttachmentId), eq(creativeItems.designScreenId, screen.id)))
          .limit(1);
        if (!asVersion) {
          replaced = {
            attachmentId: screen.currentAttachmentId,
            versionLabel: screen.currentVersionLabel ?? null,
            replacedAt: new Date().toISOString(),
          };
          await tx
            .update(creativeItems)
            .set({ brief: sql`coalesce(${creativeItems.brief}, '{}'::jsonb) || ${JSON.stringify({ replacedBaseline: replaced })}::jsonb`, updatedAt: new Date() })
            .where(eq(creativeItems.id, piece.id));
        }
      }
      if (screen.currentAttachmentId === attachmentId && screen.currentVersionLabel === label && screen.lastProposalItemId === piece.id) {
        return null;
      }
      await tx
        .update(designScreens)
        .set({ currentAttachmentId: attachmentId, currentVersionLabel: label, lastProposalItemId: piece.id, updatedAt: new Date() })
        .where(eq(designScreens.id, screen.id));
      return { screen, label, replaced };
    });
    if (!changed) return;
    await logActivity(db, {
      companyId: piece.companyId,
      ...activityActor(input.actor),
      action: "design_screen.updated",
      entityType: "project",
      entityId: changed.screen.projectId,
      details: {
        screenId: changed.screen.id,
        source: "design_fix_approved",
        creativeItemId: piece.id,
        versionId: version.id,
        previousAttachmentId: changed.screen.currentAttachmentId ?? null,
        previousVersionLabel: changed.screen.currentVersionLabel ?? null,
        currentAttachmentId: attachmentId,
        currentVersionLabel: changed.label,
        replacedBaselineKept: Boolean(changed.replaced),
      },
    });
  } catch (err) {
    logger.warn({ err, creativeItemId: piece.id, versionId: input.versionId }, "failed to make an approved design fix the screen's current picture");
  }
}
