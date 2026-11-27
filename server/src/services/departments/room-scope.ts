/**
 * Fork: a room's tasks. One definition for everything a room counts or lists,
 * so its numbers agree (plan §7.12): its stats ("Açık görevler" on its card
 * and page), its open work ("Önceliğe göre açık işler") and its waits
 * ("Bekleyen işler", flow-waits.ts).
 *
 * A task is the room's when it is
 * - a task of one of the room's products (department_projects);
 * - assigned to one of the room's agents (department_agents); or
 * - linked to one of the room's open releases and campaigns: items assigned to
 *   the room, items of its products that have no room and, for the room that
 *   decides marketing questions, every campaign. Archived items and finished
 *   ones (ROADMAP_TERMINAL_STATUSES: released, finished, stopped, cancelled)
 *   do not count, as on the room page.
 *
 * A task can be the work of two rooms (its product's room and its agent's
 * room, or a campaign of the creative room that the marketing room sees too);
 * company totals count it once.
 *
 * The conditions are SQL on `issues`, for a query that reads that table; who
 * may read which task (issueReadSqlCondition) and which tasks are work at all
 * (executionIssueCondition) are the caller's part.
 */
import { and, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  departmentAgents,
  departmentDecisionCategories,
  departmentProjects,
  departments,
  issues,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import { ROADMAP_TERMINAL_STATUSES } from "@paperclipai/shared";

type DepartmentRow = typeof departments.$inferSelect;

const FINISHED_ITEM_STATUSES: string[] = [...ROADMAP_TERMINAL_STATUSES];

/** What decides which tasks are a room's. */
export interface RoomScope {
  id: string;
  key: string;
  name: string;
  color: string | null;
  sortOrder: number;
  leadAgentId: string | null;
  projectIds: string[];
  agentIds: string[];
  /** The room decides marketing questions, so every campaign is its campaign (as on its page). */
  marketing: boolean;
}

/** The scope of a room whose products, agents and decision categories the caller has read already. */
export function toRoomScope(
  row: DepartmentRow,
  parts: { projectIds: string[]; agentIds: string[]; categories: readonly string[] },
): RoomScope {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    color: row.color ?? null,
    sortOrder: row.sortOrder,
    leadAgentId: row.leadAgentId ?? null,
    projectIds: Array.from(new Set(parts.projectIds)),
    agentIds: Array.from(new Set(parts.agentIds)),
    marketing: parts.categories.includes("marketing"),
  };
}

/** Products, agents, marketing duty and lead of each room, in the rows' order. */
export async function loadRoomScopes(db: Db, rows: DepartmentRow[]): Promise<RoomScope[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [projectRows, agentRows, marketingRows] = await Promise.all([
    db
      .select({ departmentId: departmentProjects.departmentId, projectId: departmentProjects.projectId })
      .from(departmentProjects)
      .where(inArray(departmentProjects.departmentId, ids)),
    db
      .select({ departmentId: departmentAgents.departmentId, agentId: departmentAgents.agentId })
      .from(departmentAgents)
      .where(inArray(departmentAgents.departmentId, ids)),
    db
      .select({ departmentId: departmentDecisionCategories.departmentId })
      .from(departmentDecisionCategories)
      .where(
        and(inArray(departmentDecisionCategories.departmentId, ids), eq(departmentDecisionCategories.category, "marketing")),
      ),
  ]);
  const marketing = new Set(marketingRows.map((row) => row.departmentId));
  return rows.map((row) =>
    toRoomScope(row, {
      projectIds: projectRows.filter((project) => project.departmentId === row.id).map((project) => project.projectId),
      agentIds: agentRows.filter((agent) => agent.departmentId === row.id).map((agent) => agent.agentId),
      categories: marketing.has(row.id) ? ["marketing"] : [],
    }),
  );
}

/** A release or campaign the room page still lists: not archived and not finished. */
export function openRoadmapItemCondition(): SQL {
  return and(isNull(roadmapItems.archivedAt), notInArray(roadmapItems.status, FINISHED_ITEM_STATUSES))!;
}

/** The task is linked to an open release or campaign (and, if given, one that matches `item`). */
export function linkedToOpenRoadmapItem(item?: SQL): SQL {
  return sql`exists (
    select 1 from ${roadmapItemIssues}
    inner join ${roadmapItems} on ${roadmapItems.id} = ${roadmapItemIssues.roadmapItemId}
      and ${roadmapItems.companyId} = ${roadmapItemIssues.companyId}
    where ${roadmapItemIssues.issueId} = ${issues.id}
      and ${roadmapItemIssues.companyId} = ${issues.companyId}
      and ${openRoadmapItemCondition()}
      ${item ? sql`and (${item})` : sql``}
  )`;
}

/** The room's open releases and campaigns (as SQL on `roadmap_items`). */
function roomItemCondition(room: RoomScope): SQL {
  return or(
    eq(roadmapItems.departmentId, room.id),
    room.projectIds.length > 0
      ? and(isNull(roadmapItems.departmentId), inArray(roadmapItems.projectId, room.projectIds))
      : undefined,
    room.marketing ? eq(roadmapItems.kind, "campaign") : undefined,
  )!;
}

/** A task of the room: of its products, assigned to its agents, or linked to its open releases and campaigns. */
export function roomTaskCondition(room: RoomScope): SQL {
  return or(
    room.projectIds.length > 0 ? inArray(issues.projectId, room.projectIds) : undefined,
    room.agentIds.length > 0 ? inArray(issues.assigneeAgentId, room.agentIds) : undefined,
    linkedToOpenRoadmapItem(roomItemCondition(room)),
  )!;
}
