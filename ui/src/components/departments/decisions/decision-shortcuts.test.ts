// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import {
  HELD_KEY,
  isTypingTarget,
  nextFocusIndex,
  shortcutFor,
  shortcutKey,
  actsOnAnswer,
  type ShortcutKeyEvent,
} from "./decision-shortcuts";

function press(key: string, target: EventTarget | null = document.body, extra: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return { key, altKey: false, ctrlKey: false, metaKey: false, target, ...extra };
}

function element(html: string, selector: string): Element {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.querySelector(selector)!;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("decision list shortcuts", () => {
  it("maps J, K, A, R, D, Enter and ? on the page", () => {
    expect(shortcutFor(press("j"), null)).toBe("next");
    expect(shortcutFor(press("K"), null)).toBe("previous");
    expect(shortcutFor(press("a"), null)).toBe("approve");
    expect(shortcutFor(press("r"), null)).toBe("reject");
    expect(shortcutFor(press("d"), null)).toBe("change");
    expect(shortcutFor(press("Enter"), null)).toBe("open");
    expect(shortcutFor(press("?", document.body, { key: "?" }), null)).toBe("help");
    expect(shortcutFor(press("x"), null)).toBeNull();
    expect(shortcutFor(press("Escape"), null)).toBeNull();
  });

  it("ignores keys pressed with Ctrl, Cmd or Alt, while composing, or already handled", () => {
    expect(shortcutFor(press("a", document.body, { ctrlKey: true }), null)).toBeNull();
    expect(shortcutFor(press("j", document.body, { metaKey: true }), null)).toBeNull();
    expect(shortcutFor(press("r", document.body, { altKey: true }), null)).toBeNull();
    expect(shortcutFor(press("a", document.body, { isComposing: true }), null)).toBeNull();
    expect(shortcutFor(press("a", document.body, { defaultPrevented: true }), null)).toBeNull();
  });

  it("stays off while the person types in a field or editable text, or a dialog is open", () => {
    const input = element("<input />", "input");
    const textarea = element("<textarea></textarea>", "textarea");
    const select = element("<select><option>1</option></select>", "select");
    const editable = element("<div contenteditable='true'><span>x</span></div>", "span");
    const dialogButton = element("<div role='dialog'><button>Kapat</button></div>", "button");
    for (const target of [input, textarea, select, editable]) {
      expect(isTypingTarget(target)).toBe(true);
      expect(shortcutFor(press("a", target), null)).toBeNull();
      expect(shortcutFor(press("Enter", target), "approve")).toBeNull();
    }
    expect(shortcutFor(press("j", dialogButton), null)).toBeNull();
    expect(isTypingTarget(element("<div contenteditable='false'><span>x</span></div>", "span"))).toBe(false);
  });

  it("lets Enter on a button or link press it instead of opening the decision", () => {
    const button = element("<article><button>Onayla</button></article>", "button");
    const link = element("<a href='/x'>Görevi aç</a>", "a");
    const card = element("<article tabindex='-1'><p>Soru</p></article>", "article");
    expect(shortcutFor(press("Enter", button), null)).toBeNull();
    expect(shortcutFor(press("Enter", link), null)).toBeNull();
    expect(shortcutFor(press("Enter", card), null)).toBe("open");
    // Letters still work while a button inside the card has the focus.
    expect(shortcutFor(press("j", button), null)).toBe("next");
  });

  it("asks before an answer: Enter or the same key sends, Esc cancels, other keys wait", () => {
    expect(shortcutFor(press("Enter"), "approve")).toBe("confirm");
    expect(shortcutFor(press("a"), "approve")).toBe("confirm");
    expect(shortcutFor(press("r"), "approve")).toBeNull();
    expect(shortcutFor(press("r"), "reject")).toBe("confirm");
    expect(shortcutFor(press("A"), "reject")).toBeNull();
    expect(shortcutFor(press("Escape"), "reject")).toBe("cancel");
    expect(shortcutFor(press("d"), "approve")).toBeNull();
    // Moving to another card is still possible (the list drops the question).
    expect(shortcutFor(press("j"), "approve")).toBe("next");
    // Enter on the "Vazgeç" button presses it, never the answer.
    const cancel = element("<button>Vazgeç</button>", "button");
    expect(shortcutFor(press("Enter", cancel), "approve")).toBeNull();
    expect(shortcutFor(press("Escape", cancel), "approve")).toBe("cancel");
  });

  it("never asks or answers with a held key: its repeats do nothing, only J and K move on", () => {
    const held = { repeat: true };
    // The browser's repeats of a held A or R never send the answer the first press asked for.
    expect(shortcutFor(press("a", document.body, held), "approve")).toBe(HELD_KEY);
    expect(shortcutFor(press("r", document.body, held), "reject")).toBe(HELD_KEY);
    expect(shortcutFor(press("Enter", document.body, held), "approve")).toBe(HELD_KEY);
    // ... and never ask on the next card either.
    for (const key of ["a", "r", "d", "Enter", "?", "Escape"]) {
      expect(shortcutFor(press(key, document.body, held), null), key).toBe(HELD_KEY);
    }
    // A held Enter on a focused button does not press it again.
    const button = element("<article><button>Evet, gönder</button></article>", "button");
    expect(shortcutFor(press("Enter", button, held), "approve")).toBe(HELD_KEY);
    // Moving through the list may repeat.
    expect(shortcutFor(press("j", document.body, held), null)).toBe("next");
    expect(shortcutFor(press("k", document.body, held), "approve")).toBe("previous");
    // Other keys are not the list's: a held letter in a note box types as usual.
    const textarea = element("<textarea></textarea>", "textarea");
    expect(shortcutFor(press("x", document.body, held), null)).toBeNull();
    expect(shortcutFor(press("Enter", textarea, held), null)).toBeNull();
  });

  it("waits for the key that asked to be let go before it may send, ask again or type", () => {
    // Some systems send a held key's repeats without marking them: until its key-up the key does nothing.
    expect(shortcutFor(press("a"), "approve", "a")).toBe(HELD_KEY);
    expect(shortcutFor(press("A"), "approve", "a")).toBe(HELD_KEY);
    expect(shortcutFor(press("r"), "reject", "r")).toBe(HELD_KEY);
    expect(shortcutFor(press("a"), null, "a")).toBe(HELD_KEY);
    // D opened the note: its held key types nothing into it.
    const note = element("<textarea></textarea>", "textarea");
    expect(shortcutFor(press("d", note), null, "d")).toBe(HELD_KEY);
    // Let go: the same key sends, and Enter or Esc work while it is still held.
    expect(shortcutFor(press("a"), "approve", null)).toBe("confirm");
    expect(shortcutFor(press("Enter"), "approve", "a")).toBe("confirm");
    expect(shortcutFor(press("Escape"), "approve", "a")).toBe("cancel");
    // A key pressed with Cmd, Ctrl or Alt is never the list's.
    expect(shortcutFor(press("a", document.body, { metaKey: true }), "approve", "a")).toBeNull();
  });

  it("knows which shortcuts act on an answer and compares keys in lower case", () => {
    expect(["approve", "reject", "change", "confirm"].every((shortcut) => actsOnAnswer(shortcut as never))).toBe(true);
    expect(actsOnAnswer("next")).toBe(false);
    expect(actsOnAnswer("open")).toBe(false);
    expect(actsOnAnswer(HELD_KEY)).toBe(false);
    expect(shortcutKey("A")).toBe("a");
    expect(shortcutKey("Enter")).toBe("Enter");
  });

  it("moves the focus one card at a time and starts at either end", () => {
    expect(nextFocusIndex(-1, 3, "next")).toBe(0);
    expect(nextFocusIndex(-1, 3, "previous")).toBe(2);
    expect(nextFocusIndex(0, 3, "next")).toBe(1);
    expect(nextFocusIndex(2, 3, "next")).toBe(2);
    expect(nextFocusIndex(0, 3, "previous")).toBe(0);
    expect(nextFocusIndex(5, 3, "next")).toBe(0);
    expect(nextFocusIndex(0, 0, "next")).toBeNull();
  });
});
