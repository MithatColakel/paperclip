/**
 * Fork (room setup): what Settings › Odalar needs beyond the room list
 * (plan §3, §4, §7.5, §9.2; decisions 1–3, defaults 17–21):
 *
 * - `settings`: who decides each decision type now, the company owners (who
 *   decide for a room without deciders), the fixed answer times, the
 *   archived rooms, the people rooms name who do not count (they left the
 *   company, or are viewers named as deciders) and, for room managers, the
 *   company roles of the active people;
 * - `setupPreview`: what applying a preset would do to this company;
 * - `setCategories`: the decision types one room decides (each type belongs to
 *   one room, so a type moved here leaves its old room);
 * - `reorder`: the order of the active rooms;
 * - `archiveBlockers` / `archive`: a room is archived only once it holds no
 *   decision types, agents, products, open releases, open tasks or pending
 *   decisions, unless the archive is forced (then its types lose their room).
 *
 * Company boundaries, permissions and the activity log are the route's part.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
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
  departments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  DECISION_CATEGORIES,
  DECISION_TIMING,
  ORGANIZATION_PRESETS,
  companyRoleCanDecide,
  decisionRoutingFromRooms,
  describeDecisionRouting,
  hasArchiveBlockers,
  type DeciderSkipReason,
  type DecisionCategory,
  type DecisionCenterPerson,
  type DecisionRoutingRoomInput,
  type DepartmentArchiveBlockers,
  type DepartmentMemberRole,
  type DepartmentSettingsMemberRole,
  type DepartmentSettingsResponse,
  type OrganizationSetupPreview,
  type RoadmapItemKind,
} from "@paperclipai/shared";
import { badRequest, conflict, unprocessable } from "../../errors.js";
import { executionIssueCondition } from "../issue-visibility.js";
import { loadRoomScopes, openRoadmapItemCondition, roomTaskCondition } from "./room-scope.js";

type DepartmentRow = typeof departments.$inferSelect;

const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function isDecisionCategory(value: string): value is DecisionCategory {
  return (DECISION_CATEGORIES as readonly string[]).includes(value);
}

export interface CategoryChange {
  categories: DecisionCategory[];
  added: DecisionCategory[];
  removed: DecisionCategory[];
  /** Types that left another room for this one. */
  moved: Array<{ category: DecisionCategory; fromDepartmentId: string; fromName: string }>;
}

export interface ArchiveOutcome {
  department: DepartmentRow;
  /** False when the room was archived already (nothing changed, nothing to log). */
  changed: boolean;
  /** The room still held something and the archive was forced. */
  forced: boolean;
  releasedCategories: DecisionCategory[];
  blockers: DepartmentArchiveBlockers | null;
}

