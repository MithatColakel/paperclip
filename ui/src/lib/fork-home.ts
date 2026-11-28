import { createContext, createElement, useContext, type ReactNode } from "react";

/**
 * Fork (UI tour A1, A2): the fork's shell. The app opens on Bina, and the fork's
 * left menu, settings menu, phone menu and command palette pages replace
 * Paperclip's inside the company shell (`Layout`). Set this to `false` to bring
 * back Paperclip's dashboard home and menus everywhere; every upstream hook that
 * reads it is listed in doc/departments.md ("The fork shell").
 */
export const FORK_SHELL_ENABLED: boolean = true;

/** Where the app opens and where every "home" link goes: Bina. */
export const FORK_HOME_PATH = "/building";

/** Paperclip's own home, the old dashboard ("Eski pano"). It stays at this address. */
export const UPSTREAM_HOME_PATH = "/dashboard";

function isUpstreamHome(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? "";
  return pathname === UPSTREAM_HOME_PATH || pathname === UPSTREAM_HOME_PATH.slice(1);
}

/**
 * The home for code that runs outside the shell's React tree (the routes,
 * `Layout` itself, the last-page memory): Bina while the switch is on,
 * otherwise the upstream target unchanged.
 */
export function forkHomeOr(upstreamPath: string): string {
  return FORK_SHELL_ENABLED ? FORK_HOME_PATH : upstreamPath;
}

/** Paperclip's dashboard home becomes Bina inside the fork shell; any other path stays as it is. */
export function resolveForkHomePath(shellActive: boolean, upstreamPath: string): string {
  return shellActive && isUpstreamHome(upstreamPath) ? FORK_HOME_PATH : upstreamPath;
}

const ForkShellContext = createContext(false);

/**
 * `Layout` wraps the company shell in this provider. Components below it read
 * `useForkShellActive()`; rendered anywhere else (their own tests, sandboxes,
 * the legacy shell) they keep Paperclip's behaviour.
 */
export function ForkShellProvider({ children }: { children?: ReactNode }) {
  return createElement(ForkShellContext.Provider, { value: FORK_SHELL_ENABLED }, children);
}

/** True inside the fork shell while the switch is on. */
export function useForkShellActive(): boolean {
  return useContext(ForkShellContext);
}

/** The upstream path, or Bina when it is Paperclip's dashboard home and the fork shell is on. */
export function useForkHomePath(upstreamPath: string = UPSTREAM_HOME_PATH): string {
  return resolveForkHomePath(useForkShellActive(), upstreamPath);
}

/** Set once this browser's remembered "last page" of every company moved from the old dashboard to Bina. */
export const FORK_HOME_MIGRATION_KEY = "paperclip.fork.homePathsMigrated";

type MarkerStorage = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): MarkerStorage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * The last-page memory (`paperclip.companyPaths`) kept the old dashboard for
 * most people. Once per browser, a remembered dashboard becomes Bina; after that
 * a deliberate visit to "Eski pano" is remembered as usual. `persist` stores the
 * moved paths (only called when one moved). Storage errors keep the paths as
 * they are.
 */
export function migrateRememberedHomePaths(
  paths: Record<string, string>,
  persist: (paths: Record<string, string>) => void,
  storage: MarkerStorage | null = browserStorage(),
): Record<string, string> {
  if (!FORK_SHELL_ENABLED || !storage) return paths;
  try {
    if (storage.getItem(FORK_HOME_MIGRATION_KEY) === "1") return paths;
    let changed = false;
    const next: Record<string, string> = {};
    for (const [companyId, path] of Object.entries(paths)) {
      if (typeof path === "string" && isUpstreamHome(path) && path.startsWith("/")) {
        next[companyId] = FORK_HOME_PATH;
        changed = true;
      } else {
        next[companyId] = path;
      }
    }
    if (changed) persist(next);
    storage.setItem(FORK_HOME_MIGRATION_KEY, "1");
    return next;
  } catch {
    return paths;
  }
}
