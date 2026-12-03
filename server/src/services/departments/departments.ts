/**
 * Fork: departments ("rooms") of a company: people, agents, projects, the
 * decision categories each one decides, and standing rules.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { and, asc, desc, eq, gte, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  approvals,
  authUsers,
  companyMemberships,
  decisionRoutes,
  departmentAgents,
  departmentDecisionCategories,
  departmentMembers,
  departmentProjects,
  departmentStandingRules,
  departments,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import type {
  CreateDepartment,
  DecisionCategory,
  Department,
  DepartmentAgentSummary,
  DepartmentMemberRole,
  DepartmentOpenWork,
  DepartmentStandingRule,
  DepartmentSummary,
  DepartmentsResponse,
  DepartmentsTotals,
  RoomManagerRuleCode,
  SetDecisionCategoryRoutes,
  SetDepartmentMembers,
  UpdateDepartment,
} from "@paperclipai/shared";
import {
  DECISION_CATEGORIES,
  DEPARTMENT_OPEN_WORK_PRIORITIES,
  ORGANIZATION_PRESETS,
  companyRoleCanDecide,
  departmentKeyFromName,
  type ApplyOrganizationPreset,
} from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../../errors.js";
import { executionIssueCondition } from "../issue-visibility.js";
import { loadRoomScopes, roomTaskCondition, toRoomScope, type RoomScope } from "./room-scope.js";

type DepartmentRow = typeof departments.$inferSelect;
type StandingRuleRow = typeof departmentStandingRules.$inferSelect;

const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];
const DAY_MS = 24 * 60 * 60 * 1000;
/** Tasks a room's "Önceliğe göre açık işler" card lists. */
const OPEN_WORK_TOP = 5;

export interface DepartmentListOptions {
  /** Also list the rules someone switched off (board users; agents follow active rules only). */
  includeArchivedRules?: boolean;
  /**
   * The viewer's task read predicate (issueReadSqlCondition): tasks they may
   * not read are not counted in the rooms' stats or the company totals, as in
   * a room's open work. Every task counts when omitted.
   */
  readCondition?: SQL<boolean>;
}

function toStandingRule(row: StandingRuleRow): DepartmentStandingRule {
  return {
    id: row.id,
    body: row.body,
    createdByUserId: row.createdByUserId ?? null,
    createdAt: toIso(row.createdAt)!,
    archivedAt: toIso(row.archivedAt),
  };
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function toDepartment(row: DepartmentRow): Department {
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    description: row.description ?? null,
    color: row.color ?? null,
    leadAgentId: row.leadAgentId ?? null,
    sortOrder: row.sortOrder,
    archivedAt: toIso(row.archivedAt),
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
  };
}

export interface RoutingTarget {
  department: DepartmentRow | null;
  deciderUserIds: string[];
  /** How the deciders were found, for the activity log: the type's room, or the company owners. */
  source: "category" | "owners";
}

/** What a set of a room's agents or products changed, for the activity log. */
export interface RoomMembershipChange {
  previous: string[];
  added: string[];
  removed: string[];
  /** Agents or products that left another room for this one. */
  movedFrom: Array<{ id: string; departmentId: string }>;
}

