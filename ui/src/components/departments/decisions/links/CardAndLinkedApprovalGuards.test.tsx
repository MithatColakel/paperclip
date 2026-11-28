// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval, DecisionCenterResponse } from "@paperclipai/shared";
import type { RequestConfirmationInteraction } from "@/lib/issue-thread-interactions";
import { ThemeProvider } from "@/context/ThemeContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IssueThreadInteractionCard } from "@/components/IssueThreadInteractionCard";
import { ApprovalCard } from "@/components/ApprovalCard";
import { i18n } from "../../../../i18n";
import { makeDecision } from "../../rooms/test-fixtures";
import { LinkedApprovalGate } from "./LinkedApprovalGate";

/**
 * The last two places that still answered a routed decision outside the
 * Karar merkezi (UI tour B6, leftovers):
 * - Paperclip's IssueThreadInteractionCard rendered by any caller other than
 *   the center (Skill Studio, the review queue, the attention rows): a routed
 *   pending card shows "Karar merkezinde aç / cevapla"; inside the center (a
 *   fork view) it keeps its controls;
 * - the task page's linked approvals (IssueDetail): a pending approval loses
 *   Approve / Reject and says where it is answered, as the Inbox rows do.
 * Each rule is checked with the switch on and off, and for a company without rooms.
 */

const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/context/CompanyContext")>()),
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" } }),
}));

/** `DECISIONS_ONLY_IN_CENTER` is a constant; off, the hook reads no rooms and says false, as the switch does. */
const forkSwitch = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/fork-decisions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fork-decisions")>();
  return {
    ...actual,
    useDecisionsOnlyInCenter: (companyId: string | null | undefined) =>
      actual.useDecisionsOnlyInCenter(forkSwitch.on ? companyId : null),
  };
});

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

function routedCenter(): DecisionCenterResponse {
  return {
    companyId: "company-1",
    view: "all",
    items: [
      makeDecision({
        subjectId: "confirmation-1",
        routeId: "route-1",
        card: {
          question: "Ödeme ekranı planı onaylansın mı?",
          what: "Plan v2.",
          why: "Testler geçti.",
          ifYes: "Yapıma geçilir.",
          ifNo: "Plan yeniden yazılır.",
        },
        deciders: [{ userId: "u-1", name: "Ayşe" }],
      }),
    ],
    counts: { mine: 1, all: 1, byDepartment: {}, unrouted: 0 },
  };
}

function approval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: "approval-1",
    companyId: "company-1",
    type: "request_board_approval",
    requestedByAgentId: null,
    requestedByUserId: null,
    status: "pending",
    payload: { title: "Bütçe artışı" },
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
const link = (text: string) => [...container.querySelectorAll("a")].find((anchor) => anchor.textContent?.includes(text));

