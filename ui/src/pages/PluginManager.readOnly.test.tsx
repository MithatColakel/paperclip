// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "../lib/queryKeys";
import { PluginManager } from "./PluginManager";

/**
 * Fork (read-only Sunucu pages, owner decision 2026-12-03): company owners and
 * admins see the plugin list, but only the server admin installs, enables,
 * disables or uninstalls a plugin.
 */

const mockPluginsApi = vi.hoisted(() => ({
  list: vi.fn(),
  listBundled: vi.fn(),
  install: vi.fn(),
  uninstall: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
}));

vi.mock("@/api/plugins", () => ({ pluginsApi: mockPluginsApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompany: { id: "company-1", name: "Paperclip" }, selectedCompanyId: "company-1" }),
}));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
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

const installedPlugin = {
  id: "plugin-1",
  pluginKey: "paperclip.mac-fleet",
  packageName: "@paperclipai/plugin-mac-fleet",
  packagePath: null,
  version: "0.8.4",
  status: "ready",
  categories: [],
  lastError: null,
  manifestJson: { displayName: "Mac Fleet", version: "0.8.4", description: "Macs as runners." },
};

let container: HTMLDivElement;
let root: Root;

async function renderManager(boardAccess: Record<string, unknown>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(queryKeys.access.currentBoardAccess, boardAccess);
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <PluginManager />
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
  mockPluginsApi.list.mockResolvedValue([installedPlugin]);
  mockPluginsApi.listBundled.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe("PluginManager on the read-only Sunucu pages", () => {
  it("shows a company admin the list with a read-only note and no install, power or uninstall control", async () => {
    await renderManager(COMPANY_ADMIN_ACCESS);

    expect(container.textContent).toContain("Mac Fleet");
    expect(container.querySelector('[data-testid="server-settings-read-only"]')).not.toBeNull();
    expect(container.textContent).toContain("Only the server admin can change this page; you can view it.");
    expect(buttonWithText("Install Plugin")).toBeUndefined();
    expect(buttonTitled("Disable")).toBeNull();
    expect(buttonTitled("Uninstall")).toBeNull();
    // Reading the plugin's own page stays possible.
    expect(container.querySelector('a[href="/company/settings/instance/plugins/plugin-1"]')).not.toBeNull();
  });

  it("keeps every control for the server admin", async () => {
    await renderManager(SERVER_ADMIN_ACCESS);

    expect(container.querySelector('[data-testid="server-settings-read-only"]')).toBeNull();
    expect(buttonWithText("Install Plugin")).toBeDefined();
    expect(buttonTitled("Disable")).not.toBeNull();
    expect(buttonTitled("Uninstall")).not.toBeNull();
  });
});
