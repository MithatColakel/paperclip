import type { DecisionCenterItem } from "@paperclipai/shared";

/**
 * Karar merkezi card (fork, UI tour B1-B2): how a card is answered where it is
 * shown, what it asks, and how much of an old card's text it shows.
 */

/** Question kinds answered inside the card with Paperclip's own answer controls (AttentionInteractionResolver). */
export const RESOLVER_INTERACTION_KINDS: readonly string[] = [
  "ask_user_questions",
  "request_item_verdicts",
  "request_checkbox_confirmation",
  "suggest_tasks",
];

/** Approval types with a readable title of their own when the card has none. */
export const TITLED_APPROVAL_KINDS: readonly string[] = ["hire_agent", "approve_ceo_strategy", "budget_override_required"];

/** An old card without a structured card shows this many characters of its summary. */
export const SUMMARY_PREVIEW_CHARS = 300;

/** A question taken from a summary is cut at this many characters. */
const QUESTION_FROM_SUMMARY_CHARS = 140;

/**
 * The parts of a confirmation's payload that make it a governed card Paperclip
 * answers with a card of its own, never with a plain yes or no:
 * - `toolAction`: a write or destructive tool call gated before it runs ("approve = run"),
 *   with its app, risk, preview and "always allow";
 * - `secretProposal`: a secret binding;
 * - `connectionAuthorization`: a connection only the addressed person consents to.
 * Upstream's own answer routes treat the first two as governed actions too.
 */
const GOVERNED_CONFIRMATION_KEYS = ["toolAction", "secretProposal", "connectionAuthorization"] as const;

/**
 * Final review (governed confirmations): a confirmation the center must not
 * answer with its own buttons or A/R/D, because what is approved lives in
 * Paperclip's card. These cards are created inside the services (tool
 * gateway, secret proposals, connections), so they are not routed; the center
 * shows Paperclip's full card for them (`resolver`).
 */
export function isGovernedConfirmation(item: Pick<DecisionCenterItem, "kind" | "payload">): boolean {
  if (item.kind !== "request_confirmation") return false;
  const payload = item.payload ?? {};
  // `!= null`, as Paperclip's card tells these kinds apart (`payload.toolAction != null`).
  return GOVERNED_CONFIRMATION_KEYS.some((key) => payload[key] != null);
}

/**
 * How the viewer answers a card where it is shown:
 * - `buttons`: the card's own Onayla / Reddet / Değiştir… (confirmations and board approvals);
 * - `resolver`: Paperclip's answer controls inside the card (questions, item verdicts, test steps, task suggestions,
 *   and governed confirmations: a gated tool call, a secret binding or a connection, in Paperclip's full card);
 * - `approval_page`: approvals that need more than a yes or no open the approval page: a hire's runner, a strategy
 *   text the card does not carry (the server keeps non-board payloads out), a budget stop resolved in the budget settings;
 * - `task`: any other question kind is answered in its task;
 * - `none`: the viewer may not answer it.
 */
export type DecisionAnswerMode = "buttons" | "resolver" | "approval_page" | "task" | "none";

/** The server's answer rule; older responses without it fall back to `isMine`. */
export function viewerMayAnswer(item: Pick<DecisionCenterItem, "viewerCanAnswer" | "isMine">): boolean {
  return item.viewerCanAnswer ?? item.isMine;
}

export function answerModeOf(item: DecisionCenterItem): DecisionAnswerMode {
  if (!viewerMayAnswer(item)) return "none";
  if (item.subjectKind === "approval") return item.kind === "request_board_approval" ? "buttons" : "approval_page";
  if (!item.issue?.id) return "none";
  if (item.kind === "request_confirmation") return isGovernedConfirmation(item) ? "resolver" : "buttons";
  if (RESOLVER_INTERACTION_KINDS.includes(item.kind)) return "resolver";
  return "task";
}

/** Card kinds the decision center answers in place (its own buttons or Paperclip's answer controls). */
export function canAnswerInPlace(item: DecisionCenterItem): boolean {
  const mode = answerModeOf(item);
  return mode === "buttons" || mode === "resolver";
}

/** Approval types that say why they open the approval page in words of their own. */
const APPROVAL_PAGE_HINT_KINDS: readonly string[] = ["hire_agent", "approve_ceo_strategy", "budget_override_required"];

