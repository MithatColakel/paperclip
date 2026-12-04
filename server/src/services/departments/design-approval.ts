/**
 * Fork (design revisions, plan §7.12, §7.14; decisions 27, 29): a decider's
 * approval moves a design on.
 *
 * `onDecisionRecorded` runs once per routed card, when the departments hook
 * on the issue answer routes (decision-outcome.ts) has recorded how it ended.
 * On `approved` for the card of a version of a design piece:
 *
 * 1. the piece moves to `final` (unless it is already final, live or measured);
 * 2. one build task opens for the product's builder (`build_issue_id`, set in
 *    the same transaction that locks the piece, makes this exactly-once):
 *    todo, the proposal task's priority, the decider as creator, in the
 *    proposal's release or campaign, with a review stage for the designer and
 *    an approval stage for the coordinator; the builder is woken after commit.
 *    Without a builder `design.build_task_skipped` is logged instead;
 * 3. the proposal task is set done when nothing runs on it (else the designer
 *    closes it: the approval's own `wake_assignee` continuation usually runs
 *    already, and design-work.md tells the designer to set the task done).
 *
 * A closed piece (stopped, finished, cancelled) is never brought back: a card
 * that still waited when it closed logs `design.build_task_skipped` with
 * reason `piece_closed` (closing a piece also withdraws its waiting cards).
 *
 * The builder is woken through the app's heartbeat, built with the plugin
 * workers (a sandbox provider such as the Mac fleet needs them):
 * `departmentRoutes` registers it at startup with
 * `registerDesignApprovalHeartbeat`, because the answer routes in
 * routes/issues.ts call this hook without one.
 *
 * `changes_requested` and `rejected` need nothing here for a design change:
 * the card's `wake_assignee` continuation wakes the designer. Creative pieces
 * never move by themselves. Errors are logged and never fail the decider's
 * answer.
 *
 * Fork (design fix, owner 2026-12-03; design-fix.ts): a rejected fix stays
 * open (`revision`) with the decider's reason on its task, and an approved
 * fix becomes the screen's current picture before the build task opens, so a
 * build task failure cannot skip it.
 */
import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  authUsers,
  creativeComments,
  creativeItems,
  creativeVersions,
  decisionRoutes,
  designScreens,
  heartbeatRuns,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import { CREATIVE_CLOSED_STAGES, ROADMAP_TERMINAL_STATUSES, type CreativeBrief, type RoadmapItemKind } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../activity-log.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "../issue-assignment-wakeup.js";
import { normalizeIssueExecutionPolicy } from "../issue-execution-policy.js";
import { issueService } from "../issues.js";
import { isApprovedDesignStage, versionVerdict } from "./creative-extras.js";
import type { DecisionOutcomeActor } from "./decision-outcome.js";
import { designRolesService } from "./design-roles.js";
import { applyApprovedFix, onDesignFixRejected } from "./design-fix.js";
import { onSetVersionRejected } from "./creative-set-review.js";
import { roadmapLinkSummary } from "./creative.js";
import { roadmapService } from "./roadmap.js";

type CreativeRow = typeof creativeItems.$inferSelect;
type IssueRow = typeof issues.$inferSelect;

/** People's chat lines a build task quotes at most, and the longest line. */
export const BUILD_TASK_CHAT_LINES = 10;
export const BUILD_TASK_CHAT_LINE_MAX = 300;
/** Stages from which a build task may open: approved (`final`) or already live. */
const BUILD_READY_STAGES: ReadonlySet<string> = new Set(["final", "live"]);

export type BuildTaskOutcome =
  | { kind: "created"; issue: IssueRow }
  | { kind: "exists"; buildIssueId: string }
  | { kind: "builder_missing" }
  | { kind: "not_ready" };

/**
 * The app's heartbeat per database, registered by `departmentRoutes` when the
 * app starts (it is built with the plugin workers). A heartbeat made here
 * without them would claim and run the builder's run in this process and
 * fail a plugin sandbox environment (the Mac fleet) at setup.
 */
const appHeartbeats = new WeakMap<Db, IssueAssignmentWakeupDeps>();

/** Called by `departmentRoutes`: wakes the approval hook queues go through this heartbeat. */
export function registerDesignApprovalHeartbeat(db: Db, heartbeat: IssueAssignmentWakeupDeps): void {
  appHeartbeats.set(db, heartbeat);
}

