// @vitest-environment jsdom

import { act, type KeyboardEventHandler, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessFinanceAccess, DepartmentSummary } from "@paperclipai/shared";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CommandPalette } from "@/components/CommandPalette";
import { Sidebar } from "@/components/Sidebar";
import { i18n } from "../../../i18n";
import { ForkShellProvider } from "../../../lib/fork-home";
import { ForkCommandPages } from "../nav/ForkCommandPages";
import { FINANCE_BUDGET_PATH, financeMenuTarget, financeSetupTarget } from "./finance-model";
import { financeAccess } from "./finance-test-fixtures";

/**
 * The owner's first Finans page and "Finans'ı kur" in this build: whichever tabs the build registers in
 * `FINANCE_TAB_PAGES` (the rule itself is pinned with explicit page maps in finance-model.test.ts).
 */
const OWNER_HOME = financeMenuTarget(financeAccess()) as string;
const OWNER_SETUP = financeSetupTarget(financeAccess({ enabled: false, counts: null })) as string;

/**
 * Fork (finance): the menu entries of doc §11.2. The "Finans" row (after "Yol haritası") for owners and marketing
 * deciders while the module is on, "Finans'ı kur" under "Daha fazla" for owners while it is off, and the costs row
 * read as "Ajan maliyeti" while it is on: in the fork menu (the phone drawer is the same menu), the legacy menu and
 * the command palette. "Daha fazla" opens by itself on /costs and /finance only while their row is in it.
 */

const mocks = vi.hoisted(() => ({
  departmentsList: vi.fn(),
  decisionCenter: vi.fn(),
  myDecisionCounts: vi.fn(),
  access: vi.fn(),
  financeAccess: vi.fn(),
  experimental: vi.fn(),
  issuesList: vi.fn(),
  issueLabels: vi.fn(),
  agentsList: vi.fn(),
  projectsList: vi.fn(),
  sidebar: { isMobile: false, collapsed: false, peeking: false, setSidebarOpen: () => {} },
  pathname: "/TES/building",
}));

vi.mock("@/api/departments", () => ({
  departmentsApi: { list: mocks.departmentsList, decisionCenter: mocks.decisionCenter, myDecisionCounts: mocks.myDecisionCounts },
}));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: { access: mocks.financeAccess } }));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: { getCurrentBoardAccess: mocks.access },
}));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getExperimental: mocks.experimental } }));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { liveRunsForCompany: vi.fn(async () => []) } }));
vi.mock("@/api/attention", () => ({ attentionApi: { list: vi.fn(async () => ({ items: [] })) } }));
vi.mock("@/api/auth", () => ({ authApi: { getSession: vi.fn(async () => ({ user: { id: "u" }, session: { userId: "u" } })) } }));
vi.mock("@/api/issues", () => ({ issuesApi: { list: mocks.issuesList, listLabels: mocks.issueLabels } }));
vi.mock("@/api/agents", () => ({ agentsApi: { list: mocks.agentsList } }));
vi.mock("@/api/projects", () => ({ projectsApi: { list: mocks.projectsList } }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: undefined,
  }),
}));
vi.mock("@/context/DialogContext", () => ({
  useDialog: () => ({ openNewIssue: vi.fn(), openNewAgent: vi.fn() }),
  useDialogActions: () => ({ openNewIssue: vi.fn(), openNewAgent: vi.fn() }),
}));
vi.mock("@/context/SidebarContext", () => ({ useSidebar: () => mocks.sidebar }));
vi.mock("@/hooks/useInboxBadge", () => ({ useInboxBadge: () => ({ inbox: 0, failedRuns: 0 }) }));
vi.mock("@/lib/router", () => ({
  NavLink: ({
    to,
    children,
    className,
    "aria-label": ariaLabel,
  }: {
    to: string;
    children: ReactNode;
    className?: string | ((state: { isActive: boolean }) => string);
    "aria-label"?: string;
  }) => (
    <a href={to} aria-label={ariaLabel} className={typeof className === "function" ? className({ isActive: false }) : className}>
      {children}
    </a>
  ),
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: mocks.pathname, search: "", hash: "" }),
}));
vi.mock("@/plugins/slots", () => ({
  PluginSlotOutlet: ({ slotTypes }: { slotTypes: string[] }) => <div data-plugin-slot={slotTypes.join(",")} />,
}));
vi.mock("@/plugins/launchers", () => ({
  PluginLauncherOutlet: ({ placementZones }: { placementZones: string[] }) => <div data-plugin-launcher={placementZones.join(",")} />,
}));
vi.mock("@/components/SidebarCompanyMenu", () => ({ SidebarCompanyMenu: () => null }));
vi.mock("@/components/SidebarAgents", () => ({ SidebarAgents: () => null }));
vi.mock("@/components/SidebarProjects", () => ({ SidebarProjects: () => null }));
vi.mock("@/components/SidebarStarredProjects", () => ({ SidebarStarredProjects: () => null }));
vi.mock("@/components/SidebarRecentTasks", () => ({ SidebarRecentTasks: () => null }));
vi.mock("@/components/Identity", () => ({ Identity: ({ name }: { name: string }) => <span>{name}</span> }));
vi.mock("@/components/ui/command", () => ({
  CommandDialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? <div>{children}</div> : null),
  CommandEmpty: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandInput: ({ value, onKeyDown }: { value: string; onKeyDown?: KeyboardEventHandler<HTMLInputElement> }) => (
    <input aria-label="Command search" value={value} readOnly onKeyDown={onKeyDown} />
  ),
  CommandItem: ({ children, onSelect }: { children: ReactNode; onSelect?: () => void }) => (
    <button type="button" data-command-item="" onClick={onSelect}>
      {children}
    </button>
  ),
  CommandList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandSeparator: () => <hr />,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type MenuRole = "owner" | "decider" | "member";
const USER: Record<MenuRole, string> = { owner: "owner-1", decider: "decider-1", member: "member-1" };

function room(key: string, name: string, members: DepartmentSummary["members"], categories: string[] = []): DepartmentSummary {
  return {
    id: `room-${key}`,
    companyId: "company-1",
    key,
    name,
    description: null,
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    leadAgent: null,
    members,
    agents: [],
    projects: [],
    categories,
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
  } as DepartmentSummary;
}

function setRole(role: MenuRole) {
  mocks.access.mockResolvedValue({
    user: null,
    userId: USER[role],
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: role === "owner" ? "owner" : "member", status: "active" }],
    source: "session",
    keyId: null,
  });
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(node: ReactNode) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <TooltipProvider>{node}</TooltipProvider>
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  });
  if (container.querySelector("[data-fork-nav]")) {
    await act(async () => {
      await vi.waitFor(() => {
        const nav = container.querySelector("[data-fork-nav]");
        expect(nav?.getAttribute("data-menu-role")).toBeTruthy();
        expect(nav?.getAttribute("data-menu-rooms")).toBeTruthy();
      });
    });
  }
}

