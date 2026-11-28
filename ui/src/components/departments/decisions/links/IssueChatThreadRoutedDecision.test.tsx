// @vitest-environment jsdom

import { act, forwardRef, useImperativeHandle, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCenterResponse } from "@paperclipai/shared";
import type { AskUserQuestionsInteraction } from "@/lib/issue-thread-interactions";
import { IssueChatThread } from "@/components/IssueChatThread";
import { i18n } from "../../../../i18n";
import { makeDecision } from "../../rooms/test-fixtures";

/**
 * The classic task thread (UI tour B6, IssueChatThread): with rooms, a routed
 * pending question renders as "Karar merkezinde cevapla"; without rooms it
 * keeps Paperclip's answer controls. IssueChatThread itself has no fork hook:
 * IssueThreadInteractionCard guards itself (its one `useRoutedDecisionNotice`
 * line), and this suite keeps that working inside the thread. The mocks follow
 * IssueChatThread.test.tsx.
 */

const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/CompanyContext")>()),
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" } }),
}));
vi.mock("@assistant-ui/react", () => ({
  AssistantRuntimeProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useAui: () => ({ thread: () => ({ append: vi.fn(async () => undefined) }) }),
}));
vi.mock("@/components/transcript/useLiveRunTranscripts", () => ({
  useLiveRunTranscripts: () => ({ transcriptByRun: new Map(), hasOutputForRun: () => false }),
}));
vi.mock("@/components/MarkdownBody", () => ({
  MarkdownBody: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div>,
}));
vi.mock("@/components/MarkdownEditor", () => ({
  MarkdownEditor: forwardRef(({ value = "", onChange }: { value?: string; onChange?: (value: string) => void }, ref) => {
    useImperativeHandle(ref, () => ({ focus: () => {} }));
    return <textarea aria-label="Issue chat editor" value={value} onChange={(event) => onChange?.(event.target.value)} />;
  }),
}));
vi.mock("@/components/OutputFeedbackButtons", () => ({ OutputFeedbackButtons: () => null }));
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/AgentIconPicker", () => ({ AgentIcon: () => null }));
vi.mock("@/hooks/usePaperclipIssueRuntime", () => ({ usePaperclipIssueRuntime: () => ({}) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function question(overrides: Partial<AskUserQuestionsInteraction> = {}): AskUserQuestionsInteraction {
  return {
    id: "interaction-question-1",
    companyId: "company-1",
    issueId: "issue-1",
    kind: "ask_user_questions",
    title: "Clarify the phase",
    status: "pending",
    continuationPolicy: "wake_assignee",
    createdByAgentId: "agent-1",
    createdByUserId: null,
    resolvedByAgentId: null,
    resolvedByUserId: null,
    createdAt: new Date("2026-11-27T08:00:00.000Z"),
    updatedAt: new Date("2026-11-27T08:00:00.000Z"),
    resolvedAt: null,
    payload: {
      version: 1,
      submitLabel: "Submit answers",
      questions: [
        {
          id: "scope",
          prompt: "Pick one scope",
          selectionMode: "single",
          required: true,
          options: [
            { id: "phase-1", label: "Phase 1" },
            { id: "phase-2", label: "Phase 2" },
          ],
        },
      ],
    },
    result: null,
    resolverPolicy: "human_only",
    requestedResolverPolicy: "human_only",
    effectiveResolverPolicy: "human_only",
    resolverPolicyProvenance: "inherited",
    effectiveResolverPolicySource: "requested",
    legacyResolverPolicyAliases: { requested: null, effective: null },
    ...overrides,
  };
}

const center: DecisionCenterResponse = {
  companyId: "company-1",
  view: "all",
  items: [
    makeDecision({
      subjectId: "interaction-question-1",
      kind: "ask_user_questions",
      category: "marketing",
      department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama", color: null },
      card: { question: "Kış bildirimi hangi metinle gitsin?", what: "İki metin var.", why: "Cuma gidiyor.", ifYes: "Seçtiğin gider.", ifNo: "Bekler." },
      deciders: [{ userId: "u-2", name: "Berk" }],
    }),
  ],
  counts: { mine: 1, all: 1, byDepartment: { pazarlama: 1 }, unrouted: 0 },
};

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function renderThread() {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <IssueChatThread
            comments={[]}
            linkedRuns={[]}
            timelineEvents={[]}
            liveRuns={[]}
            onAdd={async () => {}}
            enableLiveTranscriptPolling={false}
            showComposer={false}
            interactions={[question()]}
            onSubmitInteractionAnswers={vi.fn(async () => undefined)}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
  });
}

const notice = () => container.querySelector('[data-testid="routed-decision-notice"]');
const submitButton = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Submit answers"));

describe("routed decisions in the classic task thread", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    window.scrollTo = vi.fn();
    departmentsApi.list.mockReset();
    departmentsApi.decisionCenter.mockReset().mockResolvedValue(center);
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

  it("shows the notice instead of the question form when the company has rooms", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    await renderThread();
    await act(async () => {
      await vi.waitFor(() => expect(notice()).not.toBeNull());
    });
    expect(notice()?.textContent).toContain("Kış bildirimi hangi metinle gitsin?");
    expect(notice()?.textContent).toContain("Karar veren: Berk");
    expect(notice()?.querySelector("a")?.getAttribute("href")).toBe("/TES/decision-center/interaction/interaction-question-1");
    expect(submitButton()).toBeUndefined();
  });

  it("keeps Paperclip's question form for a company without rooms", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    await renderThread();
    expect(submitButton()).toBeTruthy();
    expect(notice()).toBeNull();
    expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
  });
});
