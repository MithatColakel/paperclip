// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem } from "@paperclipai/shared";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { WhatNeedsMe } from "@/pages/WhatNeedsMe";
import { DecisionQueuePage } from "@/pages/DecisionQueuePage";
import { i18n } from "../../../../i18n";

/**
 * Fork hooks on the old Decisions page, its queues and its sidebar row (UI
 * tour B6): with rooms the page is "Sistem uyarıları" (approvals and questions
 * leave; failed runs, recovery, join requests and budget alerts stay), its
 * queue chips count system alerts only, and the row shows only to owners and
 * admins. Without rooms nothing changes.
 */

const mocks = vi.hoisted(() => ({
  departmentsList: vi.fn(),
  attentionList: vi.fn(),
  access: vi.fn(),
  experimental: vi.fn(),
  queues: vi.fn(),
  setBreadcrumbs: vi.fn(),
}));

vi.mock("@/api/departments", () => ({
  departmentsApi: {
    list: mocks.departmentsList,
    decisionCenter: vi.fn(async (companyId: string, view: string) => ({
      companyId,
      view,
      items: [],
      counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 },
    })),
  },
}));
vi.mock("@/api/attention", () => ({ attentionApi: { list: mocks.attentionList } }));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: { getCurrentBoardAccess: mocks.access },
}));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getExperimental: mocks.experimental } }));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { liveRunsForCompany: vi.fn(async () => []) } }));
vi.mock("@/api/agents", () => ({ agentsApi: { list: vi.fn(async () => []) } }));
vi.mock("@/api/auth", () => ({ authApi: { getSession: vi.fn(async () => ({ user: { id: "local-board" }, session: { userId: "local-board" } })) } }));
vi.mock("@/api/decisions", () => ({ decisionsApi: { list: vi.fn(async () => []) } }));
vi.mock("@/api/decisionQueues", () => ({
  decisionQueuesApi: { list: mocks.queues, update: vi.fn(), removeItem: vi.fn() },
}));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
  }),
}));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("@/context/SidebarContext", () => ({
  useSidebar: () => ({ isMobile: false, collapsed: false, peeking: false, setSidebarOpen: vi.fn() }),
}));
vi.mock("@/hooks/useInboxBadge", () => ({
  useInboxBadge: () => ({ inbox: 0, failedRuns: 0 }),
  useInboxDismissals: () => ({ dismiss: vi.fn(), snooze: vi.fn(), restore: vi.fn() }),
}));
vi.mock("@/lib/router", () => ({
  NavLink: ({ to, children, className }: { to: string; children: ReactNode; className?: string | ((state: { isActive: boolean }) => string) }) => (
    <a href={to} className={typeof className === "function" ? className({ isActive: false }) : className}>{children}</a>
  ),
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useParams: () => ({ key: "ops" }),
  useLocation: () => ({ pathname: "/TES/decisions", search: "", hash: "" }),
}));
vi.mock("@/plugins/slots", () => ({ PluginSlotOutlet: () => null }));
vi.mock("@/plugins/launchers", () => ({ PluginLauncherOutlet: () => null }));
vi.mock("@/components/SidebarCompanyMenu", () => ({ SidebarCompanyMenu: () => null }));
vi.mock("@/components/SidebarAgents", () => ({ SidebarAgents: () => null }));
vi.mock("@/components/SidebarProjects", () => ({ SidebarProjects: () => null }));
vi.mock("@/components/SidebarStarredProjects", () => ({ SidebarStarredProjects: () => null }));
vi.mock("@/components/SidebarRecentTasks", () => ({ SidebarRecentTasks: () => null }));
vi.mock("@/components/AttentionQueueRow", () => ({
  AttentionQueueRow: ({ item }: { item: AttentionItem }) => <div data-testid="attention-row">{item.subject.title}</div>,
}));
vi.mock("@/components/DecisionsToolbar", () => ({ DecisionsToolbar: () => null }));
vi.mock("@/components/DecisionQueueRail", () => ({ DecisionQueueRail: () => null }));
vi.mock("@/components/DecisionDateChips", () => ({ DecisionDateChips: () => null }));
vi.mock("@/components/DecisionResolver", () => ({ DecisionResolver: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

const TODAY = new Date().toISOString();

function item(
  sourceKind: AttentionItem["sourceKind"],
  title: string,
  metadata?: Record<string, unknown>,
  queueKeys: string[] = [],
): AttentionItem {
  return {
    id: `${sourceKind}:${title}`,
    companyId: "company-1",
    sourceKind,
    subject: {
      kind: sourceKind === "approval" ? "approval" : sourceKind === "issue_thread_interaction" ? "interaction" : "run",
      id: title,
      companyId: "company-1",
      title,
      identifier: null,
      status: "pending",
      href: null,
      metadata,
    },
    whyNow: "",
    decisionVerbs: [],
    inlineResolvable: false,
    entryRule: "",
    exitRule: "",
    dedupKey: title,
    dismissalKey: title,
    dismissal: null,
    severity: "medium",
    rank: 0,
    activityAt: TODAY,
    createdAt: TODAY,
    updatedAt: TODAY,
    relatedIssue: null,
    project: null,
    workspace: null,
    expiresAt: null,
    ruleKey: null,
    originAgentName: null,
    queues: queueKeys.map((key) => ({ key, title: key })),
    shelf: false,
    retentionDays: 30,
    keep: false,
    archivedAt: null,
    retentionVersion: 1,
    decideBy: null,
    decideByAttribution: null,
    snoozedUntil: null,
    detail: null,
    trainingExampleId: null,
  };
}

const feed = {
  companyId: "company-1",
  generatedAt: TODAY,
  totalCount: 4,
  deskBadgeCount: 4,
  nextCursor: null,
  countsBySourceKind: {},
  items: [
    item("approval", "Bütçe onayı"),
    item("issue_thread_interaction", "Panel sorusu", { kind: "request_confirmation" }, ["questions"]),
    item("failed_run", "Hata veren çalışma", undefined, ["ops"]),
    item("join_request", "Katılma isteği"),
  ],
};

const RECENT = new Date().toISOString();
const queueList = [
  { key: "ops", title: "Operasyon", description: null, seedRules: [], seedRulesEnabled: false, itemCount: 1, updatedAt: RECENT },
  { key: "questions", title: "Sorular", description: null, seedRules: [], seedRulesEnabled: true, itemCount: 1, updatedAt: RECENT },
];

const rail = () => container.querySelector('[data-testid="system-alerts-queue-rail"]');
const chips = () =>
  [...(rail()?.querySelectorAll("a") ?? [])].map((anchor) => ({
    href: anchor.getAttribute("href"),
    text: anchor.textContent,
    active: anchor.className.includes("border-primary"),
  }));

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

function rooms(enabled: boolean) {
  mocks.departmentsList.mockResolvedValue({ companyId: "company-1", enabled, departments: [], categoryRoutes: {} });
}

function access(membershipRole: "owner" | "admin" | "member") {
  mocks.access.mockResolvedValue({
    userId: "u-1",
    source: "session",
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole, status: "active" }],
    user: null,
    keyId: null,
  });
}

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
}

