// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCenterItem, DecisionDetail as DecisionDetailData } from "@paperclipai/shared";
import { ApiError } from "../../../../api/client";
import { ToastProvider } from "../../../../context/ToastContext";
import { i18n } from "../../../../i18n";
import { DecisionDetail } from "../../../../pages/departments/DecisionDetail";

const OPEN_ID = "9779881e-59dd-4ac5-8331-c3f403e91ad2";
const ANSWERED_ID = "2f61c3d1-51a4-4511-9ee7-4985f91f9992";
const APPROVAL_ID = "6c0f3b9e-1111-4a2b-9c3d-000000000042";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn(), decisionDetail: vi.fn(), decisionCenter: vi.fn(), rejectDecision: vi.fn() },
  issues: { acceptInteraction: vi.fn(), rejectInteraction: vi.fn(), addComment: vi.fn() },
  approvals: { approve: vi.fn(), reject: vi.fn(), requestRevision: vi.fn() },
  rooms: { createStandingRule: vi.fn() },
  auth: { getSession: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  setBreadcrumbs: vi.fn(),
}));

vi.mock("../../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../../api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/issues")>()),
  issuesApi: mocks.issues,
}));
vi.mock("../../../../api/approvals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/approvals")>()),
  approvalsApi: mocks.approvals,
}));
vi.mock("../../../../api/rooms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/rooms")>()),
  roomsApi: mocks.rooms,
}));
vi.mock("../../../../api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/auth")>()),
  authApi: mocks.auth,
}));
// Fork (UI tour A3): the one-line band without rooms asks who the viewer is (owners and admins get "Set up").
vi.mock("../../../../api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../api/access")>()),
  accessApi: mocks.access,
}));
vi.mock("../../../../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: [],
  }),
}));
vi.mock("../../../../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const room = { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null };
const card = {
  question: "Panel tablosuna yeni sütun eklensin mi?",
  what: "Tabloya ülke sütunu eklenir.",
  why: "Destek ekibi ülkeyi görmek istiyor.",
  ifYes: "Bu hafta eklenir.",
  ifNo: "Tablo böyle kalır.",
  technicalDetails: "Tablo: users; sütun: country.",
};
const hint = {
  room,
  category: "technical" as const,
  approvedInARow: 5,
  streakStartsAt: "2026-11-20T08:00:00.000Z",
  streakEndsAt: "2026-11-25T08:00:00.000Z",
};

function item(): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: OPEN_ID,
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-1", identifier: "TES-12", title: "Panel düzeltmesi" },
    title: null,
    summary: null,
    category: "technical",
    department: room,
    card,
    urgency: "normal",
    deadlineAt: null,
    escalated: true,
    deciders: [{ userId: "local-board", name: "Ayşe" }],
    isMine: true,
    createdByAgent: { id: "agent-1", name: "Panel Ajanı" },
    createdAt: "2026-11-27T08:00:00.000Z",
    payload: { version: 1, prompt: card.question },
  };
}

