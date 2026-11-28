// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInboxBadge } from "@/hooks/useInboxBadge";
import { ForkShellProvider } from "../../../lib/fork-home";

/**
 * Fork (UI tour A7): inside the fork shell the "Gelen kutusu" badge leaves the
 * approvals out (the Karar merkezi badge counts them); outside it Paperclip's
 * count stays as it is.
 */

const NOW = new Date("2026-11-28T10:00:00.000Z").toISOString();

vi.mock("@/api/approvals", () => ({
  approvalsApi: {
    list: vi.fn(async () => [
      { id: "ap-1", companyId: "company-1", type: "request_board_approval", status: "pending", createdAt: NOW, updatedAt: NOW },
      { id: "ap-2", companyId: "company-1", type: "hire_agent", status: "pending", createdAt: NOW, updatedAt: NOW },
    ]),
  },
}));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: {
    listJoinRequests: vi.fn(async () => [
      { id: "jr-1", companyId: "company-1", status: "pending_approval", createdAt: NOW, updatedAt: NOW },
    ]),
  },
}));
vi.mock("@/api/inboxDismissals", () => ({ inboxDismissalsApi: { list: vi.fn(async () => []) } }));
vi.mock("@/api/auth", () => ({
  authApi: { getSession: vi.fn(async () => ({ user: { id: "u-1" }, session: { userId: "u-1" } })) },
}));
vi.mock("@/api/dashboard", () => ({
  dashboardApi: {
    summary: vi.fn(async () => ({
      companyId: "company-1",
      agents: { active: 1, running: 0, paused: 0, error: 0 },
      tasks: { open: 0, inProgress: 0, blocked: 0, done: 0 },
      costs: { monthSpendCents: 0, monthBudgetCents: 0, monthUtilizationPercent: 0 },
      pendingApprovals: 2,
      budgets: { activeIncidents: 0, pendingApprovals: 0, pausedAgents: 0, pausedProjects: 0 },
      runActivity: [],
    })),
  },
}));
vi.mock("@/api/heartbeats", () => ({ heartbeatsApi: { list: vi.fn(async () => []) } }));
vi.mock("@/api/issues", () => ({ issuesApi: { list: vi.fn(async () => []) } }));
vi.mock("@/hooks/useSharedPolling", () => ({
  useSharedPollingQuery: () => ({ enabled: true, refetchInterval: false, isLeader: true, publish: () => undefined }),
  usePublishSharedQueryData: () => undefined,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe() {
  const badge = useInboxBadge("company-1");
  return <span data-testid="badge">{`${badge.inbox}|${badge.joinRequests}`}</span>;
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function renderBadge(insideShell: boolean) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        {insideShell ? (
          <ForkShellProvider>
            <Probe />
          </ForkShellProvider>
        ) : (
          <Probe />
        )}
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  });
  // The last query result reaches React on a later tick.
  await act(async () => {
    await vi.waitFor(() => expect(container.textContent).not.toBe("0|0"));
  });
  return container.querySelector('[data-testid="badge"]')?.textContent;
}

describe("the inbox badge rule (A7)", () => {
  beforeEach(() => {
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

  it("counts approvals in the inbox badge outside the fork shell (Paperclip's rule)", async () => {
    // Two pending approvals and one join request.
    expect(await renderBadge(false)).toBe("3|1");
  });

  it("leaves approvals out of the inbox badge inside the fork shell", async () => {
    // The join request still counts; the approvals go to the Karar merkezi badge.
    expect(await renderBadge(true)).toBe("1|1");
  });
});
