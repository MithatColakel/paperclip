/**
 * Fork (Talepler, 2026-12-04): the request board. A request is an `issues` row
 * with `origin_kind = 'human_request'` plus a `request_cards` row; its tasks are
 * its children. The board column is derived from the task, its children and its
 * open questions on every read (`deriveRequestColumn`), never stored.
 * Plan: doc/plans/2026-12-04-talepler.md.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  approvals,
  authUsers,
  decisionRoutes,
  documents,
  issueApprovals,
  issueDocuments,
  issueThreadInteractions,
  issues,
  projects,
  requestBoards,
  requestCards,
} from "@paperclipai/db";
import {
  REQUEST_AUTO_CLOSE_DAYS_DEFAULT,
  REQUEST_COLUMNS,
  REQUEST_DONE_VISIBLE_DAYS,
  REQUEST_ORIGIN_KIND,
  REQUEST_TREE_MAX_DEPTH,
  deriveRequestColumn,
  type CreateRequest,
  type IssuePriority,
  type RequestAgentRef,
  type RequestBoardResponse,
  type RequestBoardSettings,
  type RequestCardSummary,
  type RequestClosedReason,
  type RequestColumn,
  type RequestCountsResponse,
  type RequestDetail,
  type RequestHolder,
  type RequestPersonRef,
  type RequestSource,
  type RequestTaskRef,
  type RequestWaitItem,
  type UpdateRequest,
  type UpdateRequestBoard,
} from "@paperclipai/shared";
import { conflict, forbidden, notFound, unprocessable } from "../../errors.js";
import { logActivity } from "../activity-log.js";
import { departmentService } from "../departments/departments.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "../issue-assignment-wakeup.js";
import { issueThreadInteractionService } from "../issue-thread-interactions.js";
import { issueService } from "../issues.js";
import { requestRequesterUserId } from "./request-lookup.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const TERMINAL = ["done", "cancelled"];
/** An id no row has, so an empty id filter reads nothing (an empty `IN ()` is not valid SQL). */
const NO_ID = "00000000-0000-0000-0000-000000000000";

/** Who reads or acts, as the routes judged it. */
export interface RequestViewer {
  /** The board user ("local-board" for the local board); null for an agent. */
  userId: string | null;
  /** Company owner or admin, an instance admin or the local board: manages the board and acts on any request. */
  isAdmin: boolean;
  /** May write in the company (an active member who is not a viewer). */
  canWrite: boolean;
  /** The viewer's task privacy condition (`issueReadSqlCondition`). */
  readCondition: SQL<boolean>;
}

export interface RequestActorRef {
  actorType: "user" | "agent" | "system";
  actorId: string;
  agentId?: string | null;
  runId?: string | null;
}

type BoardRow = typeof requestBoards.$inferSelect;

interface RequestRow {
  id: string;
  companyId: string;
  identifier: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
  cancelledAt: Date | null;
  card: typeof requestCards.$inferSelect;
}

interface ChildRow {
  id: string;
  parentId: string | null;
  identifier: string | null;
  title: string;
  status: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  completedAt: Date | null;
  updatedAt: Date;
}

