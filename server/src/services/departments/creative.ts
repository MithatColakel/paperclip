/**
 * Fork: creative pieces (marketing video, picture, copy) and product design
 * proposals. Each one is a task; this adds its context (the campaign or release
 * it is for, the requesting room, the brief), its versions, people's comments
 * and its decision. Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, max, ne, not, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@paperclipai/db";
import {
  agents,
  assets,
  authUsers,
  creativeComments,
  creativeItems,
  creativeVersions,
  decisionRoutes,
  departments,
  issueAttachments,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  CREATIVE_CLOSED_STAGES,
  CREATIVE_STAGES,
  ROADMAP_TERMINAL_STATUSES,
  decisionCardSchema,
  type CreateCreativeComment,
  type CreateCreativeItem,
  type CreateCreativeVersion,
  type CreativeBrief,
  type CreativeComment,
  type CreativeItem,
  type CreativeItemDetail,
  type CreativeItemKind,
  type CreativeItemSummary,
  type CreativeItemsResponse,
  type CreativeStage,
  type CreativeVersion,
  type CreativeVersionDecision,
  type CreativeVersionVerdict,
  type DecisionRouteOutcome,
  type DecisionUrgency,
  type RoadmapItemKind,
  type RoadmapItemStatus,
  type UpdateCreativeItem,
  type UpdateCreativeVersion,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { conflict, unprocessable } from "../../errors.js";
import {
  creativeActivity,
  designScreensForProposal,
  readableBuildIssues,
  resolveDesignScreen,
  versionVerdict,
} from "./creative-extras.js";
import { assertCommentMedia, assertSetMedia, insertSetMedia, loadVersionMedia, setOverviews } from "./creative-sets.js";
import { departmentService } from "./departments.js";
import { briefForCreate, briefForUpdate } from "./design-brief.js";
import { performanceService } from "./performance.js";
import type { ReleaseActivityActor } from "./release-labels.js";
import { mirroredLabelNames, pendingQuestionsByIssue, roadmapDisplayLabel, roadmapService } from "./roadmap.js";

type CreativeRow = typeof creativeItems.$inferSelect;
type VersionRow = typeof creativeVersions.$inferSelect;
type SourceRow = { id: string; kind: string; companyId: string; status: string; archivedAt: Date | null };

/** The fields of a piece's task that access checks and the stage rule read. */
export interface CreativeTaskRef {
  id: string;
  companyId: string;
  projectId: string | null;
  parentId: string | null;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  status: string;
  identifier: string | null;
  title: string;
}

/** Who reads: the caller's task privacy filter (`issueReadSqlCondition`); tasks it hides are left out. */
export interface CreativeReadOptions {
  readCondition?: SQL<boolean>;
}

/** Who links the task to its release or campaign (the release label change names them). */
export interface CreativeWriteOptions {
  actor?: ReleaseActivityActor | null;
}

/** The longest line a task may have in its release or campaign (`setIssueRoadmapItemSchema`). */
export const ROADMAP_LINK_SUMMARY_MAX = 400;

