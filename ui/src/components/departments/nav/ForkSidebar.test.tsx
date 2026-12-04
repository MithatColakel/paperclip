// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DepartmentSummary } from "@paperclipai/shared";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { i18n } from "../../../i18n";
import { ForkShellProvider } from "../../../lib/fork-home";
import { financeAccess } from "../finance/finance-test-fixtures";
import { ForkMenuModeRow } from "./ForkMenuModeRow";
import { MENU_MODE_STORAGE_KEY } from "./menu-mode-store";

/**
 * Fork (UI tour A2, UX list A): the left menu inside the fork shell, for the
 * four roles (owner, admin, decider, member) in a company with rooms and one
 * without. Outside the fork shell the upstream menu stays.
 */

const mocks = vi.hoisted(() => ({
  departmentsList: vi.fn(),
  decisionCenter: vi.fn(),
  // Fork (Kararlarım): the cross-company count and the person's companies.
  myDecisionCounts: vi.fn(),
  companies: undefined as Array<{ id: string; issuePrefix: string; name: string; status: string }> | undefined,
  access: vi.fn(),
  // Fork (finance): the menu's Finans access read (its rows are covered in finance/FinanceNav.test.tsx).
  financeAccess: vi.fn(),
  experimental: vi.fn(),
  inboxBadge: { inbox: 3, failedRuns: 0 },
  sidebar: { isMobile: false, collapsed: false, peeking: false, setSidebarOpen: () => {} },
}));

