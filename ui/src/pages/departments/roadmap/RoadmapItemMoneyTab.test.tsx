// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceAccess, type RoadmapItemDetail } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { financeAccess } from "../../../components/departments/finance/finance-test-fixtures";
import { campaignMoney } from "../../../components/departments/finance/money-tabs-test-fixtures";
import { RoadmapItemPage } from "../RoadmapItemPage";

/**
 * Fork (finance, phase 2): the campaign "Para" tab on the roadmap item page (doc §11.1 FinansKampanya): shown for a
 * campaign while Finans is on, to owners and marketing deciders, once campaign money shipped; a link to `?tab=money`
 * that this viewer, item or phase does not get opens the tasks, like the release-notes kind gate.
 */

const companyState = vi.hoisted(() => ({
  selectedCompanyId: "company-1" as string | null,
  companies: [{ id: "company-1", issuePrefix: "TES", name: "Test" }],
  setSelectedCompanyId: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
const roadmapApi = vi.hoisted(() => ({
  list: vi.fn(),
  templates: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  issueItems: vi.fn(),
  setIssueItem: vi.fn(),
}));
const releasesApi = vi.hoisted(() => ({ notes: vi.fn(), creatives: vi.fn(), setChecklistStep: vi.fn(), versionHistory: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ get: vi.fn(), create: vi.fn(), update: vi.fn(), list: vi.fn() }));
const financeApi = vi.hoisted(() => ({ access: vi.fn(), campaignMoney: vi.fn(), setCampaignMoneySettings: vi.fn(), sources: vi.fn() }));
const forkAccessApi = vi.hoisted(() => ({ getCurrentBoardAccess: vi.fn() }));

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/roadmap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/roadmap")>()),
  roadmapApi,
}));
vi.mock("@/api/releases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/releases")>()),
  releasesApi,
}));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/lib/router", async () => ({
  ...(await import("react-router-dom")),
  useActiveCompanyPrefix: () => "TES",
}));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: forkAccessApi,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ITEM_ID = "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21";
const PHASE_2 = { ...BUSINESS_FINANCE_FEATURES, returns: true, campaignMoney: true };

function detail(overrides: Partial<RoadmapItemDetail> = {}): RoadmapItemDetail {
  return {
    id: ITEM_ID,
    companyId: "company-1",
    kind: "campaign",
    projectId: null,
    departmentId: null,
    title: "Örnek kampanya",
    label: null,
    status: "live",
    startDate: "2026-11-24",
    targetDate: "2026-11-30",
    completedAt: null,
    summary: null,
    notes: null,
    checklist: [],
    metadata: {},
    dependsOnItemId: null,
    sortOrder: 0,
    createdByUserId: null,
    createdByAgentId: null,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    project: null,
    department: null,
    issueCounts: { total: 0, done: 0, open: 0 },
    pendingDecisions: 0,
    performance: null,
    issues: [],
    decisions: [],
    dependsOn: null,
    dependents: [],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let location = "";

function LocationProbe() {
  const current = useLocation();
  location = `${current.pathname}${current.search}`;
  return null;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await settle();
    }
  }
  throw lastError;
}

