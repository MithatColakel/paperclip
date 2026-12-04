/**
 * Fork (design revisions, plan §7.14): a routed decision card the server
 * makes for a piece's version, so a designer posts a revision in one call
 * (`POST /creative-items/:id/versions` with `decisionCard`).
 *
 * `createRoutedDecisionCard` mirrors the fork block of
 * `POST /issues/:id/interactions` (routes/issues.ts): the question is created
 * through the interaction service with the agent's run as its source run and
 * the caller's identity context, asked of people only (`human_only`), logged
 * as `issue.thread_interaction_created`, recorded for its deciders
 * (`decisionRoutingService.record`) and logged as `decision.routed`. Both
 * paths must stay equivalent; departments-design-revisions.test.ts checks
 * this one, departments-decision-routing.test.ts the route's.
 */
import { and, eq, ne } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { creativeItems, creativeVersions, issueThreadInteractions } from "@paperclipai/db";
import type { CreateCreativeVersion, DecisionCard, DecisionCategory } from "@paperclipai/shared";
import { DECISION_CARD_LIMITS, designProposalIntentOf } from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../activity-log.js";
import { issueThreadInteractionService } from "../issue-thread-interactions.js";
import { creativeService, type CreativeTaskRef } from "./creative.js";
import { decisionRoutingService, type PreparedDecisionRoute } from "./decision-routing.js";
import { designCardPayload } from "./design-fix.js";

type CreativeRow = typeof creativeItems.$inferSelect;
type VersionRow = typeof creativeVersions.$inferSelect;

/** The longest title a question may have (createIssueThreadInteractionSchema). */
const INTERACTION_TITLE_MAX = 240;

/** Who asks: a person, or an agent with its run (the question's source run) and identity context. */
export interface DecisionCardActor {
  actorType: "user" | "agent";
  /** The user id or the agent id, as the activity log names the actor. */
  actorId: string;
  userId: string | null;
  agentId: string | null;
  runId: string | null;
  identityContextId: string | null;
  agentApiKeyId?: string | null;
}

export interface RoutedDecisionCardInput {
  issue: { id: string; companyId: string };
  actor: DecisionCardActor;
  kind: "request_confirmation";
  title: string;
  payload: {
    version: 1;
    prompt: string;
    acceptLabel: string;
    rejectLabel: string;
    // Fork (design fix): a design version card is rejected with a reason.
    rejectRequiresReason?: boolean;
    rejectReasonLabel?: string;
  };
  continuationPolicy: "wake_assignee";
  idempotencyKey: string;
  route: PreparedDecisionRoute;
}

/** Creates a routed request_confirmation the way the interactions route does for a board question. */
export async function createRoutedDecisionCard(db: Db, input: RoutedDecisionCardInput) {
  const { issue, actor, route } = input;
  const interaction = await issueThreadInteractionService(db).create(
    issue,
    {
      kind: input.kind,
      title: input.title.length > INTERACTION_TITLE_MAX ? `${input.title.slice(0, INTERACTION_TITLE_MAX - 1)}…` : input.title,
      payload: input.payload,
      continuationPolicy: input.continuationPolicy,
      idempotencyKey: input.idempotencyKey,
      resolverPolicy: "human_only",
      sourceRunId: actor.actorType === "agent" ? actor.runId : null,
    },
    {
      identityContextId: actor.identityContextId,
      agentId: actor.agentId,
      userId: actor.actorType === "user" ? actor.userId : null,
    },
  );
  await logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId ?? null,
    action: "issue.thread_interaction_created",
    entityType: "issue",
    entityId: issue.id,
    details: {
      interactionId: interaction.id,
      interactionKind: interaction.kind,
      interactionStatus: interaction.status,
      continuationPolicy: interaction.continuationPolicy,
      addresseeAgentId: interaction.addresseeAgentId ?? null,
      addresseeUserId: interaction.addresseeUserId ?? null,
      requestedResolverPolicy: interaction.requestedResolverPolicy,
      effectiveResolverPolicy: interaction.effectiveResolverPolicy,
      resolverPolicyProvenance: interaction.resolverPolicyProvenance,
      effectiveResolverPolicySource: interaction.effectiveResolverPolicySource,
    },
  });
  const routeRow = await decisionRoutingService(db).record({
    companyId: issue.companyId,
    subjectKind: "interaction",
    subjectId: interaction.id,
    issueId: issue.id,
    prepared: route,
  });
  await logActivity(db, {
    companyId: issue.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    action: "decision.routed",
    entityType: "issue",
    entityId: issue.id,
    details: {
      interactionId: interaction.id,
      routeId: routeRow?.id ?? null,
      departmentId: route.departmentId,
      category: route.category,
      deciderUserIds: route.deciderUserIds,
      source: route.source,
    },
  });
  return { interaction, routeRow };
}

/** The card's pictures: the version's picture first, then the others the agent listed, at most six. */
export function versionCardMedia(
  attachmentId: string,
  media: DecisionCard["media"],
): NonNullable<DecisionCard["media"]> {
  const list = [{ attachmentId, caption: null as string | null | undefined }, ...(media ?? [])];
  const seen = new Set<string>();
  return list
    .filter((entry) => {
      if (seen.has(entry.attachmentId)) return false;
      seen.add(entry.attachmentId);
      return true;
    })
    .slice(0, DECISION_CARD_LIMITS.mediaMax)
    .map((entry) => ({ attachmentId: entry.attachmentId, ...(entry.caption ? { caption: entry.caption } : {}) }));
}

