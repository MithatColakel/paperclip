// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, type NavigateOptions, type To } from "react-router-dom";
import type {
  CreativeComment,
  CreativeItemDetail,
  CreativeVersion,
  CreativeVersionDecision,
  DepartmentsResponse,
} from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { CreativeItemPage } from "../CreativeItemPage";

const setSelectedCompanyId = vi.hoisted(() => vi.fn());
const companyState = vi.hoisted(() => ({ selectedCompanyId: "company-1" as string | null, setSelectedCompanyId }));
const creativeApi = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  addComment: vi.fn(),
  roadmap: vi.fn(),
}));
const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn(), rejectDecision: vi.fn() }));
const issuesApi = vi.hoisted(() => ({
  create: vi.fn(),
  acceptInteraction: vi.fn(),
  rejectInteraction: vi.fn(),
  listComments: vi.fn(),
}));
const agentsApi = vi.hoisted(() => ({ list: vi.fn() }));
const accessApi = vi.hoisted(() => ({ getCurrentBoardAccess: vi.fn() }));
const heartbeatsApi = vi.hoisted(() => ({ liveRunsForIssue: vi.fn() }));
const designScreensApi = vi.hoisted(() => ({ retryBuildTask: vi.fn() }));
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
vi.mock("@/api/creative", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/creative")>()),
  creativeApi,
}));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));
vi.mock("@/api/agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agents")>()),
  agentsApi,
}));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi,
}));
vi.mock("@/api/heartbeats", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/heartbeats")>()),
  heartbeatsApi,
}));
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

const ITEM_ID = "3f0c2a52-6a0e-4c43-9d43-1b7d2f3e9a10";

const DEPARTMENTS: DepartmentsResponse = {
  companyId: "company-1",
  enabled: true,
  departments: [],
  categoryRoutes: {},
};

function version(overrides: Partial<CreativeVersion>): CreativeVersion {
  return {
    media: [],
    id: "version-1",
    creativeItemId: "item-1",
    versionNumber: 1,
    attachment: null,
    stage: "draft",
    note: null,
    createdByAgent: null,
    createdByUserId: null,
    createdByUserName: null,
    verdict: "none",
    decisionInteractionId: null,
    decision: null,
    decidedByName: null,
    decisionNote: null,
    createdAt: "2026-11-24T10:00:00.000Z",
    ...overrides,
  };
}

function comment(overrides: Partial<CreativeComment>): CreativeComment {
  return {
    mediaId: null,
    id: "comment-1",
    versionId: "version-1",
    author: { kind: "user", id: "user-2", name: "Karar Veren B" },
    body: "Logo daha erken görünsün.",
    mediaTimeSec: null,
    pinX: null,
    pinY: null,
    createdAt: "2026-11-24T11:00:00.000Z",
    ...overrides,
  };
}

function videoItem(overrides: Partial<CreativeItemDetail> = {}): CreativeItemDetail {
  return {
    latestVersionSet: null,
    id: ITEM_ID,
    companyId: "company-1",
    issueId: "issue-1",
    kind: "creative",
    projectId: "project-1",
    sourceItemId: "campaign-1",
    requestedByDepartmentId: "room-pazarlama",
    brief: { goal: "Denemeye çekmek", successMetric: "Deneme → ücretli en az %12" },
    stage: "revision",
    format: "9:16 · 15 sn",
    channel: "TikTok, Instagram",
    dueDate: "2026-11-28",
    publishedAt: null,
    notes: null,
    designScreenId: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-26T10:00:00.000Z",
    buildIssue: null,
    issue: { id: "issue-1", identifier: "TES-4", title: "Kış dikey videosu", status: "todo", assigneeAgentName: "Video Prodüktörü" },
    project: { id: "project-1", name: "Demo uygulaması" },
    source: { id: "campaign-1", kind: "campaign", title: "Kış kampanyası", status: "live" },
    requestedByDepartment: { id: "room-pazarlama", key: "pazarlama", name: "Pazarlama ve büyüme", color: null },
    preview: null,
    latestVersion: 2,
    pendingDecisions: 1,
    latestVersionVerdict: "pending",
    latestVersionDecisionPending: true,
    latestVersionDecisionInteractionId: "interaction-2",
    latestVersionPreview: { attachmentId: "att-2", contentType: "video/mp4", url: "/api/attachments/att-2/content" },
    performanceVerdict: null,
    versions: [
      version({
        id: "version-2",
        versionNumber: 2,
        attachment: { id: "att-2", contentType: "video/mp4", url: "/api/attachments/att-2/content" },
        stage: "revision",
        note: "v1 notları düzeltildi.",
        createdByAgent: { id: "agent-vp", name: "Video Prodüktörü" },
        verdict: "pending",
        decisionInteractionId: "interaction-2",
        decision: decision(),
        createdAt: "2026-11-26T10:00:00.000Z",
      }),
      version({
        id: "version-1",
        versionNumber: 1,
        attachment: { id: "att-1", contentType: "video/mp4", url: "/api/attachments/att-1/content" },
        note: "İlk taslak.",
        verdict: "changes_requested",
        decisionInteractionId: "interaction-1",
        decision: decision({ interactionId: "interaction-1", question: "Kış videosu (v1) yayınlansın mı?", card: null }),
        decidedByName: "Karar Veren B",
        decisionNote: "Logo erken görünsün.",
      }),
    ],
    comments: [
      comment({ id: "comment-1", mediaTimeSec: 3 }),
      comment({ id: "comment-2", versionId: "version-2", body: "Altyazı sığıyor.", mediaTimeSec: 13, author: { kind: "agent", id: "agent-vp", name: "Video Prodüktörü" } }),
    ],
    agentMessageCount: 14,
    performance: null,
    deciders: [{ userId: "user-1", name: "Karar Veren A" }],
    designScreens: [],
    activity: [],
    ...overrides,
  };
}

