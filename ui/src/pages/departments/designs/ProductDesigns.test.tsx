// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, type NavigateOptions, type To } from "react-router-dom";
import type {
  CreativeItemDetail,
  CreativeItemSummary,
  DepartmentsResponse,
  DesignRevision,
  DesignScreen,
  DesignScreenDetail,
  DesignScreensResponse,
  ProjectDesignRoles,
} from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { ProductDesigns } from "../ProductDesigns";

const companyState = vi.hoisted(() => ({ selectedCompanyId: "company-1" as string | null }));
const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), rejectDecision: vi.fn() }));
const designScreensApi = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  comment: vi.fn(),
  setRoles: vi.fn(),
  retryBuildTask: vi.fn(),
  creativeItemOfIssue: vi.fn(),
}));
const accessApi = vi.hoisted(() => ({ getCurrentBoardAccess: vi.fn() }));
const heartbeatsApi = vi.hoisted(() => ({ liveRunsForIssue: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ acceptInteraction: vi.fn(), rejectInteraction: vi.fn() }));
const agentsApi = vi.hoisted(() => ({ list: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
// Fork (UI tour B6): these tests answer in the panel with the one switch off (lib/fork-decisions.ts);
// the Karar merkezi link is tested with it on.
const centerSwitch = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/fork-decisions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fork-decisions")>();
  return {
    ...actual,
    useDecisionsOnlyInCenter: (companyId: string | null | undefined) =>
      actual.useDecisionsOnlyInCenter(companyId) && centerSwitch.on,
  };
});
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/designScreens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/designScreens")>()),
  designScreensApi,
}));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi,
}));
vi.mock("@/api/heartbeats", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/heartbeats")>()),
  heartbeatsApi,
}));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));
vi.mock("@/api/agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agents")>()),
  agentsApi,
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

const PROJECT_ID = "6d0b2f2e-4b8e-4a8c-9d8e-0b1c2d3e4f50";

const DEPARTMENTS: DepartmentsResponse = { companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} };

const ROLES: ProjectDesignRoles = {
  projectId: PROJECT_ID,
  designer: { id: "agent-designer", name: "SecurezoneDesigner" },
  builder: { id: "agent-builder", name: "SecurezoneiOS" },
  coordinator: { id: "agent-pm", name: "Project Manager" },
  decisionCategory: "design",
  designSiteUrl: "https://design.example.test",
  updatedAt: "2026-11-27T08:00:00.000Z",
};

function screen(overrides: Partial<DesignScreen>): DesignScreen {
  return {
    id: "screen-home",
    companyId: "company-1",
    projectId: PROJECT_ID,
    area: "Ana",
    name: "Ana ekran",
    platform: "ios",
    status: "changing",
    current: { attachmentId: "a-0", url: "/api/attachments/a-0/content", versionLabel: "5.0.8" },
    lastProposal: null,
    live: { attachmentId: "a-0", url: "/api/attachments/a-0/content", versionLabel: "5.0.8", source: "baseline" },
    latestRevision: { attachmentId: "a-2", url: "/api/attachments/a-2/content", label: "Öneri 1 · v2" },
    openProposal: { id: "proposal-1", issueId: "issue-1", title: "Securezone iOS · Ana ekran: tasarım değişikliği", stage: "revision" },
    sourceUrl: null,
    notes: null,
    sortOrder: 0,
    updatedAt: "2026-11-27T10:00:00.000Z",
    ...overrides,
  };
}

const SCREENS = [
  screen({}),
  screen({
    id: "screen-paywall",
    area: "Paywall",
    name: "Kampanya",
    status: "live",
    latestRevision: null,
    openProposal: null,
    live: { attachmentId: "a-9", url: "/api/attachments/a-9/content", versionLabel: null, source: "baseline" },
  }),
];

function list(overrides: Partial<DesignScreensResponse> = {}): DesignScreensResponse {
  return {
    projectId: PROJECT_ID,
    project: { id: PROJECT_ID, name: "Securezone iOS" },
    screens: SCREENS,
    proposals: [],
    roles: ROLES,
    deciders: [{ userId: "user-berfu", name: "Berfu" }],
    ...overrides,
  };
}

