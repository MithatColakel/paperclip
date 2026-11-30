// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { ToastProvider } from "../../../context/ToastContext";
import { i18n } from "../../../i18n";
import { makeRoom } from "../../../components/departments/rooms/test-fixtures";
import { sampleBudgetsView } from "../../../components/departments/finance/budget-test-fixtures";
import { financeAccess } from "../../../components/departments/finance/finance-test-fixtures";
import { marketingRoom, sampleReturnsView } from "../../../components/departments/finance/money-tabs-test-fixtures";
import { RoomPage } from "../RoomPage";

/**
 * Fork (finance, phase 2): the money tab on the room page (doc §11.1 FinansPazarlama): only the room that decides
 * marketing gets it, for owners and marketing deciders while Finans is on and returns have shipped; `?tab=money`
 * without it opens the overview.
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
  // The tab also reads the areas (each stop card's own target) and the decision links of open marketing cards.
  finance: { access: vi.fn(), budgets: vi.fn(), returns: vi.fn(), areas: vi.fn(), decisionLink: vi.fn() },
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

const PHASE_2 = { ...BUSINESS_FINANCE_FEATURES, returns: true, campaignMoney: true };
const techRoom = makeRoom({ id: "room-tech", key: "teknoloji", name: "Teknoloji", categories: ["technical"] });

function seedApis() {
  mocks.departments.list.mockResolvedValue({
    companyId: "company-1",
    enabled: true,
    categoryRoutes: {},
    departments: [techRoom, marketingRoom],
  });
  mocks.departments.decisionCenter.mockResolvedValue({
    companyId: "company-1",
    view: "all",
    items: [],
    counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 },
  });
  mocks.agents.list.mockResolvedValue([]);
  mocks.heartbeats.liveRunsForCompany.mockResolvedValue([]);
  mocks.rooms.roadmap.mockResolvedValue({ companyId: "company-1", unassignedOpenTasks: [], items: [] });
  mocks.rooms.openWork.mockResolvedValue({ departmentId: "room-mkt", total: 0, byPriority: { critical: 0, high: 0, medium: 0, low: 0 }, top: [] });
  mocks.rooms.flowWaits.mockResolvedValue({
    departmentId: "room-mkt",
    generatedAt: "2026-11-26T10:00:00.000Z",
    unassigned: { count: 0, oldestSince: null, top: [] },
    coordinator: { count: 0, oldestSince: null, top: [], agent: null },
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
  mocks.finance.access.mockResolvedValue(financeAccess({ features: PHASE_2 }));
  mocks.finance.budgets.mockResolvedValue(sampleBudgetsView());
  mocks.finance.returns.mockResolvedValue(sampleReturnsView());
  mocks.finance.areas.mockResolvedValue({ areas: [] });
  mocks.finance.decisionLink.mockRejectedValue(new ApiError("Not found", 404, { error: "Not found" }));
}

describe("Room page money tab", () => {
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

  const tabButtons = () => [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Room sections"] button')].map((button) => button.textContent?.replace(/\d+$/, "").trim());
  const moneyButton = () => [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Room sections"] button')].find((button) => button.textContent?.trim() === "Money");

  it("adds Money to the marketing room for an owner and opens its money", async () => {
    await render("/TES/rooms/pazarlama");
    await act(async () => {
      await vi.waitFor(() => expect(moneyButton()).toBeTruthy());
    });
    expect(mocks.finance.access).toHaveBeenCalledWith("company-1");
    // Fork (room info): "Info" follows the overview in every room; the room's own Money tab comes after it.
    expect(tabButtons()).toEqual(["Overview", "Info", "Money", "Decisions", "Agents", "Rules"]);
    await act(async () => {
      moneyButton()!.click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector("[data-finance-room-money]")).toBeTruthy());
    });
    expect(moneyButton()?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-finance-block="room-budget"]')).toBeTruthy());
    });
    expect(mocks.finance.budgets).toHaveBeenCalledWith("company-1", null);
    expect(mocks.finance.returns).toHaveBeenCalledWith("company-1", null);
    // Polish after phase 2: the areas read is answered (it used to fail silently for lack of a mock).
    await act(async () => {
      await vi.waitFor(() => expect(mocks.finance.areas).toHaveBeenCalledWith("company-1", { includeArchived: true }));
    });
    expect(container.querySelector("[data-finance-room-area-targets-failed]")).toBeNull();
  });

  it("opens the tab from its address for a marketing decider", async () => {
    mocks.finance.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget", "returns"], features: PHASE_2 }));
    await render("/TES/rooms/pazarlama?tab=money");
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector("[data-finance-room-money]")).toBeTruthy());
    });
  });

  it("gives other rooms no money tab and does not ask for the access", async () => {
    await render("/TES/rooms/teknoloji?tab=money");
    await act(async () => {
      await vi.waitFor(() => expect(tabButtons()).toEqual(["Overview", "Info", "Decisions", "Agents", "Rules"]));
    });
    expect(mocks.finance.access).not.toHaveBeenCalled();
    expect(container.querySelector("[data-finance-room-money]")).toBeNull();
  });

  it("hides the tab from members without a finance role, while Finans is off and before returns ship", async () => {
    const cases: BusinessFinanceAccess[] = [
      financeAccess({ role: "none", tabs: [], counts: null, features: PHASE_2 }),
      financeAccess({ enabled: false, features: PHASE_2 }),
      financeAccess({ features: { ...PHASE_2, returns: false } }),
    ];
    for (const access of cases) {
      mocks.finance.access.mockReset().mockResolvedValue(access);
      mocks.finance.budgets.mockClear();
      await render("/TES/rooms/pazarlama?tab=money");
      await act(async () => {
        await vi.waitFor(() => expect(mocks.finance.access).toHaveBeenCalled());
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(moneyButton()).toBeUndefined();
      expect(container.querySelector("[data-finance-room-money]")).toBeNull();
      expect(mocks.finance.budgets).not.toHaveBeenCalled();
      // The overview opens instead.
      expect([...container.querySelectorAll('[role="group"][aria-label="Room sections"] button[aria-pressed="true"]')].map((button) => button.textContent?.trim())).toEqual([
        "Overview",
      ]);
      act(() => root.unmount());
      root = createRoot(container);
    }
  });
});
