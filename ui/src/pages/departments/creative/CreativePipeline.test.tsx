// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, type NavigateOptions, type To } from "react-router-dom";
import type {
  CreativeItemSummary,
  DecisionCenterItem,
  DecisionCenterResponse,
  DepartmentSummary,
  DepartmentsResponse,
  RoadmapItemSummary,
  RoadmapResponse,
} from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { CreativePipeline } from "../CreativePipeline";

const companyState = vi.hoisted(() => ({ selectedCompanyId: "company-1" as string | null }));
const creativeApi = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  addComment: vi.fn(),
  roadmap: vi.fn(),
}));
const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ create: vi.fn(), acceptInteraction: vi.fn(), rejectInteraction: vi.fn() }));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const designScreensApi = vi.hoisted(() => ({ list: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
vi.mock("@/api/creative", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/creative")>()),
  creativeApi,
}));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));
vi.mock("@/api/projects", () => ({ projectsApi }));
vi.mock("@/api/designScreens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/designScreens")>()),
  designScreensApi,
}));
/** The company-aware router of the app, fixed on company TES (prefixing comes from the real `company-routes`). */
vi.mock("@/lib/router", async () => {
  const React = await import("react");
  const dom = await import("react-router-dom");
  const { applyCompanyPrefix } = await import("@/lib/company-routes");
  const withPrefix = <T,>(to: T): T => (typeof to === "string" ? (applyCompanyPrefix(to, "TES") as T) : to);
  const Link = React.forwardRef<HTMLAnchorElement, React.ComponentProps<typeof dom.Link>>(function Link(
    { to, ...props },
    ref,
  ) {
    return React.createElement(dom.Link, { ...props, ref, to: withPrefix(to) });
  });
  function useNavigate() {
    const navigate = dom.useNavigate();
    return React.useCallback(
      (to: To | number, options?: NavigateOptions) =>
        typeof to === "number" ? navigate(to) : navigate(withPrefix(to), options),
      [navigate],
    );
  }
  return { ...dom, Link, useNavigate, useActiveCompanyPrefix: () => "TES" };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Radix's checkbox measures itself; jsdom has no ResizeObserver. */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function room(key: string, name: string, overrides: Partial<DepartmentSummary> = {}): DepartmentSummary {
  return {
    id: `room-${key}`,
    companyId: "company-1",
    key,
    name,
    description: null,
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
    leadAgent: null,
    members: [],
    agents: [],
    projects: [],
    categories: [],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
    ...overrides,
  };
}

function departments(enabled = true): DepartmentsResponse {
  return {
    companyId: "company-1",
    enabled,
    departments: enabled
      ? [
          room("pazarlama", "Pazarlama ve büyüme"),
          room("teknoloji", "Teknoloji"),
          room("kreatif", "Kreatif stüdyo", {
            members: [{ userId: "user-2", name: "Berfu", role: "decider" }],
            leadAgentId: "agent-1",
            leadAgent: { id: "agent-1", name: "Kreatif Yönetmen", title: null, status: "idle" },
          }),
        ]
      : [],
    categoryRoutes: enabled ? { creative: "room-kreatif", design: "room-kreatif" } : {},
  };
}

/** Dates relative to today, so the 30-day rule for closed pieces holds whenever the test runs. */
function daysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

function creativeItem(overrides: Partial<CreativeItemSummary> = {}): CreativeItemSummary {
  return {
    latestVersionSet: null,
    id: "item-1",
    companyId: "company-1",
    issueId: "issue-1",
    kind: "creative",
    projectId: "project-1",
    sourceItemId: null,
    requestedByDepartmentId: null,
    brief: {},
    stage: "brief",
    format: null,
    channel: null,
    dueDate: null,
    publishedAt: null,
    notes: null,
    designScreenId: null,
    createdAt: daysAgo(6),
    updatedAt: daysAgo(6),
    buildIssue: null,
    issue: { id: "issue-1", identifier: "TES-1", title: "Piece", status: "todo", assigneeAgentName: null },
    project: { id: "project-1", name: "Demo" },
    source: null,
    requestedByDepartment: null,
    preview: null,
    latestVersion: null,
    pendingDecisions: 0,
    latestVersionVerdict: null,
    latestVersionDecisionPending: false,
    latestVersionDecisionInteractionId: null,
    latestVersionPreview: null,
    performanceVerdict: null,
    ...overrides,
  };
}

const marketing = { id: "room-pazarlama", key: "pazarlama", name: "Pazarlama ve büyüme", color: null };
const technology = { id: "room-teknoloji", key: "teknoloji", name: "Teknoloji", color: null };

const ITEMS: CreativeItemSummary[] = [
  creativeItem({
    id: "item-video",
    issueId: "issue-video",
    stage: "revision",
    format: "9:16 · 15 sn",
    channel: "TikTok",
    issue: { id: "issue-video", identifier: "TES-4", title: "Kış dikey videosu", status: "todo", assigneeAgentName: "Video Prodüktörü" },
    source: { id: "campaign-1", kind: "campaign", title: "Kış kampanyası", status: "live" },
    requestedByDepartment: marketing,
    preview: { attachmentId: "att-video", contentType: "video/mp4", url: "/api/attachments/att-video/content" },
    latestVersion: 2,
    pendingDecisions: 1,
    latestVersionVerdict: "pending",
    latestVersionDecisionPending: true,
    latestVersionDecisionInteractionId: "interaction-1",
    performanceVerdict: "below_target",
  }),
  creativeItem({
    id: "item-design",
    issueId: "issue-design",
    kind: "design",
    stage: "final",
    issue: { id: "issue-design", identifier: "TES-6", title: "Ana ekran önerisi", status: "todo", assigneeAgentName: null },
    source: { id: "release-1", kind: "release", title: "Demo", status: "in_progress" },
    requestedByDepartment: technology,
    preview: { attachmentId: "att-old-screen", contentType: "image/png", url: "/api/attachments/att-old-screen/content" },
    latestVersion: 1,
    // An open question elsewhere on the task is not the version's decision.
    pendingDecisions: 1,
    latestVersionVerdict: "approved",
    latestVersionDecisionInteractionId: "interaction-design",
    latestVersionPreview: { attachmentId: "att-screen", contentType: "image/png", url: "/api/attachments/att-screen/content" },
  }),
  creativeItem({
    id: "item-brief",
    issueId: "issue-brief",
    stage: "script",
    issue: { id: "issue-brief", identifier: "TES-7", title: "Yılbaşı videosu", status: "backlog", assigneeAgentName: null },
    requestedByDepartment: marketing,
    latestVersion: 1,
    latestVersionVerdict: "changes_requested",
    latestVersionDecisionInteractionId: "interaction-brief",
  }),
  creativeItem({
    id: "item-cancelled",
    issueId: "issue-cancelled",
    stage: "cancelled",
    issue: { id: "issue-cancelled", identifier: "TES-9", title: "Eski görsel seti", status: "cancelled", assigneeAgentName: null },
    requestedByDepartment: marketing,
  }),
];

function roadmapItem(overrides: Partial<RoadmapItemSummary>): RoadmapItemSummary {
  return {
    id: "campaign-1",
    companyId: "company-1",
    kind: "campaign",
    projectId: "project-1",
    departmentId: null,
    title: "Kış kampanyası",
    label: null,
    status: "live",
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
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-20T10:00:00.000Z",
    project: { id: "project-1", name: "Demo" },
    department: null,
    issueCounts: { total: 0, done: 0, open: 0 },
    pendingDecisions: 0,
    performance: null,
    ...overrides,
  };
}

const ROADMAP: RoadmapResponse = {
  companyId: "company-1",
  items: [
    roadmapItem({}),
    roadmapItem({
      id: "release-1",
      kind: "release",
      title: "Demo",
      label: "1.2 (1)",
      status: "in_progress",
      projectId: "project-2",
      project: { id: "project-2", name: "Demo 2" },
    }),
    roadmapItem({ id: "release-old", kind: "release", title: "Demo", label: "1.1 (4)", status: "released" }),
    roadmapItem({ id: "campaign-done", title: "Yaz kampanyası", status: "finished" }),
  ],
  unassignedOpenTasks: [],
};

const PROJECTS = [
  { id: "project-1", name: "Demo", archivedAt: null, personalOwnerUserId: null },
  { id: "project-2", name: "Demo 2", archivedAt: null, personalOwnerUserId: null },
  { id: "project-private", name: "Özel görevlerim", archivedAt: null, personalOwnerUserId: "user-1" },
];

function decision(overrides: Partial<DecisionCenterItem>): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: "interaction-1",
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-video", identifier: "TES-4", title: "Kış dikey videosu" },
    title: null,
    summary: null,
    category: "creative",
    department: null,
    card: null,
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    payload: {},
    ...overrides,
  };
}

