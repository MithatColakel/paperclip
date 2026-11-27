/**
 * Fork: the live design of each product (its screens and their current
 * approved picture) and the open design proposals, so people can follow a
 * product's design and suggest corrections from Paperclip.
 *
 * Fork (design revisions, plan §7.12, §7.14; decisions 27, 29): every
 * screen has a chat. A comment finds the screen's open proposal (brief to
 * revision) or opens one, a task for the product's designer, and the
 * message wakes the designer directly (never through the PM). Every version
 * of every proposal linked to the screen is listed as a revision; what the
 * screen shows (live picture, newest revision, display status) is derived in
 * creative-extras.ts with the reader's task filter.
 *
 * A proposal whose task was closed (done or cancelled) while its piece stayed
 * open (a question the designer answered, a task a person closed) is over:
 * the next message cancels the piece, withdraws its waiting cards and opens a
 * new proposal, so the chat never lands on a closed task that wakes nobody.
 *
 * The proposal task is made with `issueService.create`, not through
 * `POST /companies/:companyId/issues`, and syncs its task references. On
 * purpose it skips the rest of that route: the project's default execution
 * policy (revision cards decide a proposal, not task stages), the fast
 * response for a person's agent-assigned task (the message wakes the
 * designer at once), the external-object sync (it needs the plugin workers)
 * and the agent cross-issue run cap (an agent opens at most one proposal per
 * screen; later messages join it). See doc/departments.md.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, notInArray, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  assets,
  authUsers,
  creativeComments,
  creativeItems,
  creativeVersions,
  designScreens,
  issueAttachments,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  DESIGN_OPEN_PROPOSAL_STAGES,
  ROADMAP_TERMINAL_STATUSES,
  type CreateDesignScreen,
  type CreateDesignScreenComment,
  type CreativeComment,
  type CreativeItemSummary,
  type DecisionCenterPerson,
  type DesignRevision,
  type DesignScreen,
  type DesignScreenActivityEntry,
  type DesignScreenComment,
  type DesignScreenCommentResult,
  type DesignScreenDetail,
  type DesignScreensResponse,
  type RoadmapItemKind,
  type UpdateDesignScreen,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { conflict, forbidden, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { queueIssueAssignmentWakeup } from "../issue-assignment-wakeup.js";
import { issueReferenceService } from "../issue-references.js";
import { issueService } from "../issues.js";
import { resolveActorSourceTrustForIssue } from "../source-trust.js";
import {
  OPEN_SCREEN_PROPOSAL_CONSTRAINT,
  creativeService,
  openProposalConflict,
  roadmapLinkSummary,
  type CreativeTaskRef,
} from "./creative.js";
import {
  CREATIVE_CHAT_ACTIVITY_ACTIONS,
  CREATIVE_CHAT_ACTIVITY_LIMIT,
  creativeActivity,
  designScreenStates,
  revisionLabel,
  toDesignScreen,
  type DesignScreenState,
} from "./creative-extras.js";
import { withdrawPendingVersionCards } from "./decision-cards.js";
import { departmentService } from "./departments.js";
import { designRolesService } from "./design-roles.js";
import {
  addPieceComment,
  type PieceCommentAudit,
  type PieceCommentAuthor,
  type PieceCommentHeartbeat,
} from "./piece-comments.js";
import { roadmapService } from "./roadmap.js";

type ScreenRow = typeof designScreens.$inferSelect;
type CreativeRow = typeof creativeItems.$inferSelect;

const CLOSED_STAGES = ["finished", "cancelled", "stopped"];
/** A proposal whose task has one of these is over, whatever stage its piece still shows. */
const CLOSED_TASK_STATUSES: ReadonlySet<string> = new Set(["done", "cancelled"]);
/** Which history lines of a proposal its screen's chat shows. */
const CHAT_ACTIVITY_KINDS: ReadonlySet<string> = new Set(["decision_answered", "build_task_created"]);
/** The first characters of a message the new proposal's goal quotes. */
const PROPOSAL_GOAL_QUOTE_MAX = 200;

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function attachmentUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