/** The heartbeat a wake goes through: the caller's, else the app's registered one; null when neither exists. */
export function designApprovalHeartbeat(db: Db, heartbeat?: IssueAssignmentWakeupDeps | null): IssueAssignmentWakeupDeps | null {
  return heartbeat ?? appHeartbeats.get(db) ?? null;
}

const CLOSED_PIECE_STAGES: ReadonlySet<string> = new Set(CREATIVE_CLOSED_STAGES);

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The closing line of a build task: who checks it and who approves it before release. With a stage the
 * builder moves the task to `in_review` (upstream's "executor finishes" step, the same in agent-chat.md and
 * design-work.md); without one it sets the task `done`.
 */
export function buildTaskClosingLine(designerName: string | null, coordinatorName: string | null): string {
  if (designerName && coordinatorName) {
    return `İş bitince görevi in_review yap; önce ${designerName} tasarıma uygunluğu kontrol eder, sonra ${coordinatorName} yayından önce onaylar.`;
  }
  if (designerName) return `İş bitince görevi in_review yap; ${designerName} tasarıma uygunluğu kontrol eder.`;
  if (coordinatorName) return `İş bitince görevi in_review yap; ${coordinatorName} yayından önce onaylar.`;
  return "İş bitince görevi done yap.";
}

/** The build task's title and description (fixed Turkish, no secrets). */
export function buildTaskTexts(input: {
  productName: string | null;
  screen: { id: string; name: string; projectId: string } | null;
  proposalTitle: string;
  version: { versionNumber: number; attachmentId: string | null; note: string | null };
  chatLines: Array<{ name: string | null; body: string }>;
  designSiteUrl: string | null;
  designerName: string | null;
  coordinatorName: string | null;
}): { title: string; description: string } {
  const subject = input.screen
    ? `${input.productName ?? "Ürün"} · ${input.screen.name}`
    : input.proposalTitle;
  const lines = [
    `${subject} için onaylanan tasarımı uygula.`,
    "",
    `Onaylanan revizyon: v${input.version.versionNumber}`,
    ...(input.version.attachmentId ? [`Görsel: /api/attachments/${input.version.attachmentId}/content`] : []),
    ...(input.version.note ? [`Not: ${clip(input.version.note, 2000)}`] : []),
  ];
  if (input.chatLines.length > 0) {
    lines.push("", "Sohbetten:");
    for (const line of input.chatLines) {
      lines.push(`- ${line.name ?? "Kişi"}: ${clip(line.body, BUILD_TASK_CHAT_LINE_MAX)}`);
    }
  }
  const links = [
    ...(input.screen ? [`Ekran: /designs/${input.screen.projectId}?screen=${input.screen.id}`] : []),
    ...(input.designSiteUrl ? [`Tasarım sitesi: ${input.designSiteUrl}`] : []),
  ];
  if (links.length > 0) lines.push("", ...links);
  lines.push("", buildTaskClosingLine(input.designerName, input.coordinatorName));
  return { title: `${subject}: onaylanan tasarımı uygula`, description: lines.join("\n") };
}

/** The build task's stages: the designer reviews, the coordinator approves (each left out when missing or the builder). */
export function buildTaskExecutionPolicy(input: {
  builderAgentId: string;
  designerAgentId: string | null;
  coordinatorAgentId: string | null;
}) {
  const stages: Array<{ type: "review" | "approval"; participants: Array<{ type: "agent"; agentId: string }> }> = [];
  if (input.designerAgentId && input.designerAgentId !== input.builderAgentId) {
    stages.push({ type: "review", participants: [{ type: "agent", agentId: input.designerAgentId }] });
  }
  if (input.coordinatorAgentId && input.coordinatorAgentId !== input.builderAgentId) {
    stages.push({ type: "approval", participants: [{ type: "agent", agentId: input.coordinatorAgentId }] });
  }
  // Validated with issueExecutionPolicySchema and given stage ids, as a task's own policy is.
  return stages.length > 0 ? normalizeIssueExecutionPolicy({ stages }) : null;
}

function activityActor(actor: DecisionOutcomeActor) {
  return {
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId ?? null,
    runId: actor.runId ?? null,
  };
}