const DAY_MS = 24 * 60 * 60 * 1000;

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDateString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function attachmentUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readText(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function isMedia(contentType: string | null | undefined): contentType is string {
  return Boolean(contentType && (contentType.startsWith("image/") || contentType.startsWith("video/")));
}

export function toCreativeItem(row: CreativeRow): CreativeItem {
  return {
    id: row.id,
    companyId: row.companyId,
    issueId: row.issueId,
    kind: (row.kind as CreativeItemKind) ?? "creative",
    projectId: row.projectId ?? null,
    sourceItemId: row.sourceItemId ?? null,
    requestedByDepartmentId: row.requestedByDepartmentId ?? null,
    brief: (row.brief as CreativeBrief) ?? {},
    stage: row.stage as CreativeStage,
    format: row.format ?? null,
    channel: row.channel ?? null,
    dueDate: toDateString(row.dueDate),
    publishedAt: toIso(row.publishedAt),
    notes: row.notes ?? null,
    designScreenId: row.designScreenId ?? null,
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
  };
}

/** Fork (design revisions): the partial unique index that keeps one open proposal per screen. */
export const OPEN_SCREEN_PROPOSAL_CONSTRAINT = "creative_items_open_screen_proposal_uq";

/** 409 `design_proposal_open`: the screen already has an open proposal (a race, or a reopened old one). */
export function openProposalConflict(screenId: string | null | undefined) {
  return conflict("Bu ekranın açık bir değişiklik işi zaten var.", {
    code: "design_proposal_open",
    params: { screenId: screenId ?? null },
  });
}

// A version's verdict is the answer to its decision card (moved to creative-extras.ts, where the
// product screens derive their live picture from it; re-exported here for the existing callers).
export { versionVerdict };

/** The decision outcome a version's verdict stands for; null while it waits or when nothing was asked. */
function verdictOutcome(verdict: CreativeVersionVerdict): DecisionRouteOutcome | null {
  return verdict === "none" || verdict === "pending" ? null : verdict;
}

/** What the task does in its release or campaign: the brief's goal, cut to the allowed length. */
export function roadmapLinkSummary(brief: CreativeBrief | null | undefined): string | undefined {
  const goal = typeof brief?.goal === "string" ? brief.goal.trim() : "";
  if (goal.length === 0) return undefined;
  if (goal.length <= ROADMAP_LINK_SUMMARY_MAX) return goal;
  return `${goal.slice(0, ROADMAP_LINK_SUMMARY_MAX - 1).trimEnd()}…`;
}

export function creativeService(db: Db) {
  const depts = departmentService(db);
  const performance = performanceService(db);

  async function getRow(id: string): Promise<CreativeRow | null> {
    return db.select().from(creativeItems).where(eq(creativeItems.id, id)).then((rows) => rows[0] ?? null);
  }

  async function getVersion(id: string): Promise<VersionRow | null> {
    return db.select().from(creativeVersions).where(eq(creativeVersions.id, id)).then((rows) => rows[0] ?? null);
  }

  async function getSource(companyId: string, sourceItemId: string): Promise<SourceRow> {
    const row = await db
      .select({
        id: roadmapItems.id,
        kind: roadmapItems.kind,
        companyId: roadmapItems.companyId,
        status: roadmapItems.status,
        archivedAt: roadmapItems.archivedAt,
      })
      .from(roadmapItems)
      .where(and(eq(roadmapItems.id, sourceItemId), eq(roadmapItems.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!row) throw unprocessable("sourceItemId must name a release or campaign of this company");
    return row;
  }

  /** New work goes only into an open release or campaign: not an archived, released, finished, stopped or cancelled one. */
  function assertOpenSource(source: SourceRow) {
    if (source.archivedAt) {
      throw unprocessable("That release or campaign is archived; pick an open one", { code: "source_archived" });
    }
    if (ROADMAP_TERMINAL_STATUSES.includes(source.status)) {
      throw unprocessable("That release or campaign is already over; pick an open one", {
        code: "source_closed",
        status: source.status,
      });
    }
  }

  /** The piece's task, with the fields access checks need. */
  async function getTask(issueId: string): Promise<CreativeTaskRef | null> {
    return db
      .select({
        id: issues.id,
        companyId: issues.companyId,
        projectId: issues.projectId,
        parentId: issues.parentId,
        assigneeAgentId: issues.assigneeAgentId,
        assigneeUserId: issues.assigneeUserId,
        status: issues.status,
        identifier: issues.identifier,
        title: issues.title,
      })
      .from(issues)
      .where(eq(issues.id, issueId))
      .then((rows) => rows[0] ?? null);
  }

  /**
   * A version's decision card: a question on the piece's task that is still
   * open, is asked of people (not of an agent) and decides no other version.
   * So a version shows only an answer a decider gave after it was asked.
   */
  async function assertVersionDecision(issueId: string, interactionId: string, exceptVersionId?: string) {
    const interaction = await db
      .select({
        id: issueThreadInteractions.id,
        status: issueThreadInteractions.status,
        addresseeAgentId: issueThreadInteractions.addresseeAgentId,
      })
      .from(issueThreadInteractions)
      .where(and(eq(issueThreadInteractions.id, interactionId), eq(issueThreadInteractions.issueId, issueId)))
      .then((rows) => rows[0] ?? null);
    if (!interaction) throw unprocessable("decisionInteractionId must be a decision card on this task");
    if (interaction.status !== "pending") {
      throw unprocessable("decisionInteractionId must be a decision card that is still open", {
        code: "decision_already_answered",
      });
    }
    if (interaction.addresseeAgentId) {
      throw unprocessable("decisionInteractionId must be a question for people, not for an agent", {
        code: "decision_not_for_people",
      });
    }
    const taken = await db
      .select({ id: creativeVersions.id })
      .from(creativeVersions)
      .where(
        and(
          eq(creativeVersions.decisionInteractionId, interactionId),
          exceptVersionId ? ne(creativeVersions.id, exceptVersionId) : undefined,
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (taken) throw conflict("That decision card already decides another version", { code: "decision_in_use" });
  }

  async function assertRefs(
    companyId: string,
    input: { sourceItemId?: string | null; projectId?: string | null; requestedByDepartmentId?: string | null },
  ) {
    if (input.sourceItemId) await getSource(companyId, input.sourceItemId);
    if (input.projectId) {
      const row = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("projectId must name a project of this company");
    }
    if (input.requestedByDepartmentId) {
      const row = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.id, input.requestedByDepartmentId), eq(departments.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("requestedByDepartmentId must name a department of this company");
    }
  }

  async function summarize(
    companyId: string,
    rows: CreativeRow[],
    options: CreativeReadOptions = {},
  ): Promise<CreativeItemSummary[]> {
    if (rows.length === 0) return [];
    const issueIds = rows.map((row) => row.issueId);
    const ids = rows.map((row) => row.id);
    const [issueRows, sourceRows, projectRows, departmentRows, previewRows, latestRows, pending, performanceByItem] =
      await Promise.all([
        db
          .select({
            id: issues.id,
            identifier: issues.identifier,
            title: issues.title,
            status: issues.status,
            projectId: issues.projectId,
            assigneeAgentName: agents.name,
          })
          .from(issues)
          .leftJoin(agents, eq(agents.id, issues.assigneeAgentId))
          // A piece whose task the reader may not see is left out (no issue row below).
          .where(and(inArray(issues.id, issueIds), options.readCondition)),
        db
          .select({
            id: roadmapItems.id,
            kind: roadmapItems.kind,
            title: roadmapItems.title,
            status: roadmapItems.status,
            // Fork (release-work): what the release's one name is made of.
            label: roadmapItems.label,
            metadata: roadmapItems.metadata,
            projectId: roadmapItems.projectId,
            issueLabelId: roadmapItems.issueLabelId,
          })
          .from(roadmapItems)
          .where(
            inArray(
              roadmapItems.id,
              rows.map((row) => row.sourceItemId).filter((id): id is string => Boolean(id)).concat("00000000-0000-0000-0000-000000000000"),
            ),
          ),
        db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.companyId, companyId)),
        db
          .select({ id: departments.id, key: departments.key, name: departments.name, color: departments.color })
          .from(departments)
          .where(eq(departments.companyId, companyId)),
        db
          .select({
            issueId: issueAttachments.issueId,
            attachmentId: issueAttachments.id,
            contentType: assets.contentType,
            createdAt: issueAttachments.createdAt,
          })
          .from(issueAttachments)
          .innerJoin(assets, eq(assets.id, issueAttachments.assetId))
          .where(
            and(
              inArray(issueAttachments.issueId, issueIds),
              sql`(${assets.contentType} like 'image/%' or ${assets.contentType} like 'video/%')`,
            ),
          )
          .orderBy(desc(issueAttachments.createdAt)),
        // The newest version of each piece, with its file and the answer to its decision card.
        db
          .selectDistinctOn([creativeVersions.creativeItemId], {
            itemId: creativeVersions.creativeItemId,
            versionId: creativeVersions.id,
            versionNumber: creativeVersions.versionNumber,
            attachmentId: creativeVersions.attachmentId,
            contentType: assets.contentType,
            decisionInteractionId: creativeVersions.decisionInteractionId,
            interactionKind: issueThreadInteractions.kind,
            interactionStatus: issueThreadInteractions.status,
            interactionResult: issueThreadInteractions.result,
            routeOutcome: decisionRoutes.outcome,
          })
          .from(creativeVersions)
          .leftJoin(issueAttachments, eq(issueAttachments.id, creativeVersions.attachmentId))
          .leftJoin(assets, eq(assets.id, issueAttachments.assetId))
          .leftJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
          .leftJoin(
            decisionRoutes,
            and(
              eq(decisionRoutes.subjectKind, "interaction"),
              eq(decisionRoutes.subjectId, creativeVersions.decisionInteractionId),
            ),
          )
          .where(inArray(creativeVersions.creativeItemId, ids))
          .orderBy(creativeVersions.creativeItemId, desc(creativeVersions.versionNumber)),
        pendingQuestionsByIssue(db, companyId, issueIds),
        performance.summaries("creative_item", ids),
      ]);
    // Fork (design revisions): the build task an approved design opened, when the reader may read it.
    const buildMap = await readableBuildIssues(db, companyId, rows, options.readCondition);
    // Fork (creative sets): the newest version's set, when it is one.
    const setByVersion = await setOverviews(db, latestRows.map((row) => row.versionId));
    const issueMap = new Map(issueRows.map((row) => [row.id, row]));
    const sourceMap = new Map(sourceRows.map((row) => [row.id, row]));
    const projectMap = new Map(projectRows.map((row) => [row.id, row]));
    const departmentMap = new Map(departmentRows.map((row) => [row.id, row]));
    const latestByItem = new Map(latestRows.map((row) => [row.itemId, row]));
    const sourceLabelNames = await mirroredLabelNames(db, sourceRows.map((row) => row.issueLabelId));
    const previews = new Map<string, { attachmentId: string; contentType: string }>();
    for (const row of previewRows) {
      if (!previews.has(row.issueId)) previews.set(row.issueId, { attachmentId: row.attachmentId, contentType: row.contentType });
    }
    return rows.flatMap((row) => {
      const issue = issueMap.get(row.issueId);
      if (!issue) return [];
      const source = row.sourceItemId ? sourceMap.get(row.sourceItemId) : undefined;
      const projectId = row.projectId ?? issue.projectId ?? null;
      const project = projectId ? projectMap.get(projectId) : undefined;
      const requested = row.requestedByDepartmentId ? departmentMap.get(row.requestedByDepartmentId) : undefined;
      const preview = previews.get(row.issueId);
      const latest = latestByItem.get(row.id);
      const latestVerdict = latest ? versionVerdict(latest) : null;
      const buildIssue = row.buildIssueId ? buildMap.get(row.buildIssueId) ?? null : null;
      return [{
        ...toCreativeItem(row),
        projectId,
        buildIssue,
        // The approval opened a build task the reader may not read: say so without naming it.
        buildIssueHidden: Boolean(row.buildIssueId) && !buildIssue,
        issue: {
          id: issue.id,
          identifier: issue.identifier ?? null,
          title: issue.title,
          status: issue.status,
          assigneeAgentName: issue.assigneeAgentName ?? null,
        },
        project: project ? { id: project.id, name: project.name } : null,
        source: source
          ? {
            id: source.id,
            kind: source.kind as RoadmapItemKind,
            title: source.title,
            status: source.status as RoadmapItemStatus,
            displayLabel: roadmapDisplayLabel(
              source,
              source.projectId ? projectMap.get(source.projectId)?.name ?? null : null,
              source.issueLabelId ? sourceLabelNames.get(source.issueLabelId) ?? null : null,
            ),
          }
          : null,
        requestedByDepartment: requested
          ? { id: requested.id, key: requested.key, name: requested.name, color: requested.color ?? null }
          : null,
        preview: preview ? { ...preview, url: attachmentUrl(preview.attachmentId) } : null,
        latestVersion: latest ? Number(latest.versionNumber) : null,
        pendingDecisions: pending.get(row.issueId) ?? 0,
        latestVersionVerdict: latestVerdict,
        latestVersionDecisionPending: latestVerdict === "pending",
        latestVersionDecisionInteractionId: latest?.decisionInteractionId ?? null,
        latestVersionPreview:
          latest?.attachmentId && isMedia(latest.contentType)
            ? { attachmentId: latest.attachmentId, contentType: latest.contentType, url: attachmentUrl(latest.attachmentId) }
            : null,
        latestVersionSet: latest ? setByVersion.get(latest.versionId) ?? null : null,
        performanceVerdict: performanceByItem.get(row.id)?.verdict ?? null,
      }];
    });
  }

  /** Moves the piece's task into its release or campaign, with the brief's goal as its line there. */
  async function linkTaskToSource(
    tx: Db,
    task: { id: string; companyId: string },
    source: SourceRow,
    brief: CreativeBrief | null | undefined,
    actor: ReleaseActivityActor | null | undefined,
  ) {
    await roadmapService(tx).setIssueItem(
      task,
      source.kind as RoadmapItemKind,
      source.id,
      roadmapLinkSummary(brief),
      actor ?? null,
    );
  }

  return {
    getRow,
    getVersion,
    getTask,
    toCreativeItem,

    /** Fork (design revisions): the piece a task is (one piece per task), or null. */
    async getByIssue(issueId: string): Promise<CreativeRow | null> {
      return db.select().from(creativeItems).where(eq(creativeItems.issueId, issueId)).then((rows) => rows[0] ?? null);
    },

    /** The answer to the decision card of a piece's newest version; null when it has no version. */
    async latestVersionVerdict(itemId: string): Promise<CreativeVersionVerdict | null> {
      const [latest] = await db
        .select({
          decisionInteractionId: creativeVersions.decisionInteractionId,
          interactionKind: issueThreadInteractions.kind,
          interactionStatus: issueThreadInteractions.status,
          interactionResult: issueThreadInteractions.result,
          routeOutcome: decisionRoutes.outcome,
        })
        .from(creativeVersions)
        .leftJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
        .leftJoin(
          decisionRoutes,
          and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, creativeVersions.decisionInteractionId)),
        )
        .where(eq(creativeVersions.creativeItemId, itemId))
        .orderBy(desc(creativeVersions.versionNumber))
        .limit(1);
      return latest ? versionVerdict(latest) : null;
    },

    /**
     * The company's pieces. With `closedWithinDays`, closed pieces whose last
     * change is older are left out and counted (`hiddenClosedCount`), so the
     * board does not grow for ever.
     */
    async list(
      companyId: string,
      filter: {
        kind?: CreativeItemKind;
        stage?: CreativeStage;
        sourceItemId?: string;
        projectId?: string;
        closedWithinDays?: number;
      } = {},
      options: CreativeReadOptions = {},
    ): Promise<CreativeItemsResponse> {
      const conditions = [eq(creativeItems.companyId, companyId)];
      if (options.readCondition) {
        // Pieces whose task the reader may not see are neither listed nor counted.
        conditions.push(
          inArray(
            creativeItems.issueId,
            db.select({ id: issues.id }).from(issues).where(and(eq(issues.companyId, companyId), options.readCondition)),
          ),
        );
      }
      if (filter.kind) conditions.push(eq(creativeItems.kind, filter.kind));
      if (filter.stage) conditions.push(eq(creativeItems.stage, filter.stage));
      if (filter.sourceItemId) conditions.push(eq(creativeItems.sourceItemId, filter.sourceItemId));
      if (filter.projectId) conditions.push(eq(creativeItems.projectId, filter.projectId));
      let hiddenClosedCount: number | undefined;
      if (filter.closedWithinDays !== undefined) {
        const cutoff = new Date(Date.now() - filter.closedWithinDays * DAY_MS);
        const oldClosed = and(
          inArray(creativeItems.stage, [...CREATIVE_CLOSED_STAGES]),
          lt(creativeItems.updatedAt, cutoff),
        )!;
        hiddenClosedCount = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(creativeItems)
          .where(and(...conditions, oldClosed))
          .then((rows) => Number(rows[0]?.count ?? 0));
        conditions.push(not(oldClosed));
      }
      const rows = await db
        .select()
        .from(creativeItems)
        .where(and(...conditions))
        .orderBy(asc(creativeItems.dueDate), desc(creativeItems.updatedAt));
      return {
        companyId,
        items: await summarize(companyId, rows, options),
        ...(hiddenClosedCount !== undefined ? { hiddenClosedCount } : {}),
      };
    },

    summarize,

    /**
     * One piece with its versions (each with its decision card), comments and
     * deciders. `viewerUserId` marks the cards the viewer decides.
     */
    async detail(
      id: string,
      viewer: { userId: string | null; readCondition?: SQL<boolean> } = { userId: null },
    ): Promise<CreativeItemDetail | null> {
      const row = await getRow(id);
      if (!row) return null;
      // Fork (design revisions): the reader's task filter also hides the build task and other proposals of the screen.
      const [summary] = await summarize(row.companyId, [row], { readCondition: viewer.readCondition });
      if (!summary) return null;
      const versionAuthor = alias(authUsers, "creative_version_author");
      const versionRows = await db
        .select({
          version: creativeVersions,
          contentType: assets.contentType,
          agentName: agents.name,
          authorName: versionAuthor.name,
          interaction: {
            kind: issueThreadInteractions.kind,
            status: issueThreadInteractions.status,
            result: issueThreadInteractions.result,
            payload: issueThreadInteractions.payload,
            title: issueThreadInteractions.title,
            summary: issueThreadInteractions.summary,
            addresseeUserId: issueThreadInteractions.addresseeUserId,
          },
          resolvedByName: authUsers.name,
          route: {
            id: decisionRoutes.id,
            card: decisionRoutes.card,
            outcome: decisionRoutes.outcome,
            urgency: decisionRoutes.urgency,
            deadlineAt: decisionRoutes.deadlineAt,
            escalationLevel: decisionRoutes.escalationLevel,
            deciderUserIds: decisionRoutes.deciderUserIds,
          },
        })
        .from(creativeVersions)
        .leftJoin(issueAttachments, eq(issueAttachments.id, creativeVersions.attachmentId))
        .leftJoin(assets, eq(assets.id, issueAttachments.assetId))
        .leftJoin(agents, eq(agents.id, creativeVersions.createdByAgentId))
        .leftJoin(versionAuthor, eq(versionAuthor.id, creativeVersions.createdByUserId))
        .leftJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
        .leftJoin(authUsers, eq(authUsers.id, issueThreadInteractions.resolvedByUserId))
        .leftJoin(
          decisionRoutes,
          and(
            eq(decisionRoutes.subjectKind, "interaction"),
            eq(decisionRoutes.subjectId, creativeVersions.decisionInteractionId),
          ),
        )
        .where(eq(creativeVersions.creativeItemId, id))
        .orderBy(desc(creativeVersions.versionNumber));
      const commentRows = await db
        .select({
          comment: creativeComments,
          userName: authUsers.name,
          agentName: agents.name,
        })
        .from(creativeComments)
        .leftJoin(authUsers, eq(authUsers.id, creativeComments.authorUserId))
        .leftJoin(agents, eq(agents.id, creativeComments.authorAgentId))
        .where(eq(creativeComments.creativeItemId, id))
        .orderBy(asc(creativeComments.createdAt));
      // Deleted messages are not counted; the messages themselves are read in the task, with its access rules and redaction.
      const agentMessageCount = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(issueComments)
        .where(
          and(
            eq(issueComments.issueId, row.issueId),
            isNotNull(issueComments.authorAgentId),
            isNull(issueComments.deletedAt),
          ),
        )
        .then((rows) => Number(rows[0]?.count ?? 0));
      const target = await depts.resolveRoutingTarget(row.companyId, {
        category: row.kind === "design" ? "design" : "creative",
      });
      const routeDeciderIds = versionRows.flatMap(({ route }) => route?.deciderUserIds ?? []);
      const nameIds = Array.from(new Set([...target.deciderUserIds, ...routeDeciderIds]));
      const names = new Map<string, string | null>();
      if (nameIds.length) {
        const users = await db
          .select({ id: authUsers.id, name: authUsers.name })
          .from(authUsers)
          .where(inArray(authUsers.id, nameIds));
        for (const user of users) names.set(user.id, user.name ?? null);
      }
      // An unrouted card addressed to nobody is the company owners' (the decision center's rule).
      const needsOwners = Boolean(viewer.userId) && versionRows.some(({ interaction, route }) => interaction && !route?.id);
      const viewerIsOwner = needsOwners && (await depts.activeOwnerUserIds(row.companyId)).includes(viewer.userId!);
      const [performanceSummary, designScreenList, activity] = await Promise.all([
        performance.summaries("creative_item", [row.id]).then((map) => map.get(row.id) ?? null),
        designScreensForProposal(db, row, summary.issue.title, { readCondition: viewer.readCondition }),
        creativeActivity(db, {
          companyId: row.companyId,
          issueId: row.issueId,
          versions: versionRows.map(({ version, interaction, route }) => ({
            versionNumber: version.versionNumber,
            decisionInteractionId: version.decisionInteractionId ?? null,
            outcome: verdictOutcome(
              versionVerdict({
                decisionInteractionId: version.decisionInteractionId,
                interactionKind: interaction?.kind,
                interactionStatus: interaction?.status,
                interactionResult: interaction?.result,
                routeOutcome: route?.outcome,
              }),
            ),
          })),
        }),
      ]);

      // Fork (creative sets): each set version's pictures.
      const mediaByVersion = await loadVersionMedia(db, versionRows.map(({ version }) => version.id));

      const decisionOf = (entry: (typeof versionRows)[number]): CreativeVersionDecision | null => {
        const { version, interaction, route } = entry;
        if (!version.decisionInteractionId || !interaction?.kind) return null;
        const payload = readRecord(interaction.payload);
        const parsedCard = route?.id ? decisionCardSchema.safeParse(route.card) : null;
        const card = parsedCard?.success ? parsedCard.data : null;
        const deciderIds = route?.deciderUserIds ?? [];
        const isMine = viewer.userId
          ? route?.id
            ? deciderIds.includes(viewer.userId)
            : interaction.addresseeUserId
              ? interaction.addresseeUserId === viewer.userId
              : viewerIsOwner
          : false;
        return {
          interactionId: version.decisionInteractionId,
          kind: interaction.kind,
          question: card?.question ?? readText(payload, "prompt") ?? interaction.title ?? interaction.summary ?? null,
          card,
          acceptLabel: readText(payload, "acceptLabel"),
          rejectLabel: readText(payload, "rejectLabel"),
          // Fork (design fix): every design card needs a reason to be rejected, also one made before the flag.
          rejectRequiresReason: payload.rejectRequiresReason === true || row.kind === "design",
          urgency: (route?.urgency as DecisionUrgency | undefined) ?? "normal",
          deadlineAt: toIso(route?.deadlineAt),
          escalated: (route?.escalationLevel ?? 0) > 0,
          deciders: deciderIds.map((userId) => ({ userId, name: names.get(userId) ?? null })),
          isMine,
        };
      };

      return {
        ...summary,
        versions: versionRows.map((entry): CreativeVersion => {
          const { version, contentType, agentName, authorName, interaction, resolvedByName, route } = entry;
          const result = readRecord(interaction?.result);
          return {
            id: version.id,
            creativeItemId: version.creativeItemId,
            versionNumber: version.versionNumber,
            attachment: version.attachmentId
              ? { id: version.attachmentId, contentType: contentType ?? null, url: attachmentUrl(version.attachmentId) }
              : null,
            stage: version.stage as CreativeStage,
            note: version.note ?? null,
            createdByAgent: version.createdByAgentId && agentName ? { id: version.createdByAgentId, name: agentName } : null,
            createdByUserId: version.createdByUserId ?? null,
            createdByUserName: version.createdByUserId ? authorName ?? null : null,
            verdict: versionVerdict({
              decisionInteractionId: version.decisionInteractionId,
              interactionKind: interaction?.kind,
              interactionStatus: interaction?.status,
              interactionResult: interaction?.result,
              routeOutcome: route?.outcome,
            }),
            decisionInteractionId: version.decisionInteractionId ?? null,
            decision: decisionOf(entry),
            decidedByName: resolvedByName ?? null,
            decisionNote: typeof result.reason === "string" ? result.reason : null,
            createdAt: toIso(version.createdAt)!,
            media: mediaByVersion.get(version.id) ?? [],
          };
        }),
        comments: commentRows.map(({ comment, userName, agentName }): CreativeComment => ({
          id: comment.id,
          versionId: comment.versionId ?? null,
          mediaId: comment.mediaId ?? null,
          author: comment.authorAgentId
            ? { kind: "agent", id: comment.authorAgentId, name: agentName ?? null }
            : { kind: "user", id: comment.authorUserId ?? "", name: userName ?? null },
          body: comment.body,
          mediaTimeSec: comment.mediaTimeSec ?? null,
          pinX: comment.pinX ?? null,
          pinY: comment.pinY ?? null,
          createdAt: toIso(comment.createdAt)!,
        })),
        agentMessageCount,
        performance: performanceSummary,
        deciders: target.deciderUserIds.map((userId) => ({ userId, name: names.get(userId) ?? null })),
        designScreens: designScreenList,
        activity,
      };
    },

    /**
     * Makes a task a creative piece. With a release or campaign as its source,
     * the task is also put into that release or campaign (with the brief's goal
     * as its line there), so it is listed on the release or campaign page.
     */
    async create(companyId: string, input: CreateCreativeItem, options: CreativeWriteOptions = {}): Promise<CreativeRow> {
      const issue = await db
        .select({ id: issues.id, projectId: issues.projectId, companyId: issues.companyId })
        .from(issues)
        .where(and(eq(issues.id, input.issueId), eq(issues.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!issue) throw unprocessable("issueId must name a task of this company");
      const existing = await db
        .select({ id: creativeItems.id })
        .from(creativeItems)
        .where(eq(creativeItems.issueId, input.issueId))
        .then((rows) => rows[0] ?? null);
      if (existing) throw conflict("This task is already a creative or design item");
      await assertRefs(companyId, input);
      const source = input.sourceItemId ? await getSource(companyId, input.sourceItemId) : null;
      if (source) assertOpenSource(source);
      const stage: CreativeStage = input.stage ?? "brief";
      const kind = input.kind ?? "creative";
      const screenLink = await resolveDesignScreen(
        db,
        companyId,
        kind,
        input.projectId ?? issue.projectId ?? null,
        input.designScreenId,
      );
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(creativeItems)
          .values({
            companyId,
            issueId: input.issueId,
            kind,
            projectId: screenLink.projectId,
            designScreenId: input.designScreenId ?? null,
            sourceItemId: input.sourceItemId ?? null,
            requestedByDepartmentId: input.requestedByDepartmentId ?? null,
            // Fork (design fix): `intent` and `replacedBaseline` are server-owned (design-brief.ts).
            brief: briefForCreate(input.brief),
            stage,
            format: input.format ?? null,
            channel: input.channel ?? null,
            dueDate: input.dueDate ?? null,
            notes: input.notes ?? null,
            publishedAt: stage === "live" ? new Date() : null,
          })
          .returning();
        if (source) await linkTaskToSource(tx as unknown as Db, issue, source, input.brief, options.actor);
        return row!;
      }).catch((error: unknown) => {
        if (isUniqueViolation(error, OPEN_SCREEN_PROPOSAL_CONSTRAINT)) throw openProposalConflict(input.designScreenId);
        throw error;
      });
    },

    /**
     * Changes a piece. A new source moves its task out of the old release or
     * campaign (when it is still listed there) and into the new one.
     */
    async update(row: CreativeRow, input: UpdateCreativeItem, options: CreativeWriteOptions = {}): Promise<CreativeRow> {
      if (input.stage && !(CREATIVE_STAGES as readonly string[]).includes(input.stage)) {
        throw unprocessable(`Unknown stage "${input.stage}"`);
      }
      await assertRefs(row.companyId, input);
      // Fork (design revisions): the screen stays one of the piece's product.
      const nextScreenId = input.designScreenId !== undefined ? input.designScreenId : row.designScreenId;
      const nextProjectId = input.projectId !== undefined ? input.projectId ?? null : row.projectId ?? null;
      if (nextScreenId && (input.designScreenId !== undefined || input.projectId !== undefined)) {
        await resolveDesignScreen(db, row.companyId, row.kind, nextProjectId, nextScreenId);
      }
      const sourceChanged = input.sourceItemId !== undefined && (input.sourceItemId ?? null) !== row.sourceItemId;
      const oldSource = sourceChanged && row.sourceItemId
        ? await db
          .select({ id: roadmapItems.id, kind: roadmapItems.kind, companyId: roadmapItems.companyId })
          .from(roadmapItems)
          .where(eq(roadmapItems.id, row.sourceItemId))
          .then((rows) => rows[0] ?? null)
        : null;
      const newSource = sourceChanged && input.sourceItemId ? await getSource(row.companyId, input.sourceItemId) : null;
      if (newSource) assertOpenSource(newSource);
      const patch: Partial<typeof creativeItems.$inferInsert> = { updatedAt: new Date() };
      if (input.stage !== undefined) {
        patch.stage = input.stage;
        if (input.stage === "live" && !row.publishedAt && input.publishedAt === undefined) patch.publishedAt = new Date();
      }
      if (input.projectId !== undefined) patch.projectId = input.projectId;
      if (input.sourceItemId !== undefined) patch.sourceItemId = input.sourceItemId;
      if (input.requestedByDepartmentId !== undefined) patch.requestedByDepartmentId = input.requestedByDepartmentId;
      if (input.format !== undefined) patch.format = input.format;
      if (input.channel !== undefined) patch.channel = input.channel;
      if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.publishedAt !== undefined) patch.publishedAt = input.publishedAt ? new Date(input.publishedAt) : null;
      if (input.designScreenId !== undefined) patch.designScreenId = input.designScreenId;
      return db.transaction(async (tx) => {
        if (input.brief !== undefined) {
          // Fork (design fix): the row's `intent` and `replacedBaseline` stay (design-brief.ts), read under its lock.
          const [locked] = await tx.select({ brief: creativeItems.brief }).from(creativeItems).where(eq(creativeItems.id, row.id)).for("update");
          patch.brief = briefForUpdate(locked?.brief ?? row.brief, input.brief);
        }
        const [updated] = await tx.update(creativeItems).set(patch).where(eq(creativeItems.id, row.id)).returning();
        if (sourceChanged) {
          const task = { id: row.issueId, companyId: row.companyId };
          const roadmap = roadmapService(tx as unknown as Db);
          if (oldSource && oldSource.kind !== newSource?.kind) {
            const listed = (await roadmap.itemsOfIssue(row.issueId)).some(
              (link) => link.kind === oldSource.kind && link.id === oldSource.id,
            );
            if (listed) await roadmap.setIssueItem(task, oldSource.kind as RoadmapItemKind, null, undefined, options.actor ?? null);
          }
          const brief = (input.brief ?? (row.brief as CreativeBrief)) ?? null;
          if (newSource) await linkTaskToSource(tx as unknown as Db, task, newSource, brief, options.actor);
        }
        return updated!;
      }).catch((error: unknown) => {
        // A stage change that reopens a screen's old proposal while another one is open.
        if (isUniqueViolation(error, OPEN_SCREEN_PROPOSAL_CONSTRAINT)) throw openProposalConflict(nextScreenId);
        throw error;
      });
    },

    async addVersion(
      row: CreativeRow,
      input: CreateCreativeVersion,
      actor: { userId: string | null; agentId: string | null },
    ): Promise<VersionRow> {
      // Fork (creative sets): a set's first picture is the version's picture.
      const media = input.media ?? null;
      const attachmentId = media
        ? await assertSetMedia(db, { issueId: row.issueId, attachmentId: input.attachmentId, media })
        : input.attachmentId ?? null;
      if (!media && input.attachmentId) {
        const attachment = await db
          .select({ id: issueAttachments.id })
          .from(issueAttachments)
          .where(and(eq(issueAttachments.id, input.attachmentId), eq(issueAttachments.issueId, row.issueId)))
          .then((rows) => rows[0] ?? null);
        if (!attachment) throw unprocessable("attachmentId must be an attachment of this task");
      }
      if (input.decisionInteractionId) await assertVersionDecision(row.issueId, input.decisionInteractionId);
      return db.transaction(async (tx) => {
        const latest = await tx
          .select({ latest: max(creativeVersions.versionNumber) })
          .from(creativeVersions)
          .where(eq(creativeVersions.creativeItemId, row.id))
          .then((rows) => Number(rows[0]?.latest ?? 0));
        const stage = input.stage ?? (row.stage as CreativeStage);
        const [version] = await tx
          .insert(creativeVersions)
          .values({
            companyId: row.companyId,
            creativeItemId: row.id,
            versionNumber: latest + 1,
            attachmentId,
            stage,
            note: input.note ?? null,
            createdByAgentId: actor.agentId,
            createdByUserId: actor.userId,
            decisionInteractionId: input.decisionInteractionId ?? null,
          })
          .returning();
        if (media) {
          await insertSetMedia(tx as unknown as Db, {
            companyId: row.companyId,
            creativeItemId: row.id,
            versionId: version!.id,
            versionNumber: version!.versionNumber,
            media,
          });
        }
        if (input.stage && input.stage !== row.stage) {
          await tx.update(creativeItems).set({ stage: input.stage, updatedAt: new Date() }).where(eq(creativeItems.id, row.id));
        }
        return version!;
      });
    },

    async updateVersion(version: VersionRow, issueId: string, input: UpdateCreativeVersion): Promise<VersionRow> {
      // Keeping the card it already has is always fine; a new one must be open and unused.
      if (input.decisionInteractionId && input.decisionInteractionId !== version.decisionInteractionId) {
        await assertVersionDecision(issueId, input.decisionInteractionId, version.id);
      }
      const patch: Partial<typeof creativeVersions.$inferInsert> = {};
      if (input.note !== undefined) patch.note = input.note;
      if (input.decisionInteractionId !== undefined) patch.decisionInteractionId = input.decisionInteractionId;
      if (Object.keys(patch).length === 0) return version;
      const [updated] = await db.update(creativeVersions).set(patch).where(eq(creativeVersions.id, version.id)).returning();
      return updated!;
    },

    async addComment(
      row: CreativeRow,
      input: CreateCreativeComment,
      actor: { userId: string | null; agentId: string | null },
    ) {
      if (input.versionId) {
        const version = await getVersion(input.versionId);
        if (!version || version.creativeItemId !== row.id) throw unprocessable("versionId must be a version of this item");
      }
      // Fork (creative sets): a comment on one picture of a set belongs to that picture's version.
      const mediaVersion = input.mediaId
        ? await assertCommentMedia(db, { creativeItemId: row.id, versionId: input.versionId, mediaId: input.mediaId })
        : null;
      const [comment] = await db
        .insert(creativeComments)
        .values({
          companyId: row.companyId,
          creativeItemId: row.id,
          versionId: mediaVersion?.versionId ?? input.versionId ?? null,
          mediaId: input.mediaId ?? null,
          authorUserId: actor.userId,
          authorAgentId: actor.agentId,
          body: input.body,
          mediaTimeSec: input.mediaTimeSec ?? null,
          pinX: input.pinX ?? null,
          pinY: input.pinY ?? null,
        })
        .returning();
      return comment!;
    },
  };
}
