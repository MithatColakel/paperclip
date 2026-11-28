import { createContext, useCallback, useContext } from "react";

/**
 * Fork (UI tour B1/B5, history-and-integration): how Paperclip's own answer
 * controls show inside a Decision Center card. `AttentionInteractionResolver`
 * and `IssueThreadInteractionCard` take it as one optional prop (`forkView`);
 * without it both are exactly upstream's.
 *
 * - `compact`: the card leaves out its own header (kind and status badge,
 *   title, summary, audience line, "proposed by") and frame, because the
 *   decision card around it already shows the question, why and what happens
 *   either way; the card then fits one screen more often.
 * - `label`: the controls' words in the viewer's language. It returns null for
 *   a word it does not have, and that word stays Paperclip's English.
 * - `onCancelled`: the resolver calls it instead of `onResolved` once the
 *   person cancelled the question ("Cancel question"), so the decision card
 *   says "İptal edildi" and not "Cevaplandı".
 */
export interface ForkInteractionView {
  compact?: boolean;
  label?: (key: ForkInteractionLabelKey, values?: Record<string, number>) => string | null;
  onCancelled?: () => void;
}

/** The control words a fork view may give (pending answer controls of the kinds the Decision Center answers in place). */
export const FORK_INTERACTION_LABEL_KEYS = [
  // AttentionInteractionResolver while it reads the question, and when it is gone
  "loading",
  "unavailable",
  // ask_user_questions
  "questionNumber",
  "pickOne",
  "pickMany",
  "required",
  "optional",
  "other",
  "typeAnswer",
  "submitHint",
  "cancelQuestion",
  "cancelling",
  "submitAnswers",
  "submitting",
  // request_checkbox_confirmation (and its approve / change / reject row)
  "approve",
  "reject",
  "revise",
  "approving",
  "rejecting",
  "cancel",
  "sendRevision",
  "sending",
  "revisionNoteRequired",
  "reasonPlaceholder",
  "selectAll",
  "clearSelection",
  // request_item_verdicts
  "verdict_approve",
  "verdict_reject",
  "verdict_defer",
  "verdictReason",
  "verdictReasonPlaceholder",
  "verdictHint",
  "verdictsReady",
  "applyVerdicts",
  "applying",
  "approveAll",
  // suggest_tasks
  "accepting",
  "acceptDrafts",
  "acceptSelectedDrafts",
  "resetSelection",
  "rejectReasonPlaceholder",
  "saving",
  "saveRejection",
] as const;
export type ForkInteractionLabelKey = (typeof FORK_INTERACTION_LABEL_KEYS)[number];

export const ForkInteractionViewContext = createContext<ForkInteractionView | null>(null);

/**
 * `forkLabel(key, english, values)`: the fork view's word for a control, or
 * Paperclip's English when there is no fork view or it has no such word.
 */
export function useForkInteractionLabel() {
  const view = useContext(ForkInteractionViewContext);
  return useCallback(
    (key: ForkInteractionLabelKey, english: string, values?: Record<string, number>) => view?.label?.(key, values) ?? english,
    [view],
  );
}
