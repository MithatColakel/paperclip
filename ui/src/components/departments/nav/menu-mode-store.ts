import { useCallback, useSyncExternalStore } from "react";
import type { ForkMenuMode } from "./fork-nav-model";

/**
 * Fork (UI tour A2, plan §2.2): "Menü: Sade / Tam" in the account menu. The
 * choice is per person and kept in this browser only (keyed by user id); no
 * choice means the role decides. Storage errors (private mode, blocked site
 * data) leave the menu on its default.
 */
export const MENU_MODE_STORAGE_KEY = "paperclip.fork.menuMode";

type Choices = Record<string, ForkMenuMode>;

const listeners = new Set<() => void>();

function isMode(value: unknown): value is ForkMenuMode {
  return value === "simple" || value === "full";
}

function readChoices(): Choices {
  try {
    const raw = window.localStorage.getItem(MENU_MODE_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const choices: Choices = {};
    for (const [userId, mode] of Object.entries(parsed as Record<string, unknown>)) {
      if (isMode(mode)) choices[userId] = mode;
    }
    return choices;
  } catch {
    return {};
  }
}

export function readMenuModeChoice(userId: string | null | undefined): ForkMenuMode | null {
  if (!userId) return null;
  return readChoices()[userId] ?? null;
}

/** Saves (or with `null` forgets) the person's choice and tells every open menu. */
export function writeMenuModeChoice(userId: string, mode: ForkMenuMode | null): void {
  try {
    const choices = readChoices();
    if (mode) choices[userId] = mode;
    else delete choices[userId];
    window.localStorage.setItem(MENU_MODE_STORAGE_KEY, JSON.stringify(choices));
  } catch {
    // The menu keeps its default; nothing else depends on the stored choice.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === MENU_MODE_STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The person's stored choice (null: none) and a setter shared by the menu and the account row. */
export function useMenuModeChoice(userId: string | null | undefined): [ForkMenuMode | null, (mode: ForkMenuMode | null) => void] {
  const choice = useSyncExternalStore(
    subscribe,
    () => readMenuModeChoice(userId),
    () => null,
  );
  const setChoice = useCallback(
    (mode: ForkMenuMode | null) => {
      if (userId) writeMenuModeChoice(userId, mode);
    },
    [userId],
  );
  return [choice, setChoice];
}
