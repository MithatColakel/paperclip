// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { ChatWithAgentButton } from "./ChatWithAgentButton";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn() },
  instanceSettings: { getExperimental: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  agents: { list: vi.fn() },
  auth: { getSession: vi.fn() },
  openChat: vi.fn(),
  pushToast: vi.fn(),
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/auth", () => ({ authApi: mocks.auth }));
vi.mock("../../../hooks/useAgentChatNavigation", () => ({ useOpenAgentChat: () => mocks.openChat }));
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.pushToast }) }));
vi.mock("../../../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agentRows = [
  { id: "agent-pm", companyId: "company-1", name: "Project Manager", urlKey: "project-manager", role: "pm", status: "idle" },
  { id: "agent-paused", companyId: "company-1", name: "Deneme", urlKey: "deneme", role: "general", status: "paused" },
  { id: "agent-new", companyId: "company-1", name: "Yeni ajan", urlKey: "yeni-ajan", role: "general", status: "pending_approval" },
  { id: "agent-gone", companyId: "company-1", name: "Eski ajan", urlKey: "eski-ajan", role: "general", status: "terminated" },
];

function seed() {
  mocks.departments.list.mockResolvedValue({
    companyId: "company-1",
    enabled: true,
    categoryRoutes: {},
    departments: [{ id: "room-1", key: "yonetim", members: [{ userId: "u-decider-a", name: "Decider A", role: "decider" }] }],
  });
  mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: true });
  mocks.access.getCurrentBoardAccess.mockResolvedValue({
    userId: "local-board",
    source: "local_implicit",
    isInstanceAdmin: true,
    companyIds: ["company-1"],
    memberships: [],
  });
  mocks.agents.list.mockResolvedValue(agentRows);
  mocks.auth.getSession.mockResolvedValue({ session: { id: "s", userId: "local-board" }, user: { id: "local-board", name: "Owner" } });
  mocks.openChat.mockResolvedValue(undefined);
}

describe("ChatWithAgentButton", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  beforeEach(async () => {
    vi.clearAllMocks();
    seed();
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

  async function render(element: ReactNode) {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <QueryClientProvider client={client}>{element}</QueryClientProvider>
        </MemoryRouter>,
      );
    });
    // Let every query settle.
    await act(async () => {
      for (let tick = 0; tick < 5; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const chatButton = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${name} ile sohbet"]`);

  it("opens the agent's chat with the agent from the company list", async () => {
    await render(<ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} />);
    const button = chatButton("Project Manager");
    expect(button).not.toBeNull();
    expect(button!.disabled).toBe(false);
    expect(button!.textContent).toBe("Sohbet");
    expect(button!.querySelector("svg")).not.toBeNull();
    await act(async () => button!.click());
    expect(mocks.openChat).toHaveBeenCalledWith(expect.objectContaining({ id: "agent-pm", urlKey: "project-manager" }));
  });

  it("shows the given label, or only the icon in the icon sizes", async () => {
    await render(
      <>
        <ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} size="default" label="Project Manager ile sohbet" />
        <ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} size="icon-sm" variant="ghost" />
      </>,
    );
    const [labelled, icon] = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="Project Manager ile sohbet"]')];
    expect(labelled!.textContent).toBe("Project Manager ile sohbet");
    // A primary action is at least 44px tall on a phone.
    expect(labelled!.className).toContain("min-h-11");
    expect(icon!.textContent).toBe("");
  });

  // Final review (WCAG 2.5.3): a voice-control user says the text they see on the button.
  it("starts the accessible name with a visible label that does not name the agent", async () => {
    await render(<ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} label="Oda yöneticisine sor" />);
    const button = container.querySelector<HTMLButtonElement>("button")!;
    expect(button.textContent).toBe("Oda yöneticisine sor");
    expect(button.getAttribute("aria-label")).toBe("Oda yöneticisine sor: Project Manager");
  });

  it("is disabled with the reason for a paused or unapproved agent, and hidden for a terminated one", async () => {
    await render(
      <>
        <ChatWithAgentButton agent={{ id: "agent-paused", name: "Deneme" }} />
        <ChatWithAgentButton agent={{ id: "agent-new", name: "Yeni ajan" }} />
        <ChatWithAgentButton agent={{ id: "agent-gone", name: "Eski ajan" }} />
        <ChatWithAgentButton agent={{ id: "agent-unknown", name: "Bilinmeyen" }} />
      </>,
    );
    const paused = chatButton("Deneme")!;
    expect(paused.disabled).toBe(true);
    expect(document.getElementById(paused.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Deneme şu an duraklatılmış. Devam ettirilince sohbet açılır.",
    );
    const pending = chatButton("Yeni ajan")!;
    expect(pending.disabled).toBe(true);
    expect(document.getElementById(pending.getAttribute("aria-describedby")!)?.textContent).toContain("henüz onaylanmadı");
    expect(chatButton("Eski ajan")).toBeNull();
    expect(chatButton("Bilinmeyen")).toBeNull();
    await act(async () => paused.click());
    expect(mocks.openChat).not.toHaveBeenCalled();
  });

  it("shows the server's message when the chat cannot be opened", async () => {
    mocks.openChat.mockRejectedValue(new Error("Agent Chat is disabled"));
    await render(<ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} />);
    await act(async () => chatButton("Project Manager")!.click());
    expect(mocks.pushToast).toHaveBeenCalledWith({ title: "Sohbet açılamadı", body: "Agent Chat is disabled", tone: "error" });
  });

  it("renders nothing without rooms, without Agent Chat, for a viewer who does not decide, or while loading", async () => {
    const element = <ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} />;
    mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: false, categoryRoutes: {}, departments: [] });
    await render(element);
    expect(container.innerHTML).toBe("");

    client.clear();
    seed();
    mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: false });
    await render(element);
    expect(container.innerHTML).toBe("");

    client.clear();
    seed();
    mocks.access.getCurrentBoardAccess.mockResolvedValue({
      userId: "u-member-a",
      source: "session",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "operator", status: "active" }],
    });
    await render(element);
    expect(container.innerHTML).toBe("");

    client.clear();
    seed();
    mocks.agents.list.mockReturnValue(new Promise(() => {}));
    await render(element);
    expect(container.innerHTML).toBe("");

    client.clear();
    seed();
    mocks.access.getCurrentBoardAccess.mockRejectedValue(new Error("down"));
    await render(element);
    expect(container.innerHTML).toBe("");
  });

  it("lets a decider of a room in", async () => {
    mocks.access.getCurrentBoardAccess.mockResolvedValue({
      userId: "u-decider-a",
      source: "session",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "operator", status: "active" }],
    });
    await render(<ChatWithAgentButton agent={{ id: "agent-pm", name: "Project Manager" }} />);
    expect(chatButton("Project Manager")).not.toBeNull();
  });
});
