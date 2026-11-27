// @vitest-environment jsdom

import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/queryKeys";
import { CompanySettingsNav, getCompanySettingsTab } from "./CompanySettingsNav";

let currentPathname = "/company/settings";
const navigateMock = vi.hoisted(() => vi.fn());
const pageTabBarMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/router", () => ({
  useLocation: () => ({ pathname: currentPathname, search: "", hash: "" }),
  useNavigate: () => navigateMock,
}));

vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: { children: React.ReactNode }) => <div data-testid="tabs-root">{children}</div>,
}));

vi.mock("@/components/PageTabBar", () => ({
  PageTabBar: (props: {
    items: Array<{ value: string; label: string }>;
    value?: string;
    onValueChange?: (value: string) => void;
  }) => {
    pageTabBarMock(props);

    return (
      <div>
        <div data-testid="active-tab">{props.value}</div>
        <button type="button" onClick={() => props.onValueChange?.("secrets")}>
          switch-tab
        </button>
      </div>
    );
  },
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

describe("CompanySettingsNav", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    currentPathname = "/company/settings";
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it("maps company settings routes to the expected shared tab value", () => {
    expect(getCompanySettingsTab("/company/settings")).toBe("general");
    expect(getCompanySettingsTab("/PAP/company/settings")).toBe("general");
    expect(getCompanySettingsTab("/PAP/company/settings/connections")).toBe("connections");
    expect(getCompanySettingsTab("/company/settings/environments")).toBe("instance-environments");
    expect(getCompanySettingsTab("/company/export")).toBe("export");
    expect(getCompanySettingsTab("/PAP/company/export")).toBe("export");
    expect(getCompanySettingsTab("/company/import")).toBe("import");
    expect(getCompanySettingsTab("/PAP/company/import")).toBe("import");
    expect(getCompanySettingsTab("/company/settings/members")).toBe("members");
    expect(getCompanySettingsTab("/PAP/company/settings/members")).toBe("members");
    expect(getCompanySettingsTab("/company/settings/access")).toBe("members");
    expect(getCompanySettingsTab("/PAP/company/settings/access")).toBe("members");
    expect(getCompanySettingsTab("/company/settings/invites")).toBe("members");
    expect(getCompanySettingsTab("/PAP/company/settings/secrets")).toBe("secrets");
    expect(getCompanySettingsTab("/company/settings/instance/profile")).toBe("instance-profile");
    expect(getCompanySettingsTab("/PAP/company/settings/instance/general")).toBe("general");
    expect(getCompanySettingsTab("/company/settings/instance/environments")).toBe("instance-environments");
    expect(getCompanySettingsTab("/company/settings/instance/access")).toBe("instance-access");
    expect(getCompanySettingsTab("/PAP/company/settings/instance/access")).toBe("instance-access");
    expect(getCompanySettingsTab("/company/settings/instance/experimental")).toBe("instance-experimental");
    expect(getCompanySettingsTab("/PAP/company/settings/instance/plugins/example")).toBe("instance-plugins");
    expect(getCompanySettingsTab("/company/settings/instance/adapters")).toBe("instance-adapters");
    expect(getCompanySettingsTab("/PAP/company/settings/instance/ai-accounts")).toBe("instance-ai-accounts");
    expect(getCompanySettingsTab("/PAP/company/settings/claude-accounts")).toBe("claude-accounts");
    expect(getCompanySettingsTab("/company/settings/devices")).toBe("devices");
    expect(getCompanySettingsTab("/PAP/company/settings/agent-permissions")).toBe("agent-permissions");
    expect(getCompanySettingsTab("/PAP/company/settings/rooms")).toBe("rooms");
  });

  function renderNav(
    root: ReturnType<typeof createRoot>,
    hiddenSettings?: string[],
    cloud?: { managed: boolean },
    boardAccess?: { isInstanceAdmin: boolean; source: string },
    fastResponsesEnabled = true,
  ) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.instance.experimentalSettings, { enableFastResponses: fastResponsesEnabled });
    queryClient.setQueryData(queryKeys.health, {
      status: "ok",
      ...(hiddenSettings ? { hiddenSettings } : {}),
      ...(cloud ? { cloud } : {}),
    });
    if (boardAccess) queryClient.setQueryData(queryKeys.access.currentBoardAccess, boardAccess);
    root.render(
      <QueryClientProvider client={queryClient}>
        <CompanySettingsNav />
      </QueryClientProvider>,
    );
  }

  it("shows Connections while fast responses are disabled", async () => {
    const root = createRoot(container);
    await act(async () => { renderNav(root, undefined, undefined, undefined, false); });
    expect(pageTabBarMock.mock.calls.at(-1)?.[0]?.items).toContainEqual({ value: "connections", label: "Connections" });
    await act(async () => { root.unmount(); });
  });

  it("renders the active tab and navigates when a different tab is selected", async () => {
    currentPathname = "/PAP/company/settings/members";
    const root = createRoot(container);

    await act(async () => {
      renderNav(root);
    });

    expect(container.textContent).toContain("members");
    expect(pageTabBarMock).toHaveBeenCalledWith(
      expect.objectContaining({
        value: "members",
        items: [
          { value: "general", label: "General" },
          { value: "export", label: "Export" },
          { value: "import", label: "Import" },
          { value: "members", label: "Members" },
          { value: "rooms", label: "Rooms and decisions" },
          { value: "agent-permissions", label: "Agent permissions" },
          { value: "secrets", label: "Secrets" },
          { value: "instance-profile", label: "Profile" },
          { value: "instance-environments", label: "Environments" },
          { value: "claude-accounts", label: "Claude accounts" },
          { value: "devices", label: "Devices" },
          { value: "connections", label: "Connections" },
          { value: "instance-access", label: "Access" },
          { value: "instance-experimental", label: "Experimental" },
          { value: "instance-plugins", label: "Plugins" },
          { value: "instance-adapters", label: "Adapters" },
        ],
      }),
    );

    const button = container.querySelector("button");
    expect(button).not.toBeNull();

    await act(async () => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(navigateMock).toHaveBeenCalledWith("/company/settings/secrets");

    await act(async () => {
      root.unmount();
    });
  });

  it("offers the Devices & Claude accounts tab to instance admins only", async () => {
    currentPathname = "/PAP/company/settings/instance/ai-accounts";
    const root = createRoot(container);

    await act(async () => {
      renderNav(root, undefined, undefined, { isInstanceAdmin: true, source: "session" });
    });

    const adminTabs = pageTabBarMock.mock.calls.at(-1)?.[0];
    expect(adminTabs?.value).toBe("instance-ai-accounts");
    expect(adminTabs?.items).toContainEqual({ value: "instance-ai-accounts", label: "Devices & Claude accounts" });

    await act(async () => {
      root.unmount();
    });

    const memberRoot = createRoot(container);
    await act(async () => {
      renderNav(memberRoot, undefined, undefined, { isInstanceAdmin: false, source: "session" });
    });

    expect(pageTabBarMock.mock.calls.at(-1)?.[0]?.items?.map((item: { value: string }) => item.value))
      .not.toContain("instance-ai-accounts");

    await act(async () => {
      memberRoot.unmount();
    });
  });

  it("offers the Claude accounts and Devices tabs to every member", async () => {
    currentPathname = "/PAP/company/settings/devices";
    const root = createRoot(container);

    await act(async () => {
      renderNav(root, undefined, undefined, { isInstanceAdmin: false, source: "session" });
    });

    const memberTabs = pageTabBarMock.mock.calls.at(-1)?.[0];
    expect(memberTabs?.value).toBe("devices");
    expect(memberTabs?.items).toContainEqual({ value: "claude-accounts", label: "Claude accounts" });
    expect(memberTabs?.items).toContainEqual({ value: "devices", label: "Devices" });

    await act(async () => {
      root.unmount();
    });
  });

  it("filters operator-hidden tabs out of the tab bar", async () => {
    currentPathname = "/PAP/company/settings/members";
    const root = createRoot(container);

    await act(async () => {
      renderNav(root, ["instance.plugins"]);
    });

    const renderedValues = pageTabBarMock.mock.calls.at(-1)?.[0]?.items?.map(
      (item: { value: string }) => item.value,
    );
    expect(renderedValues).toEqual([
      "general",
      "export",
      "import",
      "members",
      "rooms",
      "agent-permissions",
      "secrets",
      "instance-profile",
      "instance-environments",
      "claude-accounts",
      "devices",
      "connections",
      "instance-access",
      "instance-experimental",
      "instance-adapters",
    ]);

    await act(async () => {
      root.unmount();
    });
  });

  it("filters operator-hidden company tabs out of the tab bar", async () => {
    currentPathname = "/PAP/company/settings/members";
    const root = createRoot(container);

    await act(async () => {
      renderNav(root, ["company.import", "company.secrets"]);
    });

    const renderedValues = pageTabBarMock.mock.calls.at(-1)?.[0]?.items?.map(
      (item: { value: string }) => item.value,
    );
    expect(renderedValues).not.toContain("import");
    expect(renderedValues).not.toContain("secrets");
    expect(renderedValues).toContain("export");
    expect(renderedValues).toContain("members");

    await act(async () => {
      root.unmount();
    });
  });

  it("suppresses the Import tab on a Cloud-managed instance", async () => {
    currentPathname = "/PAP/company/settings/members";
    const root = createRoot(container);

    await act(async () => {
      renderNav(root, undefined, { managed: true });
    });

    const renderedValues = pageTabBarMock.mock.calls.at(-1)?.[0]?.items?.map(
      (item: { value: string }) => item.value,
    );
    expect(renderedValues).not.toContain("import");
    expect(renderedValues).toContain("export");

    await act(async () => {
      root.unmount();
    });
  });
});
