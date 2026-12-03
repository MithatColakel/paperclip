// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DepartmentSummary } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { ToastProvider } from "../../../context/ToastContext";
import { ToastViewport } from "../../../components/ToastViewport";
import { i18n } from "../../../i18n";
import { makeDecision, makeItem, makeRoom } from "../../../components/departments/rooms/test-fixtures";
import { financeAccess } from "../../../components/departments/finance/finance-test-fixtures";
import { RoomPage } from "../RoomPage";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn(), decisionCenter: vi.fn(), rejectDecision: vi.fn() },
  agents: { list: vi.fn() },
  heartbeats: { liveRunsForCompany: vi.fn() },
  rooms: { roadmap: vi.fn(), createStandingRule: vi.fn(), updateStandingRule: vi.fn(), openWork: vi.fn(), flowWaits: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  issues: { acceptInteraction: vi.fn(), rejectInteraction: vi.fn() },
  setBreadcrumbs: vi.fn(),
  // Fork (chat lane): the header's chat with the room lead.
  instanceSettings: { getExperimental: vi.fn() },
  auth: { getSession: vi.fn() },
  openChat: vi.fn(),
  // Fork (finance): the room that decides marketing reads Finans access for its money tab (RoomMoneyTab.page.test.tsx
  // covers the tab); here the viewer has no finance role, so the page keeps its own tabs.
  finance: { access: vi.fn() },
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
// Fork (UI tour B6): decisions are answered in the Karar merkezi; tests that answer on the
// room page turn the one switch off (lib/fork-decisions.ts) to check the old cards.
const centerSwitch = vi.hoisted(() => ({ on: true }));
vi.mock("../../../lib/fork-decisions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/fork-decisions")>();
  return {
    ...actual,
    useDecisionsOnlyInCenter: (companyId: string | null | undefined) =>
      actual.useDecisionsOnlyInCenter(companyId) && centerSwitch.on,
  };
});
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/heartbeats", () => ({ heartbeatsApi: mocks.heartbeats }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/issues", () => ({ issuesApi: mocks.issues }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/auth", () => ({ authApi: mocks.auth }));
vi.mock("../../../api/business-finance", () => ({ businessFinanceApi: mocks.finance }));
vi.mock("../../../hooks/useAgentChatNavigation", () => ({ useOpenAgentChat: () => mocks.openChat }));
vi.mock("../../../api/rooms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/rooms")>()),
  roomsApi: mocks.rooms,
}));
vi.mock("../../../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: [],
  }),
}));
vi.mock("../../../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }),
}));
// Fork (UI tour A3, UX list A5): the setup guide's ready-made rooms and the Kreatif room's pipeline tab.
const forkShellMocks = vi.hoisted(() => ({
  setupPreview: vi.fn(),
  // Fork (2026-12-03): which rooms the viewer may change (owners and admins, or a room's Responsible person).
  settings: vi.fn(),
  creative: { list: vi.fn(), roadmap: vi.fn() },
}));
vi.mock("../../../api/roomSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/roomSettings")>()),
  roomSettingsApi: { setupPreview: forkShellMocks.setupPreview, settings: forkShellMocks.settings },
}));
vi.mock("../../../api/creative", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/creative")>()),
  creativeApi: forkShellMocks.creative,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const techRoom: DepartmentSummary = makeRoom({
  id: "room-tech",
  key: "teknoloji",
  name: "Teknoloji",
  description: "Uygulamalar, sunucular ve panel bu odada yapılır.",
  members: [
    { userId: "local-board", name: "Deniz Örnek", role: "decider" },
    { userId: "u-member", name: "Örnek Üye", role: "member" },
  ],
  leadAgent: { id: "agent-be", name: "BackendEngineer", title: "Platform lideri", status: "idle" },
  agents: [
    { id: "agent-qa", name: "QA", title: null, status: "idle", reportsTo: "agent-be" },
    { id: "agent-be", name: "BackendEngineer", title: "Platform lideri", status: "idle", reportsTo: null },
    { id: "agent-no", name: "NodeOps", title: null, status: "error", reportsTo: "agent-be" },
  ],
  projects: [{ id: "project-ios", name: "Örnek iOS" }],
  categories: ["technical"],
  standingRules: [
    { id: "rule-1", body: "Premium kullanıcıya teklif yok.", createdByUserId: "local-board", createdAt: "2026-11-01T00:00:00.000Z", archivedAt: null },
  ],
  archivedStandingRules: [
    {
      id: "rule-old",
      body: "Gece 02:00'den önce sunucu güncellenmez.",
      createdByUserId: "local-board",
      createdAt: "2026-10-01T00:00:00.000Z",
      archivedAt: "2026-11-20T00:00:00.000Z",
    },
  ],
  stats: { runningAgents: 0, pendingDecisions: 1, doneToday: 4, openTasks: 9 },
});
const marketingRoom = makeRoom({
  id: "room-mkt",
  key: "pazarlama",
  name: "Pazarlama ve büyüme",
  categories: ["marketing", "pricing"],
});
const creativeRoom = makeRoom({ id: "room-kre", key: "kreatif", name: "Kreatif stüdyo", categories: ["design", "creative"] });

function seedApis() {
  // The owner may change every room.
  forkShellMocks.settings.mockResolvedValue({ canManage: true, manageableRoomIds: ["room-tech", "room-mkt", "room-kre"] });
  // Fork (flow-waits): nothing waits unless a test says so.
  mocks.rooms.flowWaits.mockResolvedValue({
    departmentId: "room-tech",
    generatedAt: "2026-11-26T10:00:00.000Z",
    unassigned: { count: 0, oldestSince: null, top: [] },
    coordinator: { count: 0, oldestSince: null, top: [], agent: null },
  });
  mocks.rooms.openWork.mockResolvedValue({
    departmentId: "room-tech",
    total: 9,
    byPriority: { critical: 1, high: 4, medium: 2, low: 2 },
    top: [
      { id: "issue-1", identifier: "TES-31", title: "Somali alan adı", priority: "critical", status: "todo", assigneeAgentName: "BackendEngineer" },
      { id: "issue-2", identifier: null, title: "Panel tablosu", priority: "high", status: "in_progress", assigneeAgentName: null },
    ],
  });
  mocks.departments.list.mockResolvedValue({
    companyId: "company-1",
    enabled: true,
    categoryRoutes: {},
    departments: [techRoom, marketingRoom, creativeRoom],
  });
  mocks.departments.decisionCenter.mockResolvedValue({
    companyId: "company-1",
    view: "all",
    items: [
      makeDecision({
        subjectId: "d-tech",
        card: {
          question: "Panel düzeltmesi canlıya çıksın mı?",
          what: "İki hata düzeltildi.",
          why: "QA geçti.",
          ifYes: "Bu akşam çıkar.",
          ifNo: "Bekler.",
        },
      }),
      makeDecision({
        subjectId: "d-mkt",
        title: "Black Friday bildirimi gitsin mi?",
        department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama ve büyüme", color: null },
      }),
    ],
    counts: { mine: 1, all: 2, byDepartment: { teknoloji: 1, pazarlama: 1 }, unrouted: 0 },
  });
  mocks.agents.list.mockResolvedValue([
    { id: "agent-be", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", title: "Platform lideri", status: "idle" },
    { id: "agent-qa", name: "QA", urlKey: "qa", role: "qa", title: null, status: "idle" },
    { id: "agent-no", name: "NodeOps", urlKey: "nodeops", role: "devops", title: null, status: "error" },
  ]);
  mocks.heartbeats.liveRunsForCompany.mockResolvedValue([
    { id: "run-1", status: "running", agentId: "agent-qa", agentName: "QA", createdAt: "2026-11-26T09:00:00.000Z" },
  ]);
  mocks.rooms.roadmap.mockImplementation(async (_companyId: string, filter: { kind?: string; projectId?: string } = {}) => {
    if (filter.kind === "campaign") {
      return {
        companyId: "company-1",
        unassignedOpenTasks: [],
        items: [
          makeItem({ id: "bf", kind: "campaign", title: "Black Friday", status: "live", targetDate: "2026-11-30" }),
          makeItem({ id: "old", kind: "campaign", title: "Yaz kampanyası", status: "finished" }),
        ],
      };
    }
    if (!filter.projectId) {
      // The company roadmap, as the Building page reads it.
      return {
        companyId: "company-1",
        unassignedOpenTasks: [],
        items: [
          makeItem({
            id: "demo",
            title: "Demo uygulaması",
            status: "in_progress",
            departmentId: "room-tech",
            projectId: "project-demo",
            project: { id: "project-demo", name: "Demo" },
            targetDate: "2026-12-05",
          }),
          makeItem({ id: "r-508", title: "Örnek 5.0.8", status: "ready", departmentId: "room-tech", projectId: "project-ios" }),
          makeItem({
            id: "video",
            kind: "campaign",
            title: "Tanıtım videosu",
            status: "idea",
            departmentId: "room-kre",
            startDate: "2026-12-01",
          }),
          makeItem({ id: "bf", kind: "campaign", title: "Black Friday", status: "live", targetDate: "2026-11-30" }),
        ],
      };
    }
    return {
      companyId: "company-1",
      unassignedOpenTasks: [{ projectId: "project-ios", projectName: "Örnek iOS", count: 40 }],
      items: [
        makeItem({
          id: "r-508",
          title: "Örnek 5.0.8",
          status: "ready",
          projectId: filter.projectId ?? null,
          targetDate: "2026-11-28",
          issueCounts: { total: 12, done: 9, open: 3 },
        }),
        makeItem({ id: "r-507", title: "Örnek 5.0.7", status: "released", projectId: filter.projectId ?? null }),
      ],
    };
  });
  mocks.access.getCurrentBoardAccess.mockResolvedValue({
    userId: "local-board",
    source: "session",
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: "owner", status: "active" }],
    user: null,
    keyId: null,
  });
  mocks.issues.acceptInteraction.mockResolvedValue({});
  // Fork (chat lane): Agent Chat stays off unless a test turns it on.
  mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: false });
  mocks.finance.access.mockResolvedValue(financeAccess({ role: "none", tabs: [], counts: null }));
  mocks.auth.getSession.mockResolvedValue({ session: { id: "s", userId: "local-board" }, user: { id: "local-board", name: "Owner" } });
  mocks.openChat.mockResolvedValue(undefined);
  mocks.departments.rejectDecision.mockResolvedValue({});
  mocks.rooms.updateStandingRule.mockImplementation(async (id: string, patch: { archived?: boolean }) => ({
    id,
    archivedAt: patch.archived ? "2026-11-26T10:00:00.000Z" : null,
  }));
  mocks.rooms.createStandingRule.mockImplementation(async (departmentId: string, body: string) => ({
    id: "rule-new",
    companyId: "company-1",
    departmentId,
    body,
    createdByUserId: "local-board",
    archivedAt: null,
    createdAt: "2026-11-26T10:05:00.000Z",
    updatedAt: "2026-11-26T10:05:00.000Z",
  }));
}

