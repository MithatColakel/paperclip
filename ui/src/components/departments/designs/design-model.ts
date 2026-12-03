/**
 * Fork (design revisions): pure helpers of the product designs page and the
 * creative piece's A/B compare: revision labels, compare defaults, the chat
 * timeline, the screen status pill, the designer's run state and error text.
 */
import {
  DESIGN_ERROR_CODES,
  DESIGN_OPEN_PROPOSAL_STAGES,
  type CreativeActivityEntry,
  type CreativeStage,
  type DesignErrorCode,
  type DesignProposalIntent,
  type DesignRevision,
  type DesignScreen,
  type DesignScreenComment,
  type DesignScreenStatus,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import type { ChipTone } from "../creative/CreativeChips";

/** The server's label of a picture registered from the app with no version label of its own. */
const SERVER_BASELINE_LABEL = "Uygulamadaki";

/**
 * The i18n key and values of a revision's label ("Öneri 1 · v2", "Uygulamadaki · 5.0.8").
 * Fork (design fix): a picture an approved fix replaced reads "Önceki · <its label>".
 */
export function revisionLabelParts(
  revision: Pick<DesignRevision, "kind" | "proposal" | "versionNumber"> & { label?: string },
  baselineVersionLabel: string | null,
): { key: string; values: Record<string, string | number> } {
  if (revision.kind === "version" && revision.proposal && revision.versionNumber !== null) {
    return {
      key: "designs.revisions.label",
      values: { proposal: revision.proposal.ordinal, version: revision.versionNumber },
    };
  }
  if (revision.kind === "replaced") {
    const stored = revision.label?.trim() ?? "";
    return stored && stored !== SERVER_BASELINE_LABEL
      ? { key: "designs.revisions.replaced", values: { label: stored } }
      : { key: "designs.revisions.replacedBaseline", values: {} };
  }
  return baselineVersionLabel
    ? { key: "designs.revisions.baselineVersion", values: { label: baselineVersionLabel } }
    : { key: "designs.revisions.baseline", values: {} };
}

/** Revisions that show a picture (only those can be compared). */
export function picturedRevisions<T extends Pick<DesignRevision, "attachment">>(revisions: readonly T[]): T[] {
  return revisions.filter((revision) => Boolean(revision.attachment));
}

/**
 * The two revisions a comparison starts with: the picture in the app now on
 * the left and the newest revision on the right. When the newest one is the
 * live one, the revision before it takes the left. Keys of `revisions`
 * (newest first); null when there is nothing to put there.
 */
export function compareDefaults(
  revisions: readonly (Pick<DesignRevision, "key" | "kind" | "isLive" | "attachment"> & { isCurrent?: boolean })[],
): { left: string | null; right: string | null } {
  const pictured = picturedRevisions(revisions);
  const newest = pictured.find((revision) => revision.kind === "version") ?? null;
  const live =
    pictured.find((revision) => revision.isLive) ??
    // Fork (design fix): the screen's current design (an approved fix overwrites it), else the stored picture.
    pictured.find((revision) => revision.isCurrent) ??
    pictured.find((revision) => revision.kind === "baseline") ??
    null;
  let left = live?.key ?? null;
  let right = newest?.key ?? null;
  if (left && left === right) left = pictured.find((revision) => revision.key !== right)?.key ?? null;
  if (!right) right = pictured.find((revision) => revision.key !== left)?.key ?? null;
  if (!left) left = pictured.find((revision) => revision.key !== right)?.key ?? null;
  return { left, right };
}

/** One line of a screen's chat: a message, a new revision, a decision, or the build task. */
export type ChatTimelineEntry =
  | { kind: "message"; key: string; at: string; comment: DesignScreenComment }
  | { kind: "revision"; key: string; at: string; revision: DesignRevision }
  | {
    kind: "decision";
    key: string;
    at: string;
    /** The proposal the decided version belongs to (null for a piece's own history). */
    proposalId: string | null;
    versionNumber: number | null;
    outcome: NonNullable<CreativeActivityEntry["outcome"]>;
  }
  | { kind: "build"; key: string; at: string };

/**
 * The chat as one timeline, oldest first: people's and agents' messages,
 * every revision (versions only; the baseline has no moment in the chat) and,
 * from the history of every proposal of the screen (approved and closed ones
 * too), its decisions and the build task.
 */
export function chatTimeline(input: {
  comments: readonly DesignScreenComment[];
  revisions: readonly DesignRevision[];
  activity?: readonly (CreativeActivityEntry & { proposalId?: string | null })[];
}): ChatTimelineEntry[] {
  const entries: ChatTimelineEntry[] = [];
  for (const comment of input.comments) {
    entries.push({ kind: "message", key: `m-${comment.id}`, at: comment.createdAt, comment });
  }
  for (const revision of input.revisions) {
    if (revision.kind !== "version" || !revision.createdAt) continue;
    entries.push({ kind: "revision", key: `r-${revision.key}`, at: revision.createdAt, revision });
  }
  const seen = new Set<string>();
  for (const entry of input.activity ?? []) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    if (entry.kind === "decision_answered" && entry.outcome) {
      entries.push({
        kind: "decision",
        key: `d-${entry.id}`,
        at: entry.createdAt,
        proposalId: entry.proposalId ?? null,
        versionNumber: entry.versionNumber,
        outcome: entry.outcome,
      });
    } else if (entry.kind === "build_task_created") {
      entries.push({ kind: "build", key: `b-${entry.id}`, at: entry.createdAt });
    }
  }
  return entries.sort((a, b) => {
    const diff = Date.parse(a.at) - Date.parse(b.at);
    return diff !== 0 ? diff : a.key.localeCompare(b.key);
  });
}

