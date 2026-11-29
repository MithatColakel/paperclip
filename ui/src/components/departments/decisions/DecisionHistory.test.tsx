// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionHistoryItem, DecisionHistoryResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { DecisionHistory } from "./DecisionHistory";

const departmentsApi = vi.hoisted(() => ({ decisionHistory: vi.fn() }));

vi.mock("@/api/departments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/departments")>()),
  departmentsApi,
}));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
}));
// The chat button has its own tests (it hides itself when the viewer may not chat); here it shows whom it asks.
vi.mock("../chat/ChatWithAgentButton", () => ({
  ChatWithAgentButton: (props: { agent: { id: string; name: string }; label?: string }) => (
    <button type="button" data-testid="ask-lead">
      {props.label} {props.agent.name}
    </button>
  ),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tech = { id: "room-1", key: "teknoloji", name: "Teknoloji", color: null };

function row(id: string, overrides: Partial<DecisionHistoryItem> = {}): DecisionHistoryItem {
  return {
    subjectKind: "interaction",
    subjectId: id,
    kind: "request_confirmation",
    question: `Soru ${id}?`,
    outcome: "approved",
    answeredAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    note: null,
    room: tech,
    category: "technical",
    task: { id: `task-${id}`, identifier: `TES-${id}`, title: `Görev ${id}`, status: "in_progress", assignee: { kind: "agent", id: "agent-1", name: "Panel Ajanı" } },
    roomLead: { id: "lead-1", name: "Teknoloji Yöneticisi", roomName: "Teknoloji" },
    lastActivityAt: null,
    idleHours: 1,
    idle: false,
    waitReason: null,
    nextDecision: null,
    followUp: "started",
    ...overrides,
  };
}

const response = (items: DecisionHistoryItem[], summary = { openApproved: 0, idleOver24h: 0 }): DecisionHistoryResponse => ({
  companyId: "company-1",
  view: "history",
  days: 30,
  since: "2026-10-28T00:00:00.000Z",
  items,
  summary,
  truncated: false,
});

let container: HTMLDivElement;
let root: Root;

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

async function render(onDaysChange = vi.fn(), days = 30) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DecisionHistory companyId="company-1" days={days} onDaysChange={onDaysChange} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return onDaysChange;
}

function links(text: string) {
  return [...container.querySelectorAll("a")].filter((entry) => entry.textContent?.includes(text));
}

describe("DecisionHistory", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.decisionHistory.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("lists each decision with its outcome, room and what happened next, and follows up the idle work on top", async () => {
    departmentsApi.decisionHistory.mockResolvedValue(
      response(
        [
          row("1"),
          row("2", {
            outcome: "changes_requested",
            note: "Rengi koyu olsun.",
            followUp: "asked_again",
            nextDecision: { subjectKind: "interaction", subjectId: "next-1", question: "Koyu renk olsun mu?" },
          }),
          row("3", { followUp: "idle", idle: true, idleHours: 26, task: { id: "task-3", identifier: "TES-3", title: "Ayarlar", status: "todo", assignee: null } }),
          row("4", { subjectKind: "approval", kind: "hire_agent", question: null, task: null, roomLead: null, room: null, category: null, followUp: "no_task", idleHours: null }),
          row("5", {
            followUp: "waiting_decision",
            nextDecision: { subjectKind: "approval", subjectId: "older-1", question: "Eski soru hâlâ açık mı?" },
          }),
          row("6", { outcome: "rejected", followUp: "idle", idle: true, idleHours: 50 }),
        ],
        { openApproved: 2, idleOver24h: 1 },
      ),
    );
    await render();
    await waitFor(() => expect(container.textContent).toContain("Soru 1?"));
    expect(departmentsApi.decisionHistory).toHaveBeenCalledWith("company-1", 30);
    // The list and "Takipte" share one read when the tab shows the default window.
    expect(departmentsApi.decisionHistory).toHaveBeenCalledTimes(1);

    // "Takipte": approved work not finished, the idle one first, with the server's counts.
    const followUp = container.querySelector("section")!;
    expect(followUp.textContent).toContain("Takipte");
    expect(followUp.textContent).toContain("Açık iş: 2 · 24 saattir hareketsiz: 1");
    const followUpQuestions = [...followUp.querySelectorAll("li a:first-child")].map((entry) => entry.textContent);
    expect(followUpQuestions[0]).toBe("Soru 3?");

    const list = container.querySelector(`[aria-label="Verdiğim kararlar"]`)!;
    expect(list.textContent).toContain("Onaylandı");
    expect(list.textContent).toContain("Düzeltme istendi");
    expect(list.textContent).toContain("Notun: Rengi koyu olsun.");
    expect(list.textContent).toContain("Yeni karar bekliyor");
    expect(list.textContent).toContain("İş başladı");
    // Idle for over a day: "Hareket yok" with the hours.
    const idleChips = [...list.querySelectorAll(".status-chip")].filter((chip) => chip.textContent?.includes("Hareket yok"));
    expect(idleChips[0]?.textContent).toContain("26 sa");
    // After a plain no nothing has to happen: no hours, no warning.
    expect(idleChips[1]?.textContent).toBe("Hareket yok");
    expect(list.textContent).toContain("Karar bekliyor");
    expect(list.textContent).toContain("Görevi yok");
    expect(list.textContent).toContain("Yeni ajan işe alma isteği");
    expect(list.textContent).toContain("Görev: TES-1 · Görev 1 · Yapan: Panel Ajanı · Oda yöneticisi: Teknoloji Yöneticisi");
    // The question opens its page; the newer card opens its own.
    expect(links("Soru 1?")[0]?.getAttribute("href")).toBe("/TES/decision-center/interaction/1");
    expect(links("Yeni soru: Koyu renk olsun mu?")[0]?.getAttribute("href")).toBe("/TES/decision-center/interaction/next-1");
    // An older card the work waits on is named as waiting, not as a new question.
    expect(links("Bekleyen karar: Eski soru hâlâ açık mı?")[0]?.getAttribute("href")).toBe("/TES/decision-center/approval/older-1");
    // "Görevi aç" for each row with a task, and the room lead to ask; none for the hire.
    expect(list.querySelectorAll("a[href='/TES/issues/TES-1']").length).toBe(1);
    const askButtons = [...list.querySelectorAll("[data-testid='ask-lead']")].map((entry) => entry.textContent);
    expect(askButtons).toHaveLength(5);
    expect(askButtons[0]).toBe("Oda yöneticisine sor Teknoloji Yöneticisi");
  });

  // Fork (finance, decision 6 of the phase-2 integration).
  it("names the company owner on a finance decision that went to the owners, not 'Odaya yönlenmemiş'", async () => {
    departmentsApi.decisionHistory.mockResolvedValue(
      response([
        row("budget", { room: null, category: "budget", roomLead: null }),
        row("plain", { room: null, category: null, roomLead: null }),
      ]),
    );
    await render();
    await waitFor(() => expect(container.textContent).toContain("Soru budget?"));
    const items = [...container.querySelectorAll(`[aria-label="Verdiğim kararlar"] li`)].filter((entry) => entry.querySelector("time"));
    const budgetRow = items.find((entry) => entry.textContent?.includes("Soru budget?"));
    const plainRow = items.find((entry) => entry.textContent?.includes("Soru plain?"));
    expect(budgetRow?.textContent).toContain("Şirket sahibi");
    expect(budgetRow?.textContent).toContain("Bütçe ve para");
    expect(budgetRow?.textContent).not.toContain("Odaya yönlenmemiş");
    // A decision that was not routed keeps its word.
    expect(plainRow?.textContent).toContain("Odaya yönlenmemiş");
  });

  it("follows up the default 30 days whatever window the list shows", async () => {
    departmentsApi.decisionHistory.mockImplementation(async (_companyId: string, days: number) =>
      days === 7
        ? response([row("week")])
        : response([row("month", { followUp: "idle", idle: true, idleHours: 40 })], { openApproved: 1, idleOver24h: 1 }),
    );
    await render(vi.fn(), 7);
    await waitFor(() => expect(container.textContent).toContain("Soru week?"));
    expect(departmentsApi.decisionHistory).toHaveBeenCalledWith("company-1", 7);
    expect(departmentsApi.decisionHistory).toHaveBeenCalledWith("company-1", 30);
    const followUp = () => [...container.querySelectorAll("section")].find((entry) => entry.querySelector("h2")?.textContent === "Takipte");
    await waitFor(() => expect(followUp()?.textContent).toContain("Soru month?"));
    expect(followUp()?.textContent).toContain("Son 30 günde onayladığın");
    expect(followUp()?.textContent).toContain("Açık iş: 1 · 24 saattir hareketsiz: 1");
    const list = container.querySelector(`[aria-label="Verdiğim kararlar"]`)!;
    expect(list.textContent).toContain("Soru week?");
    expect(list.textContent).not.toContain("Soru month?");
  });

  it("changes the window from its select", async () => {
    departmentsApi.decisionHistory.mockResolvedValue(response([row("1")]));
    const onDaysChange = await render();
    await waitFor(() => expect(container.textContent).toContain("Soru 1?"));
    const select = container.querySelector("select")!;
    expect(select.value).toBe("30");
    expect([...select.options].map((option) => option.textContent)).toEqual(["Son 7 gün", "Son 30 gün", "Son 90 gün"]);
    await act(async () => {
      select.value = "7";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onDaysChange).toHaveBeenCalledWith(7);
  });

  it("says plainly when there is nothing yet, and shows a failure with a retry", async () => {
    departmentsApi.decisionHistory.mockResolvedValueOnce(response([]));
    await render();
    await waitFor(() => expect(container.textContent).toContain("Bu dönemde verdiğin karar yok"));
    expect(container.textContent).toContain("Onayladığın açık iş yok.");

    await act(async () => root.unmount());
    root = createRoot(container);
    departmentsApi.decisionHistory.mockRejectedValueOnce(new Error("Sunucu yanıt vermedi"));
    departmentsApi.decisionHistory.mockResolvedValueOnce(response([row("1")]));
    await render();
    await waitFor(() => expect(container.textContent).toContain("Verdiğin kararlar yüklenemedi."));
    expect(container.textContent).toContain("Sunucu yanıt vermedi");
    const retry = [...container.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Yeniden dene"))!;
    expect(retry).toBeTruthy();
    await act(async () => retry.click());
    await waitFor(() => expect(container.textContent).toContain("Soru 1?"));
  });
});
