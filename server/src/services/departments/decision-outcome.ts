/**
 * Fork: how a routed decision ended (`decision_routes.outcome`): approved, a
 * plain "no" (rejected), "no, change it and ask again" (changes_requested),
 * answered, expired or cancelled.
 *
 * Approvals already store every ending in their own status, so their outcome
 * is read from it. An interaction stores a plain "no" and a request for
 * changes the same way (status `rejected`), so the person's choice arrives as
 * `decisionChangesRequested` on the reject request and the issues route hook
 * records it here once the answer is stored. Rows from before this column
 * (outcome NULL) are read from the subject's status, so no backfill is needed.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import type { Request, Response } from "express";
import { and, desc, eq, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { approvals, decisionRoutes, departments, issueThreadInteractions } from "@paperclipai/db";
import {
  DECISION_CATEGORIES,
  type DecisionCategory,
  type DecisionRouteOutcome,
  type DecisionSubjectKind,
  type IssueDecisionOutcome,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../activity-log.js";
import type { IssueAssignmentWakeupDeps } from "../issue-assignment-wakeup.js";

/** The decisions of one task an agent or person reads at most (newest first). */
export const ISSUE_DECISION_OUTCOMES_LIMIT = 100;

type DecisionRouteRow = typeof decisionRoutes.$inferSelect;

/** Upstream endings that close a question without anyone answering it. */
const CLOSED_WITHOUT_ANSWER = new Set([
  "superseded_by_comment",
  "superseded_by_newer_request",
  "superseded_by_newer_interaction",
  "stale_target",
  "skipped",
  "withdrawn",
  "issue_closed",
  "addressee_deleted",
  "cancelled",
]);

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** A request_item_verdicts card ends with the items' verdicts: all yes, all no, or a mix. */
function itemVerdictsOutcome(result: Record<string, unknown>): DecisionRouteOutcome {
  const items = Array.isArray(result.items) ? result.items.map(readRecord) : [];
  const verdicts = items.map((item) => item.verdict).filter((verdict): verdict is string => typeof verdict === "string");
  if (verdicts.length > 0 && verdicts.every((verdict) => verdict === "approve")) return "approved";
  if (verdicts.length > 0 && verdicts.every((verdict) => verdict === "reject")) return "rejected";
  return "answered";
}

/**
 * The outcome of an issue-thread interaction, or null while it is open.
 * Upstream stores superseded and stale-target questions with status
 * `expired`, so `result.outcome` is read before the status.
 */
export function interactionOutcome(input: {
  kind: string;
  status: string | null | undefined;
  result: unknown;
  changesRequested?: boolean;
}): DecisionRouteOutcome | null {
  if (!input.status || input.status === "pending") return null;
  const result = readRecord(input.result);
  const resultOutcome = typeof result.outcome === "string" ? result.outcome : null;
  if (resultOutcome && CLOSED_WITHOUT_ANSWER.has(resultOutcome)) return "cancelled";
  if (typeof result.expirationReason === "string" || result.cancelled === true) return "cancelled";
  switch (input.status) {
    case "accepted":
      return input.kind === "request_item_verdicts" ? itemVerdictsOutcome(result) : "approved";
    case "answered":
      return input.kind === "request_item_verdicts" ? itemVerdictsOutcome(result) : "answered";
    case "rejected":
      return input.changesRequested ? "changes_requested" : "rejected";
    case "expired":
      return "expired";
    default:
      return "cancelled";
  }
}

/** The outcome of an approval, or null while it waits (pending). */
export function approvalOutcome(status: string | null | undefined): DecisionRouteOutcome | null {
  switch (status) {
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    case "revision_requested":
      return "changes_requested";
    case "cancelled":
      return "cancelled";
    default:
      return null;
  }
}

/**
 * What a reader shows: the outcome read from the subject, except that a
 * recorded request for changes refines a rejected interaction. While the
 * subject is open there is no outcome, whatever the row holds.
 */
