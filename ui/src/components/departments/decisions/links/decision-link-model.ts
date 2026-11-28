import type { AttentionItem, DecisionCenterItem, DecisionSubjectKind } from "@paperclipai/shared";
import type { CurrentBoardAccess } from "../../../../api/access";
import { attentionIsDecideNow, attentionIsNewToday } from "../../../../lib/attention";
import { answerModeOf, isGovernedConfirmation } from "../decision-card-model";
import { decisionDetailPath } from "../decision-list-model";

/**
 * Fork (UI tour B6): which pending decisions other pages send to the Karar
 * merkezi, and what their short rows say. The switch and the "company has
 * rooms" check live in `lib/fork-decisions.ts`; this file holds the pure rules.
 */

export { decisionDetailPath };

/**
 * A card of this kind or type, for a viewer allowed to answer it, as the
 * decision center sees it. Only `answerModeOf` reads it, so the center's own
 * rule stays the single source of truth for what it answers in place.
 */
function probeItem(subjectKind: DecisionSubjectKind, kind: string): DecisionCenterItem {
  return {
    routeId: null,
    subjectKind,
    subjectId: "",
    kind,
    status: "pending",
    issue: subjectKind === "interaction" ? { id: "task", identifier: null, title: "" } : null,
    title: null,
    summary: null,
    category: null,
    department: null,
    card: null,
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [],
    isMine: true,
    createdByAgent: null,
    createdAt: "",
    payload: {},
    viewerCanAnswer: true,
  };
}

/**
 * Whether the decision center answers this kind of question (or approval type)
 * inside its card. Approvals it sends to the approval page (a hire, a strategy,
 * a budget stop and other non-board types) and question kinds it sends to the
 * task keep their own buttons where they are.
 */
export function centerAnswersKind(subjectKind: DecisionSubjectKind, kind: string): boolean {
  const mode = answerModeOf(probeItem(subjectKind, kind));
  return mode === "buttons" || mode === "resolver";
}

/** The parts of a task question the rule reads. */
export interface QuestionLike {
  id: string;
  status: string;
  kind: string;
  addresseeAgentId?: string | null;
  /** The question's payload, when known: a governed confirmation is told apart by it. */
  payload?: unknown;
}

/**
 * A question that may belong to the decision center: still open, asked of a
 * person (one addressed to an agent is agent work), of a kind the center
 * answers in its card. The center list then says whether it was routed.
 * A governed confirmation (a gated tool call, a secret binding, a connection)
 * is created by its service and never routed, so it is no candidate: the apps
 * review queue and the task threads show Paperclip's card for it at once,
 * without reading the center's list.
 */
export function isCenterQuestionCandidate(question: QuestionLike | null | undefined): question is QuestionLike {
  const payload = question?.payload && typeof question.payload === "object" ? (question.payload as Record<string, unknown>) : {};
  return Boolean(
    question
      && question.status === "pending"
      && !question.addresseeAgentId
      && centerAnswersKind("interaction", question.kind)
      && !isGovernedConfirmation({ kind: question.kind, payload }),
  );
}

/**
 * Whether the center list may not know a task question yet, so it is read once
 * more before the card falls back to its own buttons: the list was read before
 * this browser first saw the question. Both times come from the browser's own
 * clock (milliseconds), so a browser clock that differs from the server's
 * changes nothing, and once a read after that moment is back the answer stays no.
 */
export function centerListMayMissQuestion(questionFirstSeenAt: number, listReadAt: number): boolean {
  return listReadAt < questionFirstSeenAt;
}

