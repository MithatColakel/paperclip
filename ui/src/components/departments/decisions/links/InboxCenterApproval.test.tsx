// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Approval } from "@paperclipai/shared";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../../i18n";

/**
 * Fork hook on the Inbox approval rows (UI tour B6): with rooms, no pending
 * approval keeps Approve / Reject in the Inbox. A board approval shows "Karar
 * merkezinde aç"; a hire (and the other types the center sends to their own
 * page) shows "Onay sayfasında aç". A company without rooms keeps everything.
 * The Inbox harness follows pages/Inbox.test.tsx.
 */

const routerMock = vi.hoisted(() => ({ location: { pathname: "/inbox/mine", search: "", hash: "" }, navigate: vi.fn() }));
const apiMocks = vi.hoisted(() => ({
  approvalsList: vi.fn(),
  joinRequestsList: vi.fn(),
  userDirectoryList: vi.fn(),
  authSession: vi.fn(),
  dashboardSummary: vi.fn(),
  executionWorkspaceSummaries: vi.fn(),
  issuesList: vi.fn(),
  issuesCount: vi.fn(),
  issueLabels: vi.fn(),
  agentsList: vi.fn(),
  heartbeatRunsList: vi.fn(),
  liveRunsForCompany: vi.fn(),
  experimentalSettings: vi.fn(),
  projectsList: vi.fn(),
  departmentsList: vi.fn(),
}));

vi.mock("@/api/approvals", () => ({ approvalsApi: { list: apiMocks.approvalsList } }));
vi.mock("@/api/access", async () => ({
  ...(await vi.importActual<typeof import("@/api/access")>("@/api/access")),
  accessApi: { listJoinRequests: apiMocks.joinRequestsList, listUserDirectory: apiMocks.userDirectoryList },
}));
vi.mock("@/api/auth", () => ({ authApi: { getSession: apiMocks.authSession } }));
vi.mock("@/api/dashboard", () => ({ dashboardApi: { summary: apiMocks.dashboardSummary } }));
vi.mock("@/api/execution-workspaces", () => ({ executionWorkspacesApi: { listSummaries: apiMocks.executionWorkspaceSummaries } }));
vi.mock("@/api/issues", () => ({
  issuesApi: {
    list: apiMocks.issuesList,
    listCompact: apiMocks.issuesList,
    count: apiMocks.issuesCount,
    listLabels: apiMocks.issueLabels,
    retryTask: vi.fn(),
    markRead: vi.fn(),
    markUnread: vi.fn(),
    archiveFromInbox: vi.fn(),
    unarchiveFromInbox: vi.fn(),
  },
}));
vi.mock("@/api/agents", () => ({ agentsApi: { list: apiMocks.agentsList } }));
vi.mock("@/api/heartbeats", () => ({
  heartbeatsApi: { list: apiMocks.heartbeatRunsList, liveRunsForCompany: apiMocks.liveRunsForCompany },
}));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getExperimental: apiMocks.experimentalSettings } }));
vi.mock("@/api/projects", () => ({ projectsApi: { list: apiMocks.projectsList } }));
vi.mock("@/api/departments", () => ({ departmentsApi: { list: apiMocks.departmentsList, decisionCenter: vi.fn() } }));
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompanyId: "company-1" }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("@/context/SidebarContext", () => ({ useSidebar: () => ({ isMobile: false }) }));
vi.mock("@/hooks/useInboxBadge", () => ({
  useDismissedInboxAlerts: () => ({ dismissed: new Set(), dismiss: vi.fn() }),
  useInboxDismissals: () => ({ dismissedAtByKey: new Map(), dismiss: vi.fn() }),
  useReadInboxItems: () => ({ readItems: new Set(), markRead: vi.fn(), markUnread: vi.fn() }),
}));
vi.mock("@/hooks/useIssueExternalObjects", () => ({
  useIssueExternalObjectSummaries: () => ({ summaries: new Map(), isLoading: false, isReady: true }),
}));
vi.mock("@/lib/router", () => ({
  Link: ({ children, className, to, ...props }: ComponentProps<"a"> & { to?: string }) => (
    <a className={className} href={to} {...props}>{children}</a>
  ),
  useLocation: () => routerMock.location,
  useNavigate: () => routerMock.navigate,
}));

import { Inbox } from "@/pages/Inbox";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

async function act(callback: () => void | Promise<void>) {
  let result: void | Promise<void> = undefined;
  flushSync(() => {
    result = callback();
  });
  await result;
}