/** The approved version a build task is for: the named one, else the piece's newest approved version. */
async function approvedVersion(db: Db, pieceId: string, versionId: string | null | undefined) {
  const rows = await db
    .select({
      id: creativeVersions.id,
      versionNumber: creativeVersions.versionNumber,
      attachmentId: creativeVersions.attachmentId,
      note: creativeVersions.note,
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
    .where(eq(creativeVersions.creativeItemId, pieceId))
    .orderBy(desc(creativeVersions.versionNumber));
  if (versionId) return rows.find((row) => row.id === versionId) ?? null;
  return rows.find((row) => versionVerdict(row) === "approved") ?? rows[0] ?? null;
}

/** People's newest chat lines on the piece, oldest first. */
async function peopleChatLines(db: Db, pieceId: string) {
  const rows = await db
    .select({ body: creativeComments.body, name: authUsers.name })
    .from(creativeComments)
    .leftJoin(authUsers, eq(authUsers.id, creativeComments.authorUserId))
    .where(and(eq(creativeComments.creativeItemId, pieceId), isNotNull(creativeComments.authorUserId)))
    .orderBy(desc(creativeComments.createdAt))
    .limit(BUILD_TASK_CHAT_LINES);
  return rows.reverse().map((row) => ({ name: row.name ?? null, body: row.body }));
}

/**
 * Opens the build task of an approved design once (the approval hook and the
 * retry route). Returns what happened; activity rows are written here, and
 * the builder is woken after the commit.
 */
export async function openBuildTask(
  db: Db,
  input: {
    pieceId: string;
    versionId?: string | null;
    actor: DecisionOutcomeActor;
    heartbeat?: IssueAssignmentWakeupDeps;
    source: "design_approval" | "build_task_retry";
  },
): Promise<BuildTaskOutcome> {
  const piece = await db.select().from(creativeItems).where(eq(creativeItems.id, input.pieceId)).then((rows) => rows[0] ?? null);
  if (!piece || piece.kind !== "design" || !BUILD_READY_STAGES.has(piece.stage)) return { kind: "not_ready" };
  if (piece.buildIssueId) return { kind: "exists", buildIssueId: piece.buildIssueId };
  const project = piece.projectId
    ? await db
      .select({ id: projects.id, companyId: projects.companyId, name: projects.name })
      .from(projects)
      .where(and(eq(projects.id, piece.projectId), eq(projects.companyId, piece.companyId)))
      .then((rows) => rows[0] ?? null)
    : null;
  const roles = project ? await designRolesService(db).get(project) : null;
  if (!roles?.builder) return { kind: "builder_missing" };
  const builder = roles.builder;

  const [proposalTask, version, screen, chatLines, source] = await Promise.all([
    db
      .select({ id: issues.id, title: issues.title, identifier: issues.identifier, priority: issues.priority })
      .from(issues)
      .where(eq(issues.id, piece.issueId))
      .then((rows) => rows[0] ?? null),
    approvedVersion(db, piece.id, input.versionId),
    piece.designScreenId
      ? db
        .select({ id: designScreens.id, name: designScreens.name, projectId: designScreens.projectId })
        .from(designScreens)
        .where(eq(designScreens.id, piece.designScreenId))
        .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
    peopleChatLines(db, piece.id),
    piece.sourceItemId
      ? db
        .select({ id: roadmapItems.id, kind: roadmapItems.kind, status: roadmapItems.status, archivedAt: roadmapItems.archivedAt })
        .from(roadmapItems)
        .where(and(eq(roadmapItems.id, piece.sourceItemId), eq(roadmapItems.companyId, piece.companyId)))
        .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
  ]);
  if (!proposalTask) return { kind: "not_ready" };
  const texts = buildTaskTexts({
    productName: project?.name ?? null,
    screen,
    proposalTitle: proposalTask.title,
    version: {
      versionNumber: version?.versionNumber ?? 1,
      attachmentId: version?.attachmentId ?? null,
      note: version?.note ?? null,
    },
    chatLines,
    designSiteUrl: roles.designSiteUrl,
    designerName: roles.designer && roles.designer.id !== builder.id ? roles.designer.name : null,
    coordinatorName: roles.coordinator && roles.coordinator.id !== builder.id ? roles.coordinator.name : null,
  });
  const executionPolicy = buildTaskExecutionPolicy({
    builderAgentId: builder.id,
    designerAgentId: roles.designer?.id ?? null,
    coordinatorAgentId: roles.coordinator?.id ?? null,
  });
  // Only an open release or campaign takes new work (as a new piece's source).
  const openSource = source && !source.archivedAt && !ROADMAP_TERMINAL_STATUSES.includes(source.status) ? source : null;
  const actor = activityActor(input.actor);
  const releaseActor = { actorType: actor.actorType, actorId: actor.actorId, agentId: actor.agentId, runId: actor.runId };

  const created = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(creativeItems).where(eq(creativeItems.id, piece.id)).for("update");
    if (!locked || locked.buildIssueId || !BUILD_READY_STAGES.has(locked.stage)) return null;
    const issue = await issueService(db).create(
      piece.companyId,
      {
        title: texts.title,
        description: texts.description,
        status: "todo",
        priority: proposalTask.priority,
        projectId: project!.id,
        assigneeAgentId: builder.id,
        executionPolicy: executionPolicy as Record<string, unknown> | null,
        createdByUserId: actor.actorType === "user" ? actor.actorId : null,
        createdByAgentId: actor.actorType === "agent" ? actor.agentId : null,
        actorRunId: actor.runId,
      },
      tx,
    );
    await tx.update(creativeItems).set({ buildIssueId: issue.id, updatedAt: new Date() }).where(eq(creativeItems.id, piece.id));
    if (openSource) {
      await roadmapService(tx as unknown as Db).setIssueItem(
        { id: issue.id, companyId: piece.companyId },
        openSource.kind as RoadmapItemKind,
        openSource.id,
        roadmapLinkSummary(piece.brief as CreativeBrief),
        releaseActor,
      );
    }
    return issue as IssueRow;
  });
  if (!created) {
    const current = await db.select({ buildIssueId: creativeItems.buildIssueId }).from(creativeItems).where(eq(creativeItems.id, piece.id));
    return current[0]?.buildIssueId ? { kind: "exists", buildIssueId: current[0].buildIssueId } : { kind: "not_ready" };
  }

  await logActivity(db, {
    companyId: piece.companyId,
    ...actor,
    action: "issue.created",
    entityType: "issue",
    entityId: created.id,
    details: {
      title: created.title,
      identifier: created.identifier,
      status: created.status,
      assigneeAgentId: created.assigneeAgentId ?? null,
      source: "design_approval",
      creativeItemId: piece.id,
    },
  });
  if (openSource) {
    await logActivity(db, {
      companyId: piece.companyId,
      ...actor,
      action: "issue.roadmap_item_set",
      entityType: "issue",
      entityId: created.id,
      details: { roadmapItemId: openSource.id, source: "design_approval", creativeItemId: piece.id },
    });
  }
  await logActivity(db, {
    companyId: piece.companyId,
    ...actor,
    action: "design.build_task_created",
    entityType: "issue",
    entityId: piece.issueId,
    details: {
      creativeItemId: piece.id,
      versionId: version?.id ?? null,
      versionNumber: version?.versionNumber ?? null,
      buildIssueId: created.id,
      builderAgentId: builder.id,
      source: input.source,
    },
  });
  const heartbeat = designApprovalHeartbeat(db, input.heartbeat);
  if (heartbeat) {
    void queueIssueAssignmentWakeup({
      heartbeat,
      issue: created,
      reason: "issue_assigned",
      mutation: "create",
      contextSource: "design.approval",
      requestedByActorType: actor.actorType,
      requestedByActorId: actor.actorId,
    });
  } else {
    // Only when the departments routes are not mounted (no app heartbeat): the builder finds the task on its next run.
    logger.warn({ buildIssueId: created.id, builderAgentId: builder.id }, "no app heartbeat registered; the builder of a design was not woken");
  }
  return { kind: "created", issue: created };
}

