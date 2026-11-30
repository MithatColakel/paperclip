/**
 * Fork: release labels, release notes and what a blocked task waits for.
 * Row shapes of the tables added by migration 0387; services and validators
 * build on these. Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md
 * §7.10 and §7.11.
 */
import { z } from "zod";
import type {
  ReleasePlatform,
  RoadmapItemStatus,
} from "./departments.js";

/**
 * A release is mirrored into an issue label ("Securezone iOS 5.0.9",
 * `roadmap_items.issue_label_id`). Upstream accepts label names of at most 48
 * characters (`createIssueLabelSchema`), and names are unique per company.
 */
export const RELEASE_LABEL_NAME_MAX = 48;

/** `internal`: what changed, for whom, task links, known risks. `store`: the store's "What's New" text. */
export const RELEASE_NOTE_KINDS = ["internal", "store"] as const;
export type ReleaseNoteKind = (typeof RELEASE_NOTE_KINDS)[number];

export const RELEASE_NOTE_STATUSES = ["draft", "approved"] as const;
export type ReleaseNoteStatus = (typeof RELEASE_NOTE_STATUSES)[number];

/** The internal note has no language; a store note carries the store language code ('tr', 'en-US', 'ar'). */
export const RELEASE_NOTE_INTERNAL_LOCALE = "";

/**
 * A store note's language code in canonical case: language, optional script,
 * optional region ('tr', 'en-US', 'zh-Hans', 'es-419'). The database refuses
 * any other form (`roadmap_release_notes_locale_check`, which also keeps the
 * internal note at locale ''), so 'en-us' never becomes a second English row.
 */
export const RELEASE_NOTE_STORE_LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/;