/** Why an approval is answered on its page: the hire's runner, the strategy text, the budget settings, or more input. */
export function approvalPageHintKey(kind: string): string {
  return APPROVAL_PAGE_HINT_KINDS.includes(kind)
    ? `decisionCenter.card.openApprovalHints.${kind}`
    : "decisionCenter.card.openApprovalHint";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** The question a Paperclip question carries in its payload, when the card has no title. */
export function payloadPrompt(item: Pick<DecisionCenterItem, "subjectKind" | "payload">): string | null {
  if (item.subjectKind !== "interaction") return null;
  const direct = text(item.payload.prompt);
  if (direct) return direct;
  const questions = Array.isArray(item.payload.questions) ? item.payload.questions : [];
  const first = questions[0];
  return first && typeof first === "object" ? text((first as Record<string, unknown>).prompt) : null;
}

/** Cuts text at a word boundary and marks the cut with "…". */
export function clip(value: string, max: number): { text: string; clipped: boolean } {
  const normalized = value.trim();
  if (normalized.length <= max) return { text: normalized, clipped: false };
  const cut = normalized.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return { text: `${base.trimEnd()}…`, clipped: true };
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The card's one question: its card's question, else a readable title, else what the question itself asks. */
export function decisionQuestion(item: DecisionCenterItem, t: Translate): string {
  const fromCard = text(item.card?.question);
  if (fromCard) return fromCard;
  if (item.subjectKind === "approval") {
    // A hire's `title` is the new agent's job title, not a question.
    if (item.kind === "hire_agent") return t("decisionCenter.card.approvalTitles.hire_agent");
    const title = text(item.title);
    if (title) return title;
    if (TITLED_APPROVAL_KINDS.includes(item.kind)) return t(`decisionCenter.card.approvalTitles.${item.kind}`);
  }
  const title = text(item.title);
  if (title) return title;
  const prompt = payloadPrompt(item);
  if (prompt) return prompt;
  if (item.kind === "suggest_tasks") return t("decisionCenter.card.suggestTasksTitle");
  const summary = text(item.summary);
  if (summary) return clip(summary.split("\n")[0] ?? summary, QUESTION_FROM_SUMMARY_CHARS).text;
  return t("decisionCenter.card.untitled");
}

/**
 * An old card (no structured card) shows the start of its summary; null when
 * there is nothing more to say than the question. `max` (default
 * SUMMARY_PREVIEW_CHARS) is the length shown; the decision's own page shows it whole.
 */
export function summaryPreview(
  item: Pick<DecisionCenterItem, "summary">,
  question: string,
  max: number = SUMMARY_PREVIEW_CHARS,
): { text: string; clipped: boolean } | null {
  const summary = text(item.summary);
  if (!summary || summary === question) return null;
  return clip(summary, max);
}

/** The document or item a confirmation asks about, as its link reads. */
export interface ConfirmationTargetLink {
  label: string;
  /** An app path (`/issues/…`) or an http(s) address; null when it has no safe link. */
  href: string | null;
}

/** What a plain confirmation says beyond the card, shown above the card's buttons. */
export interface ConfirmationExtras {
  /** The question's own text, for a card without a decision card, when it says more than the question and summary. */
  prompt: string | null;
  /** The details the agent wrote out (Markdown). */
  detailsMarkdown: string | null;
  /** The document (a plan revision, a spec) or item it asks about. */
  target: ConfirmationTargetLink | null;
}

function safeHref(value: string | null): string | null {
  if (!value) return null;
  return value.startsWith("/") || /^https?:\/\//i.test(value) ? value : null;
}

/**
 * The link of a confirmation's `target`, as Paperclip's card names it: its
 * label, else "Plan vN" or "<key> vN"; a custom target without a label is a
 * machine key and shows nothing. A task document links to its task page.
 */
export function confirmationTargetOf(
  value: unknown,
  issue: Pick<NonNullable<DecisionCenterItem["issue"]>, "id" | "identifier"> | null,
): ConfirmationTargetLink | null {
  const target = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!target) return null;
  const key = text(target.key);
  const label = text(target.label);
  if (target.type === "custom" ? !label : !key && !label) return null;
  const revision = typeof target.revisionNumber === "number" && target.revisionNumber > 0 ? ` v${target.revisionNumber}` : "";
  const shown = label ?? (target.type === "issue_document" && key === "plan" ? `Plan${revision}` : `${key}${revision}`);
  const task = text(target.issueId) ?? issue?.identifier ?? issue?.id ?? null;
  const documentHref =
    target.type === "issue_document" && key && task ? `/issues/${encodeURIComponent(task)}#document-${encodeURIComponent(key)}` : null;
  return { label: shown, href: safeHref(text(target.href)) ?? documentHref };
}

/**
 * Final review: a plain confirmation keeps the card's buttons (its "Değiştir…"
 * is recorded as a request for changes), so what Paperclip's card would show
 * with it (the details the agent wrote, the document it asks about, and for a
 * card without a decision card its own question text) is shown in the card,
 * never approved unseen. Null when there is nothing beyond the card.
 */
export function confirmationExtrasOf(item: DecisionCenterItem, question: string): ConfirmationExtras | null {
  if (item.subjectKind !== "interaction" || item.kind !== "request_confirmation") return null;
  const payload = item.payload ?? {};
  const promptText = text(payload.prompt);
  const prompt = !item.card && promptText && promptText !== question && promptText !== text(item.summary) ? promptText : null;
  const detailsMarkdown = text(payload.detailsMarkdown);
  const target = confirmationTargetOf(payload.target, item.issue);
  if (!prompt && !detailsMarkdown && !target) return null;
  return { prompt, detailsMarkdown, target };
}

/** One of the card's own answer buttons and what pressing it means. */
export interface ButtonMeaningEntry {
  /** The word on the button: the agent's own, else the usual one. */
  label: string;
  /** What happens then, from the decision card (`ifYes` / `ifNo`); null when the card does not say. */
  outcome: string | null;
}

/** What the yes and no buttons of a card mean, shown in one line under them. */
export interface ButtonMeaning {
  accept: ButtonMeaningEntry;
  reject: ButtonMeaningEntry;
  /** Both outcomes come from the decision card, so the line names them instead of a plain yes and no. */
  fromCard: boolean;
}

function sameWord(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

/**
 * The pair of button words the fork itself stores, in Turkish, on the cards it
 * makes (a creative or design version's card, server/src/services/departments/
 * decision-cards.ts). They are the fork's words, not the agent's: the card shows
 * them in the viewer's language and adds no E2 line for them. Only the exact
 * stored pair counts, so an agent's own "Düzelt" stays its own word.
 */
const FORK_BUTTON_WORDS = { acceptLabel: "Onayla", rejectLabel: "Düzelt" } as const;
const FORK_BUTTON_WORD_KEYS = { acceptLabel: "common.approve", rejectLabel: "decisionCenter.card.revise" } as const;
/**
 * Fork (design fix): a design change's card (and one of a proposal made before
 * intents) stores "Onayla" / "Reddet": its "no" may close the change, so it is
 * not called "Düzelt". The pair is the fork's own only on a design card.
 */
const FORK_DESIGN_CHANGE_WORDS = { acceptLabel: "Onayla", rejectLabel: "Reddet" } as const;
const FORK_DESIGN_CHANGE_WORD_KEYS = { acceptLabel: "common.approve", rejectLabel: "decisionCenter.card.designReject" } as const;

type ButtonWordPayload = { acceptLabel?: unknown; rejectLabel?: unknown } | null | undefined;

/** True when a card's buttons carry the fork's own stored pair of words (`designCard`: a design proposal's card). */
export function hasForkButtonWords(payload: ButtonWordPayload, designCard = false): boolean {
  if (payload?.acceptLabel === FORK_BUTTON_WORDS.acceptLabel && payload?.rejectLabel === FORK_BUTTON_WORDS.rejectLabel) return true;
  return (
    designCard &&
    payload?.acceptLabel === FORK_DESIGN_CHANGE_WORDS.acceptLabel &&
    payload?.rejectLabel === FORK_DESIGN_CHANGE_WORDS.rejectLabel
  );
}

/**
 * A button's word as the viewer reads it: the fork's stored pair in the viewer's
 * language, the agent's own word as written, or null for the usual word.
 */
export function payloadButtonWord(
  payload: ButtonWordPayload,
  key: "acceptLabel" | "rejectLabel",
  t: (key: string) => string,
  designCard = false,
): string | null {
  if (hasForkButtonWords(payload)) return t(FORK_BUTTON_WORD_KEYS[key]);
  if (hasForkButtonWords(payload, designCard)) return t(FORK_DESIGN_CHANGE_WORD_KEYS[key]);
  return text(payload?.[key]);
}

/**
 * E2 (owner's UX list: "neye submitted yazdığım çıkmıyor"): an agent may name
 * a confirmation's buttons itself (`payload.acceptLabel` / `rejectLabel`, such
 * as "Submitted" / "Not yet"), and then the buttons alone do not say what they
 * confirm. This says it: the card's `ifYes` / `ifNo` when the decision card has
 * both, else a plain yes and no. Null when the card is not answered with its
 * own buttons, or both buttons carry the usual words (`defaults`, in the
 * viewer's language). Only the words shown change; the answer the server
 * receives stays the same.
 */
export function buttonMeaningOf(item: DecisionCenterItem, defaults: { accept: string; reject: string }): ButtonMeaning | null {
  if (item.subjectKind !== "interaction" || answerModeOf(item) !== "buttons") return null;
  // The fork's own stored words are shown in the viewer's language and need no explaining.
  if (hasForkButtonWords(item.payload, item.designCard === true)) return null;
  const acceptLabel = text(item.payload.acceptLabel);
  const rejectLabel = text(item.payload.rejectLabel);
  const ownAccept = acceptLabel !== null && !sameWord(acceptLabel, defaults.accept);
  const ownReject = rejectLabel !== null && !sameWord(rejectLabel, defaults.reject);
  if (!ownAccept && !ownReject) return null;
  const ifYes = text(item.card?.ifYes);
  const ifNo = text(item.card?.ifNo);
  const fromCard = ifYes !== null && ifNo !== null;
  return {
    accept: { label: acceptLabel ?? defaults.accept, outcome: fromCard ? ifYes : null },
    reject: { label: rejectLabel ?? defaults.reject, outcome: fromCard ? ifNo : null },
    fromCard,
  };
}

/**
 * E2 follow-up (owner's UX list E4: the chosen answer stays visible): after a
 * yes or a no given with one of the agent's own button words, the card's
 * answered status and the toast keep the word that was pressed ("Onaylandı ·
 * “Submitted”"). Null for a button with the usual word (`defaults`), for
 * "Değiştir…" and every other ending, and for a card without the agent's own
 * words (`meaning` null, as `buttonMeaningOf` gives it).
 */
export function pressedOwnWordOf(
  meaning: ButtonMeaning | null,
  ending: string,
  defaults: { accept: string; reject: string },
): string | null {
  if (!meaning) return null;
  if (ending === "approved") return sameWord(meaning.accept.label, defaults.accept) ? null : meaning.accept.label;
  if (ending === "rejected") return sameWord(meaning.reject.label, defaults.reject) ? null : meaning.reject.label;
  return null;
}

/** What A, R and D may do on a card. */
export interface DecisionKeyboardActions {
  approve: boolean;
  reject: boolean;
  change: boolean;
  /** "Reddet" asks for a reason first, so R opens the reason box instead of answering. */
  rejectNeedsNote: boolean;
}

export const NO_KEYBOARD_ACTIONS: DecisionKeyboardActions = { approve: false, reject: false, change: false, rejectNeedsNote: false };

/**
 * Upstream refuses a "no" without a reason on such a card (422), so "Reddet" asks for one first.
 * Fork (design fix): a design proposal's card always needs a reason, also one made before the rule.
 */
export function rejectNeedsNote(item: Pick<DecisionCenterItem, "subjectKind" | "payload" | "designCard">): boolean {
  return item.subjectKind === "interaction" && (item.payload.rejectRequiresReason === true || item.designCard === true);
}

/** A, R and D act only on cards answered with the card's own buttons. */
export function keyboardActionsOf(item: DecisionCenterItem): DecisionKeyboardActions {
  if (answerModeOf(item) !== "buttons") return NO_KEYBOARD_ACTIONS;
  return { approve: true, reject: true, change: true, rejectNeedsNote: rejectNeedsNote(item) };
}