async function renderPage(search = "") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/TES/roadmap/${ITEM_ID}${search}`]}>
          <LocationProbe />
          <Routes>
            <Route path="/:companyPrefix/roadmap/:itemId" element={<RoadmapItemPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const tabNames = () => [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim() ?? "");
const moneyTab = () => [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent?.trim() === "Money");

async function renderWith(access: BusinessFinanceAccess | null, item: RoadmapItemDetail = detail(), search = "") {
  roadmapApi.get.mockResolvedValue(item);
  if (access) financeApi.access.mockResolvedValue(access);
  await renderPage(search);
  await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe(item.title));
}

describe("RoadmapItemPage money tab", () => {
  beforeAll(async () => {
    if (!("ResizeObserver" in globalThis)) {
      (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.list.mockReset().mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    departmentsApi.decisionCenter.mockReset().mockResolvedValue({
      companyId: "company-1",
      view: "all",
      items: [],
      counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 },
    });
    roadmapApi.get.mockReset();
    roadmapApi.list.mockReset().mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    releasesApi.notes.mockReset();
    releasesApi.creatives.mockReset().mockResolvedValue({ companyId: "company-1", items: [] });
    issuesApi.list.mockReset().mockResolvedValue([]);
    financeApi.access.mockReset();
    financeApi.campaignMoney.mockReset().mockResolvedValue(campaignMoney());
    forkAccessApi.getCurrentBoardAccess.mockReset().mockResolvedValue({ companyIds: ["company-1"], memberships: [] });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("adds the Money tab to a campaign for an owner and opens the campaign's money", async () => {
    await renderWith(financeAccess({ features: PHASE_2 }), detail(), "?tab=money");
    await waitFor(() => expect(moneyTab()).toBeTruthy());
    expect(financeApi.access).toHaveBeenCalledWith("company-1");
    // The draft's place: after the checklist, before the decisions.
    expect(tabNames().map((name) => name.replace(/\d.*$/, ""))).toEqual(["Tasks", "Checklist", "Money", "Decisions", "Notes"]);
    expect(moneyTab()?.getAttribute("data-state")).toBe("active");
    await waitFor(() => expect(container.querySelector('[data-finance-campaign-money="ready"]')).toBeTruthy());
    expect(financeApi.campaignMoney).toHaveBeenCalledWith("company-1", ITEM_ID);
    expect(location).toBe(`/TES/roadmap/${ITEM_ID}?tab=money`);
  });

  // Review 2 #21: the page tells the tab that the campaign is archived, so its budget offers no write the server refuses.
  it("shows an archived campaign's budget read only", async () => {
    await renderWith(financeAccess({ features: PHASE_2 }), detail({ archivedAt: "2026-11-20T10:00:00.000Z" }), "?tab=money");
    await waitFor(() => expect(container.querySelector('[data-finance-block="campaign-budget"]')).toBeTruthy());
    const budget = container.querySelector<HTMLElement>('[data-finance-block="campaign-budget"]')!;
    expect(budget.querySelector("[data-finance-budget-archived]")?.textContent).toBe(
      "The campaign is archived: its budget cannot be changed, requested or saved as a draft.",
    );
    expect(budget.querySelectorAll("button")).toHaveLength(0);
  });

  it("gives a marketing decider the tab too", async () => {
    await renderWith(financeAccess({ role: "marketing_decider", tabs: ["budget"], features: PHASE_2 }));
    await waitFor(() => expect(moneyTab()).toBeTruthy());
  });

  it("never gives a release the tab, and does not ask for the access", async () => {
    await renderWith(financeAccess({ features: PHASE_2 }), detail({ kind: "release", status: "testing", title: "Alpha app 2.0" }), "?tab=money");
    await settle();
    expect(moneyTab()).toBeUndefined();
    expect(financeApi.access).not.toHaveBeenCalled();
    expect(financeApi.campaignMoney).not.toHaveBeenCalled();
    // The tasks tab opens instead.
    expect(container.querySelector('[role="tab"][data-state="active"]')?.textContent).toContain("Tasks");
  });

  it("hides the tab from members without a finance role, while Finans is off and before campaign money ships", async () => {
    for (const access of [
      financeAccess({ role: "none", tabs: [], counts: null, features: PHASE_2 }),
      financeAccess({ enabled: false, features: PHASE_2 }),
      financeAccess({ features: { ...PHASE_2, campaignMoney: false } }),
    ]) {
      financeApi.access.mockReset().mockResolvedValue(access);
      financeApi.campaignMoney.mockClear();
      await renderWith(access, detail(), "?tab=money");
      await waitFor(() => expect(financeApi.access).toHaveBeenCalled());
      await settle();
      expect(moneyTab()).toBeUndefined();
      expect(financeApi.campaignMoney).not.toHaveBeenCalled();
      expect(container.querySelector('[role="tab"][data-state="active"]')?.textContent).toContain("Tasks");
      await act(async () => root.unmount());
      root = createRoot(container);
    }
  });

  it("keeps the page working when the access cannot be read", async () => {
    financeApi.access.mockRejectedValue(new Error("offline"));
    await renderWith(null, detail(), "?tab=money");
    await waitFor(() => expect(financeApi.access).toHaveBeenCalled());
    await settle();
    expect(moneyTab()).toBeUndefined();
    expect(container.querySelector('[role="tab"][data-state="active"]')?.textContent).toContain("Tasks");
  });
});
