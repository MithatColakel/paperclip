// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DepartmentsResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { makeDecision, makeItem, makeRoom } from "../../../components/departments/rooms/test-fixtures";
import { Building } from "../Building";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn(), decisionCenter: vi.fn() },
  agents: { list: vi.fn() },
  heartbeats: { liveRunsForCompany: vi.fn() },
  rooms: { roadmap: vi.fn(), createStandingRule: vi.fn(), updateStandingRule: vi.fn() },
  auth: { getSession: vi.fn() },
  issues: { get: vi.fn(), addComment: vi.fn() },
  setBreadcrumbs: vi.fn(),
  // Fork (chat lane): the ask card's visibility and its chat.
  instanceSettings: { getExperimental: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  agentChats: { ensure: vi.fn() },
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/heartbeats", () => ({ heartbeatsApi: mocks.heartbeats }));
vi.mock("../../../api/auth", () => ({ authApi: mocks.auth }));
vi.mock("../../../api/issues", () => ({ issuesApi: mocks.issues }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/agentChats", () => ({ agentChatsApi: mocks.agentChats }));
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

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date(2026, 10, 26, 9, 40);

function departmentsResponse(overrides: Partial<DepartmentsResponse> = {}): DepartmentsResponse {
  return {
    companyId: "company-1",
    enabled: true,
    categoryRoutes: {},
    // One task is in both rooms (Teknoloji's product, Pazarlama's agent): the company counts it once,
    // in its agent's room.
    totals: {
      runningAgents: 1,
      pendingDecisions: 5,
      doneLast24h: 8,
      doneLast24hByDepartment: { "room-tech": 7, "room-mkt": 1 },
      openTasks: 13,
    },
    departments: [
      makeRoom({
        id: "room-tech",
        key: "teknoloji",
        name: "Teknoloji",
        members: [
          { userId: "local-board", name: "Deniz Örnek", role: "decider" },
          { userId: "u-member", name: "Örnek Üye", role: "member" },
        ],
        leadAgent: { id: "agent-be", name: "BackendEngineer", title: null, status: "running" },
        agents: [
          { id: "agent-be", name: "BackendEngineer", title: null, status: "running" },
          { id: "agent-qa", name: "QA", title: null, status: "idle" },
        ],
        projects: [{ id: "project-ios", name: "Örnek iOS" }],
        stats: { runningAgents: 1, pendingDecisions: 2, doneToday: 8, openTasks: 13 },
      }),
      makeRoom({
        id: "room-mkt",
        key: "pazarlama",
        name: "Pazarlama ve büyüme",
        categories: ["marketing", "pricing"],
        agents: [
          { id: "agent-ga", name: "Growth Analyst", title: null, status: "paused" },
          ...["A", "B", "C", "D", "E", "F"].map((letter) => ({
            id: `agent-${letter}`,
            name: `Helper ${letter}`,
            title: null,
            status: "idle",
          })),
        ],
        stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 1, openTasks: 0 },
      }),
    ],
    ...overrides,
  };
}

function seedApis() {
  mocks.departments.list.mockResolvedValue(departmentsResponse());
  mocks.departments.decisionCenter.mockResolvedValue({
    companyId: "company-1",
    view: "mine",
    items: [
      makeDecision({
        subjectId: "d-urgent",
        urgency: "urgent",
        deadlineAt: new Date(2026, 10, 26, 11, 40).toISOString(),
        card: {
          question: "Cihaz testi geçti mi?",
          what: "Test bitti.",
          why: "Yayın için gerekli.",
          ifYes: "Gönderilir.",
          ifNo: "Düzeltilir.",
        },
        createdByAgent: { id: "agent-be", name: "BackendEngineer" },
      }),
      makeDecision({ subjectId: "d-normal", title: "Panel düzeltmesi canlıya çıksın mı?" }),
    ],
    counts: { mine: 2, all: 3, byDepartment: { teknoloji: 2 }, unrouted: 0 },
  });
  mocks.agents.list.mockResolvedValue([
    { id: "agent-be", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", title: null, status: "running" },
    { id: "agent-qa", name: "QA", urlKey: "qa", role: "qa", title: null, status: "idle" },
    { id: "agent-ga", name: "Growth Analyst", urlKey: "growth-analyst", role: "general", title: null, status: "paused" },
  ]);
  mocks.heartbeats.liveRunsForCompany.mockResolvedValue([
    {
      id: "run-1",
      status: "running",
      agentId: "agent-be",
      agentName: "BackendEngineer",
      adapterType: "process",
      invocationSource: "assignment",
      triggerDetail: null,
      issueId: "issue-9",
      currentStatusMessage: "Ülke tablosu güncelleniyor",
      startedAt: new Date(2026, 10, 26, 9, 12).toISOString(),
      finishedAt: null,
      createdAt: new Date(2026, 10, 26, 9, 11).toISOString(),
    },
  ]);
  mocks.issues.get.mockResolvedValue({ id: "issue-9", identifier: "TES-9", title: "Bağlantı hataları ölçümü", status: "in_progress" });
  mocks.rooms.roadmap.mockResolvedValue({
    companyId: "company-1",
    unassignedOpenTasks: [],
    items: [
      makeItem({
        id: "release-ready",
        title: "Örnek 5.0.8",
        status: "ready",
        projectId: "project-ios",
        departmentId: "room-tech",
        department: { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null },
        targetDate: "2026-11-28",
      }),
      makeItem({
        id: "campaign-live",
        kind: "campaign",
        title: "Black Friday",
        status: "live",
        startDate: "2026-11-26",
        targetDate: "2026-11-30",
        department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama ve büyüme", color: null },
        departmentId: "room-mkt",
      }),
      makeItem({ id: "next-month", title: "Deneme 7.7", targetDate: "2026-12-20", departmentId: "room-tech" }),
    ],
  });
  mocks.auth.getSession.mockResolvedValue({
    session: { id: "s", userId: "local-board" },
    user: { id: "local-board", name: "Deniz Örnek", email: null, image: null },
    sentryDsn: null,
  });
  // Fork (chat lane): Agent Chat stays off unless a test turns it on.
  mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: false });
  mocks.access.getCurrentBoardAccess.mockResolvedValue({
    userId: "local-board",
    source: "local_implicit",
    isInstanceAdmin: true,
    companyIds: ["company-1"],
    memberships: [],
  });
  mocks.agentChats.ensure.mockResolvedValue({ id: "chat-1" });
  mocks.issues.addComment.mockResolvedValue({ id: "comment-1" });
}

describe("Building page", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    seedApis();
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    act(() => root.unmount());
    client.clear();
    container.remove();
    vi.useRealTimers();
    await i18n.changeLanguage("en");
  });

  async function render() {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/building"]}>
          <QueryClientProvider client={client}>
            <Building />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain("TES-9"));
    });
  }

  const link = (href: string) => container.querySelector(`a[href="${href}"]`);

  it("greets the signed-in person and sums up their decisions from the decision center", async () => {
    await render();
    const text = container.textContent ?? "";
    expect(container.querySelector("h1")?.textContent).toBe("Good morning, Deniz");
    expect(text).toContain("Thursday, November 26");
    expect(text).toContain("2 decisions came to you today");
    // When the page last read its data (Intl may put a narrow no-break space before "AM").
    expect(text.replace(/\s/gu, " ")).toContain("Last updated: 09:40 AM");
    expect(text).toContain("Urgent: 1");
    expect(text).toContain("Cihaz testi geçti mi?");
    expect(text).toContain("Prepared by BackendEngineer");
    expect(link("/TES/decision-center")).not.toBeNull();
    expect(mocks.departments.decisionCenter).toHaveBeenCalledWith("company-1", "mine");
    // Each decision row opens that decision's own page; "Go to my decisions" opens the list.
    const summary = container.querySelector('section[aria-label="Today\'s summary"]');
    expect(summary?.querySelector('a[href="/TES/decision-center/interaction/d-urgent"]')?.textContent).toContain(
      "Cihaz testi geçti mi?",
    );
    expect(summary?.textContent).toContain("By room");
  });

  it("shows the four numbers from real data", async () => {
    await render();
    const tiles = [...container.querySelectorAll('section[aria-label="Key numbers"] > div')].map((tile) => tile.textContent);
    expect(tiles[0]).toContain("Your pending decisions2");
    // The rest of the open decisions in the same list wait for other people (3 in all, 2 mine).
    expect(tiles[0]).toContain("With others: 1");
    expect(tiles[1]).toContain("Agents working1 / 3");
    expect(tiles[1]).toContain("Idle: 1");
    expect(tiles[1]).toContain("Paused: 1");
    // The company's own count, not the rooms' sum (9): one task belongs to two rooms.
    expect(tiles[2]).toContain("Tasks done in the last 24 hours8");
    // The split counts that task once too, so the parts add up to the total.
    expect(tiles[2]).toContain("By room: Teknoloji 7 · Pazarlama ve büyüme 1");
    expect(tiles[3]).toContain("Releases ready to ship1");
    expect(link("/TES/roadmap/release-ready")?.textContent).toBe("Örnek 5.0.8");
  });

  it("draws one card per room with its people, agents, numbers and roadmap line", async () => {
    await render();
    const cards = [...container.querySelectorAll("article")];
    expect(cards).toHaveLength(2);
    const tech = cards[0]!;
    expect(tech.querySelector('a[href="/TES/rooms/teknoloji"]')?.textContent).toBe("Teknoloji");
    expect(tech.textContent).toContain("Deniz Örnek");
    expect(tech.textContent).toContain("TeamÖÖrnek Üye");
    expect(tech.querySelector('a[href="/TES/agents/backendengineer"]')).not.toBeNull();
    expect(tech.textContent).toContain("BackendEngineer, Working");
    expect(tech.textContent).toContain("QA, Idle");
    expect(tech.textContent).toContain("Örnek 5.0.8 · Ready to ship · Target: Nov 28");
    expect(tech.querySelector('a[href="/TES/roadmap/release-ready"]')).not.toBeNull();

    const marketing = cards[1]!;
    expect(marketing.textContent).toContain("Company owner");
    expect(marketing.textContent).toContain("Growth Analyst, Paused");
    expect(marketing.textContent).toContain("Black Friday · Live · Ends: Nov 30");
    // Six agent chips, then one link for the rest.
    expect(marketing.querySelectorAll("ul li")).toHaveLength(7);
    const more = marketing.querySelector('a[aria-label="1 more agent"]');
    expect(more?.getAttribute("href")).toBe("/TES/rooms/pazarlama?tab=agents");
    expect(more?.textContent).toBe("+1");
  });

  it("lists this week's dates and who is working right now", async () => {
    await render();
    const week = container.querySelector('section[aria-labelledby="building-week-title"]');
    expect(week?.textContent).toContain("Today · Thu, Nov 26");
    expect(week?.textContent).toContain("Black FridayStarts · Campaign · Pazarlama ve büyüme");
    expect(week?.textContent).toContain("Örnek 5.0.8Target day · Release · Teknoloji");
    expect(week?.textContent).not.toContain("Deneme 7.7");

    const running = container.querySelector('section[aria-labelledby="building-running-title"]');
    expect(running?.textContent).toContain("Runs: 1 · Queued: 0");
    expect(running?.querySelector('a[href="/TES/issues/TES-9"]')?.textContent).toContain("Bağlantı hataları ölçümü");
    expect(running?.textContent).toContain("28 min");
    expect(running?.textContent).toContain("Ülke tablosu güncelleniyor");
    expect(running?.textContent).toContain("Teknoloji");
    expect(mocks.issues.get).toHaveBeenCalledWith("issue-9");
  });

  it("speaks Turkish when Turkish is chosen", async () => {
    await i18n.changeLanguage("tr");
    await render();
    const text = container.textContent ?? "";
    expect(container.querySelector("h1")?.textContent).toBe("Günaydın, Deniz");
    expect(text).toContain("26 Kasım Perşembe");
    expect(text).toContain("Bugün sana 2 karar düştü");
    expect(text).toContain("Odalara göre: Teknoloji 7 · Pazarlama ve büyüme 1");
    expect(text).toContain("Acil: 1");
    expect(text).toContain("Örnek 5.0.8 · Yayına hazır · Hedef: 28 Kas");
    expect(text).toContain("Şu an çalışanlar");
  });

  // Fork (UI tour A1, A3): Bina opens without rooms too; the setup guide stands where the rooms go.
  it("opens without rooms, with the setup guide in place of the rooms", async () => {
    mocks.departments.list.mockResolvedValue(departmentsResponse({ enabled: false, departments: [] }));
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/AJA/building"]}>
          <QueryClientProvider client={client}>
            <Building />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain("This company has no rooms yet"));
    });
    expect(container.querySelector('[data-testid="rooms-setup-guide"]')).not.toBeNull();
    expect(container.querySelector('section[aria-labelledby="building-rooms-title"]')).toBeNull();
    // Decisions, the numbers, the running work and this week's dates are read as with rooms.
    expect(mocks.departments.decisionCenter).toHaveBeenCalled();
    expect(mocks.rooms.roadmap).toHaveBeenCalled();
    expect(container.textContent).not.toContain("Open the dashboard");
    // The "done in 24 hours" tile needs the rooms' counts, so it is left out rather than shown as failed.
    expect(container.textContent).not.toContain("Tasks done in the last 24 hours");
    // Every decision goes to the owners: the summary names no room.
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain("Cihaz testi geçti mi?"));
    });
    const summary = container.querySelector('section[aria-label="Today\'s summary"]');
    expect(summary?.textContent).not.toContain("By room");
    expect(summary?.textContent).not.toContain("Not routed to a room");
    expect(summary?.querySelector('a[href$="/decision-center/interaction/d-urgent"]')).not.toBeNull();
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelectorAll('section[aria-label="Key numbers"] > div')).toHaveLength(3));
    });
  });

  const kpiTiles = () =>
    [...container.querySelectorAll('section[aria-label="Key numbers"] > div')].map((tile) => tile.textContent ?? "");

  async function waitForText(text: string) {
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain(text));
    });
  }

  it("never claims zero decisions when the decision center cannot be loaded", async () => {
    mocks.departments.decisionCenter.mockRejectedValue(new Error("decision center down"));
    await render();
    await waitForText("decision center down");
    const summary = container.querySelector('section[aria-label="Today\'s summary"]');
    expect(summary?.querySelector("h2")?.textContent).toBe("Your decisions");
    expect(summary?.querySelector('[role="alert"]')?.textContent).toContain("Decisions could not be loaded.");
    expect(container.textContent).not.toContain("No decisions for you today");
    expect(container.textContent).not.toContain("Nothing waiting for you");
    const [decisionsTile] = kpiTiles();
    expect(decisionsTile).toBe("Your pending decisions—This section could not be loaded.");
    expect(link("/TES/decision-center")?.textContent).toBe("Go to my decisions");
  });

  it("does not turn a failed roadmap into 'no open work' on the room cards", async () => {
    mocks.rooms.roadmap.mockRejectedValue(new Error("roadmap down"));
    await render();
    await waitForText("roadmap down");
    const cards = [...container.querySelectorAll("article")];
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.textContent).toContain("The roadmap could not be loaded");
      expect(card.textContent).not.toContain("No open work right now");
      expect(card.textContent).not.toContain("open tasks");
    }
    expect(kpiTiles()[3]).toBe("Releases ready to ship—This section could not be loaded.");
  });

  it("shows a failed agents list on its tile instead of loading forever", async () => {
    mocks.agents.list.mockRejectedValue(new Error("agents down"));
    await render();
    await waitForText("agents down");
    // The company's own running count still shows; the rest of the tile says it could not load.
    expect(kpiTiles()[1]).toBe("Agents working1This section could not be loaded.");

    mocks.departments.list.mockResolvedValue(departmentsResponse({ totals: undefined }));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["departments"] });
    });
    await act(async () => {
      await vi.waitFor(() => expect(kpiTiles()[1]).toBe("Agents working—This section could not be loaded."));
    });
  });

  it("counts missed answer-by times apart from the next one ahead", async () => {
    mocks.departments.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "mine",
      items: [
        makeDecision({ subjectId: "late", deadlineAt: new Date(2026, 10, 26, 9, 0).toISOString() }),
        makeDecision({ subjectId: "soon", urgency: "urgent", deadlineAt: new Date(2026, 10, 26, 11, 40).toISOString() }),
      ],
      counts: { mine: 2, all: 2, byDepartment: { teknoloji: 2 }, unrouted: 0 },
    });
    await render();
    // Intl may put a narrow no-break space before "AM".
    expect(kpiTiles()[0].replace(/\s/gu, " ")).toBe(
      "Your pending decisions2Urgent: 1 · Overdue: 1 · Next due: 11:40 AM",
    );
  });

  it("counts a room lead who is not in the room's agent list, like the room page", async () => {
    mocks.departments.list.mockResolvedValue(
      departmentsResponse({
        departments: [
          makeRoom({
            id: "room-tech",
            key: "teknoloji",
            name: "Teknoloji",
            leadAgent: { id: "agent-lead", name: "Uygulama Yöneticisi", title: null, status: "idle" },
            agents: [{ id: "agent-qa", name: "QA", title: null, status: "idle" }],
          }),
        ],
      }),
    );
    await render();
    const card = container.querySelector("article");
    expect(card?.querySelector("header")?.textContent).toContain("2 agents");
    expect(card?.querySelector('ul[aria-label="Agents"]')?.textContent).toContain("Uygulama Yöneticisi");
  });

  it("says plainly when a section cannot load", async () => {
    mocks.heartbeats.liveRunsForCompany.mockRejectedValue(new Error("server down"));
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/building"]}>
          <QueryClientProvider client={client}>
            <Building />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain("server down"));
    });
    const running = container.querySelector('section[aria-labelledby="building-running-title"]');
    expect(running?.querySelector('[role="alert"]')?.textContent).toContain("This section could not be loaded.");
    expect(container.textContent).toContain("2 decisions came to you today");
  });

  it("tells decisions that came today from older ones still waiting", async () => {
    mocks.departments.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "mine",
      items: [
        makeDecision({ subjectId: "new", createdAt: new Date(2026, 10, 26, 8, 0).toISOString() }),
        makeDecision({ subjectId: "old-1", createdAt: new Date(2026, 10, 25, 18, 0).toISOString() }),
        makeDecision({ subjectId: "old-2", createdAt: new Date(2026, 10, 24, 9, 0).toISOString() }),
      ],
      counts: { mine: 3, all: 3, byDepartment: { teknoloji: 3 }, unrouted: 0 },
    });
    await render();
    const summary = container.querySelector('section[aria-label="Today\'s summary"]');
    expect(summary?.querySelector("h2")?.textContent).toBe("1 decision came to you today");
    expect(summary?.textContent).toContain("Waiting for you in all: 3");

    mocks.departments.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "mine",
      items: [makeDecision({ subjectId: "old-1", createdAt: new Date(2026, 10, 25, 18, 0).toISOString() })],
      counts: { mine: 1, all: 1, byDepartment: { teknoloji: 1 }, unrouted: 0 },
    });
    await act(async () => {
      await client.invalidateQueries();
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(container.querySelector('section[aria-label="Today\'s summary"] h2')?.textContent).toBe(
          "1 decision is waiting for you",
        ),
      );
    });
  });

  // Fork (chat lane, plan §7.13): ask the coordinator from the Building.
  describe("asking the project manager", () => {
    function withProjectManager() {
      mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: true });
      mocks.agents.list.mockResolvedValue([
        { id: "agent-be", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", title: null, status: "running" },
        { id: "agent-pm", name: "Project Manager", urlKey: "project-manager", role: "pm", title: null, status: "idle" },
      ]);
    }

    async function waitForCard() {
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector('[data-testid="ask-coordinator"]')).not.toBeNull());
      });
      return container.querySelector<HTMLElement>('[data-testid="ask-coordinator"]')!;
    }

    afterEach(() => {
      Reflect.deleteProperty(window, "matchMedia");
    });

    it("sits at the top of the right rail", async () => {
      withProjectManager();
      await render();
      const card = await waitForCard();
      expect(card.closest("aside")).not.toBeNull();
      expect(card.parentElement?.firstElementChild).toBe(card);
      expect(card.querySelector("h2")?.textContent).toBe("Ask the project manager");
      expect(card.textContent).toContain("The answer comes in the chat. If you ask for work, it opens the task.");
      expect(card.querySelector('a[href="/TES/chats"]')?.textContent).toBe("All chats");
      expect(container.querySelectorAll('[data-testid="ask-coordinator"]')).toHaveLength(1);
    });

    it("moves to the top of the page when the page is one column", async () => {
      withProjectManager();
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: (query: string) => ({
          matches: true,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      });
      await render();
      const card = await waitForCard();
      expect(card.closest("aside")).toBeNull();
      // Right under the greeting, before the decisions.
      expect(card.previousElementSibling?.tagName).toBe("HEADER");
      expect(container.querySelectorAll('[data-testid="ask-coordinator"]')).toHaveLength(1);
    });

    it("stays away when Agent Chat is off, and tells the owner why", async () => {
      await render();
      expect(container.querySelector('[data-testid="ask-coordinator"]')).toBeNull();
      expect(container.querySelector('a[href="/TES/chats"]')).toBeNull();
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector('[data-testid="ask-coordinator-chat-off"]')).not.toBeNull());
      });
      expect(container.querySelector('[data-testid="ask-coordinator-chat-off"]')?.textContent).toContain("Agent Chat is off on this instance");
    });
  });

  it("does not add the rooms up when the company count is missing", async () => {
    mocks.departments.list.mockResolvedValue(departmentsResponse({ totals: undefined }));
    await render();
    expect(kpiTiles()[2]).toBe("Tasks done in the last 24 hours—This section could not be loaded.");
  });
});