interface Facts {
  board: BoardRow | null;
  viewerUserId: string | null;
  owners: string[];
  children: Map<string, ChildRow[]>;
  /** request id → every task under it (children, their children, …) */
  treeByRequest: Map<string, string[]>;
  waits: Map<string, RequestWaitItem[]>;
  openRequestQuestions: Map<string, number>;
  userNames: Map<string, string | null>;
  agentNames: Map<string, string>;
  projectNames: Map<string, string>;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function idList(ids: Iterable<string>): string[] {
  const list = Array.from(new Set(ids));
  return list.length > 0 ? list : [NO_ID];
}

/** A card's prompt in one line: its title, its first question, its prompt or its summary. */
function interactionPrompt(row: { title: string | null; summary: string | null; payload: unknown; kind: string }): string {
  const payload = record(row.payload);
  const firstQuestion = Array.isArray(payload.questions) ? record(payload.questions[0]).prompt : null;
  return text(row.title) ?? text(firstQuestion) ?? text(payload.prompt) ?? text(row.summary) ?? row.kind;
}

function priorityOf(value: string): IssuePriority {
  return (["critical", "high", "medium", "low"] as const).includes(value as IssuePriority) ? (value as IssuePriority) : "medium";
}

export function requestService(db: Db, deps: { heartbeat?: IssueAssignmentWakeupDeps } = {}) {
  const issuesSvc = issueService(db);
  const depts = departmentService(db);

  async function getBoard(companyId: string): Promise<BoardRow | null> {
    const rows = await db.select().from(requestBoards).where(eq(requestBoards.companyId, companyId));
    return rows.find((row) => row?.companyId === companyId) ?? null;
  }

  async function agentRefs(ids: Array<string | null | undefined>): Promise<Map<string, RequestAgentRef>> {
    const wanted = ids.filter((id): id is string => typeof id === "string");
    if (wanted.length === 0) return new Map();
    const rows = await db
      .select({ id: agents.id, name: agents.name, status: agents.status })
      .from(agents)
      .where(inArray(agents.id, wanted));
    return new Map(rows.map((row) => [row.id, row]));
  }

  async function namesOf(userIds: Iterable<string>): Promise<Map<string, string | null>> {
    const ids = Array.from(new Set(userIds));
    if (ids.length === 0) return new Map();
    const rows = await db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, ids));
    const names = new Map<string, string | null>(rows.map((row) => [row.id, row.name ?? null]));
    for (const id of ids) if (!names.has(id)) names.set(id, id === "local-board" ? "Board" : null);
    return names;
  }

  function settingsView(companyId: string, board: BoardRow | null, refs: Map<string, RequestAgentRef>, viewer: RequestViewer | null): RequestBoardSettings {
    const intakeAgent = board?.intakeAgentId ? refs.get(board.intakeAgentId) ?? null : null;
    const plannerAgent = board?.plannerAgentId ? refs.get(board.plannerAgentId) ?? null : null;
    const configured = Boolean(intakeAgent && plannerAgent);
    return {
      companyId,
      configured,
      intakeAgent,
      plannerAgent,
      autoCloseDays: board?.autoCloseDays ?? REQUEST_AUTO_CLOSE_DAYS_DEFAULT,
      canManage: Boolean(viewer?.isAdmin),
      canCreate: Boolean(configured && viewer?.canWrite && viewer.userId),
    };
  }

  async function getSettings(companyId: string, viewer: RequestViewer | null): Promise<RequestBoardSettings> {
    const board = await getBoard(companyId);
    const refs = await agentRefs([board?.intakeAgentId, board?.plannerAgentId]);
    return settingsView(companyId, board, refs, viewer);
  }

  /** Requests of a company (the viewer may read), with their cards. */
  async function loadRequests(
    companyId: string,
    readCondition: SQL<boolean>,
    filter: { issueIds?: string[]; include: "board" | "cancelled" | "archive" | "open" | "any" },
  ): Promise<RequestRow[]> {
    const doneSince = new Date(Date.now() - REQUEST_DONE_VISIBLE_DAYS * DAY_MS);
    const statusCondition: SQL<boolean> | undefined = (() => {
      switch (filter.include) {
        case "board":
          return or(
            notInArray(issues.status, TERMINAL),
            and(eq(issues.status, "done"), gte(issues.completedAt, doneSince)),
          ) as SQL<boolean>;
        case "cancelled":
          return eq(issues.status, "cancelled") as SQL<boolean>;
        case "archive":
          return and(eq(issues.status, "done"), or(isNull(issues.completedAt), lt(issues.completedAt, doneSince))) as SQL<boolean>;
        case "open":
          return notInArray(issues.status, TERMINAL) as SQL<boolean>;
        default:
          return undefined;
      }
    })();
    const rows = await db
      .select({
        id: issues.id,
        companyId: issues.companyId,
        identifier: issues.identifier,
        title: issues.title,
        description: issues.description,
        status: issues.status,
        priority: issues.priority,
        assigneeAgentId: issues.assigneeAgentId,
        assigneeUserId: issues.assigneeUserId,
        createdAt: issues.createdAt,
        updatedAt: issues.updatedAt,
        completedAt: issues.completedAt,
        cancelledAt: issues.cancelledAt,
        card: requestCards,
      })
      .from(issues)
      .innerJoin(requestCards, and(eq(requestCards.issueId, issues.id), eq(requestCards.companyId, issues.companyId)))
      .where(
        and(
          eq(issues.companyId, companyId),
          eq(issues.originKind, REQUEST_ORIGIN_KIND),
          isNull(issues.hiddenAt),
          readCondition,
          ...(filter.issueIds ? [inArray(issues.id, idList(filter.issueIds))] : []),
          ...(statusCondition ? [statusCondition] : []),
        ),
      )
      .orderBy(desc(issues.createdAt));
    return rows as RequestRow[];
  }

  /** Everything the cards of these requests show, in a fixed number of reads. */
  async function loadFacts(companyId: string, requests: RequestRow[], readCondition: SQL<boolean>, viewerUserId: string | null): Promise<Facts> {
    const board = await getBoard(companyId);
    const owners = await depts.activeOwnerUserIds(companyId);
    const requestIds = requests.map((row) => row.id);
    const children = new Map<string, ChildRow[]>();
    const treeByRequest = new Map<string, string[]>();
    const waits = new Map<string, RequestWaitItem[]>();
    const openRequestQuestions = new Map<string, number>();
    if (requestIds.length === 0) {
      return { board, viewerUserId, owners, children, treeByRequest, waits, openRequestQuestions, userNames: new Map(), agentNames: new Map(), projectNames: new Map() };
    }

    const childRows = (await db
      .select({
        id: issues.id,
        parentId: issues.parentId,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        assigneeAgentId: issues.assigneeAgentId,
        assigneeUserId: issues.assigneeUserId,
        completedAt: issues.completedAt,
        updatedAt: issues.updatedAt,
      })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), inArray(issues.parentId, requestIds), isNull(issues.hiddenAt), readCondition))
      .orderBy(issues.issueNumber)) as ChildRow[];
    for (const child of childRows) {
      if (!child.parentId) continue;
      const list = children.get(child.parentId) ?? [];
      list.push(child);
      children.set(child.parentId, list);
    }

    // Every task under each request, through the parent links.
    const treeRows = (await db.execute(sql`
      with recursive tree(root_id, id, depth) as (
        select i.parent_id, i.id, 1 from issues i
          where i.company_id = ${companyId}
            and i.parent_id in (${sql.join(requestIds.map((id) => sql`${id}::uuid`), sql`, `)})
        union all
        select t.root_id, i.id, t.depth + 1 from issues i join tree t on i.parent_id = t.id
          where i.company_id = ${companyId} and t.depth < ${REQUEST_TREE_MAX_DEPTH}
      ) select root_id, id from tree
    `)) as unknown as Array<{ root_id: string; id: string }>;
    const rootOf = new Map<string, string>();
    for (const requestId of requestIds) rootOf.set(requestId, requestId);
    for (const row of treeRows) {
      rootOf.set(row.id, row.root_id);
      const list = treeByRequest.get(row.root_id) ?? [];
      list.push(row.id);
      treeByRequest.set(row.root_id, list);
    }
    const allIds = Array.from(rootOf.keys());

    // The tasks the viewer may read (questions on others stay hidden).
    const readable = await db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        assigneeUserId: issues.assigneeUserId,
        updatedAt: issues.updatedAt,
      })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), inArray(issues.id, idList(allIds)), readCondition));
    const readableById = new Map(readable.map((row) => [row.id, row]));
    const readableIds = Array.from(readableById.keys());

    const [interactionRows, approvalRows] = await Promise.all([
      db
        .select({
          id: issueThreadInteractions.id,
          issueId: issueThreadInteractions.issueId,
          kind: issueThreadInteractions.kind,
          title: issueThreadInteractions.title,
          summary: issueThreadInteractions.summary,
          payload: issueThreadInteractions.payload,
          addresseeUserId: issueThreadInteractions.addresseeUserId,
          addresseeAgentId: issueThreadInteractions.addresseeAgentId,
          createdAt: issueThreadInteractions.createdAt,
        })
        .from(issueThreadInteractions)
        .where(
          and(
            eq(issueThreadInteractions.companyId, companyId),
            inArray(issueThreadInteractions.issueId, idList(readableIds)),
            eq(issueThreadInteractions.status, "pending"),
          ),
        ),
      db
        .select({
          id: approvals.id,
          issueId: issueApprovals.issueId,
          type: approvals.type,
          payload: approvals.payload,
          createdAt: approvals.createdAt,
        })
        .from(issueApprovals)
        .innerJoin(approvals, eq(approvals.id, issueApprovals.approvalId))
        .where(
          and(
            eq(issueApprovals.companyId, companyId),
            inArray(issueApprovals.issueId, idList(readableIds)),
            eq(approvals.status, "pending"),
          ),
        ),
    ]);
    const personInteractions = interactionRows.filter((row) => !row.addresseeAgentId);
    const routeRows = await db
      .select({ subjectKind: decisionRoutes.subjectKind, subjectId: decisionRoutes.subjectId, deciderUserIds: decisionRoutes.deciderUserIds })
      .from(decisionRoutes)
      .where(
        and(
          eq(decisionRoutes.companyId, companyId),
          or(
            and(eq(decisionRoutes.subjectKind, "interaction"), inArray(decisionRoutes.subjectId, idList(personInteractions.map((row) => row.id)))),
            and(eq(decisionRoutes.subjectKind, "approval"), inArray(decisionRoutes.subjectId, idList(approvalRows.map((row) => row.id)))),
          ),
        ),
      );
    const routeDeciders = new Map(routeRows.map((row) => [`${row.subjectKind}:${row.subjectId}`, row.deciderUserIds ?? []]));
    const requesterOf = new Map(requests.map((row) => [row.id, row.card.requesterUserId]));
    const requestIdSet = new Set(requestIds);

    const pending: Array<{ requestId: string; item: Omit<RequestWaitItem, "waitingOn" | "mine">; waitingOnIds: string[] }> = [];
    for (const row of personInteractions) {
      const requestId = rootOf.get(row.issueId);
      const issue = readableById.get(row.issueId);
      if (!requestId || !issue) continue;
      const onRequest = requestIdSet.has(row.issueId);
      if (onRequest) openRequestQuestions.set(requestId, (openRequestQuestions.get(requestId) ?? 0) + 1);
      const routed = routeDeciders.get(`interaction:${row.id}`);
      const waitingOnIds = routed && routed.length > 0
        ? routed
        : row.addresseeUserId
          ? [row.addresseeUserId]
          : onRequest
            ? [requesterOf.get(requestId)!]
            : [];
      pending.push({
        requestId,
        waitingOnIds,
        item: {
          kind: "question",
          issueId: row.issueId,
          issueIdentifier: issue.identifier,
          issueTitle: issue.title,
          interactionId: row.id,
          interactionKind: row.kind,
          title: interactionPrompt(row),
          onRequest,
          createdAt: iso(row.createdAt)!,
        },
      });
    }
    for (const row of approvalRows) {
      const requestId = rootOf.get(row.issueId);
      const issue = readableById.get(row.issueId);
      if (!requestId || !issue) continue;
      const payload = record(row.payload);
      pending.push({
        requestId,
        waitingOnIds: routeDeciders.get(`approval:${row.id}`) ?? [],
        item: {
          kind: "question",
          issueId: row.issueId,
          issueIdentifier: issue.identifier,
          issueTitle: issue.title,
          interactionId: row.id,
          interactionKind: `approval:${row.type}`,
          title: text(payload.title) ?? text(payload.summary) ?? text(payload.name) ?? row.type,
          onRequest: requestIdSet.has(row.issueId),
          createdAt: iso(row.createdAt)!,
        },
      });
    }
    // Open tasks under a request that a person holds.
    for (const row of readable) {
      if (requestIdSet.has(row.id) || !row.assigneeUserId || TERMINAL.includes(row.status)) continue;
      const requestId = rootOf.get(row.id);
      if (!requestId) continue;
      pending.push({
        requestId,
        waitingOnIds: [row.assigneeUserId],
        item: {
          kind: "task",
          issueId: row.id,
          issueIdentifier: row.identifier,
          issueTitle: row.title,
          interactionId: null,
          interactionKind: null,
          title: row.title,
          onRequest: false,
          createdAt: iso(row.updatedAt)!,
        },
      });
    }

    const userIds = new Set<string>(requests.map((row) => row.card.requesterUserId));
    for (const row of requests) if (row.assigneeUserId) userIds.add(row.assigneeUserId);
    for (const list of children.values()) for (const child of list) if (child.assigneeUserId) userIds.add(child.assigneeUserId);
    for (const entry of pending) for (const id of entry.waitingOnIds) userIds.add(id);
    const userNames = await namesOf(userIds);

    for (const entry of pending) {
      const waitingOn: RequestPersonRef[] = entry.waitingOnIds.map((userId) => ({ userId, name: userNames.get(userId) ?? null }));
      const mine = viewerUserId
        ? entry.waitingOnIds.includes(viewerUserId) || (entry.waitingOnIds.length === 0 && owners.includes(viewerUserId))
        : false;
      const list = waits.get(entry.requestId) ?? [];
      list.push({ ...entry.item, waitingOn, mine });
      waits.set(entry.requestId, list);
    }
    for (const list of waits.values()) list.sort((a, b) => Number(b.mine) - Number(a.mine) || a.createdAt.localeCompare(b.createdAt));

    const agentIds = new Set<string>();
    for (const row of requests) if (row.assigneeAgentId) agentIds.add(row.assigneeAgentId);
    for (const list of children.values()) for (const child of list) if (child.assigneeAgentId) agentIds.add(child.assigneeAgentId);
    const agentRows = agentIds.size
      ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, Array.from(agentIds)))
      : [];
    const projectIds = requests.map((row) => row.card.projectId).filter((id): id is string => typeof id === "string");
    const projectRows = projectIds.length
      ? await db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)))
      : [];

    return {
      board,
      viewerUserId,
      owners,
      children,
      treeByRequest,
      waits,
      openRequestQuestions,
      userNames,
      agentNames: new Map(agentRows.map((row) => [row.id, row.name])),
      projectNames: new Map(projectRows.map((row) => [row.id, row.name])),
    };
  }

  function holderOf(row: { assigneeAgentId: string | null; assigneeUserId: string | null }, facts: Facts): RequestHolder | null {
    if (row.assigneeAgentId) return { kind: "agent", id: row.assigneeAgentId, name: facts.agentNames.get(row.assigneeAgentId) ?? "?" };
    if (row.assigneeUserId) return { kind: "user", id: row.assigneeUserId, name: facts.userNames.get(row.assigneeUserId) ?? null };
    return null;
  }

  function columnOf(row: RequestRow, facts: Facts): RequestColumn | "cancelled" {
    const kids = facts.children.get(row.id) ?? [];
    const lastFinish = Math.max(0, ...kids.map((child) => new Date(child.completedAt ?? child.updatedAt).getTime()));
    const reopenedAt = row.card.reopenedAt ? new Date(row.card.reopenedAt).getTime() : 0;
    return deriveRequestColumn({
      status: row.status,
      openRequestQuestions: facts.openRequestQuestions.get(row.id) ?? 0,
      childTotal: kids.length,
      childOpen: kids.filter((child) => !TERMINAL.includes(child.status)).length,
      heldByIntake:
        (!row.assigneeAgentId && !row.assigneeUserId)
        || (Boolean(facts.board?.intakeAgentId) && row.assigneeAgentId === facts.board?.intakeAgentId),
      reopenedAfterTasks: reopenedAt > 0 && reopenedAt >= lastFinish,
    });
  }

  /** Everything that waits for a person on this request, with the person's own check of a finished request. */
  function waitsOf(row: RequestRow, facts: Facts, column = columnOf(row, facts)): RequestWaitItem[] {
    const list = facts.waits.get(row.id) ?? [];
    if (column !== "review") return list;
    const requester = row.card.requesterUserId;
    const check: RequestWaitItem = {
      kind: "check",
      issueId: row.id,
      issueIdentifier: row.identifier,
      issueTitle: row.title,
      interactionId: null,
      interactionKind: null,
      title: row.title,
      onRequest: true,
      waitingOn: [{ userId: requester, name: facts.userNames.get(requester) ?? null }],
      mine: facts.viewerUserId === requester,
      createdAt: iso(row.card.reviewStartedAt ?? row.updatedAt)!,
    };
    return check.mine ? [check, ...list] : [...list, check];
  }

  function summaryOf(row: RequestRow, facts: Facts): RequestCardSummary {
    const kids = facts.children.get(row.id) ?? [];
    const column = columnOf(row, facts);
    const waitList = waitsOf(row, facts, column);
    const names = new Set<string>();
    for (const wait of waitList) {
      if (wait.waitingOn.length === 0) names.add("owners");
      for (const person of wait.waitingOn) names.add(person.name ?? person.userId);
    }
    return {
      id: row.id,
      identifier: row.identifier,
      title: row.title,
      column,
      status: row.status,
      priority: priorityOf(row.priority),
      requester: { userId: row.card.requesterUserId, name: facts.userNames.get(row.card.requesterUserId) ?? null },
      project: row.card.projectId && facts.projectNames.has(row.card.projectId)
        ? { id: row.card.projectId, name: facts.projectNames.get(row.card.projectId)! }
        : null,
      dueOn: row.card.dueOn ?? null,
      holder: holderOf(row, facts),
      progress: {
        total: kids.length,
        done: kids.filter((child) => child.status === "done").length,
        open: kids.filter((child) => !TERMINAL.includes(child.status)).length,
      },
      waiting: { count: waitList.length, mine: waitList.some((wait) => wait.mine), names: Array.from(names) },
      stalled: Boolean(row.card.stalledAt) && column !== "done" && column !== "cancelled",
      source: row.card.source as RequestSource,
      closedReason: (row.card.closedReason as RequestClosedReason | null) ?? null,
      createdAt: iso(row.createdAt)!,
      updatedAt: iso(row.updatedAt)!,
      closedAt: iso(row.status === "cancelled" ? row.cancelledAt : row.status === "done" ? row.completedAt : null),
    };
  }

  async function requireRequest(issueId: string, readCondition: SQL<boolean>): Promise<RequestRow> {
    const [row] = await db
      .select({ companyId: issues.companyId })
      .from(issues)
      .where(and(eq(issues.id, issueId), eq(issues.originKind, REQUEST_ORIGIN_KIND)));
    if (!row) throw notFound("Request not found", { code: "not_found" });
    const [request] = await loadRequests(row.companyId, readCondition, { issueIds: [issueId], include: "any" });
    if (!request) throw notFound("Request not found", { code: "not_found" });
    return request;
  }

  /** Requester, or a company owner/admin. */
  function assertMayAct(request: RequestRow, viewer: RequestViewer) {
    if (!viewer.canWrite || !viewer.userId) throw forbidden("Only company members who may write act on requests");
    if (viewer.isAdmin || viewer.userId === request.card.requesterUserId) return;
    throw forbidden("Only the person who entered the request or a company owner or admin may do this", { code: "request_not_yours" });
  }

  async function detailOf(request: RequestRow, viewer: RequestViewer): Promise<RequestDetail> {
    const facts = await loadFacts(request.companyId, [request], viewer.readCondition, viewer.userId);
    const summary = summaryOf(request, facts);
    const [brief] = await db
      .select({ body: documents.latestBody, updatedAt: documents.updatedAt })
      .from(issueDocuments)
      .innerJoin(documents, eq(documents.id, issueDocuments.documentId))
      .where(and(eq(issueDocuments.issueId, request.id), eq(issueDocuments.companyId, request.companyId), eq(issueDocuments.key, "brief")));
    const tasks: RequestTaskRef[] = (facts.children.get(request.id) ?? []).map((child) => ({
      id: child.id,
      identifier: child.identifier,
      title: child.title,
      status: child.status,
      assignee: holderOf(child, facts),
      completedAt: iso(child.completedAt),
    }));
    const autoCloseDays = facts.board?.autoCloseDays ?? REQUEST_AUTO_CLOSE_DAYS_DEFAULT;
    const reviewStartedAt = summary.column === "review" ? iso(request.card.reviewStartedAt) : null;
    const mayAct = viewer.canWrite && Boolean(viewer.userId) && (viewer.isAdmin || viewer.userId === request.card.requesterUserId);
    const open = summary.column !== "done" && summary.column !== "cancelled";
    return {
      ...summary,
      companyId: request.companyId,
      description: request.description,
      sourceRef: request.card.sourceRef,
      tasks,
      waits: waitsOf(request, facts, summary.column),
      brief: brief ? { body: brief.body, updatedAt: iso(brief.updatedAt)! } : null,
      reviewStartedAt,
      autoCloseAt: reviewStartedAt ? new Date(new Date(reviewStartedAt).getTime() + autoCloseDays * DAY_MS).toISOString() : null,
      canEdit: mayAct && open,
      canAccept: mayAct && summary.column === "review",
      canReopen: mayAct && (summary.column === "review" || summary.column === "done"),
      canCancel: mayAct && open,
    };
  }

  function wake(issue: { id: string; assigneeAgentId: string | null; status: string }, input: {
    reason: string;
    mutation: string;
    contextSource: string;
    actor: RequestActorRef;
    wakeCommentId?: string | null;
  }) {
    if (!deps.heartbeat) return;
    void queueIssueAssignmentWakeup({
      heartbeat: deps.heartbeat,
      issue,
      reason: input.reason,
      mutation: input.mutation,
      contextSource: input.contextSource,
      requestedByActorType: input.actor.actorType,
      requestedByActorId: input.actor.actorId,
      wakeCommentId: input.wakeCommentId ?? null,
    });
  }

  async function activity(companyId: string, actor: RequestActorRef, action: string, issueId: string, details: Record<string, unknown>) {
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId ?? null,
      runId: actor.runId ?? null,
      action,
      entityType: "issue",
      entityId: issueId,
      details,
    });
  }

  async function assertProject(companyId: string, projectId: string | null | undefined) {
    if (!projectId) return;
    const [row] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.companyId, companyId)));
    if (!row) throw unprocessable("projectId must be a product of this company", { code: "invalid_project" });
  }

  return {
    getBoard,
    getSettings,

    async updateSettings(companyId: string, input: UpdateRequestBoard, viewer: RequestViewer, actor: RequestActorRef): Promise<RequestBoardSettings> {
      if (!viewer.isAdmin) throw forbidden("Company owner or admin access required");
      const refs = await agentRefs([input.intakeAgentId, input.plannerAgentId]);
      for (const [field, id] of [["intakeAgentId", input.intakeAgentId], ["plannerAgentId", input.plannerAgentId]] as const) {
        if (!id) continue;
        const [agent] = await db
          .select({ id: agents.id, status: agents.status })
          .from(agents)
          .where(and(eq(agents.id, id), eq(agents.companyId, companyId)));
        if (!agent || agent.status === "terminated") {
          throw unprocessable(`${field} must be an agent of this company that is not terminated`, { code: "invalid_agent" });
        }
      }
      const existing = await getBoard(companyId);
      const values = {
        intakeAgentId: input.intakeAgentId,
        plannerAgentId: input.plannerAgentId,
        autoCloseDays: input.autoCloseDays ?? existing?.autoCloseDays ?? REQUEST_AUTO_CLOSE_DAYS_DEFAULT,
        updatedByUserId: viewer.userId,
        updatedAt: new Date(),
      };
      const [row] = existing
        ? await db.update(requestBoards).set(values).where(eq(requestBoards.id, existing.id)).returning()
        : await db.insert(requestBoards).values({ ...values, companyId, createdByUserId: viewer.userId }).returning();
      await logActivity(db, {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "request_board.updated",
        entityType: "company",
        entityId: companyId,
        details: {
          intakeAgentId: values.intakeAgentId,
          plannerAgentId: values.plannerAgentId,
          autoCloseDays: values.autoCloseDays,
          previous: existing
            ? { intakeAgentId: existing.intakeAgentId, plannerAgentId: existing.plannerAgentId, autoCloseDays: existing.autoCloseDays }
            : null,
        },
      });
      return settingsView(companyId, row ?? null, refs, viewer);
    },

    async board(companyId: string, viewer: RequestViewer, options: { includeCancelled?: boolean } = {}): Promise<RequestBoardResponse> {
      const [settings, requests, cancelledRows] = await Promise.all([
        getSettings(companyId, viewer),
        loadRequests(companyId, viewer.readCondition, { include: "board" }),
        options.includeCancelled ? loadRequests(companyId, viewer.readCondition, { include: "cancelled" }) : Promise.resolve([]),
      ]);
      const counts = await db
        .select({
          cancelled: sql<number>`count(*) filter (where ${issues.status} = 'cancelled')::int`,
          archived: sql<number>`count(*) filter (where ${issues.status} = 'done' and (${issues.completedAt} is null or ${issues.completedAt} < ${new Date(Date.now() - REQUEST_DONE_VISIBLE_DAYS * DAY_MS).toISOString()}::timestamptz))::int`,
        })
        .from(issues)
        .innerJoin(requestCards, and(eq(requestCards.issueId, issues.id), eq(requestCards.companyId, issues.companyId)))
        .where(and(eq(issues.companyId, companyId), eq(issues.originKind, REQUEST_ORIGIN_KIND), isNull(issues.hiddenAt), viewer.readCondition));
      const all = [...requests, ...cancelledRows];
      const facts = await loadFacts(companyId, all, viewer.readCondition, viewer.userId);
      const summaries = requests.map((row) => summaryOf(row, facts));
      const columns = REQUEST_COLUMNS.map((key) => ({
        key,
        cards: summaries
          .filter((card) => card.column === key)
          .sort((a, b) => Number(b.waiting.mine) - Number(a.waiting.mine) || b.updatedAt.localeCompare(a.updatedAt)),
      }));
      return {
        settings,
        columns,
        cancelled: cancelledRows.map((row) => summaryOf(row, facts)),
        cancelledCount: counts[0]?.cancelled ?? 0,
        archivedCount: counts[0]?.archived ?? 0,
        waitingOnMe: summaries.filter((card) => card.waiting.mine).length,
      };
    },

    async archive(companyId: string, viewer: RequestViewer): Promise<RequestCardSummary[]> {
      const rows = (await loadRequests(companyId, viewer.readCondition, { include: "archive" })).slice(0, 200);
      const facts = await loadFacts(companyId, rows, viewer.readCondition, viewer.userId);
      return rows.map((row) => summaryOf(row, facts));
    },

    async counts(companyId: string, viewer: RequestViewer): Promise<RequestCountsResponse> {
      const rows = await loadRequests(companyId, viewer.readCondition, { include: "open" });
      const facts = await loadFacts(companyId, rows, viewer.readCondition, viewer.userId);
      return {
        companyId,
        open: rows.length,
        waitingOnMe: rows.filter((row) => waitsOf(row, facts).some((wait) => wait.mine)).length,
      };
    },

    async detail(issueId: string, viewer: RequestViewer): Promise<RequestDetail> {
      return detailOf(await requireRequest(issueId, viewer.readCondition), viewer);
    },

    /** The request's company (for the route's access check before anything else is read). */
    async companyOf(issueId: string): Promise<string | null> {
      const [row] = await db
        .select({ companyId: issues.companyId })
        .from(issues)
        .where(and(eq(issues.id, issueId), eq(issues.originKind, REQUEST_ORIGIN_KIND)));
      return row?.companyId ?? null;
    },

    async create(companyId: string, input: CreateRequest, viewer: RequestViewer, actor: RequestActorRef): Promise<RequestDetail> {
      if (!viewer.canWrite || !viewer.userId) throw forbidden("Only company members who may write enter requests");
      const board = await getBoard(companyId);
      const refs = await agentRefs([board?.intakeAgentId, board?.plannerAgentId]);
      const intake = board?.intakeAgentId ? refs.get(board.intakeAgentId) : null;
      if (!board || !intake || !board.plannerAgentId || !refs.get(board.plannerAgentId)) {
        throw conflict("The request board is not set up: an owner or admin picks its agents first", { code: "request_board_not_set_up" });
      }
      if (intake.status === "terminated") {
        throw conflict("The request board's intake agent is terminated: an owner or admin picks another", { code: "request_intake_terminated" });
      }
      await assertProject(companyId, input.projectId);
      const issue = await issuesSvc.create(companyId, {
        title: input.title,
        description: input.description ?? null,
        status: "todo",
        priority: input.priority ?? "medium",
        assigneeAgentId: intake.id,
        createdByUserId: viewer.userId,
        originKind: REQUEST_ORIGIN_KIND,
      });
      await db.insert(requestCards).values({
        companyId,
        issueId: issue.id,
        requesterUserId: viewer.userId,
        source: "board",
        projectId: input.projectId ?? null,
        dueOn: input.dueOn ?? null,
      });
      await activity(companyId, actor, "request.created", issue.id, {
        identifier: issue.identifier ?? null,
        intakeAgentId: intake.id,
        projectId: input.projectId ?? null,
        priority: input.priority ?? "medium",
      });
      wake(issue, { reason: "issue_assigned", mutation: "create", contextSource: "request.create", actor });
      return detailOf(await requireRequest(issue.id, viewer.readCondition), viewer);
    },

    async update(issueId: string, input: UpdateRequest, viewer: RequestViewer, actor: RequestActorRef): Promise<RequestDetail> {
      const request = await requireRequest(issueId, viewer.readCondition);
      assertMayAct(request, viewer);
      if (TERMINAL.includes(request.status)) throw conflict("A closed request cannot be edited; reopen it first", { code: "request_closed" });
      await assertProject(request.companyId, input.projectId);
      const issuePatch: Record<string, unknown> = {};
      if (input.title !== undefined) issuePatch.title = input.title;
      if (input.description !== undefined) issuePatch.description = input.description ?? null;
      if (input.priority !== undefined) issuePatch.priority = input.priority;
      if (Object.keys(issuePatch).length > 0) {
        await issuesSvc.update(issueId, { ...issuePatch, companyGuard: request.companyId } as never);
      }
      const cardPatch: Partial<typeof requestCards.$inferInsert> = {};
      if (input.projectId !== undefined) cardPatch.projectId = input.projectId ?? null;
      if (input.dueOn !== undefined) cardPatch.dueOn = input.dueOn ?? null;
      if (Object.keys(cardPatch).length > 0) {
        await db.update(requestCards).set({ ...cardPatch, updatedAt: new Date() }).where(eq(requestCards.id, request.card.id));
      }
      await activity(request.companyId, actor, "request.updated", issueId, { fields: Object.keys(input) });
      return detailOf(await requireRequest(issueId, viewer.readCondition), viewer);
    },

    /** "Tamam": the person accepts the finished request; it closes. */
    async accept(issueId: string, viewer: RequestViewer, actor: RequestActorRef): Promise<RequestDetail> {
      const request = await requireRequest(issueId, viewer.readCondition);
      assertMayAct(request, viewer);
      const facts = await loadFacts(request.companyId, [request], viewer.readCondition, viewer.userId);
      if (columnOf(request, facts) !== "review") {
        throw conflict("Only a finished request that waits for its check can be accepted", { code: "request_not_in_review" });
      }
      await issuesSvc.addComment(issueId, "Tamam: talep kabul edildi ve kapandı.", { userId: viewer.userId! });
      await issuesSvc.update(issueId, { status: "done", companyGuard: request.companyId } as never);
      await db
        .update(requestCards)
        .set({ closedReason: "accepted", closedByUserId: viewer.userId, stalledAt: null, updatedAt: new Date() })
        .where(eq(requestCards.id, request.card.id));
      await activity(request.companyId, actor, "request.accepted", issueId, { identifier: request.identifier });
      return detailOf(await requireRequest(issueId, viewer.readCondition), viewer);
    },

    /** "Eksik var" / reopen: the note goes to the intake agent, which picks the request up again. */
    async reopen(issueId: string, note: string, viewer: RequestViewer, actor: RequestActorRef): Promise<RequestDetail> {
      const request = await requireRequest(issueId, viewer.readCondition);
      assertMayAct(request, viewer);
      const facts = await loadFacts(request.companyId, [request], viewer.readCondition, viewer.userId);
      const column = columnOf(request, facts);
      if (column !== "review" && column !== "done") {
        throw conflict("Only a finished or closed request can be sent back", { code: "request_not_finished" });
      }
      const intakeAgentId = facts.board?.intakeAgentId ?? request.assigneeAgentId;
      const comment = await issuesSvc.addComment(issueId, note, { userId: viewer.userId! });
      const updated = await issuesSvc.update(issueId, {
        status: "todo",
        assigneeAgentId: intakeAgentId,
        assigneeUserId: null,
        companyGuard: request.companyId,
      } as never);
      await db
        .update(requestCards)
        .set({ closedReason: null, closedByUserId: null, reviewStartedAt: null, stalledAt: null, nudgedAt: null, reopenedAt: new Date(), updatedAt: new Date() })
        .where(eq(requestCards.id, request.card.id));
      await activity(request.companyId, actor, "request.reopened", issueId, { identifier: request.identifier, from: column, commentId: comment.id });
      if (updated) {
        wake(
          { id: issueId, assigneeAgentId: intakeAgentId ?? null, status: "todo" },
          { reason: "issue_commented", mutation: "comment", contextSource: "request.reopen", actor, wakeCommentId: comment.id },
        );
      }
      return detailOf(await requireRequest(issueId, viewer.readCondition), viewer);
    },

    /** Cancels the request; its open tasks are not touched (the answer says how many are open). */
    async cancel(issueId: string, note: string | null, viewer: RequestViewer, actor: RequestActorRef): Promise<{ request: RequestDetail; openTaskCount: number }> {
      const request = await requireRequest(issueId, viewer.readCondition);
      assertMayAct(request, viewer);
      if (TERMINAL.includes(request.status)) throw conflict("The request is already closed", { code: "request_closed" });
      if (note) await issuesSvc.addComment(issueId, note, { userId: viewer.userId! });
      const updated = await issuesSvc.update(issueId, { status: "cancelled", companyGuard: request.companyId } as never);
      if (updated) {
        await issueThreadInteractionService(db).expirePendingInteractionsForTerminalIssue(updated, { agentId: null, userId: viewer.userId });
      }
      await db
        .update(requestCards)
        .set({ closedReason: "cancelled", closedByUserId: viewer.userId, stalledAt: null, updatedAt: new Date() })
        .where(eq(requestCards.id, request.card.id));
      const facts = await loadFacts(request.companyId, [request], viewer.readCondition, viewer.userId);
      const openTaskCount = (facts.treeByRequest.get(issueId) ?? []).length === 0
        ? 0
        : (await db
          .select({ count: sql<number>`count(*)::int` })
          .from(issues)
          .where(and(
            eq(issues.companyId, request.companyId),
            inArray(issues.id, idList(facts.treeByRequest.get(issueId) ?? [])),
            notInArray(issues.status, TERMINAL),
          )))[0]?.count ?? 0;
      await activity(request.companyId, actor, "request.cancelled", issueId, { identifier: request.identifier, openTaskCount });
      return { request: await detailOf(await requireRequest(issueId, viewer.readCondition), viewer), openTaskCount };
    },

    /** The requester of an open request task, else null (decision routing and the run text use it). */
    async requesterOf(companyId: string, issueId: string): Promise<string | null> {
      return requestRequesterUserId(db, companyId, issueId);
    },

    /** Internal: open requests of every company with what the sweep needs. */
    async openRequestsForSweep(): Promise<RequestRow[]> {
      const rows = await db
        .select({
          id: issues.id,
          companyId: issues.companyId,
          identifier: issues.identifier,
          title: issues.title,
          description: issues.description,
          status: issues.status,
          priority: issues.priority,
          assigneeAgentId: issues.assigneeAgentId,
          assigneeUserId: issues.assigneeUserId,
          createdAt: issues.createdAt,
          updatedAt: issues.updatedAt,
          completedAt: issues.completedAt,
          cancelledAt: issues.cancelledAt,
          card: requestCards,
        })
        .from(issues)
        .innerJoin(requestCards, and(eq(requestCards.issueId, issues.id), eq(requestCards.companyId, issues.companyId)))
        .where(and(eq(issues.originKind, REQUEST_ORIGIN_KIND), notInArray(issues.status, TERMINAL), isNull(issues.hiddenAt), isNotNull(requestCards.id)));
      return rows as RequestRow[];
    },

    loadFacts,
    columnOf,
  };
}

export type RequestService = ReturnType<typeof requestService>;