/** The version's own decision card, as the item detail carries it. */
function decision(overrides: Partial<CreativeVersionDecision> = {}): CreativeVersionDecision {
  return {
    interactionId: "interaction-2",
    kind: "request_confirmation",
    question: "Kış videosu (v2) yayınlansın mı?",
    card: {
      question: "Kış videosu (v2) yayınlansın mı?",
      what: "15 sn dikey video.",
      why: "v1 notları düzeltildi.",
      ifYes: "Kampanyaya girer.",
      ifNo: "Notunla v3 gelir.",
    },
    acceptLabel: "Yayınla",
    rejectLabel: "İptal",
    rejectRequiresReason: false,
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [{ userId: "user-1", name: "Karar Veren A" }],
    isMine: true,
    ...overrides,
  };
}

/** The video item whose newest version (v2) carries `decisionOverrides` on its card. */
function itemWithCard(decisionOverrides: Partial<CreativeVersionDecision> | null): CreativeItemDetail {
  const item = videoItem();
  const [newest, ...rest] = item.versions;
  return {
    ...item,
    versions: [{ ...newest!, decision: decisionOverrides ? decision(decisionOverrides) : null }, ...rest],
  };
}

function viewer(userId: string, role = "member") {
  return {
    user: null,
    userId,
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: role, status: "active" }],
    source: "session",
    keyId: null,
  };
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

let container: HTMLDivElement;
let root: Root;