/** The parts of a task question the plan rule reads. */
export interface PlanTargetLike {
  kind: string;
  payload?: unknown;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** The plan revision a confirmation asks about, when it targets the task's plan document; null otherwise. */
export function planTargetOf(
  question: PlanTargetLike | null | undefined,
): { revisionId: string | null; revisionNumber: number | null } | null {
  if (!question || question.kind !== "request_confirmation") return null;
  const target = record(record(question.payload)?.target);
  if (target?.type !== "issue_document" || target.key !== "plan") return null;
  return {
    revisionId: typeof target.revisionId === "string" ? target.revisionId : null,
    revisionNumber: typeof target.revisionNumber === "number" ? target.revisionNumber : null,
  };
}

/**
 * The task's plan to show above a routed plan confirmation in the thread: only
 * when the question asks about the plan's latest revision, the rule Paperclip's
 * own thread uses for its preview.
 */
export function routedPlanDocument<T extends { latestRevisionId: string | null; latestRevisionNumber: number }>(
  question: PlanTargetLike | null | undefined,
  planDocument: T | null | undefined,
): T | null {
  const target = planTargetOf(question);
  if (!target || !planDocument) return null;
  const matches = planDocument.latestRevisionId
    ? target.revisionId === planDocument.latestRevisionId
    : target.revisionNumber === planDocument.latestRevisionNumber;
  return matches ? planDocument : null;
}

/**
 * The question's card in the decision center, when it was routed to a room.
 * Questions in a direct chat with an agent and questions asked of an agent are
 * never routed, so they stay answerable where they are.
 */
export function routedCenterItem(
  items: readonly DecisionCenterItem[] | null | undefined,
  interactionId: string,
): DecisionCenterItem | null {
  return (
    items?.find((item) => item.subjectKind === "interaction" && item.subjectId === interactionId && item.routeId !== null)
    ?? null
  );
}

/** Where a pending approval is answered while the rule is on. */
export type ApprovalAnswerPlace = "center" | "approval_page";

/**
 * Where a pending approval is answered while the rule is on: a board approval
 * in the Karar merkezi, every other type (a hire, a strategy, a budget stop) on
 * its own approval page, as the center's own rule says. Null when it is not
 * pending (sent back or answered): Paperclip shows it as before.
 */
export function approvalAnswerPlace(approval: { status: string; type: string } | null | undefined): ApprovalAnswerPlace | null {
  if (!approval || approval.status !== "pending") return null;
  return centerAnswersKind("approval", approval.type) ? "center" : "approval_page";
}

/** A pending approval of a type the decision center answers in its card (a board approval). */
export function approvalAnsweredInCenter(approval: { status: string; type: string } | null | undefined): boolean {
  return approvalAnswerPlace(approval) === "center";
}

/** The detail page of an approval in the decision center. */
export function approvalCenterPath(approvalId: string): string {
  return decisionDetailPath({ subjectKind: "approval", subjectId: approvalId });
}

/** The approval's own page (where a hire, a strategy or a budget stop is answered). */
export function approvalPagePath(approvalId: string): string {
  return `/approvals/${encodeURIComponent(approvalId)}`;
}

/** The detail page of a task question in the decision center. */
export function questionCenterPath(interactionId: string): string {
  return decisionDetailPath({ subjectKind: "interaction", subjectId: interactionId });
}

/** The decision center filtered to one room. */
export function roomCenterPath(roomKey: string): string {
  return `/decision-center?room=${encodeURIComponent(roomKey)}`;
}

/**
 * Items that leave the old Decisions page ("Sistem uyarıları"): every pending
 * approval, and every question the decision center answers in its card that is
 * not asked of an agent. Failed runs, recovery, join requests, budget alerts and
 * agents' own decisions stay.
 */
export function leavesForCenter(item: AttentionItem): boolean {
  if (item.sourceKind === "approval") return item.subject.status === "pending";
  if (item.sourceKind !== "issue_thread_interaction") return false;
  const kind = typeof item.subject.metadata?.kind === "string" ? item.subject.metadata.kind : "";
  return !item.resolverAudience?.addresseeAgentId && centerAnswersKind("interaction", kind);
}

/** The old Decisions page's items: all of them while the rule is off, the system alerts while it is on. */
export function systemAlertItems(items: AttentionItem[], active: boolean): AttentionItem[] {
  return active ? items.filter((item) => !leavesForCenter(item)) : items;
}

/** "Sistem uyarıları" (the old Decisions page), or one of its queues. */
export function systemAlertsQueuePath(queueKey: string | null): string {
  return queueKey ? `/decisions/queues/${encodeURIComponent(queueKey)}` : "/decisions";
}

/**
 * How many system alerts each queue holds, from the desk's full feed: open
 * items (not dismissed) that stay on "Sistem uyarıları", counted per queue key.
 */
export function systemAlertQueueCounts(items: readonly AttentionItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.dismissal?.isActive || leavesForCenter(item)) continue;
    for (const queue of item.queues ?? []) counts.set(queue.key, (counts.get(queue.key) ?? 0) + 1);
  }
  return counts;
}

/**
 * The queue chips of "Sistem uyarıları": each counts its system alerts, and a
 * queue whose every item moved to the Karar merkezi (the server still counts
 * them) is left out, unless it is the queue on screen. Without the feed
 * (`counts` null) every queue shows, with no count.
 */
export function systemAlertQueueChips<Q extends { key: string; itemCount: number }>(
  queues: readonly Q[],
  counts: ReadonlyMap<string, number> | null,
  activeQueueKey: string | null,
): Array<{ queue: Q; count: number | null }> {
  return queues
    .map((queue) => ({ queue, count: counts ? (counts.get(queue.key) ?? 0) : null }))
    .filter(({ queue, count }) => queue.key === activeQueueKey || count === null || count > 0 || queue.itemCount === 0);
}

/**
 * The "Sistem uyarıları" badge: system alerts that came up today or are due
 * today, counted like the server's desk badge over the items the sidebar has.
 */
export function systemAlertBadgeCount(items: readonly AttentionItem[], now: number): number {
  return items.filter(
    (item) => !leavesForCenter(item) && (attentionIsNewToday(item, now) || attentionIsDecideNow(item, now)),
  ).length;
}

/** Company owners and admins (and the local board, and instance admins); null while unknown. */
export function isOwnerOrAdmin(
  access: Pick<CurrentBoardAccess, "source" | "isInstanceAdmin" | "memberships"> | null | undefined,
  companyId: string | null | undefined,
): boolean | null {
  if (!access) return null;
  if (access.source === "local_implicit" || access.isInstanceAdmin) return true;
  const membership = access.memberships?.find((entry) => entry.companyId === companyId && entry.status === "active");
  return membership?.membershipRole === "owner" || membership?.membershipRole === "admin";
}

export interface DecisionTimeLeft {
  overdue: boolean;
  /** Whole minutes left; 0 once the deadline has passed. */
  minutes: number;
}

/** How long a card may still wait; null without a deadline. */
export function decisionTimeLeft(deadlineAt: string | null | undefined, now: Date): DecisionTimeLeft | null {
  if (!deadlineAt) return null;
  const deadline = Date.parse(deadlineAt);
  if (!Number.isFinite(deadline)) return null;
  const minutes = Math.floor((deadline - now.getTime()) / 60_000);
  return minutes <= 0 ? { overdue: true, minutes: 0 } : { overdue: false, minutes };
}

/** The names of the people who decide; empty when the card has none (the owner decides). */
export function deciderNames(item: Pick<DecisionCenterItem, "deciders">): string {
  return item.deciders
    .map((person) => person.name?.trim())
    .filter((name): name is string => Boolean(name))
    .join(", ");
}
