/**
 * Fork (release-work): the version label every task of a release carries, and
 * what a blocked task waits for. Plan:
 * doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md §7.10 and §7.11.
 *
 * - A release reads like the app's own version number: "<product> <platform>
 *   <version>" ("Securezone iOS 5.0.9", "SecureField macOS 7.7", "VPN-Node
 *   3.1.8"). Each release is mirrored into one upstream issue label with that
 *   name; the roadmap link stays the source.
 * - A task waiting for its own release is `done`, never `blocked`. `blocked`
 *   is for a real wait (another task, a person, a device or a date) and says
 *   what it waits for.
 */
import { z } from "zod";
import type { ReleasePlatform, ReleaseStatus } from "./departments.js";
import { ISSUE_WAIT_KINDS, RELEASE_LABEL_NAME_MAX, type IssueWaitKind } from "./releases.js";

// ---------------------------------------------------------------------------
// Version label
// ---------------------------------------------------------------------------

/**
 * The platform word of a release label. `null` leaves it out: a server,
 * backend, panel or other release is named by its product alone ("VPN-Node
 * 3.1.8", "Control Center F8").
 */
export const RELEASE_PLATFORM_TOKENS: Record<ReleasePlatform, string | null> = {
  ios: "iOS",
  macos: "macOS",
  android: "Android",
  web: "Web",
  backend: null,
  server: null,
  panel: null,
  other: null,
};

/** Words that already name the platform in a product name ("SecureField Mac" needs no "macOS"). */
const PLATFORM_ALIASES: Partial<Record<ReleasePlatform, readonly string[]>> = {
  ios: ["ios", "iphone", "ipad"],
  macos: ["macos", "mac", "osx", "os x"],
  android: ["android"],
  web: ["web"],
};

/** Label colour when the release's room has no `#rrggbb` colour. */
export const RELEASE_LABEL_DEFAULT_COLOR = "#64748b";

export interface ReleaseLabelInput {
  /** The product (the release's project name). */
  productName?: string | null;
  /** `metadata.platform` of the release (see RELEASE_PLATFORMS). */
  platform?: string | null;
  /** The version label of the release ("5.0.9", "5.0.8 (3)", "F8"). */
  version?: string | null;
  /** The release title, used when the release has no version label. */
  title?: string | null;
}

function squash(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWord(text: string, word: string): boolean {
  if (!text || !word) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

function sameWord(a: string, b: string): boolean {
  return a.toLocaleLowerCase("tr") === b.toLocaleLowerCase("tr");
}

/** Whether the product name already says the platform. */
export function productNamesPlatform(productName: string | null | undefined, platform: string | null | undefined): boolean {
  const aliases = platform ? PLATFORM_ALIASES[platform as ReleasePlatform] : undefined;
  const name = squash(productName);
  return Boolean(aliases && name && aliases.some((alias) => containsWord(name, alias)));
}

/** "Örnek mobil 2.4 (1)" under "Örnek mobil uygulama" → "2.4 (1)"; the whole title when nothing is shared. */
function dropSharedLeadingWords(title: string, prefix: string): string {
  const titleWords = title.split(" ");
  const prefixWords = prefix.split(" ").filter(Boolean);
  let shared = 0;
  while (shared < titleWords.length && shared < prefixWords.length && sameWord(titleWords[shared]!, prefixWords[shared]!)) {
    shared += 1;
  }
  const rest = titleWords.slice(shared).join(" ").trim();
  return rest || title;
}

function startsWithWords(text: string, prefix: string): boolean {
  const textWords = text.split(" ");
  const prefixWords = prefix.split(" ").filter(Boolean);
  if (prefixWords.length === 0 || prefixWords.length > textWords.length) return false;
  return prefixWords.every((word, index) => sameWord(word, textWords[index]!));
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max <= 1) return value.slice(0, Math.max(0, max));
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The version label of a release: "<product> <platform> <version>". The
 * platform word is left out when the product name already says it and for
 * server, backend, panel and other releases. Long names are shortened from the
 * product so the version always stays readable, within `maxLength` (the label
 * name limit, 48).
 */
export function formatReleaseLabel(input: ReleaseLabelInput, maxLength: number = RELEASE_LABEL_NAME_MAX): string {
  const product = squash(input.productName);
  const token = input.platform ? RELEASE_PLATFORM_TOKENS[input.platform as ReleasePlatform] ?? null : null;
  const showToken = Boolean(token) && !productNamesPlatform(product, input.platform);
  const prefix = [product, showToken ? token : null].filter(Boolean).join(" ");

  let version = squash(input.version);
  if (!version) {
    const title = squash(input.title);
    version = title ? (prefix ? dropSharedLeadingWords(title, prefix) : title) : "";
  }
  // A version text that already starts with the product is complete as written.
  if (product && version && startsWithWords(version, product)) return truncate(version, maxLength);
  if (!prefix) return truncate(version || "?", maxLength);
  if (!version) return truncate(prefix, maxLength);

  const full = `${prefix} ${version}`;
  if (full.length <= maxLength) return full;
  const room = maxLength - version.length - 1;
  // Shorten the product, keep the version; a version too long for that is cut itself.
  return room >= 4 ? `${truncate(prefix, room)} ${version}` : truncate(full, maxLength);
}

/** The label name with a number when another release already uses the name: "Securezone iOS 5.0.9 (2)". */
export function withReleaseLabelSuffix(name: string, n: number, maxLength: number = RELEASE_LABEL_NAME_MAX): string {
  const suffix = ` (${n})`;
  return `${truncate(name, maxLength - suffix.length)}${suffix}`;
}

/** The label colour: the release room's colour when it is `#rrggbb`, else slate. */
export function releaseLabelColor(roomColor: string | null | undefined): string {
  const color = typeof roomColor === "string" ? roomColor.trim() : "";
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : RELEASE_LABEL_DEFAULT_COLOR;
}

// ---------------------------------------------------------------------------
// What a blocked task waits for
// ---------------------------------------------------------------------------

export const ISSUE_WAIT_NOTE_MAX = 500;

/**
 * `waitReason` on `PATCH /api/issues/:id` (with `status: "blocked"`) and the
 * body of `PUT /api/issues/:id/wait-reason`. `task` waits name the blocking
 * tasks in `blockedByIssueIds`; a `date` wait says when it ends.
 */
export const issueWaitReasonInputSchema = z
  .object({
    kind: z.enum(ISSUE_WAIT_KINDS),
    /** What the task waits for, in one plain sentence. */
    note: z.string().trim().min(1).max(ISSUE_WAIT_NOTE_MAX),
    untilAt: z.string().datetime({ offset: true }).nullable().optional(),
    /** `person` waits: the board user, when the person is one (otherwise the note names them). */
    waitingOnUserId: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === "date" && !value.untilAt) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["untilAt"], message: "A date wait needs untilAt" });
    }
  });
