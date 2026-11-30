// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatDayRange,
  formatDayShort,
  formatMoneyCents,
  type BusinessEntriesQueryInput,
  type BusinessSourcesResponse,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { ToastProvider } from "../../../context/ToastContext";
import { i18n } from "../../../i18n";
import { makeCreativeItem, makeItem, makeRoom } from "../../../components/departments/rooms/test-fixtures";
import { deviceView, financeAccess, sourceView } from "../../../components/departments/finance/finance-test-fixtures";
import { marketingRoom, sampleReturnsView } from "../../../components/departments/finance/money-tabs-test-fixtures";
import { sampleSummary } from "../../../components/departments/finance/overview-test-fixtures";
import { SAMPLE_ATTRIBUTION } from "../../../components/departments/finance/attribution-test-fixtures";
import { RoomPage } from "../RoomPage";

/**
 * Fork (room info, owner decision 2026-11-30): the "Bilgiler" tab of the room page. Each room shows the blocks its own
 * data calls for (connections for the marketing room, versions for a room with products, the work queue for the room
 * that decides creative work, profit and loss with waiting decisions for the management room), each read with its
 * API's own role rules. Every name and figure here is invented.
 */

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn(), decisionCenter: vi.fn(), rejectDecision: vi.fn() },
  agents: { list: vi.fn() },
  heartbeats: { liveRunsForCompany: vi.fn() },
  rooms: { roadmap: vi.fn(), createStandingRule: vi.fn(), updateStandingRule: vi.fn(), openWork: vi.fn(), flowWaits: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  issues: { acceptInteraction: vi.fn(), rejectInteraction: vi.fn() },
  instanceSettings: { getExperimental: vi.fn() },
  auth: { getSession: vi.fn() },
  finance: { access: vi.fn(), sources: vi.fn(), returns: vi.fn(), entries: vi.fn(), summary: vi.fn(), attribution: vi.fn(), requestConnection: vi.fn() },
  creative: { list: vi.fn(), roadmap: vi.fn() },
  setBreadcrumbs: vi.fn(),
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/heartbeats", () => ({ heartbeatsApi: mocks.heartbeats }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/issues", () => ({ issuesApi: mocks.issues }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/auth", () => ({ authApi: mocks.auth }));
vi.mock("../../../api/business-finance", () => ({ businessFinanceApi: mocks.finance }));
vi.mock("../../../hooks/useAgentChatNavigation", () => ({ useOpenAgentChat: () => vi.fn() }));
vi.mock("../../../api/rooms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/rooms")>()),
  roomsApi: mocks.rooms,
}));
vi.mock("../../../api/creative", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/creative")>()),
  creativeApi: mocks.creative,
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

const managementRoom = makeRoom({
  id: "room-mgmt",
  key: "yonetim",
  name: "Yönetim ofisi",
  categories: ["budget", "legal_privacy", "access_security", "strategy"],
});
const techRoom = makeRoom({
  id: "room-tech",
  key: "teknoloji",
  name: "Teknoloji",
  categories: ["technical"],
  projects: [
    { id: "project-ios", name: "Örnek iOS" },
    { id: "project-node", name: "Örnek Node" },
    { id: "project-panel", name: "Örnek panel" },
  ],
});
const creativeRoom = makeRoom({ id: "room-kre", key: "kreatif", name: "Kreatif stüdyo", categories: ["design", "creative"] });
const supportRoom = makeRoom({ id: "room-dest", key: "destek", name: "Destek", categories: [] });

const ADAPTY = "src-adapty";
const APPLE = "src-apple";
const AS_OF = "2026-11-29";

function ownerSources(): BusinessSourcesResponse {
  return {
    month: "2026-11",
    asOfDay: AS_OF,
    financeTimeZone: "Europe/Istanbul",
    sources: [
      sourceView(
        { id: APPLE, name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
        { displayStatus: "late", lastDataDay: "2026-11-27", device: deviceView({ deviceName: "Örnek Mac A" }) },
      ),
      sourceView(
        { id: ADAPTY, name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" },
        {
          lastDataDay: AS_OF,
          secret: { configured: true, origin: "created", latestVersion: 1, lastRotatedAt: null, testedVersionMatches: true },
        },
      ),
      // Typed-in money is not marketing data: no card.
      sourceView({ id: "src-manual", name: "Sunucu, araç ve abonelik giderleri", service: "manual_expenses", mode: "manual" }, { projectId: null, projectName: null }),
    ],
  };
}

const day = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * day - 60 * 60 * 1000).toISOString();

function seedApis() {
  mocks.departments.list.mockResolvedValue({
    companyId: "company-1",
    enabled: true,
    categoryRoutes: {},
    departments: [managementRoom, techRoom, marketingRoom, creativeRoom, supportRoom],
  });
  mocks.departments.decisionCenter.mockResolvedValue({
    companyId: "company-1",
    view: "all",
    items: [],
    counts: { mine: 2, all: 5, byDepartment: { yonetim: 3, pazarlama: 2 }, unrouted: 0 },
  });
  mocks.agents.list.mockResolvedValue([]);
  mocks.heartbeats.liveRunsForCompany.mockResolvedValue([]);
  mocks.rooms.openWork.mockResolvedValue({ departmentId: "room-tech", total: 0, byPriority: { critical: 0, high: 0, medium: 0, low: 0 }, top: [] });
  mocks.rooms.flowWaits.mockResolvedValue({
    departmentId: "room-tech",
    generatedAt: "2026-11-30T10:00:00.000Z",
    unassigned: { count: 0, oldestSince: null, top: [] },
    coordinator: { count: 0, oldestSince: null, top: [], agent: null },
  });
  mocks.rooms.roadmap.mockResolvedValue({
    companyId: "company-1",
    unassignedOpenTasks: [],
    items: [
      makeItem({ id: "ios-501", title: "Örnek iOS 5.0.1", status: "released", projectId: "project-ios", completedAt: "2026-11-10T10:00:00.000Z", metadata: { platform: "ios" } }),
      makeItem({ id: "ios-502", title: "Örnek iOS 5.0.2", status: "released", projectId: "project-ios", completedAt: "2026-11-20T10:00:00.000Z", metadata: { platform: "ios" } }),
      makeItem({ id: "ios-503", title: "Örnek iOS 5.0.3", status: "in_review", projectId: "project-ios", targetDate: "2026-12-03", metadata: { platform: "ios" } }),
      makeItem({ id: "ios-510", title: "Örnek iOS 5.1.0", status: "planned", projectId: "project-ios", targetDate: "2026-12-20", metadata: { platform: "ios" } }),
      makeItem({
        id: "node-318",
        title: "Örnek Node 3.1.8",
        status: "released",
        projectId: "project-node",
        completedAt: "2026-11-28T10:00:00.000Z",
        metadata: { platform: "server", rollout: { done: 45, total: 45, checkedAt: "2026-11-29T14:05:00.000Z" } },
      }),
      makeItem({
        id: "node-319",
        title: "Örnek Node 3.1.9",
        status: "testing",
        projectId: "project-node",
        targetDate: "2026-12-05",
        metadata: { platform: "server", rollout: { done: 12, total: 45 } },
      }),
      makeItem({ id: "camp", kind: "campaign", title: "Örnek kampanya", status: "live", projectId: "project-ios" }),
      makeItem({ id: "other", title: "Başka ürün 1.0", status: "released", projectId: "project-other", completedAt: "2026-11-29T10:00:00.000Z" }),
    ],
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
  mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: false });
  mocks.auth.getSession.mockResolvedValue({ session: { id: "s", userId: "local-board" }, user: { id: "local-board", name: "Owner" } });
  mocks.finance.access.mockResolvedValue(financeAccess());
  mocks.finance.sources.mockResolvedValue(ownerSources());
  mocks.finance.returns.mockResolvedValue(sampleReturnsView());
  // A decider reads the AppsFlyer sources from the attribution read: none here.
  mocks.finance.attribution.mockResolvedValue({ ...SAMPLE_ATTRIBUTION, sources: [], products: [] });
  mocks.finance.summary.mockResolvedValue(sampleSummary());
  mocks.finance.entries.mockImplementation(async (_companyId: string, query: BusinessEntriesQueryInput) => ({
    month: null,
    from: query.from,
    to: query.to,
    totals:
      query.sourceId === ADAPTY
        ? { count: 30, incomeCents: "1234500.0000000", expenseCents: "0", estimatedCount: 0, voidedCount: 0 }
        : { count: 28, incomeCents: "0", expenseCents: "533000.0000000", estimatedCount: 0, voidedCount: 0 },
    entries: [],
    nextCursor: null,
  }));
  mocks.creative.list.mockResolvedValue({
    companyId: "company-1",
    items: [
      makeCreativeItem({ id: "c-brief", stage: "brief", createdAt: daysAgo(2) }),
      makeCreativeItem({
        id: "c-old",
        kind: "design",
        stage: "draft",
        createdAt: daysAgo(12),
        latestVersionDecisionPending: true,
        issue: { id: "issue-old", identifier: null, title: "Yılbaşı ekranı", status: "todo", assigneeAgentName: null },
      }),
      makeCreativeItem({ id: "c-draft", stage: "draft", createdAt: daysAgo(1), latestVersionDecisionPending: true }),
      makeCreativeItem({ id: "c-live", stage: "live", createdAt: daysAgo(40) }),
      makeCreativeItem({ id: "c-done", stage: "finished", createdAt: daysAgo(60) }),
    ],
  });
  mocks.creative.roadmap.mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
}

const en = { locale: "en" } as const;

describe("Room page info tab", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    seedApis();
    await i18n.changeLanguage("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render(path: string) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <QueryClientProvider client={client}>
            <ToastProvider>
              <Routes>
                <Route path="/:companyPrefix/rooms/:roomKey" element={<RoomPage />} />
              </Routes>
            </ToastProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    });
  }

  async function waitUntil(check: () => void) {
    await act(async () => {
      await vi.waitFor(check);
    });
  }

  async function rerender(path: string) {
    act(() => root.unmount());
    root = createRoot(container);
    await render(path);
  }

  const tabButtons = () =>
    [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Room sections"] button')].map((button) =>
      button.textContent?.replace(/\d+$/, "").trim(),
    );
  const tabButton = (text: string) =>
    [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Room sections"] button')].find(
      (button) => button.textContent?.replace(/\d+$/, "").trim() === text,
    );
  const block = (name: string) => container.querySelector(`[data-room-info-block="${name}"]`);
  const card = (key: string) => container.querySelector(`[data-room-info-source="${key}"]`);
  const linkHref = (key: string) => container.querySelector(`[data-room-info-link="${key}"]`)?.getAttribute("href") ?? null;

  it("puts Info right after the overview and opens it", async () => {
    await render("/TES/rooms/teknoloji");
    expect(tabButtons()).toEqual(["Overview", "Info", "Decisions", "Agents", "Rules"]);
    expect(container.querySelector("[data-room-info]")).toBeNull();
    await act(async () => {
      tabButton("Info")!.click();
    });
    await waitUntil(() => expect(block("releases")).not.toBeNull());
    expect(tabButton("Info")?.getAttribute("aria-pressed")).toBe("true");
    // A room with products only needs the roadmap; Finans is never asked.
    expect(block("connections")).toBeNull();
    expect(block("management")).toBeNull();
    expect(mocks.finance.access).not.toHaveBeenCalled();
  });

  it("shows each product's live version and next release with platform, rollout and links", async () => {
    await render("/TES/rooms/teknoloji?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-room-info-product="project-ios"]')).not.toBeNull());
    expect(mocks.rooms.roadmap).toHaveBeenCalledWith("company-1");
    expect([...container.querySelectorAll("[data-room-info-product]")].map((entry) => entry.getAttribute("data-room-info-product"))).toEqual([
      "project-ios",
      "project-node",
      "project-panel",
    ]);

    const ios = container.querySelector('[data-room-info-product="project-ios"]')!;
    const live = ios.querySelector('[data-room-info-release="live"]')!;
    expect(live.textContent).toContain("Örnek iOS 5.0.2");
    expect(live.textContent).toContain("Released");
    expect(live.textContent).toContain("iOS app");
    expect(live.textContent).toContain("Released Nov 20");
    expect(live.querySelector('a[href="/TES/roadmap/ios-502"]')).not.toBeNull();
    const next = ios.querySelector('[data-room-info-release="next"]')!;
    expect(next.textContent).toContain("Örnek iOS 5.0.3");
    expect(next.textContent).toContain("In store review");
    expect(next.textContent).toContain("Target: Dec 3");
    expect(next.querySelector('a[href="/TES/roadmap/ios-503"]')).not.toBeNull();
    const versions = ios.querySelector('a[href="/TES/roadmap/versions/project-ios"]');
    expect(versions?.textContent).toBe("Version history");
    expect(versions?.getAttribute("aria-label")).toBe("Örnek iOS: version history");

    const node = container.querySelector('[data-room-info-product="project-node"]')!;
    expect(node.querySelector('[data-room-info-release="live"]')?.textContent).toContain("Servers");
    expect(node.querySelector('[data-room-info-release="live"] [data-room-info-rollout]')?.textContent).toContain("Rollout: 45/45 servers");
    expect(node.querySelector('[data-room-info-release="next"] [data-room-info-rollout]')?.textContent).toBe("Rollout: 12/45 servers");
    // A product without releases says so.
    const panel = container.querySelector('[data-room-info-product="project-panel"]')!;
    expect(panel.textContent).toContain("No version is live yet.");
    expect(panel.textContent).toContain("No release is planned.");
    expect(linkHref("roadmap")).toBe("/TES/roadmap?room=teknoloji");
  });

  it("shows AppsFlyer's own figures once the company has an AppsFlyer source (2026-11-30)", async () => {
    const sources = ownerSources();
    sources.sources.push(
      sourceView(
        { id: "src-af", name: "AppsFlyer · Örnek uygulama A", service: "appsflyer", mode: "server_pull" },
        { lastDataDay: AS_OF },
      ),
    );
    mocks.finance.sources.mockResolvedValue(sources);
    mocks.finance.attribution.mockResolvedValue(SAMPLE_ATTRIBUTION);
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-finance-block="attribution"]')).not.toBeNull());
    expect(mocks.finance.attribution).toHaveBeenCalledWith("company-1", null);
  });

  it("shows no AppsFlyer table while the company has no AppsFlyer source", async () => {
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card(ADAPTY)?.textContent).toContain("income"));
    expect(container.querySelector('[data-finance-block="attribution"]')).toBeNull();
    expect(mocks.finance.attribution).not.toHaveBeenCalled();
  });

  it("gives an owner one card per marketing source with its way, status, last day and last 30 days", async () => {
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card(ADAPTY)?.textContent).toContain("income"));
    expect(mocks.finance.sources).toHaveBeenCalledWith("company-1");
    expect(mocks.finance.entries).toHaveBeenCalledWith("company-1", {
      sourceId: ADAPTY,
      from: "2026-10-31",
      to: AS_OF,
      limit: 1,
      includeAgentCost: "false",
    });
    expect(mocks.finance.entries).toHaveBeenCalledWith("company-1", expect.objectContaining({ sourceId: APPLE }));
    const range = formatDayRange("2026-10-31", AS_OF, "en");

    const adapty = card(ADAPTY)!.textContent ?? "";
    expect(adapty).toContain("Adapty");
    expect(adapty).toContain("Örnek uygulama A");
    expect(adapty).toContain("From the server: Paperclip pulls it every day · Key in the vault; no agent sees it");
    expect(adapty).toContain("Connected");
    expect(adapty).toContain(formatDayShort(AS_OF, "en"));
    expect(adapty).toContain(`Last 30 days (${range})`);
    expect(adapty).toContain(`income ${formatMoneyCents("1234500.0000000", en)}`);

    await waitUntil(() => expect(card(APPLE)?.textContent).toContain("spend"));
    const apple = card(APPLE)!.textContent ?? "";
    expect(apple).toContain("Apple Ads");
    expect(apple).toContain("From the Mac: Örnek Mac A sends it (the app's own Mac, never a shared server)");
    expect(apple).toContain("Late");
    expect(apple).toContain(formatDayShort("2026-11-27", "en"));
    expect(apple).toContain(`spend ${formatMoneyCents("533000.0000000", en)}`);

    // No typed-in source; AppsFlyer is an optional connection the owner may add (owner request 2026-11-30).
    expect(card("src-manual")).toBeNull();
    const appsflyer = card("optional:appsflyer")!;
    expect(appsflyer.textContent).toContain("AppsFlyer");
    expect(appsflyer.querySelector("[data-room-info-optional]")?.textContent).toBe("Optional · not connected");
    expect(appsflyer.textContent).toContain("From the server");
    expect(appsflyer.textContent).toContain("AppsFlyer is not connected. Connecting is optional; once connected, its data shows here.");
    expect(appsflyer.textContent).not.toContain("Missing");
    expect(appsflyer.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("appsflyer");
    const connect = appsflyer.querySelector("[data-room-info-connect]");
    expect(connect?.textContent).toBe("Connect");
    expect(connect?.getAttribute("href")).toBe("/TES/finance/sources?add=appsflyer");
    expect(connect?.getAttribute("aria-label")).toBe("AppsFlyer: connect");
    // Owners connect; they never ask.
    expect(appsflyer.querySelector("[data-room-info-ask]")).toBeNull();
    expect([...container.querySelectorAll("[data-room-info-source]")].map((entry) => entry.getAttribute("data-room-info-source"))).toEqual([
      ADAPTY,
      APPLE,
      "optional:appsflyer",
    ]);

    expect(linkHref("returns")).toBe("/TES/finance/returns");
    expect(linkHref("campaigns")).toBe("/TES/finance/returns?mapping=1");
    expect(linkHref("sources")).toBe("/TES/finance/sources");
    await waitUntil(() => expect(container.querySelector("[data-room-info-returns]")).not.toBeNull());
    const returns = container.querySelector("[data-room-info-returns]")!.textContent ?? "";
    expect(returns).toContain("Campaign-linked ad spend · November");
    expect(returns).toContain(formatMoneyCents("642000.0000000", en));
    expect(container.querySelector("[data-finance-off]")).toBeNull();
  });

  it("gives a marketing decider the sources Getiri lists, without the owner's routes or Kaynaklar", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card("source-adapty-a")).not.toBeNull());
    expect(mocks.finance.returns).toHaveBeenCalledWith("company-1", null);
    expect(mocks.finance.sources).not.toHaveBeenCalled();
    expect(mocks.finance.entries).not.toHaveBeenCalled();

    const adapty = card("source-adapty-a")!.textContent ?? "";
    expect(adapty).toContain("Adapty");
    expect(adapty).toContain("Örnek uygulama A");
    expect(adapty).toContain("From the server: Paperclip pulls it every day");
    expect(adapty).not.toContain("Key in the vault");
    expect(adapty).not.toContain("Last 30 days");
    const apple = card("source-apple-b")!.textContent ?? "";
    expect(apple).toContain("Örnek uygulama B");
    expect(apple).toContain("From the Mac: the app's own Mac sends it, never a shared server");
    expect(apple).toContain("Late");
    // AppsFlyer is optional: a decider asks the owners for it and never gets the owner's "Connect".
    await waitUntil(() => expect(card("optional:appsflyer")).not.toBeNull());
    expect(mocks.finance.attribution).toHaveBeenCalledWith("company-1", null);
    expect(card("optional:appsflyer")?.querySelector("[data-room-info-optional]")?.textContent).toBe("Optional · not connected");
    expect(card("optional:appsflyer")?.querySelector("[data-room-info-connect]")).toBeNull();
    expect(card("optional:appsflyer")?.querySelector('[data-room-info-ask="idle"] button')?.textContent).toBe("Ask for it");
    expect(linkHref("returns")).toBe("/TES/finance/returns");
    expect(linkHref("campaigns")).toBe("/TES/finance/returns?mapping=1");
    expect(linkHref("sources")).toBeNull();
    expect(container.querySelector("[data-room-info-returns]")).not.toBeNull();
  });

  it("says Mac'ten and what is missing in Turkish", async () => {
    await i18n.changeLanguage("tr");
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card("source-apple-b")).not.toBeNull());
    expect(container.querySelector('[role="group"] button[aria-pressed="true"]')?.textContent).toBe("Bilgiler");
    expect(block("connections")?.querySelector("h2")?.textContent).toBe("Bağlantılar ve veriler");
    expect(card("source-apple-b")?.textContent).toContain("Mac'ten: uygulamanın kendi Mac'i gönderir, ortak bir sunucu değil");
    expect(card("source-adapty-a")?.textContent).toContain("Sunucudan: Paperclip her gün çeker");
    await waitUntil(() => expect(card("optional:appsflyer")).not.toBeNull());
    const appsflyer = card("optional:appsflyer")?.textContent ?? "";
    expect(appsflyer).toContain("İsteğe bağlı · bağlı değil");
    expect(appsflyer).toContain("AppsFlyer bağlı değil. Bağlamak isteğe bağlı; bağlanırsa verisi burada görünür.");
    expect(appsflyer).toContain("Nasıl bağlanır?");
    expect(appsflyer).toContain("Bağlanmasını iste");
    // Nothing optional reads as missing.
    expect(block("connections")?.textContent).not.toContain("Eksik");
  });

  // Fork (room info, owner request 2026-11-30): "Projelerde zorunlu olmasın ama eklenmek istediğinde bildirilsin".
  it("lets a marketing decider ask the owners for an optional connection and says what happened", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    let answer: (value: unknown) => void = () => undefined;
    mocks.finance.requestConnection.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card("optional:appsflyer")?.querySelector('[data-room-info-ask="idle"] button')).not.toBeNull());
    const askButton = () => card("optional:appsflyer")!.querySelector<HTMLButtonElement>("[data-room-info-ask] button");
    expect(askButton()?.getAttribute("aria-label")).toBe("AppsFlyer: ask the owners to connect it");
    await act(async () => askButton()!.click());
    // Sent once, for the company (the decider's read names no AppsFlyer product); the button waits meanwhile.
    expect(mocks.finance.requestConnection).toHaveBeenCalledWith("company-1", { service: "appsflyer" });
    await waitUntil(() => expect(askButton()?.textContent).toBe("Asking…"));
    expect(askButton()?.disabled).toBe(true);
    await act(async () => answer({ link: { id: "link-1", interactionId: "int-1" }, issue: { id: "issue-1", identifier: "TES-9" } }));
    await waitUntil(() => expect(card("optional:appsflyer")?.querySelector('[data-room-info-ask="asked"]')).not.toBeNull());
    expect(card("optional:appsflyer")?.querySelector('[role="status"]')?.textContent).toBe(
      "Asked: a decision card went to the company's owners. Once connected, it shows here.",
    );
    expect(askButton()).toBeNull();
    expect(mocks.finance.requestConnection).toHaveBeenCalledTimes(1);

    // Someone asked already: said as a status, not as a failure.
    mocks.finance.requestConnection.mockRejectedValueOnce(
      new ApiError("Open", 409, { error: "Open", code: "connection_request_open", details: { code: "connection_request_open", linkId: "link-1" } }),
    );
    await rerender("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(askButton()).not.toBeNull());
    await act(async () => askButton()!.click());
    await waitUntil(() => expect(card("optional:appsflyer")?.querySelector('[data-room-info-ask="open"]')?.textContent).toBe(
      "A request for this connection is already open; once the owners answer, it shows here.",
    ));
    expect(block("connections")?.querySelector('[role="alert"]')).toBeNull();

    // A failure says why and offers the button again.
    mocks.finance.requestConnection.mockRejectedValueOnce(new ApiError("Server error", 500, { error: "Server error" }));
    await rerender("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(askButton()).not.toBeNull());
    await act(async () => askButton()!.click());
    await waitUntil(() => expect(card("optional:appsflyer")?.querySelector('[role="alert"]')?.textContent).toContain("The request could not be sent:"));
    expect(askButton()?.textContent).toBe("Ask for it");
    expect(askButton()?.disabled).toBe(false);
  });

  it("shows an owner's source never connected as optional, with its own flow and no warning", async () => {
    const sources = ownerSources();
    sources.sources.push(
      sourceView(
        { id: "src-adapty-b", name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" },
        { projectId: "project-b", projectName: "Örnek uygulama B", displayStatus: "not_connected", lastDataDay: null },
      ),
    );
    mocks.finance.sources.mockResolvedValue(sources);
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card("src-adapty-b")).not.toBeNull());
    const unconnected = card("src-adapty-b")!;
    expect(unconnected.querySelector("[data-room-info-optional]")?.textContent).toBe("Optional · not connected");
    // The neutral optional pill replaces the status pill; nothing red, nothing counted.
    expect(unconnected.querySelector("[data-finance-status]")).toBeNull();
    expect(unconnected.querySelector("[data-room-info-connect]")?.getAttribute("href")).toBe("/TES/finance/sources/src-adapty-b/connect");
    expect(unconnected.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("adapty");
    // A source that works or is late keeps its own status and offers nothing.
    expect(card(APPLE)?.querySelector('[data-finance-status="late"]')).not.toBeNull();
    expect(card(APPLE)?.querySelector("[data-room-info-optional-connection]")).toBeNull();
    expect(card(ADAPTY)?.querySelector("[data-room-info-optional-connection]")).toBeNull();
    // Adapty has sources, so only AppsFlyer gets a service card.
    expect([...container.querySelectorAll("[data-room-info-source^='optional:']")].map((entry) => entry.getAttribute("data-room-info-source"))).toEqual([
      "optional:appsflyer",
    ]);
    expect(block("connections")?.querySelector('[role="alert"]')).toBeNull();
  });

  it("gives a decider the company's AppsFlyer sources from the attribution read, and says a failed read", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    mocks.finance.attribution.mockResolvedValue(SAMPLE_ATTRIBUTION);
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card("s-a")).not.toBeNull());
    expect(card("s-a")?.textContent).toContain("Örnek uygulama A");
    // Product B is one the decider may not read: no name.
    expect(card("s-b")?.textContent).not.toContain("Örnek uygulama B");
    expect(card("optional:appsflyer")).toBeNull();
    await waitUntil(() => expect(container.querySelector('[data-finance-block="attribution"]')).not.toBeNull());

    // A failed attribution read is said, and no AppsFlyer card is claimed meanwhile.
    mocks.finance.attribution.mockRejectedValue(new ApiError("Server error", 500, { error: "Server error" }));
    await rerender("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(block("connections")?.querySelector('[role="alert"]')?.textContent).toContain("Could not read the AppsFlyer sources."));
    expect(card("optional:appsflyer")).toBeNull();
    expect(card("source-adapty-a")).not.toBeNull();
  });

  it("tells a viewer without a Finans role who sees the figures, and reads nothing", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "none", tabs: [], counts: null }));
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-room-info-note="noAccess"]')).not.toBeNull());
    expect(container.querySelector('[data-room-info-note="noAccess"]')?.textContent).toBe(
      "The company's owners and the people who decide marketing see these connections and figures.",
    );
    expect(container.querySelector("[data-room-info-source]")).toBeNull();
    expect(container.querySelector("[data-room-info-link]")).toBeNull();
    expect(mocks.finance.returns).not.toHaveBeenCalled();
    expect(mocks.finance.sources).not.toHaveBeenCalled();
    expect(mocks.finance.entries).not.toHaveBeenCalled();
  });

  it("says Finans is off for a decider, from the access and from a 409 refusal", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"], enabled: false }));
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-room-info-note="off"]')).not.toBeNull());
    expect(container.querySelector('[data-room-info-note="off"]')?.textContent).toBe(
      "Finance is off in this company. Once an owner turns it on, this shows here.",
    );
    expect(mocks.finance.returns).not.toHaveBeenCalled();

    // The access still said "on" but the server already switched Finans off.
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    mocks.finance.returns.mockRejectedValue(
      new ApiError("Finans bu şirkette kapalı", 409, { error: "Finans bu şirkette kapalı", code: "business_finance_disabled" }),
    );
    await rerender("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-room-info-note="off"]')).not.toBeNull());
    expect(mocks.finance.returns).toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("says plainly when a read fails and offers a retry, without calling a failure Finans off", async () => {
    const serverError = () => new ApiError("Server error", 500, { error: "Server error" });
    mocks.finance.access.mockRejectedValue(serverError());
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(block("connections")?.querySelector('[role="alert"]')).not.toBeNull());
    const accessAlert = block("connections")!.querySelector('[role="alert"]')!;
    expect(accessAlert.textContent).toContain("Could not read your Finance access.");
    expect(accessAlert.querySelector("button")?.textContent).toBe("Try again");

    // The access answers; one source's last 30 days fail on their own and come back with "Try again".
    mocks.finance.access.mockResolvedValue(financeAccess());
    const entries = mocks.finance.entries.getMockImplementation()!;
    let appleFails = true;
    mocks.finance.entries.mockImplementation(async (companyId: string, query: BusinessEntriesQueryInput) => {
      if (query.sourceId === APPLE && appleFails) throw serverError();
      return entries(companyId, query);
    });
    await rerender("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card(APPLE)?.textContent).toContain("Could not read the last 30 days."));
    await waitUntil(() => expect(card(ADAPTY)?.textContent).toContain("income"));
    appleFails = false;
    await act(async () => {
      card(APPLE)!.querySelector("button")!.click();
    });
    await waitUntil(() => expect(card(APPLE)?.textContent).toContain(`spend ${formatMoneyCents("533000.0000000", en)}`));

    // A decider whose returns read fails sees that failure, not "Finance is off".
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    mocks.finance.returns.mockRejectedValue(serverError());
    await rerender("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(block("connections")?.querySelector('[role="alert"]')?.textContent).toContain("Could not read the data sources."));
    expect(container.querySelector('[data-room-info-note="off"]')).toBeNull();
    expect(container.querySelector("[data-room-info-source]")).toBeNull();
  });

  it("tells an owner that Finans is off and still shows the sources the owner may read", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ enabled: false }));
    await render("/TES/rooms/pazarlama?tab=info");
    await waitUntil(() => expect(card(ADAPTY)).not.toBeNull());
    expect(block("connections")?.querySelector("[data-finance-off]")?.textContent).toContain("Finance is off");
  });

  it("shows the creative queue by stage, the decisions waiting and the piece waiting longest", async () => {
    await render("/TES/rooms/kreatif?tab=info");
    await waitUntil(() => expect(container.querySelector("[data-room-info-queue]")).not.toBeNull());
    expect(mocks.creative.list).toHaveBeenCalledWith("company-1", { closedWithinDays: 30 });
    const queue = container.querySelector("[data-room-info-queue]")!;
    expect(queue.textContent).toContain("4 open pieces");
    expect(queue.textContent).toContain("3 creative · 1 design");
    expect([...queue.querySelectorAll("[data-room-info-stage]")].map((chip) => chip.textContent)).toEqual(["Brief1", "Draft2", "Live1"]);
    expect(queue.textContent).toContain("2 pieces are waiting for a decision");
    const oldest = queue.querySelector('[data-room-info-oldest="c-old"]')!;
    expect(oldest.querySelector('a[href="/TES/creative/c-old"]')?.textContent).toBe("Yılbaşı ekranı");
    expect(oldest.textContent).toContain("Draft · in the queue for 12 days");
    expect(linkHref("creative")).toBe("/TES/creative");
    // The creative room reads no Finans.
    expect(mocks.finance.access).not.toHaveBeenCalled();
  });

  it("gives an owner this month's profit and loss and the decisions waiting in the management room", async () => {
    const summary = sampleSummary();
    await render("/TES/rooms/yonetim?tab=info");
    await waitUntil(() => expect(container.querySelector("[data-room-info-pnl]")).not.toBeNull());
    expect(mocks.finance.summary).toHaveBeenCalledWith("company-1");
    const pnl = container.querySelector("[data-room-info-pnl]")!;
    expect(pnl.querySelector("h3")?.textContent).toBe("This month · November 2026");
    expect(pnl.querySelector('[data-finance-tile="income"]')?.textContent).toContain(formatMoneyCents(summary.pnl.income.totalCents, en));
    expect(pnl.querySelector('[data-finance-tile="expense"]')?.textContent).toContain(formatMoneyCents(summary.pnl.expense.totalCents, en));
    expect(pnl.querySelector('[data-finance-tile="profit"]')?.textContent).toContain(formatMoneyCents(summary.pnl.profitCents, en));
    expect(linkHref("overview")).toBe("/TES/finance/overview");

    const decisions = container.querySelector("[data-room-info-decisions-waiting]")!;
    await waitUntil(() => expect(decisions.textContent).toContain("In this room3"));
    expect(decisions.textContent).toContain("In the company5");
    expect(decisions.textContent).toContain("Waiting for you2");
    expect(decisions.querySelector('a[href="/TES/decision-center?room=yonetim"]')?.textContent).toBe("Open this room's decisions");
    expect(decisions.querySelector('a[href="/TES/decision-center?tab=all"]')?.textContent).toBe("Open all rooms");
    expect(decisions.querySelector('a[href="/TES/decision-center"]')?.textContent).toBe("Open the ones for me");
    // The management room is not the marketing room: no connections block.
    expect(block("connections")).toBeNull();
    expect(container.querySelector("[data-finance-off]")).toBeNull();

    // While Finans is off the owner is told so, and still reads what the owner routes give.
    mocks.finance.access.mockResolvedValue(financeAccess({ enabled: false }));
    await rerender("/TES/rooms/yonetim?tab=info");
    await waitUntil(() => expect(container.querySelector("[data-room-info-pnl]")).not.toBeNull());
    expect(block("management")?.querySelector("[data-finance-off]")?.textContent).toContain(
      "While Finance is off, Paperclip pulls no new figures, so this month's profit and loss may be incomplete.",
    );
  });

  it("shows other people one line instead of the profit and loss, and still the decisions waiting", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }));
    await render("/TES/rooms/yonetim?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-room-info-note="ownerOnly"]')).not.toBeNull());
    expect(container.querySelector('[data-room-info-note="ownerOnly"]')?.textContent).toBe(
      "Only the company's owners see the profit and loss figures.",
    );
    expect(mocks.finance.summary).not.toHaveBeenCalled();
    expect(container.querySelector("[data-room-info-pnl]")).toBeNull();
    expect(linkHref("overview")).toBeNull();
    await waitUntil(() => expect(container.querySelector("[data-room-info-decisions-waiting]")?.textContent).toContain("In this room3"));
  });

  it("says when the releases, the creative work or the decisions cannot be read", async () => {
    const serverError = () => new ApiError("Server error", 500, { error: "Server error" });
    mocks.rooms.roadmap.mockRejectedValue(serverError());
    await render("/TES/rooms/teknoloji?tab=info");
    await waitUntil(() => expect(block("releases")?.querySelector('[role="alert"]')?.textContent).toContain("Could not read the releases."));

    mocks.creative.list.mockRejectedValue(serverError());
    await rerender("/TES/rooms/kreatif?tab=info");
    await waitUntil(() => expect(block("creative")?.querySelector('[role="alert"]')?.textContent).toContain("Could not read the creative work."));

    mocks.departments.decisionCenter.mockRejectedValue(serverError());
    await rerender("/TES/rooms/yonetim?tab=info");
    await waitUntil(() =>
      expect(container.querySelector("[data-room-info-decisions-waiting] [role='alert']")?.textContent).toContain("Could not read the decisions."),
    );
    // The profit and loss is its own read and still shows.
    await waitUntil(() => expect(container.querySelector("[data-room-info-pnl]")).not.toBeNull());
  });

  it("shows a short empty state for a room that matches no block", async () => {
    await render("/TES/rooms/destek?tab=info");
    await waitUntil(() => expect(container.querySelector('[data-room-info="empty"]')).not.toBeNull());
    expect(container.querySelector('[data-room-info="empty"]')?.textContent).toContain("Nothing to show for this room");
    expect(mocks.finance.access).not.toHaveBeenCalled();
    expect(mocks.rooms.roadmap).not.toHaveBeenCalled();
  });
});
