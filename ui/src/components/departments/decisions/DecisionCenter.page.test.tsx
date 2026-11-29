// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DecisionCenterItem,
  DecisionCenterResponse,
  DecisionHistoryResponse,
  DepartmentSummary,
  DepartmentsResponse,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { DecisionCenter } from "../../../pages/departments/DecisionCenter";

const departmentsApi = vi.hoisted(() => ({
  list: vi.fn(),
  decisionCenter: vi.fn(),
  rejectDecision: vi.fn(),
  decisionHistory: vi.fn(),
}));
const issuesApi = vi.hoisted(() => ({ acceptInteraction: vi.fn() }));
const approvalsApi = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), requestRevision: vi.fn() }));
const pushToast = vi.hoisted(() => vi.fn());
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/departments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/departments")>()),
  departmentsApi,
}));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));
vi.mock("@/api/approvals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/approvals")>()),
  approvalsApi,
}));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
}));
vi.mock("./DecisionInteractionAnswer", () => ({
  DecisionInteractionAnswer: () => <p>resolver</p>,
}));
// Fork (finance): a finance card asks for its money block; here every card has none (404 draws nothing).
const financeApi = vi.hoisted(() => ({ decisionLink: vi.fn() }));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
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

const tech = { id: "room-teknoloji", key: "teknoloji", name: "Teknoloji", color: null };
const marketing = { id: "room-pazarlama", key: "pazarlama", name: "Pazarlama", color: null };
const soon = () => new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();

function decision(id: string, overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: `route-${id}`,
    subjectKind: "interaction",
    subjectId: id,
    kind: "request_confirmation",
    status: "pending",
    issue: { id: `issue-${id}`, identifier: null, title: "Görev" },
    title: null,
    summary: null,
    category: "technical",
    department: tech,
    card: { question: `Soru ${id}?`, what: "Ne", why: "Neden", ifYes: "Evet", ifNo: "Hayır" },
    urgency: "normal",
    deadlineAt: soon(),
    escalated: false,
    deciders: [{ userId: "user-1", name: "Ayşe" }],
    isMine: true,
    viewerCanAnswer: true,
    answeringAsOwner: false,
    media: [],
    createdByAgent: null,
    createdAt: "2026-11-27T08:00:00.000Z",
    payload: {},
    ...overrides,
  };
}

const items = [
  decision("a", { urgency: "urgent" }),
  decision("b"),
  decision("c", { department: marketing, category: "pricing", isMine: false, answeringAsOwner: true }),
];

const departments: DepartmentsResponse = {
  companyId: "company-1",
  enabled: true,
  departments: [
    room("teknoloji", "Teknoloji", { categories: ["technical"] }),
    room("pazarlama", "Pazarlama", {
      categories: ["marketing", "pricing"],
      standingRules: [{ id: "rule-1", body: "Kural", createdByUserId: null, createdAt: "2026-11-01T00:00:00.000Z" }],
    }),
  ],
  categoryRoutes: {},
};

const center: DecisionCenterResponse = {
  companyId: "company-1",
  view: "all",
  items,
  counts: { mine: 2, all: 3, byDepartment: { teknoloji: 2, pazarlama: 1 }, unrouted: 0 },
};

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

async function renderPage(entry = "/decision-center", options: { cards?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/decision-center" element={<DecisionCenter />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(departmentsApi.decisionCenter).toHaveBeenCalled());
  if (options.cards !== false) await waitFor(() => expect(container.querySelector("article")).toBeTruthy());
}

function questions() {
  return [...container.querySelectorAll("article h2")].map((heading) => heading.textContent);
}

/**
 * A key pushed down where the browser sends it: to the element with the focus.
 * As browsers do, Enter on a focused button presses it unless a handler stopped
 * it. Without `keyUp` the key stays held; its repeats are more key-downs.
 */
function keyDown(value: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement ?? document.body;
  act(() => {
    const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    if (value === "Enter" && !event.defaultPrevented && target instanceof HTMLButtonElement) target.click();
  });
}

function keyUp(value: string) {
  const target = document.activeElement ?? document.body;
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true }));
  });
}

/** A key pressed and let go. */
function key(value: string, init: KeyboardEventInit = {}) {
  keyDown(value, init);
  keyUp(value);
}

function buttonText(text: string) {
  const match = [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim().startsWith(text));
  expect(match, `Missing button "${text}"`).toBeTruthy();
  return match as HTMLButtonElement;
}

