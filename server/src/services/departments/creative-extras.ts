/**
 * Fork: the parts of a creative piece's page that are read from other records:
 * the product screens a design proposal changes ("Karşılaştır") and the
 * piece's history ("Etkinlik") from the activity log. Only the fields a page
 * line shows leave this module, never the raw log details.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md §7.3.
 *
 * Fork (design revisions, §7.14): what a product screen shows: its live
 * picture, its newest revision, its open proposal and its display status,
 * read from every proposal linked to it (`creative_items.design_screen_id`).
 * It lives here, not in design-screens.ts, so the piece page and the screen
 * page derive it the same way without an import cycle.
 */
import { and, asc, desc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  activityLog,
  agents,
  assets,
  authUsers,
  creativeItems,
  creativeVersions,
  decisionRoutes,
  designScreens,
  issueAttachments,
  issueThreadInteractions,
  issues,
  roadmapItems,
} from "@paperclipai/db";
import {
  CREATIVE_STAGES,
  DECISION_ROUTE_OUTCOMES,
  DESIGN_APPROVED_STAGES,
  DESIGN_OPEN_PROPOSAL_STAGES,
  ROADMAP_ITEM_KINDS,
  designProposalIntentOf,
  type DesignProposalIntent,
  type DesignReplacedBaseline,
  type CreativeActivityEntry,
  type CreativeActivityKind,
  type CreativeStage,
  type CreativeVersionVerdict,
  type DecisionRouteOutcome,
  type DesignBuildIssue,
  type DesignScreen,
  type DesignScreenStatus,
  type RoadmapItemKind,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { effectiveDecisionOutcome, interactionOutcome } from "./decision-outcome.js";
import { replacedBaselineOf } from "./design-brief.js";

/**
 * Fork (design revisions): a design piece's screen is a live screen of the
 * same company and product. A piece without a product takes the screen's.
 * (Used by creative.ts when a piece is made or changed.)
 */
export async function resolveDesignScreen(
  db: Db,
  companyId: string,
  kind: string,
  projectId: string | null,
  designScreenId: string | null | undefined,
): Promise<{ projectId: string | null }> {
  if (!designScreenId) return { projectId };
  if (kind !== "design") {
    throw unprocessable("Yalnız tasarım işleri bir ekrana bağlanır.", {
      code: "invalid_design_screen",
      params: { reason: "kind" },
    });
  }
  const screen = await db
    .select({ id: designScreens.id, projectId: designScreens.projectId, archivedAt: designScreens.archivedAt })
    .from(designScreens)
    .where(and(eq(designScreens.id, designScreenId), eq(designScreens.companyId, companyId)))
    .then((rows) => rows[0] ?? null);
  if (!screen || screen.archivedAt) {
    throw unprocessable("Bu ekran bu şirkette yok.", { code: "invalid_design_screen", params: { reason: "screen" } });
  }
  if (projectId && screen.projectId !== projectId) {
    throw unprocessable("Ekran başka bir ürünün.", { code: "invalid_design_screen", params: { reason: "product" } });
  }
  return { projectId: projectId ?? screen.projectId };
}

/**
 * Fork (design revisions): the build tasks approved designs opened, keyed by
 * task id, only those the reader may read (`readCondition`). A piece whose
 * build task is missing here has one the reader may not read.
 */
export async function readableBuildIssues(
  db: Db,
  companyId: string,
  rows: ReadonlyArray<{ buildIssueId: string | null }>,
  readCondition?: SQL<boolean>,
): Promise<Map<string, DesignBuildIssue>> {
  const ids = rows.map((row) => row.buildIssueId).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return new Map();
  const found = await db
    .select({
      id: issues.id,
      identifier: issues.identifier,
      title: issues.title,
      status: issues.status,
      assigneeAgentName: agents.name,
    })
    .from(issues)
    .leftJoin(agents, eq(agents.id, issues.assigneeAgentId))
    .where(and(inArray(issues.id, ids), eq(issues.companyId, companyId), readCondition));
  return new Map(
    found.map((row) => [
      row.id,
      {
        id: row.id,
        identifier: row.identifier ?? null,
        title: row.title,
        status: row.status,
        assigneeAgentName: row.assigneeAgentName ?? null,
      },
    ]),
  );
}

/**
 * A version's verdict is the answer to its decision card: the outcome the
 * departments hook recorded (a plain "no" or a request for changes), else the
 * one read from the card's own status. (Re-exported by creative.ts.)
 */
export function versionVerdict(input: {
  decisionInteractionId: string | null | undefined;
  interactionKind: string | null | undefined;
  interactionStatus: string | null | undefined;
  interactionResult: unknown;
  routeOutcome: string | null | undefined;
}): CreativeVersionVerdict {
  if (!input.decisionInteractionId || !input.interactionStatus) return "none";
  if (input.interactionStatus === "pending") return "pending";
  const outcome = effectiveDecisionOutcome(
    input.routeOutcome,
    interactionOutcome({ kind: input.interactionKind ?? "", status: input.interactionStatus, result: input.interactionResult }),
  );
  switch (outcome) {
    case "approved":
    case "rejected":
    case "changes_requested":
    case "answered":
      return outcome;
    default:
      return "cancelled";
  }
}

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
  // Fork (design revisions): the approval opened the build task for the product's builder.
  "design.build_task_created",
] as const;