const MINE: DecisionCenterResponse = {
  companyId: "company-1",
  view: "mine",
  items: [
    decision({}),
    // A question on the design task is mine too, but it is not the newest version's card.
    decision({ subjectId: "interaction-other", issue: { id: "issue-design", identifier: "TES-6", title: "Ana ekran önerisi" } }),
  ],
  counts: { mine: 2, all: 2, byDepartment: {}, unrouted: 0 },
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 50; attempt++) {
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

async function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(element: HTMLSelectElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

let container: HTMLDivElement;
let root: Root;

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/creative"]}>
          <Routes>
            <Route path="/:companyPrefix/creative" element={<CreativePipeline />} />
            <Route path="/:companyPrefix/creative/:itemId" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function buttonByText(scope: ParentNode, text: string) {
  const match = [...scope.querySelectorAll("button")].find((button) => button.textContent?.trim().startsWith(text));
  expect(match, `Missing button "${text}"`).toBeTruthy();
  return match!;
}

function columnTitles() {
  return [...container.querySelectorAll("h3[id^='creative-column-']")].map((title) => title.textContent);
}

function cardTitles() {
  return [...container.querySelectorAll("article h3")].map((title) => title.textContent);
}

describe("CreativePipeline", () => {
  let originalResizeObserver: typeof globalThis.ResizeObserver | undefined;

  beforeAll(async () => {
    await i18n.changeLanguage("tr");
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof globalThis.ResizeObserver;
  });

  afterAll(() => {
    globalThis.ResizeObserver = originalResizeObserver as typeof globalThis.ResizeObserver;
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    companyState.selectedCompanyId = "company-1";
    departmentsApi.list.mockReset().mockResolvedValue(departments());
    departmentsApi.decisionCenter.mockReset().mockResolvedValue(MINE);
    creativeApi.list.mockReset().mockResolvedValue({ companyId: "company-1", items: ITEMS });
    creativeApi.roadmap.mockReset().mockResolvedValue(ROADMAP);
    creativeApi.create.mockReset();
    projectsApi.list.mockReset().mockResolvedValue(PROJECTS);
    designScreensApi.list.mockReset().mockImplementation(async (projectId: string) => ({
      projectId,
      roles: {
        projectId,
        designer: projectId === "project-2" ? { id: "agent-designer", name: "SecurezoneDesigner" } : null,
        builder: null,
        coordinator: null,
        decisionCategory: "design",
        designSiteUrl: null,
        updatedAt: null,
      },
    }));
    issuesApi.create.mockReset();
    pushToast.mockReset();
    setBreadcrumbs.mockClear();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("groups real pieces into stage columns with their context", async () => {
    await renderPage();
    await waitFor(() => expect(cardTitles()).toContain("Kış dikey videosu"));

    expect(columnTitles()).toEqual(["Brief", "Senaryo", "Taslak", "Düzeltme", "Son hali", "Yayında", "Ölçülüyor", "İptal"]);
    const revision = container.querySelector("section[aria-labelledby='creative-column-revision']")!;
    expect(revision.textContent).toContain("Kış dikey videosu");
    expect(revision.textContent).toContain("Kampanya · Kış kampanyası");
    expect(revision.textContent).toContain("İsteyen: Pazarlama ve büyüme");
    expect(revision.textContent).toContain("v2");
    expect(revision.textContent).toContain("Karar bekliyor");
    expect(revision.textContent).toContain("Hedefin altında");
    expect(revision.textContent).toContain("Hazırlayan: Video Prodüktörü");
    expect(revision.querySelector("a")?.getAttribute("href")).toBe("/TES/creative/item-video");

    // The newest version's decision, not any question on the task, decides the chip; its file is the picture.
    const final = container.querySelector("section[aria-labelledby='creative-column-final']")!;
    expect(final.textContent).toContain("Sürüm · Demo 1.2 (1)");
    expect(final.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/att-screen/content");
    expect(final.textContent).not.toContain("Karar bekliyor");
    const script = container.querySelector("section[aria-labelledby='creative-column-script']")!;
    expect(script.textContent).toContain("Düzeltme istendi");
    expect(script.textContent).not.toContain("Reddedildi");
    // In the mixed view a design proposal says it is one, and where it stands in design words.
    expect(final.textContent).toContain("Tasarım · Onaylandı");
    expect(revision.textContent).not.toContain("Tasarım");

    expect(buttonByText(container, "Tümü").textContent).toBe("Tümü4");
    expect(buttonByText(container, "Pazarlamadan gelenler").textContent).toBe("Pazarlamadan gelenler3");
    expect(buttonByText(container, "Teknolojiden gelenler").textContent).toBe("Teknolojiden gelenler1");
    expect(buttonByText(container, "Kararımı bekleyenler").textContent).toBe("Kararımı bekleyenler1");
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Kreatif hattı" }]);
  });

  it("filters by requesting room, by my pending decisions and by kind", async () => {
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));

    await click(buttonByText(container, "Teknolojiden gelenler"));
    expect(cardTitles()).toEqual(["Ana ekran önerisi"]);
    expect(buttonByText(container, "Teknolojiden gelenler").getAttribute("aria-pressed")).toBe("true");

    await click(buttonByText(container, "Kararımı bekleyenler"));
    expect(cardTitles()).toEqual(["Kış dikey videosu"]);
    expect(departmentsApi.decisionCenter).toHaveBeenCalledWith("company-1", "mine");

    await click(buttonByText(container, "Tümü"));
    await click(buttonByText(container, "Tasarım"));
    expect(cardTitles()).toEqual(["Ana ekran önerisi"]);
    expect(columnTitles()).toContain("Onaylandı");
    expect(columnTitles()).toContain("Uygulamada");
    expect(columnTitles()).not.toContain("Son hali");
    const designCard = container.querySelector("section[aria-labelledby='creative-column-final'] article")!;
    expect(designCard.textContent).toContain("Tasarım");
    expect(designCard.textContent).not.toContain("Tasarım · Onaylandı");
    expect(buttonByText(container, "Pazarlamadan gelenler").textContent).toBe("Pazarlamadan gelenler0");
  });

  // Fork (UI tour A3): the pipeline works without rooms too, under a one-line band.
  it("works without rooms under the one-line band", async () => {
    departmentsApi.list.mockResolvedValue(departments(false));
    await renderPage();
    await waitFor(() =>
      expect(container.textContent).toContain("Odalar kurulunca kararlar türüne göre doğru kişiye gider"),
    );
    expect(creativeApi.list).toHaveBeenCalled();
    expect(container.textContent).not.toContain("Odalar kurulmamış");
  });

  it("shows a plain empty state when nothing is in production", async () => {
    creativeApi.list.mockResolvedValue({ companyId: "company-1", items: [] });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Henüz kreatif iş yok"));
  });

  it("links the products of design pieces to their screens", async () => {
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));
    const nav = container.querySelector<HTMLElement>("nav[aria-label='Ürün tasarımları']");
    expect(nav).toBeTruthy();
    const links = [...nav!.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]);
    expect(links).toEqual([["Demo", "/TES/designs/project-1"]]);
    // Only creative pieces shown: no design links.
    await click(buttonByText(container, "Kreatif"));
    expect(container.querySelector("nav[aria-label='Ürün tasarımları']")).toBeNull();
  });

  it("gives a design piece of a product to the product's designer, else to the room's lead", async () => {
    issuesApi.create.mockResolvedValue({ id: "issue-new", identifier: "TES-13", title: "Paywall önerisi" });
    creativeApi.create.mockResolvedValue({ id: "item-new" });
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));
    await click(buttonByText(container, "Yeni kreatif iş"));
    let dialog: HTMLElement | null = null;
    await waitFor(() => {
      dialog = document.body.querySelector<HTMLElement>("[role='dialog']");
      expect(dialog).toBeTruthy();
    });
    const designKind = dialog!.querySelector<HTMLInputElement>("input[type='radio'][value='design']")!;
    await click(designKind);
    // No product yet: the room's lead.
    expect(dialog!.textContent).toContain("İşi oda yöneticisine ver: Kreatif Yönetmen");
    const product = dialog!.querySelector<HTMLSelectElement>("#creative-product")!;
    await waitFor(() => expect([...product.options].map((option) => option.value)).toContain("project-2"));
    await choose(product, "project-2");
    await waitFor(() => expect(dialog!.textContent).toContain("İşi ürünün tasarımcısına ver: SecurezoneDesigner"));
    expect(designScreensApi.list).toHaveBeenCalledWith("project-2");
    await typeInto(dialog!.querySelector<HTMLInputElement>("#creative-title")!, "Paywall önerisi");
    await click(buttonByText(dialog!, "İşi oluştur"));
    await waitFor(() => expect(issuesApi.create).toHaveBeenCalled());
    expect(issuesApi.create).toHaveBeenCalledWith("company-1", expect.objectContaining({ assigneeAgentId: "agent-designer", projectId: "project-2" }));
  });

  it("opens the task first, then the creative item, and goes to it", async () => {
    issuesApi.create.mockResolvedValue({ id: "issue-new", identifier: "TES-12", title: "Kare görsel seti" });
    creativeApi.create.mockResolvedValue({ id: "item-new" });
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));

    await click(buttonByText(container, "Yeni kreatif iş"));
    const dialog = await (async () => {
      let found: HTMLElement | null = null;
      await waitFor(() => {
        found = document.body.querySelector<HTMLElement>("[role='dialog']");
        expect(found).toBeTruthy();
      });
      return found!;
    })();
    expect(dialog.textContent).toContain("Karar: Kreatif stüdyo · Berfu");
    expect(dialog.textContent).toContain("İşi oda yöneticisine ver: Kreatif Yönetmen");

    const footerButtons = [...dialog.querySelectorAll("form > div:last-child button")].map((button) => button.textContent);
    expect(footerButtons).toEqual(["Vazgeç", "İşi oluştur"]);

    await click(buttonByText(dialog, "İşi oluştur"));
    expect(dialog.textContent).toContain("İşin adını yaz.");
    expect(issuesApi.create).not.toHaveBeenCalled();

    // Only open releases and campaigns can be chosen; personal projects are not products.
    const source = dialog.querySelector<HTMLSelectElement>("#creative-source")!;
    expect([...source.options].map((option) => option.value)).toEqual(["", "campaign-1", "release-1"]);
    const product = dialog.querySelector<HTMLSelectElement>("#creative-product")!;
    await waitFor(() => expect([...product.options].map((option) => option.value)).toEqual(["", "project-1", "project-2"]));

    await typeInto(dialog.querySelector<HTMLInputElement>("#creative-title")!, "Kare görsel seti");
    await choose(dialog.querySelector<HTMLSelectElement>("#creative-room")!, "room-pazarlama");
    await choose(source, "release-1");
    expect(product.value).toBe("project-2");
    await click(buttonByText(dialog, "1:1"));
    await typeInto(dialog.querySelector<HTMLTextAreaElement>("#creative-goal")!, "Kampanyayı göstermek");
    await click(buttonByText(dialog, "İşi oluştur"));

    await waitFor(() => expect(document.body.querySelector("[data-testid='location']")?.textContent).toBe("/TES/creative/item-new"));
    expect(issuesApi.create).toHaveBeenCalledWith("company-1", {
      title: "Kare görsel seti",
      description: "Amaç: Kampanyayı göstermek\nFormat: 1:1",
      projectId: "project-2",
      assigneeAgentId: "agent-1",
    });
    // One call after the task: the server makes the piece and lists its task in the release.
    expect(issuesApi.create.mock.invocationCallOrder[0]).toBeLessThan(creativeApi.create.mock.invocationCallOrder[0]);
    expect(creativeApi.create).toHaveBeenCalledWith("company-1", {
      issueId: "issue-new",
      kind: "creative",
      projectId: "project-2",
      sourceItemId: "release-1",
      requestedByDepartmentId: "room-pazarlama",
      brief: { goal: "Kampanyayı göstermek" },
      stage: "brief",
      format: "1:1",
      channel: null,
      dueDate: null,
    });
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Kreatif iş oluşturuldu", tone: "success" }));
  });

  it("reuses the opened task when linking it failed", async () => {
    issuesApi.create.mockResolvedValue({ id: "issue-new", identifier: "TES-12", title: "Kare görsel seti" });
    creativeApi.create.mockRejectedValueOnce(new Error("bağlanamadı")).mockResolvedValueOnce({ id: "item-new" });
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));

    await click(buttonByText(container, "Yeni kreatif iş"));
    let dialog: HTMLElement | null = null;
    await waitFor(() => {
      dialog = document.body.querySelector<HTMLElement>("[role='dialog']");
      expect(dialog).toBeTruthy();
    });
    await typeInto(dialog!.querySelector<HTMLInputElement>("#creative-title")!, "Kare görsel seti");
    await click(buttonByText(dialog!, "İşi oluştur"));
    await waitFor(() => expect(dialog!.querySelector("[role='alert']")?.textContent).toContain("TES-12"));

    await click(buttonByText(dialog!, "İşi oluştur"));
    await waitFor(() => expect(document.body.querySelector("[data-testid='location']")?.textContent).toBe("/TES/creative/item-new"));
    expect(issuesApi.create).toHaveBeenCalledTimes(1);
    expect(creativeApi.create).toHaveBeenCalledTimes(2);
  });

  it("says when the piece could not be made, for example for a closed campaign, and retries on the same task", async () => {
    issuesApi.create.mockResolvedValue({ id: "issue-new", identifier: "TES-12", title: "Kış afişi" });
    creativeApi.create.mockRejectedValueOnce(new Error("That item is archived")).mockResolvedValueOnce({ id: "item-new" });
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));

    await click(buttonByText(container, "Yeni kreatif iş"));
    let dialog: HTMLElement | null = null;
    await waitFor(() => {
      dialog = document.body.querySelector<HTMLElement>("[role='dialog']");
      expect(dialog).toBeTruthy();
    });
    await typeInto(dialog!.querySelector<HTMLInputElement>("#creative-title")!, "Kış afişi");
    await choose(dialog!.querySelector<HTMLSelectElement>("#creative-source")!, "campaign-1");
    await click(buttonByText(dialog!, "İşi oluştur"));
    await waitFor(() =>
      expect(dialog!.querySelector("[role='alert']")?.textContent).toBe(
        "Görev açıldı (TES-12) ama kreatif işe bağlanamadı: That item is archived. Tekrar denersen aynı görev kullanılır.",
      ),
    );

    await click(buttonByText(dialog!, "İşi oluştur"));
    await waitFor(() => expect(document.body.querySelector("[data-testid='location']")?.textContent).toBe("/TES/creative/item-new"));
    expect(issuesApi.create).toHaveBeenCalledTimes(1);
    expect(creativeApi.create).toHaveBeenCalledTimes(2);
    expect(creativeApi.create).toHaveBeenLastCalledWith(
      "company-1",
      expect.objectContaining({ issueId: "issue-new", sourceItemId: "campaign-1" }),
    );
  });

  it("keeps closed pieces older than 30 days off the board until asked", async () => {
    creativeApi.list.mockResolvedValue({
      companyId: "company-1",
      items: [
        ...ITEMS,
        creativeItem({
          id: "item-old",
          issueId: "issue-old",
          stage: "finished",
          updatedAt: daysAgo(60),
          issue: { id: "issue-old", identifier: "TES-2", title: "Geçen yaz videosu", status: "done", assigneeAgentName: null },
        }),
      ],
    });
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));

    expect(cardTitles()).not.toContain("Geçen yaz videosu");
    expect(columnTitles()).not.toContain("Bitti");
    expect(buttonByText(container, "Tümü").textContent).toBe("Tümü4");
    expect(container.textContent).toContain("1 eski iş gizli (kapanalı 30 günden fazla oldu).");

    await click(buttonByText(container, "Hepsini göster"));
    expect(cardTitles()).toContain("Geçen yaz videosu");
    expect(columnTitles()).toContain("Bitti");
    expect(buttonByText(container, "Tümü").textContent).toBe("Tümü5");
    expect(container.textContent).toContain("Kapanalı 30 günden fazla olan 1 iş de gösteriliyor.");

    await click(buttonByText(container, "Eskileri gizle"));
    expect(cardTitles()).not.toContain("Geçen yaz videosu");
  });

  it("asks the server to leave out pieces closed long ago, and reads them all on request", async () => {
    const oldItem = creativeItem({
      id: "item-old",
      issueId: "issue-old",
      stage: "finished",
      updatedAt: daysAgo(60),
      issue: { id: "issue-old", identifier: "TES-2", title: "Geçen yaz videosu", status: "done", assigneeAgentName: null },
    });
    creativeApi.list.mockImplementation(async (_companyId: string, filter?: { closedWithinDays?: number }) =>
      filter?.closedWithinDays === 30
        ? { companyId: "company-1", items: ITEMS, hiddenClosedCount: 1 }
        : { companyId: "company-1", items: [...ITEMS, oldItem] },
    );
    await renderPage();
    await waitFor(() => expect(cardTitles()).toHaveLength(4));
    expect(creativeApi.list).toHaveBeenCalledWith("company-1", { closedWithinDays: 30 });
    expect(container.textContent).toContain("1 eski iş gizli (kapanalı 30 günden fazla oldu).");

    await click(buttonByText(container, "Hepsini göster"));
    await waitFor(() => expect(cardTitles()).toContain("Geçen yaz videosu"));
    expect(creativeApi.list).toHaveBeenLastCalledWith("company-1", undefined);
    expect(container.textContent).toContain("Kapanalı 30 günden fazla olan 1 iş de gösteriliyor.");
  });

  it("keeps the board, not the empty state, when only old closed pieces exist", async () => {
    creativeApi.list.mockResolvedValue({ companyId: "company-1", items: [], hiddenClosedCount: 3 });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("3 eski iş gizli (kapanalı 30 günden fazla oldu)."));
    expect(columnTitles().length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("Henüz kreatif iş yok");
  });
});