describe("decisions only in the center: the interaction card and the task page's approvals", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    forkSwitch.on = true;
    departmentsApi.list.mockReset().mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    departmentsApi.decisionCenter.mockReset().mockResolvedValue(routedCenter());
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

  describe("Paperclip's interaction card outside the center (Skill Studio and other callers)", () => {
    it("shows 'Karar merkezinde cevapla' instead of the answer buttons for a routed pending card", async () => {
      const onAcceptInteraction = vi.fn();
      await render(
        <IssueThreadInteractionCard interaction={confirmation()} onAcceptInteraction={onAcceptInteraction} onRejectInteraction={vi.fn()} />,
      );
      await settle();
      await act(async () => {
        await vi.waitFor(() => expect(notice()).not.toBeNull());
      });
      expect(notice()?.textContent).toContain("Ödeme ekranı planı onaylansın mı?");
      expect(notice()?.textContent).toContain("Karar veren: Ayşe");
      expect(link("Karar merkezinde cevapla")?.getAttribute("href")).toBe("/TES/decision-center/interaction/confirmation-1");
      expect(buttonTexts()).not.toContain("Approve");
      expect(onAcceptInteraction).not.toHaveBeenCalled();
      // Only that task's open questions are read.
      expect(departmentsApi.decisionCenter).toHaveBeenCalledWith("company-1", "all", { issueId: "issue-1" });
    });

    it("keeps its controls inside the center (a fork view) and reads nothing for the rule", async () => {
      await render(
        <IssueThreadInteractionCard
          interaction={confirmation()}
          forkView={{ compact: true }}
          onAcceptInteraction={vi.fn()}
          onRejectInteraction={vi.fn()}
        />,
      );
      await settle();
      expect(notice()).toBeNull();
      expect(buttonTexts()).toContain("Approve");
      expect(departmentsApi.list).not.toHaveBeenCalled();
      expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    });

    it("keeps the answer buttons for a company without rooms", async () => {
      departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
      await render(<IssueThreadInteractionCard interaction={confirmation()} onAcceptInteraction={vi.fn()} onRejectInteraction={vi.fn()} />);
      await settle();
      expect(buttonTexts()).toContain("Approve");
      expect(notice()).toBeNull();
      expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    });

    it("keeps the answer buttons with the switch off, without reading anything", async () => {
      forkSwitch.on = false;
      await render(<IssueThreadInteractionCard interaction={confirmation()} onAcceptInteraction={vi.fn()} onRejectInteraction={vi.fn()} />);
      await settle();
      expect(buttonTexts()).toContain("Approve");
      expect(notice()).toBeNull();
      expect(departmentsApi.list).not.toHaveBeenCalled();
      expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    });

    it("shows a governed tool card at once and reads nothing: its service never routes it", async () => {
      const toolAction = { version: 1, toolName: "send_email", toolDisplayName: "Send email", risk: "write", previewMarkdown: "To: x" };
      await render(
        <IssueThreadInteractionCard
          interaction={confirmation({ payload: { version: 1, prompt: "Run Send email?", toolAction } as unknown as RequestConfirmationInteraction["payload"] })}
          onAcceptInteraction={vi.fn()}
          onRejectInteraction={vi.fn()}
        />,
      );
      await settle();
      expect(notice()).toBeNull();
      expect(container.querySelector('[data-testid="routed-decision-notice-loading"]')).toBeNull();
      expect(departmentsApi.list).not.toHaveBeenCalled();
      expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    });

    it("keeps the buttons of a question that was not routed, and of an answered card", async () => {
      departmentsApi.decisionCenter.mockResolvedValue({ ...routedCenter(), items: [], counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 } });
      await render(<IssueThreadInteractionCard interaction={confirmation()} onAcceptInteraction={vi.fn()} onRejectInteraction={vi.fn()} />);
      await settle();
      await act(async () => {
        await vi.waitFor(() => expect(buttonTexts()).toContain("Approve"));
      });
      expect(notice()).toBeNull();

      act(() => root.unmount());
      root = createRoot(container);
      departmentsApi.decisionCenter.mockClear();
      await render(
        <IssueThreadInteractionCard
          interaction={confirmation({ status: "accepted", resolvedAt: new Date("2026-11-27T09:00:00.000Z"), resolvedByUserId: "u-1" })}
        />,
      );
      await settle();
      expect(notice()).toBeNull();
      expect(departmentsApi.decisionCenter).not.toHaveBeenCalled();
    });
  });

  describe("the task page's linked approvals (IssueDetail)", () => {
    function gated(target: Approval) {
      return (
        <LinkedApprovalGate approval={target}>
          <ApprovalCard
            approval={target}
            requesterAgent={null}
            onApprove={vi.fn()}
            onReject={vi.fn()}
            detailLink={`/approvals/${target.id}`}
          />
        </LinkedApprovalGate>
      );
    }

    it("sends a pending board approval to the Karar merkezi instead of Approve / Reject", async () => {
      await render(gated(approval()));
      await settle();
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector('[data-testid="linked-approval-gate"]')).not.toBeNull());
      });
      expect(container.querySelector('[data-testid="linked-approval-gate"]')?.getAttribute("data-answer-place")).toBe("center");
      expect(buttonTexts()).not.toContain("Approve");
      expect(buttonTexts()).not.toContain("Reject");
      expect(link("Karar merkezinde aç")?.getAttribute("href")).toBe("/TES/decision-center/approval/approval-1");
      // Paperclip's card itself stays, with its own link to the approval.
      expect(container.textContent).toContain("Bütçe artışı");
      expect(link("View details")?.getAttribute("href")).toBe("/TES/approvals/approval-1");
    });

    it("sends a pending hire to its approval page, where it keeps its buttons", async () => {
      await render(gated(approval({ id: "approval-2", type: "hire_agent", payload: { name: "Tasarım Ajanı" } })));
      await settle();
      await act(async () => {
        await vi.waitFor(() => expect(container.querySelector('[data-answer-place="approval_page"]')).not.toBeNull());
      });
      expect(buttonTexts()).not.toContain("Approve");
      expect(container.textContent).toContain("Ajanın nerede çalışacağını seçmen gerekiyor");
      expect(link("Onay sayfasında aç")?.getAttribute("href")).toBe("/TES/approvals/approval-2");
    });

    it("leaves an approval sent back for changes as it is", async () => {
      await render(gated(approval({ status: "revision_requested" })));
      await settle();
      expect(container.querySelector('[data-testid="linked-approval-gate"]')).toBeNull();
      expect(buttonTexts()).toContain("Approve");
      // Nothing pending, so the rooms are not even read.
      expect(departmentsApi.list).not.toHaveBeenCalled();
    });

    it("keeps Approve / Reject for a company without rooms", async () => {
      departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
      await render(gated(approval()));
      await settle();
      expect(departmentsApi.list).toHaveBeenCalledWith("company-1");
      expect(container.querySelector('[data-testid="linked-approval-gate"]')).toBeNull();
      expect(buttonTexts()).toEqual(expect.arrayContaining(["Approve", "Reject"]));
    });

    it("keeps Approve / Reject with the switch off, without reading the rooms", async () => {
      forkSwitch.on = false;
      await render(gated(approval()));
      await settle();
      expect(container.querySelector('[data-testid="linked-approval-gate"]')).toBeNull();
      expect(buttonTexts()).toEqual(expect.arrayContaining(["Approve", "Reject"]));
      expect(departmentsApi.list).not.toHaveBeenCalled();
    });
  });

  // The two upstream hooks are one condition each; these lines keep them in place on an upstream sync.
  it("keeps the two upstream hooks wired", () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const card = source("../../../IssueThreadInteractionCard.tsx");
    expect(card).toContain("useRoutedDecisionNotice(forkView || shouldHideInteractionCard(interaction) ? null : interaction)");
    const page = source("../../../../pages/IssueDetail.tsx");
    expect(page).toMatch(/<LinkedApprovalGate key=\{approval\.id\} approval=\{approval\}>\s*<ApprovalCard/);
  });
});