function approval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: "approval-board",
    companyId: "company-1",
    type: "request_board_approval",
    requestedByAgentId: null,
    requestedByUserId: "local-board",
    status: "pending",
    payload: { title: "Reklam bütçesi artsın mı?" },
    decisionNote: null,
    decidedByUserId: null,
    decidedAt: null,
    createdAt: new Date("2026-11-27T08:00:00.000Z"),
    updatedAt: new Date("2026-11-27T08:00:00.000Z"),
    ...overrides,
  };
}

const hire = approval({ id: "approval-hire", type: "hire_agent", payload: { name: "Yeni ajan" } });

describe("Inbox approval rows with the decision center", () => {
  let container: HTMLDivElement;

  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("paperclip:inbox:group-by", "none");
    for (const mock of Object.values(apiMocks)) mock.mockReset();
    apiMocks.approvalsList.mockResolvedValue([approval(), hire]);
    apiMocks.joinRequestsList.mockResolvedValue([]);
    apiMocks.userDirectoryList.mockResolvedValue({ users: [] });
    apiMocks.authSession.mockResolvedValue({ user: { id: "local-board" }, session: { userId: "local-board" } });
    apiMocks.dashboardSummary.mockResolvedValue({ agents: { error: 0 }, costs: { monthBudgetCents: 0, monthUtilizationPercent: 0 } });
    apiMocks.executionWorkspaceSummaries.mockResolvedValue([]);
    apiMocks.issuesList.mockResolvedValue([]);
    apiMocks.issuesCount.mockResolvedValue({ count: 0 });
    apiMocks.issueLabels.mockResolvedValue([]);
    apiMocks.agentsList.mockResolvedValue([]);
    apiMocks.heartbeatRunsList.mockResolvedValue([]);
    apiMocks.liveRunsForCompany.mockResolvedValue([]);
    apiMocks.experimentalSettings.mockResolvedValue({ enableIsolatedWorkspaces: false, enableStreamlinedUi: true });
    apiMocks.projectsList.mockResolvedValue([]);
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  async function renderInbox(roomsEnabled: boolean) {
    apiMocks.departmentsList.mockResolvedValue({ companyId: "company-1", enabled: roomsEnabled, departments: [], categoryRoutes: {} });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } } });
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Inbox />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain("Yeni ajan");
      expect(apiMocks.departmentsList).toHaveBeenCalled();
      expect(queryClient.isFetching()).toBe(0);
    });
    return root;
  }

  const rowFor = (text: string) =>
    [...container.querySelectorAll("[data-inbox-item]")].find((row) => row.textContent?.includes(text));
  const actionsOf = (row: Element | undefined) =>
    [...(row?.querySelectorAll("button") ?? [])].map((button) => button.textContent).filter((text) => text === "Approve" || text === "Reject");

  it("shows the Karar merkezi link on a board approval row and the approval page link on a hire row", async () => {
    const root = await renderInbox(true);
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid="inbox-approval-center-link"]')).toHaveLength(2));
    const board = rowFor("Reklam bütçesi artsın mı?");
    expect(actionsOf(board)).toEqual([]);
    const link = board?.querySelector('[data-testid="inbox-approval-center-link"] a');
    expect(link?.getAttribute("href")).toBe("/decision-center/approval/approval-board");
    expect(link?.textContent).toContain("Karar merkezinde aç");
    // A hire is answered on its approval page (the runner choice is there), never with one click here.
    const hireRow = rowFor("Yeni ajan");
    expect(actionsOf(hireRow)).toEqual([]);
    const hireLink = hireRow?.querySelector('[data-testid="inbox-approval-center-link"] a');
    expect(hireLink?.getAttribute("href")).toBe("/approvals/approval-hire");
    expect(hireLink?.textContent).toContain("Onay sayfasında aç");
    act(() => root.unmount());
  });

  it("keeps Paperclip's buttons on an approval that was sent back for changes", async () => {
    apiMocks.approvalsList.mockResolvedValue([approval({ status: "revision_requested" }), hire]);
    const root = await renderInbox(true);
    await vi.waitFor(() => expect(container.querySelectorAll('[data-testid="inbox-approval-center-link"]')).toHaveLength(1));
    expect(actionsOf(rowFor("Reklam bütçesi artsın mı?")).length).toBeGreaterThanOrEqual(2);
    act(() => root.unmount());
  });

  it("keeps Approve and Reject on every row for a company without rooms", async () => {
    const root = await renderInbox(false);
    expect(container.querySelector('[data-testid="inbox-approval-center-link"]')).toBeNull();
    expect(actionsOf(rowFor("Reklam bütçesi artsın mı?")).length).toBeGreaterThanOrEqual(2);
    act(() => root.unmount());
  });
});
