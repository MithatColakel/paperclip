/**
 * Fork (design revisions): who works on a product's design (plan §7.12,
 * §7.14; decisions 27, 29).
 *
 * - designer: the agent a screen comment wakes and the proposal task goes to;
 * - builder: the agent an approved design goes to as a build task;
 * - decision type: `design` (the creative room decides) or `technical`
 *   (internal panels such as the Control Center, plan default 20);
 * - coordinator: derived, never stored: among the active rooms that list the
 *   product and have a lead, the lead of the room with the lowest order. It
 *   approves the build before release (the build task's approval stage).
 *
 * One `project_design_roles` row per product (migration 0388). Designer and
 * builder are agents of the same company that are not terminated; a role
 * whose agent was terminated later reads as not set.
 */
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, departmentProjects, departments, projectDesignRoles } from "@paperclipai/db";
import type {
  DesignDecisionCategory,
  DesignRoleAgent,
  ProjectDesignRoles,
  SetProjectDesignRoles,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";

type RolesRow = typeof projectDesignRoles.$inferSelect;

/** The stored roles of a product, as the activity log records them. */
export interface DesignRolesValues {
  designerAgentId: string | null;
  builderAgentId: string | null;
  decisionCategory: DesignDecisionCategory;
  designSiteUrl: string | null;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asCategory(value: string | null | undefined): DesignDecisionCategory {
  return value === "technical" ? "technical" : "design";
}

export function valuesOf(row: RolesRow | null): DesignRolesValues | null {
  if (!row) return null;
  return {
    designerAgentId: row.designerAgentId ?? null,
    builderAgentId: row.builderAgentId ?? null,
    decisionCategory: asCategory(row.decisionCategory),
    designSiteUrl: row.designSiteUrl ?? null,
  };
}

export function designRolesService(db: Db) {
  async function getRow(projectId: string): Promise<RolesRow | null> {
    return db
      .select()
      .from(projectDesignRoles)
      .where(eq(projectDesignRoles.projectId, projectId))
      .then((rows) => rows.find((row) => row?.projectId === projectId) ?? null);
  }

  /** The company's agents among `ids` that are not terminated, by id. */
  async function activeAgents(companyId: string, ids: Array<string | null | undefined>): Promise<Map<string, DesignRoleAgent>> {
    const wanted = Array.from(new Set(ids.filter((id): id is string => Boolean(id))));
    if (wanted.length === 0) return new Map();
    const rows = await db
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(and(inArray(agents.id, wanted), eq(agents.companyId, companyId), ne(agents.status, "terminated")));
    return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name }]));
  }

  /**
   * The lead of the first active room (lowest order) that lists the product
   * and has a lead who is not terminated; null when there is none.
   */
  async function coordinatorFor(companyId: string, projectId: string): Promise<DesignRoleAgent | null> {
    const [row] = await db
      .select({ id: agents.id, name: agents.name })
      .from(departmentProjects)
      .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
      .innerJoin(agents, eq(agents.id, departments.leadAgentId))
      .where(
        and(
          eq(departmentProjects.companyId, companyId),
          eq(departmentProjects.projectId, projectId),
          eq(departments.companyId, companyId),
          isNull(departments.archivedAt),
          eq(agents.companyId, companyId),
          ne(agents.status, "terminated"),
        ),
      )
      .orderBy(asc(departments.sortOrder), asc(departments.createdAt))
      .limit(1);
    return row ? { id: row.id, name: row.name } : null;
  }

  async function get(project: { id: string; companyId: string }): Promise<ProjectDesignRoles> {
    const row = await getRow(project.id);
    const [names, coordinator] = await Promise.all([
      activeAgents(project.companyId, [row?.designerAgentId, row?.builderAgentId]),
      coordinatorFor(project.companyId, project.id),
    ]);
    return {
      projectId: project.id,
      designer: row?.designerAgentId ? names.get(row.designerAgentId) ?? null : null,
      builder: row?.builderAgentId ? names.get(row.builderAgentId) ?? null : null,
      coordinator,
      decisionCategory: asCategory(row?.decisionCategory),
      designSiteUrl: row?.designSiteUrl ?? null,
      updatedAt: toIso(row?.updatedAt),
    };
  }

  return {
    getRow,
    get,
    coordinatorFor,

    /**
     * Saves a product's roles (a full replace). Designer and builder must be
     * agents of the product's company that are not terminated (422
     * `design_role_agent_invalid`, `params.field`). Returns the new roles and
     * the values they replaced (null for a product without roles).
     */
    async set(
      project: { id: string; companyId: string },
      input: SetProjectDesignRoles,
      userId: string | null,
    ): Promise<{ roles: ProjectDesignRoles; previous: DesignRolesValues | null; next: DesignRolesValues }> {
      const known = await activeAgents(project.companyId, [input.designerAgentId, input.builderAgentId]);
      for (const field of ["designerAgentId", "builderAgentId"] as const) {
        const agentId = input[field];
        if (agentId && !known.has(agentId)) {
          throw unprocessable("Seçilen ajan bu şirkette çalışmıyor.", {
            code: "design_role_agent_invalid",
            params: { field, agentId },
          });
        }
      }
      const previous = valuesOf(await getRow(project.id));
      const next: DesignRolesValues = {
        designerAgentId: input.designerAgentId ?? null,
        builderAgentId: input.builderAgentId ?? null,
        decisionCategory: asCategory(input.decisionCategory),
        designSiteUrl: input.designSiteUrl ?? null,
      };
      const now = new Date();
      await db
        .insert(projectDesignRoles)
        .values({ companyId: project.companyId, projectId: project.id, ...next, updatedByUserId: userId, updatedAt: now })
        .onConflictDoUpdate({
          target: projectDesignRoles.projectId,
          set: { ...next, updatedByUserId: userId, updatedAt: now },
        });
      return { roles: await get(project), previous, next };
    },
  };
}

export type DesignRolesService = ReturnType<typeof designRolesService>;