describe("Room page", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    seedApis();
    centerSwitch.on = true;
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  async function render(path: string, waitFor: string) {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <QueryClientProvider client={client}>
            <ToastProvider>
              <Routes>
                <Route path="/:companyPrefix/rooms/:roomKey" element={<RoomPage />} />
              </Routes>
              <ToastViewport />
            </ToastProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain(waitFor));
    });
  }

  const button = (text: string) =>
    [...container.querySelectorAll("button")].find((element) => element.textContent?.trim().startsWith(text));
  /** Rules that are on, then the "switched off" group. */
  const ruleTexts = () =>
    [...container.querySelectorAll('ul[aria-label="Rules that are on"] li p')].map((element) => element.textContent);
  const offRuleTexts = () =>
    [...container.querySelectorAll('section[aria-labelledby$="-off-title"] li p')].map((element) => element.textContent);
  /** A rule's switch: its accessible name is the rule's own text. */
  const ruleSwitch = (text: string) => {
    const label = [...container.querySelectorAll("li p")].find((element) => element.textContent === text);
    return label
      ? container.querySelector<HTMLButtonElement>(`button[role="switch"][aria-labelledby="${label.id}"]`)
      : null;
  };

  async function waitUntil(check: () => void) {
    await act(async () => {
      await vi.waitFor(check);
    });
  }

  async function click(element: Element | undefined | null) {
    expect(element).toBeTruthy();
    await act(async () => {
      (element as HTMLElement).click();
    });
  }

  it("shows the room's people, numbers, decisions, products and shortcuts", async () => {
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    const text = container.textContent ?? "";
    expect(container.querySelector("h1")?.textContent).toBe("Teknoloji");
    expect(text).toContain("Uygulamalar, sunucular ve panel bu odada yapılır.");
    expect(text).toContain("Deniz Örnek");
    expect(text).toContain("Örnek Üye");
    expect(container.querySelector('a[href="/TES/agents/backendengineer"]')?.textContent).toContain("BackendEngineer");
    expect(button("Decisions")?.textContent).toBe("Decisions1");
    expect(button("Agents")?.textContent).toBe("Agents3");
    expect(button("Overview")?.getAttribute("aria-pressed")).toBe("true");

    expect(text).toContain("Panel düzeltmesi canlıya çıksın mı?");
    expect(text).not.toContain("Black Friday bildirimi gitsin mi?");
    expect(mocks.departments.decisionCenter).toHaveBeenCalledWith("company-1", "all");

    expect(mocks.rooms.roadmap).toHaveBeenCalledWith("company-1", { projectId: "project-ios" });
    expect(text).toContain("Örnek 5.0.8Ready to ship");
    expect(text).toContain("Release · Target: Nov 28 · Tasks: 9 / 12");
    expect(text).not.toContain("Örnek 5.0.7");
    expect(text).toContain("40 open tasks are not in a release");

    // Releases and campaigns assigned to the room outside its product list.
    await waitUntil(() => expect(container.textContent).toContain("Demo uygulaması"));
    expect(mocks.rooms.roadmap).toHaveBeenCalledWith("company-1");
    const assigned = container.querySelector('section[aria-labelledby="room-assigned-title"]');
    expect(assigned?.querySelector("h2")?.textContent).toBe("Releases and campaigns assigned to this room");
    expect(assigned?.textContent).toContain("Ones outside the products above.");
    expect(assigned?.textContent).toContain("Release · Product: Demo · Target: Dec 5");
    expect(assigned?.querySelector('a[href="/TES/roadmap/demo"]')).not.toBeNull();
    expect(assigned?.textContent).not.toContain("Örnek 5.0.8");
    expect(assigned?.textContent).not.toContain("Tanıtım videosu");

    expect(container.querySelector('a[href="/TES/roadmap?room=teknoloji"]')).not.toBeNull();
    expect(container.querySelector('a[href="/TES/creative"]')).toBeNull();
    expect(text).toContain("Premium kullanıcıya teklif yok.");
    expect(text).not.toContain("The company's open campaigns");
  });

  it("shows the room's open tasks by priority and the first in line", async () => {
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    await waitUntil(() => expect(container.querySelector("#room-open-work-title")).not.toBeNull());
    const card = container.querySelector('section[aria-labelledby="room-open-work-title"]')!;
    await waitUntil(() => expect(card.textContent).toContain("9 tasks"));
    expect(mocks.rooms.openWork).toHaveBeenCalledWith("room-tech");
    const bars = [...card.querySelectorAll("ul[aria-label] > li")].map((item) => item.getAttribute("aria-label"));
    expect(bars).toEqual(["Critical: 1", "High: 4", "Medium: 2", "Low: 2"]);
    expect(card.querySelector('a[href="/TES/issues/TES-31"]')?.textContent).toContain("Somali alan adı");
    expect(card.querySelector('a[href="/TES/issues/issue-2"]')?.textContent).toContain("Panel tablosu");
    expect(card.querySelector('a[href="/TES/issues"]')?.textContent).toBe("All tasks");
  });

  it("says plainly when the room has no open tasks", async () => {
    mocks.rooms.openWork.mockResolvedValue({
      departmentId: "room-tech",
      total: 0,
      byPriority: { critical: 0, high: 0, medium: 0, low: 0 },
      top: [],
    });
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    await waitUntil(() => expect(container.textContent).toContain("This room has no open tasks."));
  });

  // Fork (flow-waits): plan §7.12.
  it("shows the room's waiting work on the overview only when something waits", async () => {
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    await waitUntil(() => expect(mocks.rooms.flowWaits).toHaveBeenCalledWith("room-tech"));
    expect(container.querySelector('section[aria-labelledby="room-waits-title"]')).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    client.clear();
    mocks.rooms.flowWaits.mockResolvedValue({
      departmentId: "room-tech",
      generatedAt: new Date().toISOString(),
      unassigned: {
        count: 1,
        oldestSince: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
        top: [
          {
            id: "issue-9",
            identifier: "TES-9",
            title: "Panel F5 sayfası",
            status: "todo",
            priority: "high",
            since: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
            sinceBasis: "created",
            roadmapItem: null,
          },
        ],
      },
      coordinator: { count: 0, oldestSince: null, top: [], agent: null },
    });
    await render("/TES/rooms/teknoloji", "Work waiting");
    const card = container.querySelector('section[aria-labelledby="room-waits-title"]')!;
    expect(card.textContent).toContain("1 task has no assignee · oldest 2 d");
    expect(card.querySelector('a[href="/TES/issues/TES-9"]')?.textContent).toContain("Panel F5 sayfası");
  });

  it("gives the marketing room every open campaign and the creative room the production line", async () => {
    await render("/TES/rooms/pazarlama", "Black Friday");
    expect(mocks.rooms.roadmap).toHaveBeenCalledWith("company-1", { kind: "campaign" });
    expect(container.textContent).toContain("Black FridayLive");
    expect(container.textContent).not.toContain("Yaz kampanyası");
    expect(container.textContent).toContain("Black Friday bildirimi gitsin mi?");
    expect(container.textContent).toContain("Company owner");

    act(() => root.unmount());
    root = createRoot(container);
    // Every campaign is already listed, so nothing is added for the marketing room.
    await waitUntil(() => expect(mocks.rooms.roadmap).toHaveBeenCalledWith("company-1"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('section[aria-labelledby="room-assigned-title"]')).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    await render("/TES/rooms/kreatif", "Tanıtım videosu");
    expect(container.querySelector('a[href="/TES/creative"]')?.textContent).toContain("Open the production line");
    // A campaign assigned to the room with no product still shows on the room page.
    expect(container.textContent).toContain("No products belong to this room.");
    const assigned = container.querySelector('section[aria-labelledby="room-assigned-title"]');
    expect(assigned?.textContent).toContain("Tanıtım videosuIdea");
    expect(assigned?.textContent).toContain("Campaign · Starts: Dec 1");
    expect(assigned?.textContent).not.toContain("Ones outside the products above.");
  });

  // Fork (finance): only the room that decides marketing asks for Finans access; without a finance role it adds no tab.
  it("reads Finans access only for the room that decides marketing and adds no money tab without a finance role", async () => {
    await render("/TES/rooms/teknoloji", "Teknoloji");
    expect(mocks.finance.access).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(container);
    await render("/TES/rooms/pazarlama?tab=money", "Black Friday");
    await act(async () => {
      await vi.waitFor(() => expect(mocks.finance.access).toHaveBeenCalledWith("company-1"));
    });
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Room sections"] button')].map((entry) =>
      entry.textContent?.replace(/\d+$/, "").trim(),
    );
    expect(tabs).not.toContain("Money");
    expect(container.querySelector("[data-finance-room-money]")).toBeNull();
  });

  // Fork (UI tour B6): with rooms the decisions are short rows to the Karar merkezi.
  it("lists the room's decisions as rows that open the Karar merkezi, filtered to the room", async () => {
    await render("/TES/rooms/teknoloji", "Panel düzeltmesi canlıya çıksın mı?");
    const overview = container.querySelector('section[aria-labelledby="room-decisions-title"]')!;
    const row = overview.querySelector('ul[aria-label="Waiting decisions"] a');
    expect(row?.getAttribute("href")).toBe("/TES/decision-center/interaction/d-tech");
    expect(row?.textContent).toContain("Panel düzeltmesi canlıya çıksın mı?");
    expect(row?.textContent).toContain("Technical");
    expect(overview.querySelector('a[href="/TES/decision-center?room=teknoloji"]')?.textContent).toContain(
      "Open in the Decision center (this room)",
    );
    expect(button("Approve")).toBeUndefined();
    expect(button("Reject")).toBeUndefined();

    await act(async () => root.unmount());
    root = createRoot(container);
    await render("/TES/rooms/teknoloji?tab=decisions", "Panel düzeltmesi canlıya çıksın mı?");
    const all = container.querySelector('section[aria-labelledby="room-all-decisions-title"]')!;
    expect(all.querySelectorAll('ul[aria-label="Waiting decisions"] li')).toHaveLength(1);
    expect(all.querySelector('a[href="/TES/decision-center?room=teknoloji"]')).not.toBeNull();
    expect(button("Approve")).toBeUndefined();
    expect(mocks.issues.acceptInteraction).not.toHaveBeenCalled();
  });

  it("refreshes the room's releases after a decision is answered here", async () => {
    centerSwitch.on = false;
    await render("/TES/rooms/teknoloji", "Panel düzeltmesi canlıya çıksın mı?");
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await click(button("Approve"));
    await waitUntil(() => expect(mocks.issues.acceptInteraction).toHaveBeenCalledWith("issue-1", "d-tech"));
    await waitUntil(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["roadmap", "company-1"] }));
  });

  // Fork (chat lane, plan §7.13): talk to the room's lead from its header.
  it("offers a chat with the room lead in the header when Agent Chat is on", async () => {
    mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: true });
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    const chat = () => container.querySelector<HTMLButtonElement>('header button[aria-label="Chat with BackendEngineer"]');
    await waitUntil(() => expect(chat()).not.toBeNull());
    expect(chat()!.textContent).toBe("Chat with BackendEngineer");
    await click(chat());
    expect(mocks.openChat).toHaveBeenCalledWith(expect.objectContaining({ id: "agent-be" }));
  });

  it("has no header chat without a lead, or while Agent Chat is off", async () => {
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    expect(container.querySelector('header button[aria-label^="Chat with"]')).toBeNull();

    mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: true });
    await act(async () => root.unmount());
    root = createRoot(container);
    client.clear();
    await render("/TES/rooms/pazarlama", "Pazarlama ve büyüme");
    expect(container.querySelector('header button[aria-label^="Chat with"]')).toBeNull();
  });

  it("lists the room's agents as a tree, the lead first, and lets the owner set who each reports to", async () => {
    await render("/TES/rooms/teknoloji?tab=agents", "This room's agents");
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows.map((row) => row.querySelector("a")?.textContent)).toEqual(["BEBackendEngineer", "NONodeOps", "QAQA"]);
    expect(rows[1]!.textContent).toContain("Infrastructure (DevOps)Error");
    expect(rows[2]!.textContent).toContain("Testing (QA)Working");
    await waitUntil(() => expect(container.querySelector('select[aria-label="Who QA reports to"]')).not.toBeNull());
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Who QA reports to"]')?.value).toBe("agent-be");
    // The lead's choices are the other rooms' leads (none here) and nobody.
    expect(
      [...container.querySelector<HTMLSelectElement>('select[aria-label="Who BackendEngineer reports to"]')!.options].map(
        (option) => option.textContent,
      ),
    ).toEqual(["Nobody"]);
  });

  it("shows the room's agents read-only, and no edit link, to a team member", async () => {
    forkShellMocks.settings.mockResolvedValue({ canManage: false, manageableRoomIds: [] });
    mocks.access.getCurrentBoardAccess.mockResolvedValue({
      userId: "u-member",
      source: "session",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "operator", status: "active" }],
      user: null,
      keyId: null,
    });
    await render("/TES/rooms/teknoloji?tab=agents", "This room's agents");
    expect(container.querySelector("select")).toBeNull();
    expect([...container.querySelectorAll("tbody tr")][2]!.textContent).toContain("BackendEngineer");
    expect(container.querySelector('a[href="/TES/company/settings/rooms?room=room-tech"]')).toBeNull();
  });

  it("gives the people who may change the room an edit link, and the rules button only to rule writers", async () => {
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    await waitUntil(() =>
      expect(container.querySelector('a[href="/TES/company/settings/rooms?room=room-tech"]')?.textContent).toBe("Edit room"),
    );
    expect(button("Edit rules")).toBeTruthy();

    act(() => root.unmount());
    root = createRoot(container);
    client.clear();
    forkShellMocks.settings.mockResolvedValue({ canManage: false, manageableRoomIds: [] });
    mocks.access.getCurrentBoardAccess.mockResolvedValue({
      userId: "u-member",
      source: "session",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "operator", status: "active" }],
      user: null,
      keyId: null,
    });
    await render("/TES/rooms/teknoloji", "Örnek 5.0.8");
    await waitUntil(() => expect(mocks.access.getCurrentBoardAccess).toHaveBeenCalled());
    expect(button("Edit rules")).toBeUndefined();
    expect(container.querySelector('a[href="/TES/company/settings/rooms?room=room-tech"]')).toBeNull();
  });

  it("switches rules off and back on, keeps switched-off rules in their own group, and adds a new one", async () => {
    await render("/TES/rooms/teknoloji?tab=rules", "Premium kullanıcıya teklif yok.");
    expect(ruleTexts()).toEqual(["Premium kullanıcıya teklif yok."]);
    expect(offRuleTexts()).toEqual(["Gece 02:00'den önce sunucu güncellenmez."]);
    expect(container.textContent).toContain("Rules switched off (1)");
    expect(container.textContent).toContain("These are not sent to agents, and agents do not follow them.");
    expect(ruleSwitch("Premium kullanıcıya teklif yok.")?.getAttribute("aria-checked")).toBe("true");
    expect(ruleSwitch("Gece 02:00'den önce sunucu güncellenmez.")?.getAttribute("aria-checked")).toBe("false");
    // Nothing is deleted any more: there is no remove button and no confirmation dialog.
    expect(button("Remove")).toBeUndefined();

    await click(ruleSwitch("Premium kullanıcıya teklif yok."));
    await waitUntil(() => expect(mocks.rooms.updateStandingRule).toHaveBeenCalledWith("rule-1", { archived: true }));
    // It moves at once, although the refreshed room list still holds it as on in this test.
    await waitUntil(() => expect(container.textContent).toContain("This room has no rules switched on."));
    expect(offRuleTexts()).toEqual(["Premium kullanıcıya teklif yok.", "Gece 02:00'den önce sunucu güncellenmez."]);
    const moved = ruleSwitch("Premium kullanıcıya teklif yok.");
    expect(moved?.getAttribute("aria-checked")).toBe("false");
    // The switch keeps the focus in its new place.
    await waitUntil(() => expect(document.activeElement).toBe(moved));
    expect(document.body.textContent).toContain("Rule switched off");

    await click(ruleSwitch("Gece 02:00'den önce sunucu güncellenmez."));
    await waitUntil(() => expect(mocks.rooms.updateStandingRule).toHaveBeenCalledWith("rule-old", { archived: false }));
    await waitUntil(() => expect(ruleTexts()).toEqual(["Gece 02:00'den önce sunucu güncellenmez."]));
    expect(document.body.textContent).toContain("Rule switched on");

    await click(button("Add a rule"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(container.querySelector(`label[for="${textarea.id}"]`)?.textContent).toBe("New rule");
    const footer = [...(textarea.parentElement?.querySelectorAll("button") ?? [])].map((element) => element.textContent);
    expect(footer).toEqual(["Cancel", "Save"]);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(textarea, "  Gece yarısından sonra bildirim yok.  ");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Save"));
    await waitUntil(() =>
      expect(mocks.rooms.createStandingRule).toHaveBeenCalledWith("room-tech", "Gece yarısından sonra bildirim yok."),
    );
    // The new rule shows at once, switched on, and the form closes.
    await waitUntil(() =>
      expect(ruleTexts()).toEqual(["Gece 02:00'den önce sunucu güncellenmez.", "Gece yarısından sonra bildirim yok."]),
    );
    expect(ruleSwitch("Gece yarısından sonra bildirim yok.")?.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("disables rule changes with a plain message when the server refuses", async () => {
    mocks.rooms.updateStandingRule.mockRejectedValue(new ApiError("Forbidden", 403, null));
    await render("/TES/rooms/teknoloji?tab=rules", "Premium kullanıcıya teklif yok.");
    await click(ruleSwitch("Premium kullanıcıya teklif yok."));
    await waitUntil(() =>
      expect(container.textContent).toContain("Only this room's Responsible people, the company owner and admins can change its rules."),
    );
    expect(ruleTexts()).toEqual(["Premium kullanıcıya teklif yok."]);
    expect(ruleSwitch("Premium kullanıcıya teklif yok.")?.getAttribute("aria-checked")).toBe("true");
    expect(ruleSwitch("Premium kullanıcıya teklif yok.")?.disabled).toBe(true);
    expect(button("Add a rule")).toBeUndefined();
  });

  it("does not offer rule changes to a team member who does not decide", async () => {
    mocks.access.getCurrentBoardAccess.mockResolvedValue({
      userId: "u-member",
      source: "session",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "member", status: "active" }],
      user: null,
      keyId: null,
    });
    await render("/TES/rooms/teknoloji?tab=rules", "Only this room's Responsible people");
    expect(ruleTexts()).toEqual(["Premium kullanıcıya teklif yok."]);
    // They see which rules are on and off, but the switches do not move.
    expect(ruleSwitch("Premium kullanıcıya teklif yok.")?.disabled).toBe(true);
    expect(ruleSwitch("Gece 02:00'den önce sunucu güncellenmez.")?.disabled).toBe(true);
    expect(button("Add a rule")).toBeUndefined();
    expect(mocks.rooms.updateStandingRule).not.toHaveBeenCalled();
  });

  it("asks for changes with the marker, rejects without it, and shows the answer on the card", async () => {
    centerSwitch.on = false;
    await render("/TES/rooms/teknoloji?tab=decisions", "Panel düzeltmesi canlıya çıksın mı?");
    await click(button("Change…"));
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(textarea, "Önce QA bir kez daha baksın.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Send note"));
    await waitUntil(() =>
      expect(mocks.departments.rejectDecision).toHaveBeenCalledWith("issue-1", "d-tech", {
        reason: "Önce QA bir kez daha baksın.",
        changesRequested: true,
      }),
    );
    expect(mocks.issues.rejectInteraction).not.toHaveBeenCalled();
    // The card, the toast and the creative version use the same words.
    await waitUntil(() => expect(container.querySelector('article [role="status"]')?.textContent).toContain("Changes requested"));
    expect(document.body.textContent).toContain("Changes requested");
    expect(button("Approve")).toBeUndefined();
  });

  it("sends a plain no without the marker", async () => {
    centerSwitch.on = false;
    await render("/TES/rooms/teknoloji?tab=decisions", "Panel düzeltmesi canlıya çıksın mı?");
    await click(button("Reject"));
    await waitUntil(() =>
      expect(mocks.departments.rejectDecision).toHaveBeenCalledWith("issue-1", "d-tech", { reason: null, changesRequested: false }),
    );
    await waitUntil(() => expect(container.querySelector('article [role="status"]')?.textContent).toContain("Rejected"));
    expect(container.querySelector('article [role="status"]')?.textContent).not.toContain("Changes requested");
  });

  it("explains a room that does not exist", async () => {
    await render("/TES/rooms/yok", "Room not found");
    expect(container.textContent).toContain("There is no room with this name: yok.");
    expect(button("Back to the building")).toBeTruthy();
    expect(mocks.departments.decisionCenter).not.toHaveBeenCalled();
  });

  // Fork (UI tour A3): a room's address in a company without rooms shows the setup guide as the page.
  it("shows the setup guide at a room's address while the company has no rooms", async () => {
    mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: false, categoryRoutes: {}, departments: [] });
    forkShellMocks.setupPreview.mockResolvedValue({
      companyId: "company-1",
      preset: "app_company",
      name: "App company",
      rooms: [
        { key: "yonetim", name: "Management", description: null, color: null, categories: [], state: "new", departmentId: null },
      ],
      categoryMoves: [],
      routing: [],
      owners: [],
      timing: {},
    });
    await render("/TES/rooms/teknoloji", "This company has no rooms yet");
    expect(container.querySelector("h1")?.textContent).toBe("This company has no rooms yet");
    await waitUntil(() => expect(container.querySelector('a[href="/TES/company/settings/rooms?setup=1"]')?.textContent).toBe("Set up rooms"));
    expect(button("Overview")).toBeUndefined();
    expect(mocks.departments.decisionCenter).not.toHaveBeenCalled();
    expect(mocks.agents.list).not.toHaveBeenCalled();
  });

  // Fork (UX list A5): the room that decides creative work carries the creative pipeline as a tab.
  it("gives the Kreatif room a Creative pipeline tab with the pipeline in it", async () => {
    forkShellMocks.creative.list.mockResolvedValue({ companyId: "company-1", items: [] });
    forkShellMocks.creative.roadmap.mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    await render("/TES/rooms/kreatif?tab=creative", "Open on its own page");
    const tabGroup = container.querySelector('[role="group"][aria-label="Room sections"]')!;
    const tabs = [...tabGroup.querySelectorAll("button")].map((tab) => tab.textContent?.replace(/\d+$/, ""));
    // Fork (room info): "Info" sits right after the overview in every room, before the room's own tabs.
    expect(tabs).toEqual(["Overview", "Info", "Creative pipeline", "Decisions", "Agents", "Rules"]);
    expect(button("Creative pipeline")?.getAttribute("aria-pressed")).toBe("true");
    // The pipeline sits under the room's own title, as a section; the room keeps its breadcrumbs.
    expect(container.querySelector("h1")?.textContent).toBe("Kreatif stüdyo");
    expect([...container.querySelectorAll("h2")].some((heading) => heading.textContent === "Creative pipeline")).toBe(true);
    expect(container.querySelector('a[href="/TES/creative"]')?.textContent).toBe("Open on its own page");
    expect(mocks.setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Building", href: "/building" },
      { label: "Kreatif stüdyo" },
    ]);
    await waitUntil(() => expect(forkShellMocks.creative.list).toHaveBeenCalled());
  });

  it("keeps other rooms on their overview when the address asks for the creative tab", async () => {
    await render("/TES/rooms/teknoloji?tab=creative", "Örnek 5.0.8");
    expect(button("Creative pipeline")).toBeUndefined();
    expect(button("Overview")?.getAttribute("aria-pressed")).toBe("true");
    expect(forkShellMocks.creative.list).not.toHaveBeenCalled();
  });
});
