// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentWorkResponse, DepartmentsResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { AgentWork } from "../AgentWork";
import { chatLaneAgent, sampleFlowWaits, sampleResponse } from "./testFixtures";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
  departments: vi.fn(),
  setBreadcrumbs: vi.fn(),
}));

vi.mock("../../../api/agentWork", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/agentWork")>()),
  agentWorkApi: { overview: mocks.overview },
}));
vi.mock("../../../api/departments", () => ({ departmentsApi: { list: mocks.departments } }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    companies: [{ id: "company-a", name: "Test Şirketi", issuePrefix: "TES" }],
    selectedCompanyId: "company-a",
    selectedCompany: { id: "company-a", name: "Test Şirketi", issuePrefix: "TES" },
  }),
}));

function departments(enabled: boolean): DepartmentsResponse {
  return {
    companyId: "company-a",
    enabled,
    departments: enabled
      ? [
        { id: "room-tech", key: "teknoloji", name: "Teknoloji" },
        { id: "room-marketing", key: "pazarlama", name: "Pazarlama" },
      ]
      : [],
    categoryRoutes: {},
  } as unknown as DepartmentsResponse;
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
let data: AgentWorkResponse;

async function renderPage() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/agent-work"]}>
          <AgentWork />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

async function eventually(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assertion();
  });
}

function text() {
  return container.textContent ?? "";
}

function button(label: string) {
  return [...container.querySelectorAll("button")].find((element) => element.textContent?.trim() === label);
}

async function click(element: Element | undefined | null) {
  expect(element).toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
}

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  data = sampleResponse(Date.now());
  mocks.overview.mockReset();
  mocks.departments.mockReset();
  mocks.setBreadcrumbs.mockReset();
  mocks.overview.mockImplementation(async () => data);
  mocks.departments.mockResolvedValue(departments(true));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  document.body.innerHTML = "";
});

