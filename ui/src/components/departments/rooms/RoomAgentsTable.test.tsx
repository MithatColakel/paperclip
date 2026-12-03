// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { RoomAgentsTable } from "./RoomAgentsTable";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn() },
  instanceSettings: { getExperimental: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  agents: { list: vi.fn() },
  auth: { getSession: vi.fn() },
  openChat: vi.fn(),
  rooms: { setAgentManager: vi.fn() },
  pushToast: vi.fn(),
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/auth", () => ({ authApi: mocks.auth }));
vi.mock("../../../hooks/useAgentChatNavigation", () => ({ useOpenAgentChat: () => mocks.openChat }));
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.pushToast }) }));
vi.mock("../../../api/rooms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/rooms")>()),
  roomsApi: mocks.rooms,
}));
vi.mock("../../../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fullAgents = [
  { id: "agent-be", companyId: "company-1", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", title: "Platform lideri", status: "idle" },
  { id: "agent-qa", companyId: "company-1", name: "QA", urlKey: "qa", role: "qa", title: null, status: "running" },
  { id: "agent-no", companyId: "company-1", name: "NodeOps", urlKey: "nodeops", role: "devops", title: null, status: "paused" },
] as unknown as Agent[];

// Fork (2026-12-03): the room's agents as a tree; QA and NodeOps report to the lead.
const room = {
  id: "room-tech",
  leadAgentId: "agent-be",
  leadAgent: { id: "agent-be", name: "BackendEngineer", title: "Platform lideri", status: "idle" },
  agents: [
    { id: "agent-be", name: "BackendEngineer", title: "Platform lideri", status: "idle", reportsTo: "agent-pm" },
    { id: "agent-qa", name: "QA", title: null, status: "running", reportsTo: "agent-be" },
    { id: "agent-no", name: "NodeOps", title: null, status: "paused", reportsTo: "agent-be" },
  ],
};
/** Other active rooms: their leads are the choices for this room's lead. */
const rooms = [
  { id: "room-yonetim", name: "Yönetim", leadAgentId: "agent-pm", leadAgent: { id: "agent-pm", name: "Project Manager", title: null, status: "idle" } },
  { id: "room-tech", name: "Teknoloji", leadAgentId: "agent-be", leadAgent: room.leadAgent },
  { id: "room-mkt", name: "Pazarlama", leadAgentId: "agent-mm", leadAgent: { id: "agent-mm", name: "Marketing Manager", title: null, status: "idle" } },
];

function seed(chatOn = true) {
  mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: true, categoryRoutes: {}, departments: [] });
  mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: chatOn });
  mocks.access.getCurrentBoardAccess.mockResolvedValue({
    userId: "u-owner",
    source: "session",
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: "owner", status: "active" }],
  });
  mocks.agents.list.mockResolvedValue(fullAgents);
  mocks.auth.getSession.mockResolvedValue({ session: { id: "s", userId: "u-owner" }, user: { id: "u-owner", name: "Owner" } });
}