/**
 * Fork (design revisions): the log actions behind the lines a screen's chat shows (decisions and build
 * tasks). The chat reads only these, with their own limit, so a busy proposal's many messages
 * (`creative_item.commented`) never push its decisions out of the chat.
 */
export const CREATIVE_CHAT_ACTIVITY_ACTIONS = [
  "decision.answered",
  "issue.thread_interaction_accepted",
  "issue.thread_interaction_rejected",
  "issue.thread_interaction_answered",
  "design.build_task_created",
] as const satisfies ReadonlyArray<(typeof CREATIVE_ACTIVITY_ACTIONS)[number]>;

/** The decision and build lines a screen's chat reads per proposal at most. */
export const CREATIVE_CHAT_ACTIVITY_LIMIT = 200;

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

// ---------------------------------------------------------------------------
// Fork (design revisions): what a product screen shows (plan §7.14)
// ---------------------------------------------------------------------------

type ScreenRow = typeof designScreens.$inferSelect;

const OPEN_PROPOSAL_STAGES: ReadonlySet<string> = new Set(DESIGN_OPEN_PROPOSAL_STAGES);
const SHIPPED_PROPOSAL_STAGES: ReadonlySet<string> = new Set(["live", "measuring"]);

function attachmentUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

/** The Turkish label of a screen's revision ("Öneri 1 · v2"); the UI builds its own from the numbers. */
export function revisionLabel(ordinal: number, versionNumber: number): string {
  return `Öneri ${ordinal} · v${versionNumber}`;
}

/** A proposal of a screen, as the screen's history reads it. */
export interface ScreenProposal {
  id: string;
  issueId: string;
  designScreenId: string;
  stage: CreativeStage;
  buildIssueId: string | null;
  createdAt: Date;
  title: string;
  identifier: string | null;
  /**
   * The screen's proposals counted from 1, oldest first. Hidden ones count
   * too, so every reader sees the same numbers.
   */
  ordinal: number;
  /** Fork (design fix): `fix` or `change` (`brief.intent`); null for a proposal made before intents. */
  intent: DesignProposalIntent | null;
  /** Fork (design fix): the screen picture this approved fix replaced (`brief.replacedBaseline`). */
  replacedBaseline: DesignReplacedBaseline | null;
}

/** One version of a screen's proposal, with the answer to its decision card. */
export interface ScreenVersion {
  id: string;
  creativeItemId: string;
  versionNumber: number;
  attachmentId: string | null;
  contentType: string | null;
  note: string | null;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  /** The version's decision card, when it has one. */
  decisionInteractionId: string | null;
  verdict: CreativeVersionVerdict;
  /** Fork (design fix): the reason or note a person gave with the card's answer (none for a withdrawn card). */
  decisionNote: string | null;
  /** Fork (design fix): the person who answered the card. */
  decidedByUserId: string | null;
}

/** Verdicts that are a person's answer to the card (a withdrawn or open card has no decider's note). */
const ANSWERED_VERDICTS: ReadonlySet<CreativeVersionVerdict> = new Set(["approved", "rejected", "changes_requested", "answered"]);

