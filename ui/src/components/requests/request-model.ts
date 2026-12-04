import type { RequestBoardColumn, RequestCardSummary, RequestColumn, RequestWaitItem } from "@paperclipai/shared";

/**
 * Fork (Talepler, 2026-12-04): what the request board shows, as plain
 * functions so they are tested without a browser.
 */

export type RequestBoardFilter = "all" | "mine" | "waitingOnMe";
export const REQUEST_BOARD_FILTERS: readonly RequestBoardFilter[] = ["all", "mine", "waitingOnMe"];

/** The page address of a request (company-prefixed by the router). */
export function requestPath(requestId: string): string {
  return `/requests/${requestId}`;
}

export function matchesFilter(card: RequestCardSummary, filter: RequestBoardFilter, viewerUserId: string | null): boolean {
  if (filter === "mine") return Boolean(viewerUserId) && card.requester.userId === viewerUserId;
  if (filter === "waitingOnMe") return card.waiting.mine;
  return true;
}

export function filterColumns(
  columns: readonly RequestBoardColumn[],
  filter: RequestBoardFilter,
  viewerUserId: string | null,
): RequestBoardColumn[] {
  return columns.map((column) => ({
    key: column.key,
    cards: column.cards.filter((card) => matchesFilter(card, filter, viewerUserId)),
  }));
}

export function countFor(columns: readonly RequestBoardColumn[], filter: RequestBoardFilter, viewerUserId: string | null): number {
  return columns.reduce((sum, column) => sum + column.cards.filter((card) => matchesFilter(card, filter, viewerUserId)).length, 0);
}

/** "Senden bekleniyor", "Bekleniyor: <names>", or null when nothing waits. */
export function waitingLine(
  card: Pick<RequestCardSummary, "waiting">,
  t: (key: string, values?: Record<string, unknown>) => string,
): { text: string; mine: boolean } | null {
  if (card.waiting.count === 0) return null;
  if (card.waiting.mine) return { text: t("requests.card.waitingMine"), mine: true };
  const names = card.waiting.names.map((name) => (name === "owners" ? t("requests.card.owners") : name));
  return { text: t("requests.card.waitingOthers", { names: names.join(", ") }), mine: false };
}

/** Who a wait item waits for, in one line. */
export function waitNames(wait: RequestWaitItem, t: (key: string) => string): string {
  if (wait.waitingOn.length === 0) return t("requests.card.owners");
  return wait.waitingOn.map((person) => person.name ?? t("requests.card.unknownPerson")).join(", ");
}

/** A calendar day (YYYY-MM-DD) in the viewer's language, without moving it across time zones. */
export function formatDay(day: string | null | undefined, language: string): string | null {
  if (!day) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

/** A moment in the viewer's language and time zone. */
export function formatMoment(value: string | null | undefined, language: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date);
}

/** Initials for a person's small round badge. */
export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts.slice(0, 2).map((part) => part[0]!.toLocaleUpperCase("tr")).join("");
}

export function columnLabelKey(column: RequestColumn | "cancelled"): string {
  return column === "cancelled" ? "requests.detail.closed.cancelled" : `requests.columns.${column}`;
}

/** A question asked on the request, once answered, as the conversation shows it. */
export interface AnsweredQuestion {
  kind: string;
  status: string;
  prompt: string;
  /** The chosen options' words and any typed text. */
  answers: string[];
  /** When it was answered (or asked, when the answer time is unknown). */
  at: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isoOf(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" && value ? value : null;
}

/** The answered question of an interaction, or null while it waits (or when it has nothing to show). */
export function answeredQuestionOf(interaction: {
  kind: string;
  status: string;
  title?: string | null;
  payload?: unknown;
  result?: unknown;
  resolvedAt?: unknown;
  createdAt?: unknown;
}): AnsweredQuestion | null {
  if (interaction.status === "pending") return null;
  if (interaction.kind !== "ask_user_questions" && interaction.kind !== "request_confirmation") return null;
  const payload = asRecord(interaction.payload);
  const questions = Array.isArray(payload.questions) ? payload.questions.map(asRecord) : [];
  const prompt = asText(questions[0]?.prompt) ?? asText(payload.prompt) ?? asText(interaction.title) ?? interaction.kind;
  const answers: string[] = [];
  if (interaction.kind === "ask_user_questions") {
    const result = asRecord(interaction.result);
    for (const raw of Array.isArray(result.answers) ? result.answers : []) {
      const answer = asRecord(raw);
      const question = questions.find((item) => item.id === answer.questionId);
      const options = Array.isArray(question?.options) ? question.options.map(asRecord) : [];
      for (const optionId of Array.isArray(answer.optionIds) ? answer.optionIds : []) {
        const option = options.find((item) => item.id === optionId);
        const label = asText(option?.label);
        if (label) answers.push(label);
      }
      const other = asText(answer.otherText);
      if (other) answers.push(other);
    }
  }
  const at = isoOf(interaction.resolvedAt) ?? isoOf(interaction.createdAt) ?? new Date(0).toISOString();
  return { kind: interaction.kind, status: interaction.status, prompt, answers, at };
}

/** The answer in one line: the chosen words, or how the question ended. */
export function answerText(question: AnsweredQuestion, t: (key: string) => string): string {
  if (question.status === "cancelled") return t("requests.detail.outcomeCancelled");
  if (question.status === "expired" || question.status === "superseded") return t("requests.detail.outcomeExpired");
  if (question.kind === "request_confirmation") {
    return question.status === "rejected" ? t("requests.detail.outcomeRejected") : t("requests.detail.outcomeAccepted");
  }
  return question.answers.length > 0 ? question.answers.join(", ") : t("requests.detail.answerEmpty");
}
