// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { DepartmentsResponse, RoadmapItemSummary, RoadmapResponse } from "@paperclipai/shared";
import { ApiError } from "@/api/client";
import { i18n } from "../../../i18n";
import enReleases from "../../../i18n/fork/en/releases.json";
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
  unassigned: vi.fn(),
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

const enRoadmapErrors = enReleases.releases.errors;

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
    // The page asks for the tasks by name (waits, tasks with no release).
    expect(roadmapApi.list).toHaveBeenCalledWith("company-1", expect.objectContaining({ includeTasks: true }));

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
    await waitFor(() => expect(container.querySelectorAll('[data-testid="roadmap-list-lane"]')).toHaveLength(2));
    expect(buttonByText("List").getAttribute("aria-pressed")).toBe("true");
    const rowOf = (id: string) => container.querySelector(`[data-testid="roadmap-plan-row"][data-plan-id="${id}"]`)!.textContent;
    expect(rowOf("r1")).toContain("Row 1");
    expect(rowOf("r2")).toContain("Row 2");
    expect(rowOf("r3")).toContain("No dates");
    expect(rowOf("c1")).toContain("Campaign");
    // A release row shows its flow; a campaign row does not.
    expect(container.querySelector('[data-plan-id="r1"] ol[aria-label]')?.getAttribute("aria-label")).toBe("Release flow, now: Review");
    expect(container.querySelector('[data-plan-id="c1"] ol')).toBeNull();
  });

  it("draws an undated release with dates from its tasks, marked as estimates (B3)", async () => {
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      items: roadmap.items.map((item) =>
        item.id === "r3"
          ? {
              ...item,
              status: "in_progress" as const,
              issueCounts: { total: 3, done: 1, open: 2 },
              schedule: {
                startDate: "2026-11-21",
                startBasis: "first_task_started" as const,
                startEstimated: true,
                targetDate: "2026-12-03",
                targetBasis: "pace_release" as const,
                targetEstimated: true,
                pace: { tasksPerDay: 0.17, windowDays: 6, openTasks: 2 },
              },
            }
          : item,
      ),
    });
    await renderPage();
    await waitFor(() => expect(lanes()).toHaveLength(2));
    const bar = lanes()[0]!.querySelector<HTMLAnchorElement>('a[href="/TES/roadmap/r3"]')!;
    expect(bar.textContent).toBe("2.2 · In development · estimated");
    expect(bar.getAttribute("aria-label")).toBe("2.2 · In development · Nov 21 – Dec 3 · estimated dates");
    expect(bar.dataset.estimated).toBe("true");
    expect(bar.className).toContain("border-dashed");
    expect(bar.title).toContain("Start: the day its first task started.");
    expect(bar.title).toContain("this release finished 0.2 tasks a day on average. 2 open tasks are left.");
    // It is no longer in the "No dates" box, and the legend explains the dashed edge.
    expect(container.querySelector("#roadmap-undated")).toBeNull();
    expect(container.textContent).toContain("Estimated date");

    const row = container.querySelector('[data-testid="roadmap-plan-row"][data-plan-id="r3"]')!;
    expect(row.textContent).toContain("Nov 21 (estimated) – Dec 3 (estimated)");
    expect(row.textContent).toContain("estimated dates");
  });

  it("lists each release with its room, flow, tasks and what waits (B2, B4)", async () => {
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      items: roadmap.items.map((item) =>
        item.id === "r1"
          ? {
              ...item,
              displayLabel: "Alpha app 2.0",
              departmentId: null,
              departmentSource: "product" as const,
              issueCounts: { total: 25, done: 22, open: 3 },
              waiting: {
                total: 3,
                tasks: [
                  {
                    id: "t-1",
                    identifier: "TES-7",
                    title: "Device test",
                    assigneeAgentName: "Builder",
                    wait: {
                      reason: {
                        kind: "device" as const,
                        note: "Waits for the test phone",
                        untilAt: null,
                        waitingOnUserId: null,
                        waitingOnUserName: null,
                        updatedAt: "2026-11-26T08:00:00.000Z",
                      },
                      blockers: [],
                      hiddenBlockerCount: 0,
                      pendingDecision: false,
                    },
                  },
                  {
                    id: "t-2",
                    identifier: "TES-8",
                    title: "Store text",
                    assigneeAgentName: null,
                    wait: {
                      reason: null,
                      blockers: [{ id: "t-9", identifier: "TES-9", title: "Copy", status: "todo" }],
                      hiddenBlockerCount: 0,
                      pendingDecision: false,
                    },
                    blockerHolders: { "t-9": { kind: "agent" as const, id: "agent-9", name: "Copywriter" } },
                  },
                ],
              },
              taskList: {
                total: 12,
                tasks: Array.from({ length: 10 }, (_, index) => ({
                  id: `task-${index}`,
                  identifier: `TES-${100 + index}`,
                  title: `Shipping task ${index}`,
                  status: index < 3 ? "in_progress" : "done",
                  priority: "medium",
                  assigneeAgentName: index === 0 ? "Builder" : null,
                })),
              },
            }
          : item,
      ),
    });
    await renderPage();
    const section = await (async () => {
      let found: Element | null = null;
      await waitFor(() => {
        found = container.querySelector('section[aria-labelledby="roadmap-releases"]');
        expect(found).not.toBeNull();
      });
      return found! as Element;
    })();
    expect(section.textContent).toContain("Releases");
    const rows = [...section.querySelectorAll('[data-testid="roadmap-plan-row"]')];
    // Running releases by their end, the undated one last; campaigns are not release rows.
    expect(rows.map((row) => row.getAttribute("data-plan-id"))).toEqual(["r1", "r2", "r3"]);
    const first = rows[0]!;
    expect(first.querySelector('a[href="/TES/roadmap/r1"]')?.textContent).toBe("Alpha app 2.0");
    // B2: the All view names the room, also one taken from the product.
    expect(first.textContent).toContain("Tech room");
    expect(first.querySelector('[title="The room comes from the release\'s product."]')).not.toBeNull();
    // Said in words too, so phones show it.
    expect(first.textContent).toContain("Tech roomfrom its product");
    // B4: the flow with the current step, the task numbers and what waits.
    const current = first.querySelector('li[aria-current="step"]')!;
    expect(current.getAttribute("data-step")).toBe("review");
    expect(current.getAttribute("title")).toBe("Review · status: Ready to ship");
    // The stored status is visible on the current step while the owner confirms the words.
    expect(current.textContent).toBe("Review · now (Ready to ship)");
    expect([...first.querySelectorAll("li[data-step]")].map((step) => step.getAttribute("data-state"))).toEqual([
      "done",
      "done",
      "done",
      "current",
      "upcoming",
      "upcoming",
    ]);
    expect(first.textContent).toContain("22 done · 3 open · 3 waiting");
    expect(first.textContent).toContain("Waiting tasks");
    expect(first.textContent).toContain("Device test");
    expect(first.textContent).toContain("Waiting: Waits for the test phone · Builder");
    // A task it waits for, who holds it and its status, as the agent work page says it.
    expect(first.textContent).toContain("Waiting: TES-9 · Copywriter · To do");
    expect(first.textContent).toContain("1 more task is waiting; see the release page.");
    expect(first.querySelector('a[href="/issues/TES-7"]')).not.toBeNull();
    expect(rows[2]!.textContent).toContain("No tasks yet");

    // The tasks that ship with it, behind "Tasks (12)".
    const toggle = buttonByText("Tasks (12)", first);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(first.querySelector('ul[aria-label="The release\'s tasks"]')).toBeNull();
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const taskList = first.querySelector('ul[aria-label="The release\'s tasks"]')!;
    expect(taskList.querySelectorAll("li")).toHaveLength(10);
    expect(taskList.querySelector('a[href="/issues/TES-100"]')?.textContent).toBe("TES-100");
    expect(taskList.textContent).toContain("Builder");
    expect(first.querySelector('a[href="/TES/roadmap/r1"][class*="text-xs"]')?.textContent).toBe("2 more tasks are on the release page.");
    expect(rows[1]!.textContent).not.toContain("Tasks (");

    // One room's view leaves the room names out.
    await click(buttonByText("Tech room"));
    await waitFor(() => expect(container.querySelector('[data-testid="location"]')?.textContent).toBe("/TES/roadmap?room=teknoloji"));
    const filtered = container.querySelector('section[aria-labelledby="roadmap-releases"] [data-plan-id="r1"]')!;
    expect(filtered.textContent).not.toContain("Tech room");
  });

  it("shows how far a server release has rolled out (2026-11-30)", async () => {
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      items: roadmap.items.map((item) =>
        item.id === "r1" ? { ...item, metadata: { platform: "server", rollout: { done: 32, total: 45, checkedAt: "2026-11-24T03:24:00.000Z" } } } : item,
      ),
    });
    await renderPage();
    const section = await (async () => {
      let found: Element | null = null;
      await waitFor(() => {
        found = container.querySelector('section[aria-labelledby="roadmap-releases"]');
        expect(found).not.toBeNull();
      });
      return found! as Element;
    })();
    const rows = [...section.querySelectorAll('[data-testid="roadmap-plan-row"]')];
    const server = rows.find((row) => row.getAttribute("data-plan-id") === "r1")!;
    expect(server.querySelector('[data-testid="release-rollout"]')?.textContent).toBe("Rollout: on 32/45 servers");
    // A release with no rollout stored shows none.
    expect(rows.filter((row) => row.querySelector('[data-testid="release-rollout"]'))).toHaveLength(1);
  });

  it("puts an open task into a release with one click, undoes it and shows a refusal under the task (B5)", async () => {
    const task = (id: string, title: string, priority: string) => ({
      id,
      identifier: id.toUpperCase(),
      title,
      status: "todo",
      priority,
      assigneeAgentName: null,
      createdAt: "2026-11-20T00:00:00.000Z",
    });
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      unassignedTasks: [
        { projectId: "project-b", projectName: "Beta app", department: null, total: 1, tasks: [task("tes-3", "Beta fix", "low")] },
        {
          projectId: "project-a",
          projectName: "Alpha app",
          department: tech,
          total: 3,
          tasks: [task("tes-1", "Crash on start", "critical"), task("tes-2", "Blocked copy", "high"), task("tes-10", "Small task", "low")],
        },
      ],
    });
    roadmapApi.setIssueItem
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(
        new ApiError("Refused", 422, { code: "release_wait_is_not_blocked", error: "Bu görev kendi sürümündeki bir işi bekliyor." }),
      )
      .mockRejectedValueOnce(
        new ApiError("Refused", 422, {
          code: "release_wait_is_not_blocked",
          error: "Alpha app 2.1 sürümünde bu görevi bekleyen görevler var (TES-51).",
          details: {
            code: "release_wait_is_not_blocked",
            params: { release: "Alpha app 2.1", waiting: ["TES-51"], hiddenCount: 2, link: true },
          },
        }),
      );
    roadmapApi.issueItems.mockReset().mockResolvedValue([
      { kind: "release", id: "r2", title: "Alpha app 2.1", label: "2.1", status: "planned", summary: null },
    ]);
    await renderPage();
    const products = await (async () => {
      let found: Element[] = [];
      await waitFor(() => {
        found = [...container.querySelectorAll('[data-testid="roadmap-unassigned-product"]')];
        expect(found).toHaveLength(2);
      });
      return found;
    })();
    // The rooms' order: Alpha app (Tech room) first, the product in no room last.
    expect(products.map((product) => product.querySelector("h3")?.textContent)).toEqual(["Alpha app", "Beta app"]);
    const alpha = products[0]!;
    expect(alpha.textContent).toContain("3 tasks");
    // Releases being planned or built first (the soonest end first), then the one ready to ship; each says
    // its status and end. The default is never the release close to going out.
    const select = alpha.querySelector("select")!;
    expect([...select.querySelectorAll("optgroup")].map((group) => group.label)).toEqual([
      "Planned or in progress",
      "In testing or close to going out",
    ]);
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Alpha app 2.1 · Planned · ends Dec 12",
      "Alpha app 2.2 · Planned",
      "Alpha app 2.0 · Ready to ship · ends Nov 28",
    ]);
    expect(select.value).toBe("r2");

    await click(alpha.querySelector('button[aria-label="Add to release: TES-1 → Alpha app 2.1"]')!);
    await waitFor(() => expect(roadmapApi.setIssueItem).toHaveBeenCalledTimes(1));
    expect(roadmapApi.setIssueItem).toHaveBeenCalledWith("tes-1", { kind: "release", roadmapItemId: "r2" });
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Task added to the release",
          body: "TES-1 → Alpha app 2.1",
          tone: "success",
          action: expect.objectContaining({ label: "Undo" }),
        }),
      ),
    );
    // "Undo" takes it out again, once it is still in that release.
    const undo = pushToast.mock.calls.find(([input]) => input.title === "Task added to the release")![0].action.onClick;
    await act(async () => {
      undo();
    });
    await waitFor(() => expect(roadmapApi.setIssueItem).toHaveBeenCalledTimes(2));
    expect(roadmapApi.issueItems).toHaveBeenCalledWith("tes-1");
    expect(roadmapApi.setIssueItem).toHaveBeenLastCalledWith("tes-1", { kind: "release", roadmapItemId: null });
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "The task is out of the release again", tone: "info" })),
    );

    await click(alpha.querySelector('button[aria-label="Add to release: TES-2 → Alpha app 2.1"]')!);
    await waitFor(() => expect(alpha.querySelector('[role="alert"]')).not.toBeNull());
    expect(alpha.querySelector('[role="alert"]')!.textContent).toBe(
      `Could not add the task to the release: ${enRoadmapErrors.release_wait_is_not_blocked}`,
    );
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));

    // The link refusal says which side of the wait this task is on.
    await click(alpha.querySelector('button[aria-label="Add to release: TES-10 → Alpha app 2.1"]')!);
    await waitFor(() => expect(alpha.querySelectorAll('[role="alert"]')).toHaveLength(2));
    expect(alpha.querySelectorAll('[role="alert"]')[1]!.textContent).toBe(
      "Could not add the task to the release: A task in this release waits for this one: TES-51, 2 hidden tasks. A waiting task and the task it waits for cannot be in one release.",
    );

    // Choosing the release that is ready to ship is still possible, on purpose.
    await setValue(select, "r1");
    expect(alpha.querySelector('button[aria-label="Add to release: TES-1 → Alpha app 2.0"]')).not.toBeNull();
  });

  it("names every open task with no release, page by page (B5)", async () => {
    const task = (index: number) => ({
      id: `big-${index}`,
      identifier: `TES-${200 + index}`,
      title: `Backlog item ${index}`,
      status: "todo",
      priority: "low",
      assigneeAgentName: null,
      createdAt: "2026-11-20T00:00:00.000Z",
    });
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      unassignedTasks: [
        {
          projectId: "project-a",
          projectName: "Alpha app",
          department: tech,
          total: 30,
          tasks: Array.from({ length: 25 }, (_, index) => task(index + 1)),
        },
      ],
    });
    roadmapApi.unassigned.mockReset().mockResolvedValue({
      companyId: "company-1",
      projectId: "project-a",
      total: 30,
      offset: 25,
      tasks: Array.from({ length: 5 }, (_, index) => task(index + 26)),
    });
    await renderPage();
    const product = await (async () => {
      let found: Element | null = null;
      await waitFor(() => {
        found = container.querySelector('[data-testid="roadmap-unassigned-product"]');
        expect(found).not.toBeNull();
      });
      return found! as Element;
    })();
    const shownTasks = () => product.querySelectorAll('[data-testid="roadmap-unassigned-task"]').length;
    expect(shownTasks()).toBe(5);
    expect(product.textContent).toContain("Showing 5 of 30 tasks");

    // First the rest of the list's page, without asking the server.
    await click(buttonByText("Show more", product));
    expect(shownTasks()).toBe(25);
    expect(roadmapApi.unassigned).not.toHaveBeenCalled();

    // Then the next page from the server, until every task is named.
    await click(buttonByText("Show more", product));
    await waitFor(() => expect(shownTasks()).toBe(30));
    expect(roadmapApi.unassigned).toHaveBeenCalledWith("company-1", "project-a", 25);
    expect(product.textContent).toContain("Showing 30 of 30 tasks");
    expect(product.textContent).toContain("Backlog item 30");
    expect([...product.querySelectorAll("button")].some((button) => button.textContent === "Show more")).toBe(false);

    await click(buttonByText("Show fewer", product));
    expect(shownTasks()).toBe(5);
  });

  it("shows a visible error when the next page cannot be loaded (B5)", async () => {
    const task = (index: number) => ({
      id: `big-${index}`,
      identifier: `TES-${200 + index}`,
      title: `Backlog item ${index}`,
      status: "todo",
      priority: "low",
      assigneeAgentName: null,
      createdAt: "2026-11-20T00:00:00.000Z",
    });
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      unassignedTasks: [
        { projectId: "project-a", projectName: "Alpha app", department: tech, total: 30, tasks: Array.from({ length: 25 }, (_, index) => task(index + 1)) },
      ],
    });
    roadmapApi.unassigned.mockReset().mockRejectedValue(new Error("Network down"));
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-testid="roadmap-unassigned-product"]')).not.toBeNull());
    const product = container.querySelector('[data-testid="roadmap-unassigned-product"]')!;
    await click(buttonByText("Show more", product));
    await click(buttonByText("Show more", product));
    await waitFor(() => expect(product.querySelector('[role="alert"]')?.textContent).toBe("Could not load more tasks: Network down"));
  });

  it("never chooses a release close to going out by itself (B5)", async () => {
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      items: roadmap.items.filter((item) => item.id === "r1" || item.kind === "campaign"),
      unassignedTasks: [
        {
          projectId: "project-a",
          projectName: "Alpha app",
          department: tech,
          total: 1,
          tasks: [
            { id: "x", identifier: "TES-20", title: "Backlog fix", status: "todo", priority: "low", assigneeAgentName: null, createdAt: "2026-11-20T00:00:00.000Z" },
          ],
        },
      ],
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-testid="roadmap-unassigned-product"]')).not.toBeNull());
    const product = container.querySelector('[data-testid="roadmap-unassigned-product"]')!;
    const select = product.querySelector("select")!;
    expect(select.value).toBe("");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Choose a release",
      "Alpha app 2.0 · Ready to ship · ends Nov 28",
    ]);
    expect(product.querySelector('button[aria-label^="Add to release"]')).toBeNull();
    expect(product.textContent).toContain("Every open release is in testing or close to going out.");
    expect([...product.querySelectorAll("button")].some((button) => button.textContent === "Open a new release")).toBe(true);
    await setValue(select, "r1");
    expect(product.querySelector('button[aria-label="Add to release: TES-20 → Alpha app 2.0"]')).not.toBeNull();
  });

  it("opens a new release for a product with no open release, the product chosen (B5)", async () => {
    projectsApi.list.mockResolvedValue([
      { id: "project-a", name: "Alpha app", archivedAt: null },
      { id: "project-b", name: "Beta iOS", archivedAt: null },
    ]);
    roadmapApi.list.mockResolvedValue({
      ...roadmap,
      unassignedTasks: [
        {
          projectId: "project-b",
          projectName: "Beta iOS",
          department: tech,
          total: 1,
          tasks: [
            { id: "x", identifier: "TES-20", title: "Beta fix", status: "todo", priority: "low", assigneeAgentName: null, createdAt: "2026-11-20T00:00:00.000Z" },
          ],
        },
      ],
    });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("This product has no open release."));
    expect(container.querySelector('button[aria-label^="Put into release"]')).toBeNull();
    await click(buttonByText("Open a new release"));
    const dialog = await (async () => {
      let found: HTMLElement | null = null;
      await waitFor(() => {
        found = document.body.querySelector<HTMLElement>('[role="dialog"]');
        expect(found).not.toBeNull();
      });
      return found!;
    })();
    await waitFor(() => expect(dialog.querySelector("select")!.value).toBe("project-b"));
    // The platform is guessed from the product once the list is there.
    await waitFor(() => expect(dialog.textContent).toContain("QA check"));

    // Created from here, the release keeps the viewer on the roadmap; the notice opens it.
    roadmapApi.create.mockResolvedValue({ ...plan({ id: "beta-release", label: "1.0", projectId: "project-b" }), title: "Beta iOS 1.0" });
    await setValue(dialog.querySelector<HTMLInputElement>('input[autocomplete="off"]')!, "1.0");
    await click(buttonByText("Create release", dialog));
    await waitFor(() => expect(roadmapApi.create).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(
        expect.objectContaining({ tone: "success", action: { label: "Open release", href: "/TES/roadmap/beta-release" } }),
      ),
    );
    expect(container.querySelector('[data-testid="location"]')?.textContent).toBe("/TES/roadmap");
  });

  it("keeps the product chips when the list names no tasks", async () => {
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Tasks not in a release"));
    expect(container.querySelector('[data-testid="roadmap-unassigned-product"]')).toBeNull();
    const chips = [...container.querySelectorAll('section[aria-labelledby="roadmap-unassigned"] li a')];
    expect(chips.map((chip) => chip.textContent)).toEqual(["Alpha app4 tasks"]);
    expect(chips[0]!.getAttribute("href")).toMatch(/\/issues$/);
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

  // Fork (UI tour A3): without rooms the roadmap shows its product rows under a one-line band, with no room filter.
  it("works without rooms: band, no room filter and no new campaign", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    await renderPage();
    await waitFor(() =>
      expect(container.textContent).toContain("Once rooms are set up, decisions go to the right person for their type"),
    );
    expect(roadmapApi.list).toHaveBeenCalled();
    expect(container.querySelector('[role="group"][aria-label="Room"]')).toBeNull();
    expect(container.textContent).not.toContain("New campaign");
    expect(container.textContent).toContain("New release");
  });

  it("words the box of tasks with no release without a room when the company has no rooms", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    roadmapApi.list.mockResolvedValue({ ...roadmap, unassignedTasks: [] });
    await renderPage();
    await waitFor(() => expect(container.querySelector('section[aria-labelledby="roadmap-unassigned"]')).not.toBeNull());
    const box = container.querySelector('section[aria-labelledby="roadmap-unassigned"]')!;
    expect(box.textContent).not.toContain("this room");
    expect(box.textContent).not.toContain("room's");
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