/** Waits until the Finans access was answered (or refused) and reached the menu. */
async function settleFinance() {
  await act(async () => {
    await vi.waitFor(() => expect(mocks.financeAccess).toHaveBeenCalled());
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const mainLinks = () =>
  [...container.querySelectorAll('[data-fork-nav-group="main"] a')].map((anchor) => anchor.getAttribute("href"));
const moreLinks = () =>
  [...container.querySelectorAll('[data-fork-nav-group="more"] a')].map((anchor) => anchor.getAttribute("href"));
const link = (href: string) => container.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
const moreButton = () =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Daha fazla"));

describe("Finans in the menus", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    for (const fn of [mocks.departmentsList, mocks.decisionCenter, mocks.myDecisionCounts, mocks.access, mocks.financeAccess, mocks.experimental]) {
      fn.mockReset();
    }
    mocks.experimental.mockResolvedValue({ enableAgentChat: true });
    mocks.departmentsList.mockResolvedValue({
      companyId: "company-1",
      enabled: true,
      departments: [
        room("yonetim", "Yönetim", [{ userId: "owner-1", name: "Sahip", role: "decider" }]),
        room("pazarlama", "Pazarlama", [{ userId: "decider-1", name: "Karar veren", role: "decider" }], ["marketing"]),
        room("teknoloji", "Teknoloji", [{ userId: "member-1", name: "Üye", role: "member" }]),
      ],
      categoryRoutes: {},
    });
    mocks.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "mine",
      items: [],
      counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 },
    });
    mocks.issuesList.mockReset().mockResolvedValue([]);
    mocks.issueLabels.mockReset().mockResolvedValue([]);
    mocks.agentsList.mockReset().mockResolvedValue([]);
    mocks.projectsList.mockReset().mockResolvedValue([]);
    mocks.pathname = "/TES/building";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  async function renderForkMenu(role: MenuRole, access: BusinessFinanceAccess | Error) {
    setRole(role);
    if (access instanceof Error) mocks.financeAccess.mockRejectedValue(access);
    else mocks.financeAccess.mockResolvedValue(access);
    await render(
      <ForkShellProvider>
        <Sidebar />
      </ForkShellProvider>,
    );
    await settleFinance();
  }

  it("puts Finans right after Yol haritası for an owner while the module is on, and names the costs row", async () => {
    await renderForkMenu("owner", financeAccess());
    expect(mainLinks()).toEqual(["/decision-center", "/building", "/roadmap", OWNER_HOME, "/agent-work", "/inbox", "/chats"]);
    expect(link(OWNER_HOME)?.textContent).toBe("Finans");
    await act(async () => moreButton()?.click());
    expect(moreLinks()).toContain("/costs");
    expect(link("/costs")?.textContent).toBe("Ajan maliyeti");
    expect(container.textContent).not.toContain("Finans'ı kur");
    expect(mocks.financeAccess).toHaveBeenCalledWith("company-1");
  });

  it("hides the row while the module is off and offers its owner Finans'ı kur instead", async () => {
    await renderForkMenu("owner", financeAccess({ enabled: false, counts: null }));
    expect(mainLinks()).not.toContain(OWNER_SETUP);
    await act(async () => moreButton()?.click());
    expect(moreLinks()[0]).toBe(OWNER_SETUP);
    expect(link(OWNER_SETUP)?.textContent).toBe("Finans'ı kur");
    // The costs row is not renamed (nor added to Daha fazla) while Finans is off.
    expect(link("/costs")).toBeNull();
  });

  it("gives a marketing decider the Finans row after Yol haritası, opening Bütçe (phase 1b)", async () => {
    await renderForkMenu("decider", financeAccess({ role: "marketing_decider", tabs: ["budget"] }));
    expect(mainLinks()).toEqual(["/decision-center", "/building", "/inbox", "/roadmap", FINANCE_BUDGET_PATH, "/chats"]);
    expect(link(FINANCE_BUDGET_PATH)?.textContent).toBe("Finans");
  });

  it("shows a marketing decider no Finans row while the module is off", async () => {
    await renderForkMenu("decider", financeAccess({ enabled: false, role: "marketing_decider", tabs: [], counts: null }));
    expect(mainLinks()).toEqual(["/decision-center", "/building", "/inbox", "/roadmap", "/chats"]);
    expect(container.textContent).not.toContain("Finans");
  });

  it("shows nothing to a member without Finans", async () => {
    await renderForkMenu("member", financeAccess({ role: "none", tabs: [], counts: null }));
    expect(mainLinks()).toEqual(["/decision-center", "/building", "/inbox", "/roadmap"]);
    expect(container.textContent).not.toContain("Finans");
  });

  it("shows no Finans entry while its access cannot be read", async () => {
    await renderForkMenu("owner", new Error("down"));
    expect(mainLinks()).toEqual(["/decision-center", "/building", "/roadmap", "/agent-work", "/inbox", "/chats"]);
    await act(async () => moreButton()?.click());
    expect(container.textContent).not.toContain("Finans");
    expect(link("/costs")).toBeNull();
  });

  it("renames the legacy menu's costs row while the module is on", async () => {
    mocks.experimental.mockResolvedValue({ enableStreamlinedUi: false });
    mocks.financeAccess.mockResolvedValue(financeAccess({ role: "none", tabs: [], counts: null }));
    await render(<Sidebar />);
    await settleFinance();
    expect(link("/costs")?.textContent).toBe("Ajan maliyeti");
  });

  it("keeps the legacy menu's costs row as it is while the module is off", async () => {
    mocks.experimental.mockResolvedValue({ enableStreamlinedUi: false });
    mocks.financeAccess.mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    await render(<Sidebar />);
    await settleFinance();
    expect(link("/costs")?.textContent).toBe("Maliyetler");
  });

  it("names the costs page in the command palette after the module", async () => {
    mocks.financeAccess.mockResolvedValue(financeAccess());
    await render(<CommandPalette />);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    });
    await settleFinance();
    const items = () => [...container.querySelectorAll("[data-command-item]")].map((item) => item.textContent?.trim());
    await act(async () => {
      await vi.waitFor(() => expect(items()).toContain("Ajan maliyeti"));
    });
    expect(items()).not.toContain("Costs");
  });

  it("keeps Costs in the command palette while the module is off", async () => {
    mocks.financeAccess.mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    await render(<CommandPalette />);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    });
    await settleFinance();
    const items = [...container.querySelectorAll("[data-command-item]")].map((item) => item.textContent?.trim());
    expect(items).toContain("Costs");
    expect(items).not.toContain("Ajan maliyeti");
  });

  describe("Daha fazla opens by itself on a Finans page only while its row is in the group", () => {
    it("opens on /costs while the module is on (the Ajan maliyeti row lives there)", async () => {
      mocks.pathname = "/TES/costs";
      await renderForkMenu("owner", financeAccess());
      await act(async () => {
        await vi.waitFor(() => expect(moreButton()?.getAttribute("aria-expanded")).toBe("true"));
      });
      expect(link("/costs")?.textContent).toBe("Ajan maliyeti");
    });

    it("stays closed on /costs while the module is off (no costs row in the fork menu)", async () => {
      mocks.pathname = "/TES/costs";
      await renderForkMenu("owner", financeAccess({ enabled: false, counts: null }));
      expect(moreButton()?.getAttribute("aria-expanded")).toBe("false");
    });

    it("opens on a Finans page while the module is off (Finans'ı kur lives there)", async () => {
      mocks.pathname = "/TES/finance/sources";
      await renderForkMenu("owner", financeAccess({ enabled: false, counts: null }));
      await act(async () => {
        await vi.waitFor(() => expect(moreButton()?.getAttribute("aria-expanded")).toBe("true"));
      });
      expect(link(OWNER_SETUP)?.textContent).toBe("Finans'ı kur");
    });

    it("stays closed on a Finans page while the module is on (Finans is a row of the main group)", async () => {
      mocks.pathname = "/TES/finance/sources";
      await renderForkMenu("owner", financeAccess());
      expect(mainLinks()).toContain(OWNER_HOME);
      expect(moreButton()?.getAttribute("aria-expanded")).toBe("false");
    });
  });

  describe("the command palette's Finans entry", () => {
    const paletteItems = () => [...container.querySelectorAll("[data-command-item]")].map((item) => item.textContent?.trim());

    async function renderPalette(access: BusinessFinanceAccess | Error, open = true) {
      if (access instanceof Error) mocks.financeAccess.mockRejectedValue(access);
      else mocks.financeAccess.mockResolvedValue(access);
      const onGo = vi.fn();
      await render(
        <ForkShellProvider>
          <ForkCommandPages open={open} onGo={onGo} />
        </ForkShellProvider>,
      );
      if (open) {
        await settleFinance();
        await act(async () => {
          await vi.waitFor(() => expect(paletteItems()).toContain("Oda: Teknoloji"));
        });
      }
      return onGo;
    }

    it("lists Finans after Yol haritası with the menu row's target while the module is on", async () => {
      const onGo = await renderPalette(financeAccess());
      const items = paletteItems();
      expect(items.indexOf("Finans")).toBe(items.indexOf("Yol haritası") + 1);
      const finans = [...container.querySelectorAll<HTMLButtonElement>("[data-command-item]")].find(
        (item) => item.textContent?.trim() === "Finans",
      )!;
      await act(async () => finans.click());
      expect(onGo).toHaveBeenCalledWith(OWNER_HOME);
    });

    it("has no Finans entry while the module is off", async () => {
      await renderPalette(financeAccess({ enabled: false, counts: null }));
      expect(paletteItems()).not.toContain("Finans");
    });

    it("lists Finans for a marketing decider and opens Bütçe (phase 1b)", async () => {
      const onGo = await renderPalette(financeAccess({ role: "marketing_decider", tabs: ["budget"] }));
      const finans = [...container.querySelectorAll<HTMLButtonElement>("[data-command-item]")].find(
        (item) => item.textContent?.trim() === "Finans",
      );
      expect(finans).toBeDefined();
      await act(async () => finans!.click());
      expect(onGo).toHaveBeenCalledWith(FINANCE_BUDGET_PATH);
    });

    it("has no Finans entry for a marketing decider while the module is off", async () => {
      await renderPalette(financeAccess({ enabled: false, role: "marketing_decider", tabs: [], counts: null }));
      expect(paletteItems()).not.toContain("Finans");
    });

    it("has no Finans entry for a member without Finans", async () => {
      await renderPalette(financeAccess({ role: "none", tabs: [], counts: null }));
      expect(paletteItems()).not.toContain("Finans");
    });

    it("has no Finans entry while the access cannot be read", async () => {
      await renderPalette(new Error("down"));
      expect(paletteItems()).not.toContain("Finans");
    });

    it("reads nothing while the palette is closed", async () => {
      await renderPalette(financeAccess(), false);
      expect(mocks.financeAccess).not.toHaveBeenCalled();
      expect(paletteItems()).not.toContain("Finans");
    });
  });
});