function decisionNoteOf(result: unknown): string | null {
  const record = readRecord(result);
  const value = record.reason ?? record.note;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export interface DesignScreenState {
  status: DesignScreenStatus;
  live: DesignScreen["live"];
  /** The version shown as live; null when the baseline is. */
  liveVersionId: string | null;
  latestRevision: DesignScreen["latestRevision"];
  openProposal: DesignScreen["openProposal"];
  /** Proposals the reader may read, newest first. */
  proposals: ScreenProposal[];
  /** Their versions, newest first. */
  versions: ScreenVersion[];
  /** Proposals of the screen whose task the reader may not read. */
  hiddenProposalCount: number;
  /** The status of each proposal's build task (by build task id). */
  buildStatus: ReadonlyMap<string, string>;
}

function baselineOf(row: ScreenRow): DesignScreen["live"] {
  return row.currentAttachmentId
    ? {
      attachmentId: row.currentAttachmentId,
      url: attachmentUrl(row.currentAttachmentId),
      versionLabel: row.currentVersionLabel ?? null,
      source: "baseline",
    }
    : null;
}

/**
 * What each screen shows, from every proposal linked to it whose task the
 * reader may read (`readCondition`, the reader's task privacy filter):
 *
 * - live: the approved version of the newest proposal that is live, measured
 *   or whose build task is done; else the baseline picture;
 * - status: `retired` when stored so; else `changing` while a proposal is
 *   open (brief to revision) or approved (`final`) and not built yet; else
 *   `live`;
 * - the newest revision and the open proposal.
 */
export async function designScreenStates(
  db: Db,
  rows: ScreenRow[],
  options: { readCondition?: SQL<boolean> } = {},
): Promise<Map<string, DesignScreenState>> {
  const states = new Map<string, DesignScreenState>();
  if (rows.length === 0) return states;
  const screenIds = rows.map((row) => row.id);
  const companyIds = Array.from(new Set(rows.map((row) => row.companyId)));
  const allProposals = await db
    .select({
      id: creativeItems.id,
      issueId: creativeItems.issueId,
      designScreenId: creativeItems.designScreenId,
      stage: creativeItems.stage,
      buildIssueId: creativeItems.buildIssueId,
      createdAt: creativeItems.createdAt,
      title: issues.title,
      identifier: issues.identifier,
      // Fork (design fix): the proposal's intent and the picture an approved fix replaced.
      brief: creativeItems.brief,
    })
    .from(creativeItems)
    .innerJoin(issues, eq(issues.id, creativeItems.issueId))
    .where(
      and(
        inArray(creativeItems.designScreenId, screenIds),
        inArray(creativeItems.companyId, companyIds),
        eq(creativeItems.kind, "design"),
      ),
    )
    .orderBy(asc(creativeItems.createdAt), asc(creativeItems.id));
  const readable = options.readCondition && allProposals.length > 0
    ? new Set(
      (
        await db
          .select({ id: creativeItems.id })
          .from(creativeItems)
          .innerJoin(issues, eq(issues.id, creativeItems.issueId))
          .where(and(inArray(creativeItems.id, allProposals.map((row) => row.id)), options.readCondition))
      ).map((row) => row.id),
    )
    : new Set(allProposals.map((row) => row.id));
  const readableIds = allProposals.filter((row) => readable.has(row.id)).map((row) => row.id);
  const buildIds = allProposals
    .filter((row) => readable.has(row.id))
    .map((row) => row.buildIssueId)
    .filter((id): id is string => Boolean(id));
  const [versionRows, buildRows] = await Promise.all([
    readableIds.length
      ? db
        .select({
          id: creativeVersions.id,
          creativeItemId: creativeVersions.creativeItemId,
          versionNumber: creativeVersions.versionNumber,
          attachmentId: creativeVersions.attachmentId,
          contentType: assets.contentType,
          note: creativeVersions.note,
          createdByAgentId: creativeVersions.createdByAgentId,
          createdByUserId: creativeVersions.createdByUserId,
          createdAt: creativeVersions.createdAt,
          decisionInteractionId: creativeVersions.decisionInteractionId,
          interactionKind: issueThreadInteractions.kind,
          interactionStatus: issueThreadInteractions.status,
          interactionResult: issueThreadInteractions.result,
          resolvedByUserId: issueThreadInteractions.resolvedByUserId,
          routeOutcome: decisionRoutes.outcome,
        })
        .from(creativeVersions)
        .leftJoin(issueAttachments, eq(issueAttachments.id, creativeVersions.attachmentId))
        .leftJoin(assets, eq(assets.id, issueAttachments.assetId))
        .leftJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
        .leftJoin(
          decisionRoutes,
          and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, creativeVersions.decisionInteractionId)),
        )
        .where(inArray(creativeVersions.creativeItemId, readableIds))
        .orderBy(desc(creativeVersions.createdAt), desc(creativeVersions.versionNumber))
      : Promise.resolve([]),
    buildIds.length
      ? db.select({ id: issues.id, status: issues.status }).from(issues).where(inArray(issues.id, buildIds))
      : Promise.resolve([]),
  ]);
  const buildStatus = new Map(buildRows.map((row) => [row.id, row.status]));
  const versions: ScreenVersion[] = versionRows.map((row) => {
    const verdict = versionVerdict(row);
    const answered = ANSWERED_VERDICTS.has(verdict);
    return {
      id: row.id,
      creativeItemId: row.creativeItemId,
      versionNumber: row.versionNumber,
      attachmentId: row.attachmentId ?? null,
      contentType: row.contentType ?? null,
      note: row.note ?? null,
      createdByAgentId: row.createdByAgentId ?? null,
      createdByUserId: row.createdByUserId ?? null,
      createdAt: row.createdAt,
      decisionInteractionId: row.decisionInteractionId ?? null,
      verdict,
      decisionNote: answered ? decisionNoteOf(row.interactionResult) : null,
      decidedByUserId: answered ? row.resolvedByUserId ?? null : null,
    };
  });

  for (const row of rows) {
    const ofScreen = allProposals.filter((proposal) => proposal.designScreenId === row.id);
    const ordinals = new Map(ofScreen.map((proposal, index) => [proposal.id, index + 1]));
    const proposals: ScreenProposal[] = ofScreen
      .filter((proposal) => readable.has(proposal.id))
      .map((proposal) => ({
        id: proposal.id,
        issueId: proposal.issueId,
        designScreenId: row.id,
        stage: proposal.stage as CreativeStage,
        buildIssueId: proposal.buildIssueId ?? null,
        createdAt: proposal.createdAt,
        title: proposal.title,
        identifier: proposal.identifier ?? null,
        ordinal: ordinals.get(proposal.id) ?? 0,
        intent: designProposalIntentOf(proposal.brief),
        replacedBaseline: replacedBaselineOf(proposal.brief),
      }))
      .reverse();
    const proposalIds = new Set(proposals.map((proposal) => proposal.id));
    const screenVersions = versions.filter((version) => proposalIds.has(version.creativeItemId));
    const ordinalOf = (itemId: string) => ordinals.get(itemId) ?? 0;
    const built = (proposal: ScreenProposal) =>
      Boolean(proposal.buildIssueId && buildStatus.get(proposal.buildIssueId) === "done");

    let live = baselineOf(row);
    let liveVersionId: string | null = null;
    for (const proposal of proposals) {
      if (!SHIPPED_PROPOSAL_STAGES.has(proposal.stage) && !built(proposal)) continue;
      const approved = screenVersions.find(
        (version) => version.creativeItemId === proposal.id && version.verdict === "approved" && version.attachmentId,
      );
      if (!approved?.attachmentId) continue;
      live = {
        attachmentId: approved.attachmentId,
        url: attachmentUrl(approved.attachmentId),
        versionLabel: revisionLabel(proposal.ordinal, approved.versionNumber),
        source: "proposal",
      };
      liveVersionId = approved.id;
      break;
    }
    const open = proposals.find((proposal) => OPEN_PROPOSAL_STAGES.has(proposal.stage)) ?? null;
    const newest = screenVersions.find((version) => version.attachmentId);
    const changing = proposals.some(
      (proposal) => OPEN_PROPOSAL_STAGES.has(proposal.stage) || (proposal.stage === "final" && !built(proposal)),
    );
    states.set(row.id, {
      status: row.status === "retired" ? "retired" : changing ? "changing" : "live",
      live,
      liveVersionId,
      latestRevision: newest?.attachmentId
        ? {
          attachmentId: newest.attachmentId,
          url: attachmentUrl(newest.attachmentId),
          label: revisionLabel(ordinalOf(newest.creativeItemId), newest.versionNumber),
        }
        : null,
      openProposal: open ? { id: open.id, issueId: open.issueId, title: open.title, stage: open.stage, intent: open.intent } : null,
      proposals,
      versions: screenVersions,
      hiddenProposalCount: ofScreen.length - proposals.length,
      buildStatus,
    });
  }
  return states;
}