export function departmentService(db: Db) {
  async function activeOwnerUserIds(companyId: string): Promise<string[]> {
    const rows = await db
      .select({ userId: companyMemberships.principalId })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
          eq(companyMemberships.membershipRole, "owner"),
        ),
      );
    return rows.map((row) => row.userId);
  }

  async function activeMemberUserIds(companyId: string, userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const rows = await db
      .select({ userId: companyMemberships.principalId })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
          inArray(companyMemberships.principalId, userIds),
        ),
      );
    return new Set(rows.map((row) => row.userId));
  }

  async function getById(id: string): Promise<DepartmentRow | null> {
    return db
      .select()
      .from(departments)
      .where(eq(departments.id, id))
      .then((rows) => rows[0] ?? null);
  }

  async function activeDepartments(companyId: string): Promise<DepartmentRow[]> {
    return db
      .select()
      .from(departments)
      .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)))
      .orderBy(asc(departments.sortOrder), asc(departments.name));
  }

  /** True once the company has an active department; until then Paperclip behaves as before. */
  async function isEnabled(companyId: string): Promise<boolean> {
    const rows = await db
      .select({ id: departments.id, key: departments.key, companyId: departments.companyId })
      .from(departments)
      .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)));
    // Only a real department row counts (a generic test double row has no key).
    return rows.some((row) => typeof row?.key === "string" && row.companyId === companyId);
  }

  /**
   * Deciders of a room who can answer: active members of the company whose
   * company role is not `viewer` (a viewer's writes are all refused, plan
   * §9.1). Fork (room setup): people who left or can only view are skipped,
   * so a room left without a decider sends its decisions to the owners.
   */
  async function deciderUserIds(departmentId: string): Promise<string[]> {
    const rows = await db
      .select({ userId: departmentMembers.userId })
      .from(departmentMembers)
      .innerJoin(
        companyMemberships,
        and(
          eq(companyMemberships.companyId, departmentMembers.companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, departmentMembers.userId),
          eq(companyMemberships.status, "active"),
          or(isNull(companyMemberships.membershipRole), ne(companyMemberships.membershipRole, "viewer")),
        ),
      )
      .where(and(eq(departmentMembers.departmentId, departmentId), eq(departmentMembers.role, "decider")));
    return Array.from(new Set(rows.map((row) => row.userId)));
  }

  /** Fork (room setup): the people among `userIds` whose company role cannot decide (viewers), with their names. */
  async function viewerPeople(companyId: string, userIds: string[]): Promise<Array<{ userId: string; name: string }>> {
    if (userIds.length === 0) return [];
    const rows = await db
      .select({ userId: companyMemberships.principalId, role: companyMemberships.membershipRole, name: authUsers.name })
      .from(companyMemberships)
      .leftJoin(authUsers, eq(authUsers.id, companyMemberships.principalId))
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
          inArray(companyMemberships.principalId, userIds),
        ),
      );
    return rows
      .filter((row) => !companyRoleCanDecide(row.role))
      .map((row) => ({ userId: row.userId, name: row.name?.trim() || row.userId }));
  }

  async function assertCompanyAgent(companyId: string, agentId: string) {
    const row = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw unprocessable("The lead agent must belong to this company", { code: "agent_not_in_company" });
  }

  // Fork (room setup): helpers of Settings › Odalar.

  /** After the company's last active room (rooms are ordered by sortOrder, then name). */
  async function nextSortOrder(companyId: string): Promise<number> {
    const [row] = await db
      .select({ max: sql<number | null>`max(${departments.sortOrder})` })
      .from(departments)
      .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)));
    const max = row?.max === null || row?.max === undefined ? null : Number(row.max);
    return max === null ? 0 : max + 10;
  }

  /** A room address made from the name that no room of the company uses yet, archived rooms included. */
  async function freeDepartmentKey(companyId: string, name: string): Promise<string> {
    const base = departmentKeyFromName(name);
    const taken = new Set(
      (await db.select({ key: departments.key }).from(departments).where(eq(departments.companyId, companyId))).map(
        (row) => row.key,
      ),
    );
    if (!taken.has(base)) return base;
    for (let n = 2; n < 1000; n += 1) {
      const suffix = `-${n}`;
      const candidate = `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`;
      if (!taken.has(candidate)) return candidate;
    }
    throw conflict("Bu adla yeni bir oda adresi bulunamadı; başka bir ad dene.", { code: "department_key_taken" });
  }

  /**
   * An agent works in one room, so it can lead only that room: an agent that
   * leads another active room cannot be put in this one (409
   * `agent_leads_other_room`; choose another lead there first).
   */
  async function assertNotLeadingOtherRoom(companyId: string, departmentId: string | null, agentIds: string[]) {
    if (agentIds.length === 0) return;
    const [clash] = await db
      .select({ id: departments.id, name: departments.name, leadAgentId: departments.leadAgentId })
      .from(departments)
      .where(
        and(
          eq(departments.companyId, companyId),
          isNull(departments.archivedAt),
          inArray(departments.leadAgentId, agentIds),
          departmentId ? ne(departments.id, departmentId) : undefined,
        ),
      )
      .orderBy(asc(departments.sortOrder), asc(departments.name))
      .limit(1);
    if (!clash?.leadAgentId) return;
    const agent = await db
      .select({ name: agents.name })
      .from(agents)
      .where(eq(agents.id, clash.leadAgentId))
      .then((rows) => rows[0] ?? null);
    const agentName = agent?.name ?? clash.leadAgentId;
    throw conflict(`${agentName} şu an başka bir odanın yöneticisi (${clash.name}); önce orada başka bir oda yöneticisi seç.`, {
      code: "agent_leads_other_room",
      params: { agentId: clash.leadAgentId, agentName, departmentId: clash.id, departmentName: clash.name },
    });
  }

  /**
   * The lead works in its room: puts the agent among the room's agents,
   * taking it out of any other room (an agent sits in one room). Returns the
   * room it left, if any.
   */
  async function placeAgentInRoom(department: DepartmentRow, agentId: string): Promise<string | null> {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({ departmentId: departmentAgents.departmentId })
        .from(departmentAgents)
        .where(eq(departmentAgents.agentId, agentId));
      if (current?.departmentId === department.id) return null;
      if (current) await tx.delete(departmentAgents).where(eq(departmentAgents.agentId, agentId));
      await tx.insert(departmentAgents).values({ companyId: department.companyId, departmentId: department.id, agentId });
      return current?.departmentId ?? null;
    });
  }

  async function departmentOfAgent(agentId: string): Promise<DepartmentRow | null> {
    return db
      .select({ department: departments })
      .from(departmentAgents)
      .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
      .where(and(eq(departmentAgents.agentId, agentId), isNull(departments.archivedAt)))
      .then((rows) => rows[0]?.department ?? null);
  }

  async function departmentOfProject(projectId: string): Promise<DepartmentRow | null> {
    return db
      .select({ department: departments })
      .from(departmentProjects)
      .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
      .where(and(eq(departmentProjects.projectId, projectId), isNull(departments.archivedAt)))
      .then((rows) => rows[0]?.department ?? null);
  }

  /**
   * Fork (owner decision 2026-12-03): the active room of each agent in one, with that room's manager agent
   * (`leadAgentId`). Agents in no room or in an archived room are not listed.
   */
  async function agentRooms(companyId: string): Promise<Map<string, { departmentId: string; leadAgentId: string | null }>> {
    const rows = await db
      .select({ agentId: departmentAgents.agentId, departmentId: departments.id, leadAgentId: departments.leadAgentId })
      .from(departmentAgents)
      .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
      .where(and(eq(departmentAgents.companyId, companyId), isNull(departments.archivedAt)));
    return new Map(rows.map((row) => [row.agentId, { departmentId: row.departmentId, leadAgentId: row.leadAgentId }]));
  }

  /** The manager agent of each active room, keyed by that agent (an agent leads at most one room). */
  async function leadRooms(companyId: string): Promise<Map<string, string>> {
    const rows = await db
      .select({ id: departments.id, leadAgentId: departments.leadAgentId })
      .from(departments)
      .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)));
    return new Map(
      rows.filter((row): row is { id: string; leadAgentId: string } => Boolean(row.leadAgentId)).map((row) => [row.leadAgentId, row.id]),
    );
  }

  /**
   * Fork (owner decision 2026-12-03, one place for the agent tree): who an agent may report to. An agent of a
   * room reports to an agent of the same room (to nobody only while the room has no manager agent); the room's
   * manager agent reports to the manager agent of another active room, or to nobody. An agent in no room is not
   * limited (nor is every agent of a company without rooms). Null when `reportsTo` is allowed.
   */
  async function managerRuleProblem(
    companyId: string,
    agentId: string,
    reportsTo: string | null,
  ): Promise<{ code: RoomManagerRuleCode; message: string; params: Record<string, unknown> } | null> {
    const rooms = await agentRooms(companyId);
    const own = rooms.get(agentId);
    if (!own) return null;
    if (own.leadAgentId === agentId) {
      if (reportsTo === null) return null;
      const managerLeads = (await leadRooms(companyId)).get(reportsTo);
      if (managerLeads && managerLeads !== own.departmentId) return null;
      return {
        code: "room_lead_manager_not_lead",
        message: "Bir odanın yöneticisi ajan, başka bir odanın yöneticisi ajana bağlanır ya da kimseye bağlı olmaz.",
        params: { agentId, reportsTo, departmentId: own.departmentId },
      };
    }
    if (reportsTo === null) {
      if (!own.leadAgentId) return null;
      return {
        code: "room_agent_manager_required",
        message: "Odadaki bir ajan kendi odasındaki birine bağlıdır; en azından odanın yöneticisi ajana bağla.",
        params: { agentId, departmentId: own.departmentId, leadAgentId: own.leadAgentId },
      };
    }
    if (rooms.get(reportsTo)?.departmentId === own.departmentId) return null;
    return {
      code: "room_agent_manager_outside_room",
      message: "Odadaki bir ajan yalnız kendi odasındaki birine bağlanabilir; başka odadaki birine bağlamak için önce ajanı o odaya taşı.",
      params: { agentId, reportsTo, departmentId: own.departmentId },
    };
  }

  /**
   * Fork (owner decision 2026-12-03): the manager changes that put `candidateIds` back inside the rule after a
   * room change. Only agents that are not their room's manager agent are moved, each to its room's manager agent;
   * nothing is written here (the route applies them through the agent service, which keeps its own checks).
   */
  async function managerRepairs(
    companyId: string,
    candidateIds: readonly string[],
  ): Promise<Array<{ agentId: string; from: string | null; to: string }>> {
    if (candidateIds.length === 0) return [];
    const rooms = await agentRooms(companyId);
    const rows = await db
      .select({ id: agents.id, reportsTo: agents.reportsTo, status: agents.status })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), inArray(agents.id, Array.from(new Set(candidateIds)))));
    const repairs: Array<{ agentId: string; from: string | null; to: string }> = [];
    for (const row of rows) {
      if (row.status === "terminated" || row.status === "pending_approval") continue;
      const own = rooms.get(row.id);
      if (!own?.leadAgentId || own.leadAgentId === row.id) continue;
      const managerRoom = row.reportsTo ? rooms.get(row.reportsTo)?.departmentId : undefined;
      if (managerRoom === own.departmentId) continue;
      repairs.push({ agentId: row.id, from: row.reportsTo ?? null, to: own.leadAgentId });
    }
    return repairs;
  }

  /** The agents of the company that report to one of `managerIds`. */
  async function reportsOf(companyId: string, managerIds: readonly string[]): Promise<string[]> {
    if (managerIds.length === 0) return [];
    const rows = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), inArray(agents.reportsTo, Array.from(new Set(managerIds)))));
    return rows.map((row) => row.id);
  }

  /**
   * `doneByRoom` is `doneLast24hByDepartment` when the caller has it already
   * (the list reads it once for the rooms and the company totals).
   */
  async function summaries(
    companyId: string,
    rows: DepartmentRow[],
    options: DepartmentListOptions = {},
    doneByRoom?: Record<string, number>,
  ): Promise<DepartmentSummary[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const ruleScope = options.includeArchivedRules
      ? inArray(departmentStandingRules.departmentId, ids)
      : and(inArray(departmentStandingRules.departmentId, ids), isNull(departmentStandingRules.archivedAt));
    const [memberRows, agentRows, projectRows, categoryRows, ruleRows] = await Promise.all([
      db
        .select({
          departmentId: departmentMembers.departmentId,
          userId: departmentMembers.userId,
          role: departmentMembers.role,
          name: authUsers.name,
        })
        .from(departmentMembers)
        .leftJoin(authUsers, eq(authUsers.id, departmentMembers.userId))
        .where(inArray(departmentMembers.departmentId, ids)),
      db
        .select({
          departmentId: departmentAgents.departmentId,
          id: agents.id,
          name: agents.name,
          title: agents.title,
          status: agents.status,
          reportsTo: agents.reportsTo,
        })
        .from(departmentAgents)
        .innerJoin(agents, eq(agents.id, departmentAgents.agentId))
        .where(inArray(departmentAgents.departmentId, ids)),
      db
        .select({ departmentId: departmentProjects.departmentId, id: projects.id, name: projects.name })
        .from(departmentProjects)
        .innerJoin(projects, eq(projects.id, departmentProjects.projectId))
        .where(inArray(departmentProjects.departmentId, ids)),
      db
        .select({ departmentId: departmentDecisionCategories.departmentId, category: departmentDecisionCategories.category })
        .from(departmentDecisionCategories)
        .where(inArray(departmentDecisionCategories.departmentId, ids)),
      db
        .select()
        .from(departmentStandingRules)
        .where(ruleScope)
        .orderBy(asc(departmentStandingRules.createdAt)),
    ]);

    const leadIds = rows.map((row) => row.leadAgentId).filter((id): id is string => Boolean(id));
    const leadRows = leadIds.length
      ? await db
        .select({ id: agents.id, name: agents.name, title: agents.title, status: agents.status })
        .from(agents)
        .where(inArray(agents.id, leadIds))
      : [];
    const leads = new Map(leadRows.map((row) => [row.id, row]));

    const pendingRouteRows = await db
      .select({ departmentId: decisionRoutes.departmentId, count: sql<number>`count(*)::int` })
      .from(decisionRoutes)
      .leftJoin(
        issueThreadInteractions,
        and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
      )
      .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
      .where(
        and(
          eq(decisionRoutes.companyId, companyId),
          inArray(decisionRoutes.departmentId, ids),
          or(eq(issueThreadInteractions.status, "pending"), eq(approvals.status, "pending")),
        ),
      )
      .groupBy(decisionRoutes.departmentId);
    const pendingByDepartment = new Map(pendingRouteRows.map((row) => [row.departmentId, Number(row.count)]));

    // Tasks done in the last 24 hours count once, in one room (the room of the
    // agent who did it, else its product's room), exactly as the Building's
    // "by room" split counts them, so a room shows one number everywhere.
    const doneToday =
      doneByRoom ?? (await doneLast24hByDepartment(companyId, new Date(Date.now() - DAY_MS), options.readCondition));
    // Open tasks of each room's scope (room-scope.ts), the same tasks its open work and waits read.
    const openByRoom = await openTasksByRoom(
      companyId,
      rows.map((row) =>
        toRoomScope(row, {
          projectIds: projectRows.filter((project) => project.departmentId === row.id).map((project) => project.id),
          agentIds: agentRows.filter((agent) => agent.departmentId === row.id).map((agent) => agent.id),
          categories: categoryRows.filter((category) => category.departmentId === row.id).map((category) => category.category),
        }),
      ),
      options.readCondition,
    );
    const issueStats = new Map<string, { open: number; doneToday: number }>(
      rows.map((row) => [row.id, { open: openByRoom.get(row.id) ?? 0, doneToday: doneToday[row.id] ?? 0 }]),
    );

    return rows.map((row) => {
      const deptAgents: DepartmentAgentSummary[] = agentRows
        .filter((agent) => agent.departmentId === row.id)
        .map((agent) => ({
          id: agent.id,
          name: agent.name,
          title: agent.title ?? null,
          status: agent.status,
          reportsTo: agent.reportsTo ?? null,
        }));
      const lead = row.leadAgentId ? leads.get(row.leadAgentId) : undefined;
      const stats = issueStats.get(row.id) ?? { open: 0, doneToday: 0 };
      return {
        ...toDepartment(row),
        leadAgent: lead ? { id: lead.id, name: lead.name, title: lead.title ?? null, status: lead.status } : null,
        members: memberRows
          .filter((member) => member.departmentId === row.id)
          .map((member) => ({
            userId: member.userId,
            name: member.name ?? null,
            role: member.role as DepartmentMemberRole,
          })),
        agents: deptAgents,
        projects: projectRows
          .filter((project) => project.departmentId === row.id)
          .map((project) => ({ id: project.id, name: project.name })),
        categories: categoryRows
          .filter((category) => category.departmentId === row.id)
          .map((category) => category.category as DecisionCategory),
        standingRules: ruleRows
          .filter((rule) => rule.departmentId === row.id && !rule.archivedAt)
          .map(toStandingRule),
        ...(options.includeArchivedRules
          ? {
            // Most recently switched off first.
            archivedStandingRules: ruleRows
              .filter((rule) => rule.departmentId === row.id && rule.archivedAt)
              .sort((a, b) => b.archivedAt!.getTime() - a.archivedAt!.getTime())
              .map(toStandingRule),
          }
          : {}),
        stats: {
          runningAgents: deptAgents.filter((agent) => agent.status === "running").length,
          pendingDecisions: pendingByDepartment.get(row.id) ?? 0,
          doneToday: stats.doneToday,
          openTasks: stats.open,
        },
      };
    });
  }

  /**
   * Open tasks of each room (room-scope.ts) from one read: like the
   * dashboard, hidden tasks and chat conversations are not work, and tasks
   * the viewer may not read are not counted. A task can count in two rooms.
   */
  async function openTasksByRoom(
    companyId: string,
    scopes: RoomScope[],
    readCondition?: SQL<boolean>,
  ): Promise<Map<string, number>> {
    if (scopes.length === 0) return new Map();
    const conditions = scopes.map((scope) => roomTaskCondition(scope));
    const fields: Record<string, SQL<number>> = {};
    conditions.forEach((condition, index) => {
      fields[`room${index}`] = sql<number>`count(*) filter (where ${condition})`.mapWith(Number);
    });
    const [row] = await db
      .select(fields)
      .from(issues)
      .where(
        and(
          eq(issues.companyId, companyId),
          notInArray(issues.status, CLOSED_ISSUE_STATUSES),
          executionIssueCondition(),
          readCondition,
          or(...conditions),
        ),
      );
    return new Map(scopes.map((scope, index) => [scope.id, Number(row?.[`room${index}`] ?? 0)]));
  }

  /**
   * Tasks finished in the last 24 hours by room, each task in one room only:
   * the room of the agent who did it, else its product's room. Tasks in no
   * room are left out, so the parts never add up to more than the total.
   * Tasks the viewer may not read (`readCondition`) are not counted.
   */
  async function doneLast24hByDepartment(
    companyId: string,
    since: Date,
    readCondition?: SQL<boolean>,
  ): Promise<Record<string, number>> {
    const [doneRows, agentRooms, projectRooms] = await Promise.all([
      db
        .select({ assigneeAgentId: issues.assigneeAgentId, projectId: issues.projectId })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, companyId),
            eq(issues.status, "done"),
            gte(issues.completedAt, since),
            executionIssueCondition(),
            readCondition,
          ),
        ),
      db
        .select({ agentId: departmentAgents.agentId, departmentId: departmentAgents.departmentId })
        .from(departmentAgents)
        .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
        .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt))),
      db
        .select({ projectId: departmentProjects.projectId, departmentId: departmentProjects.departmentId })
        .from(departmentProjects)
        .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
        .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt))),
    ]);
    const roomOfAgent = new Map(agentRooms.map((row) => [row.agentId, row.departmentId]));
    const roomOfProject = new Map(projectRooms.map((row) => [row.projectId, row.departmentId]));
    const counts: Record<string, number> = {};
    for (const row of doneRows) {
      const room =
        (row.assigneeAgentId ? roomOfAgent.get(row.assigneeAgentId) : undefined) ??
        (row.projectId ? roomOfProject.get(row.projectId) : undefined);
      if (room) counts[room] = (counts[room] ?? 0) + 1;
    }
    return counts;
  }

  /**
   * Company-wide counts, each task, decision and agent once (room open-task
   * stats can share a task). Tasks the viewer may not read (`readCondition`)
   * are not counted.
   */
  async function companyTotals(
    companyId: string,
    doneByRoomKnown?: Record<string, number>,
    readCondition?: SQL<boolean>,
  ): Promise<DepartmentsTotals> {
    const since = new Date(Date.now() - DAY_MS);
    const count = (rows: Array<{ count: number }>) => Number(rows[0]?.count ?? 0);
    const [runningAgents, pendingDecisions, doneLast24h, openTasks, doneByRoom] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.status, "running")))
        .then(count),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(decisionRoutes)
        .leftJoin(
          issueThreadInteractions,
          and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
        )
        .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
        .where(
          and(
            eq(decisionRoutes.companyId, companyId),
            or(eq(issueThreadInteractions.status, "pending"), eq(approvals.status, "pending")),
          ),
        )
        .then(count),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, companyId),
            eq(issues.status, "done"),
            gte(issues.completedAt, since),
            executionIssueCondition(),
            readCondition,
          ),
        )
        .then(count),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, companyId),
            notInArray(issues.status, CLOSED_ISSUE_STATUSES),
            executionIssueCondition(),
            readCondition,
          ),
        )
        .then(count),
      doneByRoomKnown ?? doneLast24hByDepartment(companyId, since, readCondition),
    ]);
    return { runningAgents, pendingDecisions, doneLast24h, doneLast24hByDepartment: doneByRoom, openTasks };
  }

  /**
   * A room's open tasks by priority and the first few: the room's tasks
   * (room-scope.ts: of its products, of its agents, and linked to its open
   * releases and campaigns), each once, as its stats count them.
   * `readCondition` is the caller's task privacy filter
   * (`issueReadSqlCondition`): tasks they may not read are neither listed
   * nor counted.
   */
  async function openWork(
    department: DepartmentRow,
    options: { readCondition?: SQL<boolean> } = {},
  ): Promise<DepartmentOpenWork> {
    const byPriority = Object.fromEntries(DEPARTMENT_OPEN_WORK_PRIORITIES.map((priority) => [priority, 0])) as
      DepartmentOpenWork["byPriority"];
    const [scope] = await loadRoomScopes(db, [department]);
    if (!scope) return { departmentId: department.id, total: 0, byPriority, top: [] };
    const where = and(
      eq(issues.companyId, department.companyId),
      notInArray(issues.status, CLOSED_ISSUE_STATUSES),
      executionIssueCondition(),
      roomTaskCondition(scope),
      options.readCondition,
    );
    const priorityRank = sql`case ${issues.priority} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`;
    const [countRows, topRows] = await Promise.all([
      db
        .select({ priority: issues.priority, count: sql<number>`count(*)::int` })
        .from(issues)
        .where(where)
        .groupBy(issues.priority),
      db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          priority: issues.priority,
          status: issues.status,
          assigneeAgentName: agents.name,
        })
        .from(issues)
        .leftJoin(agents, eq(agents.id, issues.assigneeAgentId))
        .where(where)
        .orderBy(priorityRank, desc(issues.updatedAt))
        .limit(OPEN_WORK_TOP),
    ]);
    let total = 0;
    for (const row of countRows) {
      const count = Number(row.count);
      total += count;
      if ((DEPARTMENT_OPEN_WORK_PRIORITIES as readonly string[]).includes(row.priority)) {
        byPriority[row.priority as keyof DepartmentOpenWork["byPriority"]] += count;
      }
    }
    return {
      departmentId: department.id,
      total,
      byPriority,
      top: topRows.map((row) => ({
        id: row.id,
        identifier: row.identifier ?? null,
        title: row.title,
        priority: row.priority,
        status: row.status,
        assigneeAgentName: row.assigneeAgentName ?? null,
      })),
    };
  }

  const api = {
    getById,
    isEnabled,
    activeOwnerUserIds,
    deciderUserIds,
    companyTotals,
    openWork,

    async list(companyId: string, options: DepartmentListOptions = {}): Promise<DepartmentsResponse> {
      const rows = await activeDepartments(companyId);
      const categoryRows = await db
        .select({ category: departmentDecisionCategories.category, departmentId: departmentDecisionCategories.departmentId })
        .from(departmentDecisionCategories)
        .where(eq(departmentDecisionCategories.companyId, companyId));
      const categoryRoutes: DepartmentsResponse["categoryRoutes"] = {};
      for (const row of categoryRows) {
        if ((DECISION_CATEGORIES as readonly string[]).includes(row.category)) {
          categoryRoutes[row.category as DecisionCategory] = row.departmentId;
        }
      }
      // A company without rooms gets no totals: nothing shows them, and the sidebar asks every company.
      // The rooms and the totals share one "done in 24 hours by room" count.
      const doneByRoom =
        rows.length > 0
          ? await doneLast24hByDepartment(companyId, new Date(Date.now() - DAY_MS), options.readCondition)
          : {};
      const [summaryList, totals] = await Promise.all([
        summaries(companyId, rows, options, doneByRoom),
        rows.length > 0 ? companyTotals(companyId, doneByRoom, options.readCondition) : Promise.resolve(null),
      ]);
      return {
        companyId,
        enabled: rows.length > 0,
        departments: summaryList,
        categoryRoutes,
        ...(totals ? { totals } : {}),
      };
    },

    async summary(id: string, options: DepartmentListOptions = {}): Promise<DepartmentSummary | null> {
      const row = await getById(id);
      if (!row) return null;
      const [summary] = await summaries(row.companyId, [row], options);
      return summary ?? null;
    },

    /**
     * Fork (room setup): without a `key` the address is made from the name; without a
     * `sortOrder` the room goes after the last one. A lead agent also works in the room
     * (it leaves any other room); an agent that leads another room is refused (409).
     */
    async create(companyId: string, input: CreateDepartment): Promise<DepartmentRow> {
      const key = input.key ?? (await freeDepartmentKey(companyId, input.name));
      const existing = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.companyId, companyId), eq(departments.key, key)))
        .then((rows) => rows[0] ?? null);
      if (existing) throw conflict(`A department with key "${key}" already exists`, { code: "department_key_taken" });
      if (input.leadAgentId) {
        await assertCompanyAgent(companyId, input.leadAgentId);
        await assertNotLeadingOtherRoom(companyId, null, [input.leadAgentId]);
      }
      const [row] = await db
        .insert(departments)
        .values({
          companyId,
          key,
          name: input.name,
          description: input.description ?? null,
          color: input.color ?? null,
          leadAgentId: input.leadAgentId ?? null,
          sortOrder: input.sortOrder ?? (await nextSortOrder(companyId)),
        })
        .returning();
      if (row!.leadAgentId) await placeAgentInRoom(row!, row!.leadAgentId);
      return row!;
    },

    /**
     * Fork (room setup): a new lead agent also works in the room (it leaves any other
     * room) while the room is active; an agent that leads another active room is
     * refused (409 `agent_leads_other_room`). Archive checks are the route's part.
     */
    async update(id: string, input: UpdateDepartment): Promise<DepartmentRow> {
      const existing = await getById(id);
      if (!existing) throw notFound("Department not found");
      if (input.key && input.key !== existing.key) {
        const clash = await db
          .select({ id: departments.id })
          .from(departments)
          .where(and(eq(departments.companyId, existing.companyId), eq(departments.key, input.key)))
          .then((rows) => rows[0] ?? null);
        if (clash) throw conflict(`A department with key "${input.key}" already exists`, { code: "department_key_taken" });
      }
      if (input.leadAgentId) {
        await assertCompanyAgent(existing.companyId, input.leadAgentId);
        if (input.leadAgentId !== existing.leadAgentId) {
          await assertNotLeadingOtherRoom(existing.companyId, existing.id, [input.leadAgentId]);
        }
      }
      const patch: Partial<typeof departments.$inferInsert> = { updatedAt: new Date() };
      if (input.key !== undefined) patch.key = input.key;
      if (input.name !== undefined) patch.name = input.name;
      if (input.description !== undefined) patch.description = input.description;
      if (input.color !== undefined) patch.color = input.color;
      if (input.leadAgentId !== undefined) patch.leadAgentId = input.leadAgentId;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
      if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;
      const [row] = await db.update(departments).set(patch).where(eq(departments.id, id)).returning();
      if (input.leadAgentId && row && !row.archivedAt) await placeAgentInRoom(row, input.leadAgentId);
      return row!;
    },

    /**
     * Returns the people the room had before and whether anything changed, for
     * the activity log. Fork (room setup): a viewer cannot be a decider (422
     * `decider_cannot_decide`): a viewer answers nothing, so the room's
     * decisions would wait for escalation.
     */
    async setMembers(department: DepartmentRow, input: SetDepartmentMembers) {
      const userIds = Array.from(new Set(input.members.map((member) => member.userId)));
      const active = await activeMemberUserIds(department.companyId, userIds);
      const missing = userIds.filter((userId) => !active.has(userId));
      if (missing.length > 0) {
        throw unprocessable("Every department member must be an active member of this company", {
          code: "member_not_active",
          missing,
          params: { missing },
        });
      }
      const byUser = new Map(input.members.map((member) => [member.userId, member.role]));
      const deciderIds = [...byUser.entries()].filter(([, role]) => role === "decider").map(([userId]) => userId);
      const viewers = await viewerPeople(department.companyId, deciderIds);
      if (viewers.length > 0) {
        const names = viewers.map((person) => person.name);
        throw unprocessable(
          `İzleyici rolündeki kişi karar veremez: ${names.join(", ")}. Onu üye yap ya da önce şirketteki rolünü değiştir.`,
          { code: "decider_cannot_decide", params: { userIds: viewers.map((person) => person.userId), names } },
        );
      }
      const previous = await db
        .select({ userId: departmentMembers.userId, role: departmentMembers.role })
        .from(departmentMembers)
        .where(eq(departmentMembers.departmentId, department.id));
      const changed =
        previous.length !== byUser.size || previous.some((row) => byUser.get(row.userId) !== row.role);
      if (changed) {
        await db.transaction(async (tx) => {
          await tx.delete(departmentMembers).where(eq(departmentMembers.departmentId, department.id));
          if (byUser.size > 0) {
            await tx.insert(departmentMembers).values(
              [...byUser.entries()].map(([userId, role]) => ({
                companyId: department.companyId,
                departmentId: department.id,
                userId,
                role,
              })),
            );
          }
        });
      }
      return {
        previous: previous.map((row) => ({ userId: row.userId, role: row.role as DepartmentMemberRole })),
        changed,
      };
    },

    /**
     * Fork (room setup): the room's lead agent always stays among its agents (it is
     * added when left out), and an agent that leads another active room is refused
     * (409 `agent_leads_other_room`). Returns what changed, for the activity log.
     */
    async setAgents(department: DepartmentRow, agentIds: string[]): Promise<RoomMembershipChange & { leadKept: boolean }> {
      const unique = Array.from(new Set(agentIds));
      const leadKept = Boolean(department.leadAgentId && !department.archivedAt && !unique.includes(department.leadAgentId));
      if (leadKept) unique.push(department.leadAgentId!);
      if (unique.length > 0) {
        const rows = await db
          .select({ id: agents.id })
          .from(agents)
          .where(and(eq(agents.companyId, department.companyId), inArray(agents.id, unique)));
        if (rows.length !== unique.length) {
          throw unprocessable("Every agent must belong to this company", { code: "agent_not_in_company" });
        }
        await assertNotLeadingOtherRoom(department.companyId, department.id, unique);
      }
      const current = unique.length
        ? await db
          .select({ agentId: departmentAgents.agentId, departmentId: departmentAgents.departmentId })
          .from(departmentAgents)
          .where(
            or(
              eq(departmentAgents.departmentId, department.id),
              and(eq(departmentAgents.companyId, department.companyId), inArray(departmentAgents.agentId, unique)),
            ),
          )
        : await db
          .select({ agentId: departmentAgents.agentId, departmentId: departmentAgents.departmentId })
          .from(departmentAgents)
          .where(eq(departmentAgents.departmentId, department.id));
      const previous = current.filter((row) => row.departmentId === department.id).map((row) => row.agentId);
      const added = unique.filter((id) => !previous.includes(id));
      const removed = previous.filter((id) => !unique.includes(id));
      // Fork (room setup): the same list again changes nothing (and the route logs nothing).
      if (added.length > 0 || removed.length > 0) {
        await db.transaction(async (tx) => {
          await tx.delete(departmentAgents).where(eq(departmentAgents.departmentId, department.id));
          if (unique.length > 0) {
            // An agent sits in one room: moving it here takes it out of any other.
            await tx
              .delete(departmentAgents)
              .where(and(eq(departmentAgents.companyId, department.companyId), inArray(departmentAgents.agentId, unique)));
            await tx.insert(departmentAgents).values(
              unique.map((agentId) => ({ companyId: department.companyId, departmentId: department.id, agentId })),
            );
          }
        });
      }
      return {
        previous,
        added,
        removed,
        movedFrom: current
          .filter((row) => row.departmentId !== department.id)
          .map((row) => ({ id: row.agentId, departmentId: row.departmentId })),
        leadKept,
      };
    },

    /** Returns what changed, for the activity log. */
    async setProjects(department: DepartmentRow, projectIds: string[]): Promise<RoomMembershipChange> {
      const unique = Array.from(new Set(projectIds));
      if (unique.length > 0) {
        const rows = await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.companyId, department.companyId), inArray(projects.id, unique)));
        if (rows.length !== unique.length) {
          throw unprocessable("Every project must belong to this company", { code: "project_not_in_company" });
        }
      }
      const current = await db
        .select({ projectId: departmentProjects.projectId, departmentId: departmentProjects.departmentId })
        .from(departmentProjects)
        .where(
          unique.length
            ? or(
              eq(departmentProjects.departmentId, department.id),
              and(eq(departmentProjects.companyId, department.companyId), inArray(departmentProjects.projectId, unique)),
            )
            : eq(departmentProjects.departmentId, department.id),
        );
      const previous = current.filter((row) => row.departmentId === department.id).map((row) => row.projectId);
      const added = unique.filter((id) => !previous.includes(id));
      const removed = previous.filter((id) => !unique.includes(id));
      // Fork (room setup): the same list again changes nothing (and the route logs nothing).
      if (added.length > 0 || removed.length > 0) {
        await db.transaction(async (tx) => {
          await tx.delete(departmentProjects).where(eq(departmentProjects.departmentId, department.id));
          if (unique.length > 0) {
            await tx
              .delete(departmentProjects)
              .where(and(eq(departmentProjects.companyId, department.companyId), inArray(departmentProjects.projectId, unique)));
            await tx.insert(departmentProjects).values(
              unique.map((projectId) => ({ companyId: department.companyId, departmentId: department.id, projectId })),
            );
          }
        });
      }
      return {
        previous,
        added,
        removed,
        movedFrom: current
          .filter((row) => row.departmentId !== department.id)
          .map((row) => ({ id: row.projectId, departmentId: row.departmentId })),
      };
    },

    async setCategoryRoutes(companyId: string, input: SetDecisionCategoryRoutes) {
      const categories = input.routes.map((route) => route.category);
      if (new Set(categories).size !== categories.length) {
        throw unprocessable("Each decision category can be routed to one department only");
      }
      const departmentIds = Array.from(new Set(input.routes.map((route) => route.departmentId)));
      if (departmentIds.length > 0) {
        const rows = await db
          .select({ id: departments.id })
          .from(departments)
          .where(and(eq(departments.companyId, companyId), inArray(departments.id, departmentIds), isNull(departments.archivedAt)));
        if (rows.length !== departmentIds.length) throw unprocessable("Every department must be an active department of this company");
      }
      await db.transaction(async (tx) => {
        await tx.delete(departmentDecisionCategories).where(eq(departmentDecisionCategories.companyId, companyId));
        if (input.routes.length > 0) {
          await tx.insert(departmentDecisionCategories).values(
            input.routes.map((route) => ({ companyId, departmentId: route.departmentId, category: route.category })),
          );
        }
      });
    },

    async createStandingRule(department: DepartmentRow, body: string, userId: string | null) {
      const [row] = await db
        .insert(departmentStandingRules)
        .values({ companyId: department.companyId, departmentId: department.id, body, createdByUserId: userId })
        .returning();
      return row!;
    },

    async getStandingRule(id: string) {
      return db
        .select()
        .from(departmentStandingRules)
        .where(eq(departmentStandingRules.id, id))
        .then((rows) => rows[0] ?? null);
    },

    /**
     * Changes a rule's text, or switches it off (`archived: true`) or back on.
     * Switching off a rule that is already off keeps the time it went off.
     */
    async updateStandingRule(rule: StandingRuleRow, input: { body?: string; archived?: boolean }) {
      const patch: Partial<typeof departmentStandingRules.$inferInsert> = { updatedAt: new Date() };
      if (input.body !== undefined) patch.body = input.body;
      if (input.archived !== undefined) patch.archivedAt = input.archived ? (rule.archivedAt ?? new Date()) : null;
      const [row] = await db
        .update(departmentStandingRules)
        .set(patch)
        .where(eq(departmentStandingRules.id, rule.id))
        .returning();
      return row ?? null;
    },

    async isDecider(departmentId: string, userId: string): Promise<boolean> {
      const row = await db
        .select({ id: departmentMembers.id })
        .from(departmentMembers)
        .where(
          and(
            eq(departmentMembers.departmentId, departmentId),
            eq(departmentMembers.userId, userId),
            eq(departmentMembers.role, "decider"),
          ),
        )
        .then((rows) => rows[0] ?? null);
      return row !== null;
    },

    departmentOfAgent,
    departmentOfProject,
    // Fork (2026-12-03): the agent tree rule and who may change which room.
    agentRooms,
    managerRuleProblem,
    managerRepairs,
    reportsOf,

    /**
     * Fork (owner decision 2026-12-03): the active rooms the viewer may change: every room for owners and
     * admins (`isAdmin`), else the rooms where the viewer is a Sorumlu who can decide (an active decider who is
     * not a viewer).
     */
    async manageableRoomIds(companyId: string, viewer: { isAdmin: boolean; userId: string | null }): Promise<string[]> {
      const rooms = await activeDepartments(companyId);
      if (viewer.isAdmin) return rooms.map((room) => room.id);
      if (!viewer.userId) return [];
      const ids: string[] = [];
      for (const room of rooms) {
        if ((await deciderUserIds(room.id)).includes(viewer.userId)) ids.push(room.id);
      }
      return ids;
    },

    /**
     * Fork (owner decision 2026-12-03): the manager changes a room's new manager agent brings, computed after the
     * room was saved (nothing is written here; apply them in this order). The new manager agent takes the previous
     * one's manager when that fits the rule, else keeps its own when it fits, else reports to nobody; the previous
     * one, when it stays in the room, reports to the new one; managers of other rooms that reported to the previous
     * one report to the new one; agents of the room the new one left that reported to it go to that room's manager.
     */
    async leadChangeRepairs(input: {
      companyId: string;
      departmentId: string;
      previousLeadId: string | null;
      newLeadId: string;
      leftDepartmentId: string | null;
    }): Promise<Array<{ agentId: string; from: string | null; to: string | null }>> {
      const { companyId, departmentId, previousLeadId, newLeadId, leftDepartmentId } = input;
      const ids = previousLeadId && previousLeadId !== newLeadId ? [newLeadId, previousLeadId] : [newLeadId];
      const rows = await db
        .select({ id: agents.id, reportsTo: agents.reportsTo })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), inArray(agents.id, ids)));
      const managerOf = new Map(rows.map((row) => [row.id, row.reportsTo ?? null]));
      const changes: Array<{ agentId: string; from: string | null; to: string | null }> = [];
      const ownManager = managerOf.get(newLeadId) ?? null;
      const choices = previousLeadId && previousLeadId !== newLeadId ? [managerOf.get(previousLeadId) ?? null, ownManager] : [ownManager];
      let target: string | null = null;
      for (const choice of choices) {
        if (choice === newLeadId) continue;
        if (!(await managerRuleProblem(companyId, newLeadId, choice))) {
          target = choice;
          break;
        }
      }
      if (target !== ownManager) changes.push({ agentId: newLeadId, from: ownManager, to: target });
      if (previousLeadId && previousLeadId !== newLeadId) {
        const rooms = await agentRooms(companyId);
        const previousManager = managerOf.get(previousLeadId) ?? null;
        if (rooms.get(previousLeadId)?.departmentId === departmentId && previousManager !== newLeadId) {
          changes.push({ agentId: previousLeadId, from: previousManager, to: newLeadId });
        }
        const leads = await leadRooms(companyId);
        const reports = await db
          .select({ id: agents.id })
          .from(agents)
          .where(and(eq(agents.companyId, companyId), eq(agents.reportsTo, previousLeadId)));
        for (const report of reports) {
          const ledRoom = leads.get(report.id);
          if (report.id !== newLeadId && ledRoom && ledRoom !== departmentId) {
            changes.push({ agentId: report.id, from: previousLeadId, to: newLeadId });
          }
        }
      }
      if (leftDepartmentId) {
        const rooms = await agentRooms(companyId);
        const leftBehind = (await reportsOf(companyId, [newLeadId])).filter(
          (id) => rooms.get(id)?.departmentId === leftDepartmentId,
        );
        changes.push(...(await managerRepairs(companyId, leftBehind)));
      }
      return changes;
    },

    /** The active room of each of `projectIds` that is in one (a product sits in at most one room). */
    async projectRooms(companyId: string, projectIds: readonly string[]): Promise<Map<string, string>> {
      if (projectIds.length === 0) return new Map();
      const rows = await db
        .select({ projectId: departmentProjects.projectId, departmentId: departments.id })
        .from(departmentProjects)
        .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
        .where(
          and(
            eq(departmentProjects.companyId, companyId),
            inArray(departmentProjects.projectId, Array.from(new Set(projectIds))),
            isNull(departments.archivedAt),
          ),
        );
      return new Map(rows.map((row) => [row.projectId, row.departmentId]));
    },

    /** Fork (room setup): the agent leads an active room of the company other than `departmentId`. */
    async leadsOtherActiveRoom(companyId: string, departmentId: string, agentId: string): Promise<boolean> {
      const row = await db
        .select({ id: departments.id })
        .from(departments)
        .where(
          and(
            eq(departments.companyId, companyId),
            isNull(departments.archivedAt),
            eq(departments.leadAgentId, agentId),
            ne(departments.id, departmentId),
          ),
        )
        .then((rows) => rows[0] ?? null);
      return row !== null;
    },

    /**
     * Applies a ready-made structure (rooms, category routing, people, lead
     * agents) to a company. Safe to run again: existing rooms are kept and
     * updated, and only the rooms named in `people` get their people replaced.
     */
    async applyPreset(
      companyId: string,
      input: ApplyOrganizationPreset,
      options: DepartmentListOptions = {},
    ): Promise<DepartmentsResponse> {
      const preset = ORGANIZATION_PRESETS[input.preset];
      if (!preset) throw unprocessable(`Unknown preset "${input.preset}"`, { presets: Object.keys(ORGANIZATION_PRESETS) });
      const roomKeys = new Set(preset.rooms.map((room) => room.key));
      for (const entry of [...(input.people ?? []), ...(input.leads ?? [])]) {
        if (!roomKeys.has(entry.roomKey)) throw unprocessable(`Room "${entry.roomKey}" is not part of preset "${input.preset}"`);
      }
      const byKey = new Map<string, DepartmentRow>();
      for (const [index, room] of preset.rooms.entries()) {
        let row = await db
          .select()
          .from(departments)
          .where(and(eq(departments.companyId, companyId), eq(departments.key, room.key)))
          .then((rows) => rows[0] ?? null);
        if (!row) {
          [row] = await db
            .insert(departments)
            .values({
              companyId,
              key: room.key,
              name: room.name,
              description: room.description,
              color: room.color,
              sortOrder: index * 10,
            })
            .returning();
        } else if (row.archivedAt) {
          [row] = await db
            .update(departments)
            .set({ archivedAt: null, updatedAt: new Date() })
            .where(eq(departments.id, row.id))
            .returning();
        }
        byKey.set(room.key, row!);
      }
      const routes = preset.rooms.flatMap((room) =>
        room.categories.map((category) => ({ category, departmentId: byKey.get(room.key)!.id })),
      );
      await db.transaction(async (tx) => {
        const categories = routes.map((route) => route.category);
        await tx
          .delete(departmentDecisionCategories)
          .where(and(eq(departmentDecisionCategories.companyId, companyId), inArray(departmentDecisionCategories.category, categories)));
        await tx
          .insert(departmentDecisionCategories)
          .values(routes.map((route) => ({ companyId, departmentId: route.departmentId, category: route.category })));
      });
      const peopleByRoom = new Map<string, Array<{ userId: string; role: DepartmentMemberRole }>>();
      for (const person of input.people ?? []) {
        const list = peopleByRoom.get(person.roomKey) ?? [];
        list.push({ userId: person.userId, role: person.role });
        peopleByRoom.set(person.roomKey, list);
      }
      for (const [roomKey, members] of peopleByRoom.entries()) {
        await api.setMembers(byKey.get(roomKey)!, { members });
      }
      for (const lead of input.leads ?? []) {
        const room = byKey.get(lead.roomKey)!;
        await assertCompanyAgent(companyId, lead.agentId);
        await db.update(departments).set({ leadAgentId: lead.agentId, updatedAt: new Date() }).where(eq(departments.id, room.id));
        await db.transaction(async (tx) => {
          await tx.delete(departmentAgents).where(eq(departmentAgents.agentId, lead.agentId));
          await tx.insert(departmentAgents).values({ companyId, departmentId: room.id, agentId: lead.agentId });
        });
      }
      return api.list(companyId, options);
    },

    /**
     * Who decides a question (Fork, owner decision 2026-12-03: one rule): the
     * Sorumlu people (deciders) of the room that holds the question's type. A
     * question without a type, a type no active room holds, or a room without
     * a Sorumlu who can answer goes to the company owners. Deciders who left
     * the company or are viewers do not count (they cannot answer). The room an
     * agent names, the asking agent's room and the task's product room no
     * longer pick the room (never used in VPNProjects: 72 of 72 by type).
     */
    async resolveRoutingTarget(
      companyId: string,
      input: { category?: DecisionCategory | null },
    ): Promise<RoutingTarget> {
      let department: DepartmentRow | null = null;
      if (input.category) {
        department = await db
          .select({ department: departments })
          .from(departmentDecisionCategories)
          .innerJoin(departments, eq(departments.id, departmentDecisionCategories.departmentId))
          .where(
            and(
              eq(departmentDecisionCategories.companyId, companyId),
              eq(departmentDecisionCategories.category, input.category),
              isNull(departments.archivedAt),
            ),
          )
          .then((rows) => rows[0]?.department ?? null);
      }
      let deciders = department ? await deciderUserIds(department.id) : [];
      const source: RoutingTarget["source"] = department && deciders.length > 0 ? "category" : "owners";
      if (deciders.length === 0) deciders = await activeOwnerUserIds(companyId);
      return { department, deciderUserIds: Array.from(new Set(deciders)), source };
    },
  };
  return api;
}

export type DepartmentService = ReturnType<typeof departmentService>;