const rows = () => [...container.querySelectorAll('[data-testid="attention-row"]')].map((row) => row.textContent);
const navLabels = () => [...container.querySelectorAll("nav a")].map((anchor) => anchor.textContent?.trim() ?? "");

describe("the old Decisions page with the decision center", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.attentionList.mockResolvedValue(feed);
    mocks.experimental.mockResolvedValue({ enableDecisions: true });
    mocks.queues.mockResolvedValue(queueList);
    access("owner");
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

  describe("WhatNeedsMe (/decisions)", () => {
    it("becomes Sistem uyarıları: approvals and questions leave, system alerts stay", async () => {
      rooms(true);
      await render(<WhatNeedsMe />);
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Sistem uyarıları"));
      });
      expect(rows()).toEqual(expect.arrayContaining(["Hata veren çalışma", "Katılma isteği"]));
      expect(rows()).not.toContain("Bütçe onayı");
      expect(rows()).not.toContain("Panel sorusu");
      expect(container.querySelector('[data-testid="system-alerts-intro"] a')?.getAttribute("href")).toBe("/decision-center");
      expect(mocks.setBreadcrumbs).toHaveBeenLastCalledWith([{ label: "Sistem uyarıları" }]);
    });

    it("counts system alerts on the queue chips and leaves out a queue whose items all moved", async () => {
      rooms(true);
      await render(<WhatNeedsMe />);
      await act(async () => {
        await vi.waitFor(() => expect(rail()).not.toBeNull());
      });
      expect(chips().map((chip) => chip.href)).toEqual(["/decisions", "/decisions/queues/ops"]);
      expect(chips()[0]?.text).toContain("Tümü");
      expect(chips()[1]?.text).toContain("Operasyon");
      expect(chips()[1]?.text).toContain("1");
      expect(rail()?.textContent).not.toContain("Sorular");
      // The chips read the desk's own feed: no second request for it.
      expect(mocks.attentionList.mock.calls.filter(([, options]) => options?.queue === undefined && options?.all === true)).toHaveLength(1);
    });

    it("shows no lone Tümü chip once every queue's items moved to the center", async () => {
      rooms(true);
      mocks.queues.mockResolvedValue([queueList[1]]);
      await render(<WhatNeedsMe />);
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Sistem uyarıları"));
      });
      await act(async () => {
        await vi.waitFor(() => expect(mocks.queues).toHaveBeenCalled());
      });
      expect(rail()).toBeNull();
    });

    it("stays Decisions with every item for a company without rooms", async () => {
      rooms(false);
      await render(<WhatNeedsMe />);
      await act(async () => {
        await vi.waitFor(() => expect(rows()).toContain("Bütçe onayı"));
      });
      expect(container.querySelector("h1")?.textContent).toBe("Decisions");
      expect(rows()).toContain("Panel sorusu");
      expect(container.querySelector('[data-testid="system-alerts-intro"]')).toBeNull();
      expect(rail()).toBeNull();
    });
  });

  describe("DecisionQueuePage (/decisions/queues/:key)", () => {
    it("keeps only system alerts in a queue while the company has rooms", async () => {
      rooms(true);
      await render(<DecisionQueuePage />);
      await act(async () => {
        await vi.waitFor(() => expect(rows()).toContain("Hata veren çalışma"));
      });
      expect(rows()).not.toContain("Bütçe onayı");
      expect(rows()).not.toContain("Panel sorusu");
      await act(async () => {
        await vi.waitFor(() =>
          expect(mocks.setBreadcrumbs).toHaveBeenLastCalledWith([
            { label: "Sistem uyarıları", href: "/decisions" },
            { label: "Operasyon" },
          ]),
        );
      });
      // The queue page says where approvals and questions went, and its chips count system alerts.
      expect(container.querySelector('[data-testid="system-alerts-intro"] a')?.getAttribute("href")).toBe("/decision-center");
      await act(async () => {
        await vi.waitFor(() => expect(rail()).not.toBeNull());
      });
      expect(chips().map((chip) => chip.href)).toEqual(["/decisions", "/decisions/queues/ops"]);
      expect(chips().find((chip) => chip.active)?.text).toContain("Operasyon");
    });

    it("lists every item without rooms", async () => {
      rooms(false);
      await render(<DecisionQueuePage />);
      await act(async () => {
        await vi.waitFor(() => expect(rows()).toContain("Bütçe onayı"));
      });
      expect(rows()).toContain("Panel sorusu");
      expect(container.querySelector('[data-testid="system-alerts-intro"]')).toBeNull();
      expect(rail()).toBeNull();
    });
  });

  describe("Sidebar row", () => {
    it("shows Sistem uyarıları to an owner, counting only system alerts", async () => {
      rooms(true);
      await render(<Sidebar />);
      await act(async () => {
        await vi.waitFor(() => expect(navLabels().some((label) => label.startsWith("Sistem uyarıları"))).toBe(true));
      });
      const row = [...container.querySelectorAll("nav a")].find((anchor) => anchor.textContent?.startsWith("Sistem uyarıları"));
      expect(row?.getAttribute("href")).toBe("/decisions");
      expect(row?.textContent).toContain("2");
      expect(navLabels()).not.toContain("Kararlar");
    });

    it("hides the row from a member who is not an owner or admin", async () => {
      rooms(true);
      access("member");
      await render(<Sidebar />);
      await act(async () => {
        await vi.waitFor(() => expect(mocks.access).toHaveBeenCalled());
      });
      expect(navLabels().some((label) => label.startsWith("Sistem uyarıları"))).toBe(false);
      expect(navLabels().some((label) => label.startsWith("Kararlar"))).toBe(false);
    });

    it("keeps the Decisions row for a company without rooms", async () => {
      rooms(false);
      await render(<Sidebar />);
      await act(async () => {
        await vi.waitFor(() => expect(navLabels().some((label) => label.startsWith("Kararlar"))).toBe(true));
      });
      expect(navLabels().some((label) => label.startsWith("Sistem uyarıları"))).toBe(false);
    });
  });
});