async function renderPage(itemId = ITEM_ID) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/TES/creative/${itemId}`]}>
          <Routes>
            <Route path="/:companyPrefix/creative/:itemId" element={<CreativeItemPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function button(text: string) {
  const match = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  expect(match, `Missing button "${text}"`).toBeTruthy();
  return match as HTMLButtonElement;
}

function versionButton(label: string) {
  const match = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((item) =>
    item.textContent?.startsWith(label),
  );
  expect(match, `Missing version "${label}"`).toBeTruthy();
  return match!;
}

function decisionPanel() {
  return container.querySelector<HTMLElement>("#creative-decision")!;
}

function panelButtons() {
  return [...decisionPanel().querySelectorAll("button")].map((item) => item.textContent?.trim());
}

/** The note box of the decision card: its label, text box and send button. */
function noteBox() {
  const textarea = container.querySelector<HTMLTextAreaElement>("#creative-decision-note");
  expect(textarea, "The note box is closed").toBeTruthy();
  const box = textarea!.parentElement!;
  const buttons = [...box.querySelectorAll("button")];
  return { box, textarea: textarea!, label: box.querySelector("label")!.textContent, send: buttons[buttons.length - 1]! };
}

async function keyDown(element: Element, key: string) {
  await act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("CreativeItemPage", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.list.mockReset().mockResolvedValue(DEPARTMENTS);
    departmentsApi.decisionCenter.mockReset();
    departmentsApi.rejectDecision.mockReset().mockResolvedValue({});
    creativeApi.get.mockReset().mockResolvedValue(videoItem());
    creativeApi.roadmap.mockReset().mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    creativeApi.addComment.mockReset().mockResolvedValue({ id: "comment-new" });
    accessApi.getCurrentBoardAccess.mockReset().mockResolvedValue(viewer("user-1"));
    issuesApi.acceptInteraction.mockReset().mockResolvedValue({});
    issuesApi.rejectInteraction.mockReset().mockResolvedValue({});
    issuesApi.listComments.mockReset().mockResolvedValue([]);
    agentsApi.list.mockReset().mockResolvedValue([]);
    heartbeatsApi.liveRunsForIssue.mockReset().mockResolvedValue([]);
    designScreensApi.retryBuildTask.mockReset();
    pushToast.mockReset();
    setBreadcrumbs.mockClear();
    setSelectedCompanyId.mockReset();
    companyState.selectedCompanyId = "company-1";
    centerSwitch.on = false;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  // Fork (UI tour A3): a creative piece opens without rooms too, under the one-line band.
  it("opens a piece in a company without rooms, under the one-line band", async () => {
    departmentsApi.list.mockResolvedValue({ ...DEPARTMENTS, enabled: false });
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Kış dikey videosu"));
    expect(container.querySelector('[data-testid="roomless-band"]')?.textContent).toBe(
      "Odalar kurulunca kararlar türüne göre doğru kişiye gider",
    );
    expect(creativeApi.get).toHaveBeenCalledWith(ITEM_ID);
    expect(container.textContent).not.toContain("Odalar kurulmamış");
  });

  // Fork (UI tour B6): with rooms the panel shows the status and the link; versions and the chat stay.
  it("sends the waiting version's decision to the Karar merkezi when the company has rooms", async () => {
    centerSwitch.on = true;
    await renderPage();
    await waitFor(() => expect(decisionPanel().querySelector("[data-testid='creative-decision-center-link']")).toBeTruthy());
    const panel = decisionPanel();
    expect(panel.textContent).toContain("Karar bekliyor");
    expect(panel.textContent).toContain("Kış videosu (v2) yayınlansın mı?");
    expect(panel.textContent).toContain("Bu sürümün kararı Karar merkezinde verilir.");
    const link = panel.querySelector("a[href='/TES/decision-center/interaction/interaction-2']");
    expect(link?.textContent).toContain("Karar merkezinde cevapla");
    expect(panelButtons()).toEqual([]);
    expect(panel.textContent).not.toContain("15 sn dikey video.");
    // The versions and the conversation stay on the page.
    expect(versionButton("v2").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Mesajın göreve de yazılır ve işi yapan ajan doğrudan uyanır.");
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
  });

  it("tells someone who does not decide who does, and only opens the Karar merkezi", async () => {
    centerSwitch.on = true;
    creativeApi.get.mockResolvedValue(itemWithCard({ isMine: false, deciders: [{ userId: "user-7", name: "Karar Veren B" }] }));
    await renderPage();
    await waitFor(() => expect(decisionPanel().querySelector("[data-testid='creative-decision-center-link']")).toBeTruthy());
    const panel = decisionPanel();
    expect(panel.textContent).toContain("Bu kararı verenler: Karar Veren B. Sen yorum yazabilirsin.");
    const link = panel.querySelector("a[href='/TES/decision-center/interaction/interaction-2']");
    expect(link?.textContent).toContain("Karar merkezinde aç");
    expect(link?.textContent).not.toContain("cevapla");
    expect(panelButtons()).toEqual([]);
  });

  it("shows the newest version, its decision card and the piece's context", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Kış dikey videosu"));

    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Düzeltme");
    expect(header.textContent).toContain("Kreatif iş");
    expect(header.textContent).toContain("Kampanya · Kış kampanyası");
    expect(header.querySelector("a[href='/TES/roadmap/campaign-1']")).toBeTruthy();
    expect(header.querySelector("a[href='/TES/issues/TES-4']")?.textContent).toBe("Görev: TES-4");

    expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/attachments/att-2/content");
    expect(versionButton("v2").getAttribute("aria-pressed")).toBe("true");
    expect(versionButton("v1").getAttribute("aria-pressed")).toBe("false");

    await waitFor(() => expect(decisionPanel().textContent).toContain("Kış videosu (v2) yayınlansın mı?"));
    expect(decisionPanel().textContent).toContain("15 sn dikey video.");
    expect(button("Yayınla").disabled).toBe(false);
    expect(button("İptal").disabled).toBe(false);

    expect(container.textContent).toContain("Deneme → ücretli en az %12");
    expect(container.textContent).toContain("Ajan konuşmaları (14)");
    expect(container.querySelector("a[href='/TES/issues/TES-4']")).toBeTruthy();
    expect(container.textContent).toContain("Mesajın göreve de yazılır ve işi yapan ajan doğrudan uyanır.");
    // The agent doing the work, and whether it works on the task now.
    await waitFor(() => expect(container.querySelector("section[aria-labelledby='creative-comments-title']")?.textContent).toContain("Boşta"));
    expect(heartbeatsApi.liveRunsForIssue).toHaveBeenCalledWith("issue-1");
    // The card comes with the piece: the decision center is not asked.
    expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    // The board link is a plain path; the breadcrumb bar's company-aware link adds the prefix.
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Kreatif hattı", href: "/creative" },
      { label: "Kış dikey videosu" },
    ]);
    expect(setSelectedCompanyId).not.toHaveBeenCalled();
  });

  it("answers the selected version's card with its interaction, and asks for changes with the marker", async () => {
    await renderPage();
    await waitFor(() => expect(button("Yayınla").disabled).toBe(false));

    const itemLoads = creativeApi.get.mock.calls.length;
    await click(button("Yayınla"));
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-1", "interaction-2"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Onaylandı", tone: "success" }));
    // The piece reloads, so its version shows the answer.
    await waitFor(() => expect(creativeApi.get.mock.calls.length).toBeGreaterThan(itemLoads));
    await waitFor(() => expect(button("Düzeltme iste…").disabled).toBe(false));

    await click(button("Düzeltme iste…"));
    expect(button("Düzeltme iste…").getAttribute("aria-expanded")).toBe("true");
    const note = noteBox();
    expect(note.label).toBe("Ne değişsin? Notun işi hazırlayan ajana gider.");
    expect(document.activeElement).toBe(note.textarea);
    await typeInto(note.textarea, "Fiyat satırı büyüsün.");
    expect(note.send.textContent).toBe("Notu gönder");
    await click(note.send);
    // "Düzeltme iste" carries the marker, so the server keeps it apart from a plain no.
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-2", {
        reason: "Fiyat satırı büyüsün.",
        changesRequested: true,
      }),
    );
    expect(issuesApi.rejectInteraction).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(pushToast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Düzeltme istendi", tone: "success" })),
    );
  });

  it("rejects without a note when the card does not ask for one, and says so", async () => {
    await renderPage();
    await waitFor(() => expect(button("İptal").disabled).toBe(false));
    expect(button("İptal").hasAttribute("aria-expanded")).toBe(false);

    await click(button("İptal"));
    // "Reddet" (here "İptal") is a plain no: no marker.
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-2", {
        reason: null,
        changesRequested: false,
      }),
    );
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Reddedildi", tone: "success" }));
    expect(pushToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Düzeltme istendi" }));
  });

  it("asks for a reason under the card's own reject label when the card requires one", async () => {
    creativeApi.get.mockResolvedValue(itemWithCard({ rejectLabel: "İptal et", rejectRequiresReason: true }));
    await renderPage();
    await waitFor(() => expect(button("İptal et").disabled).toBe(false));

    await click(button("İptal et"));
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
    expect(button("İptal et").getAttribute("aria-expanded")).toBe("true");
    expect(button("Düzeltme iste…").getAttribute("aria-expanded")).toBe("false");
    const note = noteBox();
    expect(note.label).toBe("İptal et: nedenini yaz. Notun işi hazırlayan ajana gider.");
    expect(note.send.textContent).toBe("İptal et");
    expect(note.send.disabled).toBe(true);

    await typeInto(note.textarea, "Kampanya erken bitti.");
    await click(note.send);
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-2", {
        reason: "Kampanya erken bitti.",
        changesRequested: false,
      }),
    );
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Reddedildi", tone: "success" }));
  });

  it("asks a reason for a design fix's no even on a card made before the rule, and says the fix stays open (design fix)", async () => {
    const base = itemWithCard({ acceptLabel: "Onayla", rejectLabel: "Düzelt", rejectRequiresReason: false });
    creativeApi.get.mockResolvedValue({
      ...base,
      kind: "design",
      stage: "revision",
      brief: { ...base.brief, intent: "fix" },
    });
    await renderPage();
    await waitFor(() => expect(button("Düzelt").disabled).toBe(false));
    expect(container.textContent).toContain("Tasarım · Düzeltme");
    expect(container.querySelector("[data-testid='design-reject-hint']")?.textContent).toContain("reddedersen kapanmaz");

    await click(button("Düzelt"));
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
    const note = noteBox();
    expect(note.label).toBe("Neden? Kısaca yaz; tasarımcı yeni sürümü buna göre hazırlar.");
    expect(note.send.disabled).toBe(true);
    await typeInto(note.textarea, "Kapat düğmesi taşmış.");
    await click(note.send);
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-2", {
        reason: "Kapat düğmesi taşmış.",
        changesRequested: false,
      }),
    );
  });

  it("sends a card with options to the task instead of answering it as a yes or no", async () => {
    creativeApi.get.mockResolvedValue(itemWithCard({ kind: "ask_user_questions" }));
    await renderPage();
    await waitFor(() => expect(decisionPanel().textContent).toContain("Bu kartta seçenekler var"));
    expect(panelButtons()).toEqual([]);
    expect(decisionPanel().querySelector("a[href='/TES/issues/TES-4']")?.textContent).toBe("Görevde cevapla");
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
  });

  it("does not guess when a waiting version has no card it can show", async () => {
    creativeApi.get.mockResolvedValue(itemWithCard(null));
    await renderPage();
    await waitFor(() => expect(decisionPanel().textContent).toContain("Bu karar burada gösterilemiyor"));
    expect(panelButtons()).toEqual([]);
    expect(decisionPanel().querySelector("a[href='/TES/issues/TES-4']")?.textContent).toBe("Görevi aç");
  });

  it("says so when the viewer's access could not be loaded", async () => {
    accessApi.getCurrentBoardAccess.mockRejectedValue(new Error("down"));
    await renderPage();
    await waitFor(() =>
      expect(decisionPanel().querySelector("[role='alert']")?.textContent).toBe("Karar bilgisi tam yüklenemedi; sayfayı yenile."),
    );
    expect(button("Yayınla").disabled).toBe(true);
  });

  it("follows the card's own route: its deciders, not the current routing of the kind", async () => {
    creativeApi.get.mockResolvedValue(itemWithCard({ isMine: false, deciders: [{ userId: "user-7", name: "Karar Veren B" }] }));
    await renderPage();
    await waitFor(() => expect(decisionPanel().textContent).toContain("Bu kararı verenler: Karar Veren B"));
    expect(button("Yayınla").disabled).toBe(true);
    expect(decisionPanel().textContent).toContain("Sorumlular: Karar Veren B");
    expect(decisionPanel().textContent).not.toContain("Karar Veren A");
  });

  it("shows an escalated, overdue card with its technical details folded", async () => {
    creativeApi.get.mockResolvedValue(
      itemWithCard({
        escalated: true,
        deadlineAt: "2026-11-01T10:00:00.000Z",
        card: {
          question: "Kış videosu (v2) yayınlansın mı?",
          what: "15 sn dikey video.",
          why: "v1 notları düzeltildi.",
          ifYes: "Kampanyaya girer.",
          ifNo: "Notunla v3 gelir.",
          technicalDetails: "Çözünürlük 1080x1920, 15 sn.",
        },
      }),
    );
    await renderPage();
    await waitFor(() => expect(decisionPanel().textContent).toContain("Sahibe yükseltildi"));
    expect(decisionPanel().textContent).toContain("Süresi geçti");
    const details = decisionPanel().querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("Teknik ayrıntı");
    expect(details.textContent).toContain("Çözünürlük 1080x1920, 15 sn.");
  });

  it("switches versions and shows an earlier decision with its note", async () => {
    await renderPage();
    await waitFor(() => expect(versionButton("v1")).toBeTruthy());

    await click(versionButton("v1"));
    expect(versionButton("v1").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/attachments/att-1/content");
    // The server tells a request for changes from a plain no; the panel and the pill say the same.
    expect(decisionPanel().textContent).toContain("Düzeltme istendi");
    expect(decisionPanel().textContent).not.toContain("Reddedildi");
    expect(decisionPanel().textContent).toContain("Kış videosu (v1) yayınlansın mı?");
    expect(decisionPanel().textContent).toContain("Hazırlayan ajan notlarla yeni sürüm getirir.");
    expect(versionButton("v1").textContent).toContain("Düzeltme istendi");
    expect(decisionPanel().textContent).toContain("Kararı veren: Karar Veren B");
    expect(decisionPanel().textContent).toContain("Not: Logo erken görünsün.");
    expect([...decisionPanel().querySelectorAll("button")]).toHaveLength(0);
  });

  it("shows a plain no as rejected, apart from a request for changes", async () => {
    const item = videoItem();
    creativeApi.get.mockResolvedValue({
      ...item,
      versions: [item.versions[0]!, { ...item.versions[1]!, verdict: "rejected" as const }],
    });
    await renderPage();
    await waitFor(() => expect(versionButton("v1")).toBeTruthy());
    expect(versionButton("v1").textContent).toContain("Reddedildi");
    await click(versionButton("v1"));
    expect(decisionPanel().textContent).toContain("Reddedildi");
    expect(decisionPanel().textContent).not.toContain("Düzeltme istendi");
    expect(decisionPanel().textContent).not.toContain("yeni sürüm getirir");
  });

  it("pins a comment to the selected version and second", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("#creative-comment-body")).toBeTruthy());

    const commentsText = container.querySelector("section[aria-labelledby='creative-comments-title']")!.textContent;
    expect(commentsText).toContain("v1 · 0:03");
    expect(commentsText).toContain("v2 · 0:13");

    await typeInto(container.querySelector<HTMLTextAreaElement>("#creative-comment-body")!, "Son kare uzun kalsın.");
    const moment = container.querySelector<HTMLInputElement>("#creative-comment-moment")!;
    await typeInto(moment, "abc");
    expect(container.textContent).toContain("Saniyeyi 13 ya da 0:13 gibi yaz.");
    expect(button("Gönder").disabled).toBe(true);

    await typeInto(moment, "0:14");
    expect(container.textContent).toContain("İğne: v2 · 0:14");
    await click(button("Gönder"));
    await waitFor(() =>
      expect(creativeApi.addComment).toHaveBeenCalledWith(ITEM_ID, {
        body: "Son kare uzun kalsın.",
        versionId: "version-2",
        mediaTimeSec: 14,
        pinX: null,
        pinY: null,
      }),
    );
    await waitFor(() => expect(container.textContent).toContain("Gönderildi."));
  });

  it("keeps the answer buttons off for people who do not decide", async () => {
    accessApi.getCurrentBoardAccess.mockResolvedValue(viewer("user-9"));
    creativeApi.get.mockResolvedValue(itemWithCard({ isMine: false }));
    await renderPage();
    await waitFor(() => expect(decisionPanel().textContent).toContain("Bu kararı verenler: Karar Veren A"));
    expect(button("Yayınla").disabled).toBe(true);
    expect(button("İptal").disabled).toBe(true);
  });

  it("lets a company owner answer", async () => {
    accessApi.getCurrentBoardAccess.mockResolvedValue(viewer("user-9", "owner"));
    creativeApi.get.mockResolvedValue(itemWithCard({ isMine: false }));
    await renderPage();
    await waitFor(() => expect(button("Yayınla").disabled).toBe(false));
  });

  it("shows image pins and their numbers for a design proposal", async () => {
    creativeApi.get.mockResolvedValue(
      videoItem({
        kind: "design",
        stage: "final",
        versions: [
          version({
            id: "version-1",
            attachment: { id: "att-img", contentType: "image/png", url: "/api/attachments/att-img/content" },
            verdict: "approved",
            decisionInteractionId: "interaction-1",
            decidedByName: "Karar Veren A",
          }),
        ],
        comments: [comment({ id: "pin-1", body: "Düğme rengi farklı.", pinX: 0.5, pinY: 0.86 })],
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector("img")).toBeTruthy());

    expect(container.querySelector("header")?.textContent).toContain("Onaylandı");
    expect(container.querySelector("header")?.textContent).toContain("Tasarım önerisi");
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("/api/attachments/att-img/content");
    expect(image.getAttribute("alt")).toBe("v1 görseli");
    const pin = container.querySelector<HTMLElement>("figure button span[title='Düğme rengi farklı.']")!;
    expect(pin.textContent).toBe("1");
    expect(pin.style.left).toBe("50%");
    expect(pin.style.top).toBe("86%");
    expect(container.textContent).toContain("v1 · İğne 1");
    expect(decisionPanel().textContent).toContain("Kararı veren: Karar Veren A");

    // Enter or Space on the image (a click with no pointer) puts the pin in the middle; arrows move it.
    const imageButton = container.querySelector<HTMLButtonElement>("figure button")!;
    await act(async () => {
      imageButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
    });
    expect(container.textContent).toContain("Görselde: %50 / %50");
    await keyDown(imageButton, "ArrowRight");
    await keyDown(imageButton, "ArrowRight");
    await keyDown(imageButton, "ArrowUp");
    expect(container.textContent).toContain("Görselde: %54 / %48");
    await act(async () => {
      imageButton.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
    });
    expect(container.textContent).toContain("Görselde: %54 / %48");

    await typeInto(container.querySelector<HTMLTextAreaElement>("#creative-comment-body")!, "Başlık biraz sola.");
    await click(button("Gönder"));
    await waitFor(() =>
      expect(creativeApi.addComment).toHaveBeenCalledWith(ITEM_ID, {
        body: "Başlık biraz sola.",
        versionId: "version-1",
        mediaTimeSec: null,
        pinX: 0.54,
        pinY: 0.48,
      }),
    );
  });

  it("says plainly when the piece does not exist", async () => {
    const { ApiError } = await import("@/api/client");
    creativeApi.get.mockRejectedValue(new ApiError("Creative item not found", 404, null));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Kreatif iş bulunamadı"));
    expect(creativeApi.get).toHaveBeenCalledTimes(1);
  });

  it("treats a malformed id as a missing piece without asking the server", async () => {
    await renderPage("not-a-uuid");
    await waitFor(() => expect(container.textContent).toContain("Kreatif iş bulunamadı"));
    expect(creativeApi.get).not.toHaveBeenCalled();
  });

  it("switches to the company the piece belongs to", async () => {
    creativeApi.get.mockResolvedValue(videoItem({ companyId: "company-2" }));
    await renderPage();
    await waitFor(() => expect(setSelectedCompanyId).toHaveBeenCalledWith("company-2", { source: "route_sync" }));
    // Nothing is shown with the other company's rooms and decisions in the meantime.
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("#creative-decision")).toBeNull();
  });

  it("puts a design proposal next to the screen as it is in the app, on request", async () => {
    creativeApi.get.mockResolvedValue(
      videoItem({
        kind: "design",
        versions: [
          version({
            id: "version-1",
            versionNumber: 1,
            attachment: { id: "att-img", contentType: "image/png", url: "/api/attachments/att-img/content" },
          }),
        ],
        comments: [],
        designScreens: [
          {
            id: "screen-1",
            companyId: "company-1",
            projectId: "project-1",
            area: "Satın alma",
            name: "Kampanya ekranı",
            platform: "ios",
            status: "changing",
            current: { attachmentId: "att-live", url: "/api/attachments/att-live/content", versionLabel: "5.0.8" },
            lastProposal: { id: ITEM_ID, issueId: "issue-1", title: "Kış dikey videosu", stage: "revision" },
            live: { attachmentId: "att-live", url: "/api/attachments/att-live/content", versionLabel: "5.0.8", source: "baseline" },
            latestRevision: null,
            openProposal: null,
            sourceUrl: "javascript:alert(1)",
            notes: null,
            sortOrder: 0,
            updatedAt: "2026-11-25T10:00:00.000Z",
          },
        ],
      }),
    );
    await renderPage();
    await waitFor(() => expect(button("Karşılaştır").getAttribute("aria-pressed")).toBe("false"));
    expect(container.querySelector("img[alt='Satın alma · Kampanya ekranı ekranının uygulamadaki hali']")).toBeNull();

    await click(button("Karşılaştır"));
    expect(button("Karşılaştır").getAttribute("aria-pressed")).toBe("true");
    const current = container.querySelector<HTMLImageElement>("img[alt='Satın alma · Kampanya ekranı ekranının uygulamadaki hali']");
    expect(current?.getAttribute("src")).toBe("/api/attachments/att-live/content");
    expect(container.textContent).toContain("Uygulamadaki hali · Satın alma · Kampanya ekranı");
    expect(container.textContent).toContain("Uygulamadaki: 5.0.8");
    expect(container.textContent).toContain("Öneri · v1");
    // The proposal stays pinnable next to it.
    expect(container.querySelector("img[alt='v1 görseli']")).toBeTruthy();
    // A stored link with another scheme is never offered.
    expect(container.textContent).not.toContain("Tasarım sitesinde aç");

    await click(button("Karşılaştır"));
    expect(container.querySelector("img[alt='Satın alma · Kampanya ekranı ekranının uygulamadaki hali']")).toBeNull();
  });

  it("compares any two versions side by side", async () => {
    await renderPage();
    await waitFor(() => expect(button("İki revizyonu karşılaştır")).toBeTruthy());
    await click(button("İki revizyonu karşılaştır"));
    expect(button("Karşılaştırmayı kapat").getAttribute("aria-pressed")).toBe("true");
    const compare = container.querySelector("section[aria-label='İki revizyonu karşılaştır']")!;
    const [left, right] = [...compare.querySelectorAll("select")];
    expect([left!.value, right!.value]).toEqual(["version-1", "version-2"]);
    expect([...compare.querySelectorAll("video")].map((video) => video.getAttribute("src"))).toEqual([
      "/api/attachments/att-1/content",
      "/api/attachments/att-2/content",
    ]);
    await click(button("Karşılaştırmayı kapat"));
    expect(container.querySelector("section[aria-label='İki revizyonu karşılaştır']")).toBeNull();
  });

  it("links a design proposal to its screen and shows its build task after approval", async () => {
    creativeApi.get.mockResolvedValue(
      videoItem({
        kind: "design",
        stage: "final",
        designScreenId: "screen-1",
        projectId: "project-1",
        buildIssue: { id: "issue-9", identifier: "TES-9", title: "Yapım", status: "todo", assigneeAgentName: "UygulamaiOS" },
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).toBeTruthy());
    const screenLink = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "Ekranın sohbeti ve revizyonları");
    expect(screenLink?.getAttribute("href")).toBe("/TES/designs/project-1?screen=screen-1");
    const buildLink = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "Yapım görevi: TES-9");
    expect(buildLink?.getAttribute("href")).toBe("/TES/issues/TES-9");
    expect(container.textContent).toContain("Şu an: UygulamaiOS");
  });

  it("offers a decider to open the missing build task of an approved design", async () => {
    creativeApi.get.mockResolvedValue(videoItem({ kind: "design", stage: "final", buildIssue: null }));
    designScreensApi.retryBuildTask.mockResolvedValue({
      creativeItemId: ITEM_ID,
      buildIssue: { id: "issue-9", identifier: "TES-9", title: "x", status: "todo", assigneeAgentName: null },
    });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Tasarım onaylandı ama yapım görevi açılmadı."));
    await click(button("Yapım görevini aç"));
    await waitFor(() => expect(designScreensApi.retryBuildTask).toHaveBeenCalledWith(ITEM_ID));
  });

  it("offers no comparison for a piece that changes no product screen", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")).toBeTruthy());
    expect([...container.querySelectorAll("button")].some((item) => item.textContent?.trim() === "Karşılaştır")).toBe(false);
  });

  it("lists what happened to the piece in plain words", async () => {
    creativeApi.get.mockResolvedValue(
      videoItem({
        activity: [
          {
            id: "a-4",
            kind: "decision_answered",
            actor: { kind: "user", name: "Karar Veren B" },
            stage: null,
            previousStage: null,
            versionNumber: 1,
            outcome: "changes_requested",
            roadmapItem: null,
            createdAt: "2026-11-25T09:00:00.000Z",
          },
          {
            id: "a-3",
            kind: "stage_changed",
            actor: { kind: "agent", name: "Video Prodüktörü" },
            stage: "revision",
            previousStage: "draft",
            versionNumber: null,
            outcome: null,
            roadmapItem: null,
            createdAt: "2026-11-24T12:00:00.000Z",
          },
          {
            id: "a-2",
            kind: "linked",
            actor: { kind: "user", name: null },
            stage: null,
            previousStage: null,
            versionNumber: null,
            outcome: null,
            roadmapItem: { id: "campaign-1", kind: "campaign", title: "Kış kampanyası" },
            createdAt: "2026-11-20T10:00:00.000Z",
          },
          {
            id: "a-1",
            kind: "decision_escalated",
            actor: { kind: "system", name: null },
            stage: null,
            previousStage: null,
            versionNumber: 1,
            outcome: null,
            roadmapItem: null,
            createdAt: "2026-11-20T09:00:00.000Z",
          },
        ],
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector("#creative-activity-title")).toBeTruthy());
    const activity = container.querySelector("#creative-activity-title")!.closest("section")!;
    const lines = [...activity.querySelectorAll("li")].map((line) => line.textContent ?? "");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("Karar Veren B");
    expect(lines[0]).toContain("Karar verdi (v1): Düzeltme istendi");
    expect(lines[1]).toContain("Video Prodüktörü");
    expect(lines[1]).toContain("Aşamayı değiştirdi: Taslak → Düzeltme");
    expect(lines[2]).toContain("Bir kişi");
    expect(lines[2]).toContain("Kampanyaya bağlandı: Kış kampanyası");
    expect(lines[3]).toContain("Sistem");
    expect(lines[3]).toContain("Karar cevapsız kaldı; şirket sahibine gitti");
  });

  it("folds a long history after the newest lines", async () => {
    creativeApi.get.mockResolvedValue(
      videoItem({
        activity: Array.from({ length: 10 }, (_, index) => ({
          id: `c-${index}`,
          kind: "commented" as const,
          actor: { kind: "user" as const, name: `Kişi ${index}` },
          stage: null,
          previousStage: null,
          versionNumber: null,
          outcome: null,
          roadmapItem: null,
          createdAt: "2026-11-25T09:00:00.000Z",
        })),
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector("#creative-activity-list")).toBeTruthy());
    const lines = () => container.querySelectorAll("#creative-activity-list li").length;
    expect(lines()).toBe(8);
    const more = button("2 kayıt daha göster");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await click(more);
    expect(lines()).toBe(10);
    await click(button("Daha az göster"));
    expect(lines()).toBe(8);
  });

  it("opens the agents' messages in place, through the task's own comments", async () => {
    issuesApi.listComments.mockResolvedValue([
      { id: "c-3", authorAgentId: "agent-vp", authorUserId: null, body: "Altyazıyı yeniden kurdum.", createdAt: "2026-11-26T09:00:00.000Z" },
      { id: "c-2", authorAgentId: null, authorUserId: "user-1", body: "Kişi yorumu", createdAt: "2026-11-26T08:00:00.000Z" },
      { id: "c-1", authorAgentId: "agent-cd", authorUserId: null, body: "Silinen mesaj", deletedAt: "2026-11-26T08:30:00.000Z", createdAt: "2026-11-25T08:00:00.000Z" },
    ]);
    agentsApi.list.mockResolvedValue([{ id: "agent-vp", name: "Video Prodüktörü" }]);
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Ajan konuşmaları (14)"));
    // Folded: nothing is read until it is opened.
    expect(issuesApi.listComments).not.toHaveBeenCalled();

    const details = [...container.querySelectorAll("details")].find((item) =>
      item.querySelector("summary")?.textContent?.includes("Ajan konuşmaları"),
    )!;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
    await waitFor(() => expect(details.textContent).toContain("Altyazıyı yeniden kurdum."));
    expect(issuesApi.listComments).toHaveBeenCalledWith("issue-1", { order: "desc", limit: 50 });
    expect(details.textContent).toContain("Video Prodüktörü");
    expect(details.textContent).not.toContain("Kişi yorumu");
    expect(details.textContent).not.toContain("Silinen mesaj");
    expect(details.querySelector("a[href='/TES/issues/TES-4']")?.textContent).toBe("13 mesaj daha görevde");
  });
});
