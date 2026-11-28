import { useEffect, useRef } from "react";
import {
  HELD_KEY,
  actsOnAnswer,
  shortcutFor,
  shortcutKey,
  type DecisionShortcut,
  type PendingAnswer,
} from "./decision-shortcuts";

/** A modal dialog (the shortcut list, an enlarged picture, the filter sheet) owns the keyboard while it is open. */
function modalOpen(): boolean {
  return typeof document !== "undefined" && Boolean(document.querySelector("[role='dialog'][aria-modal='true']"));
}

/**
 * Listens for the decision list's shortcuts on the page (fork, UI tour B3).
 * Keys typed into a field, pressed with Ctrl, Cmd or Alt, or pressed while a
 * dialog is open are left alone. The listener runs in the capture phase, before
 * the app's own shortcuts (hooks/useKeyboardShortcuts), so on this page "?"
 * lists the decision shortcuts; a matched key does nothing else.
 *
 * An answer cannot be undone, so the key that acted on it (A or R, D for the
 * note, or the key that sent it) counts as held until its key-up: holding it
 * never confirms the question it opened, never asks again on the next card and
 * never types into the note box. Browsers also mark their own repeats
 * (`repeat`), which only J and K act on.
 */
export function useDecisionShortcuts(options: {
  enabled: boolean;
  pending: PendingAnswer | null;
  onShortcut: (shortcut: DecisionShortcut) => void;
}) {
  const latest = useRef(options);
  /** The key that acted on an answer (asked, opened the note or sent it) and is still held down. */
  const heldKey = useRef<string | null>(null);
  useEffect(() => {
    latest.current = options;
  });

  // A key let go counts also while the shortcuts are off; a window that loses the
  // focus never hears the key-up, so it lets go of the key too.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyUp = (event: KeyboardEvent) => {
      if (heldKey.current !== null && shortcutKey(event.key) === heldKey.current) heldKey.current = null;
    };
    const onBlur = () => {
      heldKey.current = null;
    };
    document.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (!options.enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (modalOpen()) return;
      const result = shortcutFor(event, latest.current.pending, heldKey.current);
      if (!result) return;
      event.preventDefault();
      if (result === HELD_KEY) return;
      if (actsOnAnswer(result)) heldKey.current = shortcutKey(event.key);
      latest.current.onShortcut(result);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [options.enabled]);
}
