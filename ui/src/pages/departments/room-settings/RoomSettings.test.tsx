// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DECISION_CATEGORIES,
  DECISION_TIMING,
  DEPARTMENT_COLOR_PALETTE,
  describeDecisionRouting,
  type DepartmentArchiveBlockers,
  type DepartmentSettingsResponse,
  type DepartmentSummary,
  type DepartmentsResponse,
  type OrganizationSetupPreview,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { RoomSettings } from "../RoomSettings";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn() },
  rooms: {
    settings: vi.fn(),
    setupPreview: vi.fn(),
    applyPreset: vi.fn(),
    createRoom: vi.fn(),
    updateRoom: vi.fn(),
    setMembers: vi.fn(),
    setAgents: vi.fn(),
    setProjects: vi.fn(),
    setCategories: vi.fn(),
    reorder: vi.fn(),
    archiveBlockers: vi.fn(),
    archiveRoom: vi.fn(),
  },
  agents: { list: vi.fn() },
  projects: { list: vi.fn() },
  access: { listUserDirectory: vi.fn() },
  setBreadcrumbs: vi.fn(),
  pushToast: vi.fn(),
  location: { pathname: "", search: "" },
}));

vi.mock("../../../api/departments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/departments")>()),
  departmentsApi: mocks.departments,
}));
vi.mock("../../../api/roomSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/roomSettings")>()),
  roomSettingsApi: mocks.rooms,
}));
vi.mock("../../../api/agents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/agents")>()),
  agentsApi: mocks.agents,
}));
vi.mock("../../../api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/projects")>()),
  projectsApi: mocks.projects,
}));
vi.mock("../../../api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/access")>()),
  accessApi: mocks.access,
}));
vi.mock("../../../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: [],
  }),
}));
vi.mock("../../../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }),
}));
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.pushToast }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const OWNER = { userId: "user-owner", name: "Mithat" };
const agentSummary = (id: string, name: string) => ({ id, name, title: null, status: "idle" });

function room(overrides: Partial<DepartmentSummary> & Pick<DepartmentSummary, "id" | "key" | "name">): DepartmentSummary {
  return {
    companyId: "company-1",
    description: null,
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-26T09:00:00.000Z",
    updatedAt: "2026-11-26T09:00:00.000Z",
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

const management = room({
  id: "room-yonetim",
  key: "yonetim",
  name: "Yönetim ofisi",
  color: DEPARTMENT_COLOR_PALETTE[0].value,
  categories: ["budget", "legal_privacy", "access_security", "strategy"],
  members: [{ userId: OWNER.userId, name: OWNER.name, role: "decider" }],
});
const technology = room({
  id: "room-tech",
  key: "teknoloji",
  name: "Teknoloji",
  description: "Uygulamalar, sunucular, backend ve panel.",
  color: DEPARTMENT_COLOR_PALETTE[1].value,
  sortOrder: 10,
  leadAgentId: "agent-lead",
  leadAgent: agentSummary("agent-lead", "Uygulama Yöneticisi"),
  agents: [agentSummary("agent-lead", "Uygulama Yöneticisi"), agentSummary("agent-backend", "BackendEngineer")],
  projects: [{ id: "project-ios", name: "Securezone iOS" }],
  categories: ["technical"],
  members: [{ userId: OWNER.userId, name: OWNER.name, role: "decider" }],
  standingRules: [{ id: "rule-1", body: "Sunucu güncellemeleri gece yapılır.", createdByUserId: null, createdAt: "2026-11-26T09:00:00.000Z" }],
});
const marketing = room({
  id: "room-marketing",
  key: "pazarlama",
  name: "Pazarlama ve büyüme",
  color: DEPARTMENT_COLOR_PALETTE[2].value,
  sortOrder: 20,
  leadAgentId: "agent-growth",
  leadAgent: agentSummary("agent-growth", "Büyüme Analisti"),
  agents: [agentSummary("agent-growth", "Büyüme Analisti"), agentSummary("agent-writer", "Metin Yazarı")],
  categories: ["marketing", "pricing"],
});
const empty = room({ id: "room-empty", key: "deneme", name: "Deneme odası", sortOrder: 30 });

function roomsList(departments: DepartmentSummary[] = [management, technology, marketing]): DepartmentsResponse {
  const categoryRoutes: DepartmentsResponse["categoryRoutes"] = {};
  for (const entry of departments) for (const category of entry.categories) categoryRoutes[category] = entry.id;
  return { companyId: "company-1", enabled: departments.length > 0, departments, categoryRoutes };
}

const NOTHING_HELD: DepartmentArchiveBlockers = { categories: [], agents: [], projects: [], roadmapItems: [], openTasks: 0, pendingDecisions: 0 };

function settingsFor(
  list: DepartmentsResponse,
  canManage = true,
  extra: Partial<Pick<DepartmentSettingsResponse, "memberRoles" | "skippedRoomPeople" | "manageableRoomIds">> = {},
): DepartmentSettingsResponse {
  const byId = new Map(list.departments.map((entry) => [entry.id, entry]));
  return {
    companyId: "company-1",
    enabled: list.enabled,
    canManage,
    // Owners and admins may change every room; others none unless a test names the rooms they are Sorumlu of.
    manageableRoomIds: canManage ? list.departments.map((entry) => entry.id) : [],
    owners: [OWNER],
    routing: describeDecisionRouting({
      categoryRooms: Object.fromEntries(
        DECISION_CATEGORIES.map((category) => {
          const id = list.categoryRoutes[category];
          return [category, id ? byId.get(id) ?? null : null];
        }),
      ),
      owners: [OWNER],
    }),
    timing: DECISION_TIMING,
    archivedDepartments: [],
    // Company roles go to the people who manage rooms only.
    memberRoles: canManage
      ? [
        { userId: OWNER.userId, membershipRole: "owner" },
        { userId: "user-kero", membershipRole: "admin" },
      ]
      : [],
    skippedRoomPeople: [],
    ...extra,
  };
}

const preview: OrganizationSetupPreview = {
  companyId: "company-1",
  preset: "app_company",
  name: "Uygulama şirketi (4 oda)",
  rooms: [
    { key: "yonetim", name: "Yönetim ofisi", description: "Strateji ve bütçe.", color: DEPARTMENT_COLOR_PALETTE[0].value, categories: ["budget", "strategy"], state: "new", departmentId: null },
    { key: "teknoloji", name: "Teknoloji", description: "Uygulamalar ve sunucular.", color: DEPARTMENT_COLOR_PALETTE[1].value, categories: ["technical"], state: "new", departmentId: null },
  ],
  categoryMoves: [],
  routing: DECISION_CATEGORIES.map((category) => ({
    category,
    department: { id: null, key: category === "technical" ? "teknoloji" : "yonetim", name: category === "technical" ? "Teknoloji" : "Yönetim ofisi", color: null },
    deciders: [OWNER],
    decidedBy: "owners" as const,
  })),
  owners: [OWNER],
  timing: DECISION_TIMING,
};

const companyAgents = [
  { id: "agent-lead", name: "Uygulama Yöneticisi", status: "idle" },
  { id: "agent-backend", name: "BackendEngineer", status: "idle" },
  { id: "agent-growth", name: "Büyüme Analisti", status: "idle" },
  { id: "agent-writer", name: "Metin Yazarı", status: "idle" },
  { id: "agent-old", name: "Eski ajan", status: "terminated" },
];

let container: HTMLDivElement;
let root: Root;

function LocationProbe() {
  const location = useLocation();
  mocks.location.pathname = location.pathname;
  mocks.location.search = location.search;
  return null;
}

async function flush() {
  for (let index = 0; index < 8; index += 1) {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
  }
}

async function render(path = "/TES/company/settings/rooms") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <RoomSettings />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await flush();
}

function byLabel(label: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`element labelled "${label}" not found`);
  return found;
}

