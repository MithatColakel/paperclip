/**
 * Fork: routes every board question (issue-thread interaction or approval) to
 * the people who decide its type, checks the short decision card, lets only
 * those people (and the company owners) answer it, builds the Decision Center
 * list and escalates questions nobody answered in time.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import type { Request } from "express";
import { and, desc, eq, inArray, lt, or, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  approvals,
  assets,
  authUsers,
  companyMemberships,
  decisionRoutes,
  departments,
  issueAttachments,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import {
  DECISION_CARD_LIMITS,
  DECISION_CATEGORIES,
  DECISION_DEADLINE_HOURS,
  DECISION_ESCALATION_HOURS,
  decisionCardSchema,
  lintDecisionCard,
  type DecisionCard,
  type DecisionCategory,
  type DecisionCenterItem,
  type DecisionCenterMedia,
  type DecisionCenterResponse,
  type DecisionSubjectKind,
  type DecisionUrgency,
  type IssueReviewPolicy,
} from "@paperclipai/shared";
import { GENERIC_ATTACHMENT_CONTENT_TYPES, normalizeContentType } from "../../attachment-types.js";
import { unprocessable } from "../../errors.js";
import { logActivity } from "../activity-log.js";
import {
  evaluateIssueThreadInteractionResolverAudience,
  type IssueThreadInteractionResolverRestriction,
} from "../issue-thread-interaction-resolution.js";
import { isIssueReviewVerdictInteraction, resolveIssueReviewRequester } from "../issue-review-policy.js";
import { requestRequesterUserId } from "../requests/request-lookup.js";
import { departmentService } from "./departments.js";
import { DESIGN_REJECT_REASON_LABEL, designVersionCards } from "./design-fix.js";

const HOUR_MS = 60 * 60 * 1000;
/** Fork (Tour B): an id no row has, so an empty id filter reads nothing (an empty `IN ()` is not valid SQL). */
const NO_ID = "00000000-0000-0000-0000-000000000000";

export interface PreparedDecisionRoute {
  category: DecisionCategory | null;
  departmentId: string | null;
  deciderUserIds: string[];
  card: DecisionCard | null;
  urgency: DecisionUrgency;
  deadlineAt: Date;
  source: string;
}

export interface DecisionRouteDenial {
  status: number;
  code: string;
  message: string;
  details: Record<string, unknown>;
}

type DecisionRouteRow = typeof decisionRoutes.$inferSelect;

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Fork (design fix): a design version card's payload always asks for a reason to reject. */
function designCardPayloadOf(payload: Record<string, unknown>, designCard: boolean): Record<string, unknown> {
  if (!designCard) return payload;
  return {
    ...payload,
    rejectRequiresReason: true,
    rejectReasonLabel: typeof payload.rejectReasonLabel === "string" ? payload.rejectReasonLabel : DESIGN_REJECT_REASON_LABEL,
  };
}

function asCategory(value: string | null | undefined): DecisionCategory | null {
  return value && (DECISION_CATEGORIES as readonly string[]).includes(value) ? (value as DecisionCategory) : null;
}