export function roomSetupService(db: Db) {
  async function ownerPeople(companyId: string): Promise<DecisionCenterPerson[]> {
    const rows = await db
      .select({ userId: companyMemberships.principalId, name: authUsers.name })
      .from(companyMemberships)
      .leftJoin(authUsers, eq(authUsers.id, companyMemberships.principalId))
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
          eq(companyMemberships.membershipRole, "owner"),
        ),
      )
      .orderBy(asc(companyMemberships.createdAt));
    return rows.map((row) => ({ userId: row.userId, name: row.name ?? null }));
  }

  /**
   * People of the given rooms with their names and why each does not count,
   * if so (`skip`): `left` when they are no longer an active member of the
   * company, `cannot_decide` for a decider whose company role is `viewer`.
   * The router (departments.deciderUserIds) skips the same people.
   */
  async function roomPeople(roomIds: string[]) {
    if (roomIds.length === 0) return [];
    const rows = await db
      .select({
        departmentId: departmentMembers.departmentId,
        userId: departmentMembers.userId,
        role: departmentMembers.role,
        name: authUsers.name,
        membershipStatus: companyMemberships.status,
        membershipRole: companyMemberships.membershipRole,
      })
      .from(departmentMembers)
      .leftJoin(authUsers, eq(authUsers.id, departmentMembers.userId))
      .leftJoin(
        companyMemberships,
        and(
          eq(companyMemberships.companyId, departmentMembers.companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, departmentMembers.userId),
        ),
      )
      .where(inArray(departmentMembers.departmentId, roomIds));
    return rows.map((row) => {
      const skip: DeciderSkipReason | null =
        row.membershipStatus !== "active"
          ? "left"
          : row.role === "decider" && !companyRoleCanDecide(row.membershipRole)
            ? "cannot_decide"
            : null;
      return { departmentId: row.departmentId, userId: row.userId, role: row.role, name: row.name, skip };
    });
  }

  function membersOf(roomId: string, people: Awaited<ReturnType<typeof roomPeople>>) {
    return people
      .filter((person) => person.departmentId === roomId)
      .map((person) => ({ userId: person.userId, name: person.name ?? null, role: person.role, skip: person.skip }));
  }

  function roomsWithPeople(
    rows: Array<Pick<DepartmentRow, "id" | "key" | "name" | "color">>,
    people: Awaited<ReturnType<typeof roomPeople>>,
  ): Array<DecisionRoutingRoomInput & { id: string }> {
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      color: row.color ?? null,
      members: membersOf(row.id, people),
    }));
  }

  /** The company roles of its active people (for the room editor; the route sends them to room managers only). */
  async function memberRoles(companyId: string): Promise<DepartmentSettingsMemberRole[]> {
    const rows = await db
      .select({ userId: companyMemberships.principalId, membershipRole: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
        ),
      )
      .orderBy(asc(companyMemberships.createdAt));
    return rows.map((row) => ({ userId: row.userId, membershipRole: row.membershipRole ?? null }));
  }

  /** Category → the active room that decides it (archived rooms decide nothing). */
  async function activeCategoryRoutes(companyId: string) {
    const rows = await db
      .select({ category: departmentDecisionCategories.category, departmentId: departmentDecisionCategories.departmentId })
      .from(departmentDecisionCategories)
      .innerJoin(departments, eq(departments.id, departmentDecisionCategories.departmentId))
      .where(and(eq(departmentDecisionCategories.companyId, companyId), isNull(departments.archivedAt)));
    const routes: Partial<Record<DecisionCategory, string>> = {};
    for (const row of rows) if (isDecisionCategory(row.category)) routes[row.category] = row.departmentId;
    return routes;
  }

  async function activeRooms(companyId: string): Promise<DepartmentRow[]> {
    return db
      .select()
      .from(departments)
      .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)))
      .orderBy(asc(departments.sortOrder), asc(departments.name));
  }

  /**
   * What the room still holds. `readCondition` is the caller's task privacy
   * filter: tasks they may not read are not counted.
   */
  async function archiveBlockers(
    department: DepartmentRow,
    options: { readCondition?: SQL<boolean> } = {},
  ): Promise<DepartmentArchiveBlockers> {
    const [categoryRows, agentRows, projectRows, itemRows, pendingRows, [scope]] = await Promise.all([
      db
        .select({ category: departmentDecisionCategories.category })
        .from(departmentDecisionCategories)
        .where(eq(departmentDecisionCategories.departmentId, department.id)),
      db
        .select({ id: agents.id, name: agents.name })
        .from(departmentAgents)
        .innerJoin(agents, eq(agents.id, departmentAgents.agentId))
        .where(eq(departmentAgents.departmentId, department.id))
        .orderBy(asc(agents.name)),
      db
        .select({ id: projects.id, name: projects.name })
        .from(departmentProjects)
        .innerJoin(projects, eq(projects.id, departmentProjects.projectId))
        .where(eq(departmentProjects.departmentId, department.id))
        .orderBy(asc(projects.name)),
      db
        .select({ id: roadmapItems.id, kind: roadmapItems.kind, title: roadmapItems.title })
        .from(roadmapItems)
        .where(
          and(
            eq(roadmapItems.companyId, department.companyId),
            eq(roadmapItems.departmentId, department.id),
            openRoadmapItemCondition(),
          ),
        )
        .orderBy(asc(roadmapItems.title)),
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
            eq(decisionRoutes.companyId, department.companyId),
            eq(decisionRoutes.departmentId, department.id),
            or(eq(issueThreadInteractions.status, "pending"), eq(approvals.status, "pending")),
          ),
        ),
      loadRoomScopes(db, [department]),
    ]);
    const [openRow] = scope
      ? await db
        .select({ count: sql<number>`count(*)::int` })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, department.companyId),
            notInArray(issues.status, CLOSED_ISSUE_STATUSES),
            executionIssueCondition(),
            roomTaskCondition(scope),
            options.readCondition,
          ),
        )
      : [];
    return {
      categories: categoryRows.map((row) => row.category).filter(isDecisionCategory),
      agents: agentRows.map((row) => ({ id: row.id, name: row.name })),
      projects: projectRows.map((row) => ({ id: row.id, name: row.name })),
      roadmapItems: itemRows.map((row) => ({ id: row.id, kind: row.kind as RoadmapItemKind, title: row.title })),
      openTasks: Number(openRow?.count ?? 0),
      pendingDecisions: Number(pendingRows[0]?.count ?? 0),
    };
  }

  return {
    /**
     * `canManage`: the caller may change rooms; only then are the company roles
     * (`memberRoles`) sent, as upstream shows them only to people who manage members.
     */
    async settings(
      companyId: string,
      options: { canManage: boolean; manageableRoomIds?: string[] },
    ): Promise<DepartmentSettingsResponse> {
      const [rooms, archived, routes, owners, roles] = await Promise.all([
        activeRooms(companyId),
        db
          .select({
            id: departments.id,
            key: departments.key,
            name: departments.name,
            color: departments.color,
            archivedAt: departments.archivedAt,
          })
          .from(departments)
          .where(and(eq(departments.companyId, companyId), isNotNull(departments.archivedAt)))
          .orderBy(desc(departments.archivedAt), asc(departments.name)),
        activeCategoryRoutes(companyId),
        ownerPeople(companyId),
        options.canManage ? memberRoles(companyId) : Promise.resolve([]),
      ]);
      const people = await roomPeople(rooms.map((room) => room.id));
      return {
        companyId,
        enabled: rooms.length > 0,
        canManage: options.canManage,
        manageableRoomIds: options.manageableRoomIds ?? (options.canManage ? rooms.map((room) => room.id) : []),
        owners,
        routing: decisionRoutingFromRooms({ departments: roomsWithPeople(rooms, people), categoryRoutes: routes }, owners),
        timing: DECISION_TIMING,
        archivedDepartments: archived.map((row) => ({
          id: row.id,
          key: row.key,
          name: row.name,
          color: row.color ?? null,
          archivedAt: toIso(row.archivedAt!),
        })),
        memberRoles: roles,
        skippedRoomPeople: people
          .filter((person) => person.skip !== null)
          .map((person) => ({
            departmentId: person.departmentId,
            userId: person.userId,
            name: person.name ?? null,
            role: person.role as DepartmentMemberRole,
            reason: person.skip!,
          })),
      };
    },

    /**
     * What `applyPreset` would do now, without changing anything: which preset
     * rooms it creates, keeps or opens again (a kept room keeps its name,
     * colour and people), which decision types leave a room the company has,
     * and who decides each type right after (rooms without people: the owners).
     */
    async setupPreview(companyId: string, presetKey: string): Promise<OrganizationSetupPreview> {
      const preset = ORGANIZATION_PRESETS[presetKey];
      if (!preset) {
        throw badRequest(`Unknown preset "${presetKey}"`, {
          code: "invalid_query",
          params: { presets: Object.keys(ORGANIZATION_PRESETS) },
        });
      }
      const presetKeys = preset.rooms.map((room) => room.key);
      const [existing, categoryRows, owners] = await Promise.all([
        db
          .select()
          .from(departments)
          .where(and(eq(departments.companyId, companyId), inArray(departments.key, presetKeys))),
        db
          .select({
            category: departmentDecisionCategories.category,
            departmentId: departments.id,
            key: departments.key,
            name: departments.name,
            archivedAt: departments.archivedAt,
          })
          .from(departmentDecisionCategories)
          .innerJoin(departments, eq(departments.id, departmentDecisionCategories.departmentId))
          .where(eq(departmentDecisionCategories.companyId, companyId)),
        ownerPeople(companyId),
      ]);
      const byKey = new Map(existing.map((row) => [row.key, row]));
      const people = await roomPeople(existing.map((row) => row.id));
      const projected = new Map(
        preset.rooms.map((room) => {
          const row = byKey.get(room.key);
          const input: DecisionRoutingRoomInput = {
            id: row?.id ?? null,
            key: room.key,
            name: row?.name ?? room.name,
            color: row?.color ?? room.color,
            members: row ? membersOf(row.id, people) : [],
          };
          return [room.key, input];
        }),
      );
      const categoryMoves: OrganizationSetupPreview["categoryMoves"] = [];
      const categoryRooms: Partial<Record<DecisionCategory, DecisionRoutingRoomInput | null>> = {};
      const current = new Map(
        categoryRows.filter((row) => isDecisionCategory(row.category)).map((row) => [row.category as DecisionCategory, row]),
      );
      // Types the preset does not name stay in their room (archived rooms decide nothing).
      const keptPeople = await roomPeople(
        Array.from(
          new Set(categoryRows.filter((row) => !row.archivedAt && !presetKeys.includes(row.key)).map((row) => row.departmentId)),
        ),
      );
      for (const category of DECISION_CATEGORIES) {
        const target = preset.rooms.find((room) => room.categories.includes(category));
        const now = current.get(category);
        if (target) {
          categoryRooms[category] = projected.get(target.key)!;
          if (now && !now.archivedAt && now.key !== target.key) {
            categoryMoves.push({ category, from: { id: now.departmentId, key: now.key, name: now.name }, toKey: target.key });
          }
        } else if (now && !now.archivedAt) {
          categoryRooms[category] =
            projected.get(now.key) ?? {
              id: now.departmentId,
              key: now.key,
              name: now.name,
              color: null,
              members: membersOf(now.departmentId, keptPeople),
            };
        } else {
          categoryRooms[category] = null;
        }
      }
      return {
        companyId,
        preset: presetKey,
        name: preset.name,
        rooms: preset.rooms.map((room) => {
          const row = byKey.get(room.key);
          return {
            ...room,
            categories: [...room.categories],
            state: !row ? "new" : row.archivedAt ? "archived" : "active",
            departmentId: row?.id ?? null,
          };
        }),
        categoryMoves,
        routing: describeDecisionRouting({ categoryRooms, owners }),
        owners,
        timing: DECISION_TIMING,
      };
    },

    /**
     * Sets the decision types `department` decides. Types it no longer lists
     * lose their room; listed types held by another room move here (one room
     * per type, the database keeps it so).
     */
    async setCategories(department: DepartmentRow, categories: DecisionCategory[]): Promise<CategoryChange> {
      if (department.archivedAt) {
        throw conflict("Bu oda arşivlenmiş; karar türü almadan önce geri aç.", { code: "department_archived" });
      }
      const wanted = Array.from(new Set(categories));
      const current = await db
        .select({
          category: departmentDecisionCategories.category,
          departmentId: departmentDecisionCategories.departmentId,
          name: departments.name,
        })
        .from(departmentDecisionCategories)
        .innerJoin(departments, eq(departments.id, departmentDecisionCategories.departmentId))
        .where(eq(departmentDecisionCategories.companyId, department.companyId));
      const own = current.filter((row) => row.departmentId === department.id).map((row) => row.category);
      const added = wanted.filter((category) => !own.includes(category));
      const removed = own.filter(isDecisionCategory).filter((category) => !wanted.includes(category));
      const moved = current
        .filter((row) => isDecisionCategory(row.category) && added.includes(row.category) && row.departmentId !== department.id)
        .map((row) => ({ category: row.category as DecisionCategory, fromDepartmentId: row.departmentId, fromName: row.name }));
      if (added.length > 0 || removed.length > 0) {
        await db.transaction(async (tx) => {
          if (removed.length > 0) {
            await tx
              .delete(departmentDecisionCategories)
              .where(
                and(
                  eq(departmentDecisionCategories.departmentId, department.id),
                  inArray(departmentDecisionCategories.category, removed),
                ),
              );
          }
          if (added.length > 0) {
            await tx
              .delete(departmentDecisionCategories)
              .where(
                and(
                  eq(departmentDecisionCategories.companyId, department.companyId),
                  inArray(departmentDecisionCategories.category, added),
                ),
              );
            await tx.insert(departmentDecisionCategories).values(
              added.map((category) => ({ companyId: department.companyId, departmentId: department.id, category })),
            );
          }
        });
      }
      return { categories: wanted, added, removed, moved };
    },

    /**
     * Puts the company's active rooms in the given order (`sortOrder` 0, 10,
     * 20…). The list names every active room once: a duplicate is 422
     * `room_order_invalid`, a missing, unknown or archived room 409
     * `room_order_stale` (the caller's list is out of date).
     */
    async reorder(companyId: string, departmentIds: string[]): Promise<{ changed: boolean; previous: string[] }> {
      if (new Set(departmentIds).size !== departmentIds.length) {
        throw unprocessable("Bir oda sırada iki kez geçiyor.", { code: "room_order_invalid" });
      }
      const rooms = await activeRooms(companyId);
      const previous = rooms.map((room) => room.id);
      const known = new Set(previous);
      const missing = previous.filter((id) => !departmentIds.includes(id));
      const unknown = departmentIds.filter((id) => !known.has(id));
      if (missing.length > 0 || unknown.length > 0) {
        throw conflict("Odalar bu arada değişmiş; listeyi yenileyip yeniden sırala.", {
          code: "room_order_stale",
          params: { missing, unknown },
        });
      }
      if (previous.join(",") === departmentIds.join(",")) return { changed: false, previous };
      const now = new Date();
      await db.transaction(async (tx) => {
        for (const [index, id] of departmentIds.entries()) {
          await tx
            .update(departments)
            .set({ sortOrder: index * 10, updatedAt: now })
            .where(and(eq(departments.id, id), eq(departments.companyId, companyId)));
        }
      });
      return { changed: true, previous };
    },

    archiveBlockers,

    /**
     * Archives a room once it holds nothing (409 `department_not_empty` with
     * `blockers` otherwise). `force` archives it anyway: its decision types
     * then have no room, its agents and products stay attached (inactive) and
     * come back with it, and its pending decisions stay with their deciders.
     * A room archived already is left as it is.
     */
    async archive(
      department: DepartmentRow,
      options: { force?: boolean; readCondition?: SQL<boolean> } = {},
    ): Promise<ArchiveOutcome> {
      if (department.archivedAt) {
        return { department, changed: false, forced: false, releasedCategories: [], blockers: null };
      }
      const blockers = await archiveBlockers(department, { readCondition: options.readCondition });
      const blocked = hasArchiveBlockers(blockers);
      if (blocked && !options.force) {
        throw conflict(
          "Bu odada hâlâ karar türleri, ajanlar, ürünler ya da açık işler var; önce onları başka bir odaya taşı.",
          { code: "department_not_empty", blockers },
        );
      }
      const now = new Date();
      const row = await db.transaction(async (tx) => {
        if (blockers.categories.length > 0) {
          await tx.delete(departmentDecisionCategories).where(eq(departmentDecisionCategories.departmentId, department.id));
        }
        const [updated] = await tx
          .update(departments)
          .set({ archivedAt: now, updatedAt: now })
          .where(eq(departments.id, department.id))
          .returning();
        return updated!;
      });
      return { department: row, changed: true, forced: blocked, releasedCategories: blockers.categories, blockers };
    },
  };
}

export type RoomSetupService = ReturnType<typeof roomSetupService>;
