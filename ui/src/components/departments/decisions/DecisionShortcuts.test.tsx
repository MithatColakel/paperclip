// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { DecisionShortcuts } from "./DecisionShortcuts";
import { useDecisionShortcuts } from "./useDecisionShortcuts";
import type { DecisionShortcut, PendingAnswer } from "./decision-shortcuts";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function Listener({ enabled, pending, onShortcut }: { enabled: boolean; pending: PendingAnswer | null; onShortcut: (shortcut: DecisionShortcut) => void }) {
  useDecisionShortcuts({ enabled, pending, onShortcut });
  return <input aria-label="note" />;
}

function keydown(key: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function keyup(key: string, target: EventTarget = document.body) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await settle();
    }
  }
  throw lastError;
}

/** A list that asks before an answer, as the decision center does: A or R asks, the same key or Enter sends. */
function AnswerList({ onAnswer }: { onAnswer: (answer: PendingAnswer) => void }) {
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  useDecisionShortcuts({
    enabled: true,
    pending,
    onShortcut: (shortcut) => {
      if (shortcut === "approve" || shortcut === "reject") setPending(shortcut);
      else if (shortcut === "cancel") setPending(null);
      else if (shortcut === "confirm" && pending) {
        onAnswer(pending);
        setPending(null);
      }
    },
  });
  return <p data-testid="pending">{pending ?? "none"}</p>;
}

let openList: (() => void) | null = null;

/** A card with the focus and the shortcut list, which "?" (here: openList) opens. */
function ListHost() {
  const [open, setOpen] = useState(false);
  openList = () => setOpen(true);
  return (
    <>
      <article tabIndex={-1} data-testid="card">
        Kart
      </article>
      <DecisionShortcuts open={open} onOpenChange={setOpen} />
    </>
  );
}

function pressEscape() {
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
}

describe("DecisionShortcuts", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("lists every shortcut with its key", async () => {
    await act(async () => {
      root.render(<DecisionShortcuts open onOpenChange={() => undefined} />);
    });
    const dialog = document.querySelector("[role='dialog']")!;
    expect(dialog.textContent).toContain("Klavye kısayolları");
    const rows = [...dialog.querySelectorAll("dl > div")].map((row) => [
      row.querySelector("dt")?.textContent,
      [...row.querySelectorAll("kbd")].map((key) => key.textContent).join(" "),
    ]);
    expect(rows).toEqual([
      ["Sonraki kart", "J"],
      ["Önceki kart", "K"],
      ["Onayla (önce sorar)", "A"],
      ["Reddet (önce sorar)", "R"],
      ["Değiştir notunu aç", "D"],
      ["Kararın sayfasını aç", "Enter"],
      ["Vazgeç", "Esc"],
      ["Bu listeyi aç", "?"],
    ]);
  });

  it("hands matched keys to the list and keeps them from the browser, only while enabled", async () => {
    const onShortcut = vi.fn();
    await act(async () => {
      root.render(<Listener enabled pending={null} onShortcut={onShortcut} />);
    });
    const event = keydown("j");
    expect(onShortcut).toHaveBeenLastCalledWith("next");
    expect(event.defaultPrevented).toBe(true);
    // Typing in a field is left alone.
    keydown("a", container.querySelector("input")!);
    expect(onShortcut).toHaveBeenCalledTimes(1);
    expect(keydown("x").defaultPrevented).toBe(false);

    await act(async () => {
      root.render(<Listener enabled pending="reject" onShortcut={onShortcut} />);
    });
    keydown("r");
    expect(onShortcut).toHaveBeenLastCalledWith("confirm");

    // Runs before the app's own "?" (a document listener): that one sees the key already handled.
    const appShortcut = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
    document.addEventListener("keydown", appShortcut);
    await act(async () => {
      root.render(<Listener enabled pending={null} onShortcut={onShortcut} />);
    });
    keydown("?");
    expect(onShortcut).toHaveBeenLastCalledWith("help");
    expect(appShortcut).toHaveReturnedWith(true);
    document.removeEventListener("keydown", appShortcut);

    // A modal dialog owns the keyboard.
    const modal = document.createElement("div");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    document.body.appendChild(modal);
    const calls = onShortcut.mock.calls.length;
    keydown("j");
    expect(onShortcut).toHaveBeenCalledTimes(calls);
    modal.remove();

    await act(async () => {
      root.render(<Listener enabled={false} pending={null} onShortcut={onShortcut} />);
    });
    const before = onShortcut.mock.calls.length;
    keydown("j");
    expect(onShortcut).toHaveBeenCalledTimes(before);
  });

  it("never sends an answer with a held key, whether the browser marks its repeats or not", async () => {
    const onAnswer = vi.fn();
    await act(async () => {
      root.render(<AnswerList onAnswer={onAnswer} />);
    });
    const pending = () => container.querySelector("[data-testid='pending']")!.textContent;
    keydown("a");
    expect(pending()).toBe("approve");
    // The browser's repeats while A is held, and a repeat the system did not mark: A was never let go.
    expect(keydown("a", document.body, { repeat: true }).defaultPrevented).toBe(true);
    expect(keydown("a").defaultPrevented).toBe(true);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(pending()).toBe("approve");

    // Let go, then pressed again: sent once.
    keyup("a");
    keydown("a");
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenLastCalledWith("approve");
    // Still held after sending: it does not ask again (on the next card).
    keydown("a");
    keydown("a", document.body, { repeat: true });
    expect(pending()).toBe("none");

    // Shift let go first still lets go of the same key.
    keyup("A");
    keydown("r");
    expect(pending()).toBe("reject");
    // A window that loses the focus never hears the key-up, so it lets go of the key.
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    keydown("r");
    expect(onAnswer).toHaveBeenLastCalledWith("reject");
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  it("gives the focus back to the button, or to the card the list was opened on, when it closes", async () => {
    await act(async () => {
      root.render(<ListHost />);
    });
    // Opened with the "Kısayollar" button (a click, which Safari does not focus).
    const trigger = [...container.querySelectorAll("button")].find((entry) => entry.textContent === "Kısayollar")!;
    expect(trigger.getAttribute("aria-keyshortcuts")).toBe("Shift+?");
    await act(async () => trigger.click());
    expect(document.querySelector("[role='dialog']")?.textContent).toContain("Klavye kısayolları");
    pressEscape();
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    // Opened with "?" while a card has the focus.
    const card = container.querySelector<HTMLElement>("[data-testid='card']")!;
    act(() => card.focus());
    await act(async () => openList!());
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeTruthy());
    expect(document.activeElement).not.toBe(card);
    pressEscape();
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(card));
  });
});
