/**
 * Fork (decision detail, UI tour B4 and B7): pure helpers of the decision
 * detail page — query keys, path checks, outcome words and colours, the
 * question a decision is named by, which versions its pictures start with,
 * and the "leave this type to the room" suggestion with its rule draft and
 * its remembered "Şimdi değil".
 */
import {
  DECISION_SUBJECT_KINDS,
  decisionClosedWithoutAnswer,
  decisionDelegationExcluded,
  decisionDelegationTexts,
  type DecisionDelegationHint,
  type DecisionDetail,
  type DecisionRouteOutcome,
  type DecisionSubjectKind,
  type DesignRevision,
} from "@paperclipai/shared";
import { DECISION_OUTCOME_LABEL_KEYS, DECISION_OUTCOME_TONES } from "../../DecisionCenterCard";
import { compareDefaults, picturedRevisions } from "../../designs/design-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Query keys of the detail page. Under `["departments", companyId]`, so an
 * answer given on the card (it refreshes `["departments"]`) or a room change
 * refreshes the open detail too.
 */
export const decisionDetailKeys = {
  detail: (companyId: string, subjectKind: string, subjectId: string) =>
    ["departments", companyId, "decision-detail", subjectKind, subjectId] as const,
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page's `:subjectKind/:subjectId` name a decision the server can look up; anything else is "not found". */
export function isDecisionPath(subjectKind: string | undefined, subjectId: string | undefined): subjectKind is DecisionSubjectKind {
  return (
    (DECISION_SUBJECT_KINDS as readonly string[]).includes(subjectKind ?? "")
    && UUID_PATTERN.test(subjectId ?? "")
  );
}

/** The page of one decision (company prefix added by the router). */
export function decisionDetailHref(subjectKind: DecisionSubjectKind, subjectId: string): string {
  return `/decision-center/${subjectKind}/${subjectId}`;
}

/** The words for how a decision ended: the card's own words where it has them. */
export function outcomeLabelKey(outcome: DecisionRouteOutcome): string {
  const cardKeys = DECISION_OUTCOME_LABEL_KEYS as Partial<Record<DecisionRouteOutcome, string>>;
  return cardKeys[outcome] ?? `decisionDetail.outcomes.${outcome}`;
}

/** The status hue (an existing CSS variable) an outcome is shown in; the card's own where it has one. */
export function outcomeTone(outcome: DecisionRouteOutcome): string {
  const cardTones = DECISION_OUTCOME_TONES as Partial<Record<DecisionRouteOutcome, string>>;
  if (cardTones[outcome]) return cardTones[outcome]!;
  return outcome === "answered" ? "--status-task-done" : "--status-task-cancelled";
}

/** "Cevaplayan: …" for an answer; "Kapatan: …" for a card that closed without one (withdrawn, replaced, expired). */
export function answeredByKey(outcome: DecisionRouteOutcome): string {
  return decisionClosedWithoutAnswer(outcome) ? "decisionDetail.summary.closedBy" : "decisionDetail.summary.answeredBy";
}

const APPROVAL_TITLE_TYPES = new Set(["approve_ceo_strategy", "budget_override_required", "request_board_approval"]);

/** What the page calls the decision: its question, else a plain title for its kind of approval, else "untitled". */
export function decisionTitle(t: Translate, detail: Pick<DecisionDetail, "question" | "subject">): string {
  if (detail.question?.trim()) return detail.question;
  if (detail.subject.kind === "approval") {
    if (detail.subject.type === "hire_agent") return t("decisionDetail.hireTitle");
    if (APPROVAL_TITLE_TYPES.has(detail.subject.type)) return t(`decisionDetail.approvalTitles.${detail.subject.type}`);
  }
  return t("decisionDetail.untitled");
}

/** A release or campaign by its title, with its version label when the title does not already hold it. */
export function roadmapItemName(item: { title: string; label: string | null }): string {
  const label = item.label?.trim();
  return label && !item.title.includes(label) ? `${item.title} · ${label}` : item.title;
}

/** The fork's shared words for a task status (task-status.ts). */
export { taskStatusKey } from "../../task-status";

/** Day, month and time in the viewer's language; the year only when it is not this year. */
export function formatWhen(iso: string | null | undefined, language: string, now = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const locale = language === "tr" ? "tr-TR" : "en-US";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** A person's or agent's name, or a plain word when the name is not known. */
export function personName(t: Translate, person: { kind: "user" | "agent"; name: string | null } | null | undefined): string {
  if (person?.name?.trim()) return person.name;
  return person?.kind === "agent" ? t("decisionDetail.anAgent") : t("decisionDetail.aPerson");
}

/**
 * The two versions a decision's comparison starts with (keys newest first):
 * the version the decision is about on the right; on the left the version
 * before it when it is the newest, else the newest one (what it became).
 * Without a known decided version: the two newest.
 */
export function decidedCompareDefaults(
  keysNewestFirst: readonly string[],
  decidedKey: string | null | undefined,
): { left: string | null; right: string | null } {
  const index = decidedKey ? keysNewestFirst.indexOf(decidedKey) : -1;
  if (index < 0) return { left: keysNewestFirst[1] ?? null, right: keysNewestFirst[0] ?? null };
  return { left: (index === 0 ? keysNewestFirst[1] : keysNewestFirst[0]) ?? null, right: keysNewestFirst[index]! };
}

/**
 * A design decision's comparison: the picture in the app now on the left and
 * the revision the decision is about on the right. When that revision is the
 * live one, the revision before it takes the left. Without a known decided
 * revision: the screen's own defaults (live against the newest).
 */
export function decidedRevisionDefaults(
  revisions: readonly Pick<DesignRevision, "key" | "kind" | "isLive" | "attachment">[],
  decidedKey: string | null | undefined,
): { left: string | null; right: string | null } {
  const pictured = picturedRevisions(revisions);
  const index = decidedKey ? pictured.findIndex((revision) => revision.key === decidedKey) : -1;
  if (index < 0) return compareDefaults(revisions);
  const live = pictured.find((revision) => revision.isLive) ?? pictured.find((revision) => revision.kind === "baseline") ?? null;
  let left = live?.key ?? null;
  if (!left || left === decidedKey) {
    left = pictured[index + 1]?.key ?? pictured.find((revision) => revision.key !== decidedKey)?.key ?? null;
  }
  return { left, right: pictured[index]!.key };
}

/**
 * B7: the suggestion to show, if any. The server decides it (five approvals
 * in a row, the viewer may write the room's rules, no rule since); this
 * checks the excluded types and topics again (the question, the task and the
 * card's proposal and outcomes), so a money, privacy, access, store, release
 * or device test decision never shows it.
 */
export function delegationSuggestion(
  detail: Pick<DecisionDetail, "delegationHint" | "question" | "origin" | "card">,
): DecisionDelegationHint | null {
  const hint = detail.delegationHint;
  if (!hint) return null;
  const texts = decisionDelegationTexts({ question: detail.question, taskTitle: detail.origin.task?.title, card: detail.card });
  if (decisionDelegationExcluded({ category: hint.category, texts })) return null;
  return hint;
}

/** A decision type's name inside a sentence ("teknik", "technical"). */
export function categoryWord(t: Translate, category: string, language: string): string {
  return t(`categories.${category}`).toLocaleLowerCase(language === "tr" ? "tr-TR" : "en-US");
}

/** B7: the rule draft the viewer edits before saving it to the room. */
export function delegationRuleDraft(t: Translate, hint: Pick<DecisionDelegationHint, "category">, language: string): string {
  return t("decisionDetail.delegation.draft", { category: categoryWord(t, hint.category, language) });
}

/** B7: where this browser remembers a viewer's "Şimdi değil" for one room and type. */
export function delegationDismissalKey(userId: string | null | undefined, hint: Pick<DecisionDelegationHint, "room" | "category">): string {
  return `paperclip.decisionDetail.delegationDismissed.${userId ?? "me"}.${hint.room.id}.${hint.category}`;
}

/**
 * B7: "Şimdi değil" holds for the run of approvals it was said to (it stores
 * that run's newest answer); a new run of approvals, all given after it,
 * offers the suggestion again.
 */
export function isDelegationDismissed(
  dismissedStreakEndsAt: string | null | undefined,
  hint: Pick<DecisionDelegationHint, "streakStartsAt">,
): boolean {
  if (!dismissedStreakEndsAt) return false;
  const dismissed = Date.parse(dismissedStreakEndsAt);
  const starts = Date.parse(hint.streakStartsAt);
  if (!Number.isFinite(dismissed)) return false;
  return !Number.isFinite(starts) || starts <= dismissed;
}

/** Browser storage can be missing or refuse (private windows, blocked site data): a failure just forgets. */
export function readDelegationDismissal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeDelegationDismissal(key: string, streakEndsAt: string): void {
  try {
    window.localStorage.setItem(key, streakEndsAt);
  } catch {
    // Not remembered: the suggestion only comes back on the next visit.
  }
}
