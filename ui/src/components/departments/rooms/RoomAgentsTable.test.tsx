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
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/auth", () => ({ authApi: mocks.auth }));
vi.mock("../../../hooks/useAgentChatNavigation", () => ({ useOpenAgentChat: () => mocks.openChat }));
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("../../../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fullAgents = [
  { id: "agent-be", companyId: "company-1", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", title: "Platform lideri", status: "idle" },
  { id: "agent-qa", companyId: "company-1", name: "QA", urlKey: "qa", role: "qa", title: null, status: "running" },
  { id: "agent-no", companyId: "company-1", name: "NodeOps", urlKey: "nodeops", role: "devops", title: null, status: "paused" },
] as unknown as Agent[];

const room = {
  leadAgent: { id: "agent-be", name: "BackendEngineer", title: "Platform lideri", status: "idle" },
  agents: [
    { id: "agent-qa", name: "QA", title: null, status: "running" },
    { id: "agent-no", name: "NodeOps", title: null, status: "paused" },
  ],
};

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

  async function render() {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/rooms/teknoloji?tab=agents"]}>
          <QueryClientProvider client={client}>
            <RoomAgentsTable
              room={room}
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

  it("lists the lead first and gives every row a chat action", async () => {
    seed();
    await render();
    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows.map((row) => row.querySelector("a")?.textContent)).toEqual(["BEBackendEngineer", "QAQA", "NONodeOps"]);
    expect(container.querySelectorAll("thead th")).toHaveLength(4);
    const chat = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${name} ile sohbet"]`);
    expect(chat("BackendEngineer")?.disabled).toBe(false);
    expect(chat("QA")?.disabled).toBe(false);
    // A paused agent's action is there but disabled, with the reason.
    expect(chat("NodeOps")?.disabled).toBe(true);
    // The row text stays the same: the icon button carries its name in aria-label only.
    expect(rows[0]!.textContent).toBe("BEBackendEngineerOda yöneticisiPlatform lideriBoşta");

    await act(async () => chat("QA")!.click());
    expect(mocks.openChat).toHaveBeenCalledWith(expect.objectContaining({ id: "agent-qa" }));

    // At phone width the action sits in the agent's cell (44px), and the chat column shows from md up.
    const phone = rows[1]!.querySelector('[data-testid="room-agent-chat-phone"]')!;
    expect(phone.className).toContain("md:hidden");
    expect(phone.querySelector("button")?.getAttribute("aria-label")).toBe("QA ile sohbet");
    expect(phone.querySelector("button")?.className).toContain("size-11");
    for (const cell of [rows[1]!.querySelectorAll("td")[3]!, container.querySelectorAll("thead th")[3]!]) {
      expect(cell.classList.contains("hidden")).toBe(true);
      expect(cell.classList.contains("md:table-cell")).toBe(true);
    }
  });

  it("shows no chat column when Agent Chat is off", async () => {
    seed(false);
    await render();
    expect(container.querySelectorAll("thead th")).toHaveLength(3);
    expect(container.querySelector('button[aria-label$="ile sohbet"]')).toBeNull();
    expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
  });
});