function button(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === text || item.getAttribute("aria-label") === text,
  );
  if (!found) throw new Error(`button "${text}" not found`);
  return found;
}

function hasButton(text: string) {
  return [...document.querySelectorAll("button")].some((item) => item.textContent?.trim() === text);
}

/** A row of a check list (agents, products, types) by the text of its label. */
function checkRow(label: string): HTMLLIElement {
  const found = [...document.querySelectorAll("li")].find(
    (item) => item.querySelector("label")?.querySelector("span")?.textContent?.trim() === label,
  );
  if (!found) throw new Error(`row "${label}" not found`);
  return found as HTMLLIElement;
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await flush();
}

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
}

async function typeInto(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  for (const group of [mocks.departments, mocks.rooms, mocks.agents, mocks.projects, mocks.access]) {
    for (const mock of Object.values(group)) mock.mockReset();
  }
  mocks.pushToast.mockReset();
  mocks.setBreadcrumbs.mockReset();
  const list = roomsList();
  mocks.departments.list.mockResolvedValue(list);
  mocks.rooms.settings.mockResolvedValue(settingsFor(list));
  mocks.rooms.setupPreview.mockResolvedValue(preview);
  mocks.agents.list.mockResolvedValue(companyAgents);
  mocks.projects.list.mockResolvedValue([
    { id: "project-ios", name: "Securezone iOS", archivedAt: null },
    { id: "project-site", name: "Web sitesi", archivedAt: null },
  ]);
  mocks.access.listUserDirectory.mockResolvedValue({
    users: [
      { principalId: OWNER.userId, status: "active", user: { id: OWNER.userId, email: "m@example.test", name: "Mithat", image: null } },
      { principalId: "user-kero", status: "active", user: { id: "user-kero", email: "k@example.test", name: "Kero", image: null } },
    ],
  });
  for (const mock of [mocks.rooms.updateRoom, mocks.rooms.setMembers, mocks.rooms.setAgents, mocks.rooms.setProjects]) {
    mock.mockResolvedValue({});
  }
  mocks.rooms.setCategories.mockResolvedValue(list);
  mocks.rooms.reorder.mockResolvedValue(list);
  mocks.rooms.archiveBlockers.mockResolvedValue(NOTHING_HELD);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = "";
});