function asCard(value: unknown): DecisionCard | null {
  const parsed = decisionCardSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// Fork (Tour B, cards-and-list): who may answer a card where it is shown.
// ---------------------------------------------------------------------------

/**
 * What the answer routes let the viewer do. `canWrite` mirrors the company
 * write check every answer route runs (`assertCompanyAccess` on a POST: an
 * active membership that is not `viewer`; instance admins and the local board
 * pass); `skipsRouteCheck` is the local board (`local_implicit`), which the
 * issues and approvals hooks let answer every routed decision.
 */
export interface DecisionViewerAccess {
  canWrite: boolean;
  skipsRouteCheck: boolean;
}

/** The viewer access of a request's actor in one company, judged as the answer routes judge it. */
export function decisionViewerAccess(actor: Request["actor"], companyId: string): DecisionViewerAccess {
  if (actor.type !== "board") return { canWrite: false, skipsRouteCheck: false };
  if (actor.source === "local_implicit") return { canWrite: true, skipsRouteCheck: true };
  if (!(actor.companyIds ?? []).includes(companyId)) return { canWrite: false, skipsRouteCheck: false };
  if (actor.isInstanceAdmin || !Array.isArray(actor.memberships)) return { canWrite: true, skipsRouteCheck: false };
  const membership = actor.memberships.find((item) => item.companyId === companyId);
  return {
    canWrite: Boolean(membership && membership.status === "active" && membership.membershipRole !== "viewer"),
    skipsRouteCheck: false,
  };
}

/** Interaction kinds whose answer may be bound to an issue review (`resolvePendingReviewInteractionRestriction`). */
const REVIEW_VERDICT_KINDS: ReadonlySet<string> = new Set(["request_confirmation", "request_checkbox_confirmation"]);

/** At most this many characters of a hire's agent name reach the card. */
const HIRE_AGENT_NAME_MAX = 120;

function hireAgentName(type: string, payload: Record<string, unknown>): string | null {
  if (type !== "hire_agent" || typeof payload.name !== "string") return null;
  const name = payload.name.trim().slice(0, HIRE_AGENT_NAME_MAX);
  return name.length > 0 ? name : null;
}

function attachmentContentUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

/** A video type read from a file name (the content route's `inferVideoContentTypeFromFilename`). */
function videoContentTypeFromFilename(filename: string | null | undefined): string | null {
  const lower = (filename ?? "").toLowerCase();
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov") || lower.endsWith(".qt") || lower.endsWith(".quicktime")) return "video/quicktime";
  return null;
}

/**
 * The type a card's picture or video is served with, by the rule of the
 * attachment content route (`resolveAttachmentResponseContentType` in
 * routes/issues.ts, private there): a generic stored type such as
 * `application/octet-stream` (an upload sent without a type, e.g. `curl -F` or
 * an agent) takes a video type from the file name, so the card shows a player
 * and not a file link. The decision center test compares the two.
 */
export function decisionMediaContentType(
  storedContentType: string | null | undefined,
  originalFilename: string | null | undefined,
): string {
  const stored = normalizeContentType(storedContentType);
  if (!GENERIC_ATTACHMENT_CONTENT_TYPES.includes(stored)) return stored;
  return videoContentTypeFromFilename(originalFilename) ?? stored;
}

export function decisionRoutingService(db: Db) {
  const depts = departmentService(db);

  async function userNames(userIds: string[]): Promise<Map<string, string | null>> {
    if (userIds.length === 0) return new Map();
    const rows = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(inArray(authUsers.id, userIds));
    return new Map(rows.map((row) => [row.id, row.name ?? null]));
  }

  /** Fork (Tour B): a viewer's write access read from their membership, for callers that pass no actor. */
  async function membershipViewerAccess(companyId: string, userId: string): Promise<DecisionViewerAccess> {
    if (!userId) return { canWrite: false, skipsRouteCheck: false };
    const rows = await db
      .select({ status: companyMemberships.status, membershipRole: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, userId),
        ),
      );
    return {
      canWrite: rows.some((row) => row?.status === "active" && row.membershipRole !== "viewer"),
      skipsRouteCheck: false,
    };
  }

  async function getRoute(subjectKind: DecisionSubjectKind, subjectId: string): Promise<DecisionRouteRow | null> {
    const rows = await db
      .select()
      .from(decisionRoutes)
      .where(and(eq(decisionRoutes.subjectKind, subjectKind), eq(decisionRoutes.subjectId, subjectId)));
    // Only a real route row counts (a generic test double row has no subject).
    return rows.find((row) => row?.subjectKind === subjectKind && row.subjectId === subjectId) ?? null;
  }

  return {
    getRoute,

    /**
     * Works out who decides a new question and checks its card. Returns null
     * when the company has no departments (Paperclip's default behaviour).
     * `enforceCard` is set for questions agents create: those must carry a
     * category and a short card, or the request fails with every fix listed.
     */
    async prepare(input: {
      companyId: string;
      subjectKind: DecisionSubjectKind;
      kind: string;
      payload: unknown;
      issueId: string | null;
      category?: DecisionCategory | null;
      card?: unknown;
      urgency?: DecisionUrgency | null;
      enforceCard: boolean;
    }): Promise<PreparedDecisionRoute | null> {
      if (!(await depts.isEnabled(input.companyId))) return null;
      // Fork (Talepler, 2026-12-04): a question on a request itself goes to the person who entered it;
      // it needs no type or card (the company owners may still answer it, as every routed question).
      const requesterUserId = input.issueId && input.subjectKind === "interaction"
        ? await requestRequesterUserId(db, input.companyId, input.issueId)
        : null;
      if (requesterUserId) {
        const urgency: DecisionUrgency = input.urgency ?? "normal";
        return {
          category: input.category ?? null,
          departmentId: null,
          deciderUserIds: [requesterUserId],
          card: input.card ? asCard(input.card) : null,
          urgency,
          deadlineAt: new Date(Date.now() + DECISION_DEADLINE_HOURS[urgency] * HOUR_MS),
          source: "request_requester",
        };
      }
      if (input.enforceCard) {
        const problems = lintDecisionCard({
          kind: input.kind,
          payload: input.payload,
          category: input.category ?? null,
          card: input.card,
        });
        if (problems.length > 0) {
          throw unprocessable(
            "This board question does not follow the decision card rules. Fix every listed point and send it again.",
            { code: "decision_card_invalid", problems },
          );
        }
      }
      const card = input.card ? asCard(input.card) : null;
      if (card?.media?.length) {
        const ids = Array.from(new Set(card.media.map((media) => media.attachmentId)));
        const found = input.issueId
          ? await db
            .select({ id: issueAttachments.id })
            .from(issueAttachments)
            .where(and(eq(issueAttachments.issueId, input.issueId), inArray(issueAttachments.id, ids)))
          : [];
        if (found.length !== ids.length) {
          throw unprocessable("decisionCard.media must list attachments of this task.", {
            code: "decision_card_invalid",
            problems: ["decisionCard.media: every attachmentId must be an attachment of the task the question is on."],
          });
        }
      }
      // Fork (2026-12-03): one rule, the type's room (see resolveRoutingTarget).
      const target = await depts.resolveRoutingTarget(input.companyId, { category: input.category ?? null });
      const urgency: DecisionUrgency = input.urgency ?? "normal";
      return {
        category: input.category ?? null,
        departmentId: target.department?.id ?? null,
        deciderUserIds: target.deciderUserIds,
        card,
        urgency,
        deadlineAt: new Date(Date.now() + DECISION_DEADLINE_HOURS[urgency] * HOUR_MS),
        source: target.source,
      };
    },

    async record(input: {
      companyId: string;
      subjectKind: DecisionSubjectKind;
      subjectId: string;
      issueId: string | null;
      prepared: PreparedDecisionRoute;
    }): Promise<DecisionRouteRow | null> {
      const [row] = await db
        .insert(decisionRoutes)
        .values({
          companyId: input.companyId,
          subjectKind: input.subjectKind,
          subjectId: input.subjectId,
          issueId: input.issueId,
          departmentId: input.prepared.departmentId,
          category: input.prepared.category,
          card: input.prepared.card as Record<string, unknown> | null,
          urgency: input.prepared.urgency,
          deadlineAt: input.prepared.deadlineAt,
          deciderUserIds: input.prepared.deciderUserIds,
        })
        .onConflictDoNothing()
        .returning();
      return row ?? null;
    },

    /**
     * Null when the actor may answer. A routed question is answered by its
     * deciders or a company owner; agents never answer one.
     */
    async checkResolution(input: {
      companyId: string;
      subjectKind: DecisionSubjectKind;
      subjectId: string;
      actor: { type: "user"; userId: string } | { type: "agent"; agentId: string | null };
    }): Promise<DecisionRouteDenial | null> {
      const route = await getRoute(input.subjectKind, input.subjectId);
      if (!route) return null;
      const deciders = route.deciderUserIds ?? [];
      if (input.actor.type !== "user") {
        return {
          status: 403,
          code: "decision_requires_person",
          message: "This decision is answered by a person in its department, not by an agent.",
          details: { departmentId: route.departmentId, deciderUserIds: deciders },
        };
      }
      if (deciders.includes(input.actor.userId)) return null;
      const owners = await depts.activeOwnerUserIds(input.companyId);
      if (owners.includes(input.actor.userId)) return null;
      const [names, department] = await Promise.all([
        userNames(deciders),
        route.departmentId ? depts.getById(route.departmentId) : Promise.resolve(null),
      ]);
      const who = deciders.map((id) => names.get(id) ?? id).join(", ") || "the company owners";
      return {
        status: 403,
        code: "decision_department_mismatch",
        message: `This decision belongs to ${department?.name ?? "another department"} and is decided by ${who}.`,
        details: { departmentId: route.departmentId, deciderUserIds: deciders },
      };
    },

    /**
     * The open decisions of a company for one viewer. Options (all optional, so
     * older callers keep working):
     * - `issueIds`: only questions on these tasks (and no approvals, unless `approvalIds` is set too);
     * - `approvalIds`: only these approvals (and no questions, unless `issueIds` is set too),
     *   so one approval's item is read by its id (the decision detail);
     * - `readCondition`: the caller's task privacy filter (`issueReadSqlCondition`):
     *   questions on tasks they may not read are left out and not counted, and
     *   a card shows no picture of such a task;
     * - `approvalReadCondition`: the caller's approval privacy filter
     *   (`approvalReadSqlCondition`): approvals linked to a task they may not
     *   read are left out and not counted, as the approval routes answer 404 for them;
     * - `viewer`: what the answer routes let the viewer do (`decisionViewerAccess`);
     *   read from the viewer's membership when left out.
     */
    async center(
      companyId: string,
      viewerUserId: string,
      view: "mine" | "all",
      options: {
        issueIds?: string[];
        // Fork (UI tour B, history-and-integration): one approval, and approval privacy.
        approvalIds?: string[];
        readCondition?: SQL<boolean>;
        approvalReadCondition?: SQL<boolean>;
        viewer?: DecisionViewerAccess;
      } = {},
    ): Promise<DecisionCenterResponse> {
      const owners = new Set(await depts.activeOwnerUserIds(companyId));
      const viewerIsOwner = owners.has(viewerUserId);
      const viewerAccess = options.viewer ?? (await membershipViewerAccess(companyId, viewerUserId));

      const interactionWhere = [
        eq(issueThreadInteractions.companyId, companyId),
        eq(issueThreadInteractions.status, "pending"),
      ];
      if (options.issueIds) interactionWhere.push(inArray(issueThreadInteractions.issueId, options.issueIds.length ? options.issueIds : [NO_ID]));
      // Fork (Tour B): a private task's questions reach only people who may read the task.
      if (options.readCondition) interactionWhere.push(options.readCondition);
      // Fork (Tour B, history-and-integration): `approvalIds` alone reads no questions.
      const readsInteractions = options.approvalIds === undefined || options.issueIds !== undefined;
      const readsApprovals = options.issueIds === undefined || options.approvalIds !== undefined;
      const approvalWhere = [eq(approvals.companyId, companyId), eq(approvals.status, "pending")];
      if (options.approvalIds) approvalWhere.push(inArray(approvals.id, options.approvalIds.length ? options.approvalIds : [NO_ID]));
      if (options.approvalReadCondition) approvalWhere.push(options.approvalReadCondition);
      const interactionRows = !readsInteractions ? [] : await db
        .select({
          id: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          kind: issueThreadInteractions.kind,
          status: issueThreadInteractions.status,
          title: issueThreadInteractions.title,
          summary: issueThreadInteractions.summary,
          payload: issueThreadInteractions.payload,
          addresseeUserId: issueThreadInteractions.addresseeUserId,
          addresseeAgentId: issueThreadInteractions.addresseeAgentId,
          createdByAgentId: issueThreadInteractions.createdByAgentId,
          createdByUserId: issueThreadInteractions.createdByUserId,
          effectiveResolverPolicy: issueThreadInteractions.effectiveResolverPolicy,
          resolverPolicyProvenance: issueThreadInteractions.resolverPolicyProvenance,
          createdAt: issueThreadInteractions.createdAt,
          issueIdentifier: issues.identifier,
          issueTitle: issues.title,
          issueStatus: issues.status,
          issueReviewPolicy: issues.reviewPolicy,
          issueCreatedByAgentId: issues.createdByAgentId,
          issueCreatedByUserId: issues.createdByUserId,
          issueConversationAgentId: issues.conversationAgentId,
          issueConversationUserId: issues.conversationUserId,
        })
        .from(issueThreadInteractions)
        .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
        .where(and(...interactionWhere))
        .orderBy(desc(issueThreadInteractions.createdAt))
        .limit(500);

      const approvalRows = !readsApprovals
        ? []
        : await db
          .select({
            id: approvals.id,
            type: approvals.type,
            status: approvals.status,
            payload: approvals.payload,
            requestedByAgentId: approvals.requestedByAgentId,
            createdAt: approvals.createdAt,
          })
          .from(approvals)
          .where(and(...approvalWhere))
          .orderBy(desc(approvals.createdAt))
          .limit(200);

      const subjectIds = [...interactionRows.map((row) => row.id), ...approvalRows.map((row) => row.id)];
      const routeRows = subjectIds.length
        ? await db
          .select()
          .from(decisionRoutes)
          .where(and(eq(decisionRoutes.companyId, companyId), inArray(decisionRoutes.subjectId, subjectIds)))
        : [];
      const routes = new Map(routeRows.map((row) => [`${row.subjectKind}:${row.subjectId}`, row]));

      const departmentRows = await db
        .select({ id: departments.id, key: departments.key, name: departments.name, color: departments.color })
        .from(departments)
        .where(eq(departments.companyId, companyId));
      const departmentMap = new Map(departmentRows.map((row) => [row.id, row]));

      const agentIds = Array.from(
        new Set(
          [...interactionRows.map((row) => row.createdByAgentId), ...approvalRows.map((row) => row.requestedByAgentId)]
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const agentRows = agentIds.length
        ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds))
        : [];
      const agentMap = new Map(agentRows.map((row) => [row.id, row]));
      const deciderIds = Array.from(new Set(routeRows.flatMap((row) => row.deciderUserIds ?? [])));
      const names = await userNames(deciderIds);
      // Fork (design fix): a design version's card says fix or change and always needs a reason to be
      // rejected, also one made before its payload said so (the reject route refuses a blank reason).
      const designCards = await designVersionCards(
        db,
        companyId,
        interactionRows.filter((row) => row.kind === "request_confirmation").map((row) => row.id),
      );

      // Fork (Tour B): an issue review may exclude the person who asked for it
      // from answering its verdict (the issues route's review restriction); only
      // pending confirmations on tasks in review under `not_creator` are read.
      const reviewRestrictions = new Map<string, IssueThreadInteractionResolverRestriction>();
      for (const row of interactionRows) {
        const policy = row.issueReviewPolicy as IssueReviewPolicy | null;
        if (row.issueStatus !== "in_review" || !REVIEW_VERDICT_KINDS.has(row.kind)) continue;
        if (policy == null || policy === "anyone" || policy === "human_only") continue;
        const issue = {
          id: row.issueId,
          companyId,
          reviewPolicy: policy,
          createdByAgentId: row.issueCreatedByAgentId,
          createdByUserId: row.issueCreatedByUserId,
        };
        const interaction = { id: row.id, createdByAgentId: row.createdByAgentId, createdByUserId: row.createdByUserId };
        if (!(await isIssueReviewVerdictInteraction(db, { issue, interaction }))) continue;
        const requester = await resolveIssueReviewRequester(db, issue);
        reviewRestrictions.set(row.id, {
          policy: "not_creator",
          source: "issue_review",
          excludedActor: requester ? { type: requester.type, id: requester.id } : null,
        });
      }

      // Fork (Tour B): the cards' pictures and videos, read in one query. A card
      // shows only attachments of its own task, and none of a task the viewer may not read.
      const mediaIds = Array.from(
        new Set(routeRows.flatMap((row) => asCard(row.card)?.media?.map((media) => media.attachmentId) ?? [])),
      );
      const mediaRows = mediaIds.length
        ? await db
          .select({
            id: issueAttachments.id,
            issueId: issueAttachments.issueId,
            contentType: assets.contentType,
            originalFilename: assets.originalFilename,
          })
          .from(issueAttachments)
          .innerJoin(assets, eq(assets.id, issueAttachments.assetId))
          .innerJoin(issues, eq(issues.id, issueAttachments.issueId))
          .where(and(eq(issueAttachments.companyId, companyId), inArray(issueAttachments.id, mediaIds), options.readCondition))
        : [];
      const mediaMap = new Map(mediaRows.map((row) => [row.id, row]));
      const cardMedia = (card: DecisionCard | null, taskId: string | null): DecisionCenterMedia[] => {
        if (!card?.media?.length || !taskId) return [];
        const seen = new Set<string>();
        const media: DecisionCenterMedia[] = [];
        for (const entry of card.media) {
          const row = mediaMap.get(entry.attachmentId);
          if (!row || row.issueId !== taskId || seen.has(row.id)) continue;
          seen.add(row.id);
          media.push({
            attachmentId: row.id,
            url: attachmentContentUrl(row.id),
            contentType: decisionMediaContentType(row.contentType, row.originalFilename),
            caption: entry.caption?.trim() ? entry.caption.trim() : null,
          });
        }
        return media.slice(0, DECISION_CARD_LIMITS.mediaMax);
      };

      const items: DecisionCenterItem[] = [];
      const build = (
        route: DecisionRouteRow | undefined,
        base: Omit<
          DecisionCenterItem,
          "routeId" | "category" | "department" | "card" | "urgency" | "deadlineAt" | "escalated" | "deciders" | "isMine"
          | "viewerCanAnswer" | "answeringAsOwner" | "media"
        >,
        input: { unroutedMine: boolean; audienceAllows: boolean; taskId: string | null },
      ) => {
        const department = route?.departmentId ? departmentMap.get(route.departmentId) ?? null : null;
        const deciders = route?.deciderUserIds ?? [];
        const card = route ? asCard(route.card) : null;
        // Fork (Tour B): the rule the answer routes apply. A routed card is answered by its
        // deciders or a company owner (the local board answers every one); an unrouted one by
        // anyone the upstream audience rules let through. Every answer needs write access.
        const isDecider = route ? deciders.includes(viewerUserId) : false;
        const routeAllows = !route || isDecider || viewerIsOwner || viewerAccess.skipsRouteCheck;
        const viewerCanAnswer = viewerAccess.canWrite && input.audienceAllows && routeAllows;
        items.push({
          ...base,
          routeId: route?.id ?? null,
          category: asCategory(route?.category),
          department: department
            ? { id: department.id, key: department.key, name: department.name, color: department.color ?? null }
            : null,
          card,
          urgency: (route?.urgency as DecisionUrgency | undefined) ?? "normal",
          deadlineAt: toIso(route?.deadlineAt),
          escalated: (route?.escalationLevel ?? 0) > 0,
          deciders: deciders.map((userId) => ({ userId, name: names.get(userId) ?? null })),
          isMine: route ? isDecider : input.unroutedMine,
          viewerCanAnswer,
          answeringAsOwner: viewerCanAnswer && Boolean(route) && !isDecider && viewerIsOwner,
          media: cardMedia(card, input.taskId),
        });
      };

      for (const row of interactionRows) {
        const route = routes.get(`interaction:${row.id}`);
        if (!route) {
          // Unrouted questions keep Paperclip's rules: one addressed to someone
          // else is theirs; one addressed to an agent is agent work.
          if (row.addresseeUserId && row.addresseeUserId !== viewerUserId) continue;
          if (row.addresseeAgentId) continue;
        }
        const agent = row.createdByAgentId ? agentMap.get(row.createdByAgentId) : undefined;
        // A direct chat's questions are answered only by the person the chat belongs to.
        const chatAllows = !row.issueConversationAgentId || row.issueConversationUserId === viewerUserId;
        const audienceAllows =
          chatAllows
          && evaluateIssueThreadInteractionResolverAudience({
            actor: { type: "user", userId: viewerUserId },
            interaction: {
              createdByAgentId: row.createdByAgentId,
              createdByUserId: row.createdByUserId,
              addresseeAgentId: row.addresseeAgentId,
              addresseeUserId: row.addresseeUserId,
              effectiveResolverPolicy: row.effectiveResolverPolicy,
              resolverPolicyProvenance: row.resolverPolicyProvenance,
            },
            additionalRestriction: reviewRestrictions.get(row.id) ?? null,
          }).allowed;
        build(
          route,
          {
            subjectKind: "interaction",
            subjectId: row.id,
            kind: row.kind,
            status: row.status,
            issue: { id: row.issueId, identifier: row.issueIdentifier ?? null, title: row.issueTitle },
            title: row.title ?? null,
            summary: row.summary ?? null,
            createdByAgent: agent ? { id: agent.id, name: agent.name } : null,
            createdAt: toIso(row.createdAt)!,
            payload: designCardPayloadOf(readRecord(row.payload), designCards.has(row.id)),
            ...(designCards.has(row.id) ? { designCard: true, designIntent: designCards.get(row.id)!.intent } : {}),
          },
          {
            unroutedMine: row.addresseeUserId === viewerUserId || (!row.addresseeUserId && viewerIsOwner),
            audienceAllows,
            taskId: row.issueId,
          },
        );
      }

      for (const row of approvalRows) {
        const route = routes.get(`approval:${row.id}`);
        const agent = row.requestedByAgentId ? agentMap.get(row.requestedByAgentId) : undefined;
        const payload = readRecord(row.payload);
        build(
          route,
          {
            subjectKind: "approval",
            subjectId: row.id,
            kind: row.type,
            status: row.status,
            issue: null,
            title: typeof payload.title === "string" ? payload.title : null,
            summary: typeof payload.summary === "string" ? payload.summary : null,
            createdByAgent: agent ? { id: agent.id, name: agent.name } : null,
            createdAt: toIso(row.createdAt)!,
            // Only board approvals carry text the card needs; hire payloads stay out
            // (a hire's card names its agent through `hireAgentName` alone).
            payload: row.type === "request_board_approval" ? payload : {},
            hireAgentName: hireAgentName(row.type, payload),
          },
          { unroutedMine: viewerIsOwner, audienceAllows: true, taskId: route?.issueId ?? null },
        );
      }

      const byDepartment: Record<string, number> = {};
      let unrouted = 0;
      for (const item of items) {
        if (item.department) byDepartment[item.department.key] = (byDepartment[item.department.key] ?? 0) + 1;
        else unrouted += 1;
      }
      const mine = items.filter((item) => item.isMine).length;
      const visible = view === "mine" ? items.filter((item) => item.isMine) : items;
      visible.sort((a, b) => {
        if (a.urgency !== b.urgency) return a.urgency === "urgent" ? -1 : 1;
        const ad = a.deadlineAt ? Date.parse(a.deadlineAt) : Number.POSITIVE_INFINITY;
        const bd = b.deadlineAt ? Date.parse(b.deadlineAt) : Number.POSITIVE_INFINITY;
        if (ad !== bd) return ad - bd;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
      return { companyId, view, items: visible, counts: { mine, all: items.length, byDepartment, unrouted } };
    },

    /**
     * Adds the company owners to questions their deciders left unanswered for
     * longer than the escalation window (48 h, urgent 4 h).
     */
    async escalateOverdue(now = new Date()): Promise<number> {
      const earliest = new Date(now.getTime() - Math.min(...Object.values(DECISION_ESCALATION_HOURS)) * HOUR_MS);
      const rows = await db
        .select({
          route: decisionRoutes,
          interactionStatus: issueThreadInteractions.status,
          approvalStatus: approvals.status,
        })
        .from(decisionRoutes)
        .leftJoin(
          issueThreadInteractions,
          and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
        )
        .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
        .where(
          and(
            eq(decisionRoutes.escalationLevel, 0),
            lt(decisionRoutes.createdAt, earliest),
            or(eq(issueThreadInteractions.status, "pending"), eq(approvals.status, "pending")),
          ),
        )
        .limit(200);
      let escalated = 0;
      for (const { route } of rows) {
        const hours = DECISION_ESCALATION_HOURS[(route.urgency as DecisionUrgency) ?? "normal"] ?? DECISION_ESCALATION_HOURS.normal;
        if (route.createdAt.getTime() + hours * HOUR_MS > now.getTime()) continue;
        const owners = await depts.activeOwnerUserIds(route.companyId);
        const current = route.deciderUserIds ?? [];
        const added = owners.filter((userId) => !current.includes(userId));
        await db
          .update(decisionRoutes)
          .set({
            escalationLevel: 1,
            escalatedAt: now,
            deciderUserIds: [...current, ...added],
            updatedAt: now,
          })
          .where(and(eq(decisionRoutes.id, route.id), eq(decisionRoutes.escalationLevel, 0)));
        await logActivity(db, {
          companyId: route.companyId,
          actorType: "system",
          actorId: "decision-escalation",
          action: "decision.escalated",
          entityType: route.subjectKind === "interaction" ? "issue" : "approval",
          entityId: route.subjectKind === "interaction" && route.issueId ? route.issueId : route.subjectId,
          details: { routeId: route.id, subjectKind: route.subjectKind, subjectId: route.subjectId, addedUserIds: added },
        });
        escalated += 1;
      }
      return escalated;
    },
  };
}

export type DecisionRoutingService = ReturnType<typeof decisionRoutingService>;
