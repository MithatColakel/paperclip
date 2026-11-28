// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCompanyPageMemory } from "@/hooks/useCompanyPageMemory";
import { FORK_HOME_MIGRATION_KEY } from "../../../lib/fork-home";

/**
 * Fork (UI tour A1): switching company goes to that company's last page; with
 * nothing remembered it opens Bina, and a dashboard remembered before the
 * change becomes Bina once.
 */

const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  pathname: "/TES/building",
  company: {
    companies: [
      { id: "company-1", issuePrefix: "TES", name: "Test" },
      { id: "company-2", issuePrefix: "AJA", name: "Ajansız" },
    ],
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" } as { id: string; issuePrefix: string; name: string },
    selectionSource: "bootstrap",
  },
}));

vi.mock("@/lib/router", () => ({
  useLocation: () => ({ pathname: state.pathname, search: "", hash: "" }),
  useNavigate: () => state.navigate,
}));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => state.company }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATHS_KEY = "paperclip.companyPaths";

function Probe() {
  useCompanyPageMemory();
  return null;
}

let container: HTMLDivElement;
let root: Root;

async function switchTo(companyId: string, issuePrefix: string) {
  state.company = {
    ...state.company,
    selectedCompanyId: companyId,
    selectedCompany: { id: companyId, issuePrefix, name: issuePrefix },
    selectionSource: "manual",
  };
  await act(async () => root.render(<Probe />));
}

describe("the last-page memory with Bina as home", () => {
  beforeEach(async () => {
    window.localStorage.removeItem(PATHS_KEY);
    window.localStorage.removeItem(FORK_HOME_MIGRATION_KEY);
    state.navigate.mockReset();
    state.pathname = "/TES/building";
    state.company = {
      ...state.company,
      selectedCompanyId: "company-1",
      selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
      selectionSource: "bootstrap",
    };
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("opens Bina for a company with no remembered page", async () => {
    await act(async () => root.render(<Probe />));
    await switchTo("company-2", "AJA");
    expect(state.navigate).toHaveBeenLastCalledWith("/AJA/building", { replace: true });
  });

  it("turns a dashboard remembered before the change into Bina, once", async () => {
    window.localStorage.setItem(PATHS_KEY, JSON.stringify({ "company-2": "/dashboard", "company-1": "/roadmap" }));
    await act(async () => root.render(<Probe />));
    await switchTo("company-2", "AJA");
    expect(state.navigate).toHaveBeenLastCalledWith("/AJA/building", { replace: true });
    expect(window.localStorage.getItem(FORK_HOME_MIGRATION_KEY)).toBe("1");

    // After that, a deliberate visit to "Eski pano" is remembered as it is.
    window.localStorage.setItem(PATHS_KEY, JSON.stringify({ "company-1": "/dashboard" }));
    await switchTo("company-1", "TES");
    expect(state.navigate).toHaveBeenLastCalledWith("/TES/dashboard", { replace: true });
  });

  it("keeps any other remembered page", async () => {
    window.localStorage.setItem(PATHS_KEY, JSON.stringify({ "company-2": "/roadmap?view=list" }));
    await act(async () => root.render(<Probe />));
    await switchTo("company-2", "AJA");
    expect(state.navigate).toHaveBeenLastCalledWith("/AJA/roadmap?view=list", { replace: true });
  });
});