describe("AgentWork page", () => {
  it("shows live counts and each working agent's runs, slots, queue and waits", async () => {
    await renderPage();
    await eventually(() => expect(text()).toContain("Çalışan ajanlar"));

    expect(mocks.overview).toHaveBeenCalledWith("company-a", { dayStart: expect.any(Date) });
    expect(mocks.setBreadcrumbs).toHaveBeenCalledWith([{ label: "Ajanların işleri" }]);
    expect(text()).toContain(
      "Şu an 3 çalışma sürüyor · 2 ajan çalışıyor · 1 çalışma yer bekliyor · 1 iş karar bekliyor · 1 ajan limit bekliyor",
    );

    // The section counts runs like the header: the queued run is not running yet.
    expect(text()).toContain("Ajan: 2 · Çalışma: 3 · Yer bekleyen: 1");

    const backend = container.querySelector<HTMLElement>('li[aria-label="BackendEngineer"]')!;
    expect(backend).toBeTruthy();
    expect(backend.textContent).toContain("2/2");
    expect(backend.textContent).toContain("dolu");
    expect(backend.textContent).toContain("Sırada 3");
    expect(backend.textContent).toContain("karardan sonra");
    expect(backend.textContent).toContain("Karar bekliyor · Mithat · 4 sa");
    expect(backend.querySelector('a[href="/TES/issues/VPN-1"]')).toBeTruthy();
    expect(backend.querySelector('a[href="/TES/agents/agent-backend/runs/run-be-1"]')).toBeTruthy();
    expect(backend.querySelectorAll('[data-pill="used"]')).toHaveLength(2);
    // A queued task's whole line opens the task.
    expect(backend.querySelector('a[href="/TES/issues/VPN-3"]')?.textContent).toBe("VPN-3 Somali alan adı · karardan sonra");
    // A run without a task names its kind once, with "no task" in the pill.
    const timerCard = backend.querySelector<HTMLElement>('article[aria-label="Zamanlı kontrol"]')!;
    expect(timerCard.textContent?.split("Zamanlı kontrol")).toHaveLength(2);
    expect(timerCard.textContent).toContain("Görevsiz çalışma");

    const qa = container.querySelector<HTMLElement>('li[aria-label="QA"]')!;
    expect(qa.textContent).toContain("Yer bekliyor");
    expect(qa.textContent).toContain("1/2");
    const privateCard = qa.querySelector<HTMLElement>('article[aria-label="Özel görev"]')!;
    expect(privateCard.textContent?.split("Özel görev")).toHaveLength(2);
    // A queued run takes no place, so no free-slot card is offered next to it.
    expect(qa.textContent).not.toContain("Boş yer");

    const waiting = container.querySelector<HTMLElement>('section[aria-labelledby="agent-work-waiting"]')!;
    expect(waiting.textContent).toContain("AppReviewGuard");
    expect(waiting.textContent).toContain("Limit bekliyor");
    expect(waiting.textContent).toContain("SecurefieldiOS");
    expect(waiting.textContent).toContain("Sırada 6");

    // Idle agents stay folded until asked for.
    const idleToggle = button("Boşta: 2 ajan · göster");
    expect(idleToggle?.getAttribute("aria-expanded")).toBe("false");
    expect(text()).not.toContain("Metin Yazarı");
    await click(idleToggle);
    expect(button("Boşta: 2 ajan · gizle")?.getAttribute("aria-expanded")).toBe("true");
    expect(text()).toContain("Metin Yazarı");
    expect(text()).toContain("Duraklatıldı");

    const rail = container.querySelector<HTMLElement>('section[aria-labelledby="agent-work-rail"]')!;
    expect(rail.querySelector('[data-rail="decisions"]')?.textContent).toContain("1 iş");
    expect(rail.querySelector('[data-rail="decisions"]')?.textContent).toContain("VPN-3");
    expect(rail.querySelector('[data-rail="decisions"]')?.textContent).toContain("En eskisi: 4 sa · VPN-3");
    expect(rail.querySelector('[data-rail="queue"]')?.textContent).toContain("13 iş");
    expect(rail.querySelector('[data-rail="queue"]')?.textContent).toContain("SecurefieldiOS 6, BackendEngineer 3");
    expect(rail.querySelector('[data-rail="limits"]')?.textContent).toContain("AppReviewGuard");
    expect(rail.querySelector('[data-rail="done"]')?.textContent).toContain("2 iş");
  });

  it("switches to the timeline, where one agent's overlapping runs take extra rows", async () => {
    await renderPage();
    await eventually(() => expect(text()).toContain("Çalışan ajanlar"));
    expect(button("Ajana göre")?.getAttribute("aria-pressed")).toBe("true");
    await click(button("Bugünün çizelgesi"));
    expect(button("Bugünün çizelgesi")?.getAttribute("aria-pressed")).toBe("true");

    const lanes = container.querySelector<HTMLElement>('ul[aria-label="Ajanların çalışmaları"]')!;
    const backend = lanes.querySelector<HTMLElement>('li[aria-label="BackendEngineer"]')!;
    // The finished run and the task run share a row; the timer run overlaps the task run.
    expect(backend.dataset.rows).toBe("2");
    expect(backend.querySelectorAll("a[data-row]")).toHaveLength(3);
    expect(backend.querySelector('a[href="/TES/agents/agent-backend/runs/run-be-2"]')?.getAttribute("data-row")).toBe("1");
    expect(lanes.querySelector<HTMLElement>('li[aria-label="QA"]')?.dataset.rows).toBe("1");
    const guard = lanes.querySelector<HTMLElement>('li[aria-label="AppReviewGuard"]')!;
    expect(guard.dataset.rows).toBe("0");
    expect(guard.textContent).toContain("Limit bekliyor");
    expect(text()).toContain("Birden çok satırı olanlar: BackendEngineer.");
  });

  it("draws short runs close together on separate rows, so no bar covers another", async () => {
    const now = Date.now();
    const writer = data.agents.find((agent) => agent.name === "Metin Yazarı")!;
    // Four one-minute runs, four minutes apart: none overlaps in time, but each bar is drawn wider than a minute.
    writer.timelineRuns = [0, 1, 2, 3].map((index) => {
      const start = now - 3 * 60 * 60_000 + index * 4 * 60_000;
      return {
        id: `run-short-${index}`,
        status: "succeeded",
        issue: null,
        restricted: false,
        invocationSource: "on_demand",
        startedAt: new Date(start).toISOString(),
        finishedAt: new Date(start + 60_000).toISOString(),
      };
    });
    await renderPage();
    await eventually(() => expect(text()).toContain("Çalışan ajanlar"));
    await click(button("Bugünün çizelgesi"));

    const lane = container.querySelector<HTMLElement>('ul[aria-label="Ajanların çalışmaları"] li[aria-label="Metin Yazarı"]')!;
    expect(Number(lane.dataset.rows)).toBeGreaterThan(1);
    const bars = [...lane.querySelectorAll<HTMLElement>("a[data-row]")];
    expect(bars).toHaveLength(4);
    const boxes = bars.map((bar) => ({
      row: bar.dataset.row,
      left: Number.parseFloat(bar.style.left),
      width: Number.parseFloat(bar.style.width),
    }));
    for (const [index, box] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) {
        if (other.row !== box.row) continue;
        const [first, second] = box.left <= other.left ? [box, other] : [other, box];
        expect(first.left + first.width).toBeLessThanOrEqual(second.left + 1e-6);
      }
    }
    // A narrow bar has no padding, so it is drawn exactly as wide as its box.
    expect(bars.every((bar) => bar.className.includes("px-0"))).toBe(true);
    expect(text()).toContain("Birden çok satırı olanlar: BackendEngineer, Metin Yazarı.");
  });

  it("shows the flow stages with real counts and filters agents by room", async () => {
    await renderPage();
    await eventually(() => expect(text()).toContain("Çalışan ajanlar"));

    const select = container.querySelector<HTMLSelectElement>("#agent-work-room")!;
    expect([...select.options].map((option) => option.textContent)).toEqual(["Tümü", "Teknoloji", "Pazarlama", "Odası olmayanlar"]);
    await act(async () => {
      select.value = "pazarlama";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('li[aria-label="BackendEngineer"]')).toBeNull();
    expect(text()).toContain("Şu an çalışan ajan yok.");
    expect(button("Boşta: 1 ajan · göster")).toBeTruthy();

    await click(button("Akış"));
    const column = (key: string) => container.querySelector<HTMLElement>(`section[aria-labelledby="agent-work-flow-${key}"]`)!;
    expect(column("queued").textContent).toContain("Sırada");
    expect(column("queued").textContent).toContain("13");
    expect(column("queued").textContent).toContain("ve 9 tane daha");
    expect(column("queued").textContent).toContain("Atanmamış");
    // The task whose run waits for a free slot is queued, and says so.
    expect(column("queued").querySelector('a[href="/TES/issues/VPN-4"]')?.textContent).toContain("Yer bekliyor");
    expect(column("running").querySelector('a[href="/TES/issues/VPN-4"]')).toBeNull();
    // The run without a task is listed and opens the run; only the private task stays hidden.
    expect(column("running").textContent).toContain("3");
    const timerChip = column("running").querySelector<HTMLElement>('a[href="/TES/agents/agent-backend/runs/run-be-2"]');
    expect(timerChip?.textContent).toContain("Zamanlı kontrol");
    expect(timerChip?.textContent).toContain("BackendEngineer · 20 dk · Görevsiz çalışma");
    expect(column("running").textContent).toContain("ve 1 tane daha");
    expect(column("inReview").textContent).toContain("VPN-5");
    expect(column("waitingDecision").textContent).toContain("Karar: Mithat");
    expect(column("doneToday").textContent).toContain("Berfu");
    // The flow covers the whole company, so the room filter is hidden there.
    expect(container.querySelector("#agent-work-room")).toBeNull();
  });

  // Fork (flow-waits): plan §7.12.
  it("adds the rooms' unassigned and coordinator-held work to the rail, with a link to each room", async () => {
    await renderPage();
    await eventually(() => expect(text()).toContain("Çalışan ajanlar"));
    const rail = () => container.querySelector<HTMLElement>('section[aria-labelledby="agent-work-rail"]')!;
    // Nothing waits: the rail stays as it was.
    expect(rail().querySelector('[data-rail="unassigned"]')).toBeNull();
    expect(rail().querySelector('[data-rail="coordinator"]')).toBeNull();

    act(() => root.unmount());
    client.clear();
    root = createRoot(container);
    data = { ...sampleResponse(Date.now()), flowWaits: sampleFlowWaits(Date.now()) };
    await renderPage();
    await eventually(() => expect(rail().querySelector('[data-rail="unassigned"]')).not.toBeNull());
    const unassigned = rail().querySelector<HTMLElement>('[data-rail="unassigned"]')!;
    expect(unassigned.textContent).toContain("Sahipsiz işler");
    expect(unassigned.textContent).toContain("3 iş");
    expect(unassigned.textContent).toContain("En eskisi: 4 gün · VPN-31");
    // Each row's room list has its own name, so a screen reader can tell the lists apart.
    const roomLinks = [...unassigned.querySelectorAll('ul[aria-label="Odalar: Sahipsiz işler"] a')];
    expect(roomLinks.map((link) => [link.getAttribute("href"), link.textContent])).toEqual([
      ["/TES/rooms/teknoloji", "Teknoloji: 2"],
      ["/TES/rooms/pazarlama", "Pazarlama: 1"],
    ]);
    const coordinator = rail().querySelector<HTMLElement>('[data-rail="coordinator"]')!;
    expect(coordinator.textContent).toContain("Koordinatörde bekleyen");
    expect(coordinator.textContent).toContain("1 iş");
    expect(coordinator.textContent).toContain("24 saatten uzun süredir ilerlemeyen yapım işleri");
    expect(coordinator.textContent).toContain("En eskisi: 2 gün · VPN-32");
    expect(
      coordinator.querySelector('ul[aria-label="Odalar: Koordinatörde bekleyen"] a[href="/TES/rooms/teknoloji"]')?.textContent,
    ).toBe("Teknoloji: 1");
    // The waits sit right after the decisions.
    expect([...rail().querySelectorAll("[data-rail]")].map((row) => row.getAttribute("data-rail"))).toEqual([
      "decisions",
      "unassigned",
      "coordinator",
      "queue",
      "review",
      "limits",
      "done",
    ]);
  });

  it("shows the not-set-up state when the company has no rooms", async () => {
    mocks.departments.mockResolvedValue(departments(false));
    await renderPage();
    await eventually(() => expect(text()).toContain("Odalar kurulmamış"));
    expect(text()).toContain("Ajanlar sayfasını aç");
    expect(mocks.overview).not.toHaveBeenCalled();
  });

  it("says so when the work cannot be loaded", async () => {
    mocks.overview.mockRejectedValue(new Error("sunucu yanıt vermedi"));
    await renderPage();
    await eventually(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("sunucu yanıt vermedi"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Ajanların işleri yüklenemedi.");
  });

  // Fork (chat lane, plan §7.13): a person's chat turn has its own place and badge.
  it("shows the chat slot apart from the normal places and marks chat turns", async () => {
    const pmAgent = chatLaneAgent(Date.now());
    // Its two running runs are on the timeline too.
    pmAgent.timelineRuns = pmAgent.activeRuns
      .filter((run) => run.status === "running")
      .map((run) => ({
        id: run.id,
        status: "running",
        issue: run.issue,
        restricted: run.restricted,
        invocationSource: run.invocationSource,
        startedAt: run.startedAt!,
        finishedAt: null,
      }));
    data = { ...data, agents: [...data.agents, pmAgent] };
    await renderPage();
    await eventually(() => expect(container.querySelector('li[aria-label="Project Manager"]')).toBeTruthy());
    const pm = container.querySelector<HTMLElement>('li[aria-label="Project Manager"]')!;
    // One normal place of one, plus the chat slot: never "2/1".
    expect(pm.querySelector('[data-testid="slot-pills"]')?.parentElement?.textContent).toContain("1/1");
    expect(pm.textContent).not.toContain("2/1");
    const chatMeter = pm.querySelector<HTMLElement>('[data-testid="chat-slot-meter"]')!;
    expect(chatMeter.textContent).toContain("Sohbet 1/1");
    expect(chatMeter.querySelectorAll('[data-pill="chat"]')).toHaveLength(1);
    const badges = [...pm.querySelectorAll("article")].map((card) => card.textContent?.includes("Sohbet") ?? false);
    expect(badges).toEqual([false, true, true]);
    // Agents without a chat lane keep a single meter.
    const backend = container.querySelector<HTMLElement>('li[aria-label="BackendEngineer"]')!;
    expect(backend.querySelector('[data-testid="chat-slot-meter"]')).toBeNull();

    // The timeline's line under the name splits the lanes the same way: never "2/1".
    await click(button("Bugünün çizelgesi"));
    const lanes = container.querySelector<HTMLElement>('ul[aria-label="Ajanların çalışmaları"]')!;
    const pmLane = lanes.querySelector<HTMLElement>('li[aria-label="Project Manager"]')!;
    expect(pmLane.textContent).toContain("1/1 aynı anda · Sohbet 1/1");
    expect(pmLane.textContent).not.toContain("2/1");
    expect(lanes.querySelector<HTMLElement>('li[aria-label="BackendEngineer"]')?.textContent).not.toContain("Sohbet");
  });

  it("speaks English when the viewer picked English", async () => {
    await i18n.changeLanguage("en");
    try {
      await renderPage();
      await eventually(() => expect(text()).toContain("Working agents"));
      expect(text()).toContain(
        "3 runs going now · 2 agents working · 1 run waiting for a slot · 1 task waiting for a decision · 1 agent waiting for a limit",
      );
      expect(text()).toContain("Waiting for a decision · Mithat · 4 h");
      expect(text()).toContain("1 slot free");
      expect(button("Idle: 2 agents · show")).toBeTruthy();
      expect(mocks.setBreadcrumbs).toHaveBeenCalledWith([{ label: "Agent work" }]);
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