export function effectiveDecisionOutcome(
  stored: string | null | undefined,
  fromSubject: DecisionRouteOutcome | null,
): DecisionRouteOutcome | null {
  if (fromSubject === "rejected" && stored === "changes_requested") return "changes_requested";
  return fromSubject;
}

/** The `decisionChangesRequested` marker of a reject request (validated by the reject schema). */
export function readChangesRequestedMarker(body: unknown): boolean {
  return readRecord(body).decisionChangesRequested === true;
}

export interface DecisionOutcomeActor {
  actorType: "user" | "agent" | "system";
  actorId: string;
  agentId?: string | null;
  runId?: string | null;
}

export function decisionOutcomeService(db: Db) {
  /** The route of a subject; only a real route row counts (a generic test double row has no subject). */
  async function routeOf(subjectKind: DecisionSubjectKind, subjectId: string): Promise<DecisionRouteRow | null> {
    const rows = await db
      .select()
      .from(decisionRoutes)
      .where(and(eq(decisionRoutes.subjectKind, subjectKind), eq(decisionRoutes.subjectId, subjectId)));
    return rows.find((row) => row?.subjectKind === subjectKind && row.subjectId === subjectId) ?? null;
  }

  return {
    /**
     * Records how a routed approval ended, from the status the approval route
     * just stored: approve → approved, reject → rejected, request revision →
     * changes_requested, cancel → cancelled. The approval's status is the
     * truth (it only changes again through a resubmit), so a recorded value
     * that differs is replaced. Returns the outcome written, or null when the
     * approval has no route, is still open, or already had this outcome.
     */
    async recordApproval(approvalId: string, actor: DecisionOutcomeActor): Promise<DecisionRouteOutcome | null> {
      const route = await routeOf("approval", approvalId);
      if (!route) return null;
      const approval = await db
        .select({ id: approvals.id, status: approvals.status })
        .from(approvals)
        .where(eq(approvals.id, approvalId))
        .then((rows) => rows.find((row) => row?.id === approvalId) ?? null);
      const outcome = approvalOutcome(approval?.status);
      if (!outcome) return null;
      const [recorded] = await db
        .update(decisionRoutes)
        .set({ outcome, updatedAt: new Date() })
        .where(and(eq(decisionRoutes.id, route.id), or(isNull(decisionRoutes.outcome), ne(decisionRoutes.outcome, outcome))))
        .returning({ id: decisionRoutes.id });
      if (!recorded) return null;
      await logActivity(db, {
        companyId: route.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId ?? null,
        runId: actor.runId ?? null,
        action: "decision.answered",
        entityType: "approval",
        entityId: approvalId,
        details: { routeId: route.id, approvalId, issueId: route.issueId ?? null, outcome },
      });
      return outcome;
    },

    /**
     * A resubmitted approval is open again, so its recorded outcome goes back
     * to NULL. Returns true when one was cleared.
     */
    async clearApproval(approvalId: string): Promise<boolean> {
      const route = await routeOf("approval", approvalId);
      if (!route) return false;
      const cleared = await db
        .update(decisionRoutes)
        .set({ outcome: null, updatedAt: new Date() })
        .where(and(eq(decisionRoutes.id, route.id), isNotNull(decisionRoutes.outcome)))
        .returning({ id: decisionRoutes.id });
      return cleared.length > 0;
    },

    /**
     * How the routed decisions of a task ended, newest first. Approvals are
     * read from their own status; questions from their stored answer, refined
     * by a recorded request for changes. Open decisions have no outcome.
     */
    async listForIssue(companyId: string, issueId: string): Promise<IssueDecisionOutcome[]> {
      const rows = await db
        .select({
          route: {
            id: decisionRoutes.id,
            subjectKind: decisionRoutes.subjectKind,
            subjectId: decisionRoutes.subjectId,
            category: decisionRoutes.category,
            outcome: decisionRoutes.outcome,
            createdAt: decisionRoutes.createdAt,
          },
          department: { id: departments.id, key: departments.key, name: departments.name },
          interaction: {
            kind: issueThreadInteractions.kind,
            status: issueThreadInteractions.status,
            result: issueThreadInteractions.result,
          },
          approvalStatus: approvals.status,
        })
        .from(decisionRoutes)
        .leftJoin(departments, eq(departments.id, decisionRoutes.departmentId))
        .leftJoin(
          issueThreadInteractions,
          and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
        )
        .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
        .where(and(eq(decisionRoutes.companyId, companyId), eq(decisionRoutes.issueId, issueId)))
        .orderBy(desc(decisionRoutes.createdAt))
        .limit(ISSUE_DECISION_OUTCOMES_LIMIT);
      return rows.map(({ route, department, interaction, approvalStatus }) => {
        const subjectKind: DecisionSubjectKind = route.subjectKind === "approval" ? "approval" : "interaction";
        const outcome =
          subjectKind === "approval"
            ? approvalOutcome(approvalStatus)
            : interaction?.status
              ? effectiveDecisionOutcome(
                route.outcome,
                interactionOutcome({ kind: interaction.kind ?? "", status: interaction.status, result: interaction.result }),
              )
              : null;
        return {
          routeId: route.id,
          subjectKind,
          subjectId: route.subjectId,
          category: (DECISION_CATEGORIES as readonly string[]).includes(route.category ?? "")
            ? (route.category as DecisionCategory)
            : null,
          department: department?.id ? { id: department.id, key: department.key, name: department.name } : null,
          outcome,
          createdAt: (route.createdAt instanceof Date ? route.createdAt : new Date(route.createdAt)).toISOString(),
        };
      });
    },

    /**
     * Records the outcome of a routed interaction from its stored answer.
     * Only the first ending counts: a row that already has an outcome keeps it.
     * Returns the recorded outcome, or null when nothing was recorded.
     */
    async recordInteraction(
      route: Pick<DecisionRouteRow, "id" | "companyId" | "subjectId" | "issueId">,
      input: { changesRequested: boolean; actor: DecisionOutcomeActor },
    ): Promise<DecisionRouteOutcome | null> {
      const interaction = await db
        .select({
          id: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          kind: issueThreadInteractions.kind,
          status: issueThreadInteractions.status,
          result: issueThreadInteractions.result,
        })
        .from(issueThreadInteractions)
        .where(eq(issueThreadInteractions.id, route.subjectId))
        .then((rows) => rows[0] ?? null);
      if (!interaction) return null;
      const outcome = interactionOutcome({
        kind: interaction.kind,
        status: interaction.status,
        result: interaction.result,
        changesRequested: input.changesRequested,
      });
      if (!outcome) return null;
      const [recorded] = await db
        .update(decisionRoutes)
        .set({ outcome, updatedAt: new Date() })
        .where(and(eq(decisionRoutes.id, route.id), isNull(decisionRoutes.outcome)))
        .returning({ id: decisionRoutes.id });
      if (!recorded) return null;
      await logActivity(db, {
        companyId: route.companyId,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        agentId: input.actor.agentId ?? null,
        runId: input.actor.runId ?? null,
        action: "decision.answered",
        entityType: "issue",
        entityId: route.issueId ?? interaction.issueId,
        details: { routeId: route.id, interactionId: interaction.id, outcome },
      });
      return outcome;
    },
  };
}