describe("RoomAgentsTable", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage("tr");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    act(() => root.unmount());
    client.clear();
    container.remove();
    await i18n.changeLanguage("en");
  });

  async function render(options: { canEdit?: boolean; room?: Parameters<typeof RoomAgentsTable>[0]["room"] } = {}) {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/rooms/teknoloji?tab=agents"]}>
          <QueryClientProvider client={client}>
            <RoomAgentsTable
              room={options.room ?? room}
              rooms={rooms}
              canEdit={options.canEdit ?? false}
              agentsById={new Map(fullAgents.map((agent) => [agent.id, agent]))}
              statusOf={(agent) => (agent.status === "running" ? "running" : agent.status === "paused" ? "paused" : "idle")}
            />
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("lists the lead first, its team under it, and gives every row a chat action", async () => {
    seed();
    await render();
    const rows = [...container.querySelectorAll("tbody tr")];
    // The tree: the lead, then the agents that report to it by name.
    expect(rows.map((row) => row.querySelector("a")?.textContent)).toEqual(["BEBackendEngineer", "NONodeOps", "QAQA"]);
    expect(container.querySelectorAll("thead th")).toHaveLength(5);
    const chat = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${name} ile sohbet"]`);
    expect(chat("BackendEngineer")?.disabled).toBe(false);
    expect(chat("QA")?.disabled).toBe(false);
    // A paused agent's action is there but disabled, with the reason.
    expect(chat("NodeOps")?.disabled).toBe(true);
    // The row text: the icon button carries its name in aria-label only; the lead reports to another room's lead.
    expect(rows[0]!.textContent).toBe("BEBackendEngineerOda yöneticisiProject ManagerPlatform lideriBoşta");
    expect(rows[1]!.textContent).toContain("BackendEngineer");
    // Nobody may change the tree here: no select.
    expect(container.querySelector("select")).toBeNull();

    await act(async () => chat("QA")!.click());
    expect(mocks.openChat).toHaveBeenCalledWith(expect.objectContaining({ id: "agent-qa" }));

    // At phone width the action sits in the agent's cell (44px), and the chat column shows from md up.
    const phone = rows[2]!.querySelector('[data-testid="room-agent-chat-phone"]')!;
    expect(phone.className).toContain("md:hidden");
    expect(phone.querySelector("button")?.getAttribute("aria-label")).toBe("QA ile sohbet");
    expect(phone.querySelector("button")?.className).toContain("size-11");
    for (const cell of [rows[2]!.querySelectorAll("td")[4]!, container.querySelectorAll("thead th")[4]!]) {
      expect(cell.classList.contains("hidden")).toBe(true);
      expect(cell.classList.contains("md:table-cell")).toBe(true);
    }
  });

  it("shows no chat column when Agent Chat is off", async () => {
    seed(false);
    await render();
    expect(container.querySelectorAll("thead th")).toHaveLength(4);
    expect(container.querySelector('button[aria-label$="ile sohbet"]')).toBeNull();
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
  });

  it("lets people who may change the room pick who each agent reports to, by the room's rule", async () => {
    seed();
    mocks.rooms.setAgentManager.mockResolvedValue({});
    await render({ canEdit: true });
    const select = (name: string) => container.querySelector<HTMLSelectElement>(`select[aria-label="${name} kime bağlı"]`)!;
    const options = (name: string) => [...select(name).options].map((option) => option.textContent);
    // The lead: another room's lead, or nobody.
    expect(select("BackendEngineer").value).toBe("agent-pm");
    expect(options("BackendEngineer")).toEqual(["Kimse", "Project Manager · Yönetim", "Marketing Manager · Pazarlama"]);
    // An agent: the room's agents except itself (and the agents under it); no "nobody" while the room has a lead.
    expect(select("QA").value).toBe("agent-be");
    expect(options("QA")).toEqual(["BackendEngineer", "NodeOps"]);

    await act(async () => {
      const qa = select("QA");
      qa.value = "agent-no";
      qa.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mocks.rooms.setAgentManager).toHaveBeenCalledWith("room-tech", "agent-qa", "agent-no");
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "QA artık NodeOps ajanına bağlı.", tone: "success" }));
  });

  it("shows the room's rule when the server refuses a manager, and flags managers outside the room", async () => {
    seed();
    const { ApiError } = await import("../../../api/client");
    mocks.rooms.setAgentManager.mockRejectedValue(
      new ApiError("refused", 422, { error: "refused", code: "room_lead_manager_not_lead" }),
    );
    const outside = {
      ...room,
      agents: [
        room.agents[0]!,
        { ...room.agents[1]!, reportsTo: "agent-mm" },
        { ...room.agents[2]!, reportsTo: null },
      ],
    };
    await render({ canEdit: true, room: outside });
    const text = container.textContent ?? "";
    expect(text).toContain("Başka odadaki birine bağlı: Marketing Manager. Bunu odadaki birine çevir.");
    expect(text).toContain("Kimseye bağlı değil; odadaki birine bağla.");
    // The current (outside) manager stays shown in the select until it is changed.
    const qa = container.querySelector<HTMLSelectElement>('select[aria-label="QA kime bağlı"]')!;
    expect(qa.value).toBe("agent-mm");
    expect(qa.selectedOptions[0]?.textContent).toBe("Marketing Manager (başka bir oda)");

    await act(async () => {
      const lead = container.querySelector<HTMLSelectElement>('select[aria-label="BackendEngineer kime bağlı"]')!;
      lead.value = "agent-mm";
      lead.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Oda yöneticisi başka bir odanın yöneticisine bağlanır ya da kimseye bağlı olmaz.",
    );
  });
});
