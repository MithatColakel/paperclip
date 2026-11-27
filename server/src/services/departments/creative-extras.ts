/**
 * Fork: the parts of a creative piece's page that are read from other records:
 * the product screens a design proposal changes ("Karşılaştır") and the
 * piece's history ("Etkinlik") from the activity log. Only the fields a page
 * line shows leave this module, never the raw log details.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md §7.3.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { activityLog, agents, authUsers, designScreens, roadmapItems } from "@paperclipai/db";
import {
  CREATIVE_STAGES,
  DECISION_ROUTE_OUTCOMES,
  ROADMAP_ITEM_KINDS,
  type CreativeActivityEntry,
  type CreativeActivityKind,
  type CreativeStage,
  type DecisionRouteOutcome,
  type DesignScreen,
  type DesignScreenStatus,
  type RoadmapItemKind,
} from "@paperclipai/shared";

/** The newest history lines a piece's page shows. */
export const CREATIVE_ACTIVITY_LIMIT = 50;

/** Log actions about a piece's task that belong in its history. */
export const CREATIVE_ACTIVITY_ACTIONS = [
  "creative_item.created",
  "creative_item.updated",
  "creative_item.version_added",
  "creative_item.commented",
  "decision.routed",
  "decision.answered",
  "decision.escalated",
  "issue.roadmap_item_set",
  // Answers to a version's card from before the departments hook recorded them.
  "issue.thread_interaction_accepted",
  "issue.thread_interaction_rejected",
  "issue.thread_interaction_answered",
] as const;

/** The task's own answer entries, used for a version's card the departments hook did not record. */
const TASK_ANSWER_OUTCOMES: Record<string, DecisionRouteOutcome> = {
  "issue.thread_interaction_accepted": "approved",
  "issue.thread_interaction_rejected": "rejected",
  "issue.thread_interaction_answered": "answered",
};

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asStage(value: unknown): CreativeStage | null {
  return typeof value === "string" && (CREATIVE_STAGES as readonly string[]).includes(value)
    ? (value as CreativeStage)
    : null;
}

function asOutcome(value: unknown): DecisionRouteOutcome | null {
  return typeof value === "string" && (DECISION_ROUTE_OUTCOMES as readonly string[]).includes(value)
    ? (value as DecisionRouteOutcome)
    : null;
}

function asVersionNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * The live screens of the product whose last proposal is this design
 * proposal, with their current approved picture, for the side-by-side view.
 */
export async function designScreensForProposal(
  db: Db,
  item: { id: string; companyId: string; issueId: string; kind: string; stage: string },
  issueTitle: string,
): Promise<DesignScreen[]> {
  if (item.kind !== "design") return [];
  const rows = await db
    .select()
    .from(designScreens)
    .where(
      and(
        eq(designScreens.companyId, item.companyId),
        eq(designScreens.lastProposalItemId, item.id),
        isNull(designScreens.archivedAt),
      ),
    )
    .orderBy(asc(designScreens.area), asc(designScreens.sortOrder), asc(designScreens.name));
  return rows.map((row) => ({
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    area: row.area,
    name: row.name,
    platform: row.platform ?? null,
    status: row.status as DesignScreenStatus,
    current: row.currentAttachmentId
      ? {
        attachmentId: row.currentAttachmentId,
        url: `/api/attachments/${row.currentAttachmentId}/content`,
        versionLabel: row.currentVersionLabel ?? null,
      }
      : null,
    lastProposal: { id: item.id, issueId: item.issueId, title: issueTitle, stage: item.stage as CreativeStage },
    sourceUrl: row.sourceUrl ?? null,
    notes: row.notes ?? null,
    sortOrder: row.sortOrder,
    updatedAt: toIso(row.updatedAt)!,
  }));
}

interface ActivityRow {
  id: string;
  actorType: string;
  actorId: string;
  agentId: string | null;
  action: string;
  details: Record<string, unknown> | null;
  createdAt: Date;
}

type ActivityDraft = Omit<CreativeActivityEntry, "actor" | "createdAt" | "id" | "roadmapItem"> & {
  roadmapItemId: string | null;
};

export interface ActivityLineContext {
  /** Decision card (interaction id) → the version it decides. */
  versionByInteraction: ReadonlyMap<string, number>;
  /** Decision card → how its version's decision ended (the version's verdict). */
  outcomeByInteraction?: ReadonlyMap<string, DecisionRouteOutcome>;
  /** Cards whose answer the departments hook recorded (`decision.answered`). */
  answeredByHook?: ReadonlySet<string>;
}

/** What one log row says about the piece, or null when it is not a line of its history. */
export function activityLine(
  row: Pick<ActivityRow, "action" | "details">,
  context: ActivityLineContext,
): ActivityDraft | null {
  const details = readRecord(row.details);
  const interactionId = readString(details, "interactionId") ?? readString(details, "subjectId");
  const versionOfCard = interactionId ? context.versionByInteraction.get(interactionId) ?? null : null;
  const base: ActivityDraft = {
    kind: "updated",
    stage: null,
    previousStage: null,
    versionNumber: null,
    outcome: null,
    roadmapItemId: null,
  };
  const line = (kind: CreativeActivityKind, extra: Partial<ActivityDraft> = {}): ActivityDraft => ({ ...base, kind, ...extra });
  switch (row.action) {
    case "creative_item.created":
      return line("created", { stage: asStage(details.stage) });
    case "creative_item.updated": {
      const stage = asStage(details.stage);
      const previousStage = asStage(details.previousStage);
      return stage && stage !== previousStage ? line("stage_changed", { stage, previousStage }) : line("updated");
    }
    case "creative_item.version_added":
      return line("version_added", { versionNumber: asVersionNumber(details.versionNumber) });
    case "creative_item.commented":
      return line("commented");
    case "decision.routed":
      return line("decision_asked", { versionNumber: versionOfCard });
    case "decision.answered":
      return line("decision_answered", { versionNumber: versionOfCard, outcome: asOutcome(details.outcome) });
    case "decision.escalated":
      return line("decision_escalated", { versionNumber: versionOfCard });
    case "issue.roadmap_item_set": {
      const roadmapItemId = readString(details, "roadmapItemId");
      return roadmapItemId ? line("linked", { roadmapItemId }) : null;
    }
    case "issue.thread_interaction_accepted":
    case "issue.thread_interaction_rejected":
    case "issue.thread_interaction_answered": {
      // Only a version's own card, and only when the departments hook did not record the answer itself.
      if (!interactionId || versionOfCard === null || context.answeredByHook?.has(interactionId)) return null;
      const outcome = context.outcomeByInteraction?.get(interactionId) ?? TASK_ANSWER_OUTCOMES[row.action] ?? null;
      return line("decision_answered", { versionNumber: versionOfCard, outcome });
    }
    default:
      return null;
  }
}