/** A row of `roadmap_release_notes`; one per release, kind and locale. */
export interface RoadmapReleaseNote {
  id: string;
  companyId: string;
  roadmapItemId: string;
  kind: ReleaseNoteKind;
  locale: string;
  body: string;
  status: ReleaseNoteStatus;
  generatedAt: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  createdByUserId: string | null;
  createdByAgentId: string | null;
  updatedByUserId: string | null;
  updatedByAgentId: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * What a blocked task waits for. Waiting for its own release is never one of
 * these: a task that is in a release candidate and passed QA is `done`.
 */
export const ISSUE_WAIT_KINDS = ["task", "person", "device", "date", "other"] as const;
export type IssueWaitKind = (typeof ISSUE_WAIT_KINDS)[number];

/**
 * A row of `issue_wait_reasons`; at most one per task. For `task` waits the
 * blocking tasks stay in upstream's `issue_relations` "blocks" edges.
 */
export interface IssueWaitReason {
  id: string;
  companyId: string;
  issueId: string;
  kind: IssueWaitKind;
  /** What the task waits for, in one plain sentence; never blank. */
  note: string;
  /** When the wait ends; required for `date` waits. */
  untilAt: string | null;
  /** `person` waits: the board user the task waits for, when the person is one (else the note names them). */
  waitingOnUserId: string | null;
  createdByUserId: string | null;
  createdByAgentId: string | null;
  updatedByUserId: string | null;
  updatedByAgentId: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Release notes (plan §7.11 item 4)
// ---------------------------------------------------------------------------

/**
 * App Store Connect accepts up to 4000 characters of "What's New" text per
 * language; Google Play accepts 500 per language, so Android releases use the
 * smaller limit. Characters are counted as the stores count them (Unicode
 * code points, see `releaseNoteLength`).
 */
export const RELEASE_NOTE_STORE_BODY_MAX = 4000;
export const RELEASE_NOTE_GOOGLE_PLAY_BODY_MAX = 500;
/** The internal note lists every task of the release; long, but bounded. */
export const RELEASE_NOTE_INTERNAL_BODY_MAX = 50_000;

/** The most characters a store note of a release on this platform may hold. */
export function releaseNoteStoreBodyMax(platform: string | null | undefined): number {
  return platform === "android" ? RELEASE_NOTE_GOOGLE_PLAY_BODY_MAX : RELEASE_NOTE_STORE_BODY_MAX;
}

/** Characters as the stores count them: code points, so an emoji or an Arabic letter is one. */
export function releaseNoteLength(text: string): number {
  return Array.from(text).length;
}

/**
 * Common App Store Connect languages, offered first when a store language is
 * added; any other valid code (RELEASE_NOTE_STORE_LOCALE_PATTERN) may be typed.
 */
export const COMMON_STORE_LOCALES = [
  "tr",
  "en-US",
  "en-GB",
  "ar-SA",
  "de-DE",
  "fr-FR",
  "es-ES",
  "es-MX",
  "it",
  "nl-NL",
  "pt-BR",
  "pt-PT",
  "ru",
  "uk",
  "pl",
  "ja",
  "ko",
  "zh-Hans",
  "zh-Hant",
  "id",
  "th",
  "vi",
  "he",
  "hi",
  "sv",
  "da",
  "no",
  "fi",
  "cs",
  "el",
  "hu",
  "ro",
  "sk",
  "hr",
  "ca",
  "ms",
  "fr-CA",
  "en-AU",
  "en-CA",
] as const;

const RTL_LANGUAGES = new Set(["ar", "he", "fa", "ur"]);

/** Store languages written right to left (Arabic, Hebrew, Persian, Urdu). */
export function isRtlStoreLocale(locale: string): boolean {
  return RTL_LANGUAGES.has(locale.split("-")[0]!.toLowerCase());
}

/**
 * A typed store language code in the canonical case the database accepts
 * ('EN_us' → 'en-US', 'zh-hans' → 'zh-Hans', 'TR' → 'tr'), or null when it is
 * not a language code at all.
 */
export function normalizeStoreLocale(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const parts = value.trim().replace(/_/g, "-").split("-");
  if (parts.length === 0 || parts.length > 3 || parts.some((part) => part.length === 0)) return null;
  const [language, ...rest] = parts;
  const out = [language!.toLowerCase()];
  for (const part of rest) {
    if (/^[A-Za-z]{4}$/.test(part)) out.push(part[0]!.toUpperCase() + part.slice(1).toLowerCase());
    else if (/^[A-Za-z]{2}$/.test(part)) out.push(part.toUpperCase());
    else if (/^\d{3}$/.test(part)) out.push(part);
    else return null;
  }
  const locale = out.join("-");
  return RELEASE_NOTE_STORE_LOCALE_PATTERN.test(locale) ? locale : null;
}

/**
 * Stable codes of release-note and checklist-step errors. The server's message
 * stays Turkish; the UI shows the code's text in the viewer's language, using
 * the `params` sent next to it.
 */
export const RELEASE_NOTE_ERROR_CODES = [
  "not_found",
  "release_note_access_denied",
  "release_note_not_release",
  "release_note_locale_invalid",
  "release_note_empty",
  "release_note_too_long",
  "release_note_overwrite_required",
  "release_note_changed",
  "release_note_not_found",
  "release_note_approve_requires_person",
  "release_note_approve_forbidden",
  "release_note_remove_requires_person",
  // Fork (release-work), 2026-11-30: a web, backend, server or panel release has no store text.
  "release_note_no_store",
  "checklist_step_not_found",
] as const;
export type ReleaseNoteErrorCode = (typeof RELEASE_NOTE_ERROR_CODES)[number];

/** A person named on a note or allowed to approve it. */
export interface ReleaseNotePerson {
  userId: string;
  name: string | null;
}

/** A note as the release page shows it: the row plus names and its length limit. */
export interface ReleaseNoteView extends RoadmapReleaseNote {
  /** Who last changed the text: a person's or an agent's name. */
  updatedByName: string | null;
  approvedByName: string | null;
  /** Characters, counted as the store counts them. */
  length: number;
  /** The most characters this note may hold. */
  maxLength: number;
}

/** `GET /api/roadmap-items/:id/release-notes`: every note of a release. */
export interface RoadmapReleaseNotesResponse {
  roadmapItemId: string;
  companyId: string;
  /** "Securezone iOS 5.0.9": product, platform and version. */
  versionLabel: string;
  platform: ReleasePlatform | null;
  /** The internal note (locale ''), or null before anyone wrote or drafted it. */
  internal: ReleaseNoteView | null;
  /** One "What's New" text per store language, ordered by language code. */
  store: ReleaseNoteView[];
  storeApproval: { approved: number; total: number };
  /** The most characters a store note of this release may hold (Google Play: 500). */
  storeBodyMax: number;
  /** Whether the viewer may approve store notes: a decider of the release's room or a company owner. */
  canApprove: boolean;
  /** Who approves: the deciders of the release's room; the company owners always can. */
  approvers: { room: { id: string; name: string } | null; deciders: ReleaseNotePerson[]; owners: ReleaseNotePerson[] };
}

/** Answer of every release-note change: the note that changed (null after a delete) and all notes after it. */
export interface ReleaseNoteMutationResponse {
  note: ReleaseNoteView | null;
  notes: RoadmapReleaseNotesResponse;
}

const expectedUpdatedAtSchema = z.string().datetime().nullable().optional();

/**
 * `expectedUpdatedAt`: the note's `updatedAt` the writer last saw, or null for
 * "there is no note yet". When it no longer matches, the change is refused with
 * 409 `release_note_changed`, so nobody overwrites or approves text they never saw.
 */
export const updateInternalReleaseNoteSchema = z
  .object({ body: z.string().max(RELEASE_NOTE_INTERNAL_BODY_MAX), expectedUpdatedAt: expectedUpdatedAtSchema })
  .strict();
export type UpdateInternalReleaseNote = z.infer<typeof updateInternalReleaseNoteSchema>;

/** A request without a JSON body means "no options" (an agent may POST with no body at all). */
const emptyBodyAsObject = (value: unknown) => value ?? {};

/**
 * Rebuilds the internal note from the tasks' summaries; `overwrite` replaces a
 * note someone already wrote, and `expectedUpdatedAt` limits that to the
 * version the person saw.
 */
export const generateInternalReleaseNoteSchema = z.preprocess(
  emptyBodyAsObject,
  z.object({ overwrite: z.boolean().optional(), expectedUpdatedAt: expectedUpdatedAtSchema }).strict(),
);
export type GenerateInternalReleaseNote = z.infer<typeof generateInternalReleaseNoteSchema>;

/** The store limit depends on the platform, so the service checks the exact length. */
export const upsertStoreReleaseNoteSchema = z
  .object({ body: z.string().max(RELEASE_NOTE_STORE_BODY_MAX * 4), expectedUpdatedAt: expectedUpdatedAtSchema })
  .strict();
export type UpsertStoreReleaseNote = z.infer<typeof upsertStoreReleaseNoteSchema>;

export const approveReleaseNoteSchema = z.preprocess(
  emptyBodyAsObject,
  z.object({ expectedUpdatedAt: z.string().datetime().optional() }).strict(),
);
export type ApproveReleaseNote = z.infer<typeof approveReleaseNoteSchema>;

// ---------------------------------------------------------------------------
// Checklist steps
// ---------------------------------------------------------------------------

/**
 * Checklist owners are stored as role keys, never as a person or a language's
 * word, so every company and language reads them. Rows written before this
 * stored the Turkish names; `normalizeChecklistOwner` maps them on read.
 */
export const CHECKLIST_OWNER_ROLES = ["company_owner", "deciders", "agents"] as const;
export type ChecklistOwnerRole = (typeof CHECKLIST_OWNER_ROLES)[number];

const LEGACY_CHECKLIST_OWNERS: Record<string, ChecklistOwnerRole> = {
  "şirket sahibi": "company_owner",
  "karar verenler": "deciders",
  ajanlar: "agents",
};

/** A stored owner as a role key when it names a role (old Turkish names too); other text stays as written. */
export function normalizeChecklistOwner(owner: string | null | undefined): string | null {
  if (typeof owner !== "string") return null;
  const trimmed = owner.trim();
  if (!trimmed) return null;
  if ((CHECKLIST_OWNER_ROLES as readonly string[]).includes(trimmed)) return trimmed;
  return LEGACY_CHECKLIST_OWNERS[trimmed.toLocaleLowerCase("tr")] ?? trimmed;
}

/** `PATCH /api/roadmap-items/:id/checklist/:stepKey`: ticks one step without rewriting the others. */
export const setRoadmapChecklistStepSchema = z
  .object({ done: z.boolean(), note: z.string().trim().max(500).nullable().optional() })
  .strict();
export type SetRoadmapChecklistStep = z.infer<typeof setRoadmapChecklistStepSchema>;

// ---------------------------------------------------------------------------
// Version history (plan §7.11 item 5)
// ---------------------------------------------------------------------------

export interface VersionHistoryStoreNote {
  locale: string;
  body: string;
  status: ReleaseNoteStatus;
  approvedAt: string | null;
}

/** A released version of a product with its notes. */
export interface VersionHistoryRelease {
  id: string;
  title: string;
  label: string | null;
  /** "Securezone iOS 5.0.9" */
  versionLabel: string;
  platform: ReleasePlatform | null;
  status: RoadmapItemStatus;
  /** When the release went out (the release's completion time). */
  releasedAt: string | null;
  targetDate: string | null;
  summary: string | null;
  issueCount: number;
  internalNote: { body: string; updatedAt: string } | null;
  storeNotes: VersionHistoryStoreNote[];
}

/** A release of the product that is not out yet. */
export interface VersionHistoryUpcoming {
  id: string;
  title: string;
  label: string | null;
  versionLabel: string;
  platform: ReleasePlatform | null;
  status: RoadmapItemStatus;
  targetDate: string | null;
  issueCounts: { total: number; done: number; open: number };
}

/** `GET /api/projects/:id/version-history`: a product's released versions, newest first, and what comes next. */
export interface ProductVersionHistoryResponse {
  companyId: string;
  project: {
    id: string;
    name: string;
    department: { id: string; key: string; name: string; color: string | null } | null;
  };
  released: VersionHistoryRelease[];
  /** Released versions in all (the list holds the newest ones). */
  releasedTotal: number;
  upcoming: VersionHistoryUpcoming[];
  /** Open releases in all (the list holds the next few). */
  upcomingTotal: number;
}

/** How many released versions and open releases the version history returns. */
export const VERSION_HISTORY_LIMITS = { released: 50, upcoming: 5 } as const;
