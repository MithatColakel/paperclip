// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CompanySettingsSidebar } from "@/components/CompanySettingsSidebar";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { i18n } from "../../../i18n";
import { ForkShellProvider } from "../../../lib/fork-home";
import { financeAccess } from "../finance/finance-test-fixtures";
import { ForkCommandPages, useForkDashboardLabel } from "./ForkCommandPages";

/**
 * Fork (UI tour A4, A5, A6): the grouped settings menu, the phone's bottom
 * menu and the command palette's fork pages, inside the fork shell; outside it
 * Paperclip's own versions stay.
 */

const mocks = vi.hoisted(() => ({
  departmentsList: vi.fn(),
  decisionCenter: vi.fn(),
  // Fork (Kararlarım): the cross-company count and the person's companies.
  myDecisionCounts: vi.fn(),
  companies: undefined as Array<{ id: string; issuePrefix: string; name: string; status: string }> | undefined,
  pathname: "/TES/company/settings",
  access: vi.fn(),
  // Fork (finance): the palette's Finans access read (its entry is covered in finance/FinanceNav.test.tsx).
  financeAccess: vi.fn(),
  experimental: vi.fn(),
  openNewIssue: vi.fn(),
  setSidebarOpen: vi.fn(),
  inboxBadge: { inbox: 4, failedRuns: 0 },
}));