/** Sets the proposal task done when it is open and nothing runs on it; else the designer closes it. */
async function closeProposalTask(db: Db, piece: CreativeRow, actor: DecisionOutcomeActor) {
  const task = await db
    .select({ id: issues.id, status: issues.status, identifier: issues.identifier, executionRunId: issues.executionRunId })
    .from(issues)
    .where(and(eq(issues.id, piece.issueId), eq(issues.companyId, piece.companyId)))
    .then((rows) => rows[0] ?? null);
  if (!task || task.status === "done" || task.status === "cancelled") return;
  const running = await db
    .select({ id: heartbeatRuns.id })
    .from(heartbeatRuns)
    .where(
      and(
        eq(heartbeatRuns.status, "running"),
        task.executionRunId
          ? or(eq(heartbeatRuns.issueId, task.id), eq(heartbeatRuns.id, task.executionRunId))
          : eq(heartbeatRuns.issueId, task.id),
      ),
    )
    .limit(1);
  if (running.length > 0) return;
  const updated = await issueService(db).update(task.id, {
    status: "done",
    companyGuard: piece.companyId,
    actorUserId: actor.actorType === "user" ? actor.actorId : null,
    actorAgentId: actor.actorType === "agent" ? actor.agentId ?? null : null,
  });
  if (!updated) return;
  await logActivity(db, {
    companyId: piece.companyId,
    ...activityActor(actor),
    action: "issue.updated",
    entityType: "issue",
    entityId: task.id,
    details: {
      identifier: task.identifier,
      status: "done",
      previousStatus: task.status,
      source: "design_approval",
      creativeItemId: piece.id,
      _previous: { status: task.status },
    },
  });
}