/** A screen as the pages read it: its stored fields and what it shows (`designScreenStates`). */
export function toDesignScreen(
  row: ScreenRow,
  state: DesignScreenState | undefined,
  lastProposal: DesignScreen["lastProposal"],
): DesignScreen {
  return {
    id: row.id,
    companyId: row.companyId,
    projectId: row.projectId,
    area: row.area,
    name: row.name,
    platform: row.platform ?? null,
    status: state?.status ?? (row.status === "retired" ? "retired" : "live"),
    current: row.currentAttachmentId
      ? {
        attachmentId: row.currentAttachmentId,
        url: attachmentUrl(row.currentAttachmentId),
        versionLabel: row.currentVersionLabel ?? null,
      }
      : null,
    lastProposal,
    live: state ? state.live : baselineOf(row),
    latestRevision: state?.latestRevision ?? null,
    openProposal: state?.openProposal ?? null,
    sourceUrl: row.sourceUrl ?? null,
    notes: row.notes ?? null,
    sortOrder: row.sortOrder,
    updatedAt: toIso(row.updatedAt)!,
  };
}

/** True when a stage stands for an approved design (no new revision may be posted on it). */
export function isApprovedDesignStage(stage: string): boolean {
  return (DESIGN_APPROVED_STAGES as readonly string[]).includes(stage);
}

