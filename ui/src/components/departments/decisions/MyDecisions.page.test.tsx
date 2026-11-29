// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyDecisionItem, MyDecisionsResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { MyDecisions } from "../../../pages/departments/MyDecisions";

/**
 * Fork (Kararlarım): every decision waiting for the person in every company,
 * on one page. Plain yes / no decisions are answered here, through the
 * decision's own company; the rest open in their company's Karar merkezi.
 */

const departmentsApi = vi.hoisted(() => ({
  myDecisions: vi.fn(),
  myDecisionCounts: vi.fn(),
  rejectDecision: vi.fn(),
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
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test şirketi" },
    companies: [
      { id: "company-1", issuePrefix: "TES", name: "Test şirketi", status: "active", logoUrl: null },
      { id: "company-2", issuePrefix: "IKI", name: "İkinci örnek", status: "active", logoUrl: null },
    ],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

function decision(id: string, overrides: Partial<MyDecisionItem> = {}): MyDecisionItem {
  return {
    companyId: "company-1",
    waitingTaskCount: 1,
    routeId: `route-${id}`,
    subjectKind: "interaction",
    subjectId: id,
    kind: "request_confirmation",
    status: "pending",
    issue: { id: `issue-${id}`, identifier: `TES-${id}`, title: "Görev" },
    title: null,
    summary: null,
    category: "technical",
    department: { id: "room-teknoloji", key: "teknoloji", name: "Teknoloji", color: null },
    card: { question: `Soru ${id}?`, what: "Ne", why: "Neden", ifYes: "Evet", ifNo: "Hayır" },
    urgency: "normal",
    deadlineAt: hoursFromNow(48),
    escalated: false,
    deciders: [],
    isMine: true,
    viewerCanAnswer: true,
    answeringAsOwner: false,
    media: [],
    createdByAgent: { id: "agent-1", name: "Ürün ajanı" },
    createdAt: hoursFromNow(-3),
    payload: {},
    ...overrides,
  };
}

const own: MyDecisionsResponse = {
  person: { userId: "me", name: "Ben", self: true },
  companies: [
    { companyId: "company-1", mine: 2, urgent: 0, oldestAt: hoursFromNow(-30) },
    { companyId: "company-2", mine: 1, urgent: 1, oldestAt: hoursFromNow(-2) },
  ],
  items: [
    decision("a", { createdAt: hoursFromNow(-30), waitingTaskCount: 2 }),
    decision("b", { kind: "ask_user_questions", card: { question: "Hangi ekran?", what: "Ne", why: "Neden", ifYes: "E", ifNo: "H" } }),
    decision("c", {
      companyId: "company-2",
      urgency: "urgent",
      deadlineAt: hoursFromNow(-1),
      createdAt: hoursFromNow(-2),
      issue: { id: "issue-c", identifier: "IKI-7", title: "Görev" },
    }),
  ],
  people: [{ userId: "user-b", name: "Berfu", count: 1 }],
};

const berfu: MyDecisionsResponse = {
  person: { userId: "user-b", name: "Berfu", self: false },
  companies: [{ companyId: "company-1", mine: 1, urgent: 0, oldestAt: hoursFromNow(-5) }],
  items: [decision("d", { viewerCanAnswer: false, createdAt: hoursFromNow(-5) })],
  people: [{ userId: "user-b", name: "Berfu", count: 1 }],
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

async function renderPage(entry = "/TES/my-decisions") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/my-decisions" element={<MyDecisions />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(departmentsApi.myDecisions).toHaveBeenCalled());
}

const companySections = () =>
  [...container.querySelectorAll<HTMLElement>("[data-my-decisions-company]")].map((section) => section.getAttribute("aria-label"));
const rowFor = (id: string) => container.querySelector<HTMLElement>(`[data-my-decision="interaction:${id}"]`);
const buttonIn = (scope: HTMLElement | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim().endsWith(text)) as HTMLButtonElement | undefined;

describe("Kararlarım page", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.myDecisions.mockReset().mockImplementation(async (person?: string | null) => (person === "user-b" ? berfu : own));
    departmentsApi.myDecisionCounts.mockReset().mockResolvedValue({ total: 3, companies: own.companies });
    departmentsApi.rejectDecision.mockReset().mockResolvedValue({});
    issuesApi.acceptInteraction.mockReset().mockResolvedValue({});
    approvalsApi.approve.mockReset();
    pushToast.mockReset();
    location = "";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("groups the decisions by company, the most pressing company first, with the summary", async () => {
    await renderPage();
    await waitFor(() => expect(companySections()).toEqual(["İkinci örnek", "Test şirketi"]));
    const tiles = (key: string) => container.querySelector(`[data-my-decisions-tile="${key}"]`)?.textContent ?? "";
    expect(tiles("waiting")).toContain("3");
    expect(tiles("waiting")).toContain("2 şirkette");
    expect(tiles("due")).toContain("1 kararın süresi geçti");
    expect(tiles("work")).toContain("4");
    // The company's own Karar merkezi is one click away.
    const centerLink = [...container.querySelectorAll("a")].find((anchor) => anchor.getAttribute("href") === "/IKI/decision-center");
    expect(centerLink?.textContent).toBe("Şirketin karar merkezini aç");
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Kararlarım" }]);
  });

  it("answers a plain yes here, through the decision's own company, and says where it was recorded", async () => {
    await renderPage();
    await waitFor(() => expect(rowFor("c")).not.toBeNull());
    expect(rowFor("c")?.textContent).toContain("Süresi geçti");
    expect(rowFor("a")?.textContent).toContain("2 iş bunu bekliyor");
    await act(async () => {
      buttonIn(rowFor("c"), "Onayla")!.click();
    });
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-c", "c"));
    await waitFor(() => expect(rowFor("c")?.querySelector('[role="status"]')?.textContent).toContain("İkinci örnek şirketine kaydedildi"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Onaylandı · İkinci örnek şirketine kaydedildi" }));
  });

  it("sends a plain no with Reddet", async () => {
    await renderPage();
    await waitFor(() => expect(rowFor("a")).not.toBeNull());
    await act(async () => {
      buttonIn(rowFor("a"), "Reddet")!.click();
    });
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-a", "a", { reason: null, changesRequested: false }),
    );
  });

  it("opens a decision with steps in its company's Karar merkezi instead of answering it here", async () => {
    await renderPage();
    await waitFor(() => expect(rowFor("b")).not.toBeNull());
    expect(buttonIn(rowFor("b"), "Onayla")).toBeUndefined();
    const open = [...(rowFor("b")?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent === "Aç");
    expect(open?.getAttribute("href")).toBe("/TES/decision-center/interaction/b");
    // The question opens its details, with the company the answer goes to.
    await act(async () => {
      buttonIn(rowFor("b"), "Hangi ekran?")!.click();
    });
    expect(rowFor("b")?.textContent).toContain("Cevabın Test şirketi şirketine kaydedilir.");
    expect(rowFor("b")?.textContent).toContain("Bu kararın adımları, maddeleri ya da notu var");
  });

  it("lists every company's decisions in one list by urgency, each with its company", async () => {
    await renderPage("/TES/my-decisions?view=urgency");
    await waitFor(() => expect(rowFor("a")).not.toBeNull());
    const order = [...container.querySelectorAll("[data-my-decision]")].map((row) => row.getAttribute("data-my-decision"));
    expect(order).toEqual(["interaction:c", "interaction:a", "interaction:b"]);
    expect(rowFor("c")?.textContent).toContain("İkinci örnek");
  });

  it("keeps one company with the company filter", async () => {
    await renderPage();
    await waitFor(() => expect(rowFor("a")).not.toBeNull());
    const chip = [...container.querySelectorAll("button")].find((button) => button.textContent === "İkinci örnek1");
    await act(async () => {
      chip!.click();
    });
    await waitFor(() => expect(location).toBe("/TES/my-decisions?company=company-2"));
    expect(rowFor("a")).toBeNull();
    expect(rowFor("c")).not.toBeNull();
  });

  it("shows an owner someone else's list read-only", async () => {
    await renderPage();
    await waitFor(() => expect(rowFor("a")).not.toBeNull());
    const person = [...container.querySelectorAll("button")].find((button) => button.textContent === "Berfu1");
    await act(async () => {
      person!.click();
    });
    await waitFor(() => expect(departmentsApi.myDecisions).toHaveBeenCalledWith("user-b"));
    await waitFor(() => expect(rowFor("d")).not.toBeNull());
    expect(location).toBe("/TES/my-decisions?for=user-b");
    expect(container.textContent).toContain("Berfu için bekleyenler · 1 karar");
    expect(buttonIn(rowFor("d"), "Onayla")).toBeUndefined();
    const open = [...(rowFor("d")?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent === "Kartı aç");
    expect(open?.getAttribute("href")).toBe("/TES/decision-center/interaction/d");
  });

  it("opens a decision with pictures or the agent's details in full instead of answering it unseen", async () => {
    const picture = { attachmentId: "att-1", url: "/api/attachments/att-1/content", contentType: "image/png", caption: null };
    departmentsApi.myDecisions.mockReset().mockResolvedValue({
      ...own,
      items: [
        decision("pic", { media: [picture] }),
        decision("details", { payload: { detailsMarkdown: "Üç adım kontrol edildi." } }),
        decision("plain"),
      ],
      people: [],
    });
    await renderPage();
    await waitFor(() => expect(rowFor("plain")).not.toBeNull());
    for (const id of ["pic", "details"]) {
      expect(buttonIn(rowFor(id), "Onayla")).toBeUndefined();
      const open = [...(rowFor(id)?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent === "Aç");
      expect(open?.getAttribute("href")).toBe(`/TES/decision-center/interaction/${id}`);
    }
    expect(buttonIn(rowFor("plain"), "Onayla")).toBeDefined();
  });

  it("keeps the agent's own button word in the answer it shows", async () => {
    departmentsApi.myDecisions.mockReset().mockResolvedValue({
      ...own,
      items: [decision("own", { companyId: "company-2", payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } })],
      people: [],
    });
    await renderPage();
    await waitFor(() => expect(rowFor("own")).not.toBeNull());
    expect(rowFor("own")?.querySelector('[data-testid="decision-button-meaning"]')).not.toBeNull();
    await act(async () => {
      buttonIn(rowFor("own"), "Submitted")!.click();
    });
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-own", "own"));
    await waitFor(() => expect(rowFor("own")?.querySelector('[role="status"]')?.textContent).toContain("Onaylandı · “Submitted”"));
    expect(pushToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Onaylandı · “Submitted” · İkinci örnek şirketine kaydedildi" }),
    );
  });

  it("leads back to one's own list when someone else's cannot be read", async () => {
    departmentsApi.myDecisions.mockReset().mockImplementation(async (person?: string | null) => {
      if (person) throw new Error("Person not found");
      return own;
    });
    await renderPage("/TES/my-decisions?for=user-gone");
    await waitFor(() => expect(container.textContent).toContain("Kararlar yüklenemedi."));
    const back = [...container.querySelectorAll("button")].find((button) => button.textContent === "Kendi listeme dön");
    await act(async () => {
      back!.click();
    });
    await waitFor(() => expect(location).toBe("/TES/my-decisions"));
    await waitFor(() => expect(rowFor("a")).not.toBeNull());
  });

  it("says all is done when nothing waits", async () => {
    departmentsApi.myDecisions.mockReset().mockResolvedValue({ ...own, items: [], people: [], companies: own.companies.map((entry) => ({ ...entry, mine: 0, urgent: 0, oldestAt: null })) });
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Hepsi tamam"));
    expect(container.textContent).toContain("Hiçbir şirkette bekleyen kararın yok.");
  });
});