vi.mock("@/api/departments", () => ({
  departmentsApi: { list: mocks.departmentsList, decisionCenter: mocks.decisionCenter, myDecisionCounts: mocks.myDecisionCounts },
}));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: { access: mocks.financeAccess } }));
// Fork (Talepler): the menu's request count.
vi.mock("@/api/requests", () => ({
  requestsApi: { counts: vi.fn(async () => ({ companyId: "c", open: 3, waitingOnMe: 2 })) },
  requestKeys: { counts: (companyId: string) => ["requests", companyId, "counts"] },
}));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: { getCurrentBoardAccess: mocks.access },
}));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getExperimental: mocks.experimental } }));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { liveRunsForCompany: vi.fn(async () => []) } }));
vi.mock("@/api/attention", () => ({ attentionApi: { list: vi.fn(async () => ({ items: [] })) } }));
vi.mock("@/api/auth", () => ({ authApi: { getSession: vi.fn(async () => ({ user: { id: "u" }, session: { userId: "u" } })) } }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: mocks.companies,
  }),
}));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("@/context/SidebarContext", () => ({
  useSidebar: () => mocks.sidebar,
}));
vi.mock("@/hooks/useInboxBadge", () => ({ useInboxBadge: () => mocks.inboxBadge }));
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
  useLocation: () => ({ pathname: "/TES/building", search: "", hash: "" }),
}));
vi.mock("@/plugins/slots", () => ({
  PluginSlotOutlet: ({ slotTypes }: { slotTypes: string[] }) => <div data-plugin-slot={slotTypes.join(",")} />,
}));
vi.mock("@/plugins/launchers", () => ({
  PluginLauncherOutlet: ({ placementZones }: { placementZones: string[] }) => <div data-plugin-launcher={placementZones.join(",")} />,
}));
vi.mock("@/components/SidebarCompanyMenu", () => ({ SidebarCompanyMenu: () => null }));
vi.mock("@/components/SidebarAgents", () => ({ SidebarAgents: () => <div data-testid="sidebar-agents" /> }));
vi.mock("@/components/SidebarProjects", () => ({ SidebarProjects: () => null }));
vi.mock("@/components/SidebarStarredProjects", () => ({ SidebarStarredProjects: () => <div data-testid="starred-projects" /> }));
vi.mock("@/components/SidebarRecentTasks", () => ({ SidebarRecentTasks: () => <div data-testid="recent-tasks" /> }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Role = "owner" | "admin" | "decider" | "member";
const USER: Record<Role, string> = { owner: "owner-1", admin: "admin-1", decider: "decider-1", member: "member-1" };

/** Finans is off and the viewer has no Finans role: the menu shows none of its rows. */
const FINANCE_OFF = financeAccess({
  enabled: false,
  role: "none",
  tabs: [],
  can: { setBudget: false, requestBudget: false, draftBudget: false, mapCampaigns: false, openOverrunCard: false, openStopCard: false },
  counts: null,
});

function room(key: string, name: string, members: DepartmentSummary["members"]): DepartmentSummary {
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
    categories: [],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
  };
}

const ROOMS = [
  room("yonetim", "Yönetim", [{ userId: "owner-1", name: "Sahip", role: "decider" }]),
  room("teknoloji", "Teknoloji", [{ userId: "decider-1", name: "Karar veren", role: "decider" }]),
  room("pazarlama", "Pazarlama", [{ userId: "member-1", name: "Üye", role: "member" }]),
  room("kreatif", "Kreatif", []),
];

function setRooms(enabled: boolean) {
  mocks.departmentsList.mockResolvedValue({
    companyId: "company-1",
    enabled,
    departments: enabled ? ROOMS : [],
    categoryRoutes: {},
  });
}

function setRole(role: Role) {
  mocks.access.mockResolvedValue({
    user: null,
    userId: USER[role],
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [
      {
        companyId: "company-1",
        membershipRole: role === "owner" ? "owner" : role === "admin" ? "admin" : "member",
        status: "active",
      },
    ],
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
  // Query results reach React on a later tick: wait until the fork menu knows the role and the rooms.
  if (container.querySelector("[data-fork-nav]") || mocks.access.mock.calls.length > 0) {
    await act(async () => {
      await vi.waitFor(() => {
        const nav = container.querySelector("[data-fork-nav]");
        expect(nav?.getAttribute("data-menu-role")).toBeTruthy();
        expect(nav?.getAttribute("data-menu-rooms")).toBeTruthy();
      });
    });
  }
}

const forkNav = () => container.querySelector("[data-fork-nav]");
const mainLinks = () =>
  [...container.querySelectorAll('[data-fork-nav-group="main"] a')].map((anchor) => anchor.getAttribute("href"));
const link = (href: string) => container.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
const roomLinks = () =>
  [...container.querySelectorAll('nav a[href^="/rooms/"]')].map((anchor) => anchor.getAttribute("href"));
const moreButton = () =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("Daha fazla"));

describe("the fork's left menu", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    mocks.departmentsList.mockReset();
    mocks.decisionCenter.mockReset();
    mocks.access.mockReset();
    mocks.financeAccess.mockReset();
    mocks.financeAccess.mockResolvedValue(FINANCE_OFF);
    mocks.experimental.mockReset();
    mocks.experimental.mockResolvedValue({ enableAgentChat: true });
    mocks.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "mine",
      items: [],
      counts: { mine: 5, all: 9, byDepartment: { teknoloji: 2, pazarlama: 1 }, unrouted: 0 },
    });
    mocks.inboxBadge = { inbox: 3, failedRuns: 0 };
    mocks.sidebar = { isMobile: false, collapsed: false, peeking: false, setSidebarOpen: () => {} };
    mocks.myDecisionCounts.mockReset();
    mocks.companies = undefined;
    window.localStorage.removeItem(MENU_MODE_STORAGE_KEY);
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

  describe("with rooms", () => {
    beforeEach(() => setRooms(true));

    it("gives the owner the full menu, every room and a closed Daha fazla", async () => {
      setRole("owner");
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(forkNav()).not.toBeNull();
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/roadmap", "/agent-work", "/inbox", "/creative", "/routines", "/chats"]);
      expect(container.querySelector('[data-fork-nav-group="main"] [data-plugin-slot="sidebar"]')).not.toBeNull();
      expect(roomLinks()).toEqual(["/rooms/yonetim", "/rooms/teknoloji", "/rooms/pazarlama", "/rooms/kreatif"]);
      // Karar merkezi: the dark badge with my decisions; the rooms: light badges with each room's decisions.
      expect(link("/decision-center")?.textContent).toBe("Karar merkezi5");
      // Fork (Talepler): the requests waiting for me.
      expect(link("/requests")?.textContent).toBe("Talepler2");
      // A light count is read with its noun, never as a bare number.
      expect(link("/rooms/teknoloji")?.textContent).toBe("Teknoloji22 karar bekliyor");
      expect(link("/rooms/teknoloji")?.querySelector(".sr-only")?.textContent).toBe("2 karar bekliyor");
      expect(link("/rooms/kreatif")?.textContent).toBe("Kreatif");
      expect(link("/inbox")?.textContent).toBe("Gelen kutusu33 okunmamış");
      // A long room name wraps onto a second line instead of being cut.
      expect(
        [...(link("/rooms/teknoloji")?.querySelectorAll("span") ?? [])].some((span) =>
          span.className.includes("line-clamp-2"),
        ),
      ).toBe(true);
      // Paperclip's other pages wait, closed, under Daha fazla; the live agents and recent tasks are gone.
      expect(moreButton()?.getAttribute("aria-expanded")).toBe("false");
      expect(link("/issues")?.closest("[hidden]")).not.toBeNull();
      expect(container.querySelector('[data-testid="sidebar-agents"]')).toBeNull();
      expect(container.querySelector('[data-testid="recent-tasks"]')).toBeNull();
    });

    it("opens Daha fazla with the moved pages and the old dashboard", async () => {
      setRole("admin");
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      await act(async () => moreButton()?.click());
      expect(moreButton()?.getAttribute("aria-expanded")).toBe("true");
      const moved = container.querySelector('[data-fork-nav-group="more"]')!;
      const hrefs = [...moved.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href"));
      expect(hrefs).toEqual([
        "/issues",
        "/projects",
        "/artifacts",
        "/agents",
        "/skills",
        "/apps",
        "/activity",
        "/dashboard",
      ]);
      expect(link("/dashboard")?.textContent).toBe("Eski pano");
      expect(link("/issues")?.closest("[hidden]")).toBeNull();
      expect(container.querySelector('[data-testid="starred-projects"]')).not.toBeNull();
    });

    it("gives a decider the simple menu: decisions, Bina, inbox, roadmap, their rooms and chat", async () => {
      setRole("decider");
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/inbox", "/roadmap", "/chats"]);
      expect(roomLinks()).toEqual(["/rooms/teknoloji"]);
      expect(moreButton()).toBeUndefined();
      expect(container.querySelector('[data-plugin-slot="sidebar"]')).toBeNull();
    });

    it("gives a member the simple menu without chat", async () => {
      setRole("member");
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/inbox", "/roadmap"]);
      expect(roomLinks()).toEqual(["/rooms/pazarlama"]);
      expect(moreButton()).toBeUndefined();
    });

    it("lets a member switch to the full menu in the account menu (still no Daha fazla)", async () => {
      setRole("member");
      await render(
        <ForkShellProvider>
          <Sidebar />
          <ForkMenuModeRow />
        </ForkShellProvider>,
      );
      // The account menu row has its own observer of the access read, which can answer a tick after the menu's:
      // wait for the row instead of reading it at once.
      const modeButton = (label: string) =>
        [...container.querySelectorAll<HTMLButtonElement>('[data-testid="fork-menu-mode-row"] button')].find(
          (button) => button.textContent === label,
        );
      await act(async () => {
        await vi.waitFor(() => expect(modeButton("Tam")).toBeDefined());
      });
      const full = modeButton("Tam")!;
      expect(full.getAttribute("aria-pressed")).toBe("false");
      await act(async () => full.click());
      expect(JSON.parse(window.localStorage.getItem(MENU_MODE_STORAGE_KEY) ?? "{}")).toEqual({ "member-1": "full" });
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/roadmap", "/agent-work", "/inbox", "/creative", "/routines"]);
      expect(roomLinks()).toHaveLength(4);
      expect(moreButton()).toBeUndefined();
      // Back to the role's own default forgets the choice.
      const simple = modeButton("Sade")!;
      await act(async () => simple.click());
      expect(JSON.parse(window.localStorage.getItem(MENU_MODE_STORAGE_KEY) ?? "{}")).toEqual({});
      expect(roomLinks()).toEqual(["/rooms/pazarlama"]);
    });

    it("builds the owner's menu when the access read fails (the server still decides what opens)", async () => {
      mocks.access.mockRejectedValue(new Error("down"));
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(forkNav()?.getAttribute("data-menu-role")).toBe("unknown");
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/roadmap", "/agent-work", "/inbox", "/creative", "/routines", "/chats"]);
      expect(container.querySelector('[data-fork-nav-group="main"] [data-plugin-slot="sidebar"]')).not.toBeNull();
      expect(roomLinks()).toHaveLength(4);
      expect(moreButton()).toBeDefined();
    });

    it("puts Görevler, with the inbox's count, in the inbox's place when the inbox is a view of Tasks", async () => {
      setRole("owner");
      mocks.experimental.mockResolvedValue({ enableAgentChat: true, enableCombinedInboxTasks: true });
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      await act(async () => {
        await vi.waitFor(() => expect(mainLinks()).toContain("/issues"));
      });
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/roadmap", "/agent-work", "/issues", "/creative", "/routines", "/chats"]);
      expect(link("/issues")?.textContent).toBe("Görevler3");
      expect(link("/inbox")).toBeNull();
      // Not a second time under "Daha fazla".
      expect(container.querySelectorAll('a[href="/issues"]')).toHaveLength(1);
    });

    it("keeps the light counts as dots in the icon rail", async () => {
      setRole("owner");
      mocks.sidebar = { ...mocks.sidebar, collapsed: true };
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(link("/rooms/teknoloji")?.getAttribute("aria-label")).toBe("Teknoloji, 2 karar bekliyor");
      expect(link("/inbox")?.getAttribute("aria-label")).toBe("Gelen kutusu, 3 okunmamış");
      expect(link("/rooms/kreatif")?.getAttribute("aria-label")).toBeNull();
      // The dot sits on the icon next to the room's colour; the count's text is not drawn in the rail.
      const iconSlot = (href: string) => link(href)?.querySelector('[data-slot="sidebar-nav-icon"]');
      expect(iconSlot("/rooms/teknoloji")?.children).toHaveLength(2);
      expect(iconSlot("/rooms/kreatif")?.children).toHaveLength(1);
      expect(link("/rooms/teknoloji")?.textContent).toBe("Teknoloji");
    });

    it("leaves approvals to the Karar merkezi badge: the inbox shows a red count only for failed runs", async () => {
      setRole("owner");
      mocks.inboxBadge = { inbox: 2, failedRuns: 1 };
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      const inbox = link("/inbox")!;
      expect(inbox.textContent).toBe("Gelen kutusu2");
      expect(inbox.querySelector('[data-slot="sidebar-icon-alert-badge"]')).not.toBeNull();
    });
  });

  describe("without rooms", () => {
    beforeEach(() => setRooms(false));

    it.each(["owner", "admin"] as const)("offers the %s to set the rooms up", async (role) => {
      setRole(role);
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(link("/company/settings/rooms?setup=1")?.textContent).toBe("Odaları kur");
      expect(container.querySelector('[data-testid="fork-nav-rooms-not-set-up"]')).toBeNull();
      expect(mainLinks()).toContain("/roadmap");
      expect(moreButton()).toBeDefined();
      // The Karar merkezi badge is read without rooms too (decisions go to the owners).
      expect(link("/decision-center")?.textContent).toBe("Karar merkezi5");
    });

    it.each(["decider", "member"] as const)("tells a %s the rooms are not set up yet", async (role) => {
      setRole(role);
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(container.querySelector('[data-testid="fork-nav-rooms-not-set-up"]')?.textContent).toBe(
        "Odalar henüz kurulmadı",
      );
      expect(link("/company/settings/rooms?setup=1")).toBeNull();
      expect(moreButton()).toBeUndefined();
      // Nobody decides in a room, so a plain member and a would-be decider both get the member's menu.
      expect(mainLinks()).toEqual(["/decision-center", "/requests", "/building", "/inbox", "/roadmap"]);
    });
  });

  describe("Kararlarım: every company's decisions", () => {
    beforeEach(() => {
      setRooms(true);
      setRole("owner");
    });

    it("shows the all-companies row with every company's count to a person in more than one company", async () => {
      mocks.companies = [
        { id: "company-1", issuePrefix: "TES", name: "Test", status: "active" },
        { id: "company-2", issuePrefix: "IKI", name: "İkinci örnek", status: "active" },
      ];
      mocks.myDecisionCounts.mockResolvedValue({
        total: 7,
        companies: [
          { companyId: "company-1", mine: 5, urgent: 1, oldestAt: "2026-11-27T08:00:00.000Z" },
          { companyId: "company-2", mine: 2, urgent: 0, oldestAt: "2026-11-28T08:00:00.000Z" },
        ],
      });
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      await act(async () => {
        await vi.waitFor(() => expect(link("/my-decisions")).not.toBeNull());
      });
      expect(link("/my-decisions")?.textContent).toBe("Kararlarım: tüm şirketler7");
      // The selected company's own Karar merkezi keeps its own count.
      expect(link("/decision-center")?.textContent).toBe("Karar merkezi5");
      expect(mocks.myDecisionCounts).toHaveBeenCalledTimes(1);
    });

    it("shows no such row and reads nothing for a person in one company", async () => {
      mocks.companies = [
        { id: "company-1", issuePrefix: "TES", name: "Test", status: "active" },
        { id: "company-3", issuePrefix: "ARS", name: "Arşivli örnek", status: "archived" },
      ];
      await render(
        <ForkShellProvider>
          <Sidebar />
        </ForkShellProvider>,
      );
      expect(link("/my-decisions")).toBeNull();
      expect(mocks.myDecisionCounts).not.toHaveBeenCalled();
    });
  });

  it("keeps Paperclip's menu outside the fork shell and reads nothing for it", async () => {
    setRooms(true);
    setRole("owner");
    await render(<Sidebar />);
    expect(forkNav()).toBeNull();
    expect(link("/dashboard")?.textContent).toContain("Pano");
    expect(container.querySelector('[data-testid="sidebar-agents"]')).not.toBeNull();
    // The fork menu's own read (the board access snapshot) is not made.
    expect(mocks.access).not.toHaveBeenCalled();
  });
});
