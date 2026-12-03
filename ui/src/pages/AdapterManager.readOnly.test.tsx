// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";
import { AdapterManager } from "./AdapterManager";

/**
 * Fork (read-only Sunucu pages, owner decision 2026-12-03): company owners and
 * admins see the adapters, but only the server admin installs, hides, reloads,
 * reinstalls or removes one.
 */

const mockAdaptersApi = vi.hoisted(() => ({
  list: vi.fn(),
  install: vi.fn(),
  remove: vi.fn(),
  setDisabled: vi.fn(),
  setOverridePaused: vi.fn(),
  reload: vi.fn(),
  reinstall: vi.fn(),
}));

vi.mock("@/api/adapters", () => ({ adaptersApi: mockAdaptersApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompany: { id: "company-1", name: "Paperclip" }, selectedCompanyId: "company-1" }),
}));

const SERVER_ADMIN_ACCESS = {
  userId: "user-1",
  isInstanceAdmin: true,
  source: "session",
  companyIds: ["company-1"],
  memberships: [{ companyId: "company-1", membershipRole: "owner", status: "active" }],
};
const COMPANY_ADMIN_ACCESS = {
  ...SERVER_ADMIN_ACCESS,
  isInstanceAdmin: false,
  memberships: [{ companyId: "company-1", membershipRole: "admin", status: "active" }],
};

const capabilities = {
  supportsInstructionsBundle: false,
  supportsSkills: false,
  supportsLocalAgentJwt: false,
  requiresMaterializedRuntimeSkills: false,
  supportsAcp: false,
};

let container: HTMLDivElement;
let root: Root;

async function renderManager(boardAccess: Record<string, unknown>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(queryKeys.access.currentBoardAccess, boardAccess);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AdapterManager />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function buttonTitled(title: string) {
  return container.querySelector<HTMLButtonElement>(`button[title="${title}"]`);
}

function buttonWithText(text: string) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === text);
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  mockAdaptersApi.list.mockResolvedValue([
    { type: "claude_local", label: "claude_local", source: "builtin", modelsCount: 3, loaded: true, disabled: false, capabilities },
    {
      type: "example_external",
      label: "example_external",
      source: "external",
      modelsCount: 1,
      loaded: true,
      disabled: false,
      capabilities,
      packageName: "@example/adapter",
      isLocalPath: false,
    },
  ]);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe("AdapterManager on the read-only Sunucu pages", () => {
  it("shows a company admin the adapters with a read-only note and no action control", async () => {
    await renderManager(COMPANY_ADMIN_ACCESS);

    expect(container.textContent).toContain("example_external");
    expect(container.querySelector('[data-testid="server-settings-read-only"]')).not.toBeNull();
    expect(buttonWithText("Install Adapter")).toBeUndefined();
    expect(buttonTitled("Hide from agent menus")).toBeNull();
    expect(buttonTitled("Remove adapter")).toBeNull();
    expect(buttonTitled("Reload adapter (hot-swap)")).toBeNull();
    expect(buttonTitled("Reinstall adapter (pull latest from npm)")).toBeNull();
  });

  it("keeps every control for the server admin", async () => {
    await renderManager(SERVER_ADMIN_ACCESS);

    expect(container.querySelector('[data-testid="server-settings-read-only"]')).toBeNull();
    expect(buttonWithText("Install Adapter")).toBeDefined();
    expect(buttonTitled("Hide from agent menus")).not.toBeNull();
    expect(buttonTitled("Remove adapter")).not.toBeNull();
  });
});