function detail(overrides: Partial<DecisionDetailData> = {}): DecisionDetailData {
  return {
    companyId: "company-1",
    subject: { kind: "interaction", id: OPEN_ID, type: "request_confirmation", status: "pending" },
    question: card.question,
    summary: null,
    category: "technical",
    room,
    urgency: "normal",
    addressee: null,
    item: item(),
    card,
    outcome: null,
    origin: {
      task: { id: "issue-1", identifier: "TES-12", title: "Panel düzeltmesi", status: "todo", project: { id: "p-1", name: "Panel" } },
      parentTask: { id: "issue-0", identifier: "TES-10", title: "Panel yenileme", status: "in_progress" },
      roadmapItems: [{ id: "release-1", kind: "release", title: "Panel 2.0", label: "Panel 2.0", status: "in_progress" }],
      creative: null,
      preparedBy: { id: "agent-1", name: "Panel Ajanı" },
      preparedByRoom: room,
      roomLead: { id: "agent-lead", name: "Teknoloji Yöneticisi" },
    },
    timeline: [
      { kind: "task_created", at: "2026-11-23T08:00:00.000Z", actor: { kind: "user", id: "local-board", name: "Ayşe" } },
      {
        kind: "task_assigned",
        at: "2026-11-24T08:00:00.000Z",
        actor: { kind: "user", id: "local-board", name: "Ayşe" },
        assignee: { kind: "agent", id: "agent-1", name: "Panel Ajanı" },
      },
      {
        kind: "earlier_decision",
        at: "2026-11-25T08:00:00.000Z",
        actor: null,
        decision: {
          subjectKind: "interaction",
          subjectId: ANSWERED_ID,
          question: "Panel düzeltmesi bu akşam yapılsın mı?",
          outcome: "changes_requested",
          note: "Önce testte dene.",
          answer: null,
        },
      },
      { kind: "card_opened", at: "2026-11-27T08:00:00.000Z", actor: { kind: "agent", id: "agent-1", name: "Panel Ajanı" } },
      { kind: "deadline_passed", at: "2026-11-27T08:30:00.000Z", actor: null },
      { kind: "escalated", at: "2026-11-27T09:00:00.000Z", actor: null },
    ],
    similar: [
      {
        subjectKind: "interaction",
        subjectId: "5f0c9d7e-0000-4000-8000-000000000001",
        question: "Eski tabloya sütun eklensin mi?",
        outcome: "approved",
        answeredByName: "Ayşe",
        answeredAt: "2026-11-20T08:00:00.000Z",
        note: null,
        answer: null,
        createdAt: "2026-11-20T07:00:00.000Z",
        issue: { id: "issue-9", identifier: "TES-9", title: "Eski tablo" },
      },
    ],
    standingRules: [{ id: "rule-1", body: "Gece 02:00'den önce sunucu güncellenmez." }],
    comments: [
      { id: "comment-2", authorName: "Ayşe", createdAt: "2026-11-27T07:00:00.000Z", body: "Ülke adı tam yazılsın." },
      { id: "comment-1", authorName: null, createdAt: "2026-11-26T07:00:00.000Z", body: "Tablo çok kalabalık." },
    ],
    technicalDetails: {
      routeId: "route-1",
      subjectKind: "interaction",
      subjectId: OPEN_ID,
      type: "request_confirmation",
      status: "pending",
      urgency: "normal",
      createdAt: "2026-11-27T08:00:00.000Z",
      deadlineAt: null,
      escalationLevel: 1,
      escalatedAt: "2026-11-27T09:00:00.000Z",
      deciders: [{ userId: "local-board", name: "Ayşe" }],
      cardDetails: "Tablo: users; sütun: country.",
    },
    delegationHint: hint,
    ...overrides,
  };
}

function answered(): DecisionDetailData {
  return detail({
    subject: { kind: "interaction", id: ANSWERED_ID, type: "request_confirmation", status: "rejected" },
    question: "Panel düzeltmesi bu akşam yapılsın mı?",
    item: null,
    card: { ...card, question: "Panel düzeltmesi bu akşam yapılsın mı?" },
    outcome: {
      outcome: "changes_requested",
      answeredBy: { kind: "user", id: "local-board", name: "Ayşe" },
      answeredAt: "2026-11-25T09:00:00.000Z",
      note: "Önce testte dene.",
      answer: null,
    },
    delegationHint: null,
  });
}

