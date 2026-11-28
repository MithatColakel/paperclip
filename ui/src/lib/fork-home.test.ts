// @vitest-environment jsdom

import { createElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sanitizeRememberedPathForCompany } from "./company-page-memory";
import {
  FORK_HOME_MIGRATION_KEY,
  FORK_HOME_PATH,
  ForkShellProvider,
  forkHomeOr,
  migrateRememberedHomePaths,
  resolveForkHomePath,
  useForkHomePath,
  useForkShellActive,
} from "./fork-home";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    values,
  };
}

describe("the fork's home", () => {
  it("opens on Bina while the switch is on", () => {
    expect(FORK_HOME_PATH).toBe("/building");
    expect(forkHomeOr("/dashboard")).toBe("/building");
    expect(forkHomeOr("dashboard")).toBe("/building");
  });

  it("turns only the dashboard into Bina, and only inside the fork shell", () => {
    expect(resolveForkHomePath(true, "/dashboard")).toBe("/building");
    expect(resolveForkHomePath(true, "dashboard")).toBe("/building");
    expect(resolveForkHomePath(true, "/dashboard?tab=x")).toBe("/building");
    expect(resolveForkHomePath(true, "/apps")).toBe("/apps");
    expect(resolveForkHomePath(true, "/dashboard/live")).toBe("/dashboard/live");
    expect(resolveForkHomePath(false, "/dashboard")).toBe("/dashboard");
  });

  it("lets the page memory fall back to Bina; upstream callers keep the dashboard", () => {
    expect(sanitizeRememberedPathForCompany({ path: null, companyPrefix: "TES", fallbackPath: "/building" })).toBe(
      "/building",
    );
    expect(sanitizeRememberedPathForCompany({ path: "/issues/AJA-3", companyPrefix: "TES", fallbackPath: "/building" })).toBe(
      "/building",
    );
    expect(sanitizeRememberedPathForCompany({ path: null, companyPrefix: "TES" })).toBe("/dashboard");
    expect(sanitizeRememberedPathForCompany({ path: "/roadmap", companyPrefix: "TES", fallbackPath: "/building" })).toBe(
      "/roadmap",
    );
  });
});

describe("migrateRememberedHomePaths", () => {
  it("turns a remembered dashboard into Bina once and keeps every other page", () => {
    const storage = memoryStorage();
    const persist = vi.fn();
    const paths = { tes: "/dashboard", aja: "/roadmap", soh: "/dashboard?view=x", old: "/dashboard/live" };
    expect(migrateRememberedHomePaths(paths, persist, storage)).toEqual({
      tes: "/building",
      aja: "/roadmap",
      soh: "/building",
      old: "/dashboard/live",
    });
    expect(persist).toHaveBeenCalledWith({ tes: "/building", aja: "/roadmap", soh: "/building", old: "/dashboard/live" });
    expect(storage.values.get(FORK_HOME_MIGRATION_KEY)).toBe("1");

    // A deliberate visit to "Eski pano" after that is remembered as it is.
    persist.mockClear();
    expect(migrateRememberedHomePaths({ tes: "/dashboard" }, persist, storage)).toEqual({ tes: "/dashboard" });
    expect(persist).not.toHaveBeenCalled();
  });

  it("marks the browser even when nothing was remembered yet", () => {
    const storage = memoryStorage();
    const persist = vi.fn();
    expect(migrateRememberedHomePaths({}, persist, storage)).toEqual({});
    expect(persist).not.toHaveBeenCalled();
    expect(storage.values.get(FORK_HOME_MIGRATION_KEY)).toBe("1");
    expect(migrateRememberedHomePaths({ tes: "/dashboard" }, persist, storage)).toEqual({ tes: "/dashboard" });
  });

  it("leaves the paths alone when storage fails or is missing", () => {
    const persist = vi.fn();
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => undefined,
    };
    expect(migrateRememberedHomePaths({ tes: "/dashboard" }, persist, broken)).toEqual({ tes: "/dashboard" });
    expect(migrateRememberedHomePaths({ tes: "/dashboard" }, persist, null)).toEqual({ tes: "/dashboard" });
    expect(persist).not.toHaveBeenCalled();
  });
});

describe("ForkShellProvider", () => {
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    container?.remove();
    container = null;
  });

  function Probe() {
    const active = useForkShellActive();
    const home = useForkHomePath();
    const other = useForkHomePath("/apps");
    return createElement("span", null, `${String(active)}|${home}|${other}`);
  }

  it("turns the fork shell on below it and leaves everything else upstream", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement("div", null, createElement(Probe), createElement(ForkShellProvider, null, createElement(Probe))));
    });
    expect(container.textContent).toBe("false|/dashboard|/appstrue|/building|/apps");
    await act(async () => root.unmount());
  });
});
