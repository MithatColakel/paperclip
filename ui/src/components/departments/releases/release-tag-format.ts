/**
 * Pure helpers of the release tag and "Bekliyor: …" chips (fork, release-work).
 */
import type { IssueReleaseMove, IssueReleaseTagRelease, IssueWaitSummary, ReleaseStatus } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Status dot colour of a release (existing status variables of the token layer). */
export const RELEASE_STATUS_DOT: Record<ReleaseStatus, string | null> = {
  planned: "var(--status-task-backlog)",
  in_progress: "var(--status-task-in_progress)",
  testing: "var(--status-task-in_review)",
  ready: "var(--status-task-done)",
  in_review: "var(--status-task-todo)",
  released: "var(--status-task-done)",
  cancelled: null,
};

export function releaseLocale(language: string | undefined): string {
  return language === "tr" ? "tr-TR" : "en-US";
}

/** "Securezone iOS 5.0.9 · Testte" */
export function releaseChipText(release: IssueReleaseTagRelease, t: Translate): string {
  return t("releases.tag.releaseWithStatus", { label: release.label, status: t(`releases.status.${release.status}`) });
}

/**
 * The accessible name of the release chip. It starts with the chip's visible
 * text (WCAG 2.5.3): "Sürüm: Securezone iOS 5.0.9 · Testte" on the task page,
 * "Securezone iOS 5.0.9 · Testte" in a row (a phone row shows "5.0.9").
 */
export function releaseChipName(release: IssueReleaseTagRelease, header: boolean, t: Translate): string {
  const status = t(`releases.status.${release.status}`);
  const base = header ? releaseChipText(release, t) : t("releases.tag.rowChip", { label: release.label, status });
  return release.archived ? `${base} · ${t("releases.tag.archived")}` : base;
}

/**
 * Two release names without the leading words they share, so a move reads
 * "5.0.8 → 5.0.9" next to the chip that already says "Securezone iOS".
 * Each side keeps at least one word; names that share nothing stay whole.
 */
export function compactReleaseMove(from: string, to: string): { from: string; to: string } {
  const a = from.split(/\s+/).filter(Boolean);
  const b = to.split(/\s+/).filter(Boolean);
  let shared = 0;
  while (
    shared < a.length - 1 &&
    shared < b.length - 1 &&
    a[shared]!.toLocaleLowerCase("tr") === b[shared]!.toLocaleLowerCase("tr")
  ) {
    shared += 1;
  }
  return shared > 0 ? { from: a.slice(shared).join(" "), to: b.slice(shared).join(" ") } : { from, to };
}

export interface ReleaseMoveText {
  /** "Taşındı: 5.0.8 → 5.0.9 · 26 Kas" */
  text: string;
  /** "Sürüm değişti: Securezone iOS 5.0.8 → Securezone iOS 5.0.9, 26 Kasım 2026" */
  title: string;
}

/** The task's last release move (plan §7.11 item 2: "5.0.8 → 5.0.9" shows on the task). */
export function releaseMoveText(move: IssueReleaseMove, currentLabel: string, t: Translate, locale: string): ReleaseMoveText {
  const short = compactReleaseMove(move.label, currentLabel);
  const at = new Date(move.at);
  if (Number.isNaN(at.getTime())) {
    return {
      text: t("releases.tag.moved", { from: short.from, to: short.to }),
      title: t("releases.tag.moved", { from: move.label, to: currentLabel }),
    };
  }
  return {
    text: t("releases.tag.movedOn", {
      from: short.from,
      to: short.to,
      date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(at),
    }),
    title: t("releases.tag.movedTitle", {
      from: move.label,
      to: currentLabel,
      date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(at),
    }),
  };
}

const MAX_LISTED_BLOCKERS = 2;

export interface WaitText {
  /** Short "what": blocker identifiers, the note, "a decision" or "no reason given". */
  what: string;
  /** The full note, when the short text does not show it. */
  note: string | null;
  source: "reason" | "blockers" | "decision" | "unknown";
}

/**
 * What a blocked task waits for, in a few words: the stated wait (with its
 * end date for date waits), else the unfinished blocking tasks, else a
 * pending decision.
 */
export function waitText(wait: IssueWaitSummary, t: Translate, locale: string): WaitText {
  const blockerNames = wait.blockers.map((blocker) => blocker.identifier ?? blocker.title);
  const reason = wait.reason;
  if (reason && reason.kind !== "task") {
    const until = reason.untilAt
      ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(reason.untilAt))
      : null;
    const what = until ? t("releases.tag.until", { what: reason.note, date: until }) : reason.note;
    return { what, note: null, source: "reason" };
  }
  if (blockerNames.length > 0 || wait.hiddenBlockerCount > 0) {
    const listed = blockerNames.slice(0, MAX_LISTED_BLOCKERS);
    const rest = blockerNames.length - listed.length + wait.hiddenBlockerCount;
    const list = listed.length > 0 ? listed.join(", ") : t("releases.tag.hiddenBlockers", { count: wait.hiddenBlockerCount });
    const what = listed.length > 0 && rest > 0 ? t("releases.tag.moreBlockers", { list, count: rest }) : list;
    return { what, note: reason?.note ?? null, source: "blockers" };
  }
  if (reason) return { what: reason.note, note: null, source: "reason" };
  if (wait.pendingDecision) return { what: t("releases.tag.decision"), note: null, source: "decision" };
  return { what: t("releases.tag.noReason"), note: null, source: "unknown" };
}

/**
 * A release-work refusal of the server (`blocked_needs_wait`,
 * `release_wait_is_not_blocked`, `wait_reason_*`, …) in the viewer's language,
 * or null when the error carries no code with a `releases.errors.*` text.
 */
export function releaseWorkRefusalText(error: unknown, t: Translate): string | null {
  if (!(error instanceof ApiError)) return null;
  const body = error.body as { code?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : null;
  if (!code || code === "generic") return null;
  const key = `releases.errors.${code}`;
  const translated = t(key);
  return translated !== key ? translated : null;
}

/** The server's refusal in the viewer's language (stable code), else its own text. */
export function releaseWorkErrorText(error: unknown, t: Translate): string {
  const refusal = releaseWorkRefusalText(error, t);
  if (refusal) return refusal;
  return t("releases.errors.generic", { message: error instanceof Error ? error.message : String(error) });
}

/** A date input value (YYYY-MM-DD) as the start of that day in the viewer's time zone, ISO. */
export function dateInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** An ISO time as a date input value (YYYY-MM-DD) in the viewer's time zone. */
export function isoToDateInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