describe("Decision detail page", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    window.localStorage.clear();
    await i18n.changeLanguage("en");
    mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: true, categoryRoutes: {}, departments: [] });
    mocks.departments.decisionDetail.mockImplementation(async (_companyId: string, _kind: string, id: string) =>
      id === ANSWERED_ID ? answered() : detail(),
    );
    mocks.auth.getSession.mockResolvedValue({ user: { id: "local-board" }, session: { userId: "local-board" } });
    mocks.access.getCurrentBoardAccess.mockResolvedValue({
      userId: "local-board",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "owner", status: "active" }],
      source: "session",
      keyId: null,
    });
    mocks.issues.addComment.mockResolvedValue({ id: "comment-3" });
    mocks.rooms.createStandingRule.mockImplementation(async (departmentId: string, body: string) => ({
      id: "rule-new",
      companyId: "company-1",
      departmentId,
      body,
      createdByUserId: "local-board",
      archivedAt: null,
      createdAt: "2026-11-27T10:00:00.000Z",
      updatedAt: "2026-11-27T10:00:00.000Z",
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  });

  afterEach(async () => {
    act(() => root.unmount());
    client.clear();
    container.remove();
    window.localStorage.clear();
    await i18n.changeLanguage("en");
  });

  async function render(path: string, waitFor: string) {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <QueryClientProvider client={client}>
            <ToastProvider>
              <Routes>
                <Route path="/:companyPrefix/decision-center/:subjectKind/:subjectId" element={<DecisionDetail />} />
              </Routes>
            </ToastProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(container.textContent).toContain(waitFor));
    });
  }

  async function rerender(path: string, waitFor: string) {
    act(() => root.unmount());
    root = createRoot(container);
    client.clear();
    await render(path, waitFor);
  }

  const button = (text: string) =>
    [...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === text);
  const headings = () => [...container.querySelectorAll("h2")].map((element) => element.textContent);
  const section = (title: string) =>
    [...container.querySelectorAll("section")].find((element) => element.querySelector("h2")?.textContent === title);

  async function click(element: Element | undefined | null) {
    expect(element).toBeTruthy();
    await act(async () => {
      (element as HTMLElement).click();
    });
  }

  async function type(field: HTMLTextAreaElement, value: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows an open decision with its answer card and everything around it", async () => {
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Where this decision came from");
    expect(mocks.departments.decisionDetail).toHaveBeenCalledWith("company-1", "interaction", OPEN_ID);
    // The Decision Center's own card, with its answer buttons.
    expect(headings()).toContain(card.question);
    expect(button("Approve")).toBeTruthy();
    // Breadcrumb: Decision center › the question.
    expect(mocks.setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Decision center", href: "/decision-center" },
      { label: card.question },
    ]);
    const text = container.textContent ?? "";
    for (const expected of [
      "TES-12 · Panel düzeltmesi",
      "Panel 2.0",
      "TES-10 · Panel yenileme",
      "Teknoloji Yöneticisi",
      "How it got here",
      "Task assigned to: Panel Ajanı",
      "Earlier decision on the same task",
      "Note: Önce testte dene.",
      "The time to answer ran out",
      "No answer came; the decision also went to the company owner",
      "Similar decisions",
      "Eski tabloya sütun eklensin mi?",
      "The room's standing rules",
      "Gece 02:00'den önce sunucu güncellenmez.",
      "Ülke adı tam yazılsın.",
      "Someone",
      "Technical details",
    ]) {
      expect(text, expected).toContain(expected);
    }
    // The earlier decision links to its own page.
    const earlier = [...container.querySelectorAll("a")].find((link) => link.textContent === "Panel düzeltmesi bu akşam yapılsın mı?");
    expect(earlier?.getAttribute("href")).toBe(`/TES/decision-center/interaction/${ANSWERED_ID}`);
    // The page's technical details (the rail) stay closed until opened.
    const rail = container.querySelector("aside.lg\\:w-80");
    expect(rail?.querySelector("details")?.hasAttribute("open")).toBe(false);
  });

  // E2 (owner's UX list): on the decision's own page too, the agent's button words say what they mean.
  it("says under the answer buttons what the agent's own button words mean", async () => {
    mocks.departments.decisionDetail.mockResolvedValue(
      detail({ item: { ...item(), payload: { version: 1, prompt: card.question, acceptLabel: "Submitted", rejectLabel: "Not yet" } } }),
    );
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Where this decision came from");
    const line = container.querySelector<HTMLElement>("[data-testid='decision-button-meaning']");
    expect(line?.textContent).toBe("“Submitted”: Bu hafta eklenir. · “Not yet”: Tablo böyle kalır.");
    expect(button("Submitted")?.getAttribute("aria-describedby")).toBe(line?.id);
    await click(button("Submitted"));
    await act(async () => {
      await vi.waitFor(() => expect(mocks.issues.acceptInteraction).toHaveBeenCalledWith("issue-1", OPEN_ID));
    });
  });

  it("shows an answered decision with how it ended, who answered and the note", async () => {
    await render(`/TES/decision-center/interaction/${ANSWERED_ID}`, "Answered by: Ayşe");
    expect(button("Approve")).toBeUndefined();
    const summary = container.querySelector('[role="status"]');
    expect(summary?.textContent).toContain("Note: Önce testte dene.");
    expect(container.textContent).toContain("Changes requested");
    expect(headings()).toContain("Panel düzeltmesi bu akşam yapılsın mı?");
    // No suggestion: the server sent none.
    expect(container.textContent).not.toContain("You can leave decisions like this");
  });

  it("says who closed a card that ended without an answer, and what was chosen on a question card", async () => {
    mocks.departments.decisionDetail.mockResolvedValue(
      detail({
        subject: { kind: "interaction", id: ANSWERED_ID, type: "request_confirmation", status: "expired" },
        item: null,
        outcome: {
          outcome: "cancelled",
          answeredBy: { kind: "user", id: "local-board", name: "Ayşe" },
          answeredAt: "2026-11-25T09:00:00.000Z",
          note: "Yeni revizyon geldi.",
          answer: null,
        },
        timeline: [
          { kind: "card_opened", at: "2026-11-25T08:00:00.000Z", actor: null },
          { kind: "closed", at: "2026-11-25T09:00:00.000Z", actor: { kind: "user", id: "local-board", name: "Ayşe" }, outcome: "cancelled" },
        ],
        delegationHint: null,
      }),
    );
    await render(`/TES/decision-center/interaction/${ANSWERED_ID}`, "Closed by: Ayşe");
    const summary = container.querySelector('[role="status"]')?.textContent ?? "";
    expect(summary).toContain("Closed by: Ayşe");
    expect(summary).not.toContain("Answered by");
    const timeline = section("How it got here")?.textContent ?? "";
    expect(timeline).toContain("Decision closed");
    expect(timeline).toContain("Closed by: Ayşe");
    expect(timeline).not.toContain("Decision answered");

    mocks.departments.decisionDetail.mockResolvedValue(
      detail({
        subject: { kind: "interaction", id: ANSWERED_ID, type: "ask_user_questions", status: "answered" },
        item: null,
        outcome: {
          outcome: "answered",
          answeredBy: { kind: "user", id: "local-board", name: "Ayşe" },
          answeredAt: "2026-11-25T09:00:00.000Z",
          note: null,
          answer: { choices: [{ question: "Hangi renk?", labels: ["Mavi"], otherText: null }] },
        },
        delegationHint: null,
      }),
    );
    await rerender(`/TES/decision-center/interaction/${ANSWERED_ID}`, "Chosen: Mavi");
  });

  it("drafts a standing rule from the suggestion and saves it only after the confirm", async () => {
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "You can leave decisions like this to Teknoloji");
    expect(container.textContent).toContain("You approved your last 5 technical decisions in this room.");
    await click(button("Open a rule draft"));
    const field = container.querySelector<HTMLTextAreaElement>("aside form textarea");
    expect(field?.value).toBe(
      "This room makes technical decisions itself and does not open a decision card. Money, privacy, access, store submission, release and device test decisions are still asked.",
    );
    expect(document.activeElement).toBe(field);
    expect(mocks.rooms.createStandingRule).not.toHaveBeenCalled();
    // Cancel on the left, the confirm on the right, in one row.
    const actions = [...(field!.closest("form")!.querySelectorAll("button"))].map((element) => element.textContent);
    expect(actions).toEqual(["Cancel", "Save the rule"]);
    await type(field!, "Teknik kararları oda verir.");
    await click(button("Save the rule"));
    await act(async () => {
      await vi.waitFor(() => expect(mocks.rooms.createStandingRule).toHaveBeenCalledWith("room-tech", "Teknik kararları oda verir."));
    });
  });

  it("gives the focus back to the draft button on Cancel, and saves nothing", async () => {
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Open a rule draft");
    await click(button("Open a rule draft"));
    await click(button("Cancel"));
    expect(document.activeElement).toBe(button("Open a rule draft"));
    expect(mocks.rooms.createStandingRule).not.toHaveBeenCalled();
  });

  it("remembers 'Not now' for this run of approvals and moves the focus to the next section", async () => {
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Open a rule draft");
    await click(button("Not now"));
    expect(container.textContent).not.toContain("You can leave decisions like this");
    expect(document.activeElement?.textContent).toBe("Where this decision came from");
    expect(window.localStorage.getItem("paperclip.decisionDetail.delegationDismissed.local-board.room-tech.technical")).toBe(
      hint.streakEndsAt,
    );
    // Back on the page later: still quiet for this run (once the viewer's session is known).
    await rerender(`/TES/decision-center/interaction/${OPEN_ID}`, "Where this decision came from");
    await act(async () => {
      await vi.waitFor(() => expect(mocks.auth.getSession.mock.calls.length).toBeGreaterThanOrEqual(2));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(container.textContent).not.toContain("You can leave decisions like this");
    // A new run of approvals, all after the dismissed one, offers it again.
    mocks.departments.decisionDetail.mockResolvedValue(
      detail({ delegationHint: { ...hint, streakStartsAt: "2026-11-26T08:00:00.000Z", streakEndsAt: "2026-11-27T07:00:00.000Z" } }),
    );
    await rerender(`/TES/decision-center/interaction/${OPEN_ID}`, "You can leave decisions like this to Teknoloji");
  });

  it("words the suggestion in Turkish without a suffix on the room's name", async () => {
    await i18n.changeLanguage("tr");
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Bu tür kararları Teknoloji odasına bırakabilirsin");
    expect(container.textContent).toContain("Bu odadaki teknik kararların son 5 tanesini onayladın.");
  });

  it("writes a comment on the task through the issues API", async () => {
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Write a comment");
    const field = [...container.querySelectorAll<HTMLTextAreaElement>("textarea")].find(
      (element) => element.placeholder === "Your comment goes to the task. The agent doing the work sees it too.",
    );
    await type(field!, "  Ülke kodu da olsun.  ");
    await click(button("Send comment"));
    await act(async () => {
      await vi.waitFor(() => expect(mocks.issues.addComment).toHaveBeenCalledWith("issue-1", "Ülke kodu da olsun."));
    });
  });

  it("shows an open approval without a card with a link to its page, and one plain line where comments would be", async () => {
    mocks.departments.decisionDetail.mockResolvedValue(
      detail({
        subject: { kind: "approval", id: APPROVAL_ID, type: "budget_override_required", status: "pending" },
        question: null,
        card: null,
        item: null,
        room: null,
        category: null,
        origin: { ...detail().origin, task: null, parentTask: null, roadmapItems: [] },
        comments: [],
        delegationHint: null,
      }),
    );
    await render(`/TES/decision-center/approval/${APPROVAL_ID}`, "Budget overrun approval");
    const link = [...container.querySelectorAll("a")].find((element) => element.textContent === "Open on the approval page");
    expect(link?.getAttribute("href")).toBe(`/TES/approvals/${APPROVAL_ID}`);
    const comments = section("Comments");
    expect(comments?.textContent).toBe("CommentsThis decision is not linked to a task, so it takes no comments.");
  });

  it("says who an unrouted question waits for", async () => {
    mocks.departments.decisionDetail.mockResolvedValue(
      detail({ item: null, addressee: { kind: "user", id: "user-2", name: "Deniz" }, delegationHint: null }),
    );
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "This question is waiting for: Deniz");
  });

  it("says plainly when the decision is missing or the path is wrong", async () => {
    mocks.departments.decisionDetail.mockRejectedValue(new ApiError("Decision not found", 404, { code: "not_found" }));
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "Decision not found");
    act(() => root.unmount());
    root = createRoot(container);
    mocks.departments.decisionDetail.mockClear();
    await render("/TES/decision-center/decision/not-an-id", "Decision not found");
    expect(mocks.departments.decisionDetail).not.toHaveBeenCalled();
  });

  it("shows a failure with a retry", async () => {
    mocks.departments.decisionDetail.mockRejectedValue(new ApiError("boom", 500, {}));
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, "The decision could not be loaded.");
    expect(button("Try again") ?? button("Retry")).toBeTruthy();
  });

  // Fork (UI tour A3): the Karar merkezi works without rooms, so its "Detail" link and history rows land here.
  it("shows the decision under the one-line band in a company without rooms, naming no room", async () => {
    mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: false, categoryRoutes: {}, departments: [] });
    mocks.departments.decisionDetail.mockImplementation(async () =>
      detail({ room: null, item: { ...item(), department: null }, origin: { ...detail().origin, preparedByRoom: null, roomLead: null } }),
    );
    await render(`/TES/decision-center/interaction/${OPEN_ID}`, card.question);
    expect(mocks.departments.decisionDetail).toHaveBeenCalledWith("company-1", "interaction", OPEN_ID);
    await act(async () => {
      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="roomless-band"]')?.textContent).toBe(
          "Once rooms are set up, decisions go to the right person for their type · Set up",
        ),
      );
    });
    // No wall pointing to the old Decisions page, no room chip and no room rules.
    expect(container.textContent).not.toContain("Rooms are not set up");
    expect(container.textContent).not.toContain("Not routed to a room");
    expect(container.textContent).not.toContain("The room's standing rules");
    expect(container.textContent).not.toContain("Similar decisions");
    // The card still answers here.
    expect(button("Approve")).toBeTruthy();
  });
});
