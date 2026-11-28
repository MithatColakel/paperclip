/**
 * Fork (UI tour B6): closing a routed question without an answer.
 *
 * A question routed to a room is cancelled, skipped or (by a person) withdrawn
 * only by its deciders or an active company owner, the rule accept and reject
 * follow. `routes/issues.ts` calls `routedQuestionCloseDenial` in one line on
 * each of the three routes and hands a refusal to its own
 * `denyIssueThreadInteractionResolution` (403 `decision_department_mismatch`).
 * Doc: doc/departments.md ("Decisions only in the Decision Center").
 */
import type { Db } from "@paperclipai/db";
import { decisionRoutingService, type DecisionRouteDenial } from "./decision-routing.js";

/** The parts of the request's actor the rule reads. */
export interface DecisionCloseActor {
  type: string;
  source?: string | null;
  userId?: string | null;
}

/**
 * The refusal of closing this question, or null when the close may go on:
 * always for agents (Paperclip's own rules judge them) and for the local
 * board; for the person who asked it (`creatorUserId`, passed by withdraw
 * only); and without a route of this task and company, so a generic test
 * double row is no route and another task's route is never read out.
 */
export async function routedQuestionCloseDenial(
  db: Db,
  actor: DecisionCloseActor,
  issue: { id: string; companyId: string },
  interactionId: string,
  creatorUserId: string | null = null,
): Promise<DecisionRouteDenial | null> {
  if (actor.type !== "board" || actor.source === "local_implicit") return null;
  // The same id the issue routes record as the actor (`getActorInfo`).
  const userId = actor.userId ?? "board";
  if (creatorUserId && creatorUserId === userId) return null;
  const routing = decisionRoutingService(db);
  const route = await routing.getRoute("interaction", interactionId);
  if (!route || route.companyId !== issue.companyId || route.issueId !== issue.id) return null;
  return routing.checkResolution({
    companyId: issue.companyId,
    subjectKind: "interaction",
    subjectId: interactionId,
    actor: { type: "user", userId },
  });
}
