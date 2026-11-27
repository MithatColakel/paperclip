// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { AskCoordinatorCard } from "./AskCoordinatorCard";

const mocks = vi.hoisted(() => ({
  departments: { list: vi.fn() },
  instanceSettings: { getExperimental: vi.fn() },
  access: { getCurrentBoardAccess: vi.fn() },
  agents: { list: vi.fn() },
  agentChats: { ensure: vi.fn() },
  issues: { addComment: vi.fn() },
}));

vi.mock("../../../api/departments", () => ({ departmentsApi: mocks.departments }));
vi.mock("../../../api/instanceSettings", () => ({ instanceSettingsApi: mocks.instanceSettings }));
vi.mock("../../../api/access", () => ({ accessApi: mocks.access }));
vi.mock("../../../api/agents", () => ({ agentsApi: mocks.agents }));
vi.mock("../../../api/agentChats", () => ({ agentChatsApi: mocks.agentChats }));
vi.mock("../../../api/issues", () => ({ issuesApi: mocks.issues }));
vi.mock("../../../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function rooms(leadId: string | null) {
  return [
    {
      id: "room-yonetim",
      key: "yonetim",
      name: "Yönetim",
      archivedAt: null,
      categories: ["budget", "strategy"],
      leadAgent: leadId ? { id: leadId, name: "Genel Koordinatör", title: null, status: "idle" } : null,
      members: [{ userId: "u-decider-a", name: "Decider A", role: "decider" }],
    },
  ];
}

function seed() {
  mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: true, categoryRoutes: {}, departments: rooms(null) });
  mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: true });
  mocks.access.getCurrentBoardAccess.mockResolvedValue({
    userId: "local-board",
    source: "local_implicit",
    isInstanceAdmin: true,
    companyIds: ["company-1"],
    memberships: [],
  });
  mocks.agents.list.mockResolvedValue([
    { id: "agent-pm", companyId: "company-1", name: "Project Manager", urlKey: "project-manager", role: "pm", status: "idle" },
    { id: "agent-gk", companyId: "company-1", name: "Genel Koordinatör", urlKey: "genel-koordinator", role: "general", status: "idle" },
    { id: "agent-be", companyId: "company-1", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", status: "running" },
  ]);
  mocks.agentChats.ensure.mockResolvedValue({ id: "chat-1", conversationAgentId: "agent-pm" });
  mocks.issues.addComment.mockResolvedValue({ id: "comment-1" });
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
}