export type IssueWaitReasonInput = z.infer<typeof issueWaitReasonInputSchema>;

/**
 * Fork field accepted by the issue update route (`updateIssueRouteSchema`):
 * what the task waits for when it is set to `blocked` in the same request.
 */
export const releaseWorkIssueUpdateFields = {
  waitReason: issueWaitReasonInputSchema.optional(),
} as const;

/** Stable codes of the release-work refusals; the stored text is Turkish. */
export const RELEASE_WORK_ERROR_CODES = [
  /** The task waits for a task of its own release: it is done, not blocked. */
  "release_wait_is_not_blocked",
  /** `blocked` without a blocker, a pending question, an unblock owner or a wait reason. */
  "blocked_needs_wait",
  /** `waitReason` on a task that is not (or will not be) blocked. */
  "wait_reason_requires_blocked",
  /** A `task` wait without a blocking task. */
  "wait_reason_needs_blocker",
  /** Clearing the only thing that explains a blocked task. */
  "wait_reason_still_needed",
  /** `waitingOnUserId` is not an active member of the company. */
  "wait_person_not_member",
] as const;
export type ReleaseWorkErrorCode = (typeof RELEASE_WORK_ERROR_CODES)[number];

// ---------------------------------------------------------------------------
// Release tag on tasks (GET /api/companies/:companyId/issue-release-tags)
// ---------------------------------------------------------------------------

/** At most this many task ids per tag request. */
export const ISSUE_RELEASE_TAGS_MAX_IDS = 200;

/**
 * The release a task was in before its current one (plan §7.11 item 2: the
 * move shows on the task, "5.0.8 → 5.0.9"). Read from the newest
 * `issue.release_changed` entry that took the task out of another release.
 */
export interface IssueReleaseMove {
  /** The earlier release, when it still exists. */
  releaseId: string | null;
  /** Its version label at the time of the move ("Securezone iOS 5.0.8"). */
  label: string;
  /** When the task left it (ISO). */
  at: string;
}

export interface IssueReleaseTagRelease {
  id: string;
  /** The version label ("Securezone iOS 5.0.9"), as the mirrored task label shows it. */
  label: string;
  /** The release's own version text ("5.0.9"), when it has one. */
  version: string | null;
  status: ReleaseStatus;
  projectId: string | null;
  archived: boolean;
  /** The release the task moved here from; null when it was never in another one. */
  movedFrom?: IssueReleaseMove | null;
}

export interface IssueWaitBlocker {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
}

export interface IssueWaitReasonView {
  kind: IssueWaitKind;
  note: string;
  untilAt: string | null;
  waitingOnUserId: string | null;
  waitingOnUserName: string | null;
  updatedAt: string;
}

/** What a blocked task waits for; only blocked tasks have one. */
export interface IssueWaitSummary {
  reason: IssueWaitReasonView | null;
  /** Unfinished tasks that block it and that the viewer may read. */
  blockers: IssueWaitBlocker[];
  /** Unfinished blockers the viewer may not read. */
  hiddenBlockerCount: number;
  /** A pending question or approval on the task (a person's answer). */
  pendingDecision: boolean;
}

export interface IssueReleaseTag {
  issueId: string;
  release: IssueReleaseTagRelease | null;
  wait: IssueWaitSummary | null;
}

export interface IssueReleaseTagsResponse {
  companyId: string;
  tags: IssueReleaseTag[];
}

// ---------------------------------------------------------------------------
// Label sync (POST /api/companies/:companyId/release-labels/sync)
// ---------------------------------------------------------------------------

export interface ReleaseLabelSyncItemResult {
  roadmapItemId: string;
  label: string;
  labelId: string | null;
  labelCreated: boolean;
  labelRenamed: boolean;
  /** Identifiers of tasks that got the label. */
  added: string[];
  /** Identifiers of tasks the label was taken from (not in the release). */
  removed: string[];
  error?: string;
}

export interface ReleaseLabelSyncResult {
  companyId: string;
  releases: ReleaseLabelSyncItemResult[];
  added: number;
  removed: number;
}
