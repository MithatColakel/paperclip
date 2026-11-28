// @vitest-environment jsdom

import { act, forwardRef, useImperativeHandle, type ForwardedRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCenterItem, DecisionCenterResponse, IssueDocument } from "@paperclipai/shared";
import type { RequestConfirmationInteraction } from "@/lib/issue-thread-interactions";
import { ThemeProvider } from "@/context/ThemeContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TaskChatInteractionCard } from "@/components/task-chat/TaskChatInteractionCard";
import { TaskChatCompactInteractionCard } from "@/components/task-chat/TaskChatCompactInteractionCard";
import { i18n } from "../../../../i18n";
import { centerDecisionItemsKey } from "./useCenterDecisionItems";
import { makeDecision } from "../../rooms/test-fixtures";

/**
 * Fork hooks in the new task view (UI tour B6): with rooms, a routed pending
 * card shows "Karar merkezinde cevapla" instead of its answer controls, in the
 * thread and in the composer takeover. Everything else renders as upstream.
 */

const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/CompanyContext")>()),
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" } }),
}));
vi.mock("@/components/MarkdownEditor", () => ({
  MarkdownEditor: forwardRef(function MockMarkdownEditor(
    { value, onChange }: { value: string; onChange: (value: string) => void },
    ref: ForwardedRef<unknown>,
  ) {
    useImperativeHandle(ref, () => ({ insertMarkdown: () => {}, focus: () => {} }));
    return <textarea value={value} onChange={(event) => onChange(event.target.value)} />;
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function confirmation(overrides: Partial<RequestConfirmationInteraction> = {}): RequestConfirmationInteraction {
  return {
    id: "confirmation-1",
    companyId: "company-1",
    issueId: "issue-1",
    kind: "request_confirmation",
    title: "Approve the plan",
    summary: "Review and approve the latest plan.",
    status: "pending",
    continuationPolicy: "wake_assignee",
    resolverPolicy: "human_only",
    requestedResolverPolicy: "human_only",
    effectiveResolverPolicy: "human_only",
    resolverPolicyProvenance: "inherited",
    effectiveResolverPolicySource: "requested",
    legacyResolverPolicyAliases: { requested: null, effective: null },
    createdByAgentId: "agent-1",
    createdByUserId: null,
    resolvedByAgentId: null,
    resolvedByUserId: null,
    createdAt: new Date("2026-11-27T08:00:00.000Z"),
    updatedAt: new Date("2026-11-27T08:00:00.000Z"),
    resolvedAt: null,
    payload: { version: 1, prompt: "Approve the plan?" },
    result: null,
    ...overrides,
  };
}

function center(routeId: string | null, overrides: Partial<DecisionCenterItem> = {}): DecisionCenterResponse {
  return {
    companyId: "company-1",
    view: "all",
    items: [
      makeDecision({
        subjectId: "confirmation-1",
        routeId,
        department: routeId ? { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null } : null,
        card: {
          question: "Panel düzeltmesi canlıya çıksın mı?",
          what: "İki hata düzeltildi.",
          why: "QA geçti.",
          ifYes: "Bu akşam çıkar.",
          ifNo: "Bekler.",
        },
        deciders: [{ userId: "u-1", name: "Ayşe" }],
        deadlineAt: new Date(Date.now() + 5 * 60 * 60 * 1000 + 30_000).toISOString(),
        ...overrides,
      }),
    ],
    counts: { mine: 1, all: 1, byDepartment: {}, unrouted: routeId ? 0 : 1 },
  };
}

const PLAN_TARGET = { type: "issue_document" as const, key: "plan", revisionId: "rev-2", revisionNumber: 2, label: "Plan" };

function planDocument(overrides: Partial<IssueDocument> = {}): IssueDocument {
  return {
    id: "doc-plan",
    companyId: "company-1",
    issueId: "issue-1",
    key: "plan",
    title: "Plan",
    format: "markdown",
    body: "# Yayın planı\n\n- Paneli düzelt\n- Testleri çalıştır",
    latestRevisionId: "rev-2",
    latestRevisionNumber: 2,
    createdByAgentId: "agent-1",
    createdByUserId: null,
    updatedByAgentId: "agent-1",
    updatedByUserId: null,
    lockedAt: null,
    lockedByAgentId: null,
    lockedByUserId: null,
    createdAt: new Date("2026-11-27T07:00:00.000Z"),
    updatedAt: new Date("2026-11-27T07:30:00.000Z"),
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(node: ReactNode) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <ThemeProvider>{node}</ThemeProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
}

async function settle() {
  await act(async () => {
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  });
}

const notice = () => container.querySelector('[data-testid="routed-decision-notice"]');
const buttonTexts = () => [...container.querySelectorAll("button")].map((button) => button.textContent?.trim());

describe("routed decisions in the new task view", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    departmentsApi.list.mockReset().mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    departmentsApi.decisionCenter.mockReset().mockResolvedValue(center("route-1"));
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

  it("shows the notice in the composer takeover instead of the answer buttons", async () => {
    const onAcceptInteraction = vi.fn();
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        presentation="takeover"
        onAcceptInteraction={onAcceptInteraction}
        onRejectInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    const text = notice()?.textContent ?? "";
    expect(text).toContain("Bu karar Karar merkezinde");
    expect(text).toContain("Panel düzeltmesi canlıya çıksın mı?");
    expect(text).toContain("Karar veren: Ayşe");
    expect(text).toContain("Kalan süre: 5 sa.");
    expect(notice()?.id).toBe("interaction-confirmation-1");
    const link = notice()?.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/TES/decision-center/interaction/confirmation-1");
    expect(link?.textContent).toContain("Karar merkezinde cevapla");
    expect(buttonTexts()).not.toContain("Approve");
    expect(onAcceptInteraction).not.toHaveBeenCalled();
    // Final review: only this task's open questions are read, not the company's whole list.
    expect(departmentsApi.decisionCenter).toHaveBeenCalledWith("company-1", "all", { issueId: "issue-1" });
  });

  it("shows the short notice in the thread, with who decides and the time left", async () => {
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        showPendingRequest
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    expect(notice()?.tagName).toBe("DIV");
    expect(notice()?.textContent).toContain("Panel düzeltmesi canlıya çıksın mı?");
    expect(notice()?.textContent).toContain("Karar veren: Ayşe");
    expect(notice()?.textContent).toContain("Kalan süre: 5 sa.");
    expect(container.querySelector('[data-testid="task-chat-pending-request"]')).toBeNull();
  });

  it("keeps the plan preview above the short notice of a routed plan confirmation", async () => {
    const planQuestion = confirmation({ payload: { version: 1, prompt: "Approve the plan?", target: PLAN_TARGET } });
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: planQuestion }}
        showPendingRequest
        planDocument={planDocument()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    const preview = container.querySelector('[data-testid="plan-review-preview"]');
    expect(preview?.textContent).toContain("Yayın planı");
    expect(preview!.compareDocumentPosition(notice()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The preview opens the plan, so the notice needs no second plan link.
    expect(notice()?.querySelector('a[href="#document-plan"]')).toBeNull();
  });

  it("links to the plan from the full notice in the composer takeover", async () => {
    const planQuestion = confirmation({ payload: { version: 1, prompt: "Approve the plan?", target: PLAN_TARGET } });
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: planQuestion }}
        presentation="takeover"
        planDocument={planDocument()}
        onAcceptInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    const planLink = notice()?.querySelector('a[href="#document-plan"]');
    expect(planLink?.textContent).toContain("Planı gör");
    expect(container.querySelector('[data-testid="plan-review-preview"]')).toBeNull();
  });

  it("says Karar merkezinde aç to someone who does not decide", async () => {
    departmentsApi.decisionCenter.mockResolvedValue(center("route-1", { viewerCanAnswer: false, isMine: false }));
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    const link = notice()?.querySelector('a[href="/TES/decision-center/interaction/confirmation-1"]');
    expect(link?.textContent).toContain("Karar merkezinde aç");
    expect(notice()?.textContent).toContain("Bu kararı Karar merkezinde karar verenler cevaplar.");
    expect(notice()?.textContent).toContain("Karar veren: Ayşe");
  });

  it("reads the list once more when it was read before the question showed up, whatever the question's own time", async () => {
    // The page holds a list read a minute ago, without the question. The question's own (server) time is even
    // older than that read, as with a browser clock that runs ahead, so its time alone would not ask for a read.
    client.setQueryData(
      centerDecisionItemsKey("company-1", "issue-1"),
      { ...center("route-1"), items: [], counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 } },
      { updatedAt: Date.now() - 60_000 },
    );
    departmentsApi.decisionCenter.mockResolvedValue(center("route-1", { subjectId: "confirmation-2" }));
    await render(
      <TaskChatInteractionCard
        item={{
          id: "interaction:confirmation-2",
          kind: "interaction",
          interaction: confirmation({ id: "confirmation-2", createdAt: new Date(Date.now() - 2 * 60_000) }),
        }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    expect(departmentsApi.decisionCenter).toHaveBeenCalledTimes(1);
    expect(buttonTexts()).not.toContain("Approve");
  });

  it("does not read the list again for a question that is not routed once a current list is back", async () => {
    departmentsApi.decisionCenter.mockResolvedValue({ ...center("route-1"), items: [], counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 } });
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-3", kind: "interaction", interaction: confirmation({ id: "confirmation-3" }) }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(buttonTexts()).toContain("Approve"));
    });
    // The takeover card and the card inside it share the one read: no loop of reads.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(departmentsApi.decisionCenter).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });

  it("guards the compact card itself as well", async () => {
    await render(<TaskChatCompactInteractionCard interaction={confirmation()} presentation="takeover" onAcceptInteraction={vi.fn()} />);
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    expect(buttonTexts()).not.toContain("Approve");
  });

  it("says it is loading instead of flashing buttons while the center list loads", async () => {
    departmentsApi.decisionCenter.mockReturnValue(new Promise(() => {}));
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
      />,
    );
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector('[data-testid="routed-decision-notice-loading"]')).not.toBeNull());
    });
    expect(container.textContent).toContain("Karar bilgisi yükleniyor…");
    expect(buttonTexts()).not.toContain("Approve");
  });

  it("keeps the answer buttons for a question that was not routed (a direct chat, or older than the rooms)", async () => {
    departmentsApi.decisionCenter.mockResolvedValue(center(null));
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(buttonTexts()).toContain("Approve"));
    });
    expect(notice()).toBeNull();
  });

  it("keeps the answer buttons when the center list fails, so answering stays possible", async () => {
    departmentsApi.decisionCenter.mockRejectedValue(new Error("Network down"));
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
      />,
    );
    await settle();
    await act(async () => {
      await vi.waitFor(() => expect(buttonTexts()).toContain("Approve"));
    });
    expect(notice()).toBeNull();
  });

  it("changes nothing for a company without rooms, a question to an agent, or an answered card", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation() }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
      />,
    );
    await settle();
    expect(buttonTexts()).toContain("Approve");
    expect(notice()).toBeNull();
    expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();

    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    client.clear();
    await render(
      <TaskChatInteractionCard
        item={{ id: "interaction:confirmation-1", kind: "interaction", interaction: confirmation({ addresseeAgentId: "agent-2" }) }}
        presentation="takeover"
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
      />,
    );
    await settle();
    expect(notice()).toBeNull();
    expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();

    await render(
      <TaskChatInteractionCard
        item={{
          id: "interaction:confirmation-1",
          kind: "interaction",
          interaction: confirmation({ status: "accepted", resolvedByUserId: "u-1", resolvedAt: new Date("2026-11-27T09:00:00.000Z") }),
        }}
      />,
    );
    await settle();
    expect(notice()).toBeNull();
    expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
  });
});
