/**
 * Fork (flow-waits): work that waits in a room's flow, so it cannot sit
 * unnoticed. Plan §7.12 and decision 27
 * (doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md): approved work goes
 * straight to the agent who builds it and the coordinator approves the result
 * at the end, so a task with no owner, or build work parked with a
 * coordinator, is a wait the room must see.
 *
 * Two lists, for one room and for the whole company:
 *
 * - unassigned ("Sahipsiz işler"): open tasks (backlog or todo) of the room
 *   (room-scope.ts: of its products, or linked to its open releases and
 *   campaigns; the clause for its agents' tasks never matches here) with no
 *   assignee at all (no agent and no person);
 * - coordinator ("Koordinatörde bekleyen işler"): open tasks (backlog or
 *   todo) assigned to the room's lead agent that are build work (linked to an
 *   open release or campaign) and have not moved for more than
 *   DEPARTMENT_COORDINATOR_IDLE_HOURS hours.
 *
 * The room's releases and campaigns are the open ones its page lists: items
 * assigned to the room, items of the room's products that have no room, and,
 * for the room that decides marketing questions, every campaign. Archived
 * items and finished ones (ROADMAP_TERMINAL_STATUSES: released, finished,
 * stopped, cancelled) count neither here nor as build work, as on the room
 * page. The room's stats and open work use the same room scope, so the room
 * page's numbers agree. The company lists hold every task of the rooms' lists
 * once, so a task in two rooms counts once there.
 *
 * When a wait began: the task row keeps no assignment or status time, so it
 * is the later of the task's creation and the last change the activity log
 * records for it: an assignee change for the unassigned list, an assignee or
 * status change ("moved") for the coordinator list. What counts as a logged
 * change (lastChangeSql):
 * - an `issue.updated` row whose receipt shows the field really changed: the
 *   issue PATCH's `changes`, or `_previous` next to a different new value at
 *   the top or in a plugin's `patch`; a row with no receipt at all counts for
 *   the fields it names, because its writer set them (a reopen, a recovery
 *   assignment);
 * - a hand-off or runner reassignment that changed hands (`issue.reassigned`,
 *   unless `changed` is false);
 * - a checkout or a release (they set or clear the assignee and the status);
 * - for the coordinator list, a tree restore, for the restored root task.
 * Comments and other edits never count. A change with no activity row of its
 * own is not seen: tasks below the root of a tree restore (the restore logs
 * one row on the root) and any write that logs nothing. Such a task's wait
 * counts from its creation or its last logged change.
 *
 * Each list is one query: the start of every waiting task's wait is computed
 * once (a subquery), and the count, the longest waits and the per-room
 * numbers all come from that result. The agent work page reads the company
 * lists on every refresh.
 *
 * Read-only. Hidden tasks and chat conversations are not work
 * (executionIssueCondition), and tasks the viewer may not read (their
 * issueReadSqlCondition) are neither counted nor listed, like the room's open
 * work. The routes also refuse callers outside upstream's company-wide read
 * boundary (`company_scope:read`, e.g. low-trust agents).
 */
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, departments, issues, roadmapItemIssues, roadmapItems } from "@paperclipai/db";
import {
  DEPARTMENT_COORDINATOR_IDLE_HOURS,
  DEPARTMENT_FLOW_WAIT_STATUSES,
  DEPARTMENT_FLOW_WAIT_MAX_LIMIT,
  DEPARTMENT_FLOW_WAIT_TOP,
  type CompanyFlowWaitList,
  type CompanyFlowWaits,
  type DepartmentFlowWaits,
  type FlowWaitList,
  type FlowWaitRoomCount,
  type FlowWaitSinceBasis,
  type FlowWaitTask,
  type RoadmapItemKind,
} from "@paperclipai/shared";
import { executionIssueCondition } from "../issue-visibility.js";
import {
  linkedToOpenRoadmapItem,
  loadRoomScopes,
  openRoadmapItemCondition,
  roomTaskCondition,
  type RoomScope,
} from "./room-scope.js";

const HOUR_MS = 60 * 60 * 1000;
const WAIT_STATUSES: string[] = [...DEPARTMENT_FLOW_WAIT_STATUSES];

type WaitKind = "unassigned" | "coordinator";
type DepartmentRow = typeof departments.$inferSelect;

/** Fields of an activity row that make a change for each list. */
const CHANGE_FIELDS: Record<WaitKind, readonly string[]> = {
  unassigned: ["assigneeAgentId", "assigneeUserId"],
  coordinator: ["assigneeAgentId", "assigneeUserId", "status"],
};
const CHANGE_BASIS: Record<WaitKind, FlowWaitSinceBasis> = { unassigned: "assignee_changed", coordinator: "moved" };
/** Task actions that always set or clear the assignee and change the status. */
const CHECKOUT_ACTIONS = ["issue.checked_out", "issue.released", "issue.admin_force_release"];