/**
 * Lets `work` finish before the route's JSON response leaves. Error responses
 * pass straight through; a failed `work` is reported and never blocks the
 * response.
 */
function holdSuccessfulJsonResponse(res: Response, work: () => Promise<void>, describe: Record<string, unknown>) {
  const send = res.json.bind(res) as Response["json"];
  res.json = ((body?: unknown) => {
    res.json = send;
    if (res.statusCode >= 300) return send(body);
    void (async () => {
      try {
        await work();
      } catch (err) {
        logger.warn({ err, ...describe }, "failed to record a routed decision's outcome");
      }
      if (!res.headersSent) send(body);
    })().catch((err) => {
      logger.error({ err, ...describe }, "failed to send a response after recording a decision outcome");
      if (!res.headersSent) res.status(500).end();
    });
    return res;
  }) as Response["json"];
}

/**
 * The issues route hook for answering a board question (accept, reject,
 * respond, item verdicts). For a question routed to a department it records
 * how the decision ended once the answer is stored, before the response
 * leaves, so a screen that refreshes right after the answer already reads
 * it. Questions without a route are left alone, and a failed record never
 * fails the answer itself. `deps.heartbeat` wakes the builder of an approved
 * design; without it the app's heartbeat that `departmentRoutes` registered
 * is used (design-approval.ts).
 */