/**
 * The piece's history, newest first: the task's activity entries about the
 * piece, its versions, their decisions and its release or campaign. Actor
 * names are resolved; nothing else of the log row is passed on.
 */
export async function creativeActivity(
  db: Db,
  input: {
    companyId: string;
    issueId: string;
    versions: ReadonlyArray<{
      versionNumber: number;
      decisionInteractionId: string | null;
      /** How the version's decision ended, when it has ended. */
      outcome?: DecisionRouteOutcome | null;
    }>;
  },
): Promise<CreativeActivityEntry[]> {
  const rows: ActivityRow[] = await db
    .select({
      id: activityLog.id,
      actorType: activityLog.actorType,
      actorId: activityLog.actorId,
      agentId: activityLog.agentId,
      action: activityLog.action,
      details: activityLog.details,
      createdAt: activityLog.createdAt,
    })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.companyId, input.companyId),
        eq(activityLog.entityType, "issue"),
        eq(activityLog.entityId, input.issueId),
        inArray(activityLog.action, [...CREATIVE_ACTIVITY_ACTIONS]),
      ),
    )
    .orderBy(desc(activityLog.createdAt))
    .limit(CREATIVE_ACTIVITY_LIMIT);
  if (rows.length === 0) return [];

  const versionByInteraction = new Map<string, number>();
  const outcomeByInteraction = new Map<string, DecisionRouteOutcome>();
  for (const version of input.versions) {
    if (!version.decisionInteractionId) continue;
    versionByInteraction.set(version.decisionInteractionId, version.versionNumber);
    if (version.outcome) outcomeByInteraction.set(version.decisionInteractionId, version.outcome);
  }
  const answeredByHook = new Set(
    rows
      .filter((row) => row.action === "decision.answered")
      .map((row) => readString(readRecord(row.details), "interactionId"))
      .filter((id): id is string => Boolean(id)),
  );
  const context: ActivityLineContext = { versionByInteraction, outcomeByInteraction, answeredByHook };
  const drafts = rows
    .map((row) => ({ row, draft: activityLine(row, context) }))
    .filter((entry): entry is { row: ActivityRow; draft: ActivityDraft } => entry.draft !== null);

  const agentIds = new Set<string>();
  const userIds = new Set<string>();
  for (const { row } of drafts) {
    if (row.actorType === "agent") agentIds.add(row.agentId ?? row.actorId);
    else if (row.actorType === "user") userIds.add(row.actorId);
  }
  const roadmapIds = Array.from(
    new Set(drafts.map(({ draft }) => draft.roadmapItemId).filter((id): id is string => Boolean(id))),
  );
  const uuidLike = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const [agentRows, userRows, roadmapRows] = await Promise.all([
    agentIds.size
      ? db
        .select({ id: agents.id, name: agents.name })
        .from(agents)
        .where(and(eq(agents.companyId, input.companyId), inArray(agents.id, [...agentIds].filter(uuidLike))))
      : Promise.resolve([]),
    userIds.size
      ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, [...userIds]))
      : Promise.resolve([]),
    roadmapIds.length
      ? db
        .select({ id: roadmapItems.id, kind: roadmapItems.kind, title: roadmapItems.title })
        .from(roadmapItems)
        .where(and(eq(roadmapItems.companyId, input.companyId), inArray(roadmapItems.id, roadmapIds.filter(uuidLike))))
      : Promise.resolve([]),
  ]);
  const agentNames = new Map(agentRows.map((row) => [row.id, row.name]));
  const userNames = new Map(userRows.map((row) => [row.id, row.name ?? null]));
  const roadmap = new Map(roadmapRows.map((row) => [row.id, row]));

  const entries: CreativeActivityEntry[] = [];
  for (const { row, draft } of drafts) {
    const { roadmapItemId, ...fields } = draft;
    const linked = roadmapItemId ? roadmap.get(roadmapItemId) : undefined;
    // A link to a plan of another company, or one that is gone, is not shown.
    if (draft.kind === "linked" && !linked) continue;
    entries.push({
      ...fields,
      id: row.id,
      actor:
        row.actorType === "agent"
          ? { kind: "agent", name: agentNames.get(row.agentId ?? row.actorId) ?? null }
          : row.actorType === "user"
            ? { kind: "user", name: userNames.get(row.actorId) ?? null }
            : { kind: "system", name: null },
      roadmapItem: linked
        ? {
          id: linked.id,
          kind: (ROADMAP_ITEM_KINDS as readonly string[]).includes(linked.kind) ? (linked.kind as RoadmapItemKind) : "campaign",
          title: linked.title,
        }
        : null,
      createdAt: toIso(row.createdAt)!,
    });
  }
  return entries;
}