/**
 * The live screens of the product this design proposal changes: the screen
 * it is linked to (`design_screen_id`) and screens whose last proposal it is,
 * with their current picture and what they show, for the side-by-side view.
 * `readCondition` (the reader's task privacy filter) leaves the screen's
 * other proposals the reader may not read out of what it shows.
 */
export async function designScreensForProposal(
  db: Db,
  item: { id: string; companyId: string; issueId: string; kind: string; stage: string; designScreenId?: string | null },
  issueTitle: string,
  options: { readCondition?: SQL<boolean> } = {},
): Promise<DesignScreen[]> {
  if (item.kind !== "design") return [];
  const rows = await db
    .select()
    .from(designScreens)
    .where(
      and(
        eq(designScreens.companyId, item.companyId),
        item.designScreenId
          ? or(eq(designScreens.lastProposalItemId, item.id), eq(designScreens.id, item.designScreenId))
          : eq(designScreens.lastProposalItemId, item.id),
        isNull(designScreens.archivedAt),
      ),
    )
    .orderBy(asc(designScreens.area), asc(designScreens.sortOrder), asc(designScreens.name));
  const states = await designScreenStates(db, rows, options);
  return rows.map((row) => {
    const state = states.get(row.id);
    const other = row.lastProposalItemId && row.lastProposalItemId !== item.id
      ? state?.proposals.find((proposal) => proposal.id === row.lastProposalItemId)
      : undefined;
    const lastProposal = row.lastProposalItemId === item.id
      ? { id: item.id, issueId: item.issueId, title: issueTitle, stage: item.stage as CreativeStage }
      : other
        ? { id: other.id, issueId: other.issueId, title: other.title, stage: other.stage }
        : null;
    return toDesignScreen(row, state, lastProposal);
  });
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
    case "design.build_task_created":
      return line("build_task_created", { versionNumber: asVersionNumber(details.versionNumber) });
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
    /** Only these log actions (default: every action of the piece's history). */
    actions?: ReadonlyArray<(typeof CREATIVE_ACTIVITY_ACTIONS)[number]>;
    /** The newest lines read at most (default {@link CREATIVE_ACTIVITY_LIMIT}). */
    limit?: number;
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
        inArray(activityLog.action, [...(input.actions ?? CREATIVE_ACTIVITY_ACTIONS)]),
      ),
    )
    .orderBy(desc(activityLog.createdAt))
    .limit(input.limit ?? CREATIVE_ACTIVITY_LIMIT);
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