function revision(overrides: Partial<DesignRevision>): DesignRevision {
  return {
    key: "version-2",
    kind: "version",
    proposal: { id: "proposal-1", issueId: "issue-1", identifier: "TES-7", title: "Ana ekran", stage: "revision", ordinal: 1 },
    versionId: "version-2",
    versionNumber: 2,
    label: "Öneri 1 · v2",
    attachment: { id: "a-2", contentType: "image/png", url: "/api/attachments/a-2/content" },
    note: "Düğme büyüdü",
    createdBy: { kind: "agent", id: "agent-designer", name: "SecurezoneDesigner" },
    verdict: "pending",
    isLive: false,
    createdAt: "2026-11-27T10:00:00.000Z",
    ...overrides,
  };
}

const REVISIONS: DesignRevision[] = [
  revision({}),
  revision({
    key: "version-1",
    versionId: "version-1",
    versionNumber: 1,
    attachment: { id: "a-1", contentType: "image/png", url: "/api/attachments/a-1/content" },
    note: "İlk hali",
    verdict: "changes_requested",
    createdAt: "2026-11-26T10:00:00.000Z",
  }),
  revision({
    key: "baseline",
    kind: "baseline",
    proposal: null,
    versionId: null,
    versionNumber: null,
    attachment: { id: "a-0", contentType: "image/png", url: "/api/attachments/a-0/content" },
    note: null,
    createdBy: null,
    verdict: "none",
    isLive: true,
    createdAt: "2026-11-01T10:00:00.000Z",
  }),
];

function summary(overrides: Partial<CreativeItemSummary> = {}): CreativeItemSummary {
  return {
    latestVersionSet: null,
    id: "proposal-1",
    companyId: "company-1",
    issueId: "issue-1",
    kind: "design",
    projectId: PROJECT_ID,
    sourceItemId: null,
    requestedByDepartmentId: null,
    brief: { goal: "Ana ekran: Düğme büyüsün" },
    stage: "revision",
    format: null,
    channel: null,
    dueDate: null,
    publishedAt: null,
    notes: null,
    designScreenId: "screen-home",
    createdAt: "2026-11-26T09:00:00.000Z",
    updatedAt: "2026-11-27T10:00:00.000Z",
    buildIssue: null,
    issue: { id: "issue-1", identifier: "TES-7", title: "Securezone iOS · Ana ekran: tasarım değişikliği", status: "in_progress", assigneeAgentName: "SecurezoneDesigner" },
    project: { id: PROJECT_ID, name: "Securezone iOS" },
    source: null,
    requestedByDepartment: null,
    preview: null,
    latestVersion: 2,
    pendingDecisions: 1,
    latestVersionVerdict: "pending",
    latestVersionDecisionPending: true,
    latestVersionDecisionInteractionId: "interaction-2",
    latestVersionPreview: null,
    performanceVerdict: null,
    ...overrides,
  };
}

function openProposal(): CreativeItemDetail {
  return {
    ...summary(),
    versions: [
      {
        media: [],
        id: "version-2",
        creativeItemId: "proposal-1",
        versionNumber: 2,
        attachment: { id: "a-2", contentType: "image/png", url: "/api/attachments/a-2/content" },
        stage: "revision",
        note: "Düğme büyüdü",
        createdByAgent: { id: "agent-designer", name: "SecurezoneDesigner" },
        createdByUserId: null,
        createdByUserName: null,
        verdict: "pending",
        decisionInteractionId: "interaction-2",
        decision: {
          interactionId: "interaction-2",
          kind: "request_confirmation",
          question: "Yeni ana ekran onaylansın mı?",
          card: {
            question: "Yeni ana ekran onaylansın mı?",
            what: "Bağlan düğmesi büyüdü.",
            why: "Düğme geç bulunuyordu.",
            ifYes: "Yapım için uygulamacıya gider.",
            ifNo: "Notunla yeni revizyon gelir.",
          },
          acceptLabel: "Onayla",
          rejectLabel: "Düzelt",
          rejectRequiresReason: false,
          urgency: "normal",
          deadlineAt: null,
          escalated: false,
          deciders: [{ userId: "user-berfu", name: "Berfu" }],
          isMine: true,
        },
        decidedByName: null,
        decisionNote: null,
        createdAt: "2026-11-27T10:00:00.000Z",
      },
    ],
    comments: [],
    agentMessageCount: 0,
    performance: null,
    deciders: [{ userId: "user-berfu", name: "Berfu" }],
    designScreens: [],
    activity: [],
  };
}

