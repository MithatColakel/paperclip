import {
  DECISION_HISTORY_DEFAULT_DAYS,
  decisionFollowUps,
  type DecisionFollowUpState,
  type DecisionHistoryItem,
  type DecisionHistoryOutcome,
} from "@paperclipai/shared";
import { TITLED_APPROVAL_KINDS } from "./decision-card-model";

/**
 * "Verdiğim kararlar" and "Takipte" (fork, UI tour B5): the history tab's
 * window, the words and hues of "Sonra ne oldu", and the follow-up list.
 */

/**
 * Query keys of "Verdiğim kararlar" (`departmentsApi.decisionHistory`). They
 * start with `["departments", companyId]`, so answering a card (which
 * invalidates `["departments"]`) refreshes the history and the Building's
 * follow-up chip too.
 */
export const decisionHistoryKeys = {
  list: (companyId: string, days: number) => ["departments", companyId, "decision-center", "history", days] as const,
};

/** The windows the history tab offers (days); the server takes 1–90. */
export const HISTORY_DAY_OPTIONS = [7, 30, 90] as const;
/** The default window; "Takipte" and the Building chip always use it, whatever the tab's window. */
export const HISTORY_DEFAULT_DAYS = DECISION_HISTORY_DEFAULT_DAYS;
/**
 * How often an open history refreshes. Work moves slowly and a read touches
 * many tasks, so it is not the Decision Center's 60 s; answering a card still
 * refreshes it at once (the keys below).
 */
export const HISTORY_REFETCH_MS = 5 * 60_000;

/** The window in the address (`?tab=history&days=`); anything else is the default. */
export function parseHistoryDays(value: string | null): number {
  const days = Number(value);
  return (HISTORY_DAY_OPTIONS as readonly number[]).includes(days) ? days : HISTORY_DEFAULT_DAYS;
}

/** The address for another window; the default is left out. */
export function writeHistoryDays(current: URLSearchParams, days: number): URLSearchParams {
  const params = new URLSearchParams(current);
  if (days === HISTORY_DEFAULT_DAYS) params.delete("days");
  else params.set("days", String(days));
  return params;
}

/**
 * The status hue (an existing CSS variable) each "Sonra ne oldu" state is shown
 * in. `idle` here is the calm grey of work not expected to move (after a "no");
 * work that should move gets FOLLOW_UP_IDLE_TONE instead.
 */
export const FOLLOW_UP_TONES: Record<DecisionFollowUpState, string> = {
  done: "--status-task-done",
  cancelled: "--status-task-cancelled",
  asked_again: "--status-task-in_review",
  waiting_decision: "--status-task-in_review",
  waiting: "--status-task-backlog",
  idle: "--status-task-backlog",
  started: "--status-task-in_progress",
  not_started: "--status-task-backlog",
  no_task: "--status-task-cancelled",
};

/** The warning (yellow) hue of work that should move and has not for more than a day, whatever its state says. */
export const FOLLOW_UP_IDLE_TONE = "--status-task-todo";

/**
 * The outcomes after which the work is expected to move (approved, "change
 * it", an answer). After a plain "no" or a cancelled question nothing has to
 * happen, so an idle task then gets no warning.
 */
export const FOLLOW_UP_ALARM_OUTCOMES: ReadonlySet<DecisionHistoryOutcome> = new Set<DecisionHistoryOutcome>([
  "approved",
  "changes_requested",
  "answered",
]);

/** "Sonra ne oldu" of one row: the words (an i18n key and its values), the hue and the idle hours to add. */
export interface FollowUpView {
  key: string;
  values: Record<string, string | number>;
  tone: string;
  /** Shown after the words ("· 26 sa") when work that should move has not moved for more than a day. */
  idleHours: number | null;
}

export function followUpView(
  item: Pick<DecisionHistoryItem, "followUp" | "idle" | "idleHours" | "waitReason" | "outcome">,
): FollowUpView {
  const alarm = item.idle && FOLLOW_UP_ALARM_OUTCOMES.has(item.outcome);
  const idleHours = alarm ? item.idleHours : null;
  const tone = alarm ? FOLLOW_UP_IDLE_TONE : FOLLOW_UP_TONES[item.followUp];
  if (item.followUp === "waiting") {
    const reason = item.waitReason?.note?.trim();
    return reason
      ? { key: "decisionCenter.history.followUp.waiting", values: { reason }, tone, idleHours }
      : { key: "decisionCenter.history.followUp.waitingNoReason", values: {}, tone, idleHours };
  }
  return { key: `decisionCenter.history.followUp.${item.followUp}`, values: {}, tone, idleHours };
}

/**
 * The words of a row's link to the open card its work waits on: "Yeni soru"
 * when it was asked after the answer (or the approval itself is asked again),
 * else "Bekleyen karar" (an older card, or one asked in parallel).
 */
export function nextDecisionLabelKey(item: Pick<DecisionHistoryItem, "followUp">): string {
  return item.followUp === "asked_again" ? "decisionCenter.history.nextDecision" : "decisionCenter.history.openDecision";
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A row's question; a card without one is named by its type, as the Decision Center names it. */
export function historyQuestion(item: Pick<DecisionHistoryItem, "question" | "subjectKind" | "kind">, t: Translate): string {
  const question = item.question?.trim();
  if (question) return question;
  if (item.subjectKind === "approval" && TITLED_APPROVAL_KINDS.includes(item.kind)) {
    return t(`decisionCenter.card.approvalTitles.${item.kind}`);
  }
  if (item.kind === "suggest_tasks") return t("decisionCenter.card.suggestTasksTitle");
  return t("decisionCenter.card.untitled");
}

function localeOf(language: string) {
  return language === "tr" ? "tr-TR" : "en-US";
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** When a decision was given: "Bugün 14:05", "Dün 09:30", else "24 Kas 14:05". */
export function formatAnsweredAt(iso: string, language: string, t: Translate, now = new Date()): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const time = new Intl.DateTimeFormat(localeOf(language), { hour: "2-digit", minute: "2-digit" }).format(date);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / (24 * 60 * 60 * 1000));
  if (days === 0) return t("decisionCenter.history.when.today", { time });
  if (days === 1) return t("decisionCenter.history.when.yesterday", { time });
  const day = new Intl.DateTimeFormat(localeOf(language), { day: "numeric", month: "short" }).format(date);
  return `${day} ${time}`;
}

/** The task's address in the app (its key when it has one). */
export function taskHref(task: NonNullable<DecisionHistoryItem["task"]>): string {
  return `/issues/${encodeURIComponent(task.identifier ?? task.id)}`;
}

/** "Takipte": the approved work not finished yet, each task once, the longest idle first. */
export const followUpItems = decisionFollowUps;

/** How many follow-up rows show before "Hepsini göster". */
export const FOLLOW_UP_VISIBLE = 5;
