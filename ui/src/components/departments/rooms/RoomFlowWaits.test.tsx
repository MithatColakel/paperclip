// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DepartmentFlowWaits, FlowWaitTask } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { RoomFlowWaits } from "./RoomFlowWaits";

const mocks = vi.hoisted(() => ({ flowWaits: vi.fn() }));

vi.mock("../../../api/rooms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/rooms")>()),
  roomsApi: { flowWaits: mocks.flowWaits },
}));
vi.mock("../../../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: [],
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function task(id: string, identifier: string | null, title: string, sinceMsAgo: number, fields: Partial<FlowWaitTask> = {}): FlowWaitTask {
  return {
    id,
    identifier,
    title,
    status: "todo",
    priority: "medium",
    since: new Date(Date.now() - sinceMsAgo).toISOString(),
    sinceBasis: "created",
    roadmapItem: null,
    ...fields,
  };
}

function waits(fields: Partial<DepartmentFlowWaits> = {}): DepartmentFlowWaits {
  return {
    departmentId: "room-tech",
    generatedAt: new Date().toISOString(),
    unassigned: { count: 0, oldestSince: null, top: [] },
    coordinator: { count: 0, oldestSince: null, top: [], agent: { id: "agent-lead", name: "Uygulama Yöneticisi" } },
    ...fields,
  };
}

const busy = () =>
  waits({
    unassigned: {
      count: 3,
      oldestSince: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      top: [
        task("issue-12", "TES-12", "Panel F3 sayfası", 4 * DAY_MS),
        task("issue-13", null, "Panel F4 sayfası", DAY_MS, {
          status: "backlog",
          sinceBasis: "assignee_changed",
          roadmapItem: { id: "r-1", kind: "release", title: "Panel 2.0" },
        }),
      ],
    },
    coordinator: {
      count: 1,
      oldestSince: new Date(Date.now() - 3 * DAY_MS).toISOString(),
      top: [
        task("issue-20", "TES-20", "Panel tablosu", 3 * DAY_MS, {
          roadmapItem: { id: "r-1", kind: "release", title: "Panel 2.0" },
        }),
      ],
      agent: { id: "agent-lead", name: "Uygulama Yöneticisi" },
    },
  });

describe("RoomFlowWaits", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    mocks.flowWaits.mockReset();
    await i18n.changeLanguage("tr");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  async function render() {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/rooms/teknoloji"]}>
          <QueryClientProvider client={client}>
            <Routes>
              <Route path="/:companyPrefix/rooms/:roomKey" element={<RoomFlowWaits departmentId="room-tech" />} />
            </Routes>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(mocks.flowWaits).toHaveBeenCalledWith("room-tech"));
    });
    // Let the answer settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const card = () => container.querySelector<HTMLElement>('section[aria-labelledby="room-waits-title"]');

  it("names the room's unassigned tasks and the coordinator's build work in plain sentences", async () => {
    mocks.flowWaits.mockResolvedValue(busy());
    await render();
    await act(async () => {
      await vi.waitFor(() => expect(card()).not.toBeNull());
    });
    const text = card()!.textContent ?? "";
    expect(card()!.querySelector("h2")?.textContent).toBe("Bekleyen işler");
    expect(text).toContain("Onaylanan iş doğrudan yapacak ajana gider; koordinatör sonucu yayından önce onaylar.");
    expect(text).toContain("Sahipsiz işler");
    expect(text).toContain("3 iş kimseye atanmamış · en eskisi 4 gün");
    // One more task than the card names: a button names them all.
    expect(text).toContain("Hepsini göster (3)");
    expect(text).toContain("Koordinatörde bekleyen işler");
    expect(text).toContain("1 yapım işi 24 saatten uzun süredir koordinatörde bekliyor · en eskisi 3 gün");
    expect(text).toContain("Koordinatör: Uygulama Yöneticisi");
    // The footnote says what counts (release and campaign tasks too, only not-started ones) and how age is measured.
    expect(text).toContain(
      "Odanın ürünlerindeki ya da açık sürüm ve kampanyalarına bağlı, henüz başlamamış (Başlatılmadı ya da Yapılacak) işler sayılır;",
    );
    expect(text).toContain("koordinatör listesinde koordinatörün açık bir sürüme ya da kampanyaya bağlı işleri sayılır.");
    expect(text).toContain("Süre, işin açıldığı ya da son kez el değiştirdiği andan sayılır");
    // A not-started task is not "Bekliyor" (blocked) in this app: the line says how long it has waited.
    expect(text).not.toContain("Bekliyor:");

    const unassigned = card()!.querySelector('ul[aria-labelledby="room-waits-unassigned"]')!;
    const links = [...unassigned.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/TES/issues/TES-12", "/TES/issues/issue-13"]);
    expect(links[0]!.textContent).toContain("Panel F3 sayfası");
    expect(links[0]!.textContent).toContain("Bekleme süresi: 4 gün");
    expect(links[1]!.textContent).toContain("Bekleme süresi: 1 gün · Sürüm: Panel 2.0 · Durum: Başlatılmadı");
    const coordinator = card()!.querySelector('ul[aria-labelledby="room-waits-coordinator"]')!;
    expect(coordinator.querySelector('a[href="/TES/issues/TES-20"]')?.textContent).toContain("Sürüm: Panel 2.0");
  });

  it("names every task of the lists after Show all, and then only counts what is beyond the limit", async () => {
    const full = busy();
    full.unassigned = {
      ...full.unassigned,
      top: [...full.unassigned.top, task("issue-14", "TES-14", "Panel F5 sayfası", 2 * HOUR_MS)],
    };
    mocks.flowWaits.mockImplementation(async (_id: string, limit?: number) => (limit ? full : busy()));
    await render();
    await act(async () => {
      await vi.waitFor(() => expect(card()).not.toBeNull());
    });
    const unassignedLinks = () =>
      [...card()!.querySelectorAll('ul[aria-labelledby="room-waits-unassigned"] a')].map((link) => link.textContent ?? "");
    expect(unassignedLinks()).toHaveLength(2);
    const showAll = [...card()!.querySelectorAll("button")].find((button) => button.textContent === "Hepsini göster (3)");
    expect(showAll).toBeTruthy();
    // The button says which list it belongs to.
    expect(showAll!.getAttribute("aria-describedby")).toBe("room-waits-unassigned");
    await act(async () => {
      showAll!.click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(mocks.flowWaits).toHaveBeenCalledWith("room-tech", 50));
    });
    await act(async () => {
      await vi.waitFor(() => expect(unassignedLinks()).toHaveLength(3));
    });
    expect(unassignedLinks()[2]).toContain("Panel F5 sayfası");
    expect(card()!.textContent).not.toContain("Hepsini göster");
    expect(card()!.textContent).not.toContain("iş daha");
  });

  it("stays quiet when nothing waits", async () => {
    mocks.flowWaits.mockResolvedValue(waits());
    await render();
    expect(card()).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("shows only the list that has tasks", async () => {
    const data = busy();
    mocks.flowWaits.mockResolvedValue({ ...data, unassigned: { count: 0, oldestSince: null, top: [] } });
    await render();
    await act(async () => {
      await vi.waitFor(() => expect(card()).not.toBeNull());
    });
    expect(card()!.textContent).not.toContain("Sahipsiz işler");
    expect(card()!.textContent).toContain("Koordinatörde bekleyen işler");
  });

  it("says so when the waits cannot be read, and offers a retry", async () => {
    mocks.flowWaits.mockRejectedValue(new Error("Sunucuya ulaşılamadı"));
    await render();
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    });
    expect(container.textContent).toContain("Bekleyen işler yüklenemedi.");
    expect(container.textContent).toContain("Sunucuya ulaşılamadı");
    mocks.flowWaits.mockResolvedValue(busy());
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent === "Yeniden dene");
    expect(retry).toBeTruthy();
    await act(async () => {
      retry!.click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(card()).not.toBeNull());
    });
  });

  it("reads in English", async () => {
    await i18n.changeLanguage("en");
    mocks.flowWaits.mockResolvedValue(busy());
    await render();
    await act(async () => {
      await vi.waitFor(() => expect(card()).not.toBeNull());
    });
    const text = card()!.textContent ?? "";
    expect(card()!.querySelector("h2")?.textContent).toBe("Work waiting");
    expect(text).toContain("3 tasks have no assignee · oldest 4 d");
    expect(text).toContain("1 build task has waited with the coordinator for over 24 hours · oldest 3 d");
    expect(text).toContain("Coordinator: Uygulama Yöneticisi");
    expect(text).toContain("Show all (3)");
    expect(text).toContain("Wait time: 4 d");
    expect(text).toContain("Counts tasks not started yet (Not started or To do) in the room's products or linked to its open releases and campaigns;");
  });
});
