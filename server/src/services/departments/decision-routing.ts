/**
 * Fork: routes every board question (issue-thread interaction or approval) to
 * the people who decide its type, checks the short decision card, lets only
 * those people (and the company owners) answer it, builds the Decision Center
 * list and escalates questions nobody answered in time.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { and, desc, eq, inArray, lt, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  approvals,
  authUsers,
  decisionRoutes,
  departments,
  issueAttachments,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import {
  DECISION_CATEGORIES,
  DECISION_DEADLINE_HOURS,
  DECISION_ESCALATION_HOURS,
  decisionCardSchema,
  lintDecisionCard,
  type DecisionCard,
  type DecisionCategory,
  type DecisionCenterItem,
  type DecisionCenterResponse,
  type DecisionSubjectKind,
  type DecisionUrgency,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { logActivity } from "../activity-log.js";
import { departmentService } from "./departments.js";

const HOUR_MS = 60 * 60 * 1000;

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

function asCategory(value: string | null | undefined): DecisionCategory | null {
  return value && (DECISION_CATEGORIES as readonly string[]).includes(value) ? (value as DecisionCategory) : null;
}

function asCard(value: unknown): DecisionCard | null {
  const parsed = decisionCardSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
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
      issueProjectId: string | null;
      creatorAgentId: string | null;
      category?: DecisionCategory | null;
      departmentKey?: string | null;
      card?: unknown;
      urgency?: DecisionUrgency | null;
      enforceCard: boolean;
    }): Promise<PreparedDecisionRoute | null> {
      if (!(await depts.isEnabled(input.companyId))) return null;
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
      const target = await depts.resolveRoutingTarget(input.companyId, {
        departmentKey: input.departmentKey ?? null,
        category: input.category ?? null,
        creatorAgentId: input.creatorAgentId,
        issueProjectId: input.issueProjectId,
      });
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

    async center(companyId: string, viewerUserId: string, view: "mine" | "all", options: { issueIds?: string[] } = {}): Promise<DecisionCenterResponse> {
      const owners = new Set(await depts.activeOwnerUserIds(companyId));
      const viewerIsOwner = owners.has(viewerUserId);

      const interactionWhere = [
        eq(issueThreadInteractions.companyId, companyId),
        eq(issueThreadInteractions.status, "pending"),
      ];
      if (options.issueIds) interactionWhere.push(inArray(issueThreadInteractions.issueId, options.issueIds.length ? options.issueIds : ["00000000-0000-0000-0000-000000000000"]));
      const interactionRows = await db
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
          createdAt: issueThreadInteractions.createdAt,
          issueIdentifier: issues.identifier,
          issueTitle: issues.title,
        })
        .from(issueThreadInteractions)
        .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
        .where(and(...interactionWhere))
        .orderBy(desc(issueThreadInteractions.createdAt))
        .limit(500);

      const approvalRows = options.issueIds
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
          .where(and(eq(approvals.companyId, companyId), eq(approvals.status, "pending")))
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

      const items: DecisionCenterItem[] = [];
      const build = (
        route: DecisionRouteRow | undefined,
        base: Omit<DecisionCenterItem, "routeId" | "category" | "department" | "card" | "urgency" | "deadlineAt" | "escalated" | "deciders" | "isMine">,
        unroutedMine: boolean,
      ) => {
        const department = route?.departmentId ? departmentMap.get(route.departmentId) ?? null : null;
        const deciders = route?.deciderUserIds ?? [];
        items.push({
          ...base,
          routeId: route?.id ?? null,
          category: asCategory(route?.category),
          department: department
            ? { id: department.id, key: department.key, name: department.name, color: department.color ?? null }
            : null,
          card: route ? asCard(route.card) : null,
          urgency: (route?.urgency as DecisionUrgency | undefined) ?? "normal",
          deadlineAt: toIso(route?.deadlineAt),
          escalated: (route?.escalationLevel ?? 0) > 0,
          deciders: deciders.map((userId) => ({ userId, name: names.get(userId) ?? null })),
          isMine: route ? deciders.includes(viewerUserId) : unroutedMine,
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
            payload: readRecord(row.payload),
          },
          row.addresseeUserId === viewerUserId || (!row.addresseeUserId && viewerIsOwner),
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
            // Only board approvals carry text the card needs; hire payloads stay out.
            payload: row.type === "request_board_approval" ? payload : {},
          },
          viewerIsOwner,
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