export async function recordDecisionOutcomeOnAnswer(
  db: Db,
  req: Request,
  res: Response,
  input: { interactionId: string; actor: DecisionOutcomeActor },
  deps: { heartbeat?: IssueAssignmentWakeupDeps } = {},
): Promise<void> {
  let route: DecisionRouteRow | null = null;
  try {
    const rows = await db
      .select()
      .from(decisionRoutes)
      .where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, input.interactionId)));
    // Only a real route row counts (a generic test double row has no subject).
    route = rows.find((row) => row?.subjectKind === "interaction" && row.subjectId === input.interactionId) ?? null;
  } catch (err) {
    logger.warn({ err, interactionId: input.interactionId }, "failed to read a decision route before an answer");
    return;
  }
  if (!route) return;
  const routeRow = route;
  const changesRequested = readChangesRequestedMarker(req.body);
  holdSuccessfulJsonResponse(
    res,
    async () => {
      const outcome = await decisionOutcomeService(db).recordInteraction(routeRow, { changesRequested, actor: input.actor });
      // Fork (design revisions): an approved design moves on to its builder (design-approval.ts).
      // An ending is recorded once, so this runs once per card; it logs its own errors.
      if (outcome) {
        const { onDecisionRecorded } = await import("./design-approval.js");
        await onDecisionRecorded(db, { interactionId: input.interactionId, outcome, actor: input.actor }, deps);
        // Fork (finance): a finance card's answer settles its budget, overrun or connection link
        // (doc/business-finance.md §10.6); it returns at once for other cards and never throws.
        const { onBusinessFinanceDecisionRecorded } = await import("../business-finance/decision-hook.js");
        await onBusinessFinanceDecisionRecorded(db, { interactionId: input.interactionId, outcome, actor: input.actor });
      }
    },
    { routeId: routeRow.id, interactionId: input.interactionId },
  );
}

/**
 * The approvals route hooks (fork, for routes/approvals.ts). After
 * /approvals/:id/approve, /reject or /request-revision stored the decision,
 * `recordApprovalOutcomeAfterDecision` records how a routed approval ended;
 * after /approvals/:id/resubmit, `clearApprovalOutcomeAfterResubmit` opens it
 * again. Both are inert for approvals without a route, and a failure is
 * logged, never thrown, so it cannot fail the answer itself.
 */
export async function recordApprovalOutcomeAfterDecision(
  db: Db,
  approvalId: string,
  actor: DecisionOutcomeActor,
): Promise<void> {
  try {
    await decisionOutcomeService(db).recordApproval(approvalId, actor);
  } catch (err) {
    logger.warn({ err, approvalId }, "failed to record a routed approval's outcome");
  }
}

export async function clearApprovalOutcomeAfterResubmit(db: Db, approvalId: string): Promise<void> {
  try {
    await decisionOutcomeService(db).clearApproval(approvalId);
  } catch (err) {
    logger.warn({ err, approvalId }, "failed to reopen a routed approval's outcome");
  }
}
