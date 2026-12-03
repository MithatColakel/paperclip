// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type {
  CreativeItemSummary,
  DecisionCenterItem,
  PerformanceSummary,
  ReleaseNoteView,
  RoadmapItemDetail,
  RoadmapItemSummary,
  RoadmapReleaseNotesResponse,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { RoadmapItemPage } from "../RoadmapItemPage";
import { financeAccess } from "../../../components/departments/finance/finance-test-fixtures";

const companyState = vi.hoisted(() => ({
  selectedCompanyId: "company-1" as string | null,
  companies: [
    { id: "company-1", issuePrefix: "TES", name: "Test" },
    { id: "company-2", issuePrefix: "AJA", name: "Other" },
  ],
  setSelectedCompanyId: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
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

const releasesApi = vi.hoisted(() => ({
  notes: vi.fn(),
  generateInternal: vi.fn(),
  saveInternal: vi.fn(),
  saveStore: vi.fn(),
  deleteStore: vi.fn(),
  approveStore: vi.fn(),
  setChecklistStep: vi.fn(),
  versionHistory: vi.fn(),
  creatives: vi.fn(),
}));
const issuesApi = vi.hoisted(() => ({ get: vi.fn(), create: vi.fn(), update: vi.fn(), list: vi.fn() }));

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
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
vi.mock("@/lib/router", async () => ({
  ...(await import("react-router-dom")),
  useActiveCompanyPrefix: () => "TES",
}));
// Fork (UI tour A3): the one-line band without rooms asks who the viewer is (owners and admins get "Set up").
const forkAccessApi = vi.hoisted(() => ({ getCurrentBoardAccess: vi.fn() }));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: forkAccessApi,
}));
// Fork (finance): a campaign reads Finans access for its money tab (RoadmapItemMoneyTab.test.tsx covers the tab); here
// the viewer has no finance role, so the page keeps its own tabs.
const financeApi = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tech = { id: "room-tech", key: "teknoloji", name: "Tech room", color: null as string | null };
const ITEM_ID = "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21";

const decision: DecisionCenterItem = {
  routeId: "route-1",
  subjectKind: "interaction",
  subjectId: "interaction-1",
  kind: "request_confirmation",
  status: "pending",
  issue: { id: "issue-2", identifier: "TES-2", title: "Device test" },
  title: null,
  summary: null,
  category: "technical",
  department: tech,
  card: {
    question: "Did the device test pass?",
    what: "The last check on a phone.",
    why: "The release waits for it.",
    ifYes: "The release is ready.",
    ifNo: "The agent fixes it.",
  },
  urgency: "normal",
  deadlineAt: null,
  escalated: false,
  deciders: [{ userId: "local-board", name: "Board" }],
  isMine: true,
  createdByAgent: null,
  createdAt: "2026-11-25T10:00:00.000Z",
  payload: {},
};