describe("AskCoordinatorCard", () => {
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
    client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  });

  afterEach(async () => {
    act(() => root.unmount());
    client.clear();
    container.remove();
    await i18n.changeLanguage("en");
  });

  async function settle() {
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function render() {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/building"]}>
          <QueryClientProvider client={client}>
            <Routes>
              <Route path="/:companyPrefix/building" element={<AskCoordinatorCard />} />
              <Route path="*" element={<Where />} />
            </Routes>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await settle();
  }

  const textarea = () => container.querySelector<HTMLTextAreaElement>("textarea");
  const askButton = () =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Sor") ?? null;

  async function type(value: string) {
    const element = textarea()!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("asks the project manager in the chat and goes there", async () => {
    await render();
    expect(container.querySelector("h2")?.textContent).toBe("Proje yöneticisine sor");
    expect(container.textContent).toContain("Cevap sohbette gelir. İş isterseniz görevi o açar.");
    expect(container.querySelector('a[href="/TES/chats"]')?.textContent).toBe("Tüm sohbetler");
    expect(askButton()!.disabled).toBe(true);

    await type("  5.0.9'da neler kaldı?  ");
    await act(async () => askButton()!.click());
    await settle();

    expect(mocks.agentChats.ensure).toHaveBeenCalledWith("company-1", "agent-pm");
    expect(mocks.issues.addComment).toHaveBeenCalledTimes(1);
    const [chatId, body, reopen, interrupt, attachments, clientRequestId] = mocks.issues.addComment.mock.calls[0]!;
    expect([chatId, body, reopen, interrupt, attachments]).toEqual(["chat-1", "5.0.9'da neler kaldı?", undefined, undefined, undefined]);
    expect(clientRequestId).toMatch(UUID);
    expect(container.querySelector('[data-testid="where"]')?.textContent).toBe("/TES/chats/project-manager");
  });

  it("sends with Ctrl+Enter or Cmd+Enter, and names that shortcut only above phone width", async () => {
    await render();
    const shortcut = container.querySelector('[data-testid="ask-coordinator-shortcut"]');
    expect(shortcut?.textContent).toBe(" Ctrl ya da Cmd ile Enter'a basınca gider.");
    expect(shortcut?.className.split(" ")).toEqual(expect.arrayContaining(["hidden", "sm:inline"]));
    await type("Kampanya ne durumda?");
    await act(async () => {
      textarea()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
    });
    await settle();
    expect(mocks.issues.addComment).toHaveBeenCalledWith("chat-1", "Kampanya ne durumda?", undefined, undefined, undefined, expect.stringMatching(UUID));
  });

  it("keeps the text and shows the error when sending fails, and retries the same message", async () => {
    mocks.issues.addComment.mockRejectedValueOnce(new Error("Chat messages require a clientRequestId for safe retries"));
    await render();
    await type("Sürüm ne durumda?");
    await act(async () => askButton()!.click());
    await settle();
    expect(textarea()!.value).toBe("Sürüm ne durumda?");
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Soru gönderilemedi.");
    expect(alert?.textContent).toContain("Chat messages require a clientRequestId for safe retries");
    expect(container.querySelector('[data-testid="where"]')).toBeNull();

    await act(async () => askButton()!.click());
    await settle();
    const [first, second] = mocks.issues.addComment.mock.calls.map((call) => call[5]);
    // The same text keeps its request id, so a message that did arrive is not sent twice.
    expect(second).toBe(first);
    expect(container.querySelector('[data-testid="where"]')?.textContent).toBe("/TES/chats/project-manager");
  });

  it("talks to the strategy room's lead when it has one", async () => {
    mocks.departments.list.mockResolvedValue({ companyId: "company-1", enabled: true, categoryRoutes: {}, departments: rooms("agent-gk") });
    await render();
    expect(container.querySelector("h2")?.textContent).toBe("Genel Koordinatör ile sohbet");
  });

  it("shows only the link to all chats when no coordinator is found", async () => {
    mocks.agents.list.mockResolvedValue([
      { id: "agent-be", companyId: "company-1", name: "BackendEngineer", urlKey: "backendengineer", role: "engineer", status: "running" },
    ]);
    await render();
    expect(textarea()).toBeNull();
    expect(container.querySelector('a[href="/TES/chats"]')?.textContent).toBe("Tüm sohbetler");
  });

  it("explains a paused coordinator instead of sending", async () => {
    mocks.agents.list.mockResolvedValue([
      { id: "agent-pm", companyId: "company-1", name: "Project Manager", urlKey: "project-manager", role: "pm", status: "paused" },
    ]);
    await render();
    expect(textarea()!.disabled).toBe(true);
    expect(container.textContent).toContain("Koordinatör şu an duraklatılmış.");
  });

  it("renders nothing for a member who does not decide, or when Agent Chat is off", async () => {
    const member = {
      userId: "u-member-a",
      source: "session",
      isInstanceAdmin: false,
      companyIds: ["company-1"],
      memberships: [{ companyId: "company-1", membershipRole: "operator", status: "active" }],
    };
    mocks.access.getCurrentBoardAccess.mockResolvedValue(member);
    await render();
    expect(container.innerHTML).toBe("");

    // Agent Chat off: a member sees nothing either.
    client.clear();
    seed();
    mocks.access.getCurrentBoardAccess.mockResolvedValue(member);
    mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: false });
    await render();
    expect(container.innerHTML).toBe("");
  });

  it("tells the owner or an admin that Agent Chat is off, instead of a box that cannot send", async () => {
    mocks.instanceSettings.getExperimental.mockResolvedValue({ enableAgentChat: false });
    await render();
    const hint = container.querySelector('[data-testid="ask-coordinator-chat-off"]');
    expect(hint?.querySelector("h2")?.textContent).toBe("Proje yöneticisine sor");
    expect(hint?.textContent).toContain("Sohbet (Agent Chat) bu kurulumda kapalı");
    expect(container.querySelector("textarea")).toBeNull();
    expect(mocks.agents.list).not.toHaveBeenCalled();

    // A failed read of the flag is not "off": nothing shows.
    act(() => root.unmount());
    root = createRoot(container);
    client.clear();
    mocks.instanceSettings.getExperimental.mockRejectedValue(new Error("down"));
    await render();
    expect(container.innerHTML).toBe("");
  });

  it("keeps the question in the page's draft when the page holds it", async () => {
    const changes: string[] = [];
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/TES/building"]}>
          <QueryClientProvider client={client}>
            <Routes>
              <Route
                path="/:companyPrefix/building"
                element={<AskCoordinatorCard draft="Sürüm ne durumda?" onDraftChange={(value) => changes.push(value)} />}
              />
            </Routes>
          </QueryClientProvider>
        </MemoryRouter>,
      );
    });
    await settle();
    expect(textarea()!.value).toBe("Sürüm ne durumda?");
    await type("Kampanya ne durumda?");
    expect(changes).toEqual(["Kampanya ne durumda?"]);
  });
});