/**
 * The one-call revision: checks the card first (`enforceCard`), stores the
 * version, makes its routed card (`idempotencyKey` `creative-version:<id>`)
 * and links them. When the card cannot be made, the version is removed again
 * and the error returned. Then the piece's older version cards that still
 * wait are withdrawn through the interaction service: one revision waits for
 * a decision at a time. (Upstream already expires an agent's own older card;
 * this also closes a person's, or another agent's.)
 */
export async function postVersionWithCard(
  db: Db,
  input: {
    piece: CreativeRow;
    task: CreativeTaskRef;
    body: CreateCreativeVersion & { attachmentId: string; decisionCard: DecisionCard };
    category: DecisionCategory;
    actor: DecisionCardActor;
  },
): Promise<{ version: VersionRow; withdrawnInteractionIds: string[] }> {
  const { piece, task, body, actor } = input;
  const creative = creativeService(db);
  // Fork (creative sets): a set's card shows its first pictures unless the agent picked others.
  const setMedia = body.media?.slice(1).map((entry) => ({ attachmentId: entry.attachmentId, caption: entry.caption ?? null }));
  const card: DecisionCard = {
    ...body.decisionCard,
    media: versionCardMedia(body.attachmentId, body.decisionCard.media ?? setMedia),
  };
  // Fork (design fix): a design card says "Düzelt" for a fix, "Reddet" otherwise, and needs a reason to be rejected.
  const payload = piece.kind === "design"
    ? designCardPayload(card.question, designProposalIntentOf(piece.brief))
    : { version: 1 as const, prompt: card.question, acceptLabel: "Onayla", rejectLabel: "Düzelt" };
  const route = await decisionRoutingService(db).prepare({
    companyId: piece.companyId,
    subjectKind: "interaction",
    kind: "request_confirmation",
    payload,
    issueId: task.id,
    category: input.category,
    card,
    urgency: body.decisionUrgency ?? null,
    enforceCard: true,
  });
  if (!route) {
    throw unprocessable("Bu şirkette odalar kurulu değil; karar kartı yönlendirilemez.", { code: "decision_routing_off" });
  }
  const version = await creative.addVersion(
    piece,
    { attachmentId: body.attachmentId, media: body.media, stage: body.stage, note: body.note ?? null },
    { userId: actor.userId, agentId: actor.agentId },
  );
  let interactionId: string;
  try {
    const { interaction } = await createRoutedDecisionCard(db, {
      issue: { id: task.id, companyId: task.companyId },
      actor,
      kind: "request_confirmation",
      title: `${task.title} v${version.versionNumber}`,
      payload,
      continuationPolicy: "wake_assignee",
      idempotencyKey: `creative-version:${version.id}`,
      route,
    });
    interactionId = interaction.id;
  } catch (error) {
    // No version without its card: take it back (and the stage it brought) and return the error.
    await db.delete(creativeVersions).where(eq(creativeVersions.id, version.id));
    if (body.stage && body.stage !== piece.stage) {
      await db.update(creativeItems).set({ stage: piece.stage, updatedAt: new Date() }).where(eq(creativeItems.id, piece.id));
    }
    throw error;
  }
  const [linked] = await db
    .update(creativeVersions)
    .set({ decisionInteractionId: interactionId })
    .where(eq(creativeVersions.id, version.id))
    .returning();
  const withdrawnInteractionIds = await withdrawPendingVersionCards(db, {
    piece,
    task,
    actor,
    keepInteractionId: interactionId,
    reason: "Yeni revizyon geldi.",
    source: "design_revision",
  });
  return { version: linked ?? { ...version, decisionInteractionId: interactionId }, withdrawnInteractionIds };
}

/**
 * Withdraws the piece's version cards that still wait (all but
 * `keepInteractionId`): a newer revision replaces them, or the piece closed
 * (stopped, finished, cancelled), so no decider approves a design nobody
 * works on any more. Each is logged as `issue.thread_interaction_withdrawn`;
 * failures are logged, never thrown.
 */
export async function withdrawPendingVersionCards(
  db: Db,
  input: {
    piece: { id: string };
    task: { id: string; companyId: string };
    actor: Pick<DecisionCardActor, "actorType" | "actorId" | "userId" | "agentId" | "runId">;
    keepInteractionId?: string | null;
    reason: string;
    source: "design_revision" | "creative_item_closed" | "design_screen";
  },
): Promise<string[]> {
  const pending = await db
    .select({ id: issueThreadInteractions.id })
    .from(creativeVersions)
    .innerJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
    .where(
      and(
        eq(creativeVersions.creativeItemId, input.piece.id),
        eq(issueThreadInteractions.issueId, input.task.id),
        eq(issueThreadInteractions.status, "pending"),
        input.keepInteractionId ? ne(issueThreadInteractions.id, input.keepInteractionId) : undefined,
      ),
    );
  const withdrawn: string[] = [];
  const service = issueThreadInteractionService(db);
  for (const { id } of pending) {
    try {
      const interaction = await service.withdrawInteraction(
        { id: input.task.id, companyId: input.task.companyId },
        id,
        { reason: input.reason },
        { agentId: input.actor.agentId, runId: input.actor.runId, userId: input.actor.userId },
      );
      withdrawn.push(interaction.id);
      await logActivity(db, {
        companyId: input.task.companyId,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        agentId: input.actor.agentId,
        runId: input.actor.runId,
        action: "issue.thread_interaction_withdrawn",
        entityType: "issue",
        entityId: input.task.id,
        details: {
          interactionId: interaction.id,
          interactionKind: interaction.kind,
          interactionStatus: interaction.status,
          reason: input.reason,
          source: input.source,
        },
      });
    } catch (err) {
      logger.warn({ err, interactionId: id, issueId: input.task.id }, "failed to withdraw a version card");
    }
  }
  return withdrawn;
}