vi.mock("@/api/departments", () => ({
  departmentsApi: { list: mocks.departmentsList, decisionCenter: mocks.decisionCenter, myDecisionCounts: mocks.myDecisionCounts },
}));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: { getCurrentBoardAccess: mocks.access },
}));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: { access: mocks.financeAccess } }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getExperimental: mocks.experimental } }));
vi.mock("@/api/sidebarBadges", () => ({ sidebarBadgesApi: { get: vi.fn(async () => ({ joinRequests: 2 })) } }));
vi.mock("@/api/plugins", () => ({ pluginsApi: { list: vi.fn(async () => []) } }));
vi.mock("@/plugins/slots", () => ({ usePluginSlots: () => ({ slots: [], isLoading: false, errorMessage: null }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: mocks.companies,
  }),
}));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: mocks.openNewIssue }) }));
vi.mock("@/context/SidebarContext", () => ({
  useSidebar: () => ({
    isMobile: true,
    collapsed: false,
    peeking: false,
    sidebarOpen: false,
    setSidebarOpen: mocks.setSidebarOpen,
  }),
}));
vi.mock("@/hooks/useInboxBadge", () => ({ useInboxBadge: () => mocks.inboxBadge }));
vi.mock("@/lib/router", () => ({
  NavLink: ({
    to,
    children,
    className,
  }: {
    to: string;
    children: ReactNode | ((state: { isActive: boolean }) => ReactNode);
    className?: string | ((state: { isActive: boolean }) => string);
  }) => (
    <a href={to} className={typeof className === "function" ? className({ isActive: false }) : className}>
      {typeof children === "function" ? children({ isActive: false }) : children}
    </a>
  ),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: mocks.pathname, search: "", hash: "" }),
}));
vi.mock("@/components/ui/command", () => ({
  CommandGroup: ({ heading, children }: { heading: string; children: ReactNode }) => (
    <section data-heading={heading}>{children}</section>
  ),
  CommandItem: ({ onSelect, children }: { onSelect: () => void; children: ReactNode }) => (
    <button type="button" onClick={onSelect}>
      {children}
    </button>
  ),
  CommandSeparator: () => <hr />,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Finans is off and the viewer has no Finans role: no Finans entry shows. */
const FINANCE_OFF = financeAccess({
  enabled: false,
  role: "none",
  tabs: [],
  can: { setBudget: false, requestBudget: false, draftBudget: false, mapCampaigns: false, openOverrunCard: false, openStopCard: false },
  counts: null,
});

function setRooms(enabled: boolean) {
  mocks.departmentsList.mockResolvedValue({
    companyId: "company-1",
    enabled,
    departments: enabled
      ? [
          {
            id: "room-tek",
            key: "teknoloji",
            name: "Teknoloji",
            archivedAt: null,
            members: [{ userId: "decider-1", name: "Karar veren", role: "decider" }],
          },
          { id: "room-old", key: "eski", name: "Eski oda", archivedAt: "2026-11-01T00:00:00.000Z", members: [] },
        ]
      : [],
    categoryRoutes: {},
  });
}

function setAccess(role: "owner" | "member" | "decider", instanceAdmin = false) {
  mocks.access.mockResolvedValue({
    user: null,
    userId: role === "decider" ? "decider-1" : `${role}-1`,
    isInstanceAdmin: instanceAdmin,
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
}

async function until(check: () => void) {
  await act(async () => {
    await vi.waitFor(check);
  });
}

const groupLabels = () =>
  [...container.querySelectorAll('[data-fork-settings-nav] [data-slot="sidebar-group-label"]')].map((label) => label.textContent);
const link = (href: string) => container.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  for (const mock of [
    mocks.departmentsList,
    mocks.decisionCenter,
    mocks.myDecisionCounts,
    mocks.access,
    mocks.financeAccess,
    mocks.experimental,
    mocks.openNewIssue,
    mocks.setSidebarOpen,
  ]) {
    mock.mockReset();
  }
  mocks.financeAccess.mockResolvedValue(FINANCE_OFF);
  mocks.companies = undefined;
  mocks.pathname = "/TES/company/settings";
  mocks.experimental.mockResolvedValue({ enableAgentChat: true });
  mocks.decisionCenter.mockResolvedValue({
    companyId: "company-1",
    view: "mine",
    items: [],
    counts: { mine: 7, all: 7, byDepartment: {}, unrouted: 7 },
  });
  mocks.inboxBadge = { inbox: 4, failedRuns: 0 };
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

describe("settings menu (A4)", () => {
  it("groups the pages for an instance admin and goes back to Bina", async () => {
    setRooms(false);
    setAccess("owner", true);
    await render(
      <ForkShellProvider>
        <CompanySettingsSidebar />
      </ForkShellProvider>,
    );
    await until(() => expect(groupLabels()).toContain("Sunucu (yöneticiler)"));
    expect(groupLabels()).toEqual(["Kişisel", "Şirket", "Çalıştırma", "Sunucu (yöneticiler)"]);
    expect(link("/building")?.textContent).toBe("Uygulamaya dön");
    expect(link("/company/settings")?.textContent).toBe("Genel");
    expect(link("/company/settings/members")?.textContent).toBe("Üyeler ve davetler2");
    expect(link("/company/settings/instance/profile")?.textContent).toBe("Profil");
    expect(link("/company/settings/claude-accounts")?.textContent).toBe("Claude hesapları");
    expect(link("/company/settings/instance/ai-accounts")?.textContent).toBe("Bütün cihazlar ve hesaplar");
    // No rooms yet: "Odalar ve kararlar" carries the "Kur" chip.
    await until(() => expect(link("/company/settings/rooms")?.textContent).toBe("Odalar ve kararlarKur"));
  });

  it("gives a company owner who is not an instance admin the server group, without every device and account", async () => {
    setRooms(true);
    setAccess("owner");
    await render(
      <ForkShellProvider>
        <CompanySettingsSidebar />
      </ForkShellProvider>,
    );
    await until(() => expect(groupLabels()).toContain("Sunucu (yöneticiler)"));
    expect(link("/company/settings/instance/access")?.textContent).toBe("Erişim");
    expect(link("/company/settings/instance/plugins")?.textContent).toBe("Eklentiler");
    expect(link("/company/settings/instance/ai-accounts")).toBeNull();
  });

  it("hides the server group from members, and the chip once rooms exist", async () => {
    setRooms(true);
    setAccess("member");
    await render(
      <ForkShellProvider>
        <CompanySettingsSidebar />
      </ForkShellProvider>,
    );
    await until(() => expect(mocks.access).toHaveBeenCalled());
    await until(() => expect(mocks.departmentsList).toHaveBeenCalled());
    await until(() => expect(link("/company/settings/rooms")?.textContent).toBe("Odalar ve kararlar"));
    expect(groupLabels()).toEqual(["Kişisel", "Şirket", "Çalıştırma"]);
    expect(link("/company/settings/instance/access")).toBeNull();
    expect(link("/company/settings/instance/plugins")).toBeNull();
    // The addresses are Paperclip's own.
    expect(link("/company/settings/secrets")?.textContent).toBe("Gizli anahtarlar");
    expect(link("/company/export")?.textContent).toBe("Dışa aktar");
  });

  it("speaks English too", async () => {
    setRooms(true);
    setAccess("owner", true);
    await i18n.changeLanguage("en");
    try {
      await render(
        <ForkShellProvider>
          <CompanySettingsSidebar />
        </ForkShellProvider>,
      );
      await until(() => expect(groupLabels()).toContain("Server (admins)"));
      expect(groupLabels()).toEqual(["Personal", "Company", "Runs", "Server (admins)"]);
      expect(link("/building")?.textContent).toBe("Back to app");
      // Paperclip's browser test reads these names (tests/e2e/sidebar-takeover.spec.ts).
      expect(link("/company/settings")?.textContent).toBe("General");
      expect(link("/company/settings/instance/environments")?.textContent).toBe("Environments");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("keeps Paperclip's settings menu outside the fork shell", async () => {
    setRooms(false);
    setAccess("owner", true);
    await render(<CompanySettingsSidebar />);
    expect(container.querySelector("[data-fork-settings-nav]")).toBeNull();
    expect(link("/dashboard")?.textContent).toBe("Back to app");
  });
});

describe("phone menu (A5)", () => {
  it("opens Bina, shows waiting decisions, adds a task in one tap and opens the drawer", async () => {
    setRooms(true);
    setAccess("owner");
    await render(
      <ForkShellProvider>
        <MobileBottomNav visible />
      </ForkShellProvider>,
    );
    await until(() => expect(link("/chats")).not.toBeNull());
    const nav = container.querySelector('nav[data-fork-mobile-nav]')!;
    expect(nav.getAttribute("aria-label")).toBe("Telefon menüsü");
    const labels = [...nav.querySelectorAll(":scope > div > *")].map((item) => item.textContent);
    expect(labels).toEqual(["Ana sayfa", "7Kararlar", "Yeni görev", "Sohbet", "Menü"]);
    expect(link("/building")?.textContent).toBe("Ana sayfa");
    expect(link("/decision-center")?.textContent).toBe("7Kararlar");

    // Until "Sorun bildir" joins it, "+" has one thing to add: it opens the new task at once (no sheet).
    const add = [...nav.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Yeni görev")!;
    expect(add.getAttribute("aria-haspopup")).toBeNull();
    await act(async () => add.click());
    expect(mocks.openNewIssue).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    const menu = [...nav.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Menü")!;
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    await act(async () => menu.click());
    expect(mocks.setSidebarOpen).toHaveBeenCalledWith(true);
  });

  it("keeps the names Paperclip's phone test reads in English", async () => {
    setRooms(true);
    setAccess("owner");
    await i18n.changeLanguage("en");
    try {
      await render(
        <ForkShellProvider>
          <MobileBottomNav visible />
        </ForkShellProvider>,
      );
      await until(() => expect(link("/chats")).not.toBeNull());
      // tests/e2e/new-task-picker-touch.spec.ts: navigation "Mobile navigation" › button "New Task".
      const nav = container.querySelector('nav[data-fork-mobile-nav]')!;
      expect(nav.getAttribute("aria-label")).toBe("Mobile navigation");
      const add = [...nav.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "New Task");
      expect(add).toBeDefined();
      await act(async () => add!.click());
      expect(mocks.openNewIssue).toHaveBeenCalledTimes(1);
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("shows the owner's tabs when the access read fails", async () => {
    setRooms(true);
    mocks.access.mockRejectedValue(new Error("down"));
    await render(
      <ForkShellProvider>
        <MobileBottomNav visible />
      </ForkShellProvider>,
    );
    await until(() => expect(link("/chats")).not.toBeNull());
  });

  it("gives people who may not chat the inbox tab, without approvals in its count", async () => {
    setRooms(true);
    setAccess("member");
    await render(
      <ForkShellProvider>
        <MobileBottomNav visible />
      </ForkShellProvider>,
    );
    await until(() => expect(link("/inbox")).not.toBeNull());
    expect(link("/chats")).toBeNull();
    expect(link("/inbox")?.textContent).toBe("4Gelen");
  });

  it("counts and opens every company's decisions for a person in more than one company", async () => {
    setRooms(true);
    setAccess("owner");
    mocks.companies = [
      { id: "company-1", issuePrefix: "TES", name: "Test", status: "active" },
      { id: "company-2", issuePrefix: "IKI", name: "İkinci örnek", status: "active" },
    ];
    mocks.myDecisionCounts.mockResolvedValue({
      total: 11,
      companies: [
        { companyId: "company-1", mine: 7, urgent: 0, oldestAt: "2026-11-27T08:00:00.000Z" },
        { companyId: "company-2", mine: 4, urgent: 1, oldestAt: "2026-11-27T09:00:00.000Z" },
      ],
    });
    await render(
      <ForkShellProvider>
        <MobileBottomNav visible />
      </ForkShellProvider>,
    );
    await until(() => expect(link("/my-decisions")).not.toBeNull());
    expect(link("/my-decisions")?.textContent).toBe("11Kararlar");
    expect(link("/decision-center")).toBeNull();
  });

  it("keeps Kararlar as the current tab on a decision's full card opened from Kararlarım", async () => {
    setRooms(true);
    setAccess("owner");
    mocks.pathname = "/IKI/decision-center/interaction/x";
    mocks.companies = [
      { id: "company-1", issuePrefix: "TES", name: "Test", status: "active" },
      { id: "company-2", issuePrefix: "IKI", name: "İkinci örnek", status: "active" },
    ];
    mocks.myDecisionCounts.mockResolvedValue({
      total: 2,
      companies: [
        { companyId: "company-1", mine: 1, urgent: 0, oldestAt: "2026-11-27T08:00:00.000Z" },
        { companyId: "company-2", mine: 1, urgent: 0, oldestAt: "2026-11-27T09:00:00.000Z" },
      ],
    });
    await render(
      <ForkShellProvider>
        <MobileBottomNav visible />
      </ForkShellProvider>,
    );
    await until(() => expect(link("/my-decisions")).not.toBeNull());
    expect(link("/my-decisions")?.className).toContain("text-foreground");
    expect(link("/my-decisions")?.className).not.toContain("text-muted-foreground");
    // Another tab is not lit by the decision pages.
    expect(link("/building")?.className).toContain("text-muted-foreground");
  });

  it("keeps Paperclip's bar outside the fork shell", async () => {
    setRooms(true);
    setAccess("owner");
    await render(<MobileBottomNav visible />);
    expect(container.querySelector("nav[data-fork-mobile-nav]")).toBeNull();
    expect(link("/dashboard")?.textContent).toContain("Home");
  });
});

describe("command palette pages (A6)", () => {
  function DashboardLabel() {
    return <span data-testid="dashboard-label">{useForkDashboardLabel() ?? "Dashboard"}</span>;
  }

  it("lists Bina, the decision center, the roadmap, each open room and the agents' work", async () => {
    setRooms(true);
    const onGo = vi.fn();
    await render(
      <ForkShellProvider>
        <ForkCommandPages open onGo={onGo} />
        <DashboardLabel />
      </ForkShellProvider>,
    );
    await until(() => expect(container.textContent).toContain("Oda: Teknoloji"));
    const items = [...container.querySelectorAll("section[data-heading='Şirket'] button")].map((button) => button.textContent);
    expect(items).toEqual(["Bina", "Karar merkezi", "Yol haritası", "Oda: Teknoloji", "Ajanların işleri"]);
    for (const button of container.querySelectorAll<HTMLButtonElement>("section[data-heading='Şirket'] button")) {
      await act(async () => button.click());
    }
    expect(onGo.mock.calls.map(([path]) => path)).toEqual([
      "/building",
      "/decision-center",
      "/roadmap",
      "/rooms/teknoloji",
      "/agent-work",
    ]);
    expect(container.querySelector('[data-testid="dashboard-label"]')?.textContent).toBe("Eski pano");
  });

  it("adds nothing outside the fork shell and reads no rooms", async () => {
    setRooms(true);
    await render(
      <>
        <ForkCommandPages open onGo={vi.fn()} />
        <DashboardLabel />
      </>,
    );
    expect(container.querySelector("section")).toBeNull();
    expect(container.querySelector('[data-testid="dashboard-label"]')?.textContent).toBe("Dashboard");
    expect(mocks.departmentsList).not.toHaveBeenCalled();
  });
});