/** The proposal task's description (fixed Turkish, no secrets). */
export function proposalTaskDescription(input: {
  productName: string;
  screen: { id: string; name: string; projectId: string };
  message: string;
}): string {
  return [
    `${input.productName} · ${input.screen.name} için tasarım değişikliği istendi.`,
    "",
    `İstek: ${input.message}`,
    `Ekran: /designs/${input.screen.projectId}?screen=${input.screen.id}`,
    "",
    "Teslim: yeni görseli bu göreve ek olarak yükle; parçayı GET /api/issues/<bu görev>/creative-item ile bul; " +
      "revizyonu POST /api/creative-items/<id>/versions ile not ve karar kartıyla gönder. Yalnız soruysa sohbette " +
      "cevapla. Ayrıntı: paperclip becerisi, references/design-work.md.",
    "Onaylanınca: yapım görevi kendiliğinden açılır; bu görev hâlâ açıksa yapım görevini bağlayan tek satırlık " +
      "bir yorumla done yap.",
  ].join("\n");
}

/** A screen comment's author with the identity context its run acts under (for a new task's provenance). */
export interface ScreenCommentAuthor extends PieceCommentAuthor {
  identityContextId: string | null;
}

export function designScreenService(db: Db) {
  const creative = creativeService(db);
  const roles = designRolesService(db);
  const depts = departmentService(db);

  async function getRow(id: string): Promise<ScreenRow | null> {
    return db.select().from(designScreens).where(eq(designScreens.id, id)).then((rows) => rows[0] ?? null);
  }

  async function assertRefs(
    companyId: string,
    projectId: string,
    input: { projectId?: string; currentAttachmentId?: string | null; lastProposalItemId?: string | null },
  ) {
    if (input.projectId) {
      const row = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("projectId must name a project of this company");
    }
    if (input.currentAttachmentId) {
      const row = await db
        .select({ id: issueAttachments.id })
        .from(issueAttachments)
        .where(and(eq(issueAttachments.id, input.currentAttachmentId), eq(issueAttachments.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("currentAttachmentId must be an attachment in this company");
    }
    if (input.lastProposalItemId) {
      const row = await db
        .select({ id: creativeItems.id, kind: creativeItems.kind, projectId: creativeItems.projectId })
        .from(creativeItems)
        .where(and(eq(creativeItems.id, input.lastProposalItemId), eq(creativeItems.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row || row.kind !== "design") throw unprocessable("lastProposalItemId must name a design proposal of this company");
      // Fork (design revisions): a screen's last proposal is one of its own product.
      if (row.projectId !== projectId) {
        throw unprocessable("lastProposalItemId must name a design proposal of the same product", {
          code: "invalid_design_proposal",
        });
      }
    }
  }

  /** Who decides the product's revisions: the people of the room its decision type goes to. */
  async function decidersFor(companyId: string, category: "design" | "technical"): Promise<DecisionCenterPerson[]> {
    const target = await depts.resolveRoutingTarget(companyId, { category });
    if (target.deciderUserIds.length === 0) return [];
    const rows = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(inArray(authUsers.id, target.deciderUserIds));
    const names = new Map(rows.map((row) => [row.id, row.name ?? null]));
    return target.deciderUserIds.map((userId) => ({ userId, name: names.get(userId) ?? null }));
  }

  /** The screen as the pages read it (`lastProposal` only when the reader may read it). */
  function screenOf(row: ScreenRow, state: DesignScreenState | undefined): DesignScreen {
    const last = row.lastProposalItemId
      ? state?.proposals.find((proposal) => proposal.id === row.lastProposalItemId)
      : undefined;
    return toDesignScreen(
      row,
      state,
      last ? { id: last.id, issueId: last.issueId, title: last.title, stage: last.stage } : null,
    );
  }

  async function projectName(projectId: string): Promise<{ id: string; name: string }> {
    const row = await db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId))
      .then((rows) => rows[0] ?? null);
    return { id: projectId, name: row?.name ?? "" };
  }

  async function authorNames(companyId: string, agentIds: string[], userIds: string[]) {
    const [agentRows, userRows] = await Promise.all([
      agentIds.length
        ? db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, agentIds)))
        : Promise.resolve([]),
      userIds.length
        ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds))
        : Promise.resolve([]),
    ]);
    return {
      agents: new Map(agentRows.map((row) => [row.id, row.name])),
      users: new Map(userRows.map((row) => [row.id, row.name ?? null])),
    };
  }

  function toComment(
    row: typeof creativeComments.$inferSelect,
    names: { agents: Map<string, string>; users: Map<string, string | null> },
  ): CreativeComment {
    return {
      id: row.id,
      versionId: row.versionId ?? null,
      author: row.authorAgentId
        ? { kind: "agent", id: row.authorAgentId, name: names.agents.get(row.authorAgentId) ?? null }
        : { kind: "user", id: row.authorUserId ?? "", name: names.users.get(row.authorUserId ?? "") ?? null },
      body: row.body,
      mediaTimeSec: row.mediaTimeSec ?? null,
      pinX: row.pinX ?? null,
      pinY: row.pinY ?? null,
      createdAt: toIso(row.createdAt)!,
    };
  }

  /** An open release or campaign of the company a new proposal joins (the creative piece rules). */
  async function openSource(companyId: string, sourceItemId: string, executor: Db = db) {
    const source = await executor
      .select({ id: roadmapItems.id, kind: roadmapItems.kind, status: roadmapItems.status, archivedAt: roadmapItems.archivedAt })
      .from(roadmapItems)
      .where(and(eq(roadmapItems.id, sourceItemId), eq(roadmapItems.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!source) throw unprocessable("sourceItemId must name a release or campaign of this company");
    if (source.archivedAt) throw unprocessable("That release or campaign is archived; pick an open one", { code: "source_archived" });
    if (ROADMAP_TERMINAL_STATUSES.includes(source.status)) {
      throw unprocessable("That release or campaign is already over; pick an open one", {
        code: "source_closed",
        status: source.status,
      });
    }
    return source;
  }

  /**
   * The version a screen comment is about: stored on the comment when it is a
   * version of the proposal the comment goes to; else (a version of another
   * proposal of the screen) named in the task copy ("Öneri 1 · v2").
   */
  async function commentVersion(screen: ScreenRow, versionId: string, readCondition?: SQL<boolean>) {
    const row = await db
      .select({
        id: creativeVersions.id,
        versionNumber: creativeVersions.versionNumber,
        creativeItemId: creativeVersions.creativeItemId,
        designScreenId: creativeItems.designScreenId,
      })
      .from(creativeVersions)
      .innerJoin(creativeItems, eq(creativeItems.id, creativeVersions.creativeItemId))
      .innerJoin(issues, eq(issues.id, creativeItems.issueId))
      .where(and(eq(creativeVersions.id, versionId), eq(creativeVersions.companyId, screen.companyId), readCondition))
      .then((rows) => rows[0] ?? null);
    if (!row || row.designScreenId !== screen.id) {
      throw unprocessable("versionId bu ekranın bir revizyonu değil.", { code: "invalid_design_version" });
    }
    const proposals = await db
      .select({ id: creativeItems.id })
      .from(creativeItems)
      .where(eq(creativeItems.designScreenId, screen.id))
      .orderBy(asc(creativeItems.createdAt), asc(creativeItems.id));
    const ordinal = proposals.findIndex((proposal) => proposal.id === row.creativeItemId) + 1;
    return { ...row, label: revisionLabel(ordinal, row.versionNumber) };
  }

  /**
   * The decisions and build tasks of every proposal the reader may read
   * (state.proposals is already filtered), newest first, for the chat: they
   * stay in the chat after a proposal is approved or closed.
   */
  async function chatActivity(companyId: string, state: DesignScreenState): Promise<DesignScreenActivityEntry[]> {
    const perProposal = await Promise.all(
      state.proposals.map(async (proposal) => {
        const entries = await creativeActivity(db, {
          companyId,
          issueId: proposal.issueId,
          // Only the decision and build lines, with their own limit: messages never push them out.
          actions: CREATIVE_CHAT_ACTIVITY_ACTIONS,
          limit: CREATIVE_CHAT_ACTIVITY_LIMIT,
          versions: state.versions
            .filter((version) => version.creativeItemId === proposal.id)
            .map((version) => ({
              versionNumber: version.versionNumber,
              decisionInteractionId: version.decisionInteractionId,
              outcome: version.verdict === "none" || version.verdict === "pending" ? null : version.verdict,
            })),
        });
        return entries
          .filter((entry) => CHAT_ACTIVITY_KINDS.has(entry.kind))
          .map((entry) => ({ ...entry, proposalId: proposal.id }));
      }),
    );
    return perProposal.flat().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  /**
   * The screen's open proposal, or a new one for its designer, under a row
   * lock on the screen (the partial unique index is the backstop: 409
   * `design_proposal_open`). An open piece whose task is closed is cancelled
   * here (`closedPiece`) and a new proposal opens. `sourceItemId` is checked
   * only when a proposal opens: a message that joins one does not move it.
   */
  async function findOrOpenProposal(input: {
    screen: ScreenRow;
    project: { id: string; companyId: string; name: string };
    message: string;
    sourceItemId: string | null;
    author: ScreenCommentAuthor;
    assertCanAssign: (assigneeAgentId: string) => Promise<void>;
  }): Promise<{
    piece: CreativeRow;
    opened: boolean;
    sourceKind: RoadmapItemKind | null;
    closedPiece: { piece: CreativeRow; taskStatus: string } | null;
  }> {
    const { screen, project, author } = input;
    try {
      return await db.transaction(async (tx) => {
        await tx.select({ id: designScreens.id }).from(designScreens).where(eq(designScreens.id, screen.id)).for("update");
        const [open] = await tx
          .select()
          .from(creativeItems)
          .where(
            and(
              eq(creativeItems.designScreenId, screen.id),
              inArray(creativeItems.stage, [...DESIGN_OPEN_PROPOSAL_STAGES]),
            ),
          )
          .orderBy(desc(creativeItems.createdAt))
          .limit(1);
        let closedPiece: { piece: CreativeRow; taskStatus: string } | null = null;
        if (open) {
          const [openTask] = await tx.select({ status: issues.status }).from(issues).where(eq(issues.id, open.issueId));
          if (openTask && !CLOSED_TASK_STATUSES.has(openTask.status)) {
            return { piece: open, opened: false, sourceKind: null, closedPiece: null };
          }
          // Its task was closed while the piece stayed open: the proposal is over, a new one opens.
          await tx
            .update(creativeItems)
            .set({ stage: "cancelled", updatedAt: new Date() })
            .where(eq(creativeItems.id, open.id));
          closedPiece = { piece: open, taskStatus: openTask?.status ?? "missing" };
        }

        const source = input.sourceItemId
          ? await openSource(project.companyId, input.sourceItemId, tx as unknown as Db)
          : null;
        const productRoles = await roles.get(project);
        if (!productRoles.designer) {
          throw unprocessable("Bu ürünün tasarımcısı seçilmedi.", {
            code: "design_roles_missing",
            params: { projectId: project.id },
          });
        }
        await input.assertCanAssign(productRoles.designer.id);
        const issueId = randomUUID();
        const sourceTrust = author.actorType === "agent"
          ? await resolveActorSourceTrustForIssue({
            db,
            issue: { id: issueId, companyId: project.companyId, projectId: project.id, executionPolicy: null },
            actor: { actorType: "agent", actorId: author.actorId, agentId: author.agentId, runId: author.runId },
          })
          : null;
        const task = await issueService(db).create(
          project.companyId,
          {
            id: issueId,
            title: `${project.name} · ${screen.name}: tasarım değişikliği`,
            description: proposalTaskDescription({ productName: project.name, screen, message: input.message }),
            status: "todo",
            priority: "medium",
            projectId: project.id,
            assigneeAgentId: productRoles.designer.id,
            createdByAgentId: author.agentId,
            createdByUserId: author.userId,
            // A PM chat turn's run: the new task is handed off from that chat and its result reports back there.
            actorRunId: author.runId,
            originRunId: author.runId,
            originIdentityContextId: author.identityContextId,
            ...(sourceTrust ? { sourceTrust } : {}),
          },
          tx,
        );
        const brief = { goal: `${screen.name}: ${input.message.slice(0, PROPOSAL_GOAL_QUOTE_MAX)}` };
        const [piece] = await tx
          .insert(creativeItems)
          .values({
            companyId: project.companyId,
            issueId: task.id,
            kind: "design",
            projectId: project.id,
            designScreenId: screen.id,
            sourceItemId: source?.id ?? null,
            brief,
            stage: "revision",
          })
          .returning();
        if (source) {
          // As a new piece's task joins its release or campaign (creative.create).
          await roadmapService(tx as unknown as Db).setIssueItem(
            { id: task.id, companyId: project.companyId },
            source.kind as RoadmapItemKind,
            source.id,
            roadmapLinkSummary(brief),
            { actorType: author.actorType, actorId: author.actorId, agentId: author.agentId, runId: author.runId },
          );
        }
        await tx
          .update(designScreens)
          .set({ lastProposalItemId: piece!.id, updatedAt: new Date() })
          .where(eq(designScreens.id, screen.id));
        return {
          piece: piece!,
          opened: true,
          sourceKind: (source?.kind as RoadmapItemKind | undefined) ?? null,
          closedPiece,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error, OPEN_SCREEN_PROPOSAL_CONSTRAINT)) throw openProposalConflict(screen.id);
      throw error;
    }
  }

  return {
    getRow,
    decidersFor,

    /** A product's screens and open design proposals; tasks `readCondition` hides are left out. */
    async list(
      project: { id: string; companyId: string },
      options: { readCondition?: SQL<boolean> } = {},
    ): Promise<DesignScreensResponse> {
      const rows = await db
        .select()
        .from(designScreens)
        .where(and(eq(designScreens.projectId, project.id), isNull(designScreens.archivedAt)))
        .orderBy(asc(designScreens.area), asc(designScreens.sortOrder), asc(designScreens.name));
      const proposalRows = await db
        .select()
        .from(creativeItems)
        .where(
          and(
            eq(creativeItems.companyId, project.companyId),
            eq(creativeItems.projectId, project.id),
            eq(creativeItems.kind, "design"),
            notInArray(creativeItems.stage, CLOSED_STAGES),
          ),
        );
      const [states, productRoles, header] = await Promise.all([
        designScreenStates(db, rows, options),
        roles.get(project),
        projectName(project.id),
      ]);
      return {
        projectId: project.id,
        project: header,
        screens: rows.map((row) => screenOf(row, states.get(row.id))),
        proposals: await creative.summarize(project.companyId, proposalRows, { readCondition: options.readCondition }),
        roles: productRoles,
        deciders: await decidersFor(project.companyId, productRoles.decisionCategory),
      };
    },

    /** One screen with every revision, its chat, its proposals and the open proposal in full. */
    async detail(
      row: ScreenRow,
      project: { id: string; companyId: string },
      viewer: { userId: string | null; readCondition?: SQL<boolean> },
    ): Promise<DesignScreenDetail> {
      const states = await designScreenStates(db, [row], { readCondition: viewer.readCondition });
      const state = states.get(row.id)!;
      const proposalIds = state.proposals.map((proposal) => proposal.id);
      const [productRoles, header, commentRows, proposalRows, baselineType] = await Promise.all([
        roles.get(project),
        projectName(project.id),
        proposalIds.length
          ? db
            .select()
            .from(creativeComments)
            .where(inArray(creativeComments.creativeItemId, proposalIds))
            .orderBy(asc(creativeComments.createdAt))
          : Promise.resolve([]),
        proposalIds.length
          ? db.select().from(creativeItems).where(inArray(creativeItems.id, proposalIds))
          : Promise.resolve([]),
        row.currentAttachmentId
          ? db
            .select({ contentType: assets.contentType })
            .from(issueAttachments)
            .innerJoin(assets, eq(assets.id, issueAttachments.assetId))
            .where(eq(issueAttachments.id, row.currentAttachmentId))
            .then((rows) => rows[0]?.contentType ?? null)
          : Promise.resolve(null),
      ]);
      const names = await authorNames(
        row.companyId,
        Array.from(
          new Set([
            ...state.versions.map((version) => version.createdByAgentId),
            ...commentRows.map((comment) => comment.authorAgentId),
          ].filter((id): id is string => Boolean(id))),
        ),
        Array.from(
          new Set([
            ...state.versions.map((version) => version.createdByUserId),
            ...commentRows.map((comment) => comment.authorUserId),
          ].filter((id): id is string => Boolean(id))),
        ),
      );
      const proposalsById = new Map(state.proposals.map((proposal) => [proposal.id, proposal]));
      const revisions: DesignRevision[] = state.versions.flatMap((version) => {
        const proposal = proposalsById.get(version.creativeItemId);
        if (!proposal) return [];
        return [{
          key: version.id,
          kind: "version" as const,
          proposal: {
            id: proposal.id,
            issueId: proposal.issueId,
            identifier: proposal.identifier,
            title: proposal.title,
            stage: proposal.stage,
            ordinal: proposal.ordinal,
          },
          versionId: version.id,
          versionNumber: version.versionNumber,
          label: revisionLabel(proposal.ordinal, version.versionNumber),
          attachment: version.attachmentId
            ? { id: version.attachmentId, contentType: version.contentType, url: attachmentUrl(version.attachmentId) }
            : null,
          note: version.note,
          createdBy: version.createdByAgentId
            ? { kind: "agent" as const, id: version.createdByAgentId, name: names.agents.get(version.createdByAgentId) ?? null }
            : version.createdByUserId
              ? { kind: "user" as const, id: version.createdByUserId, name: names.users.get(version.createdByUserId) ?? null }
              : null,
          verdict: version.verdict,
          isLive: state.liveVersionId === version.id,
          createdAt: toIso(version.createdAt),
        }];
      });
      if (row.currentAttachmentId) {
        revisions.push({
          key: "baseline",
          kind: "baseline",
          proposal: null,
          versionId: null,
          versionNumber: null,
          label: row.currentVersionLabel ?? "Uygulamadaki",
          attachment: { id: row.currentAttachmentId, contentType: baselineType, url: attachmentUrl(row.currentAttachmentId) },
          note: null,
          createdBy: null,
          verdict: "none",
          isLive: state.liveVersionId === null && state.live?.source === "baseline",
          createdAt: toIso(row.createdAt),
        });
      }
      const comments: DesignScreenComment[] = commentRows.map((comment) => ({
        ...toComment(comment, names),
        proposalId: comment.creativeItemId,
      }));
      const ordered = [...proposalRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const [proposals, openProposal, activity] = await Promise.all([
        creative.summarize(row.companyId, ordered, { readCondition: viewer.readCondition }),
        state.openProposal
          ? creative.detail(state.openProposal.id, { userId: viewer.userId, readCondition: viewer.readCondition })
          : Promise.resolve(null),
        chatActivity(row.companyId, state),
      ]);
      return {
        screen: screenOf(row, state),
        project: header,
        roles: productRoles,
        deciders: await decidersFor(row.companyId, productRoles.decisionCategory),
        revisions,
        comments,
        activity,
        proposals,
        openProposal,
        hiddenProposalCount: state.hiddenProposalCount,
      };
    },

    /**
     * A message in a screen's chat (contract C2). Finds the open proposal or
     * opens one for the product's designer, then stores the message through
     * the piece comment path, which copies it to the proposal task and wakes
     * the designer (a person's message keeps `requestedByActorType: user`).
     * When the caller opened the proposal and its message woke nobody (the
     * designer writing), the designer gets the new task's assignment wake. An
     * open proposal the caller may not read takes no message from them (403
     * `issue_write_denied`, before anything is stored).
     */
    async comment(input: {
      screen: ScreenRow;
      project: { id: string; companyId: string; name: string };
      body: CreateDesignScreenComment;
      author: ScreenCommentAuthor;
      readCondition?: SQL<boolean>;
      heartbeat: PieceCommentHeartbeat;
      audit: PieceCommentAudit;
      /** A new proposal goes to the designer: the caller needs `tasks:assign` for it. */
      assertCanAssign: (assigneeAgentId: string) => Promise<void>;
      /** A message on an open proposal comments on its task: the task comment check. */
      assertCanComment: (task: CreativeTaskRef) => Promise<void>;
    }): Promise<DesignScreenCommentResult> {
      const { screen, project, body, author } = input;
      const aboutVersion = body.versionId ? await commentVersion(screen, body.versionId, input.readCondition) : null;
      const { piece, opened, sourceKind, closedPiece } = await findOrOpenProposal({
        screen,
        project,
        message: body.body,
        sourceItemId: body.sourceItemId ?? null,
        author,
        assertCanAssign: input.assertCanAssign,
      });
      if (closedPiece) {
        // The proposal whose task was closed is cancelled; its waiting cards go with it.
        await input.audit(project.companyId, "creative_item.updated", "issue", closedPiece.piece.issueId, {
          creativeItemId: closedPiece.piece.id,
          stage: "cancelled",
          previousStage: closedPiece.piece.stage,
          source: "design_screen",
          reason: "task_closed",
          taskStatus: closedPiece.taskStatus,
          screenId: screen.id,
        });
        await withdrawPendingVersionCards(db, {
          piece: closedPiece.piece,
          task: { id: closedPiece.piece.issueId, companyId: closedPiece.piece.companyId },
          actor: author,
          reason: "Görev kapandı; yeni bir değişiklik işi açıldı.",
          source: "design_screen",
        });
      }
      const task = await creative.getTask(piece.issueId);
      if (!task) throw unprocessable("The proposal's task is gone");
      let readableSummary: CreativeItemSummary | undefined;
      if (!opened) {
        // A message on an open proposal comments on its task: the task comment check, and a proposal the
        // caller may not read is never described to them (403 before anything is stored).
        await input.assertCanComment(task);
        [readableSummary] = await creative.summarize(project.companyId, [piece], { readCondition: input.readCondition });
        if (!readableSummary) {
          throw forbidden("You may not comment on this task", { code: "issue_write_denied" });
        }
      }
      if (opened) {
        // The task's references to other tasks, as the issue create route syncs them.
        await issueReferenceService(db)
          .syncIssue(task.id)
          .catch((err: unknown) => logger.warn({ err, issueId: task.id }, "failed to sync a new proposal task's references"));
        await input.audit(project.companyId, "issue.created", "issue", task.id, {
          title: task.title,
          identifier: task.identifier,
          status: task.status,
          assigneeAgentId: task.assigneeAgentId,
          source: "design_screen",
          screenId: screen.id,
        });
        await input.audit(project.companyId, "creative_item.created", "issue", task.id, {
          creativeItemId: piece.id,
          kind: piece.kind,
          stage: piece.stage,
          sourceItemId: piece.sourceItemId,
          designScreenId: screen.id,
          source: "design_screen",
        });
        if (piece.sourceItemId) {
          await input.audit(project.companyId, "issue.roadmap_item_set", "issue", task.id, {
            roadmapItemId: piece.sourceItemId,
            kind: sourceKind,
            source: "creative_item",
            creativeItemId: piece.id,
          });
        }
        await input.audit(project.companyId, "design_screen.proposal_opened", "project", project.id, {
          screenId: screen.id,
          creativeItemId: piece.id,
          issueId: task.id,
        });
      }
      const storeVersion = aboutVersion && aboutVersion.creativeItemId === piece.id;
      const result = await addPieceComment(
        db,
        { heartbeat: input.heartbeat, audit: input.audit },
        {
          piece,
          task,
          comment: {
            body: body.body,
            versionId: storeVersion ? aboutVersion!.id : null,
            pinX: body.pinX ?? null,
            pinY: body.pinY ?? null,
          },
          author,
          // A person's message, or an agent's that is not the proposal's own (the PM relaying a request).
          copyToTask: author.actorType === "user" || author.agentId !== task.assigneeAgentId,
          versionLabel: aboutVersion && !storeVersion ? aboutVersion.label : null,
          source: "design_screen",
          screenId: screen.id,
        },
      );
      if (opened && !result.woke) {
        void queueIssueAssignmentWakeup({
          heartbeat: input.heartbeat,
          issue: { id: task.id, assigneeAgentId: task.assigneeAgentId, status: task.status },
          reason: "issue_assigned",
          mutation: "create",
          contextSource: "design_screen.comment",
          requestedByActorType: author.actorType,
          requestedByActorId: author.actorId,
        });
      }
      await input.audit(project.companyId, "design_screen.commented", "project", project.id, {
        screenId: screen.id,
        creativeItemId: piece.id,
        commentId: result.comment.id,
        openedProposal: opened,
      });
      const names = await authorNames(
        project.companyId,
        author.agentId ? [author.agentId] : [],
        author.userId ? [author.userId] : [],
      );
      let summary = readableSummary;
      if (opened) {
        [summary] = await creative.summarize(project.companyId, [piece], { readCondition: input.readCondition });
        if (!summary) {
          // The caller made this task in this call, so describing it back shows them only what they made.
          logger.warn({ creativeItemId: piece.id }, "a proposal opened by a screen comment is not readable by its author");
          [summary] = await creative.summarize(project.companyId, [piece]);
        }
      }
      return {
        comment: toComment(result.comment, names),
        proposal: summary!,
        openedProposal: opened,
      };
    },

    /** `readCondition`: what the screen shows leaves out proposals whose task the caller may not read. */
    async create(
      companyId: string,
      input: CreateDesignScreen,
      options: { readCondition?: SQL<boolean> } = {},
    ): Promise<DesignScreen> {
      await assertRefs(companyId, input.projectId, input);
      const [row] = await db
        .insert(designScreens)
        .values({
          companyId,
          projectId: input.projectId,
          area: input.area,
          name: input.name,
          platform: input.platform ?? null,
          status: input.status ?? "live",
          currentAttachmentId: input.currentAttachmentId ?? null,
          currentVersionLabel: input.currentVersionLabel ?? null,
          lastProposalItemId: input.lastProposalItemId ?? null,
          sourceUrl: input.sourceUrl ?? null,
          notes: input.notes ?? null,
          sortOrder: input.sortOrder ?? 0,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) throw unprocessable("A screen with this area and name already exists in this product");
      const states = await designScreenStates(db, [row], options);
      return screenOf(row, states.get(row.id));
    },

    async update(
      row: ScreenRow,
      input: UpdateDesignScreen,
      options: { readCondition?: SQL<boolean> } = {},
    ): Promise<DesignScreen> {
      await assertRefs(row.companyId, row.projectId, input);
      const patch: Partial<typeof designScreens.$inferInsert> = { updatedAt: new Date() };
      if (input.area !== undefined) patch.area = input.area;
      if (input.name !== undefined) patch.name = input.name;
      if (input.platform !== undefined) patch.platform = input.platform;
      if (input.status !== undefined) patch.status = input.status;
      if (input.currentAttachmentId !== undefined) patch.currentAttachmentId = input.currentAttachmentId;
      if (input.currentVersionLabel !== undefined) patch.currentVersionLabel = input.currentVersionLabel;
      if (input.lastProposalItemId !== undefined) patch.lastProposalItemId = input.lastProposalItemId;
      if (input.sourceUrl !== undefined) patch.sourceUrl = input.sourceUrl;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
      if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;
      const [updated] = await db.update(designScreens).set(patch).where(eq(designScreens.id, row.id)).returning();
      const states = await designScreenStates(db, [updated!], options);
      return screenOf(updated!, states.get(updated!.id));
    },
  };
}

/**
 * Fork (design revisions, plan §7.14): every revision stays listed, so a
 * picture a version of a piece or a screen's baseline shows is not deleted:
 * the attachment delete route (routes/issues.ts) answers 409
 * `attachment_in_design_history`. Inert when the rows it reads do not look
 * real (upstream route tests use generic db doubles) or cannot be read.
 */
export async function assertAttachmentNotInDesignHistory(
  db: Db,
  attachment: { id: string; companyId: string },
): Promise<void> {
  let inHistory = false;
  try {
    const [versionRows, screenRows] = await Promise.all([
      db
        .select({ attachmentId: creativeVersions.attachmentId, companyId: creativeVersions.companyId })
        .from(creativeVersions)
        .where(and(eq(creativeVersions.attachmentId, attachment.id), eq(creativeVersions.companyId, attachment.companyId)))
        .limit(1),
      db
        .select({ attachmentId: designScreens.currentAttachmentId, companyId: designScreens.companyId })
        .from(designScreens)
        .where(and(eq(designScreens.currentAttachmentId, attachment.id), eq(designScreens.companyId, attachment.companyId)))
        .limit(1),
    ]);
    inHistory = [...versionRows, ...screenRows].some(
      (row) => row?.attachmentId === attachment.id && row.companyId === attachment.companyId,
    );
  } catch (err) {
    logger.warn({ err, attachmentId: attachment.id }, "failed to check an attachment against the design history");
    return;
  }
  if (inHistory) {
    throw conflict("Bu görsel bir tasarımın revizyon geçmişinde; silinemez.", {
      code: "attachment_in_design_history",
      params: { attachmentId: attachment.id },
    });
  }
}

/**
 * Fork (design revisions, plan §7.14): the task delete route (routes/issues.ts)
 * hard-deletes a task with its pieces, their revisions and its files. A task
 * that holds part of a design's history (a piece with revisions, a revision's
 * picture or a screen's baseline) answers 409 `attachment_in_design_history`
 * instead: close it (done or cancelled) rather than delete it. Inert when the
 * rows it reads do not look real (upstream route tests use generic db
 * doubles) or cannot be read.
 */
export async function assertIssueNotInDesignHistory(
  db: Db,
  issue: { id: string; companyId: string },
): Promise<void> {
  let inHistory = false;
  try {
    const [pieceRows, pictureRows, baselineRows] = await Promise.all([
      // A piece of this task with revisions: deleting the task deletes them.
      db
        .select({ issueId: creativeItems.issueId, companyId: creativeItems.companyId })
        .from(creativeItems)
        .innerJoin(creativeVersions, eq(creativeVersions.creativeItemId, creativeItems.id))
        .where(and(eq(creativeItems.issueId, issue.id), eq(creativeItems.companyId, issue.companyId)))
        .limit(1),
      // A revision's picture is a file of this task.
      db
        .select({ issueId: issueAttachments.issueId, companyId: issueAttachments.companyId })
        .from(issueAttachments)
        .innerJoin(creativeVersions, eq(creativeVersions.attachmentId, issueAttachments.id))
        .where(and(eq(issueAttachments.issueId, issue.id), eq(issueAttachments.companyId, issue.companyId)))
        .limit(1),
      // A screen's baseline is a file of this task.
      db
        .select({ issueId: issueAttachments.issueId, companyId: issueAttachments.companyId })
        .from(issueAttachments)
        .innerJoin(designScreens, eq(designScreens.currentAttachmentId, issueAttachments.id))
        .where(and(eq(issueAttachments.issueId, issue.id), eq(issueAttachments.companyId, issue.companyId)))
        .limit(1),
    ]);
    inHistory = [...pieceRows, ...pictureRows, ...baselineRows].some(
      (row) => row?.issueId === issue.id && row.companyId === issue.companyId,
    );
  } catch (err) {
    logger.warn({ err, issueId: issue.id }, "failed to check a task against the design history");
    return;
  }
  if (inHistory) {
    throw conflict("Bu görev bir tasarımın revizyon geçmişini tutuyor; silinemez. Görevi kapatın.", {
      code: "attachment_in_design_history",
      params: { issueId: issue.id },
    });
  }
}
