/**
 * Karar merkezi keyboard (fork, UI tour B3): J / K move between cards, A
 * approves, R rejects, D opens the change note, Enter opens the decision's
 * page and ? lists the shortcuts. An answer cannot be undone, so A and R only
 * ask first; Enter or the same key pressed again sends, Esc cancels. A held
 * key never asks, answers or types twice: only J and K repeat while held.
 */

export type DecisionShortcut =
  | "next"
  | "previous"
  | "approve"
  | "reject"
  | "change"
  | "open"
  | "help"
  | "confirm"
  | "cancel";

/**
 * A shortcut key that is still held down (an auto-repeat, or the key that
 * asked for an answer and was not let go yet): it does nothing, and the list
 * keeps it from the page so it presses no focused button and types no letter.
 */
export const HELD_KEY = "held" as const;

export type ShortcutResult = DecisionShortcut | typeof HELD_KEY | null;

/** The answer a card is asking to confirm. */
export type PendingAnswer = "approve" | "reject";

export interface ShortcutKeyEvent {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** True for the copies the browser sends while a key is held down. */
  repeat?: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

/** Fields the app's own shortcuts leave alone too (lib/keyboardShortcuts), and any editable text. */
const TYPING_SELECTOR =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox']";
/** Enter on these does their own thing (follow a link, press a button), never "open the decision". */
const INTERACTIVE_SELECTOR =
  "a[href], button, summary, video, audio, [role='button'], [role='link'], [role='menuitem'], [role='tab'], [role='option']";
/** Shortcuts stay off while a dialog (the shortcut list, an enlarged picture, a sheet) is open. */
const DIALOG_SELECTOR = "[role='dialog'], [role='alertdialog']";
/** Keys that act once per press: while held, their repeats do nothing. J and K keep moving. */
const ONCE_PER_PRESS: ReadonlySet<string> = new Set(["a", "r", "d", "Enter", "?", "Escape"]);

function asElement(target: EventTarget | null): Element | null {
  return typeof Element !== "undefined" && target instanceof Element ? target : null;
}

/** True while the person types: an input, a text area, a select or editable text has the focus. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = asElement(target);
  if (!element) return false;
  if (element.closest(TYPING_SELECTOR)) return true;
  return element instanceof HTMLElement && element.isContentEditable === true;
}

/** A key as the shortcuts compare it: letters in lower case (Caps Lock or Shift give the same shortcut). */
export function shortcutKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

const KEY_TO_ANSWER: Record<PendingAnswer, string> = { approve: "a", reject: "r" };

/**
 * Shortcuts whose key counts as held until it is let go: they ask for an
 * answer, open its note or send it. A held key then never asks again on the
 * next card, which takes the focus when the answered card leaves the list.
 */
export function actsOnAnswer(shortcut: ShortcutResult): shortcut is "approve" | "reject" | "change" | "confirm" {
  return shortcut === "approve" || shortcut === "reject" || shortcut === "change" || shortcut === "confirm";
}

/**
 * The shortcut a key press means, `HELD_KEY` for a held key, or null when the
 * list should leave the key alone. `heldKey` is the key that acted on an
 * answer (A, R, D, or the key that sent it) and has not been let go: until its
 * key-up it does nothing, also in the note box it opened, so holding A never
 * sends the answer it asked for.
 */
export function shortcutFor(
  event: ShortcutKeyEvent,
  pending: PendingAnswer | null,
  heldKey: string | null = null,
): ShortcutResult {
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  // "?" needs Shift on most keyboards.
  const key = shortcutKey(event.key);
  if (heldKey !== null && key === heldKey) return HELD_KEY;
  if (isTypingTarget(event.target)) return null;
  const element = asElement(event.target);
  if (element?.closest(DIALOG_SELECTOR)) return null;
  if (event.repeat && ONCE_PER_PRESS.has(key)) return HELD_KEY;
  const onControl = Boolean(element?.closest(INTERACTIVE_SELECTOR));

  if (pending) {
    if (key === "Escape") return "cancel";
    if (key === KEY_TO_ANSWER[pending]) return "confirm";
    // Enter on a focused button presses that button (for example "Vazgeç"), never the answer.
    if (key === "Enter") return onControl ? null : "confirm";
    if (key === "j") return "next";
    if (key === "k") return "previous";
    return null;
  }

  switch (key) {
    case "j":
      return "next";
    case "k":
      return "previous";
    case "a":
      return "approve";
    case "r":
      return "reject";
    case "d":
      return "change";
    case "?":
      return "help";
    case "Enter":
      return onControl ? null : "open";
    default:
      return null;
  }
}

/** The card J or K moves to: the first (J) or last (K) one when none has the focus yet. */
export function nextFocusIndex(current: number, count: number, direction: "next" | "previous"): number | null {
  if (count <= 0) return null;
  if (current < 0 || current >= count) return direction === "next" ? 0 : count - 1;
  return direction === "next" ? Math.min(current + 1, count - 1) : Math.max(current - 1, 0);
}

/** The shortcut list, in the order the dialog shows it. */
export const DECISION_SHORTCUT_KEYS: ReadonlyArray<{ keys: string[]; labelKey: string }> = [
  { keys: ["J"], labelKey: "decisionCenter.shortcuts.next" },
  { keys: ["K"], labelKey: "decisionCenter.shortcuts.previous" },
  { keys: ["A"], labelKey: "decisionCenter.shortcuts.approve" },
  { keys: ["R"], labelKey: "decisionCenter.shortcuts.reject" },
  { keys: ["D"], labelKey: "decisionCenter.shortcuts.change" },
  { keys: ["Enter"], labelKey: "decisionCenter.shortcuts.open" },
  { keys: ["Esc"], labelKey: "decisionCenter.shortcuts.cancel" },
  { keys: ["?"], labelKey: "decisionCenter.shortcuts.help" },
];
