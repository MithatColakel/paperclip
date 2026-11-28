// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval } from "@paperclipai/shared";
import { ApprovalDetail } from "@/pages/ApprovalDetail";
import { Approvals } from "@/pages/Approvals";
import { i18n } from "../../../../i18n";

/**
 * Fork hooks on the approval pages (UI tour B6): with rooms, a pending board
 * approval is answered in the Karar merkezi (a banner on its page, a link on
 * the list) and loses its buttons here; a hire keeps its buttons on its own
 * page only (the list links there); a company without rooms keeps everything
 * as Paperclip has it.
 */

const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
const approvalsApi = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  listComments: vi.fn(),
  listIssues: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  requestRevision: vi.fn(),
  resubmit: vi.fn(),
  addComment: vi.fn(),
}));
const agentsApi = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn() }));

vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/approvals", () => ({ approvalsApi }));
vi.mock("@/api/agents", () => ({ agentsApi }));
vi.mock("@/context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    setSelectedCompanyId: vi.fn(),
  }),
}));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: false }) }));
vi.mock("@/components/HireApprovalEnvironmentField", () => ({ HireApprovalEnvironmentField: () => null }));
vi.mock("@/components/MarkdownBody", () => ({
  MarkdownBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function approval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: "approval-1",
    companyId: "company-1",
    type: "request_board_approval",
    requestedByAgentId: null,
    requestedByUserId: "local-board",
    status: "pending",
    payload: { title: "Reklam bütçesi artsın mı?", summary: "Günlük bütçe 80 olsun." },
    decisionNote: null,
    decidedByUserId: null,
    decidedAt: null,
    createdAt: new Date("2026-11-27T08:00:00.000Z"),
    updatedAt: new Date("2026-11-27T08:00:00.000Z"),
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(path: string, element: ReactNode, routePath: string) {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={client}>
          <Routes>
            <Route path={routePath} element={element} />
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  });
}

function rooms(enabled: boolean) {
  departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled, departments: [], categoryRoutes: {} });
}

const buttons = () => [...container.querySelectorAll("button")].map((button) => button.textContent?.trim());
const banner = () => container.querySelector('[data-testid="center-approval-banner"]');

describe("approval pages with the decision center", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    for (const mock of [...Object.values(approvalsApi), ...Object.values(agentsApi), ...Object.values(departmentsApi)]) mock.mockReset();
    approvalsApi.listComments.mockResolvedValue([]);
    approvalsApi.listIssues.mockResolvedValue([]);
    agentsApi.list.mockResolvedValue([]);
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

  describe("ApprovalDetail", () => {
    const page = (id = "approval-1") =>
      render(`/TES/approvals/${id}`, <ApprovalDetail />, "/:companyPrefix/approvals/:approvalId");

    it("puts the Karar merkezi banner on top and hides the answer buttons for a board approval", async () => {
      rooms(true);
      approvalsApi.get.mockResolvedValue(approval());
      await page();
      await act(async () => {
        await vi.waitFor(() => expect(banner()).not.toBeNull());
      });
      expect(banner()?.textContent).toContain("Bu onay Karar merkezinde cevaplanır");
      expect(banner()?.querySelector("a")?.getAttribute("href")).toBe("/TES/decision-center/approval/approval-1");
      expect(container.firstElementChild?.firstElementChild).toBe(banner());
      expect(buttons()).not.toContain("Approve");
      expect(buttons()).not.toContain("Reject");
      expect(buttons()).not.toContain("Request revision");
      // The page still shows the request and its comments.
      expect(container.textContent).toContain("Comments (0)");
    });

    it("keeps a hire's buttons on its page", async () => {
      rooms(true);
      approvalsApi.get.mockResolvedValue(approval({ type: "hire_agent", payload: { name: "Yeni ajan" } }));
      await page();
      await act(async () => {
        await vi.waitFor(() => expect(buttons()).toContain("Approve"));
      });
      expect(banner()).toBeNull();
    });

    it("changes nothing for a company without rooms", async () => {
      rooms(false);
      approvalsApi.get.mockResolvedValue(approval());
      await page();
      await act(async () => {
        await vi.waitFor(() => expect(buttons()).toContain("Approve"));
      });
      expect(buttons()).toContain("Request revision");
      expect(banner()).toBeNull();
    });
  });

  describe("Approvals list", () => {
    const page = () => render("/TES/approvals/pending", <Approvals />, "/:companyPrefix/approvals/pending");

    it("links a board approval to the Karar merkezi and a hire to its own page, with no buttons on the list", async () => {
      rooms(true);
      approvalsApi.list.mockResolvedValue([
        approval(),
        approval({ id: "approval-2", type: "hire_agent", payload: { name: "Yeni ajan" } }),
      ]);
      await page();
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelectorAll('[data-testid="center-approval-card"]')).toHaveLength(2));
      });
      const [boardCard, hireCard] = [...container.querySelectorAll('[data-testid="center-approval-card"]')];
      expect(boardCard!.getAttribute("data-answer-place")).toBe("center");
      expect(boardCard!.textContent).toContain("Reklam bütçesi artsın mı?");
      expect(boardCard!.querySelector('a[href="/TES/decision-center/approval/approval-1"]')).not.toBeNull();
      // The hire is answered on its approval page (the runner choice is there): the list says why and links there.
      expect(hireCard!.getAttribute("data-answer-place")).toBe("approval_page");
      const hireBanner = hireCard!.querySelector('[data-testid="approval-page-banner"]');
      expect(hireBanner?.textContent).toContain("Ajanın nerede çalışacağını seçmen gerekiyor");
      const hireLink = hireBanner?.querySelector("a");
      expect(hireLink?.getAttribute("href")).toBe("/TES/approvals/approval-2");
      expect(hireLink?.textContent).toContain("Onay sayfasında aç");
      expect(buttons()).not.toContain("Approve");
      expect(buttons()).not.toContain("Reject");
      expect(approvalsApi.approve).not.toHaveBeenCalled();
    });

    it("keeps every button for a company without rooms", async () => {
      rooms(false);
      approvalsApi.list.mockResolvedValue([approval(), approval({ id: "approval-2", type: "hire_agent", payload: { name: "Yeni ajan" } })]);
      await page();
      await act(async () => {
        await vi.waitFor(() => expect(buttons().filter((text) => text === "Approve")).toHaveLength(2));
      });
      expect(container.querySelector('[data-testid="center-approval-card"]')).toBeNull();
    });
  });
});
