// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { DepartmentsResponse, RoadmapItemSummary, RoadmapResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { Roadmap } from "../Roadmap";

const companyState = vi.hoisted(() => ({ selectedCompanyId: "company-1" as string | null }));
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
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/projects", () => ({ projectsApi }));
vi.mock("@/api/roadmap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/roadmap")>()),
  roadmapApi,
}));
vi.mock("@/lib/router", async () => ({
  ...(await import("react-router-dom")),
  useActiveCompanyPrefix: () => "TES",
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tech = { id: "room-tech", key: "teknoloji", name: "Tech room", color: null as string | null };
const marketing = { id: "room-mkt", key: "pazarlama", name: "Marketing room", color: null as string | null };

function room(base: typeof tech, sortOrder: number): DepartmentsResponse["departments"][number] {
  return {
    ...base,
    companyId: "company-1",
    description: null,
    leadAgentId: null,
    sortOrder,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    leadAgent: null,
    members: [],
    agents: [],
    projects: base.id === "room-tech" ? [{ id: "project-a", name: "Alpha app" }] : [],
    categories: [],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
  };
}

function plan(overrides: Partial<RoadmapItemSummary> & { id: string }): RoadmapItemSummary {
  return {
    companyId: "company-1",
    kind: "release",
    projectId: "project-a",
    departmentId: tech.id,
    title: `Alpha app ${overrides.label ?? overrides.id}`,
    label: null,
    status: "planned",
    startDate: null,
    targetDate: null,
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
    project: { id: "project-a", name: "Alpha app" },
    department: tech,
    issueCounts: { total: 0, done: 0, open: 0 },
    pendingDecisions: 0,
    performance: null,
    ...overrides,
  };
}

const roadmap: RoadmapResponse = {
  companyId: "company-1",
  items: [
    plan({ id: "r1", label: "2.0", status: "ready", startDate: "2026-11-12", targetDate: "2026-11-28" }),
    plan({ id: "r2", label: "2.1", status: "planned", startDate: "2026-11-25", targetDate: "2026-12-12" }),
    plan({ id: "r3", label: "2.2" }),
    plan({
      id: "c1",
      kind: "campaign",
      title: "Winter sale",
      projectId: null,
      project: null,
      departmentId: marketing.id,
      department: marketing,
      status: "live",
      startDate: "2026-11-24",
      targetDate: "2026-11-30",
      dependsOnItemId: "r1",
    }),
  ],
  unassignedOpenTasks: [{ projectId: "project-a", projectName: "Alpha app", count: 4 }],
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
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

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

async function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  await act(async () => {
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

let container: HTMLDivElement;
let root: Root;

async function renderPage(path = "/TES/roadmap") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <LocationProbe />
          <Routes>
            <Route path="/TES/roadmap" element={<Roadmap />} />
            <Route path="/TES/roadmap/:itemId" element={<p>item page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function buttonByText(text: string, scope: ParentNode = container) {
  const element = [...scope.querySelectorAll("button")].find((candidate) => candidate.textContent?.startsWith(text));
  expect(element, `Missing button ${text}`).toBeTruthy();
  return element!;
}

const lanes = () => [...container.querySelectorAll('[data-testid="roadmap-lane"]')];

describe("Roadmap", () => {
  beforeAll(async () => {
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
    companyState.selectedCompanyId = "company-1";
    departmentsApi.list.mockReset().mockResolvedValue({
      companyId: "company-1",
      enabled: true,
      departments: [room(tech, 1), room(marketing, 2)],
      categoryRoutes: { marketing: marketing.id },
    } satisfies DepartmentsResponse);
    roadmapApi.list.mockReset().mockResolvedValue(roadmap);
    roadmapApi.templates.mockReset().mockResolvedValue({
      releases: {
        ios: [{ key: "qa", label: "QA check", owner: "agents" }],
        macos: [],
        android: [],
        web: [],
        backend: [],
        server: [],
        panel: [],
        other: [{ key: "ship", label: "Ship it", owner: "deciders" }],
      },
      campaign: [{ key: "brief", label: "Brief", owner: "deciders" }],
    });
    roadmapApi.create.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([{ id: "project-a", name: "Alpha app", archivedAt: null }]);
    pushToast.mockClear();
    setBreadcrumbs.mockClear();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("draws one lane per product and room and stacks overlapping plans", async () => {
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Roadmap" }]);

    const [productLane, roomLane] = lanes();
    expect(productLane!.textContent).toContain("Alpha app");
    expect(productLane!.textContent).toContain("3 plans · 2 rows");
    // The product's name opens its version history.
    const productLink = productLane!.querySelector<HTMLAnchorElement>('a[href="/TES/roadmap/versions/project-a"]');
    expect(productLink?.textContent).toBe("Alpha app");
    expect(productLink?.title).toBe("Alpha app: version history");
    expect(productLane!.querySelectorAll('[data-testid="roadmap-lane-row"]')).toHaveLength(2);
    expect(roomLane!.textContent).toContain("Marketing room");

    const bar = productLane!.querySelector<HTMLAnchorElement>('a[href="/TES/roadmap/r1"]')!;
    expect(bar.textContent).toBe("2.0 · Ready to ship");
    expect(bar.getAttribute("aria-label")).toBe("2.0 · Ready to ship · Nov 12 – Nov 28");
    expect(bar.style.left).not.toBe("");
    expect(bar.style.width).not.toBe("");
    const rows = productLane!.querySelectorAll('[data-testid="roadmap-lane-row"]');
    expect(rows[0]!.querySelector('a[href="/TES/roadmap/r1"]')).not.toBeNull();
    expect(rows[1]!.querySelector('a[href="/TES/roadmap/r2"]')).not.toBeNull();

    expect(container.textContent).toContain("Today · Nov 26");
    expect(container.textContent).toContain("No dates");
    expect(container.querySelector('a[href="/TES/roadmap/r3"]')?.textContent).toBe("2.2");
    expect(container.textContent).toContain("Tasks not in a release");
    expect(container.textContent).toContain("4 tasks");
    expect(container.textContent).toContain("Winter sale target date");
    expect(container.textContent).toContain("Dates clash");
  });

  it("hides other rooms' lanes with the room chips", async () => {
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    const all = buttonByText("All");
    const marketingChip = buttonByText("Marketing room");
    expect(all.getAttribute("aria-pressed")).toBe("true");

    await click(marketingChip);
    await waitFor(() => expect(lanes()).toHaveLength(1));
    expect(buttonByText("Marketing room").getAttribute("aria-pressed")).toBe("true");
    expect(buttonByText("All").getAttribute("aria-pressed")).toBe("false");
    expect(lanes()[0]!.textContent).toContain("Winter sale");
    expect(container.querySelector('[data-testid="location"]')?.textContent).toBe("/TES/roadmap?room=pazarlama");
  });

  it("switches to the list view with the row each plan takes", async () => {
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    const listButton = buttonByText("List");
    expect(listButton.getAttribute("aria-pressed")).toBe("false");
    await click(listButton);
    await waitFor(() => expect(container.querySelector("table")).not.toBeNull());
    expect(buttonByText("List").getAttribute("aria-pressed")).toBe("true");
    const rowOf = (id: string) => container.querySelector(`a[href="/TES/roadmap/${id}"]`)!.closest("tr")!.textContent;
    expect(rowOf("r1")).toContain("Row 1");
    expect(rowOf("r2")).toContain("Row 2");
    expect(rowOf("r3")).toContain("No dates");
    expect(rowOf("c1")).toContain("Campaign");
  });

  it("creates a release from the dialog and opens it", async () => {
    roadmapApi.create.mockResolvedValue({ ...plan({ id: "new-release", label: "2.3" }) });
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    await click(buttonByText("New release"));
    const dialog = await (async () => {
      let found: HTMLElement | null = null;
      await waitFor(() => {
        found = document.body.querySelector<HTMLElement>('[role="dialog"]');
        expect(found).not.toBeNull();
      });
      return found!;
    })();
    expect(dialog.textContent).toContain("Plan a new release");

    await click(buttonByText("Create release", dialog));
    expect(roadmapApi.create).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain("Choose a product.");
    expect(dialog.textContent).toContain("Enter the version.");

    await waitFor(() => expect(dialog.querySelectorAll("select")[0]!.querySelectorAll("option")).toHaveLength(2));
    const [productSelect] = [...dialog.querySelectorAll("select")];
    await setValue(productSelect!, "project-a");
    const versionInput = dialog.querySelector<HTMLInputElement>('input[autocomplete="off"]')!;
    await setValue(versionInput, "2.3");
    await waitFor(() => expect(dialog.textContent).toContain("Tech room · set by the product"));
    expect(dialog.textContent).toContain("Ship it");
    // The new plan can wait for an open plan.
    const dependsSelect = [...dialog.querySelectorAll("select")].find((select) =>
      [...select.options].some((option) => option.value === "r1"),
    )!;
    expect([...dependsSelect.options].map((option) => option.textContent)).toContain("Campaign · Winter sale");
    await setValue(dependsSelect, "r1");
    await click(buttonByText("Create release", dialog));

    await waitFor(() => expect(roadmapApi.create).toHaveBeenCalledTimes(1));
    expect(roadmapApi.create).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({
        kind: "release",
        title: "Alpha app 2.3",
        label: "2.3",
        projectId: "project-a",
        startDate: "2026-11-26",
        metadata: { platform: "other" },
        dependsOnItemId: "r1",
      }),
    );
    await waitFor(() =>
      expect(container.querySelector('[data-testid="location"]')?.textContent).toBe("/TES/roadmap/new-release"),
    );
  });

  it("keeps the range on running plans and gives every week room to read", async () => {
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      items: [
        ...roadmap.items,
        // Released long ago: history, never drawn, must not pull the range back to March.
        plan({ id: "old", label: "1.0", status: "released", startDate: "2026-03-01", targetDate: "2026-03-14" }),
        // Planned for next summer: still running, so the range reaches it.
        plan({
          id: "far",
          kind: "campaign",
          title: "Summer sale",
          projectId: null,
          project: null,
          departmentId: marketing.id,
          department: marketing,
          startDate: "2027-08-02",
          targetDate: "2027-09-30",
        }),
      ],
    });
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    expect(container.querySelector("h1")!.nextElementSibling!.textContent).toContain("Nov 9, 2026 – Oct 3, 2027");
    expect(lanes()[0]!.textContent).toContain("1 plan is outside the timeline; see the list");
    expect(container.querySelector('a[href="/TES/roadmap/old"]')).toBeNull();
    // Dates outside the current year name their year.
    expect(container.querySelector('a[href="/TES/roadmap/far"]')?.getAttribute("aria-label")).toBe(
      "Summer sale · Planned · Aug 2, 2027 – Sep 30, 2027",
    );

    const weeks = container.querySelector<HTMLElement>('[data-testid="roadmap-weeks"]')!;
    expect(weeks.querySelectorAll("span")).toHaveLength(47 + 1); // 47 week labels and the today label
    expect(weeks.getAttribute("style")).toContain("calc(var(--spacing) * 752)");
  });

  it("draws every legend entry differently", async () => {
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    const swatches = [...container.querySelectorAll<HTMLElement>("[data-tone]")];
    expect(swatches).toHaveLength(8);
    const looks = swatches.map((swatch) => `${swatch.className}|${swatch.getAttribute("style") ?? ""}`);
    expect(new Set(looks).size).toBe(8);
  });

  it("shows the error and a retry when the rooms cannot be loaded", async () => {
    departmentsApi.list.mockReset().mockRejectedValueOnce(new Error("Network down")).mockResolvedValue({
      companyId: "company-1",
      enabled: true,
      departments: [room(tech, 1), room(marketing, 2)],
      categoryRoutes: {},
    } satisfies DepartmentsResponse);
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Network down"));
    await click(buttonByText("Try again"));
    await waitFor(() => expect(lanes()).toHaveLength(2));
  });

  it("shows the not-set-up state when the company has no rooms", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("The roadmap opens once the company's rooms are set up."));
    expect(roadmapApi.list).not.toHaveBeenCalled();
  });

  it("speaks Turkish", async () => {
    await i18n.changeLanguage("tr");
    try {
      await renderPage();
      await waitFor(() => expect(lanes()).toHaveLength(2));
      expect(container.textContent).toContain("Zaman çizelgesi");
      expect(container.textContent).toContain("Bugün · 26 Kas");
      expect(container.querySelector('a[href="/TES/roadmap/r1"]')?.textContent).toBe("2.0 · Yayına hazır");
      expect(container.textContent).toContain("Sürüme bağlanmamış işler");
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