describe("DecisionCenter page", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.list.mockReset().mockResolvedValue(departments);
    departmentsApi.decisionCenter.mockReset().mockResolvedValue(center);
    issuesApi.acceptInteraction.mockReset().mockResolvedValue({});
    financeApi.decisionLink.mockReset().mockRejectedValue(new ApiError("Not found", 404, { error: "Not found" }));
    pushToast.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("reads every card once and shows the viewer's own first, urgent first", async () => {
    await renderPage();
    expect(departmentsApi.decisionCenter).toHaveBeenCalledWith("company-1", "all");
    expect(questions()).toEqual(["Soru a?", "Soru b?"]);
    expect(buttonText("Bana gelenler").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Bugün");
  });

  it("switches tabs and filters through the address bar", async () => {
    await renderPage();
    await act(async () => buttonText("Tüm odalar").click());
    expect(location).toBe("/decision-center?tab=all");
    expect(questions()).toEqual(["Soru a?", "Soru b?", "Soru c?"]);
    // The owner answering a marketing card sees the note.
    expect(container.textContent).toContain("Sahip olarak cevaplıyorsun");
  });

  // Fork (finance, decision 6 of the phase-2 integration).
  it("groups the finance cards that go to the owners under 'Sahip kararları' in the list, the rail and the room filter", async () => {
    const ownerCard = (id: string, category: "budget" | "access_security", hours: number) =>
      decision(id, {
        department: null,
        category,
        deciders: [{ userId: "owner-1", name: "Sahip" }],
        deadlineAt: new Date(Date.now() + hours * 60 * 60 * 1000).toISOString(),
      });
    departmentsApi.decisionCenter.mockResolvedValue({
      ...center,
      items: [
        ...items,
        ownerCard("butce", "budget", 2),
        ownerCard("baglanti", "access_security", 4),
        decision("serbest", { routeId: null, department: null, category: null }),
      ],
      counts: { mine: 5, all: 6, byDepartment: { teknoloji: 2, pazarlama: 1 }, unrouted: 3 },
    });
    await renderPage(`/decision-center?room=_owners`);
    expect(questions()).toEqual(["Soru butce?", "Soru baglanti?"]);
    // Each card names the owner, never "Odaya yönlenmemiş".
    for (const card of container.querySelectorAll("article")) {
      expect(card.textContent).toContain("Şirket sahibi");
      expect(card.textContent).not.toContain("Odaya yönlenmemiş");
    }
    const railRows = () => [...(container.querySelector("aside")?.querySelectorAll("button[aria-pressed]") ?? [])].map((entry) => entry.textContent);
    await waitFor(() => expect(railRows()).toContain("Sahip kararlarıŞirket sahibi2"));
    expect(railRows()).toContain("Odaya yönlenmemiş1");
    const roomSelect = [...container.querySelectorAll("select")].find((entry) => [...entry.options].some((option) => option.value === "teknoloji"));
    expect(roomSelect?.value).toBe("_owners");
    expect([...(roomSelect?.options ?? [])].map((option) => option.textContent)).toEqual([
      "Tümü",
      "Teknoloji",
      "Pazarlama",
      "Sahip kararları",
      "Odaya yönlenmemiş",
    ]);
    // The card that no room got stays under "Odaya yönlenmemiş".
    await act(async () => buttonText("Odaya yönlenmemiş").click());
    expect(location).toBe("/decision-center?room=_none&tab=all");
    expect(questions()).toEqual(["Soru serbest?"]);
  });

  it("opens filtered from a room page link, with the room's powers", async () => {
    await renderPage("/decision-center?room=pazarlama");
    expect(questions()).toEqual(["Soru c?"]);
    expect(buttonText("Tüm odalar").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Pazarlama yetkileri");
    expect(container.textContent).toContain("Açık kural sayısı: 1");
  });

  it("says when the filters leave nothing and clears them", async () => {
    await renderPage("/decision-center?urgency=overdue", { cards: false });
    await waitFor(() => expect(container.textContent).toContain("Bu süzgeçlerle karar yok"));
    const clear = [...container.querySelectorAll("button")].filter((entry) => entry.textContent === "Süzgeçleri temizle").at(-1)!;
    await act(async () => clear.click());
    expect(location).toBe("/decision-center");
    expect(questions()).toEqual(["Soru a?", "Soru b?"]);
  });

  it("moves with J and K, asks before A answers, and sends it with Enter", async () => {
    await renderPage();
    key("j");
    const cards = [...container.querySelectorAll("article")];
    expect(cards[0]!.className).toContain("ring-2");
    expect(document.activeElement).toBe(cards[0]);
    key("j");
    expect(container.querySelectorAll("article")[1]!.className).toContain("ring-2");
    key("k");
    expect(container.querySelectorAll("article")[0]!.className).toContain("ring-2");

    key("a");
    expect(container.querySelector("[role='alert']")?.textContent).toContain("“Onayla” cevabı gönderilsin mi?");
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
    key("Escape");
    expect(container.querySelector("[role='alert']")).toBeNull();

    key("a");
    key("Enter");
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-a", "a"));
  });

  it("acts on the card the person clicked into, and Enter sends what the question says", async () => {
    await renderPage();
    const second = container.querySelectorAll("article")[1]!;
    // A click into the card's "Reddet" button: the shortcuts now act on this card, with no ring yet.
    const reject = [...second.querySelectorAll("button")].find((entry) => entry.textContent === "Reddet")!;
    act(() => reject.focus());
    expect(second.className).not.toContain("ring-2");
    key("a");
    const alert = second.querySelector("[role='alert']")!;
    expect(alert.textContent).toContain("“Onayla” cevabı gönderilsin mi?");
    expect(second.className).toContain("ring-2");
    // The question waits on "Evet, gönder", so Enter never presses the "Reddet" button behind it.
    expect(document.activeElement?.textContent).toBe("Evet, gönder");
    key("Enter");
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-b", "b"));
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
  });

  it("gives the focus back to the card when the question is cancelled", async () => {
    await renderPage();
    key("j");
    key("r");
    expect(container.querySelector("[role='alert']")?.textContent).toContain("“Reddet” cevabı gönderilsin mi?");
    key("Escape");
    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(document.activeElement).toBe(container.querySelectorAll("article")[0]);
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
  });

  it("opens the decision's page with Enter and the shortcut list with ?", async () => {
    await renderPage();
    key("?", { shiftKey: true });
    await waitFor(() => expect(document.querySelector("[role='dialog']")?.textContent).toContain("Klavye kısayolları"));
    // Shortcuts are off while the list is open.
    key("j");
    expect(container.querySelector("article")!.className).not.toContain("ring-2");
    key("Escape");
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeNull());
    // No card had the focus: it goes to the list's own button.
    await waitFor(() => expect(document.activeElement).toBe(buttonText("Kısayollar")));

    key("j");
    key("Enter");
    expect(location).toBe("/TES/decision-center/interaction/a");
  });

  it("gives the focus back to the card ? was pressed on when the shortcut list closes", async () => {
    await renderPage();
    key("j");
    const first = container.querySelectorAll("article")[0]!;
    expect(document.activeElement).toBe(first);
    key("?", { shiftKey: true });
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeTruthy());
    key("Escape");
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it("never answers with a held key, on the focused card or the one that takes its place", async () => {
    const answered: DecisionCenterResponse = {
      ...center,
      items: items.filter((item) => item.subjectId !== "a"),
      counts: { mine: 1, all: 2, byDepartment: { teknoloji: 1, pazarlama: 1 }, unrouted: 0 },
    };
    departmentsApi.decisionCenter.mockReset().mockResolvedValueOnce(center).mockResolvedValue(answered);
    await renderPage();
    key("j");
    keyDown("a");
    expect(container.querySelector("[role='alert']")?.textContent).toContain("“Onayla” cevabı gönderilsin mi?");
    // A held: the browser's repeats, marked or not, never send the answer.
    keyDown("a", { repeat: true });
    keyDown("a", { repeat: true });
    keyDown("a");
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
    expect(container.querySelector("[role='alert']")).toBeTruthy();

    // Let go and pressed again: sent once.
    keyUp("a");
    keyDown("a");
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledTimes(1));
    expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-a", "a");
    // The answered card leaves the list and the next card takes the focus.
    await waitFor(() => expect(questions()).toEqual(["Soru b?"]));
    await waitFor(() => expect(document.activeElement).toBe(container.querySelector("article")));

    // A is still held: it neither asks nor answers on that card, and a held Enter opens nothing.
    keyDown("a", { repeat: true });
    keyDown("a");
    keyDown("Enter", { repeat: true });
    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(location).toBe("/decision-center");
    expect(issuesApi.acceptInteraction).toHaveBeenCalledTimes(1);
  });

  it("refreshes the list every minute and keeps the card the keyboard is on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderPage();
      key("j");
      const focused = document.activeElement;
      expect(focused?.querySelector("h2")?.textContent).toBe("Soru a?");
      departmentsApi.decisionCenter.mockResolvedValue({
        ...center,
        items: [...items, decision("d", { urgency: "urgent" })],
        counts: { mine: 3, all: 4, byDepartment: { teknoloji: 3, pazarlama: 1 }, unrouted: 0 },
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await waitFor(() => expect(questions()).toContain("Soru d?"));
      expect(departmentsApi.decisionCenter).toHaveBeenCalledTimes(2);
      expect(document.activeElement?.querySelector("h2")?.textContent).toBe("Soru a?");
    } finally {
      vi.useRealTimers();
    }
  });

  // Fork (UI tour B5): "Verdiğim kararlar".
  it("shows the decisions the viewer gave on the history tab, without the card filters, keyboard or right column", async () => {
    const history: DecisionHistoryResponse = {
      companyId: "company-1",
      view: "history",
      days: 30,
      since: "2026-10-28T00:00:00.000Z",
      items: [
        {
          subjectKind: "interaction",
          subjectId: "given-1",
          kind: "request_confirmation",
          question: "Verilen karar?",
          outcome: "approved",
          // Far from today, so the row's date never reads "Bugün" (the right column's title).
          answeredAt: "2026-01-15T10:00:00.000Z",
          note: null,
          room: tech,
          category: "technical",
          task: { id: "task-1", identifier: "TES-9", title: "İş", status: "todo", assignee: null },
          roomLead: null,
          lastActivityAt: null,
          idleHours: 30,
          idle: true,
          waitReason: null,
          nextDecision: null,
          followUp: "idle",
        },
      ],
      summary: { openApproved: 1, idleOver24h: 1 },
      truncated: false,
    };
    departmentsApi.decisionHistory.mockReset().mockResolvedValue(history);
    await renderPage("/decision-center", { cards: true });
    await act(async () => buttonText("Verdiğim kararlar").click());
    expect(location).toBe("/decision-center?tab=history");
    await waitFor(() => expect(container.textContent).toContain("Verilen karar?"));
    expect(departmentsApi.decisionHistory).toHaveBeenCalledWith("company-1", 30);
    expect(buttonText("Verdiğim kararlar").getAttribute("aria-pressed")).toBe("true");
    // The tab counts of the card tabs stay; the cards, their filters, the keyboard list and the right column go.
    expect(buttonText("Bana gelenler").textContent).toContain("2");
    expect(container.querySelector("article")).toBeNull();
    expect(container.textContent).not.toContain("Bugün");
    expect([...container.querySelectorAll("button")].some((entry) => entry.textContent === "Kısayollar")).toBe(false);
    expect(container.textContent).toContain("Takipte");
    key("j");
    expect(container.querySelector(".ring-2")).toBeNull();

    // Another window, then back to the cards: the window leaves the address with the tab.
    const select = container.querySelector("select")!;
    await act(async () => {
      select.value = "7";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(location).toBe("/decision-center?tab=history&days=7");
    await waitFor(() => expect(departmentsApi.decisionHistory).toHaveBeenCalledWith("company-1", 7));
    await act(async () => buttonText("Bana gelenler").click());
    expect(location).toBe("/decision-center");
    await waitFor(() => expect(questions()).toEqual(["Soru a?", "Soru b?"]));
  });

  // Fork (UI tour A3): without rooms every decision goes to the owners; the list works under a one-line band.
  it("works without rooms: band, the cards, no room filter or room column", async () => {
    departmentsApi.list.mockResolvedValue({ ...departments, enabled: false, departments: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/decision-center"]}>
            <DecisionCenter />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await waitFor(() =>
      expect(container.textContent).toContain("Odalar kurulunca kararlar türüne göre doğru kişiye gider"),
    );
    expect(departmentsApi.decisionCenter).toHaveBeenCalled();
    expect(container.textContent).not.toContain("Odalar kurulmamış");
    expect(container.querySelector('[role="group"][aria-label="Süzgeçler"]')).toBeNull();
    expect(container.querySelector('aside[aria-label="Özet"]')).toBeNull();
    expect(container.textContent).toContain("Hepsi");
  });
});