function detail(overrides: Partial<RoadmapItemDetail> = {}): RoadmapItemDetail {
  return {
    id: ITEM_ID,
    companyId: "company-1",
    kind: "release",
    projectId: "project-a",
    departmentId: tech.id,
    title: "Alpha app 2.0",
    label: "2.0",
    status: "testing",
    startDate: "2026-11-20",
    targetDate: "2026-12-12",
    completedAt: null,
    summary: "Faster connect.",
    notes: null,
    checklist: [
      { key: "qa", label: "QA check", done: true, doneAt: "2026-11-24T10:00:00.000Z", owner: "Ajanlar" },
      { key: "device_test", label: "Device test", done: false, doneAt: null, owner: "Karar verenler" },
    ],
    metadata: { platform: "ios" },
    dependsOnItemId: null,
    sortOrder: 0,
    createdByUserId: null,
    createdByAgentId: null,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    project: { id: "project-a", name: "Alpha app" },
    department: tech,
    issueCounts: { total: 3, done: 1, open: 2 },
    pendingDecisions: 1,
    performance: null,
    issues: [
      {
        id: "issue-1",
        identifier: "TES-1",
        title: "Store fixes",
        status: "done",
        priority: "medium",
        summary: null,
        assigneeAgentName: null,
      },
      {
        id: "issue-2",
        identifier: "TES-2",
        title: "Device test",
        status: "in_review",
        priority: "critical",
        summary: "Last check on a phone.",
        assigneeAgentName: "Builder",
      },
      {
        id: "issue-3",
        identifier: "TES-3",
        title: "Offer screen",
        status: "todo",
        priority: "high",
        summary: null,
        assigneeAgentName: "Designer",
      },
    ],
    decisions: [decision],
    dependsOn: null,
    dependents: [{ id: "campaign-1", title: "Winter sale", kind: "campaign", status: "planned" }],
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

type Metric = PerformanceSummary["metrics"][number];

function metric(overrides: Partial<Metric> & { id: string; label: string }): Metric {
  return {
    subjectKind: "roadmap_item",
    subjectId: ITEM_ID,
    metricKey: overrides.id,
    value: 0,
    target: null,
    unit: null,
    betterWhen: "higher",
    periodStart: null,
    periodEnd: null,
    source: null,
    createdAt: "2026-11-25T10:00:00.000Z",
    onTarget: null,
    ...overrides,
  };
}

function storeNote(overrides: Partial<ReleaseNoteView> & { locale: string }): ReleaseNoteView {
  return {
    id: `note-${overrides.locale}`,
    companyId: "company-1",
    roadmapItemId: ITEM_ID,
    kind: "store",
    body: "The Restore button shows in full.",
    status: "draft",
    generatedAt: null,
    approvedByUserId: null,
    approvedAt: null,
    createdByUserId: null,
    createdByAgentId: "agent-1",
    updatedByUserId: null,
    updatedByAgentId: "agent-1",
    createdAt: "2026-11-25T10:00:00.000Z",
    updatedAt: "2026-11-25T10:00:00.000Z",
    updatedByName: "App manager",
    approvedByName: null,
    length: 33,
    maxLength: 4000,
    ...overrides,
  };
}

function releaseNotes(overrides: Partial<RoadmapReleaseNotesResponse> = {}): RoadmapReleaseNotesResponse {
  return {
    roadmapItemId: ITEM_ID,
    companyId: "company-1",
    versionLabel: "Alpha app iOS 2.0",
    platform: "ios",
    internal: null,
    store: [],
    storeApproval: { approved: 0, total: 0 },
    storeBodyMax: 4000,
    canApprove: true,
    approvers: { room: { id: tech.id, name: tech.name }, deciders: [{ userId: "local-board", name: "Board" }], owners: [] },
    ...overrides,
  };
}

async function typeInto(element: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  await act(async () => {
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(select: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
  await act(async () => {
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 40; attempt += 1) {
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

async function dispatch(element: Element, type: "click" | "mousedown") {
  await act(async () => {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
  });
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

async function renderPage(path = `/TES/roadmap/${ITEM_ID}`) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  queryClient = client;
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <LocationProbe />
          <Routes>
            <Route path="/:companyPrefix/roadmap/:itemId" element={<RoadmapItemPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function sectionByHeading(text: string): HTMLElement {
  const heading = [...container.querySelectorAll("h2")].find((candidate) => candidate.textContent?.trim() === text);
  expect(heading, `Missing section ${text}`).toBeTruthy();
  return heading!.closest("section")!;
}

function buttonByText(text: string, scope: ParentNode = container) {
  const element = [...scope.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === text);
  expect(element, `Missing button ${text}`).toBeTruthy();
  return element!;
}

describe("RoadmapItemPage", () => {
  beforeAll(async () => {
    // Radix form controls measure themselves; jsdom has no ResizeObserver.
    if (!("ResizeObserver" in globalThis)) {
      (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 26, 10, 0));
    await i18n.changeLanguage("en");
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.list.mockReset().mockResolvedValue({
      companyId: "company-1",
      enabled: true,
      departments: [],
      categoryRoutes: {},
    });
    departmentsApi.decisionCenter.mockReset();
    financeApi.access.mockReset().mockResolvedValue(financeAccess({ role: "none", tabs: [], counts: null }));
    roadmapApi.get.mockReset().mockResolvedValue(detail());
    roadmapApi.update.mockReset().mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({
      ...detail(),
      ...patch,
    }));
    roadmapApi.setIssueItem.mockReset().mockResolvedValue([]);
    roadmapApi.list.mockReset().mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    releasesApi.notes.mockReset().mockResolvedValue(releaseNotes());
    releasesApi.generateInternal.mockReset();
    releasesApi.saveInternal.mockReset();
    releasesApi.saveStore.mockReset();
    releasesApi.deleteStore.mockReset();
    releasesApi.approveStore.mockReset();
    releasesApi.setChecklistStep.mockReset().mockImplementation(async (_id: string, key: string, body: { done: boolean }) => ({
      ...detail(),
      checklist: detail().checklist.map((step) => (step.key === key ? { ...step, done: body.done } : step)),
    }));
    releasesApi.creatives.mockReset().mockResolvedValue({ companyId: "company-1", items: [] });
    issuesApi.get.mockReset();
    issuesApi.create.mockReset();
    issuesApi.update.mockReset().mockResolvedValue({});
    issuesApi.list.mockReset().mockResolvedValue([]);
    pushToast.mockClear();
    setBreadcrumbs.mockClear();
    companyState.selectedCompanyId = "company-1";
    companyState.setSelectedCompanyId.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows the header, the stages and the main next move", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Alpha app 2.0"));
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([{ label: "Roadmap", href: "/TES/roadmap" }, { label: "Alpha app 2.0" }]);
    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Release");
    expect(header.textContent).toContain("Testing");
    expect(header.textContent).toContain("Tech room");
    expect(header.textContent).toContain("Start: Nov 20");
    expect(header.textContent).toContain("Target: Dec 12");
    expect(header.textContent).toContain("Template: iOS app");

    const stages = container.querySelector('ol[aria-label="Release stages"]')!;
    const steps = [...stages.querySelectorAll("li")];
    expect(steps.map((step) => step.textContent)).toEqual([
      "Planned",
      "In development",
      "Testing · now",
      "Ready to ship",
      "In store review",
      "Live",
    ]);
    expect(steps[2]!.getAttribute("aria-current")).toBe("step");

    await dispatch(buttonByText("Mark ready to ship"), "click");
    await waitFor(() => expect(roadmapApi.update).toHaveBeenCalledWith(ITEM_ID, { status: "ready" }));
  });

  it("names the release like its tasks' label and counts the private tasks it cannot show", async () => {
    roadmapApi.get.mockResolvedValue(detail({ displayLabel: "Alpha app iOS 2.0", hiddenIssueCount: 2 }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Alpha app 2.0"));
    expect(container.querySelector("header")!.textContent).toContain("Alpha app iOS 2.0");
    await waitFor(() => expect(container.textContent).toContain("2 tasks of this plan are private and not shown to you."));
  });

  it("asks before cancelling", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    await dispatch(buttonByText("Cancel plan"), "click");
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Cancel this plan?");
    expect(roadmapApi.update).not.toHaveBeenCalled();
    await dispatch(buttonByText("Cancel plan", dialog), "click");
    await waitFor(() => expect(roadmapApi.update).toHaveBeenCalledWith(ITEM_ID, { status: "cancelled" }));
  });

  it("lists tasks by priority and edits a task's summary in place", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows.map((row) => row.querySelector("a")?.textContent)).toEqual(["TES-2", "TES-3", "TES-1"]);
    expect(rows[0]!.textContent).toContain("In this release: Last check on a phone.");
    expect(rows[0]!.textContent).toContain("Critical");
    expect(rows[0]!.textContent).toContain("Builder");
    expect(rows[0]!.textContent).toContain("In review");
    expect(rows[1]!.textContent).toContain("No summary");

    await dispatch(container.querySelector('button[aria-label="Edit summary: Offer screen"]')!, "click");
    const textarea = container.querySelector<HTMLTextAreaElement>("tbody textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Shows the offer.");
    await act(async () => {
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await dispatch(buttonByText("Save"), "click");
    await waitFor(() =>
      expect(roadmapApi.setIssueItem).toHaveBeenCalledWith("issue-3", {
        kind: "release",
        roadmapItemId: ITEM_ID,
        summary: "Shows the offer.",
      }),
    );
  });

  it("removes a task from the plan after a confirmation", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    await dispatch(container.querySelector('button[aria-label="Remove from plan: Store fixes"]')!, "click");
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    await dispatch(buttonByText("Remove from plan", dialog), "click");
    await waitFor(() =>
      expect(roadmapApi.setIssueItem).toHaveBeenCalledWith("issue-1", { kind: "release", roadmapItemId: null }),
    );
  });

  it("ticks one checklist step without saving the whole list", async () => {
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=checklist`);
    await waitFor(() => expect(container.textContent).toContain("1 / 2 done"));
    expect(container.textContent).toContain("Owner: Responsible");
    const checkbox = container.querySelector('[role="checkbox"][aria-checked="false"]')!;
    await dispatch(checkbox, "click");
    await waitFor(() => expect(releasesApi.setChecklistStep).toHaveBeenCalledWith(ITEM_ID, "device_test", { done: true }));
    expect(roadmapApi.update).not.toHaveBeenCalled();
  });

  it("shows the plan's pending decisions with the decision card", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector('[role="tablist"]')).not.toBeNull());
    await dispatch(buttonByText("Decisions1"), "mousedown");
    await waitFor(() => expect(container.textContent).toContain("Did the device test pass?"));
    expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    // Fork (UI tour B6): with rooms each decision is a short row that opens it in the Karar merkezi.
    await waitFor(() =>
      expect(container.querySelector('a[href="/decision-center/interaction/interaction-1"]')?.textContent).toContain(
        "Did the device test pass?",
      ),
    );
    expect([...container.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Approve")).toBe(false);
    expect(container.textContent).toContain("1 decision waiting");
    expect(container.textContent).toContain("Winter sale");
  });

  // Fork (UI tour A3): a release opens without rooms too, under the one-line band.
  it("opens a release in a company without rooms, under the one-line band", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    forkAccessApi.getCurrentBoardAccess.mockResolvedValue({
      user: null,
      userId: "owner-1",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "owner", status: "active" }],
      source: "session",
      keyId: null,
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Alpha app 2.0"));
    await waitFor(() =>
      expect(container.querySelector('[data-testid="roomless-band"]')?.textContent).toBe(
        "Once rooms are set up, decisions go to the right person for their type · Set up",
      ),
    );
    expect(roadmapApi.get).toHaveBeenCalledWith(ITEM_ID);
  });

  it("says when a plan does not exist", async () => {
    roadmapApi.get.mockRejectedValue(new ApiError("Roadmap item not found", 404, null));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Plan not found"));
    expect(container.querySelector('a[href="/TES/roadmap"]')?.textContent).toBe("Back to the roadmap");
    expect(roadmapApi.get).toHaveBeenCalledTimes(1);
  });

  it("treats an address that is not a plan id as not found without asking the server", async () => {
    await renderPage("/TES/roadmap/not-a-real-id");
    await waitFor(() => expect(container.textContent).toContain("Plan not found"));
    expect(roadmapApi.get).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Try again");
  });

  it("shows the error and a retry when the rooms cannot be loaded", async () => {
    departmentsApi.list.mockReset().mockRejectedValueOnce(new Error("Network down")).mockResolvedValue({
      companyId: "company-1",
      enabled: true,
      departments: [],
      categoryRoutes: {},
    });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Network down"));
    await dispatch(buttonByText("Try again"), "click");
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Alpha app 2.0"));
    expect(departmentsApi.list).toHaveBeenCalledTimes(2);
  });

  it("moves a plan of another company to that company's address", async () => {
    roadmapApi.get.mockResolvedValue(detail({ companyId: "company-2" }));
    const addressWhenSelected: string[] = [];
    companyState.setSelectedCompanyId.mockImplementation(() => {
      addressWhenSelected.push(container.querySelector('[data-testid="location"]')?.textContent ?? "");
    });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=checklist`);
    await waitFor(() =>
      expect(companyState.setSelectedCompanyId).toHaveBeenCalledWith("company-2", { source: "route_sync" }),
    );
    expect(container.querySelector('[data-testid="location"]')?.textContent).toBe(`/AJA/roadmap/${ITEM_ID}?tab=checklist`);
    // The address changes first and the selection follows it, never the other way
    // round (doing both at once fights the layout's own address-to-company sync).
    expect(addressWhenSelected).toEqual([`/AJA/roadmap/${ITEM_ID}?tab=checklist`]);
    // Nothing of the plan is shown (or editable) under the wrong company meanwhile.
    expect(container.querySelector("h1")).toBeNull();
  });

  it("offers an undo after every stage change", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    await dispatch(buttonByText("Mark ready to ship"), "click");
    await waitFor(() => expect(pushToast).toHaveBeenCalled());
    const toast = pushToast.mock.calls.at(-1)![0];
    expect(toast).toMatchObject({ title: "Status: Ready to ship", tone: "success", action: { label: "Undo" } });
    await act(async () => toast.action.onClick());
    await waitFor(() => expect(roadmapApi.update).toHaveBeenLastCalledWith(ITEM_ID, { status: "testing" }));
  });

  it("skips the store review for a server release", async () => {
    roadmapApi.get.mockResolvedValue(detail({ status: "ready", metadata: { platform: "server" } }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    const stages = container.querySelector('ol[aria-label="Release stages"]')!;
    expect([...stages.querySelectorAll("li")].map((step) => step.textContent)).toEqual([
      "Planned",
      "In development",
      "Testing",
      "Ready to ship · now",
      "Live",
    ]);
    expect(container.textContent).toContain("Template: Servers");
    await dispatch(buttonByText("Mark as released"), "click");
    await waitFor(() => expect(roadmapApi.update).toHaveBeenCalledWith(ITEM_ID, { status: "released" }));
  });

  it("shows a server release's rollout and writes no store text for it (2026-11-30)", async () => {
    roadmapApi.get.mockResolvedValue(
      detail({ status: "in_progress", metadata: { platform: "server", rollout: { done: 32, total: 45, checkedAt: "2026-11-24T03:24:00.000Z" } } }),
    );
    releasesApi.notes.mockResolvedValue(releaseNotes());
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("Internal release note"));
    expect(container.querySelector('[data-testid="release-rollout-rail"]')?.textContent).toContain("Rolled out on 32 / 45 servers");
    expect(container.textContent).not.toContain("Store “What's New” texts");
  });

  it("keeps the store texts for an app release", async () => {
    releasesApi.notes.mockResolvedValue(releaseNotes());
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("Store “What's New” texts"));
    expect(container.querySelector('[data-testid="release-rollout-rail"]')).toBeNull();
  });

  it("reopens a released plan one stage back", async () => {
    roadmapApi.get.mockResolvedValue(detail({ status: "released", completedAt: "2026-11-25T10:00:00.000Z" }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    expect(container.textContent).not.toContain("Cancel plan");
    expect(container.textContent).toContain("Goes back to: In store review");
    await dispatch(buttonByText("Reopen"), "click");
    await waitFor(() => expect(roadmapApi.update).toHaveBeenCalledWith(ITEM_ID, { status: "in_review" }));
  });

  it("judges each campaign number in the right direction", async () => {
    roadmapApi.get.mockResolvedValue(
      detail({
        kind: "campaign",
        status: "measuring",
        metadata: {},
        performance: {
          verdict: "below_target",
          updatedAt: "2026-11-25T10:00:00.000Z",
          metrics: [
            metric({ id: "cpi", label: "Cost per install", value: 3.2, target: 2.5, unit: "USD", betterWhen: "lower", onTarget: false }),
            metric({ id: "trial", label: "Trial start", value: 8, target: 10, unit: "%", betterWhen: "higher", onTarget: false }),
          ],
        },
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    const rail = [...container.querySelectorAll("section")].find((section) =>
      section.textContent?.startsWith("Performance"),
    )!;
    expect(rail.textContent).toContain("Off target");
    expect(rail.textContent).toContain("Target: at most 2.5 USD");
    expect(rail.textContent).toContain("Target: at least 10%");
    expect(rail.textContent).toContain("Missed target");
    expect(rail.textContent).not.toMatch(/below target/i);
  });

  it("shows template steps in the viewer's language", async () => {
    roadmapApi.get.mockResolvedValue(
      detail({
        checklist: [
          { key: "device_test", label: "Cihaz testi", done: false, doneAt: null, owner: "Karar verenler" },
          { key: "custom", label: "Our own step", done: false, doneAt: null, owner: null },
        ],
      }),
    );
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=checklist`);
    await waitFor(() => expect(container.textContent).toContain("0 / 2 done"));
    const labels = [...container.querySelectorAll("label")].map((label) => label.textContent);
    expect(labels).toEqual(["Device test", "Our own step"]);
  });
  it("links the release's product to its version history", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    const header = container.querySelector("header")!;
    const link = [...header.querySelectorAll("a")].find((anchor) => anchor.textContent === "Version history");
    expect(link?.getAttribute("href")).toBe("/TES/roadmap/versions/project-a");
  });

  it("drafts the internal note from the tasks and asks before replacing a written one", async () => {
    const internal = storeNote({
      locale: "",
      kind: "internal",
      body: "Alpha app iOS 2.0 · iç sürüm notu\n\nNe değişti\n- Store fixes. (TES-1)",
      maxLength: 50_000,
    });
    releasesApi.notes.mockResolvedValue(releaseNotes({ internal }));
    releasesApi.generateInternal.mockResolvedValue({ note: internal, notes: releaseNotes({ internal }) });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("Internal release note"));
    // Identifiers of the plan's tasks are links (the company prefix comes from the shared link helper).
    const taskLink = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "TES-1");
    expect(taskLink?.getAttribute("href")).toBe("/issues/TES-1");
    await dispatch(buttonByText("Draft from tasks"), "click");
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Draft the internal note again?");
    expect(releasesApi.generateInternal).not.toHaveBeenCalled();
    await dispatch(buttonByText("Make the new draft", dialog), "click");
    // Only the version on screen is replaced; a newer one would be refused by the server.
    await waitFor(() =>
      expect(releasesApi.generateInternal).toHaveBeenCalledWith(ITEM_ID, { overwrite: true, expectedUpdatedAt: internal.updatedAt }),
    );
  });

  it("shows a newer internal note next to the person's edit instead of saving over it", async () => {
    const original = storeNote({ locale: "", kind: "internal", body: "Ne değişti\n- Eski metin", maxLength: 50_000 });
    const theirs: ReleaseNoteView = { ...original, body: "Ne değişti\n- Başkasının metni", updatedAt: "2026-11-26T09:00:00.000Z" };
    let serverNote: ReleaseNoteView = original;
    releasesApi.notes.mockImplementation(async () => releaseNotes({ internal: serverNote }));
    releasesApi.saveInternal
      .mockImplementationOnce(async () => {
        // Someone else saved first.
        serverNote = theirs;
        throw new ApiError("changed", 409, { error: "Bu not sen açtıktan sonra değişti.", code: "release_note_changed" });
      })
      .mockImplementationOnce(async (_id: string, input: { body: string }) => {
        serverNote = { ...theirs, body: input.body, updatedAt: "2026-11-26T09:10:00.000Z" };
        return { note: serverNote, notes: releaseNotes({ internal: serverNote }) };
      });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("Eski metin"));
    await dispatch(buttonByText("Edit", sectionByHeading("Internal release note")), "click");
    await typeInto(container.querySelector<HTMLTextAreaElement>("textarea")!, "Benim metnim");
    await dispatch(buttonByText("Save"), "click");
    await waitFor(() => expect(container.textContent).toContain("This text changed while you were editing."));
    expect(releasesApi.saveInternal).toHaveBeenCalledWith(ITEM_ID, { body: "Benim metnim", expectedUpdatedAt: original.updatedAt });
    await waitFor(() => expect(container.textContent).toContain("Başkasının metni"));
    // The person's text stays in the editor, and a plain Save cannot overwrite the newer text.
    expect(container.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Benim metnim");
    expect(buttonByText("Save").disabled).toBe(true);
    await dispatch(buttonByText("Save"), "click");
    expect(releasesApi.saveInternal).toHaveBeenCalledTimes(1);
    expect(pushToast).not.toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));

    await dispatch(buttonByText("Continue with the newer text"), "click");
    const editor = container.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(editor.value).toBe(theirs.body);
    await typeInto(editor, `${theirs.body}\n- Benim ekim`);
    await dispatch(buttonByText("Save"), "click");
    await waitFor(() => expect(releasesApi.saveInternal).toHaveBeenCalledTimes(2));
    expect(releasesApi.saveInternal).toHaveBeenLastCalledWith(ITEM_ID, {
      body: `${theirs.body}\n- Benim ekim`,
      expectedUpdatedAt: theirs.updatedAt,
    });
    await waitFor(() => expect(container.querySelector("textarea")).toBeNull());
  });

  it("never saves a store text over one someone changed while it was being edited", async () => {
    const original = storeNote({ locale: "ar-SA", body: "نص قديم" });
    const theirs: ReleaseNoteView = { ...original, body: "OTHER-ACTOR CHANGE", updatedAt: "2026-11-26T09:00:00.000Z" };
    const newest: ReleaseNoteView = { ...original, body: "THIRD CHANGE", updatedAt: "2026-11-26T09:30:00.000Z" };
    let serverNote: ReleaseNoteView = original;
    releasesApi.notes.mockImplementation(async () =>
      releaseNotes({ store: [serverNote], storeApproval: { approved: 0, total: 1 } }),
    );
    releasesApi.saveStore
      .mockImplementationOnce(async () => {
        serverNote = theirs;
        throw new ApiError("changed", 409, { error: "Bu not sen açtıktan sonra değişti.", code: "release_note_changed" });
      })
      .mockImplementationOnce(async (_id: string, _locale: string, input: { body: string }) => {
        serverNote = { ...newest, body: input.body, updatedAt: "2026-11-26T09:40:00.000Z" };
        return { note: serverNote, notes: releaseNotes({ store: [serverNote], storeApproval: { approved: 0, total: 1 } }) };
      });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("0/1 languages approved"));
    await dispatch(buttonByText("Edit", sectionByHeading("Store “What's New” texts")), "click");
    await typeInto(container.querySelector<HTMLTextAreaElement>('textarea[lang="ar-SA"]')!, "PERSON-EDIT");
    await dispatch(buttonByText("Save"), "click");
    await waitFor(() => expect(container.textContent).toContain("OTHER-ACTOR CHANGE"));
    expect(releasesApi.saveStore).toHaveBeenCalledWith(ITEM_ID, "ar-SA", { body: "PERSON-EDIT", expectedUpdatedAt: original.updatedAt });
    expect(container.textContent).toContain("This text changed while you were editing.");
    expect(container.querySelector<HTMLTextAreaElement>('textarea[lang="ar-SA"]')!.value).toBe("PERSON-EDIT");
    expect(buttonByText("Save").disabled).toBe(true);

    // A later change shows up too, also without a failed save first (a background refetch).
    serverNote = newest;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["roadmap", "release-notes", ITEM_ID] });
    });
    await waitFor(() => expect(container.textContent).toContain("THIRD CHANGE"));
    expect(releasesApi.saveStore).toHaveBeenCalledTimes(1);

    // Overwriting is an explicit choice, and it replaces only the version on screen.
    await dispatch(buttonByText("Save mine (overwrite)"), "click");
    await waitFor(() => expect(releasesApi.saveStore).toHaveBeenCalledTimes(2));
    expect(releasesApi.saveStore).toHaveBeenLastCalledWith(ITEM_ID, "ar-SA", { body: "PERSON-EDIT", expectedUpdatedAt: newest.updatedAt });
    await waitFor(() => expect(container.querySelector('textarea[lang="ar-SA"]')).toBeNull());
  });

  it("drafts an empty internal note without asking", async () => {
    releasesApi.generateInternal.mockResolvedValue({ note: null, notes: releaseNotes() });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("No internal note yet."));
    await dispatch(buttonByText("Draft from tasks"), "click");
    await waitFor(() => expect(releasesApi.generateInternal).toHaveBeenCalledWith(ITEM_ID, {}));
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("approves a store text exactly as the decider saw it", async () => {
    const english = storeNote({ locale: "en-US" });
    releasesApi.notes.mockResolvedValue(
      releaseNotes({ store: [english, storeNote({ locale: "tr", status: "approved" })], storeApproval: { approved: 1, total: 2 } }),
    );
    releasesApi.approveStore.mockResolvedValue({
      note: { ...english, status: "approved" },
      notes: releaseNotes({ store: [{ ...english, status: "approved" }], storeApproval: { approved: 1, total: 1 } }),
    });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("1/2 languages approved"));
    expect(container.textContent).toContain("Approved by: the Responsible people of Tech room (Board) or the company owners.");
    // Turkish comes first; the English viewer starts on the English text.
    const languages = container.querySelector('[role="group"][aria-label="Store languages"]')!;
    expect([...languages.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["TR", "EN-US"]);
    expect([...languages.querySelectorAll("button")].map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    const text = container.querySelector('[lang="en-US"]')!;
    expect(text.getAttribute("dir")).toBe("ltr");
    await dispatch(buttonByText("Approve"), "click");
    await waitFor(() =>
      expect(releasesApi.approveStore).toHaveBeenCalledWith(ITEM_ID, "en-US", { expectedUpdatedAt: english.updatedAt }),
    );
  });

  it("offers no approval to people who cannot approve", async () => {
    releasesApi.notes.mockResolvedValue(
      releaseNotes({ store: [storeNote({ locale: "ar-SA" })], storeApproval: { approved: 0, total: 1 }, canApprove: false }),
    );
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("0/1 languages approved"));
    expect([...container.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Approve")).toBe(false);
    // Arabic is shown right to left.
    expect(container.querySelector('[lang="ar-SA"]')?.getAttribute("dir")).toBe("rtl");
  });

  it("adds a store language and saves its first text", async () => {
    const turkish = storeNote({ locale: "tr", body: "Restore düğmesi tam görünüyor." });
    releasesApi.saveStore.mockResolvedValue({
      note: turkish,
      notes: releaseNotes({ store: [turkish], storeApproval: { approved: 0, total: 1 } }),
    });
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("No store text yet."));
    await dispatch(buttonByText("Add language"), "click");
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const select = dialog.querySelector("select")!;
    expect(select.value).toBe("tr");
    await dispatch(buttonByText("Add", dialog), "click");
    const editor = await (async () => {
      let found: HTMLTextAreaElement | null = null;
      await waitFor(() => {
        found = container.querySelector<HTMLTextAreaElement>('textarea[lang="tr"]');
        expect(found).not.toBeNull();
      });
      return found!;
    })();
    await typeInto(editor, "Restore düğmesi tam görünüyor.");
    expect(container.textContent).toContain("30 / 4,000 characters");
    await dispatch(buttonByText("Save"), "click");
    await waitFor(() =>
      expect(releasesApi.saveStore).toHaveBeenCalledWith(ITEM_ID, "tr", {
        body: "Restore düğmesi tam görünüyor.",
        expectedUpdatedAt: null,
      }),
    );
  });

  it("holds Google Play's limit and blocks saving a text that is too long", async () => {
    roadmapApi.get.mockResolvedValue(detail({ metadata: { platform: "android" } }));
    releasesApi.notes.mockResolvedValue(
      releaseNotes({
        platform: "android",
        storeBodyMax: 500,
        store: [storeNote({ locale: "en-US", maxLength: 500 })],
        storeApproval: { approved: 0, total: 1 },
      }),
    );
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.textContent).toContain("33 / 500 characters"));
    await dispatch(buttonByText("Edit", sectionByHeading("Store “What's New” texts")), "click");
    const editor = container.querySelector<HTMLTextAreaElement>('textarea[lang="en-US"]')!;
    await typeInto(editor, "a".repeat(501));
    expect(container.textContent).toContain("1 characters too many");
    expect(container.textContent).toContain("Google Play accepts at most 500 characters per language.");
    expect(buttonByText("Save").disabled).toBe(true);
  });

  it("shows the store-language approval on the store-page step", async () => {
    roadmapApi.get.mockResolvedValue(
      detail({
        checklist: [
          { key: "qa", label: "QA kontrolü", done: true, doneAt: "2026-11-24T10:00:00.000Z", owner: "agents" },
          { key: "store_page", label: "Mağaza sayfası ve yenilikler metni", done: false, doneAt: null, owner: "deciders" },
        ],
      }),
    );
    releasesApi.notes.mockResolvedValue(
      releaseNotes({ store: [storeNote({ locale: "tr", status: "approved" }), storeNote({ locale: "en-US" })], storeApproval: { approved: 1, total: 2 } }),
    );
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=checklist`);
    await waitFor(() => expect(container.textContent).toContain("What's New: 1/2 languages approved"));
    const link = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent?.includes("What's New"))!;
    await dispatch(link, "click");
    await waitFor(() =>
      expect(container.querySelector('[data-testid="location"]')?.textContent).toBe(`/TES/roadmap/${ITEM_ID}?tab=release-notes`),
    );
    await waitFor(() => expect(container.textContent).toContain("Internal release note"));
  });

  it("hides release notes on a campaign", async () => {
    roadmapApi.get.mockResolvedValue(detail({ kind: "campaign", status: "live", metadata: {} }));
    await renderPage(`/TES/roadmap/${ITEM_ID}?tab=release-notes`);
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    expect(container.textContent).not.toContain("Release notes");
    expect(releasesApi.notes).not.toHaveBeenCalled();
    // The tasks tab opens instead.
    expect(container.querySelector("tbody")).not.toBeNull();
    // Fork (finance): a campaign reads Finans access (mocked above); a member without a finance role gets no money tab.
    await waitFor(() => expect(financeApi.access).toHaveBeenCalledWith("company-1"));
    expect([...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).not.toContain("Money");
  });

  it("reopens finished work the device test rejected, with a note why", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    // Only finished work can be reopened or fixed.
    expect(container.querySelector('button[aria-label="Reopen: Offer screen"]')).toBeNull();
    await dispatch(container.querySelector('button[aria-label="Reopen: Store fixes"]')!, "click");
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("TES-1 Store fixes goes back to “To do”.");
    await dispatch(buttonByText("Reopen", dialog), "click");
    expect(dialog.textContent).toContain("Write a short note.");
    expect(issuesApi.update).not.toHaveBeenCalled();
    await typeInto(dialog.querySelector("textarea")!, "The button was cut off on Arabic screens.");
    await dispatch(buttonByText("Reopen", dialog), "click");
    // The comment stored on the task is Turkish, whatever language the viewer reads.
    await waitFor(() =>
      expect(issuesApi.update).toHaveBeenCalledWith("issue-1", {
        status: "todo",
        comment: "Alpha app 2.0 için yeniden açıldı: The button was cut off on Arabic screens.",
      }),
    );
  });

  it("opens a fix task for the same assignee inside the same release", async () => {
    issuesApi.get.mockResolvedValue({
      id: "issue-1",
      projectId: "project-a",
      goalId: null,
      priority: "medium",
      assigneeAgentId: "agent-builder",
      assigneeUserId: null,
    });
    issuesApi.create.mockResolvedValue({ id: "issue-9", identifier: "TES-9", title: "Düzeltme: Store fixes" });
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    await dispatch(container.querySelector('button[aria-label="Open a fix task: Store fixes"]')!, "click");
    const dialog = document.body.querySelector('[role="dialog"]')!;
    // The preview shows the title exactly as it is stored: Turkish, also for an English viewer.
    expect(dialog.textContent).toContain("Düzeltme: Store fixes");
    await typeInto(dialog.querySelector("textarea")!, "Apple rejected the price row.");
    await dispatch(buttonByText("Open task", dialog), "click");
    await waitFor(() => expect(roadmapApi.setIssueItem).toHaveBeenCalled());
    const [companyId, body] = issuesApi.create.mock.calls[0]!;
    expect(companyId).toBe("company-1");
    expect(body).toMatchObject({
      title: "Düzeltme: Store fixes",
      priority: "medium",
      projectId: "project-a",
      assigneeAgentId: "agent-builder",
    });
    expect(body.description).toBe("TES-1 Store fixes işinin düzeltmesi (Alpha app 2.0).\n\nNe düzeltilecek: Apple rejected the price row.");
    expect(typeof body.idempotencyKey).toBe("string");
    expect(roadmapApi.setIssueItem).toHaveBeenCalledWith("issue-9", {
      kind: "release",
      roadmapItemId: ITEM_ID,
      summary: "Apple rejected the price row.",
    });
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Fix task opened: TES-9" })));
  });

  it("keeps a fix task that could not join the plan and links it on the next try without a second task", async () => {
    issuesApi.get.mockResolvedValue({
      id: "issue-1",
      projectId: "project-a",
      goalId: null,
      priority: "medium",
      assigneeAgentId: "agent-builder",
      assigneeUserId: null,
    });
    issuesApi.create.mockResolvedValue({ id: "issue-9", identifier: "TES-9", title: "Düzeltme: Store fixes" });
    roadmapApi.setIssueItem.mockRejectedValueOnce(new ApiError("Release is archived", 422, { error: "Release is archived" }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    const openFix = () => dispatch(container.querySelector('button[aria-label="Open a fix task: Store fixes"]')!, "click");
    await openFix();
    let dialog = document.body.querySelector('[role="dialog"]')!;
    await typeInto(dialog.querySelector("textarea")!, "Apple rejected the price row.");
    await dispatch(buttonByText("Open task", dialog), "click");
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "The task was opened but could not be added to the plan: TES-9", tone: "error" }),
      ),
    );
    dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("TES-9 Düzeltme: Store fixes was opened but could not be added to this plan.");
    expect(dialog.querySelector('a[href="/issues/TES-9"]')).not.toBeNull();

    // Closing the dialog keeps the fix: opening it again offers only the link.
    await dispatch(buttonByText("Cancel", dialog), "click");
    await openFix();
    dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("textarea")).toBeNull();
    await dispatch(buttonByText("Add to the plan", dialog), "click");
    await waitFor(() => expect(roadmapApi.setIssueItem).toHaveBeenCalledTimes(2));
    expect(issuesApi.create).toHaveBeenCalledTimes(1);
    expect(roadmapApi.setIssueItem).toHaveBeenLastCalledWith("issue-9", {
      kind: "release",
      roadmapItemId: ITEM_ID,
      summary: "Apple rejected the price row.",
    });
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Fix task opened: TES-9" })));
  });

  it("moves open work to another open release of the same product", async () => {
    const summary = (overrides: Partial<RoadmapItemSummary> & { id: string }): RoadmapItemSummary => ({
      ...detail(),
      issueCounts: { total: 0, done: 0, open: 0 },
      pendingDecisions: 0,
      ...overrides,
    });
    roadmapApi.list.mockResolvedValue({
      companyId: "company-1",
      items: [
        summary({ id: ITEM_ID }),
        summary({ id: "next-release", title: "Alpha app 2.1", label: "2.1", status: "planned", targetDate: "2026-12-20" }),
        summary({ id: "old-release", title: "Alpha app 1.9", label: "1.9", status: "released" }),
        summary({ id: "other-product", title: "Beta 1.0", projectId: "project-b", status: "planned" }),
      ],
      unassignedOpenTasks: [],
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    expect(container.querySelector('button[aria-label="Move to another release: Store fixes"]')).toBeNull();
    await dispatch(container.querySelector('button[aria-label="Move to another release: Offer screen"]')!, "click");
    const dialog = document.body.querySelector('[role="dialog"]')!;
    await waitFor(() => expect(dialog.querySelector("select")).not.toBeNull());
    expect([...dialog.querySelectorAll("option")].map((option) => option.value)).toEqual(["next-release"]);
    await dispatch(buttonByText("Move", dialog), "click");
    await waitFor(() =>
      expect(roadmapApi.setIssueItem).toHaveBeenCalledWith("issue-3", { kind: "release", roadmapItemId: "next-release" }),
    );
  });

  it("adds an open task to the plan with its summary", async () => {
    issuesApi.list.mockResolvedValue([
      { id: "issue-2", identifier: "TES-2", title: "Device test", status: "in_review" },
      { id: "issue-7", identifier: "TES-7", title: "Login on blocked networks", status: "todo" },
    ]);
    roadmapApi.issueItems.mockResolvedValue([
      { kind: "release", id: "other", title: "Alpha app 2.1", label: "2.1", status: "planned", summary: null },
    ]);
    await renderPage();
    await waitFor(() => expect(container.querySelector("tbody")).not.toBeNull());
    await dispatch(buttonByText("Add task"), "click");
    const dialog = document.body.querySelector('[role="dialog"]')!;
    await waitFor(() => expect(dialog.textContent).toContain("Login on blocked networks"));
    // Tasks already in this plan are not offered again.
    expect(dialog.textContent).not.toContain("Device test");
    expect(issuesApi.list).toHaveBeenCalledWith("company-1", expect.objectContaining({ projectId: "project-a", status: "backlog,todo,in_progress,in_review,blocked" }));
    await dispatch(dialog.querySelector('input[type="radio"]')!, "click");
    await waitFor(() => expect(dialog.textContent).toContain("This task is in Alpha app 2.1 now"));
    const textareas = dialog.querySelectorAll("textarea");
    await typeInto(textareas[textareas.length - 1]!, "First login works on blocked networks.");
    await dispatch(buttonByText("Add", dialog), "click");
    await waitFor(() =>
      expect(roadmapApi.setIssueItem).toHaveBeenCalledWith("issue-7", {
        kind: "release",
        roadmapItemId: ITEM_ID,
        summary: "First login works on blocked networks.",
      }),
    );
  });

  it("lists the creatives made for the plan", async () => {
    const piece = {
      id: "creative-1",
      companyId: "company-1",
      issueId: "issue-20",
      kind: "creative",
      projectId: null,
      sourceItemId: ITEM_ID,
      requestedByDepartmentId: null,
      brief: {},
      stage: "draft",
      format: "video 15 sn",
      channel: null,
      dueDate: null,
      publishedAt: null,
      notes: null,
      createdAt: "2026-11-25T10:00:00.000Z",
      updatedAt: "2026-11-25T10:00:00.000Z",
      issue: { id: "issue-20", identifier: "TES-20", title: "Store preview video", status: "in_progress", assigneeAgentName: null },
      project: null,
      source: { id: ITEM_ID, kind: "release", title: "Alpha app 2.0", status: "testing" },
      requestedByDepartment: null,
      preview: null,
      latestVersion: 1,
      pendingDecisions: 0,
    } as CreativeItemSummary;
    releasesApi.creatives.mockResolvedValue({ companyId: "company-1", items: [piece] });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Store preview video"));
    expect(releasesApi.creatives).toHaveBeenCalledWith("company-1", ITEM_ID);
    const section = container.querySelector('section[aria-labelledby="plan-creatives"]')!;
    expect(section.querySelector('a[href="/creative/creative-1"]')).not.toBeNull();
  });
});