describe("Settings › Odalar without rooms", () => {
  beforeEach(() => {
    const none = roomsList([]);
    mocks.departments.list.mockResolvedValue(none);
    mocks.rooms.settings.mockResolvedValue(settingsFor(none));
  });

  it("previews the ready-made rooms and who would decide, then sets them up after a confirmation", async () => {
    mocks.rooms.applyPreset.mockResolvedValue(roomsList());
    await render();

    expect(mocks.rooms.setupPreview).toHaveBeenCalledWith("company-1", "app_company");
    expect(mocks.setBreadcrumbs).toHaveBeenCalledWith([
      { label: "Ayarlar", href: "/company/settings" },
      { label: "Odalar" },
    ]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Bu şirkette henüz oda yok");
    expect(text).toContain("Uygulama şirketi (4 oda)");
    expect(text).toContain("Kararlar nereye gidecek?");
    expect(text).toContain("Sorumlu yok, şirket sahibi verir (Mithat)");
    expect(text).toContain("Normal karar: 24 saat içinde cevap beklenir; 48 saat cevapsız kalırsa şirket sahibine gider.");
    expect(mocks.rooms.applyPreset).not.toHaveBeenCalled();

    await click(button("Odaları kur"));
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("2 oda kurulsun mu?");
    expect(dialog.textContent).toContain("Kurulacak odalar: Yönetim ofisi, Teknoloji.");
    // Cancel on the left, the action on the right.
    const footerButtons = [...dialog.querySelectorAll("button")].map((item) => item.textContent?.trim());
    expect(footerButtons.indexOf("Vazgeç")).toBeLessThan(footerButtons.indexOf("Odaları kur"));
    await click(button("Odaları kur", dialog));
    expect(mocks.rooms.applyPreset).toHaveBeenCalledWith("company-1", "app_company");
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Odalar kuruldu.", tone: "success" }));
  });

  it("says what the first room switches on, before setting up or adding one", async () => {
    await render();
    expect(document.body.textContent).toContain(
      "Şimdilik kararları şirketin bütün üyeleri görür ve cevaplar; izleyiciler yalnız görür.",
    );
    const firstRoom = "kararlar türüne göre odalara gitmeye başlar ve ajanlar her kararı türü belli, kısa bir kartla sormak zorunda olur";
    await click(button("Odaları kur"));
    const confirm = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(confirm.textContent).toContain(firstRoom);
    await click(button("Vazgeç", confirm));
    expect(mocks.rooms.applyPreset).not.toHaveBeenCalled();

    await click(button("Ya da tek tek oda ekle"));
    const add = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(add.textContent).toContain("Bu, şirketin ilk odası olacak.");
    expect(add.textContent).toContain(firstRoom);
  });

  it("shows the preview read-only to people who may not set up rooms", async () => {
    mocks.rooms.settings.mockResolvedValue(settingsFor(roomsList([]), false));
    await render();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Odaları şirket sahibi ya da yöneticiler kurar.");
    expect(text).toContain("Odaları şirket sahibi ve yöneticiler kurar; her odanın sorumlusu kendi odasını değiştirir. Sen bu sayfayı yalnız görebilirsin.");
    expect(hasButton("Odaları kur")).toBe(false);
    expect(hasButton("Ya da tek tek oda ekle")).toBe(false);
  });
});

describe("Settings › Odalar with rooms", () => {
  it("lists the rooms in their order with who decides, the summary table and the fixed times", async () => {
    await render();
    const headings = [...document.querySelectorAll("ol h3")].map((item) => item.textContent);
    expect(headings).toEqual(["Yönetim ofisi", "Teknoloji", "Pazarlama ve büyüme"]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("3 oda · 4 ajan");
    // Pazarlama has nobody who decides: the owner does, said plainly.
    expect(text).toContain("Sorumlu yok: kararları şirket sahibi (Mithat) verir.");
    expect(text).toContain("Kim neye karar verir");
    const pricing = [...document.querySelectorAll("tbody tr")].find((row) => row.querySelector("th")?.textContent === "Fiyatlama")!;
    expect(pricing.textContent).toContain("Pazarlama ve büyüme");
    expect(pricing.textContent).toContain("Sorumlu yok, şirket sahibi verir (Mithat)");
    // The owner decides Teknoloji already: nobody new gets its decisions after 48 hours.
    const technical = [...document.querySelectorAll("tbody tr")].find((row) => row.querySelector("th")?.textContent === "Teknik")!;
    expect(technical.textContent).toContain("Zaten şirket sahibinde");
    expect(technical.textContent).not.toContain("48 saat sonra");
    expect(text).toContain("Acil karar: 2 saat içinde cevap beklenir; 4 saat cevapsız kalırsa şirket sahibine gider.");
    expect(byLabel("Düzenle: Teknoloji").getAttribute("href")).toBe("/TES/company/settings/rooms?room=room-tech");
    expect(text).toContain("Oda kuralları (1 açık)");
  });

  it("moves a room up and keeps the new order", async () => {
    mocks.rooms.reorder.mockImplementation(async (_companyId: string, ids: string[]) => {
      const byId = new Map(roomsList().departments.map((entry) => [entry.id, entry]));
      const saved = roomsList(ids.map((id) => byId.get(id)!));
      mocks.departments.list.mockResolvedValue(saved);
      return saved;
    });
    await render();
    expect((byLabel("Yukarı taşı: Yönetim ofisi") as HTMLButtonElement).disabled).toBe(true);
    await click(byLabel("Yukarı taşı: Teknoloji"));
    expect(mocks.rooms.reorder).toHaveBeenCalledWith("company-1", ["room-tech", "room-yonetim", "room-marketing"]);
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Odaların sırası kaydedildi." }));
    // The keyboard stays on the moved room: its up arrow is disabled at the top, so the down arrow.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Aşağı taşı: Teknoloji");
  });

  it("adds a room and opens its editor", async () => {
    mocks.rooms.createRoom.mockResolvedValue({ ...empty, id: "room-new", name: "Müşteri hizmetleri" });
    await render();
    await click(button("Oda ekle"));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(button("Odayı oluştur", dialog).disabled).toBe(true);
    await typeInto(dialog.querySelector("input") as HTMLInputElement, "Müşteri hizmetleri");
    await flush();
    const footer = [...dialog.querySelectorAll("button")].map((item) => item.textContent?.trim());
    expect(footer.indexOf("Vazgeç")).toBeLessThan(footer.indexOf("Odayı oluştur"));
    await click(button("Odayı oluştur", dialog));
    expect(mocks.rooms.createRoom).toHaveBeenCalledWith("company-1", {
      name: "Müşteri hizmetleri",
      description: null,
      // The first palette colour no room uses yet.
      color: DEPARTMENT_COLOR_PALETTE[3].value,
    });
    expect(mocks.location.search).toBe("?room=room-new");
  });

  it("flags people who do not count and says when a late decision reaches nobody new", async () => {
    const salih = { userId: "user-salih", name: "Salih" };
    const keroTech = { ...technology, members: [{ userId: "user-kero", name: "Kero", role: "decider" as const }] };
    const viewerMarketing = { ...marketing, members: [{ ...salih, role: "decider" as const }] };
    const list = roomsList([management, keroTech, viewerMarketing]);
    mocks.departments.list.mockResolvedValue(list);
    const byId = new Map(list.departments.map((entry) => [entry.id, entry]));
    const routing = describeDecisionRouting({
      categoryRooms: Object.fromEntries(
        DECISION_CATEGORIES.map((category) => {
          const entry = list.categoryRoutes[category] ? byId.get(list.categoryRoutes[category]!) : undefined;
          return [
            category,
            entry
              ? { ...entry, members: entry.members.map((member) => ({ ...member, skip: member.userId === salih.userId ? ("cannot_decide" as const) : null })) }
              : null,
          ];
        }),
      ),
      owners: [OWNER],
    });
    mocks.rooms.settings.mockResolvedValue({
      ...settingsFor(list, true, {
        skippedRoomPeople: [{ departmentId: viewerMarketing.id, ...salih, role: "decider", reason: "cannot_decide" }],
      }),
      routing,
    });
    await render();
    const row = (category: string) => [...document.querySelectorAll("tbody tr")].find((item) => item.querySelector("th")?.textContent === category)!;
    // A viewer named as a decider does not count: the owner decides, and the page says why.
    expect(row("Pazarlama").textContent).toContain("Sorumlu yok, şirket sahibi verir (Mithat)");
    expect(row("Pazarlama").textContent).toContain("Salih sayılmıyor: izleyici, karar veremez.");
    // Kero decides Teknoloji: after 48 hours the owner gets it too. The owner decides Yönetim already.
    expect(row("Teknik").textContent).toContain("Kero");
    expect(row("Teknik").textContent).toContain("48 saat sonra şirket sahibine (Mithat)");
    expect(row("Bütçe ve para").textContent).toContain("Zaten şirket sahibinde");
    const marketingRow = [...document.querySelectorAll("ol > li")].find((item) => item.querySelector("h3")?.textContent === viewerMarketing.name)!;
    expect(marketingRow.textContent).toContain("Sorumlu yok: kararları şirket sahibi (Mithat) verir.");
    expect(marketingRow.textContent).toContain("Salih sayılmıyor: izleyici, karar veremez.");

    // Adding a room to a company that has rooms says nothing about a first room.
    await click(button("Oda ekle"));
    expect((document.querySelector('[role="dialog"]') as HTMLElement).textContent).not.toContain("ilk odası");
  });

  it("opens a room's editor at the top, with the keyboard on its heading", async () => {
    await render();
    await click(byLabel("Düzenle: Teknoloji"));
    expect(mocks.location.search).toBe("?room=room-tech");
    expect(document.activeElement?.tagName).toBe("H1");
    expect(document.activeElement?.textContent).toBe("Teknoloji");
  });

  it("is read-only for people who may not change rooms", async () => {
    mocks.rooms.settings.mockResolvedValue(settingsFor(roomsList(), false));
    await render();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Odaları şirket sahibi ve yöneticiler kurar; her odanın sorumlusu kendi odasını değiştirir. Sen bu sayfayı yalnız görebilirsin.");
    expect(hasButton("Oda ekle")).toBe(false);
    expect(document.querySelector('[aria-label="Yukarı taşı: Teknoloji"]')).toBeNull();
    expect(byLabel("Görüntüle: Teknoloji").textContent).toBe("Görüntüle");
  });

  it("lets a room's Responsible person open their own room to change it, and only that room", async () => {
    mocks.rooms.settings.mockResolvedValue(settingsFor(roomsList(), false, { manageableRoomIds: ["room-marketing"] }));
    await render();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Sorumlusu olduğun odaları değiştirebilirsin");
    expect(byLabel("Düzenle: Pazarlama ve büyüme").textContent).toBe("Düzenle");
    expect(byLabel("Görüntüle: Teknoloji").textContent).toBe("Görüntüle");
    // Order and new rooms stay with owners and admins.
    expect(hasButton("Oda ekle")).toBe(false);
    expect(document.querySelector('[aria-label="Yukarı taşı: Pazarlama ve büyüme"]')).toBeNull();
  });
});

describe("the room editor", () => {
  it("moves a decision type in, makes a new lead work in the room and saves only what changed", async () => {
    await render("/TES/company/settings/rooms?room=room-tech");
    expect(mocks.setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Ayarlar", href: "/company/settings" },
      { label: "Odalar", href: "/company/settings/rooms" },
      { label: "Teknoloji" },
    ]);
    expect(hasButton("Kaydet")).toBe(true);
    expect(button("Kaydet").disabled).toBe(true);

    // Pricing belongs to Pazarlama now; taking it says it leaves that room.
    const pricing = checkRow("Fiyatlama");
    expect(pricing.textContent).toContain("Şu an: Pazarlama ve büyüme");
    await click(pricing.querySelector('button[role="checkbox"]')!);
    expect(checkRow("Fiyatlama").textContent).toContain("Kaydedince şimdiki odasından (Pazarlama ve büyüme) çıkar ve bu odaya gelir.");
    // The hint is read out with the checkbox.
    const pricingBox = checkRow("Fiyatlama").querySelector('button[role="checkbox"]')!;
    expect(document.getElementById(pricingBox.getAttribute("aria-describedby")!)?.textContent).toContain("Pazarlama ve büyüme");

    // Another room's lead cannot join; a terminated agent is not offered.
    const growth = checkRow("Büyüme Analisti");
    expect((growth.querySelector('button[role="checkbox"]') as HTMLButtonElement).disabled).toBe(true);
    expect(growth.textContent).toContain("Başka bir odanın yöneticisi (Pazarlama ve büyüme); önce orada başka bir yönetici seç.");
    expect(document.body.textContent).not.toContain("Eski ajan");

    // A new lead joins the room's agents and cannot be unticked.
    const leadSelect = [...document.querySelectorAll("select")].find((item) =>
      [...item.options].some((option) => option.textContent === "Oda yöneticisi yok"),
    ) as HTMLSelectElement;
    expect([...leadSelect.options].find((option) => option.value === "agent-growth")?.disabled).toBe(true);
    await choose(leadSelect, "agent-writer");
    const writer = checkRow("Metin Yazarı");
    expect(writer.querySelector('button[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
    expect((writer.querySelector('button[role="checkbox"]') as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "Kaydedince Metin Yazarı şimdiki odasından (Pazarlama ve büyüme) çıkar, bu odaya geçer ve odanın yöneticisi olur.",
    );

    // Kero decides too.
    await choose(byLabel("Kero için oda rolü") as HTMLSelectElement, "decider");
    expect(document.body.textContent).toContain("Birden çok sorumlu varsa hepsi aynı kartları görür");

    expect(button("Kaydet").disabled).toBe(false);
    const footer = [...(button("Kaydet").closest("div")?.querySelectorAll("button") ?? [])].map((item) => item.textContent?.trim());
    expect(footer).toEqual(["Vazgeç", "Kaydet"]);
    await click(button("Kaydet"));

    expect(mocks.rooms.updateRoom).toHaveBeenCalledWith("room-tech", { leadAgentId: "agent-writer" });
    expect(mocks.rooms.setMembers).toHaveBeenCalledWith("room-tech", [
      { userId: OWNER.userId, role: "decider" },
      { userId: "user-kero", role: "decider" },
    ]);
    // Setting the lead puts it among the room's agents on the server: no agent list is sent for it alone.
    expect(mocks.rooms.setAgents).not.toHaveBeenCalled();
    expect(mocks.rooms.setCategories).toHaveBeenCalledWith("room-tech", ["technical", "pricing"]);
    expect(mocks.rooms.setProjects).not.toHaveBeenCalled();
    expect(mocks.rooms.reorder).not.toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Oda kaydedildi: Teknoloji", tone: "success" }));
  });

  it("says plainly that the owner decides for a room without deciders, and shows a refusal in words", async () => {
    mocks.rooms.setMembers.mockRejectedValue(new ApiError("x", 422, { code: "member_not_active" }));
    await render("/TES/company/settings/rooms?room=room-tech");
    await choose(byLabel("Mithat için oda rolü") as HTMLSelectElement, "none");
    expect(document.body.textContent).toContain("Bu odada sorumlu yok: odanın kararlarını şirket sahibi (Mithat) verir.");
    await click(button("Kaydet"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Seçtiğin kişilerden biri artık şirket üyesi değil.");
  });

  it("asks to move a room's decision types before it can be archived, then puts the keyboard on them", async () => {
    mocks.rooms.archiveBlockers.mockResolvedValue({ ...NOTHING_HELD, categories: ["technical"], agents: [{ id: "agent-lead", name: "Uygulama Yöneticisi" }] });
    await render("/TES/company/settings/rooms?room=room-tech");
    await click(button("Odayı arşivle"));
    expect(mocks.rooms.archiveBlockers).toHaveBeenCalledWith("room-tech");
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Önce karar türlerini taşı");
    expect(dialog.textContent).toContain("Bu oda hâlâ şu türlere karar veriyor: Teknik.");
    await click(button("Karar türlerine git", dialog));
    expect(mocks.rooms.archiveRoom).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    // The type the room still decides has the focus.
    expect(document.activeElement).toBe(checkRow("Teknik").querySelector('button[role="checkbox"]'));
  });

  it("archives an empty room and goes back to the list", async () => {
    const list = roomsList([management, technology, marketing, empty]);
    mocks.departments.list.mockResolvedValue(list);
    mocks.rooms.settings.mockResolvedValue(settingsFor(list));
    mocks.rooms.archiveRoom.mockResolvedValue({ department: { ...empty, archivedAt: "2026-11-27T09:00:00.000Z" }, releasedCategories: [] });
    await render("/TES/company/settings/rooms?room=room-empty");
    await click(button("Odayı arşivle"));
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Arşivlensin mi: Deneme odası");
    expect(dialog.textContent).not.toContain("Yine de arşivle");
    await click(button("Arşivle", dialog));
    expect(mocks.rooms.archiveRoom).toHaveBeenCalledWith("room-empty", false);
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Oda arşivlendi: Deneme odası" }));
    expect(mocks.location.pathname).toBe("/TES/company/settings/rooms");
    expect(mocks.location.search).toBe("");
  });

  it("shows each person's company role and keeps a viewer from deciding", async () => {
    mocks.access.listUserDirectory.mockResolvedValue({
      users: [
        { principalId: OWNER.userId, status: "active", user: { id: OWNER.userId, email: "m@example.test", name: "Mithat", image: null } },
        { principalId: "user-kero", status: "active", user: { id: "user-kero", email: "k@example.test", name: "Kero", image: null } },
        { principalId: "user-salih", status: "active", user: { id: "user-salih", email: "s@example.test", name: "Salih", image: null } },
      ],
    });
    mocks.rooms.settings.mockResolvedValue(
      settingsFor(roomsList(), true, {
        memberRoles: [
          { userId: OWNER.userId, membershipRole: "owner" },
          { userId: "user-kero", membershipRole: "admin" },
          { userId: "user-salih", membershipRole: "viewer" },
        ],
      }),
    );
    await render("/TES/company/settings/rooms?room=room-tech");
    const salihSelect = byLabel("Salih için oda rolü") as HTMLSelectElement;
    const salihRow = salihSelect.closest("li")!;
    expect(salihRow.textContent).toContain("Şirket rolü: İzleyici");
    expect(salihRow.textContent).toContain("İzleyici karar veremez. Sorumlu yapmak için şirket rolünü Ayarlar › Üyeler ve davetler sayfasından değiştir.");
    expect([...salihSelect.options].find((option) => option.value === "decider")?.disabled).toBe(true);
    expect(document.getElementById(salihSelect.getAttribute("aria-describedby")!)?.textContent).toContain("İzleyici");
    expect((byLabel("Kero için oda rolü") as HTMLSelectElement).closest("li")!.textContent).toContain("Şirket rolü: Yönetici");
    expect([...(byLabel("Kero için oda rolü") as HTMLSelectElement).options].find((option) => option.value === "decider")?.disabled).toBe(false);

    // A viewer may be a member.
    await choose(salihSelect, "member");
    await click(button("Kaydet"));
    expect(mocks.rooms.setMembers).toHaveBeenCalledWith("room-tech", [
      { userId: OWNER.userId, role: "decider" },
      { userId: "user-salih", role: "member" },
    ]);
  });

  it("asks to make a viewer named as a decider a member before saving", async () => {
    const withViewer = { ...technology, members: [...technology.members, { userId: "user-salih", name: "Salih", role: "decider" as const }] };
    const list = roomsList([management, withViewer, marketing]);
    mocks.departments.list.mockResolvedValue(list);
    mocks.access.listUserDirectory.mockResolvedValue({
      users: [
        { principalId: OWNER.userId, status: "active", user: { id: OWNER.userId, email: "m@example.test", name: "Mithat", image: null } },
        { principalId: "user-salih", status: "active", user: { id: "user-salih", email: "s@example.test", name: "Salih", image: null } },
      ],
    });
    // Seen read-only too: the skipped decider comes with the settings, the company role only for managers.
    mocks.rooms.settings.mockResolvedValue(
      settingsFor(list, true, {
        memberRoles: [{ userId: OWNER.userId, membershipRole: "owner" }, { userId: "user-salih", membershipRole: "viewer" }],
        skippedRoomPeople: [{ departmentId: withViewer.id, userId: "user-salih", name: "Salih", role: "decider", reason: "cannot_decide" }],
      }),
    );
    await render("/TES/company/settings/rooms?room=room-tech");
    expect(document.body.textContent).toContain("Şu kişiler izleyici ve karar veremez; onları ekibe al ya da odadan çıkar: Salih.");
    await typeInto(document.querySelector("input") as HTMLInputElement, "Teknoloji ve altyapı");
    await flush();
    expect(button("Kaydet").disabled).toBe(true);
    await choose(byLabel("Salih için oda rolü") as HTMLSelectElement, "member");
    expect(document.body.textContent).not.toContain("Şu kişiler izleyici");
    expect(button("Kaydet").disabled).toBe(false);
  });

  it("shows the server's list, open campaigns included, before it offers to archive anyway", async () => {
    const list = roomsList([management, technology, marketing, empty]);
    mocks.departments.list.mockResolvedValue(list);
    mocks.rooms.settings.mockResolvedValue(settingsFor(list));
    let answer: (value: DepartmentArchiveBlockers) => void = () => undefined;
    mocks.rooms.archiveBlockers.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    mocks.rooms.archiveRoom.mockResolvedValue({ department: { ...empty, archivedAt: "2026-11-27T09:00:00.000Z" }, releasedCategories: [] });
    await render("/TES/company/settings/rooms?room=room-empty");
    await click(button("Odayı arşivle"));
    let dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Odada ne kaldığına bakılıyor…");
    expect(button("Arşivle", dialog).disabled).toBe(true);

    await act(async () => answer({ ...NOTHING_HELD, roadmapItems: [{ id: "item-1", kind: "campaign", title: "Kara Cuma" }], openTasks: 2 }));
    await flush();
    dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Bu odada hâlâ iş var: Deneme odası");
    expect(dialog.textContent).toContain("1 açık sürüm ya da kampanya: Kara Cuma");
    expect(dialog.textContent).toContain("2 açık iş");
    await click(button("Yine de arşivle", dialog));
    expect(mocks.rooms.archiveRoom).toHaveBeenCalledWith("room-empty", true);
  });

  it("takes the newer list a refused archive sends, instead of asking again", async () => {
    const list = roomsList([management, technology, marketing, empty]);
    mocks.departments.list.mockResolvedValue(list);
    mocks.rooms.settings.mockResolvedValue(settingsFor(list));
    mocks.rooms.archiveRoom
      .mockRejectedValueOnce(
        new ApiError("not empty", 409, {
          code: "department_not_empty",
          details: { code: "department_not_empty", blockers: { ...NOTHING_HELD, openTasks: 1 } },
        }),
      )
      .mockResolvedValueOnce({ department: { ...empty, archivedAt: "2026-11-27T09:00:00.000Z" }, releasedCategories: [] });
    await render("/TES/company/settings/rooms?room=room-empty");
    await click(button("Odayı arşivle"));
    await click(button("Arşivle", document.querySelector('[role="alertdialog"]') as HTMLElement));
    expect(mocks.rooms.archiveRoom).toHaveBeenNthCalledWith(1, "room-empty", false);
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("1 açık iş");
    await click(button("Yine de arşivle", dialog));
    expect(mocks.rooms.archiveRoom).toHaveBeenNthCalledWith(2, "room-empty", true);
    expect(mocks.location.search).toBe("");
  });

  it("asks to save first before archiving or leaving with unsaved edits", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      await render("/TES/company/settings/rooms?room=room-tech");
      await typeInto(document.querySelector("input") as HTMLInputElement, "Teknoloji ve altyapı");
      await flush();
      expect(button("Odayı arşivle").disabled).toBe(true);
      expect(document.body.textContent).toContain("Kaydedilmemiş değişiklikler var. Arşivlemeden önce kaydet ya da vazgeç.");

      const back = [...document.querySelectorAll("a")].find((item) => item.textContent?.trim() === "Odalar")!;
      await click(back);
      expect(confirm).toHaveBeenCalledWith("Kaydedilmemiş değişiklikler var. Sayfadan çıkarsan kaybolur. Çıkılsın mı?");
      expect(mocks.location.search).toBe("?room=room-tech");
      confirm.mockReturnValue(true);
      await click(back);
      expect(mocks.location.search).toBe("");
    } finally {
      confirm.mockRestore();
    }
  });

  it("moves the colour with the arrow keys from one tab stop", async () => {
    await render("/TES/company/settings/rooms?room=room-tech");
    const radios = () => [...document.querySelectorAll<HTMLButtonElement>('[role="radiogroup"] button[role="radio"]')];
    expect(radios().filter((item) => item.tabIndex === 0)).toHaveLength(1);
    const chosen = radios().find((item) => item.getAttribute("aria-checked") === "true")!;
    expect(chosen.tabIndex).toBe(0);
    expect(chosen.dataset.color).toBe(DEPARTMENT_COLOR_PALETTE[1].value);
    chosen.focus();
    await act(async () => {
      chosen.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    await flush();
    const next = radios().find((item) => item.getAttribute("aria-checked") === "true")!;
    expect(next.dataset.color).toBe(DEPARTMENT_COLOR_PALETTE[2].value);
    expect(document.activeElement).toBe(next);
    expect(next.tabIndex).toBe(0);
    expect(button("Kaydet").disabled).toBe(false);
  });

  it("shows the editor read-only to people who may not change rooms", async () => {
    mocks.rooms.settings.mockResolvedValue(settingsFor(roomsList(), false));
    await render("/TES/company/settings/rooms?room=room-tech");
    expect(document.querySelector("fieldset")?.disabled).toBe(true);
    expect(hasButton("Kaydet")).toBe(false);
    expect(hasButton("Odayı arşivle")).toBe(false);
    expect(document.body.textContent).toContain("Kuralları aç");
    // The room's rules show in the editor too.
    expect(document.querySelector('ul[aria-label="Odanın açık kuralları"]')?.textContent).toBe("Sunucu güncellemeleri gece yapılır.");
  });

  it("lets the room's Responsible person change its details, agents and products of no room, and nothing else", async () => {
    mocks.rooms.settings.mockResolvedValue(settingsFor(roomsList(), false, { manageableRoomIds: ["room-marketing"] }));
    await render("/TES/company/settings/rooms?room=room-marketing");
    expect(document.querySelector("fieldset")?.disabled).toBe(false);
    expect(document.querySelector('[data-testid="room-editor-sorumlu-note"]')?.textContent).toContain(
      "Bu odanın sorumlususun",
    );
    // People, decision types and the room's place are for owners and admins.
    expect((byLabel("Mithat için oda rolü") as HTMLSelectElement).disabled).toBe(true);
    expect(checkRow("Teknik").querySelector("button")?.disabled).toBe(true);
    const position = [...document.querySelectorAll("select")].find((item) =>
      [...item.options].some((option) => option.textContent === "1. sıra (toplam 3)"),
    )!;
    expect(position.disabled).toBe(true);
    // Agents and products of another room are locked; those of no room are free.
    expect(checkRow("BackendEngineer").querySelector("button")?.disabled).toBe(true);
    expect(checkRow("BackendEngineer").textContent).toContain("bu ajanı yalnız şirket sahibi ya da yönetici taşıyabilir");
    expect(checkRow("Securezone iOS").querySelector("button")?.disabled).toBe(true);
    expect(checkRow("Web sitesi").querySelector("button")?.disabled).toBe(false);
    // The lead select offers this room's agents and agents of no room only.
    const lead = [...document.querySelectorAll("select")].find((item) =>
      [...item.options].some((option) => option.textContent === "Oda yöneticisi yok"),
    )!;
    expect([...lead.options].find((option) => option.value === "agent-backend")?.disabled).toBe(true);
    expect([...lead.options].find((option) => option.value === "agent-writer")?.disabled).toBe(false);

    await click(checkRow("Web sitesi").querySelector("button")!);
    const name = document.querySelector<HTMLInputElement>("input")!;
    await typeInto(name, "Pazarlama");
    await flush();
    await click(button("Kaydet"));
    // Only the parts a Responsible person may change are sent.
    expect(mocks.rooms.updateRoom).toHaveBeenCalledWith("room-marketing", { name: "Pazarlama" });
    expect(mocks.rooms.setProjects).toHaveBeenCalledWith("room-marketing", ["project-site"]);
    expect(mocks.rooms.setMembers).not.toHaveBeenCalled();
    expect(mocks.rooms.setCategories).not.toHaveBeenCalled();
    expect(mocks.rooms.reorder).not.toHaveBeenCalled();
    expect(hasButton("Odayı arşivle")).toBe(false);
  });
});
