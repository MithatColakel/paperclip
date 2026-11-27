/**
 * Pure helpers of the release-notes tab and the version history (fork):
 * language names, the "add a language" list, linking task identifiers inside a
 * note, error codes and the store-page step of the checklist.
 */
import {
  COMMON_STORE_LOCALES,
  RELEASE_NOTE_ERROR_CODES,
  isRtlStoreLocale,
  normalizeStoreLocale,
  releaseNoteLength,
  type ReleaseNoteErrorCode,
  type RoadmapReleaseNotesResponse,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";

/** The checklist step whose text and approval the release notes feed ("Mağaza sayfası ve yenilikler metni"). */
export const STORE_PAGE_STEP_KEY = "store_page";

/** "Türkçe (tr)", "Amerikan İngilizcesi (en-US)"; the code alone when the browser has no name for it. */
export function storeLocaleName(locale: string, viewerLocale: string): string {
  try {
    const names = new Intl.DisplayNames([viewerLocale], { type: "language", fallback: "none" });
    const name = names.of(locale);
    return name && name !== locale ? `${name} (${locale})` : locale;
  } catch {
    return locale;
  }
}

/** The short tag on a language button ("TR", "EN-US"). */
export function storeLocaleTag(locale: string): string {
  return locale.toUpperCase();
}

/** Direction of a store text: Arabic, Hebrew, Persian and Urdu are written right to left. */
export function storeLocaleDir(locale: string): "rtl" | "ltr" {
  return isRtlStoreLocale(locale) ? "rtl" : "ltr";
}

const COMMON_ORDER = new Map<string, number>(COMMON_STORE_LOCALES.map((locale, index) => [locale, index]));

/** Store languages in a steady order: the common languages first (Turkish, English…), then the rest A–Z. */
export function orderStoreLocales(locales: readonly string[]): string[] {
  return [...locales].sort((a, b) => {
    const ai = COMMON_ORDER.get(a) ?? Number.POSITIVE_INFINITY;
    const bi = COMMON_ORDER.get(b) ?? Number.POSITIVE_INFINITY;
    return ai === bi ? a.localeCompare(b) : ai - bi;
  });
}

/**
 * The store language shown first: the viewer's own language when there is a
 * text in it ("en-US" for an English viewer), else Turkish, else the first one.
 */
export function defaultStoreLocale(locales: readonly string[], viewerLanguage: string): string | null {
  if (locales.length === 0) return null;
  const language = viewerLanguage.split("-")[0]!.toLowerCase();
  const own =
    locales.find((locale) => locale.toLowerCase() === viewerLanguage.toLowerCase()) ??
    locales.find((locale) => locale.split("-")[0]!.toLowerCase() === language);
  return own ?? locales.find((locale) => locale === "tr") ?? locales[0]!;
}

/** The common store languages that do not have a text yet, in the shared order. */
export function addableStoreLocales(existing: readonly string[]): string[] {
  const taken = new Set(existing);
  return COMMON_STORE_LOCALES.filter((locale) => !taken.has(locale));
}

export type NewLocaleCheck = { ok: true; locale: string } | { ok: false; reason: "invalid" | "exists" };

/** A typed or picked language code, in the one form the server stores, or why it cannot be added. */
export function checkNewStoreLocale(value: string, existing: readonly string[]): NewLocaleCheck {
  const locale = normalizeStoreLocale(value);
  if (!locale) return { ok: false, reason: "invalid" };
  if (existing.includes(locale)) return { ok: false, reason: "exists" };
  return { ok: true, locale };
}

/** Characters left, counted as the stores count them; negative when the text is too long. */
export function charactersLeft(text: string, max: number): number {
  return max - releaseNoteLength(text);
}

export interface NoteSegment {
  text: string;
  /** The linked task's identifier when this piece names one of the plan's tasks. */
  identifier?: string;
}

const IDENTIFIER_RE = /\b[A-Z][A-Z0-9]{0,9}-\d+\b/g;

/** Which identifiers in a note are tasks to link: a known set, or a test (the company's prefix). */
export type LinkableIdentifiers = ReadonlySet<string> | ((identifier: string) => boolean);

/**
 * Splits a note into plain text and the identifiers of tasks it names
 * ("… (SZ-12)"), so those can be shown as links. Only identifiers that are
 * tasks (`linkable`) are linked; anything else stays plain text.
 */
export function noteSegments(body: string, linkable: LinkableIdentifiers): NoteSegment[] {
  const isTask = typeof linkable === "function" ? linkable : (identifier: string) => linkable.has(identifier);
  const segments: NoteSegment[] = [];
  let last = 0;
  for (const match of body.matchAll(IDENTIFIER_RE)) {
    const index = match.index ?? 0;
    if (!isTask(match[0])) continue;
    if (index > last) segments.push({ text: body.slice(last, index) });
    segments.push({ text: match[0], identifier: match[0] });
    last = index + match[0].length;
  }
  if (last < body.length) segments.push({ text: body.slice(last) });
  return segments;
}

/** Identifiers of the company's own tasks ("TES-12" for prefix "TES"). */
export function companyIdentifierTest(issuePrefix: string | null | undefined): (identifier: string) => boolean {
  const prefix = issuePrefix?.trim().toUpperCase();
  return (identifier) => Boolean(prefix) && identifier.startsWith(`${prefix}-`);
}

/**
 * The version of a note an editor started from: its `updatedAt` (null when
 * there was no text yet). A save names this version, never the newest one in
 * the cache, so a change someone else made meanwhile is never overwritten
 * without the person seeing it.
 */
export interface NoteEditBase {
  updatedAt: string | null;
}

export function noteEditBase(note: { updatedAt: string } | null | undefined): NoteEditBase {
  return { updatedAt: note?.updatedAt ?? null };
}

/** Whether the server's note moved on (changed, created or removed) since editing started. */
export function noteChangedSince(base: NoteEditBase | null, current: { updatedAt: string } | null | undefined): boolean {
  if (!base) return false;
  return (current?.updatedAt ?? null) !== base.updatedAt;
}

/** The release's store-language approval for the checklist ("2/3 dil onaylı"), or null before notes load. */
export function storeApprovalOf(notes: RoadmapReleaseNotesResponse | undefined): { approved: number; total: number } | null {
  return notes ? notes.storeApproval : null;
}

const KNOWN_CODES = new Set<string>(RELEASE_NOTE_ERROR_CODES);

/**
 * The stable code (and its params) of a release-note or checklist error, so
 * the screen can say it in the viewer's language; null for other errors.
 */
export function releaseErrorCode(error: unknown): { code: ReleaseNoteErrorCode; params: Record<string, unknown> } | null {
  if (!(error instanceof ApiError)) return null;
  const body = (error.body ?? null) as { code?: unknown; details?: { params?: unknown } } | null;
  const code = typeof body?.code === "string" ? body.code : null;
  if (!code || !KNOWN_CODES.has(code)) return null;
  const params = body?.details?.params;
  return {
    code: code as ReleaseNoteErrorCode,
    params: params && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : {},
  };
}

/** Text after "Düzeltme: " is cut so the whole task title stays within the issue title limit. */
export const ISSUE_TITLE_MAX = 240;
/** A task's summary inside a plan is one or two sentences (setIssueRoadmapItemSchema). */
export const PLAN_SUMMARY_MAX = 400;

export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}