interface WaitRow {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  priority: string;
  createdAt: Date;
  since: Date;
  /** Company lists: the rooms whose list holds the task. */
  roomIds: string[];
}

export interface FlowWaitOptions {
  now?: Date;
  /** The viewer's task read predicate (issueReadSqlCondition); every task is readable when omitted. */
  readCondition?: SQL<boolean>;
  /**
   * One room: how many tasks of each list to name (DEPARTMENT_FLOW_WAIT_TOP by
   * default, at most DEPARTMENT_FLOW_WAIT_MAX_LIMIT); `count` covers them all.
   */
  limit?: number;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

const quotedList = (values: readonly string[]) => values.map((value) => `'${value}'`).join(", ");

/**
 * When the task last changed in the way that ends a wait of this kind, from
 * the activity log; null when nothing is logged. Raw, qualified names: this
 * runs in select lists, where drizzle leaves the columns of a single-table
 * query unqualified. The field and action lists are the constants above.
 */
function lastChangeSql(kind: WaitKind): SQL {
  const fields = sql.raw(`array[${quotedList(CHANGE_FIELDS[kind])}]::text[]`);
  const checkoutActions = sql.raw(quotedList(CHECKOUT_ACTIONS));
  const treeRestore =
    kind === "coordinator"
      ? sql`or (change.action = 'issue.tree_restore_status_updated'
          and change.details->'restoredIssueIds' ? "issues"."id"::text)`
      : sql``;
  return sql`(
    select max(change.created_at) from activity_log change
    where change.company_id = "issues"."company_id"
      and change.entity_type = 'issue'
      and change.entity_id = "issues"."id"::text
      and (
        change.action in (${checkoutActions})
        or (change.action = 'issue.reassigned' and coalesce(change.details->>'changed', 'true') <> 'false')
        or (change.action = 'issue.updated' and (
          change.details->'changes' ?| ${fields}
          or exists (
            select 1 from unnest(${fields}) as changed(field)
            where change.details->'_previous' ? changed.field
              and (
                (change.details ? changed.field
                  and (change.details->changed.field) is distinct from (change.details->'_previous'->changed.field))
                or (change.details->'patch' ? changed.field
                  and (change.details->'patch'->changed.field) is distinct from (change.details->'_previous'->changed.field))
              )
          )
          or (not (change.details ? 'changes') and not (change.details ? '_previous') and change.details ?| ${fields})
        ))
        ${treeRestore}
      )
  )`;
}

/** When the task's wait began: the later of its creation and its last logged change. */
function sinceSql(kind: WaitKind): SQL {
  return sql`greatest("issues"."created_at", ${lastChangeSql(kind)})`;
}

/** Open, not started, real work (not hidden, not a chat) that the viewer may read. */
function openWaitCondition(companyId: string, readCondition: SQL<boolean>): SQL {
  return and(
    eq(issues.companyId, companyId),
    inArray(issues.status, WAIT_STATUSES),
    executionIssueCondition(),
    readCondition,
  )!;
}

const unassignedCondition = () => and(isNull(issues.assigneeAgentId), isNull(issues.assigneeUserId))!;

/** Build work of the given coordinators (how long it has waited is checked on the computed start). */
function coordinatorCondition(leadAgentIds: string[]): SQL {
  return and(inArray(issues.assigneeAgentId, leadAgentIds), linkedToOpenRoadmapItem())!;
}

function emptyList(): FlowWaitList {
  return { count: 0, oldestSince: null, top: [] };
}

function emptyCompanyList(): CompanyFlowWaitList {
  return { count: 0, oldestSince: null, oldestTask: null, rooms: [] };
}

interface WaitQueryOptions {
  /** Keep only waits that began by then (the coordinator's idle hours). */
  idleBefore?: Date;
  /** At most this many rows; `total` still counts them all. */
  limit?: number;
  /** Company lists: name, for each task, the rooms whose condition it meets. */
  rooms?: Array<{ id: string; condition: SQL }>;
}

export function flowWaitsService(db: Db) {
  /** Products, agents, marketing duty and lead of each room. */
  const roomScopes = (rows: DepartmentRow[]) => loadRoomScopes(db, rows);

  /**
   * The waiting tasks that match `where`, the longest wait first (ties by
   * creation, then id, so the order is stable). The start of each wait is
   * computed once, in a subquery; `total` is the number of rows before
   * `limit` cuts them.
   */
  async function waitRows(where: SQL, kind: WaitKind, options: WaitQueryOptions = {}): Promise<{ total: number; rows: WaitRow[] }> {
    const roomIds =
      options.rooms && options.rooms.length > 0
        ? sql`array_to_string(array[${sql.join(
          options.rooms.map((room) => sql`case when (${room.condition}) then ${room.id}::text end`),
          sql`, `,
        )}], ',')`
        : sql`''`;
    const candidates = db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
        createdAt: issues.createdAt,
        since: sql<Date | string>`${sinceSql(kind)}`.as("since"),
        roomIds: sql<string>`${roomIds}`.as("room_ids"),
      })
      .from(issues)
      .where(where)
      .as("flow_waits");
    let query = db
      .select({
        id: candidates.id,
        identifier: candidates.identifier,
        title: candidates.title,
        status: candidates.status,
        priority: candidates.priority,
        createdAt: candidates.createdAt,
        since: candidates.since,
        roomIds: candidates.roomIds,
        total: sql<number>`count(*) over ()`.mapWith(Number),
      })
      .from(candidates)
      .where(options.idleBefore ? sql`${candidates.since} <= ${options.idleBefore.toISOString()}::timestamptz` : undefined)
      .orderBy(asc(candidates.since), asc(candidates.createdAt), asc(candidates.id))
      .$dynamic();
    if (options.limit !== undefined) query = query.limit(options.limit);
    const rows = await query;
    return {
      total: Number(rows[0]?.total ?? 0),
      rows: rows.map((row) => {
        const createdAt = toDate(row.createdAt) ?? new Date(0);
        return {
          id: row.id,
          identifier: row.identifier ?? null,
          title: row.title,
          status: row.status,
          priority: row.priority,
          createdAt,
          since: toDate(row.since) ?? createdAt,
          roomIds: row.roomIds ? String(row.roomIds).split(",").filter(Boolean) : [],
        };
      }),
    };
  }

  /** The open release (else campaign) each listed task is linked to. */
  async function linkedItems(
    companyId: string,
    issueIds: string[],
  ): Promise<Map<string, { id: string; kind: RoadmapItemKind; title: string }>> {
    if (issueIds.length === 0) return new Map();
    const rows = await db
      .select({
        issueId: roadmapItemIssues.issueId,
        id: roadmapItems.id,
        kind: roadmapItems.kind,
        title: roadmapItems.title,
      })
      .from(roadmapItemIssues)
      .innerJoin(
        roadmapItems,
        and(eq(roadmapItems.id, roadmapItemIssues.roadmapItemId), eq(roadmapItems.companyId, roadmapItemIssues.companyId)),
      )
      .where(and(eq(roadmapItemIssues.companyId, companyId), inArray(roadmapItemIssues.issueId, issueIds), openRoadmapItemCondition()));
    const byIssue = new Map<string, { id: string; kind: RoadmapItemKind; title: string }>();
    for (const row of rows) {
      const current = byIssue.get(row.issueId);
      if (!current || (current.kind !== "release" && row.kind === "release")) {
        byIssue.set(row.issueId, { id: row.id, kind: row.kind as RoadmapItemKind, title: row.title });
      }
    }
    return byIssue;
  }

  /** One room's list: its count, the longest wait and the longest few. */
  async function list(
    companyId: string,
    where: SQL,
    kind: WaitKind,
    options: { idleBefore?: Date; limit: number },
  ): Promise<FlowWaitList> {
    const { total, rows } = await waitRows(where, kind, { idleBefore: options.idleBefore, limit: options.limit });
    const items = await linkedItems(
      companyId,
      rows.map((row) => row.id),
    );
    const top: FlowWaitTask[] = rows.map((row) => ({
      id: row.id,
      identifier: row.identifier,
      title: row.title,
      status: row.status,
      priority: row.priority,
      since: row.since.toISOString(),
      sinceBasis: row.since.getTime() > row.createdAt.getTime() ? CHANGE_BASIS[kind] : "created",
      roadmapItem: items.get(row.id) ?? null,
    }));
    return { count: total, oldestSince: rows[0]?.since.toISOString() ?? null, top };
  }

  async function leadAgent(companyId: string, agentId: string | null): Promise<{ id: string; name: string } | null> {
    if (!agentId) return null;
    return db
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  /**
   * The company list from one read: each task once, the longest-waiting
   * task, and every room that has one (the longest wait first).
   */
  async function companyList(
    where: SQL,
    kind: WaitKind,
    perRoom: Array<{ room: RoomScope; condition: SQL }>,
    idleBefore?: Date,
  ): Promise<CompanyFlowWaitList> {
    const { rows } = await waitRows(where, kind, {
      idleBefore,
      rooms: perRoom.map((entry) => ({ id: entry.room.id, condition: entry.condition })),
    });
    const oldest = rows[0];
    if (!oldest) return emptyCompanyList();
    // Rows come longest wait first, so a room's first row is its longest wait.
    const byRoom = new Map<string, { count: number; oldest: Date }>();
    for (const row of rows) {
      for (const roomId of row.roomIds) {
        const entry = byRoom.get(roomId);
        if (entry) entry.count += 1;
        else byRoom.set(roomId, { count: 1, oldest: row.since });
      }
    }
    const rooms: FlowWaitRoomCount[] = perRoom
      .flatMap((entry) => {
        const totals = byRoom.get(entry.room.id);
        return totals ? [{ room: entry.room, ...totals }] : [];
      })
      .sort(
        (a, b) =>
          a.oldest.getTime() - b.oldest.getTime()
          || a.room.sortOrder - b.room.sortOrder
          || a.room.name.localeCompare(b.room.name),
      )
      .map((entry) => ({
        room: { id: entry.room.id, key: entry.room.key, name: entry.room.name, color: entry.room.color },
        count: entry.count,
        oldestSince: entry.oldest.toISOString(),
      }));
    return {
      count: rows.length,
      oldestSince: oldest.since.toISOString(),
      oldestTask: { id: oldest.id, identifier: oldest.identifier, title: oldest.title },
      rooms,
    };
  }

  return {
    /** One room's waits ("Bekleyen işler" on its page). */
    async room(department: DepartmentRow, options: FlowWaitOptions = {}): Promise<DepartmentFlowWaits> {
      const now = options.now ?? new Date();
      const companyId = department.companyId;
      const open = openWaitCondition(companyId, options.readCondition ?? sql<boolean>`true`);
      const [[scope], lead] = await Promise.all([roomScopes([department]), leadAgent(companyId, department.leadAgentId)]);
      const idleBefore = new Date(now.getTime() - DEPARTMENT_COORDINATOR_IDLE_HOURS * HOUR_MS);
      const requested = options.limit !== undefined && Number.isFinite(options.limit) ? Math.trunc(options.limit) : DEPARTMENT_FLOW_WAIT_TOP;
      const limit = Math.min(Math.max(requested, 1), DEPARTMENT_FLOW_WAIT_MAX_LIMIT);
      const [unassigned, coordinator] = await Promise.all([
        list(companyId, and(open, unassignedCondition(), roomTaskCondition(scope!))!, "unassigned", { limit }),
        lead
          ? list(companyId, and(open, coordinatorCondition([lead.id]))!, "coordinator", { idleBefore, limit })
          : emptyList(),
      ]);
      return {
        departmentId: department.id,
        generatedAt: now.toISOString(),
        unassigned,
        coordinator: { ...coordinator, agent: lead },
      };
    },

    /** Every room's waits for the company (the agent work page): each task once, and by room. */
    async company(companyId: string, options: FlowWaitOptions = {}): Promise<CompanyFlowWaits> {
      const now = options.now ?? new Date();
      const empty: CompanyFlowWaits = {
        companyId,
        generatedAt: now.toISOString(),
        unassigned: emptyCompanyList(),
        coordinator: emptyCompanyList(),
      };
      const rows = await db
        .select()
        .from(departments)
        .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)))
        .orderBy(asc(departments.sortOrder), asc(departments.name));
      const rooms = await roomScopes(rows);
      if (rooms.length === 0) return empty;

      const open = openWaitCondition(companyId, options.readCondition ?? sql<boolean>`true`);
      const idleBefore = new Date(now.getTime() - DEPARTMENT_COORDINATOR_IDLE_HOURS * HOUR_MS);
      const ledRooms = rooms.filter((room): room is RoomScope & { leadAgentId: string } => Boolean(room.leadAgentId));
      const leadIds = Array.from(new Set(ledRooms.map((room) => room.leadAgentId)));

      const [unassigned, coordinator] = await Promise.all([
        companyList(
          and(open, unassignedCondition(), or(...rooms.map(roomTaskCondition)))!,
          "unassigned",
          rooms.map((room) => ({ room, condition: roomTaskCondition(room) })),
        ),
        leadIds.length > 0
          ? companyList(
            and(open, coordinatorCondition(leadIds))!,
            "coordinator",
            // A lead of two rooms holds the task in both.
            ledRooms.map((room) => ({ room, condition: eq(issues.assigneeAgentId, room.leadAgentId) })),
            idleBefore,
          )
          : emptyCompanyList(),
      ]);
      return { ...empty, unassigned, coordinator };
    },
  };
}

export type FlowWaitsService = ReturnType<typeof flowWaitsService>;