/** Fork (design fix): the i18n key of a proposal's intent ("Düzeltme" / "Tasarım değişikliği"); null when it has none. */
export function designIntentKey(intent: DesignProposalIntent | null | undefined): string | null {
  return intent === "fix" || intent === "change" ? `designs.intent.${intent}` : null;
}

/** Fork (design fix): a proposal's state as the screen's history shows it. */
export type ProposalHistoryState = "open" | "approved" | "inApp" | "cancelled" | "stopped" | "finished";

/** The state of the proposal a revision belongs to: open, approved (not built yet), in the app, or closed. */
export function proposalHistoryState(stage: CreativeStage): ProposalHistoryState {
  if ((DESIGN_OPEN_PROPOSAL_STAGES as readonly string[]).includes(stage)) return "open";
  if (stage === "final") return "approved";
  if (stage === "live" || stage === "measuring") return "inApp";
  if (stage === "stopped" || stage === "finished") return stage;
  return "cancelled";
}

/** The pill hue of a proposal's state in the history. */
export const PROPOSAL_STATE_TONE: Record<ProposalHistoryState, ChipTone> = {
  open: "--status-task-in_progress",
  approved: "--status-task-done",
  inApp: "--status-task-done",
  cancelled: "--status-task-cancelled",
  stopped: "--status-task-blocked",
  finished: "--status-task-cancelled",
};

/** The pill of a screen's display status. */
export const SCREEN_STATUS_TONE: Record<DesignScreenStatus, ChipTone> = {
  live: "--status-task-done",
  changing: "--status-task-in_progress",
  retired: "--status-task-cancelled",
};

export function screenStatusKey(status: DesignScreenStatus): string {
  return `designs.status.${status}`;
}

/** A screen's card picture: its newest revision, else the picture in the app now. */
export function screenThumbnail(
  screen: Pick<DesignScreen, "latestRevision" | "live" | "current">,
): { url: string; attachmentId: string } | null {
  if (screen.latestRevision) return { url: screen.latestRevision.url, attachmentId: screen.latestRevision.attachmentId };
  if (screen.live) return { url: screen.live.url, attachmentId: screen.live.attachmentId };
  if (screen.current) return { url: screen.current.url, attachmentId: screen.current.attachmentId };
  return null;
}

/** The areas of a product's screens, in their order, each once. */
export function screenAreas(screens: readonly Pick<DesignScreen, "area">[]): string[] {
  const seen: string[] = [];
  for (const screen of screens) if (!seen.includes(screen.area)) seen.push(screen.area);
  return seen;
}

/** What the designer is doing on the open proposal's task, from its live runs. */
export type AgentRunStateKind = "running" | "queued" | "idle";

export function agentRunState(runs: readonly { status: string }[] | null | undefined): AgentRunStateKind {
  if (!runs || runs.length === 0) return "idle";
  if (runs.some((run) => run.status === "running")) return "running";
  if (runs.some((run) => run.status === "queued" || run.status === "scheduled_retry")) return "queued";
  return "idle";
}

/**
 * Codes of the task and read checks the design routes reuse, which a person
 * can meet on the designs page: an open proposal hidden from them or one they
 * may not comment on, the company-wide read boundary, and a screen that is gone.
 */
export const DESIGN_PAGE_EXTRA_CODES = ["issue_write_denied", "task_list_access_denied", "not_found"] as const;
export type DesignPageErrorCode = DesignErrorCode | (typeof DESIGN_PAGE_EXTRA_CODES)[number];

const KNOWN_CODES = new Set<string>([...DESIGN_ERROR_CODES, ...DESIGN_PAGE_EXTRA_CODES]);

/**
 * The i18n key and values of a failed design request: the server's stable
 * code when it is one of the design codes (or a task check the page meets),
 * else a generic line with the server's text. `rolesHint` says the roles
 * dialog fixes it.
 */
export function designErrorText(error: unknown): {
  key: string;
  values: Record<string, string>;
  code: DesignPageErrorCode | null;
  rolesHint: boolean;
} {
  if (error instanceof ApiError) {
    const body = (error.body ?? null) as { code?: unknown } | null;
    const code = typeof body?.code === "string" && KNOWN_CODES.has(body.code) ? (body.code as DesignPageErrorCode) : null;
    if (code) {
      return { key: `designs.errors.${code}`, values: {}, code, rolesHint: code === "design_roles_missing" };
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return { key: "designs.errors.generic", values: { message }, code: null, rolesHint: false };
}

/** Owners and admins of the company (and the local board) set a product's roles. */
export function canManageDesignRoles(
  viewer:
    | {
      isInstanceAdmin?: boolean;
      source?: string;
      memberships?: Array<{ companyId: string; membershipRole: string | null; status: string }>;
    }
    | null
    | undefined,
  companyId: string,
): boolean {
  if (!viewer) return false;
  if (viewer.isInstanceAdmin || viewer.source === "local_implicit") return true;
  const membership = viewer.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  return membership?.membershipRole === "owner" || membership?.membershipRole === "admin";
}

/** Only web links open from here (a stored link could name another scheme). */
export function webLink(value: string | null | undefined): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}
