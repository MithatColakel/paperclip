/**
 * Fork (decision detail, UI tour B4 and B7): one decision with its context,
 * for `GET /companies/:companyId/decision-center/items/:subjectKind/:subjectId`.
 *
 * Read-only. Every read is bounded to the one decision (its question or
 * approval, its route, its task) and uses an index: the subject by id, the
 * route by (subject_kind, subject_id), the task's rows by task id (activity
 * by entity, comments by company + task, interactions by company + task,
 * approvals by issue, the piece's decided version by piece), similar
 * decisions and the viewer's own answers by company + room. An open
 * decision's Decision Center item comes from the center itself, for its one
 * task (a question) or its one approval by id (`approvalIds`); the detail test
 * keeps it equal to the center's list item.
 *
 * Privacy: the caller's task read predicate (issueReadSqlCondition) and
 * approval read predicate (approvalReadSqlCondition) decide what is read.
 * A question on a task the caller may not read, or an approval they may not
 * read, answers null (the route's 404), so it cannot be probed. The parent
 * task and similar decisions follow the same predicates. Comments are human
 * comments only (no agent message, no run output). The whole response is
 * redacted with the task's run secret registry, as the task's own response
 * is. Payloads are never returned except through the Decision Center item,
 * which keeps the center's own rules (hire payloads stay out).
 * Plan: doc/plans/2026-11-27-vpn-yapi/arayuz-turu.md §4 (B4, B7).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  activityLog,
  agents,
  approvals,
  authUsers,
  creativeItems,
  creativeVersions,
  decisionRoutes,
  departmentAgents,
  departmentStandingRules,
  departments,
  designScreens,
  issueApprovals,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  CREATIVE_ITEM_KINDS,
  CREATIVE_STAGES,
  DECISION_CATEGORIES,
  DECISION_DELEGATION_STREAK,
  DECISION_DETAIL_COMMENT_LIMIT,
  DECISION_DETAIL_SIMILAR_DAYS,
  DECISION_DETAIL_SIMILAR_LIMIT,
  ROADMAP_ITEM_KINDS,
  decisionCardSchema,
  decisionClosedWithoutAnswer,
  decisionDelegationExcluded,
  decisionDelegationTexts,
  isDecisionDelegationStreak,
  type CreativeItemKind,
  type CreativeStage,
  type DecisionCard,
  type DecisionCategory,
  type DecisionCenterItem,
  type DecisionDelegationHint,
  type DecisionDetail,
  type DecisionDetailAnswer,
  type DecisionDetailComment,
  type DecisionDetailOrigin,
  type DecisionDetailPerson,
  type DecisionDetailRoom,
  type DecisionDetailSimilar,
  type DecisionDetailTaskRef,
  type DecisionRouteOutcome,
  type DecisionSubjectKind,
  type DecisionTimelineEntry,
  type DecisionUrgency,
  type RoadmapItemKind,
} from "@paperclipai/shared";
import { createRunSecretRedactionRegistry } from "../run-secret-redaction.js";
import { approvalOutcome, effectiveDecisionOutcome, interactionOutcome } from "./decision-outcome.js";
import { decisionRoutingService, type DecisionViewerAccess } from "./decision-routing.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The task's newest assignee changes the timeline names. */
const ASSIGNMENT_LIMIT = 10;
/** The task's newest questions and approvals read for its earlier decisions. */
const TASK_SUBJECT_SCAN = 200;
/** Earlier decisions on the same task the timeline names (the newest). */
const EARLIER_DECISION_LIMIT = 10;
/** Rows read to find the similar decisions (some ended without an answer and are skipped). */
const SIMILAR_SCAN = 12;
/** A longer comment is cut; the task holds the full text. */
const COMMENT_MAX_CHARS = 4000;
/** Standing rules listed for the room. */
const RULE_LIMIT = 50;
/** B7 looks at the viewer's answers of the last 90 days only (an older run of approvals says little now). */
const DELEGATION_LOOKBACK_DAYS = 90;
/** B7 reads this many of the viewer's newest answers; those that could never be left to a room are skipped. */
const DELEGATION_SCAN = 20;
/** Questions or items an answer lists, and how long a label or typed text may be. */
const ANSWER_ENTRY_LIMIT = 20;
const ANSWER_LABEL_MAX = 200;
const ANSWER_TEXT_MAX = 1000;
const ASSIGNEE_FIELDS = sql.raw(`array['assigneeAgentId', 'assigneeUserId']::text[]`);
/** Outcomes that are no answer: such decisions are not shown as similar ones. */
const UNANSWERED_OUTCOMES: ReadonlySet<DecisionRouteOutcome> = new Set(["expired", "cancelled"]);

export interface DecisionDetailViewer {
  /** The signed-in person; null for an agent (no delegation hint, nothing is "mine"). */
  userId: string | null;
  /** The caller's task read predicate (issueReadSqlCondition). */
  readCondition: SQL<boolean>;
  /** The caller's approval read predicate (approvalReadSqlCondition). */
  approvalReadCondition: SQL<boolean>;
  /** B7: whether the caller may write the room's standing rules (owner, admin or a decider of the room). */
  canWriteRules: (departmentId: string) => Promise<boolean>;
  /**
   * What the answer routes let the caller do (the Decision Center's
   * `decisionViewerAccess`), so the open item says whether they may answer it here.
   */
  answerAccess: DecisionViewerAccess;
}

interface TaskRow {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  projectId: string | null;
  parentId: string | null;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  createdAt: Date;
  createdByAgentId: string | null;
  createdByUserId: string | null;
}

/** The question or approval, read the same way for both kinds. */
interface SubjectRow {
  kind: DecisionSubjectKind;
  id: string;
  type: string;
  status: string;
  issueId: string | null;
  question: string | null;
  summary: string | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  addresseeUserId: string | null;
  addresseeAgentId: string | null;
  createdAt: Date;
  /** Read from the subject (null while open); the route's stored value refines it. */
  outcomeFromSubject: DecisionRouteOutcome | null;
  answeredByUserId: string | null;
  answeredByAgentId: string | null;
  answeredAt: Date | null;
  note: string | null;
  answer: DecisionDetailAnswer | null;
}