/**
 * The approval hook (called by decision-outcome.ts once a routed card's
 * ending is recorded; recorded endings are written once, so this runs once
 * per card). Inert for cards that decide no version of a design piece.
 */
export async function onDecisionRecorded(
  db: Db,
  input: { interactionId: string; outcome: string; actor: DecisionOutcomeActor },
  deps: { heartbeat?: IssueAssignmentWakeupDeps } = {},
): Promise<void> {
  if (input.outcome === "rejected" || input.outcome === "changes_requested") {
    // Fork (design fix): a rejected fix stays open for its next revision; it logs its own errors.
    await onDesignFixRejected(db, input, { heartbeat: designApprovalHeartbeat(db, deps.heartbeat) });
    // Fork (creative sets): a set sent back tells the designer which pictures to redo; it logs its own errors.
    await onSetVersionRejected(db, input);
    return;
  }
  if (input.outcome !== "approved") return;
  try {
    const version = await db
      .select({ id: creativeVersions.id, creativeItemId: creativeVersions.creativeItemId, decisionInteractionId: creativeVersions.decisionInteractionId })
      .from(creativeVersions)
      .where(eq(creativeVersions.decisionInteractionId, input.interactionId))
      .then((rows) => rows.find((row) => row?.decisionInteractionId === input.interactionId) ?? null);
    if (!version) return;
    const piece = await db.select().from(creativeItems).where(eq(creativeItems.id, version.creativeItemId)).then((rows) => rows[0] ?? null);
    if (!piece || piece.kind !== "design") return;
    // A closed design stays closed: an answer to a card that still waited sends nothing to the builder.
    if (CLOSED_PIECE_STAGES.has(piece.stage)) {
      await logActivity(db, {
        companyId: piece.companyId,
        ...activityActor(input.actor),
        action: "design.build_task_skipped",
        entityType: "issue",
        entityId: piece.issueId,
        details: { creativeItemId: piece.id, versionId: version.id, reason: "piece_closed", stage: piece.stage },
      });
      return;
    }

    if (!isApprovedDesignStage(piece.stage)) {
      const [moved] = await db
        .update(creativeItems)
        .set({ stage: "final", updatedAt: new Date() })
        .where(and(eq(creativeItems.id, piece.id), eq(creativeItems.stage, piece.stage)))
        .returning({ id: creativeItems.id });
      if (moved) {
        await logActivity(db, {
          companyId: piece.companyId,
          ...activityActor(input.actor),
          action: "creative_item.updated",
          entityType: "issue",
          entityId: piece.issueId,
          details: {
            creativeItemId: piece.id,
            stage: "final",
            previousStage: piece.stage,
            versionId: version.id,
            source: "design_approval",
          },
        });
      }
    }

    // Fork (design fix): an approved fix becomes the screen's current picture first; it logs its own errors.
    await applyApprovedFix(db, { piece, versionId: version.id, actor: input.actor });

    const outcome = await openBuildTask(db, {
      pieceId: piece.id,
      versionId: version.id,
      actor: input.actor,
      heartbeat: deps.heartbeat,
      source: "design_approval",
    });
    if (outcome.kind === "builder_missing") {
      await logActivity(db, {
        companyId: piece.companyId,
        ...activityActor(input.actor),
        action: "design.build_task_skipped",
        entityType: "issue",
        entityId: piece.issueId,
        details: { creativeItemId: piece.id, versionId: version.id, reason: "builder_missing" },
      });
    }

    await closeProposalTask(db, piece, input.actor);
  } catch (err) {
    logger.warn({ err, interactionId: input.interactionId }, "failed to move an approved design on");
  }
}