function detail(overrides: Partial<DesignScreenDetail> = {}): DesignScreenDetail {
  return {
    screen: SCREENS[0]!,
    project: { id: PROJECT_ID, name: "Securezone iOS" },
    roles: ROLES,
    deciders: [{ userId: "user-berfu", name: "Berfu" }],
    revisions: REVISIONS,
    comments: [
      {
        mediaId: null,
        id: "comment-1",
        proposalId: "proposal-1",
        versionId: null,
        author: { kind: "user", id: "user-berfu", name: "Berfu" },
        body: "Bağlan düğmesi büyük olsun",
        mediaTimeSec: null,
        pinX: null,
        pinY: null,
        createdAt: "2026-11-26T08:00:00.000Z",
      },
    ],
    activity: [],
    proposals: [summary()],
    openProposal: openProposal(),
    hiddenProposalCount: 0,
    ...overrides,
  };
}

function viewer(role: string) {
  return {
    user: null,
    userId: "user-berfu",
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: role, status: "active" }],
    source: "session",
    keyId: null,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{`${location.pathname}${location.search}`}</span>;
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

let container: HTMLDivElement;
let root: Root;

async function renderPage(path = `/TES/designs/${PROJECT_ID}`) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/:companyPrefix/designs/:projectId"
              element={
                <>
                  <ProductDesigns />
                  <LocationProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function button(text: string, scope: ParentNode = container) {
  const match = [...scope.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  expect(match, `Missing button "${text}"`).toBeTruthy();
  return match as HTMLButtonElement;
}

function revisionButton(label: string) {
  const match = [...container.querySelectorAll<HTMLButtonElement>("section[aria-labelledby='design-revisions-title'] button[aria-pressed]")].find(
    (item) => item.textContent?.startsWith(label),
  );
  expect(match, `Missing revision "${label}"`).toBeTruthy();
  return match!;
}

function shownImage() {
  return container.querySelector<HTMLImageElement>("section[aria-labelledby='design-screen-title'] figure img")?.getAttribute("src");
}

describe("ProductDesigns", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    companyState.selectedCompanyId = "company-1";
    departmentsApi.list.mockReset().mockResolvedValue(DEPARTMENTS);
    designScreensApi.list.mockReset().mockResolvedValue(list());
    designScreensApi.detail.mockReset().mockResolvedValue(detail());
    designScreensApi.retryBuildTask.mockReset();
    accessApi.getCurrentBoardAccess.mockReset().mockResolvedValue(viewer("operator"));
    heartbeatsApi.liveRunsForIssue.mockReset().mockResolvedValue([]);
    agentsApi.list.mockReset().mockResolvedValue([
      { id: "agent-designer", name: "SecurezoneDesigner", status: "idle" },
      { id: "agent-builder", name: "SecurezoneiOS", status: "idle" },
      { id: "agent-old", name: "Eski", status: "terminated" },
    ]);
    setBreadcrumbs.mockClear();
    centerSwitch.on = false;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // Fork (UI tour B6): with rooms the decision panel shows the status and the link; the chat and revisions stay.
  it("sends the open proposal's decision to the Karar merkezi when the company has rooms", async () => {
    centerSwitch.on = true;
    await renderPage();
    await waitFor(() =>
      expect(container.querySelector("#creative-decision [data-testid='creative-decision-center-link']")).toBeTruthy(),
    );
    const panel = container.querySelector<HTMLElement>("#creative-decision")!;
    expect(panel.textContent).toContain("Yeni ana ekran onaylansın mı?");
    expect(panel.querySelector("a[href='/TES/decision-center/interaction/interaction-2']")?.textContent).toContain(
      "Karar merkezinde cevapla",
    );
    expect([...panel.querySelectorAll("button")]).toHaveLength(0);
    // The revisions and the design chat stay where they are.
    expect(revisionButton("Öneri 1 · v2")).toBeTruthy();
    expect(container.querySelector("textarea")).toBeTruthy();
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
  });

  it("shows the product's roles, its screens and the first screen with every revision", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Securezone iOS"));
    const header = container.querySelector("header")!.textContent!;
    for (const text of [
      "Tasarımcı: SecurezoneDesigner",
      "Uygulayan: SecurezoneiOS",
      "Yayın onayı: Project Manager",
      "Tasarım onayı: Berfu",
      "Kararı Kreatif odası verir",
      "Tasarım sitesini aç",
    ]) {
      expect(header).toContain(text);
    }
    // Not an owner or admin: no roles button.
    expect([...container.querySelectorAll("button")].some((item) => item.textContent?.trim() === "Roller")).toBe(false);
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([{ label: "Ürün tasarımları" }, { label: "Securezone iOS" }]);

    // The grid: each screen with its newest picture and its status.
    const cards = [...container.querySelectorAll<HTMLButtonElement>("ul[aria-label='Ekranlar'] button")];
    expect(cards.map((card) => card.textContent)).toEqual(["Ana · Ana ekranDeğişiyor", "Paywall · KampanyaUygulamada"]);
    expect(cards[0]!.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/a-2/content");
    expect(cards[0]!.getAttribute("aria-pressed")).toBe("true");

    await waitFor(() => expect(designScreensApi.detail).toHaveBeenCalledWith("screen-home"));
    await waitFor(() => expect(revisionButton("Öneri 1 · v2")).toBeTruthy());
    expect(revisionButton("Öneri 1 · v1").textContent).toContain("Düzeltme istendi");
    expect(revisionButton("Uygulamadaki · 5.0.8").textContent).toContain("Uygulamada");
    expect(shownImage()).toBe("/api/attachments/a-2/content");
    // The open proposal's decision card, answered here by its decider.
    expect(container.querySelector("#creative-decision")?.textContent).toContain("Yeni ana ekran onaylansın mı?");
    expect(button("Onayla", container.querySelector("#creative-decision")!)).toBeTruthy();
  });

  it("filters the screens by area and opens another screen", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelectorAll("ul[aria-label='Ekranlar'] button")).toHaveLength(2));
    const areas = container.querySelector("[role='group'][aria-label='Alanlar']")!;
    await click(button("Paywall1", areas));
    expect(button("Paywall1", areas).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll("ul[aria-label='Ekranlar'] button")).toHaveLength(1);
    designScreensApi.detail.mockResolvedValue(detail({ screen: SCREENS[1]!, revisions: [], comments: [], proposals: [], openProposal: null }));
    await click(container.querySelector("ul[aria-label='Ekranlar'] button")!);
    await waitFor(() => expect(container.querySelector("[data-testid='location']")?.textContent).toBe(`/TES/designs/${PROJECT_ID}?screen=screen-paywall`));
    await waitFor(() => expect(designScreensApi.detail).toHaveBeenCalledWith("screen-paywall"));
    await waitFor(() => expect(container.textContent).toContain("Yazdığınızda SecurezoneDesigner için bir düzeltme işi açılır."));
  });

  it("switches between revisions, compares two, and offers going back to an older one", async () => {
    await renderPage(`/TES/designs/${PROJECT_ID}?screen=screen-home`);
    await waitFor(() => expect(revisionButton("Öneri 1 · v1")).toBeTruthy());
    // "Buna dön" under v1 while the newest revision is on show: v1 is selected, so the message is about it.
    expect(revisionButton("Öneri 1 · v1").getAttribute("aria-pressed")).toBe("false");
    await click(button("Buna dön"));
    expect(container.querySelector<HTMLTextAreaElement>("#design-chat-body")?.value).toBe("Şu revizyona dönelim: v1");
    expect(revisionButton("Öneri 1 · v1").getAttribute("aria-pressed")).toBe("true");
    expect(shownImage()).toBe("/api/attachments/a-1/content");
    expect(container.textContent).toContain("Revizyon: Öneri 1 · v1");

    await click(button("Karşılaştır"));
    const compare = container.querySelector("section[aria-label='İki revizyonu karşılaştır']")!;
    const shown = [...compare.querySelectorAll("img")].map((image) => image.getAttribute("src"));
    expect(shown).toEqual(["/api/attachments/a-0/content", "/api/attachments/a-2/content"]);
    expect(button("Karşılaştırmayı kapat").getAttribute("aria-pressed")).toBe("true");
  });

  it("lets owners and admins open the roles dialog with cancel left and save right", async () => {
    accessApi.getCurrentBoardAccess.mockResolvedValue(viewer("admin"));
    await renderPage();
    await waitFor(() => expect(button("Roller")).toBeTruthy());
    await click(button("Roller"));
    let dialog: HTMLElement | null = null;
    await waitFor(() => {
      dialog = document.body.querySelector<HTMLElement>("[role='dialog']");
      expect(dialog?.textContent).toContain("Tasarım rolleri");
    });
    await waitFor(() => expect(dialog!.querySelectorAll("option").length).toBeGreaterThan(2));
    const designerSelect = dialog!.querySelector<HTMLSelectElement>("select")!;
    expect(designerSelect.value).toBe("agent-designer");
    expect([...designerSelect.options].map((option) => option.textContent)).toEqual(["Seçilmedi", "SecurezoneDesigner", "SecurezoneiOS"]);
    const footer = [...dialog!.querySelectorAll("form > div:last-child button")].map((item) => item.textContent);
    expect(footer).toEqual(["Vazgeç", "Kaydet"]);
  });

  it("offers to open a missing build task of an approved design", async () => {
    accessApi.getCurrentBoardAccess.mockResolvedValue(viewer("owner"));
    designScreensApi.detail.mockResolvedValue(
      detail({ proposals: [summary({ stage: "final", buildIssue: null })], openProposal: null }),
    );
    designScreensApi.retryBuildTask.mockResolvedValue({
      creativeItemId: "proposal-1",
      buildIssue: { id: "issue-9", identifier: "TES-9", title: "x", status: "todo", assigneeAgentName: "SecurezoneiOS" },
    });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Tasarım onaylandı ama yapım görevi açılmadı."));
    await click(button("Yapım görevini aç"));
    await waitFor(() => expect(designScreensApi.retryBuildTask).toHaveBeenCalledWith("proposal-1"));
  });

  it("keeps the decision and the build task in the chat after the design is approved", async () => {
    const answered = {
      proposalId: "proposal-1",
      actor: { kind: "user" as const, name: "Berfu" },
      stage: null,
      previousStage: null,
      versionNumber: 2,
      roadmapItem: null,
    };
    designScreensApi.detail.mockResolvedValue(
      detail({
        revisions: [revision({ verdict: "approved", proposal: { ...REVISIONS[0]!.proposal!, stage: "final" } }), ...REVISIONS.slice(1)],
        proposals: [summary({ stage: "final" })],
        openProposal: null,
        activity: [
          { ...answered, id: "act-build", kind: "build_task_created", outcome: null, createdAt: "2026-11-27T12:01:00.000Z" },
          { ...answered, id: "act-decision", kind: "decision_answered", outcome: "approved", createdAt: "2026-11-27T12:00:00.000Z" },
        ],
      }),
    );
    await renderPage();
    const chat = () => container.querySelector("section[aria-labelledby='design-chat-title']")?.textContent ?? "";
    await waitFor(() => expect(chat()).toContain("Karar · Öneri 1 · v2: Onaylandı"));
    expect(chat()).toContain("Yapım görevi açıldı");
  });

  it("shows an approved design's build task with who holds it", async () => {
    designScreensApi.detail.mockResolvedValue(
      detail({
        proposals: [
          summary({
            stage: "final",
            buildIssue: { id: "issue-9", identifier: "TES-9", title: "Yapım", status: "in_review", assigneeAgentName: "SecurezoneDesigner" },
          }),
        ],
        openProposal: null,
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Yapım görevi: TES-9"));
    const link = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "Yapım görevi: TES-9");
    expect(link?.getAttribute("href")).toBe("/TES/issues/TES-9");
    expect(container.textContent).toContain("İncelemede");
    expect(container.textContent).toContain("Şu an: SecurezoneDesigner");
  });

  it("says the designer adds the screens when there are none", async () => {
    designScreensApi.list.mockResolvedValue(list({ screens: [] }));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Ekranları ürünün tasarımcısı ekler."));
  });

  // Fork (UI tour A3): a product's screens open without rooms too, under a one-line band.
  it("opens without rooms under the one-line band", async () => {
    departmentsApi.list.mockResolvedValue({ ...DEPARTMENTS, enabled: false });
    await renderPage();
    await waitFor(() =>
      expect(container.textContent).toContain("Odalar kurulunca kararlar türüne göre doğru kişiye gider"),
    );
    expect(designScreensApi.list).toHaveBeenCalled();
    expect(container.textContent).not.toContain("Odalar kurulmamış");
  });

  it("treats a malformed product id as a missing product", async () => {
    await renderPage("/TES/designs/not-a-product");
    await waitFor(() => expect(container.textContent).toContain("Ürün bulunamadı"));
    expect(designScreensApi.list).not.toHaveBeenCalled();
  });
});