type RouteRow = typeof decisionRoutes.$inferSelect;
type RoomData = { id: string; key: string; name: string; color: string | null; leadAgentId: string | null };

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readText(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function text(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function cut(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function toIso(value: Date | string | null | undefined): string | null {
  return toDate(value)?.toISOString() ?? null;
}

function asCategory(value: string | null | undefined): DecisionCategory | null {
  return value && (DECISION_CATEGORIES as readonly string[]).includes(value) ? (value as DecisionCategory) : null;
}

function asCard(value: unknown): DecisionCard | null {
  if (!value) return null;
  const parsed = decisionCardSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The note an answer carried: the reason of a "no" or a request for changes, why the card closed, or its summary. */
export function noteOfResult(result: unknown): string | null {
  const record = readRecord(result);
  return (
    readText(record, "reason")
    ?? readText(record, "rejectionReason")
    ?? readText(record, "cancellationReason")
    ?? readText(record, "summaryMarkdown")
  );
}

/** The payload part an answer's labels come from: a question card's questions or an item list's items. */
function answerSource(): SQL<unknown> {
  return sql<unknown>`case ${issueThreadInteractions.kind}
    when 'ask_user_questions' then ${issueThreadInteractions.payload}->'questions'
    when 'request_item_verdicts' then ${issueThreadInteractions.payload}->'items' end`;
}

/**
 * What was chosen on a question card (the chosen options' labels and any
 * typed answer) or an item list (each item's verdict and reason), read from
 * the answer and the card's own labels; null for other cards.
 */
export function answerOfResult(kind: string | null | undefined, source: unknown, result: unknown): DecisionDetailAnswer | null {
  const record = readRecord(result);
  if (kind === "ask_user_questions") {
    const questions = Array.isArray(source) ? source.map(readRecord) : [];
    const answers = Array.isArray(record.answers) ? record.answers.map(readRecord) : [];
    const choices = answers.slice(0, ANSWER_ENTRY_LIMIT).flatMap((answer) => {
      const question = questions.find((entry) => entry.id === answer.questionId) ?? null;
      const options = question && Array.isArray(question.options) ? question.options.map(readRecord) : [];
      const optionIds = Array.isArray(answer.optionIds)
        ? answer.optionIds.filter((id): id is string => typeof id === "string")
        : [];
      const labels = optionIds
        .map((id) => options.find((option) => option.id === id))
        .map((option) => (option ? readText(option, "label") : null))
        .filter((label): label is string => label !== null)
        .map((label) => cut(label, ANSWER_LABEL_MAX));
      const otherText = readText(answer, "otherText");
      if (labels.length === 0 && !otherText) return [];
      const prompt = question ? readText(question, "prompt") : null;
      return [{
        question: prompt ? cut(prompt, ANSWER_TEXT_MAX) : null,
        labels,
        otherText: otherText ? cut(otherText, ANSWER_TEXT_MAX) : null,
      }];
    });
    return choices.length > 0 ? { choices } : null;
  }
  if (kind === "request_item_verdicts") {
    const items = Array.isArray(source) ? source.map(readRecord) : [];
    const resultItems = Array.isArray(record.items) ? record.items.map(readRecord) : [];
    const verdicts = resultItems.slice(0, ANSWER_ENTRY_LIMIT).flatMap((entry): NonNullable<DecisionDetailAnswer["verdicts"]> => {
      const verdict = entry.verdict;
      if (verdict !== "approve" && verdict !== "reject" && verdict !== "defer") return [];
      const item = items.find((candidate) => candidate.id === entry.id) ?? {};
      const label = readText(item, "label") ?? (typeof entry.id === "string" ? entry.id : "");
      const reason = readText(entry, "reason");
      return [{ label: cut(label, ANSWER_LABEL_MAX), verdict, reason: reason ? cut(reason, ANSWER_TEXT_MAX) : null }];
    });
    return verdicts.length > 0 ? { verdicts } : null;
  }
  return null;
}

/** A request for changes refines a rejected question; otherwise the subject's own ending counts. */
function routedInteractionOutcome(input: {
  stored: string | null | undefined;
  kind: string | null | undefined;
  status: string | null | undefined;
  result: unknown;
}): DecisionRouteOutcome | null {
  if (!input.status) return null;
  return effectiveDecisionOutcome(
    input.stored,
    interactionOutcome({ kind: input.kind ?? "", status: input.status, result: input.result }),
  );
}

/** The fields an assignee change names, read from the issue PATCH's receipt or the old values next to the new ones. */
function assigneeFields(details: unknown) {
  const record = readRecord(details);
  const changes = readRecord(record.changes);
  const previous = readRecord(record._previous);
  const patch = readRecord(record.patch);
  return (name: "assigneeAgentId" | "assigneeUserId"): { changed: boolean; from: string | null; value: string | null } => {
    const change = readRecord(changes[name]);
    if ("to" in change) {
      return {
        changed: change.to !== change.from,
        from: typeof change.from === "string" ? change.from : null,
        value: typeof change.to === "string" ? change.to : null,
      };
    }
    if (name in previous) {
      const next = name in record ? record[name] : name in patch ? patch[name] : undefined;
      const from = typeof previous[name] === "string" ? (previous[name] as string) : null;
      if (next === undefined) return { changed: false, from, value: null };
      return { changed: next !== previous[name], from, value: typeof next === "string" ? next : null };
    }
    return { changed: false, from: null, value: null };
  };
}

/**
 * The new assignee an `issue.updated` activity row records, or undefined when
 * the row changed no assignee: the issue PATCH's `changes` receipt, else
 * `_previous` next to a different new value at the top or in a plugin's `patch`.
 */
export function assigneeChangeOf(details: unknown): { agentId: string | null; userId: string | null } | undefined {
  const field = assigneeFields(details);
  const agent = field("assigneeAgentId");
  const user = field("assigneeUserId");
  if (!agent.changed && !user.changed) return undefined;
  return { agentId: agent.value, userId: user.value };
}

/** The assignee a task had before an assignee change (the change's "from" side); both null for nobody. */
export function assigneeBeforeChangeOf(details: unknown): { agentId: string | null; userId: string | null } {
  const field = assigneeFields(details);
  return { agentId: field("assigneeAgentId").from, userId: field("assigneeUserId").from };
}

export function decisionDetailService(db: Db) {
  const routing = decisionRoutingService(db);
  const redactions = createRunSecretRedactionRegistry(db);

  async function readableTask(companyId: string, issueId: string, readCondition: SQL<boolean>): Promise<TaskRow | null> {
    return db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        projectId: issues.projectId,
        parentId: issues.parentId,
        assigneeAgentId: issues.assigneeAgentId,
        assigneeUserId: issues.assigneeUserId,
        createdAt: issues.createdAt,
        createdByAgentId: issues.createdByAgentId,
        createdByUserId: issues.createdByUserId,
      })
      .from(issues)
      .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId), readCondition))
      .then((rows) => rows[0] ?? null);
  }

  async function loadInteraction(companyId: string, subjectId: string): Promise<SubjectRow | null> {
    const row = await db
      .select({
        id: issueThreadInteractions.id,
        issueId: issueThreadInteractions.issueId,
        kind: issueThreadInteractions.kind,
        status: issueThreadInteractions.status,
        title: issueThreadInteractions.title,
        summary: issueThreadInteractions.summary,
        prompt: sql<string | null>`${issueThreadInteractions.payload}->>'prompt'`,
        payloadTitle: sql<string | null>`${issueThreadInteractions.payload}->>'title'`,
        answerSource: answerSource(),
        result: issueThreadInteractions.result,
        addresseeUserId: issueThreadInteractions.addresseeUserId,
        addresseeAgentId: issueThreadInteractions.addresseeAgentId,
        createdByAgentId: issueThreadInteractions.createdByAgentId,
        createdByUserId: issueThreadInteractions.createdByUserId,
        resolvedByUserId: issueThreadInteractions.resolvedByUserId,
        resolvedByAgentId: issueThreadInteractions.resolvedByAgentId,
        resolvedAt: issueThreadInteractions.resolvedAt,
        createdAt: issueThreadInteractions.createdAt,
      })
      .from(issueThreadInteractions)
      .where(and(eq(issueThreadInteractions.id, subjectId), eq(issueThreadInteractions.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) return null;
    const open = row.status === "pending";
    return {
      kind: "interaction",
      id: row.id,
      type: row.kind,
      status: row.status,
      issueId: row.issueId,
      question: text(row.title) ?? text(row.prompt) ?? text(row.payloadTitle) ?? text(row.summary),
      summary: text(row.summary),
      createdByAgentId: row.createdByAgentId ?? null,
      createdByUserId: row.createdByUserId ?? null,
      addresseeUserId: row.addresseeUserId ?? null,
      addresseeAgentId: row.addresseeAgentId ?? null,
      createdAt: toDate(row.createdAt) ?? new Date(0),
      outcomeFromSubject: interactionOutcome({ kind: row.kind, status: row.status, result: row.result }),
      answeredByUserId: open ? null : (row.resolvedByUserId ?? null),
      answeredByAgentId: open ? null : (row.resolvedByAgentId ?? null),
      answeredAt: open ? null : toDate(row.resolvedAt),
      note: open ? null : noteOfResult(row.result),
      answer: open ? null : answerOfResult(row.kind, row.answerSource, row.result),
    };
  }

  async function loadApproval(companyId: string, subjectId: string, approvalReadCondition: SQL<boolean>): Promise<SubjectRow | null> {
    const row = await db
      .select({
        id: approvals.id,
        type: approvals.type,
        status: approvals.status,
        // Only a board approval's title and summary name the decision; other payloads (hires) stay out.
        title: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'title' end`,
        summary: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'summary' end`,
        requestedByAgentId: approvals.requestedByAgentId,
        requestedByUserId: approvals.requestedByUserId,
        decisionNote: approvals.decisionNote,
        decidedByUserId: approvals.decidedByUserId,
        decidedAt: approvals.decidedAt,
        createdAt: approvals.createdAt,
      })
      .from(approvals)
      .where(and(eq(approvals.id, subjectId), eq(approvals.companyId, companyId), approvalReadCondition))
      .then((rows) => rows[0] ?? null);
    if (!row) return null;
    const outcome = approvalOutcome(row.status);
    return {
      kind: "approval",
      id: row.id,
      type: row.type,
      status: row.status,
      issueId: null,
      question: text(row.title),
      summary: text(row.summary),
      createdByAgentId: row.requestedByAgentId ?? null,
      createdByUserId: row.requestedByUserId ?? null,
      addresseeUserId: null,
      addresseeAgentId: null,
      createdAt: toDate(row.createdAt) ?? new Date(0),
      outcomeFromSubject: outcome,
      answeredByUserId: outcome ? (row.decidedByUserId ?? null) : null,
      answeredByAgentId: null,
      answeredAt: outcome ? toDate(row.decidedAt) : null,
      note: outcome ? text(row.decisionNote) : null,
      answer: null,
    };
  }

  /** The first task an approval is linked to (its route names it; else the oldest link). */
  async function approvalIssueId(companyId: string, approvalId: string, route: RouteRow | null): Promise<string | null> {
    if (route?.issueId) return route.issueId;
    return db
      .select({ issueId: issueApprovals.issueId })
      .from(issueApprovals)
      .where(and(eq(issueApprovals.approvalId, approvalId), eq(issueApprovals.companyId, companyId)))
      .orderBy(asc(issueApprovals.createdAt))
      .limit(1)
      .then((rows) => rows[0]?.issueId ?? null);
  }

  async function routeOf(companyId: string, subjectKind: DecisionSubjectKind, subjectId: string): Promise<RouteRow | null> {
    const rows = await db
      .select()
      .from(decisionRoutes)
      .where(
        and(
          eq(decisionRoutes.subjectKind, subjectKind),
          eq(decisionRoutes.subjectId, subjectId),
          eq(decisionRoutes.companyId, companyId),
        ),
      );
    return rows.find((row) => row?.subjectKind === subjectKind && row.subjectId === subjectId) ?? null;
  }

  async function roomRow(companyId: string, departmentId: string | null | undefined): Promise<RoomData | null> {
    if (!departmentId) return null;
    return db
      .select({
        id: departments.id,
        key: departments.key,
        name: departments.name,
        color: departments.color,
        leadAgentId: departments.leadAgentId,
      })
      .from(departments)
      .where(and(eq(departments.id, departmentId), eq(departments.companyId, companyId)))
      .then((rows) => (rows[0] ? { ...rows[0], color: rows[0].color ?? null } : null));
  }

  /**
   * The Decision Center item of an open decision, built by the center itself
   * for this one subject: a question's open questions of its one task, or the
   * one approval by its id (`approvalIds`), with the caller's privacy
   * predicates and answer access, so the item is the center's own.
   */
  async function pendingItem(subject: SubjectRow, companyId: string, viewer: DecisionDetailViewer): Promise<DecisionCenterItem | null> {
    if (subject.status !== "pending") return null;
    if (subject.kind === "interaction" && !subject.issueId) return null;
    const center = await routing.center(companyId, viewer.userId ?? "", "all", {
      ...(subject.kind === "approval" ? { approvalIds: [subject.id] } : { issueIds: [subject.issueId!] }),
      readCondition: viewer.readCondition,
      approvalReadCondition: viewer.approvalReadCondition,
      viewer: viewer.answerAccess,
    });
    return center.items.find((item) => item.subjectKind === subject.kind && item.subjectId === subject.id) ?? null;
  }

  async function origin(
    companyId: string,
    task: TaskRow | null,
    subject: SubjectRow,
    readCondition: SQL<boolean>,
  ): Promise<{
    origin: Omit<DecisionDetailOrigin, "preparedBy" | "roomLead"> & { preparedByAgentId: string | null; roomLeadId: string | null };
  }> {
    const preparedByAgentId = subject.createdByAgentId;
    const [project, parent, items, piece, agentRoom] = await Promise.all([
      task?.projectId
        ? db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(and(eq(projects.id, task.projectId), eq(projects.companyId, companyId)))
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
      task?.parentId ? readableTask(companyId, task.parentId, readCondition) : Promise.resolve(null),
      task
        ? db
          .select({
            id: roadmapItems.id,
            kind: roadmapItems.kind,
            title: roadmapItems.title,
            label: roadmapItems.label,
            status: roadmapItems.status,
          })
          .from(roadmapItemIssues)
          .innerJoin(roadmapItems, eq(roadmapItems.id, roadmapItemIssues.roadmapItemId))
          .where(and(eq(roadmapItemIssues.issueId, task.id), eq(roadmapItemIssues.companyId, companyId)))
          .orderBy(asc(roadmapItemIssues.kind))
          .limit(2)
        : Promise.resolve([]),
      task
        ? db
          .select({
            id: creativeItems.id,
            kind: creativeItems.kind,
            stage: creativeItems.stage,
            designScreenId: creativeItems.designScreenId,
          })
          .from(creativeItems)
          .where(and(eq(creativeItems.issueId, task.id), eq(creativeItems.companyId, companyId)))
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
      preparedByAgentId
        ? db
          .select({
            id: departments.id,
            key: departments.key,
            name: departments.name,
            color: departments.color,
            leadAgentId: departments.leadAgentId,
          })
          .from(departmentAgents)
          .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
          .where(
            and(
              eq(departmentAgents.agentId, preparedByAgentId),
              eq(departments.companyId, companyId),
              isNull(departments.archivedAt),
            ),
          )
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
    ]);
    const [screen, decidedVersion] = await Promise.all([
      piece?.designScreenId
        ? db
          .select({ id: designScreens.id, name: designScreens.name, projectId: designScreens.projectId })
          .from(designScreens)
          .where(
            and(
              eq(designScreens.id, piece.designScreenId),
              eq(designScreens.companyId, companyId),
              isNull(designScreens.archivedAt),
            ),
          )
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
      // The version this question asks about (its card), read among the piece's own versions.
      piece && subject.kind === "interaction"
        ? db
          .select({ id: creativeVersions.id, versionNumber: creativeVersions.versionNumber })
          .from(creativeVersions)
          .where(
            and(
              eq(creativeVersions.creativeItemId, piece.id),
              eq(creativeVersions.companyId, companyId),
              eq(creativeVersions.decisionInteractionId, subject.id),
            ),
          )
          .orderBy(desc(creativeVersions.versionNumber))
          .limit(1)
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
    ]);
    const ref = (row: TaskRow): DecisionDetailTaskRef => ({
      id: row.id,
      identifier: row.identifier ?? null,
      title: row.title,
      status: row.status,
    });
    return {
      origin: {
        task: task ? { ...ref(task), project: project ? { id: project.id, name: project.name } : null } : null,
        parentTask: parent ? ref(parent) : null,
        roadmapItems: items
          .filter((item) => (ROADMAP_ITEM_KINDS as readonly string[]).includes(item.kind))
          .map((item) => ({
            id: item.id,
            kind: item.kind as RoadmapItemKind,
            title: item.title,
            label: item.label ?? null,
            status: item.status,
          })),
        creative: piece
          ? {
            id: piece.id,
            kind: ((CREATIVE_ITEM_KINDS as readonly string[]).includes(piece.kind) ? piece.kind : "creative") as CreativeItemKind,
            stage: ((CREATIVE_STAGES as readonly string[]).includes(piece.stage) ? piece.stage : "brief") as CreativeStage,
            designScreen: screen ? { id: screen.id, name: screen.name, projectId: screen.projectId } : null,
            decidedVersion: decidedVersion ? { id: decidedVersion.id, versionNumber: decidedVersion.versionNumber } : null,
          }
          : null,
        preparedByRoom: agentRoom
          ? { id: agentRoom.id, key: agentRoom.key, name: agentRoom.name, color: agentRoom.color ?? null }
          : null,
        preparedByAgentId,
        roomLeadId: agentRoom?.leadAgentId ?? null,
      },
    };
  }

  /** The task's newest assignee changes from the activity log (oldest first), and whether those are all of them. */
  async function assignments(companyId: string, taskId: string) {
    const rows = await db
      .select({
        actorType: activityLog.actorType,
        actorId: activityLog.actorId,
        agentId: activityLog.agentId,
        details: activityLog.details,
        createdAt: activityLog.createdAt,
      })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, "issue"),
          eq(activityLog.entityId, taskId),
          eq(activityLog.companyId, companyId),
          eq(activityLog.action, "issue.updated"),
          sql`(${activityLog.details}->'changes' ?| ${ASSIGNEE_FIELDS} or ${activityLog.details}->'_previous' ?| ${ASSIGNEE_FIELDS})`,
        ),
      )
      .orderBy(desc(activityLog.createdAt))
      .limit(ASSIGNMENT_LIMIT);
    const changes = rows
      .map((row) => ({ row, change: assigneeChangeOf(row.details) }))
      .filter((entry): entry is { row: (typeof rows)[number]; change: { agentId: string | null; userId: string | null } } =>
        entry.change !== undefined,
      )
      .reverse();
    return { changes, complete: rows.length < ASSIGNMENT_LIMIT };
  }

  /** Earlier routed decisions on the same task (asked before this one), newest first. */
  async function earlierDecisions(
    companyId: string,
    taskId: string,
    current: { kind: DecisionSubjectKind; id: string; createdAt: Date },
    approvalReadCondition: SQL<boolean>,
  ) {
    const [interactionIds, approvalIds] = await Promise.all([
      db
        .select({ id: issueThreadInteractions.id })
        .from(issueThreadInteractions)
        .where(and(eq(issueThreadInteractions.companyId, companyId), eq(issueThreadInteractions.issueId, taskId)))
        .orderBy(desc(issueThreadInteractions.createdAt))
        .limit(TASK_SUBJECT_SCAN)
        .then((rows) => rows.map((row) => row.id).filter((id) => !(current.kind === "interaction" && id === current.id))),
      db
        .select({ id: issueApprovals.approvalId })
        .from(issueApprovals)
        .where(and(eq(issueApprovals.issueId, taskId), eq(issueApprovals.companyId, companyId)))
        .limit(TASK_SUBJECT_SCAN)
        .then((rows) => rows.map((row) => row.id).filter((id) => !(current.kind === "approval" && id === current.id))),
    ]);
    const subjects: SQL[] = [];
    if (interactionIds.length) {
      subjects.push(and(eq(decisionRoutes.subjectKind, "interaction"), inArray(decisionRoutes.subjectId, interactionIds))!);
    }
    if (approvalIds.length) {
      subjects.push(and(eq(decisionRoutes.subjectKind, "approval"), inArray(decisionRoutes.subjectId, approvalIds))!);
    }
    if (subjects.length === 0) return [];
    return db
      .select({
        subjectKind: decisionRoutes.subjectKind,
        subjectId: decisionRoutes.subjectId,
        card: decisionRoutes.card,
        stored: decisionRoutes.outcome,
        createdAt: decisionRoutes.createdAt,
        interactionKind: issueThreadInteractions.kind,
        interactionStatus: issueThreadInteractions.status,
        interactionResult: issueThreadInteractions.result,
        interactionTitle: issueThreadInteractions.title,
        interactionPrompt: sql<string | null>`${issueThreadInteractions.payload}->>'prompt'`,
        interactionPayloadTitle: sql<string | null>`${issueThreadInteractions.payload}->>'title'`,
        interactionAnswerSource: answerSource(),
        approvalStatus: approvals.status,
        approvalTitle: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'title' end`,
        approvalNote: approvals.decisionNote,
      })
      .from(decisionRoutes)
      .leftJoin(
        issueThreadInteractions,
        and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
      )
      .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
      .where(
        and(
          eq(decisionRoutes.companyId, companyId),
          or(...subjects),
          lt(decisionRoutes.createdAt, current.createdAt),
          // An approval also linked to a task the caller may not read stays out.
          or(ne(decisionRoutes.subjectKind, "approval"), approvalReadCondition),
        ),
      )
      .orderBy(desc(decisionRoutes.createdAt))
      .limit(EARLIER_DECISION_LIMIT);
  }

  /** Answered decisions of the same room and type in the last 60 days, the caller may read, newest first. */
  async function similarDecisions(
    companyId: string,
    input: { departmentId: string; category: DecisionCategory; subjectId: string; now: Date },
    viewer: DecisionDetailViewer,
  ) {
    const since = new Date(input.now.getTime() - DECISION_DETAIL_SIMILAR_DAYS * DAY_MS);
    const rows = await db
      .select({
        subjectKind: decisionRoutes.subjectKind,
        subjectId: decisionRoutes.subjectId,
        card: decisionRoutes.card,
        stored: decisionRoutes.outcome,
        createdAt: decisionRoutes.createdAt,
        interactionKind: issueThreadInteractions.kind,
        interactionStatus: issueThreadInteractions.status,
        interactionResult: issueThreadInteractions.result,
        interactionTitle: issueThreadInteractions.title,
        interactionPrompt: sql<string | null>`${issueThreadInteractions.payload}->>'prompt'`,
        interactionPayloadTitle: sql<string | null>`${issueThreadInteractions.payload}->>'title'`,
        interactionAnswerSource: answerSource(),
        resolvedByUserId: issueThreadInteractions.resolvedByUserId,
        resolvedByAgentId: issueThreadInteractions.resolvedByAgentId,
        resolvedAt: issueThreadInteractions.resolvedAt,
        approvalStatus: approvals.status,
        approvalTitle: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'title' end`,
        approvalNote: approvals.decisionNote,
        decidedByUserId: approvals.decidedByUserId,
        decidedAt: approvals.decidedAt,
        issueId: issues.id,
        issueIdentifier: issues.identifier,
        issueTitle: issues.title,
      })
      .from(decisionRoutes)
      .leftJoin(
        issueThreadInteractions,
        and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
      )
      .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
      .leftJoin(
        issues,
        and(
          sql`${issues.id} = coalesce(${issueThreadInteractions.issueId}, ${decisionRoutes.issueId})`,
          eq(issues.companyId, decisionRoutes.companyId),
        ),
      )
      .where(
        and(
          eq(decisionRoutes.companyId, companyId),
          eq(decisionRoutes.departmentId, input.departmentId),
          eq(decisionRoutes.category, input.category),
          gte(decisionRoutes.createdAt, since),
          ne(decisionRoutes.subjectId, input.subjectId),
          or(
            // A question: answered, on a task the caller may read.
            and(
              eq(decisionRoutes.subjectKind, "interaction"),
              isNotNull(issueThreadInteractions.id),
              ne(issueThreadInteractions.status, "pending"),
              isNotNull(issues.id),
              viewer.readCondition,
            ),
            // An approval: decided, and one the caller may read (all its linked tasks are readable).
            and(
              eq(decisionRoutes.subjectKind, "approval"),
              isNotNull(approvals.id),
              ne(approvals.status, "pending"),
              viewer.approvalReadCondition,
            ),
          ),
        ),
      )
      .orderBy(desc(decisionRoutes.createdAt))
      .limit(SIMILAR_SCAN);
    const similar: Array<{
      entry: Omit<DecisionDetailSimilar, "answeredByName">;
      answeredByUserId: string | null;
      answeredByAgentId: string | null;
    }> = [];
    for (const row of rows) {
      const isApproval = row.subjectKind === "approval";
      const outcome = isApproval
        ? approvalOutcome(row.approvalStatus)
        : routedInteractionOutcome({
          stored: row.stored,
          kind: row.interactionKind,
          status: row.interactionStatus,
          result: row.interactionResult,
        });
      if (!outcome || UNANSWERED_OUTCOMES.has(outcome)) continue;
      const card = asCard(row.card);
      similar.push({
        entry: {
          subjectKind: isApproval ? "approval" : "interaction",
          subjectId: row.subjectId,
          question:
            card?.question
            ?? (isApproval
              ? text(row.approvalTitle)
              : text(row.interactionTitle) ?? text(row.interactionPrompt) ?? text(row.interactionPayloadTitle)),
          outcome,
          answeredAt: toIso(isApproval ? row.decidedAt : row.resolvedAt),
          note: isApproval ? text(row.approvalNote) : noteOfResult(row.interactionResult),
          answer: isApproval ? null : answerOfResult(row.interactionKind, row.interactionAnswerSource, row.interactionResult),
          createdAt: toIso(row.createdAt)!,
          issue: row.issueId ? { id: row.issueId, identifier: row.issueIdentifier ?? null, title: row.issueTitle ?? "" } : null,
        },
        answeredByUserId: isApproval ? (row.decidedByUserId ?? null) : (row.resolvedByUserId ?? null),
        answeredByAgentId: isApproval ? null : (row.resolvedByAgentId ?? null),
      });
      if (similar.length >= DECISION_DETAIL_SIMILAR_LIMIT) break;
    }
    return similar;
  }

  /** The room's active standing rules (text only), oldest first. */
  async function standingRules(companyId: string, departmentId: string): Promise<Array<{ id: string; body: string }>> {
    return db
      .select({ id: departmentStandingRules.id, body: departmentStandingRules.body })
      .from(departmentStandingRules)
      .where(
        and(
          eq(departmentStandingRules.departmentId, departmentId),
          eq(departmentStandingRules.companyId, companyId),
          isNull(departmentStandingRules.archivedAt),
        ),
      )
      .orderBy(asc(departmentStandingRules.createdAt))
      .limit(RULE_LIMIT);
  }

  /** The task's newest human comments (never an agent's message or a run's output), newest first. */
  async function humanComments(companyId: string, taskId: string) {
    return db
      .select({
        id: issueComments.id,
        body: issueComments.body,
        createdAt: issueComments.createdAt,
        authorUserId: issueComments.authorUserId,
      })
      .from(issueComments)
      .where(
        and(
          eq(issueComments.companyId, companyId),
          eq(issueComments.issueId, taskId),
          isNotNull(issueComments.authorUserId),
          isNull(issueComments.authorAgentId),
          isNull(issueComments.derivedAuthorAgentId),
          isNull(issueComments.createdByRunId),
          isNull(issueComments.deletedAt),
          eq(issueComments.origin, "comment"),
          or(isNull(issueComments.authorType), eq(issueComments.authorType, "user")),
          sql`coalesce(${issueComments.presentation}->>'kind', 'message') <> 'system_notice'`,
        ),
      )
      .orderBy(desc(issueComments.createdAt))
      .limit(DECISION_DETAIL_COMMENT_LIMIT);
  }

  /**
   * B7: the viewer approved their newest DECISION_DELEGATION_STREAK answers
   * of this room and type, may write the room's rules, and wrote no rule for
   * the room since the newest of those answers. Never for an excluded type or
   * a decision whose question, task or card is about a store submission, a
   * release or a device test; such answers do not count toward the run either
   * (approving a device test says nothing about leaving the rest to the room).
   */
  async function delegationHint(
    companyId: string,
    input: { room: DecisionDetailRoom | null; category: DecisionCategory | null; texts: Array<string | null>; now: Date },
    viewer: DecisionDetailViewer,
  ): Promise<DecisionDelegationHint | null> {
    const { room, category } = input;
    if (!viewer.userId || !room || !category) return null;
    if (decisionDelegationExcluded({ category, texts: input.texts })) return null;
    const since = new Date(input.now.getTime() - DELEGATION_LOOKBACK_DAYS * DAY_MS);
    const answeredAt = sql<Date | string>`coalesce(${issueThreadInteractions.resolvedAt}, ${approvals.decidedAt}, ${decisionRoutes.updatedAt})`;
    const rows = await db
      .select({
        subjectKind: decisionRoutes.subjectKind,
        stored: decisionRoutes.outcome,
        card: decisionRoutes.card,
        interactionKind: issueThreadInteractions.kind,
        interactionStatus: issueThreadInteractions.status,
        interactionResult: issueThreadInteractions.result,
        interactionTitle: issueThreadInteractions.title,
        interactionPrompt: sql<string | null>`${issueThreadInteractions.payload}->>'prompt'`,
        approvalStatus: approvals.status,
        approvalTitle: sql<string | null>`case when ${approvals.type} = 'request_board_approval' then ${approvals.payload}->>'title' end`,
        taskTitle: issues.title,
        answeredAt,
      })
      .from(decisionRoutes)
      .leftJoin(
        issueThreadInteractions,
        and(eq(decisionRoutes.subjectKind, "interaction"), eq(issueThreadInteractions.id, decisionRoutes.subjectId)),
      )
      .leftJoin(approvals, and(eq(decisionRoutes.subjectKind, "approval"), eq(approvals.id, decisionRoutes.subjectId)))
      .leftJoin(
        issues,
        and(
          sql`${issues.id} = coalesce(${issueThreadInteractions.issueId}, ${decisionRoutes.issueId})`,
          eq(issues.companyId, decisionRoutes.companyId),
        ),
      )
      .where(
        and(
          eq(decisionRoutes.companyId, companyId),
          eq(decisionRoutes.departmentId, room.id),
          eq(decisionRoutes.category, category),
          gte(decisionRoutes.createdAt, since),
          or(
            and(
              eq(decisionRoutes.subjectKind, "interaction"),
              eq(issueThreadInteractions.resolvedByUserId, viewer.userId),
              ne(issueThreadInteractions.status, "pending"),
            ),
            and(
              eq(decisionRoutes.subjectKind, "approval"),
              eq(approvals.decidedByUserId, viewer.userId),
              ne(approvals.status, "pending"),
            ),
          ),
        ),
      )
      .orderBy(sql`${answeredAt} desc`)
      .limit(DELEGATION_SCAN);
    const counted = rows
      .filter((row) => {
        const card = asCard(row.card);
        const question =
          card?.question
          ?? (row.subjectKind === "approval" ? text(row.approvalTitle) : text(row.interactionTitle) ?? text(row.interactionPrompt));
        return !decisionDelegationExcluded({
          category,
          texts: decisionDelegationTexts({ question, taskTitle: row.taskTitle, card }),
        });
      })
      .slice(0, DECISION_DELEGATION_STREAK);
    const outcomes = counted.map((row) =>
      row.subjectKind === "approval"
        ? approvalOutcome(row.approvalStatus)
        : routedInteractionOutcome({
          stored: row.stored,
          kind: row.interactionKind,
          status: row.interactionStatus,
          result: row.interactionResult,
        }),
    );
    if (!isDecisionDelegationStreak(outcomes)) return null;
    if (!(await viewer.canWriteRules(room.id))) return null;
    const newest = toDate(counted[0]?.answeredAt ?? null);
    const oldest = toDate(counted[DECISION_DELEGATION_STREAK - 1]?.answeredAt ?? null);
    if (!newest || !oldest) return null;
    // A rule the viewer wrote for the room after these answers: they already acted on them.
    const ruleSince = await db
      .select({ id: departmentStandingRules.id })
      .from(departmentStandingRules)
      .where(
        and(
          eq(departmentStandingRules.departmentId, room.id),
          eq(departmentStandingRules.companyId, companyId),
          eq(departmentStandingRules.createdByUserId, viewer.userId),
          isNull(departmentStandingRules.archivedAt),
          gte(departmentStandingRules.createdAt, newest),
        ),
      )
      .limit(1);
    if (ruleSince.length > 0) return null;
    return {
      room,
      category,
      approvedInARow: DECISION_DELEGATION_STREAK,
      streakStartsAt: oldest.toISOString(),
      streakEndsAt: newest.toISOString(),
    };
  }

  async function names(userIds: Iterable<string | null | undefined>, agentIds: Iterable<string | null | undefined>, companyId: string) {
    const users = Array.from(new Set(Array.from(userIds).filter((id): id is string => Boolean(id))));
    const agentList = Array.from(new Set(Array.from(agentIds).filter((id): id is string => Boolean(id))));
    const [userRows, agentRows] = await Promise.all([
      users.length
        ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, users))
        : Promise.resolve([]),
      agentList.length
        ? db
          .select({ id: agents.id, name: agents.name })
          .from(agents)
          .where(and(inArray(agents.id, agentList), eq(agents.companyId, companyId)))
        : Promise.resolve([]),
    ]);
    return {
      users: new Map(userRows.map((row) => [row.id, row.name ?? null])),
      agents: new Map(agentRows.map((row) => [row.id, row.name])),
    };
  }

  return {
    /**
     * One decision with its context, or null when the company has no such
     * question or approval, or the caller may not read it (or its task).
     */
    async detail(
      companyId: string,
      subjectKind: DecisionSubjectKind,
      subjectId: string,
      viewer: DecisionDetailViewer,
      now = new Date(),
    ): Promise<DecisionDetail | null> {
      const subject =
        subjectKind === "interaction"
          ? await loadInteraction(companyId, subjectId)
          : await loadApproval(companyId, subjectId, viewer.approvalReadCondition);
      if (!subject) return null;
      const route = await routeOf(companyId, subject.kind, subject.id);

      let task: TaskRow | null = null;
      if (subject.kind === "interaction") {
        // A question on a task the caller may not read looks like a missing one.
        task = subject.issueId ? await readableTask(companyId, subject.issueId, viewer.readCondition) : null;
        if (!task) return null;
      } else {
        const issueId = await approvalIssueId(companyId, subject.id, route);
        task = issueId ? await readableTask(companyId, issueId, viewer.readCondition) : null;
      }

      const card = asCard(route?.card);
      const category = asCategory(route?.category);
      const roomData = await roomRow(companyId, route?.departmentId);
      const room: DecisionDetailRoom | null = roomData
        ? { id: roomData.id, key: roomData.key, name: roomData.name, color: roomData.color }
        : null;
      const outcome = subject.kind === "interaction"
        ? effectiveDecisionOutcome(route?.outcome, subject.outcomeFromSubject)
        : subject.outcomeFromSubject;
      const question = card?.question ?? subject.question;

      const taskId = task?.id ?? null;
      const emptyAssignments = { changes: [], complete: true } as Awaited<ReturnType<typeof assignments>>;
      const [item, originData, assigned, earlier, similarRows, rules, commentRows, hint] = await Promise.all([
        pendingItem(subject, companyId, viewer),
        origin(companyId, task, subject, viewer.readCondition),
        taskId ? assignments(companyId, taskId) : Promise.resolve(emptyAssignments),
        taskId
          ? earlierDecisions(
            companyId,
            taskId,
            { kind: subject.kind, id: subject.id, createdAt: toDate(route?.createdAt) ?? subject.createdAt },
            viewer.approvalReadCondition,
          )
          : Promise.resolve<Awaited<ReturnType<typeof earlierDecisions>>>([]),
        room && category
          ? similarDecisions(companyId, { departmentId: room.id, category, subjectId: subject.id, now }, viewer)
          : Promise.resolve<Awaited<ReturnType<typeof similarDecisions>>>([]),
        room ? standingRules(companyId, room.id) : Promise.resolve<Array<{ id: string; body: string }>>([]),
        taskId ? humanComments(companyId, taskId) : Promise.resolve<Awaited<ReturnType<typeof humanComments>>>([]),
        delegationHint(
          companyId,
          { room, category, texts: decisionDelegationTexts({ question, taskTitle: task?.title ?? null, card }), now },
          viewer,
        ),
      ]);
      const { origin: originRaw } = originData;

      // Who the task was given to when it was opened: the first change's old value, or (no change) its assignee now.
      const firstChange = assigned.changes[0];
      const assignedAtCreation = !task
        ? null
        : firstChange
          ? assigned.complete
            ? assigneeBeforeChangeOf(firstChange.row.details)
            : null
          : { agentId: task.assigneeAgentId, userId: task.assigneeUserId };

      const named = await names(
        [
          task?.createdByUserId,
          subject.createdByUserId,
          subject.answeredByUserId,
          subject.addresseeUserId,
          assignedAtCreation?.userId,
          ...assigned.changes.flatMap(({ row, change }) => [row.actorType === "user" ? row.actorId : null, change.userId]),
          ...similarRows.map((row) => row.answeredByUserId),
          ...commentRows.map((row) => row.authorUserId),
          ...(route?.deciderUserIds ?? []),
        ],
        [
          task?.createdByAgentId,
          subject.createdByAgentId,
          subject.answeredByAgentId,
          subject.addresseeAgentId,
          originRaw.roomLeadId,
          assignedAtCreation?.agentId,
          ...assigned.changes.flatMap(({ row, change }) => [row.agentId, change.agentId]),
          ...similarRows.map((row) => row.answeredByAgentId),
        ],
        companyId,
      );
      const user = (id: string | null | undefined): DecisionDetailPerson | null =>
        id ? { kind: "user", id, name: named.users.get(id) ?? null } : null;
      const agent = (id: string | null | undefined): DecisionDetailPerson | null =>
        id ? { kind: "agent", id, name: named.agents.get(id) ?? null } : null;
      const preparer = agent(subject.createdByAgentId) ?? user(subject.createdByUserId);
      const answeredBy = agent(subject.answeredByAgentId) ?? user(subject.answeredByUserId);
      const taskCreator = task ? agent(task.createdByAgentId) ?? user(task.createdByUserId) : null;

      const timeline: DecisionTimelineEntry[] = [];
      if (task) {
        timeline.push({ kind: "task_created", at: toIso(task.createdAt)!, actor: taskCreator });
        const creationAssignee = agent(assignedAtCreation?.agentId) ?? user(assignedAtCreation?.userId);
        if (creationAssignee) {
          timeline.push({ kind: "task_assigned", at: toIso(task.createdAt)!, actor: taskCreator, assignee: creationAssignee });
        }
      }
      for (const { row, change } of assigned.changes) {
        timeline.push({
          kind: "task_assigned",
          at: toIso(row.createdAt)!,
          actor: row.actorType === "agent" ? agent(row.agentId ?? row.actorId) : row.actorType === "user" ? user(row.actorId) : null,
          assignee: agent(change.agentId) ?? user(change.userId),
        });
      }
      for (const row of earlier) {
        const isApproval = row.subjectKind === "approval";
        const earlierCard = asCard(row.card);
        timeline.push({
          kind: "earlier_decision",
          at: toIso(row.createdAt)!,
          actor: null,
          decision: {
            subjectKind: isApproval ? "approval" : "interaction",
            subjectId: row.subjectId,
            question:
              earlierCard?.question
              ?? (isApproval
                ? text(row.approvalTitle)
                : text(row.interactionTitle) ?? text(row.interactionPrompt) ?? text(row.interactionPayloadTitle)),
            outcome: isApproval
              ? approvalOutcome(row.approvalStatus)
              : routedInteractionOutcome({
                stored: row.stored,
                kind: row.interactionKind,
                status: row.interactionStatus,
                result: row.interactionResult,
              }),
            note: isApproval ? text(row.approvalNote) : noteOfResult(row.interactionResult),
            answer: isApproval ? null : answerOfResult(row.interactionKind, row.interactionAnswerSource, row.interactionResult),
          },
        });
      }
      timeline.push({ kind: "card_opened", at: toIso(route?.createdAt ?? subject.createdAt)!, actor: preparer });
      const endedAt = toDate(subject.answeredAt ?? (outcome ? route?.updatedAt : null));
      const deadline = toDate(route?.deadlineAt);
      // The time to answer ran out while the card waited (an answer after it, or none yet).
      if (deadline && deadline.getTime() < (endedAt ?? now).getTime()) {
        timeline.push({ kind: "deadline_passed", at: deadline.toISOString(), actor: null });
      }
      if (route?.escalatedAt) timeline.push({ kind: "escalated", at: toIso(route.escalatedAt)!, actor: null });
      if (outcome) {
        timeline.push({
          kind: decisionClosedWithoutAnswer(outcome) ? "closed" : "answered",
          at: (endedAt ?? subject.createdAt).toISOString(),
          actor: answeredBy,
          outcome,
        });
      }
      timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

      const comments: DecisionDetailComment[] = commentRows.map((row) => ({
        id: row.id,
        authorName: named.users.get(row.authorUserId ?? "") ?? null,
        createdAt: toIso(row.createdAt)!,
        body: row.body,
      }));

      const deciderIds = route?.deciderUserIds ?? [];
      const urgency: DecisionUrgency = route?.urgency === "urgent" ? "urgent" : "normal";
      const detail: DecisionDetail = {
        companyId,
        subject: { kind: subject.kind, id: subject.id, type: subject.type, status: subject.status },
        question,
        summary: subject.summary,
        category,
        room,
        urgency,
        addressee: agent(subject.addresseeAgentId) ?? user(subject.addresseeUserId),
        item,
        card,
        outcome: outcome
          ? { outcome, answeredBy, answeredAt: toIso(subject.answeredAt), note: subject.note, answer: subject.answer }
          : null,
        origin: {
          task: originRaw.task,
          parentTask: originRaw.parentTask,
          roadmapItems: originRaw.roadmapItems,
          creative: originRaw.creative,
          preparedBy:
            subject.createdByAgentId && named.agents.has(subject.createdByAgentId)
              ? { id: subject.createdByAgentId, name: named.agents.get(subject.createdByAgentId)! }
              : null,
          preparedByRoom: originRaw.preparedByRoom,
          roomLead:
            originRaw.roomLeadId && named.agents.has(originRaw.roomLeadId)
              ? { id: originRaw.roomLeadId, name: named.agents.get(originRaw.roomLeadId)! }
              : null,
        },
        timeline,
        similar: similarRows.map(({ entry, answeredByUserId, answeredByAgentId }) => ({
          ...entry,
          answeredByName:
            (answeredByAgentId ? named.agents.get(answeredByAgentId) : null)
            ?? (answeredByUserId ? named.users.get(answeredByUserId) : null)
            ?? null,
        })),
        standingRules: rules.map((rule) => ({ id: rule.id, body: rule.body })),
        comments,
        technicalDetails: {
          routeId: route?.id ?? null,
          subjectKind: subject.kind,
          subjectId: subject.id,
          type: subject.type,
          status: subject.status,
          urgency,
          createdAt: toIso(subject.createdAt)!,
          deadlineAt: toIso(route?.deadlineAt),
          escalationLevel: route?.escalationLevel ?? 0,
          escalatedAt: toIso(route?.escalatedAt),
          deciders: deciderIds.map((userId) => ({ userId, name: named.users.get(userId) ?? null })),
          cardDetails: card?.technicalDetails ?? null,
        },
        delegationHint: hint,
      };

      // The task's run secrets are taken out of everything shown (card text, notes, comments), as on the task
      // itself; a comment is cut only afterwards, so a secret at the cut cannot slip through.
      const redacted = task ? await redactions.redactForIssue(companyId, task.id, detail) : detail;
      return {
        ...redacted,
        comments: redacted.comments.map((comment) => ({
          ...comment,
          body: comment.body.length > COMMENT_MAX_CHARS ? `${comment.body.slice(0, COMMENT_MAX_CHARS)}…` : comment.body,
        })),
      };
    },
  };
}

export type DecisionDetailService = ReturnType<typeof decisionDetailService>;
