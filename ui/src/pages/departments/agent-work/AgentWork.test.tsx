// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentWorkResponse, DepartmentsResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { AgentWork } from "../AgentWork";
import { activeRun, chatLaneAgent, makeAgent, sampleFlowWaits, sampleResponse, TECH_ROOM } from "./testFixtures";
import { MINUTE_MS } from "./time";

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
        { id: "room-tech", key: "teknoloji", name: "Teknoloji", sortOrder: 10 },
        { id: "room-marketing", key: "pazarlama", name: "Pazarlama", sortOrder: 20 },
        // Stored after Pazarlama, but the owner's order puts Kreatif first.
        { id: "room-creative", key: "kreatif", name: "Kreatif stüdyo", sortOrder: 30 },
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

/** The header line, there once the work has loaded. */
const LOADED = "Şu an 3 çalışma sürüyor";

function row(name: string) {
  return container.querySelector<HTMLElement>(`li[aria-label="${name}"]`)!;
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
  it("shows every agent by room with its state, runs, queue, waits and blocked tasks", async () => {
    await renderPage();
    await eventually(() => expect(text()).toContain(LOADED));

    expect(mocks.overview).toHaveBeenCalledWith("company-a", { dayStart: expect.any(Date) });
    expect(mocks.setBreadcrumbs).toHaveBeenCalledWith([{ label: "Ajanların işleri" }]);
    expect(text()).toContain(
      "Şu an 3 çalışma sürüyor · 2 ajan çalışıyor · 1 çalışma yer bekliyor · 1 iş karar bekliyor · 1 ajan limit bekliyor",
    );

    // Fork (agent work UX §C1): every agent is shown, idle ones too, by room; agents without a room last.
    const sections = [...container.querySelectorAll<HTMLElement>("section[aria-labelledby^='agent-work-room-']")];
    expect(sections.map((section) => section.querySelector("h2")?.textContent)).toEqual([
      "Teknoloji4 ajan",
      "Pazarlama1 ajan",
      "Odası olmayanlar1 ajan",
    ]);
    expect([...sections[0]!.querySelectorAll("li[aria-label]")].map((item) => item.getAttribute("aria-label"))).toEqual([
      "AppReviewGuard",
      "BackendEngineer",
      "QA",
      "TabletEngineer",
    ]);
    expect(text()).toContain("Çalışıyor: 2");
    expect(text()).toContain("Boş: 2");
    const state = (name: string) => row(name).querySelector('[data-testid="agent-state-line"]')?.textContent;
    expect(state("BackendEngineer")).toBe("Çalışıyor2 çalışma sürüyor");
    expect(state("QA")).toBe("Çalışıyor1 çalışma sürüyor · 1 çalışma sırada");
    expect(state("AppReviewGuard")).toMatch(/^BekliyorLimit dolu · Açılış: /);
    expect(state("TabletEngineer")).toBe("Sırada6 iş sırada");
    expect(state("Metin Yazarı")).toMatch(/^BoşSon çalışma: /);
    expect(state("Deneme")).toBe("BoşHenüz çalışmadı· Duraklatıldı");

    const backend = row("BackendEngineer");
    expect(backend.textContent).toContain("2/2");
    expect(backend.textContent).toContain("dolu");
    expect(backend.textContent).toContain("Sırada 3");
    expect(backend.textContent).toContain("karardan sonra");
    expect(backend.textContent).toContain("Karar bekliyor · Ayşe · 4 sa");
    expect(backend.querySelector('a[href="/TES/issues/TST-1"]')).toBeTruthy();
    expect(backend.querySelector('a[href="/TES/agents/agent-backend/runs/run-be-1"]')).toBeTruthy();
    expect(backend.querySelectorAll('[data-pill="used"]')).toHaveLength(2);
    // A queued task's whole line opens the task.
    expect(backend.querySelector('ul[aria-label="Sıradaki işler"] a[href="/TES/issues/TST-3"]')?.textContent).toBe(
      "TST-3 Ülke A alan adı · karardan sonra",
    );
    // A run without a task names its kind once, with "no task" in the pill.
    const timerCard = backend.querySelector<HTMLElement>('article[aria-label="Zamanlı kontrol"]')!;
    expect(timerCard.textContent?.split("Zamanlı kontrol")).toHaveLength(2);
    expect(timerCard.textContent).toContain("Görevsiz çalışma");

    // Fork (agent work UX §C3): what each blocked task waits for, and the ones nobody explained.
    const blocked = backend.querySelector<HTMLElement>('section[aria-label="Engelli işler ve bekledikleri"]')!;
    expect(blocked.textContent).toContain("Engelli işler4 iş");
    expect(blocked.querySelector('[data-blocked-kind="task"]')?.textContent).toBe("· Başka işi bekleyen: 1");
    expect(blocked.querySelector('[data-blocked-kind="unblocked"]')?.textContent).toBe("· Engeli kalkan: 1");
    expect(blocked.querySelector('[data-blocked-kind="missing"]')?.textContent).toBe("· Nedeni yazılmamış: 1");
    const waitsForTask = blocked.querySelector<HTMLElement>('li[data-kind="task"]')!;
    expect(waitsForTask.textContent).toContain("TST-12 Ödeme ekranı düzeltmesi");
    expect(waitsForTask.textContent).toContain("Başka bir işi bekliyor");
    expect(waitsForTask.querySelector('a[href="/TES/issues/TST-90"]')?.textContent).toBe("↳ TST-90 · QA · Yapılıyor");
    expect(blocked.querySelector('li[data-kind="missing"]')?.textContent).toContain("Neden yazılmamış");
    expect(blocked.textContent).toContain("Görme iznin olmayan 1 engelli iş daha var.");
    // Its blocker finished: it waits for its turn, not for nothing; the finished blocker opens itself.
    const unblocked = blocked.querySelector<HTMLElement>('li[data-kind="unblocked"]')!;
    expect(unblocked.textContent).toContain("Engeli kalktı, sırasını bekliyor");
    expect(unblocked.textContent).not.toContain("Neden yazılmamış");
    expect(unblocked.querySelector('a[href="/TES/issues/TST-15"]')?.textContent).toBe("↳ TST-15 · QA · Bitti");

    const qa = row("QA");
    expect(qa.textContent).toContain("1/2");
    const privateCard = qa.querySelector<HTMLElement>('article[aria-label="Özel görev"]')!;
    expect(privateCard.textContent?.split("Özel görev")).toHaveLength(2);
    // A queued run takes no place, so no free-slot card is offered next to it.
    expect(qa.textContent).not.toContain("Boş yer");
    // Fork (agent work UX §C2): the queued run says why the agent woke and its place in line.
    const queue = qa.querySelector<HTMLElement>('section[aria-label="Sıradaki çalışmalar ve neden uyandığı"]')!;
    expect(queue.textContent).toContain("Sıradaki çalışmalar1 çalışma");
    expect(queue.textContent).not.toContain("Yerlerin hepsi dolu");
    expect(queue.querySelector("li")?.textContent).toMatch(/^1\. sıradaTST-4 Yedek TCP testiTST-16 bitti, devam ediyor · /);

    // The limit is said once, on the state line.
    expect(row("AppReviewGuard").textContent).not.toContain("Limit bekliyor");
    expect(row("TabletEngineer").textContent).toContain("Sırada 6");
    // Fork (agent work UX §C4): the tasks not started yet.
    expect(row("TabletEngineer").querySelector('[data-testid="agent-not-started"]')?.textContent).toBe(
      "29 iş bekliyor, henüz başlatılmadı",
    );
    expect(row("Metin Yazarı").querySelector('[data-testid="agent-not-started"]')).toBeNull();

    const rail = container.querySelector<HTMLElement>('section[aria-labelledby="agent-work-rail"]')!;
    expect(rail.querySelector('[data-rail="decisions"]')?.textContent).toContain("1 iş");
    expect(rail.querySelector('[data-rail="decisions"]')?.textContent).toContain("TST-3");
    expect(rail.querySelector('[data-rail="decisions"]')?.textContent).toContain("En eskisi: 4 sa · TST-3");
    expect(rail.querySelector('[data-rail="queue"]')?.textContent).toContain("13 iş");
    expect(rail.querySelector('[data-rail="queue"]')?.textContent).toContain("TabletEngineer 6, BackendEngineer 3");
    expect(rail.querySelector('[data-rail="limits"]')?.textContent).toContain("AppReviewGuard");
    expect(rail.querySelector('[data-rail="done"]')?.textContent).toContain("2 iş");
  });

  // Fork (agent work UX §C2): the owner's example, "PM'in 2 yeri dolu, bu 5. sırada".
  it("numbers a long queue, says every place is taken, and opens the rest on request", async () => {
    const now = Date.now();
    const ago = (ms: number) => new Date(now - ms).toISOString();
    const pm = makeAgent({
      id: "agent-pm2",
      name: "Proje Yöneticisi",
      role: "pm",
      status: "running",
      room: TECH_ROOM,
      roomLead: true,
      maxConcurrentRuns: 2,
      state: "running",
      stateReason: "running",
      activeRuns: [
        activeRun({ id: "pm-r1", status: "running", createdAt: ago(30 * MINUTE_MS), startedAt: ago(30 * MINUTE_MS) }),
        activeRun({ id: "pm-r2", status: "running", createdAt: ago(20 * MINUTE_MS), startedAt: ago(20 * MINUTE_MS) }),
        ...[1, 2, 3, 4, 5, 6].map((position) =>
          activeRun({
            id: `pm-q${position}`,
            status: "queued",
            issue: { id: `issue-q${position}`, identifier: `TST-10${position}`, title: `Sıradaki iş ${position}` },
            createdAt: ago((60 - position) * MINUTE_MS),
            queuePosition: position,
            wake:
              position === 5
                ? { code: "commented", issue: null, issueStatus: null, actor: { kind: "user", name: "Ayşe" } }
                : { code: "assigned", issue: null, issueStatus: null, actor: null },
          }),
        ),
      ],
    });
    data = { ...data, agents: [...data.agents, pm] };
    await renderPage();
    await eventually(() => expect(row("Proje Yöneticisi")).toBeTruthy());
    const pmRow = row("Proje Yöneticisi");
    // The room's lead comes first in its room, with a badge.
    expect(container.querySelector("section[aria-labelledby='agent-work-room-room-tech'] li[aria-label]")?.getAttribute("aria-label")).toBe(
      "Proje Yöneticisi",
    );
    expect(pmRow.textContent).toContain("Lider");
    const queue = pmRow.querySelector<HTMLElement>('section[aria-label="Sıradaki çalışmalar ve neden uyandığı"]')!;
    expect(queue.querySelector("p")?.textContent).toBe("Sıradaki çalışmalar6 çalışma· Yerlerin hepsi dolu (2/2)");
    const items = () => [...queue.querySelectorAll("li")].map((item) => item.textContent ?? "");
    expect(items()).toHaveLength(5);
    expect(items()[4]).toMatch(/^5\. sıradaTST-105 Sıradaki iş 5Ayşe yorum yazdı · /);
    const toggle = button("Tümünü göster (6)")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await click(toggle);
    expect(items()).toHaveLength(6);
    expect(items()[5]).toMatch(/^6\. sıradaTST-106 Sıradaki iş 6Yeni görev atandı · /);
    expect(button("Daha az göster")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("switches to the timeline, where one agent's overlapping runs take extra rows", async () => {
    // The server lists 3 of the backend's 8 next tasks; the other 5 are counted on its lane.
    data.agents.find((agent) => agent.id === "agent-backend")!.planTotal = 8;
    // The paused agent has a task to do, so its lane says why it gets no plan.
    data.agents.find((agent) => agent.id === "agent-paused")!.plan = [
      { kind: "task", runId: null, issue: { id: "issue-31", identifier: "TST-31", title: "Fiyat satırları" }, restricted: false, queuePosition: null, lane: "normal", priority: "medium" },
    ];
    await renderPage();
    await eventually(() => expect(text()).toContain(LOADED));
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

    // Fork (agent work UX §C1): every agent has a lane, in the room order of the agents view, under its room.
    expect([...lanes.querySelectorAll("li[aria-label]")].map((lane) => lane.getAttribute("aria-label"))).toEqual([
      "AppReviewGuard",
      "BackendEngineer",
      "QA",
      "TabletEngineer",
      "Metin Yazarı",
      "Deneme",
    ]);
    expect([...lanes.querySelectorAll("li[data-room-header]")].map((header) => header.textContent)).toEqual([
      "Teknoloji",
      "Pazarlama",
      "Odası olmayanlar",
    ]);
    // Fork (agent work UX §D): the next work right of the now line, each one marked as an estimate.
    const planned = [...backend.querySelectorAll<HTMLElement>("[data-plan-row]")];
    expect(planned.map((bar) => bar.getAttribute("aria-label")?.split(" · tahmini")[0]).sort()).toEqual([
      "Sıradaki: TST-10 · Sunucu sürümü",
      "Sıradaki: TST-3 · Ülke A alan adı",
      "Sıradaki: TST-9 · Veri silme planı",
    ]);
    expect(planned.every((bar) => bar.getAttribute("aria-label")?.includes("tahmini"))).toBe(true);
    expect(backend.querySelector('[data-plan-row][href="/TES/issues/TST-3"]')).toBeTruthy();
    // Each planned bar starts at or after now.
    const nowLine = backend.querySelector<HTMLElement>("span.bg-destructive")!;
    expect(planned.every((bar) => Number.parseFloat(bar.style.left) >= Number.parseFloat(nowLine.style.left) - 0.01)).toBe(true);
    expect(backend.textContent).toContain("çalışma: 38 dk (tahmini)");
    // The note never starts on the now line: here the axis ends soon after now, so it ends at the line, like the pill.
    const note = lanes.querySelector<HTMLElement>('li[aria-label="Deneme"] [data-plan-note]')!;
    expect(note.textContent).toBe("Ajan çalışamıyor; plan yok");
    expect(container.querySelector<HTMLElement>("[data-now-pill]")?.dataset.nowPill).toBe("before");
    expect(Number.parseFloat(note.style.paddingRight)).toBeCloseTo(100 - Number.parseFloat(nowLine.style.left) + 0.5, 3);
    // Next work the server did not list is never dropped silently.
    expect(backend.querySelector("[data-plan-more]")?.textContent).toBe("+5 iş daha (tahmini)");
    expect(lanes.querySelector('li[aria-label="QA"] [data-plan-more]')).toBeNull();
    expect(lanes.querySelector('li[aria-label="QA"] [data-plan-row]')?.getAttribute("href")).toBe("/TES/issues/TST-4");
    expect(text()).toContain("Sıradaki iş (tahmini)");
    expect(text()).toContain("Süreler tahminidir.");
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
    await eventually(() => expect(text()).toContain(LOADED));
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
    await eventually(() => expect(text()).toContain(LOADED));

    const select = container.querySelector<HTMLSelectElement>("#agent-work-room")!;
    // The owner's room order, like the groups below: Kreatif before Pazarlama.
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Tümü",
      "Teknoloji",
      "Kreatif stüdyo",
      "Pazarlama",
      "Odası olmayanlar",
    ]);
    await act(async () => {
      select.value = "pazarlama";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('li[aria-label="BackendEngineer"]')).toBeNull();
    // The idle agent of the room is shown with its state, not folded away.
    expect(row("Metin Yazarı").querySelector('[data-testid="agent-state-line"]')?.textContent).toMatch(/^Boş/);

    await click(button("Akış"));
    const column = (key: string) => container.querySelector<HTMLElement>(`section[aria-labelledby="agent-work-flow-${key}"]`)!;
    expect(column("queued").textContent).toContain("Sırada");
    expect(column("queued").textContent).toContain("13");
    expect(column("queued").textContent).toContain("ve 9 tane daha");
    expect(column("queued").textContent).toContain("Atanmamış");
    // The task whose run waits for a free slot is queued, and says so.
    expect(column("queued").querySelector('a[href="/TES/issues/TST-4"]')?.textContent).toContain("Yer bekliyor");
    expect(column("running").querySelector('a[href="/TES/issues/TST-4"]')).toBeNull();
    // The run without a task is listed and opens the run; only the private task stays hidden.
    expect(column("running").textContent).toContain("3");
    const timerChip = column("running").querySelector<HTMLElement>('a[href="/TES/agents/agent-backend/runs/run-be-2"]');
    expect(timerChip?.textContent).toContain("Zamanlı kontrol");
    expect(timerChip?.textContent).toContain("BackendEngineer · 20 dk · Görevsiz çalışma");
    expect(column("running").textContent).toContain("ve 1 tane daha");
    expect(column("inReview").textContent).toContain("TST-5");
    expect(column("waitingDecision").textContent).toContain("Karar: Ayşe");
    expect(column("doneToday").textContent).toContain("Ali");
    // The flow covers the whole company, so the room filter is hidden there.
    expect(container.querySelector("#agent-work-room")).toBeNull();
  });

  // Fork (flow-waits): plan §7.12.
  it("adds the rooms' unassigned and coordinator-held work to the rail, with a link to each room", async () => {
    await renderPage();
    await eventually(() => expect(text()).toContain(LOADED));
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
    expect(unassigned.textContent).toContain("En eskisi: 4 gün · TST-31");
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
    expect(coordinator.textContent).toContain("En eskisi: 2 gün · TST-32");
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

  // Fork (UI tour A3): the page works without rooms too, under a one-line band and without the room filter.
  it("works without rooms: band and no room filter", async () => {
    mocks.departments.mockResolvedValue(departments(false));
    await renderPage();
    await eventually(() => expect(text()).toContain("Odalar kurulunca kararlar türüne göre doğru kişiye gider"));
    await eventually(() => expect(mocks.overview).toHaveBeenCalled());
    expect(text()).not.toContain("Odalar kurulmamış");
    expect(container.querySelector("#agent-work-room")).toBeNull();
    // Every agent in one list: no room headings, no "Odası olmayanlar" group.
    await eventually(() => expect(container.querySelector('ul[aria-label="Bütün ajanlar"]')).not.toBeNull());
    expect(container.querySelector('section[aria-labelledby^="agent-work-room-"]')).toBeNull();
    expect(text()).not.toContain("Odası olmayanlar");
    // The timeline has no room rows either.
    await click(button("Bugünün çizelgesi"));
    await eventually(() => expect(button("Bugünün çizelgesi")?.getAttribute("aria-pressed")).toBe("true"));
    expect(container.querySelector("[data-room-header]")).toBeNull();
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
    // The running runs are cards; the chat turn in line is in the queue, marked as a chat.
    const badges = [...pm.querySelectorAll("article")].map((card) => card.textContent?.includes("Sohbet") ?? false);
    expect(badges).toEqual([false, true]);
    expect(pm.querySelector('section[aria-label="Sıradaki çalışmalar ve neden uyandığı"] li')?.textContent).toContain("Sohbette yeni mesaj var");
    expect(pm.querySelector('section[aria-label="Sıradaki çalışmalar ve neden uyandığı"] li')?.textContent).toContain("· Sohbet");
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
      await eventually(() => expect(text()).toContain("3 runs going now"));
      expect(text()).toContain(
        "3 runs going now · 2 agents working · 1 run waiting for a slot · 1 task waiting for a decision · 1 agent waiting for a limit",
      );
      expect(text()).toContain("Waiting for a decision · Ayşe · 4 h");
      expect(text()).toContain("1 slot free");
      expect(text()).toContain("Without a room");
      expect(row("QA").querySelector('[data-testid="agent-state-line"]')?.textContent).toBe("Working1 run going · 1 run in line");
      expect(row("QA").textContent).toContain("TST-16 is done, picking up again");
      expect(row("TabletEngineer").textContent).toContain("29 tasks waiting, not started yet");
      expect(mocks.setBreadcrumbs).toHaveBeenCalledWith([{ label: "Agent work" }]);
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
