// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  pendingAskUserQuestionsInteraction,
  pendingRequestCheckboxConfirmationInteraction,
  pendingRequestItemVerdictsInteraction,
  pendingSuggestedTasksInteraction,
} from "../../../fixtures/issueThreadInteractionFixtures";
import { ThemeProvider } from "../../../context/ThemeContext";
import { TooltipProvider } from "../../ui/tooltip";
import { AttentionInteractionResolver } from "../../AttentionInteractionResolver";
import { IssueThreadInteractionCard } from "../../IssueThreadInteractionCard";
import type { ForkInteractionLabelKey, ForkInteractionView } from "./interaction-fork-view";

/**
 * Fork (UI tour B1/B5): the one optional `forkView` prop of Paperclip's answer
 * controls. Without it they are upstream's (header, English words, cancel
 * reported as resolved); with it the card is compact, in the viewer's words,
 * and a cancel reaches `onCancelled`.
 */

const issuesApi = vi.hoisted(() => ({
  listInteractions: vi.fn(),
  acceptInteraction: vi.fn(),
  rejectInteraction: vi.fn(),
  cancelInteraction: vi.fn(),
  respondToInteraction: vi.fn(),
  submitInteractionVerdicts: vi.fn(),
}));

vi.mock("@/lib/router", () => ({
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
}));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A stand-in for the fork's Turkish words (the real ones come from the fork i18n files). */
const TURKISH: Partial<Record<ForkInteractionLabelKey, string>> = {
  questionNumber: "Soru {{number}}",
  submitHint: "Bitirince bir kez gönder.",
  cancelQuestion: "Soruyu iptal et",
  submitAnswers: "Cevapları gönder",
  other: "Başka bir cevap",
  selectAll: "Hepsini seç",
  clearSelection: "Seçimi temizle",
  approve: "Onayla",
  revise: "Değiştir…",
  reject: "Reddet",
  verdict_approve: "Onayla",
  verdict_reject: "Reddet",
  applyVerdicts: "Kararları uygula ({{count}})",
  acceptDrafts: "Önerilen görevleri aç",
};

const turkishView = (extra: Partial<ForkInteractionView> = {}): ForkInteractionView => ({
  compact: true,
  label: (key, values) => {
    const word = TURKISH[key];
    if (!word) return null;
    return word.replace(/\{\{(\w+)\}\}/g, (match, name: string) => (values && name in values ? String(values[name]) : match));
  },
  ...extra,
});

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let attempt = 0; attempt < 5; attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ThemeProvider>{node}</ThemeProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });
  await settle();
}

function buttonTexts() {
  return [...container.querySelectorAll("button")].map((entry) => entry.textContent?.trim() ?? "");
}

describe("IssueThreadInteractionCard with and without the fork view", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("is upstream's card without the prop: header, title and English controls", async () => {
    await render(
      <IssueThreadInteractionCard interaction={pendingAskUserQuestionsInteraction} onCancelInteraction={vi.fn()} onSubmitInteractionAnswers={vi.fn()} />,
    );
    expect(container.querySelector('[data-testid="interaction-status-badge"]')).toBeTruthy();
    expect(container.textContent).toContain(pendingAskUserQuestionsInteraction.title!);
    expect(container.textContent).toContain("Submit once after you finish the full form.");
    expect(container.textContent).toContain("Question 1");
    expect(container.textContent).toContain("Ask user questions");
    expect(buttonTexts()).toContain("Cancel question");
  });

  it("is compact and in the viewer's words with the prop: no header or title of its own", async () => {
    await render(
      <IssueThreadInteractionCard
        interaction={pendingAskUserQuestionsInteraction}
        onCancelInteraction={vi.fn()}
        onSubmitInteractionAnswers={vi.fn()}
        forkView={turkishView()}
      />,
    );
    expect(container.querySelector('[data-testid="interaction-status-badge"]')).toBeNull();
    expect(container.textContent).not.toContain(pendingAskUserQuestionsInteraction.title!);
    expect(container.textContent).not.toContain("proposed by");
    expect(container.textContent).not.toContain("Ask user questions");
    expect(container.textContent).toContain("Bitirince bir kez gönder.");
    expect(container.textContent).toContain("Soru 1");
    expect(container.textContent).not.toContain("Submit once after you finish the full form.");
    expect(buttonTexts()).toContain("Soruyu iptal et");
    // The agent's own submit label still wins over the fork's word.
    expect(buttonTexts()).toContain(pendingAskUserQuestionsInteraction.payload.submitLabel!);
    // Words the view does not have stay English.
    expect(container.textContent).toContain("Required");
  });

  it("words the checkbox, item verdict and task suggestion controls too", async () => {
    await render(
      <IssueThreadInteractionCard
        interaction={pendingRequestCheckboxConfirmationInteraction}
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
        forkView={turkishView()}
      />,
    );
    expect(buttonTexts()).toEqual(expect.arrayContaining(["Hepsini seç", "Seçimi temizle"]));
    if (!pendingRequestCheckboxConfirmationInteraction.payload.acceptLabel) expect(buttonTexts()).toContain("Onayla");

    await act(async () => root.unmount());
    root = createRoot(container);
    await render(
      <IssueThreadInteractionCard
        interaction={pendingRequestItemVerdictsInteraction}
        onSubmitInteractionVerdicts={vi.fn()}
        forkView={turkishView()}
      />,
    );
    expect(buttonTexts()).toEqual(expect.arrayContaining(["Onayla", "Reddet", "Kararları uygula (0)"]));
    expect(buttonTexts()).not.toContain("Apply 0 decisions");

    await act(async () => root.unmount());
    root = createRoot(container);
    await render(
      <IssueThreadInteractionCard
        interaction={pendingSuggestedTasksInteraction}
        onAcceptInteraction={vi.fn()}
        onRejectInteraction={vi.fn()}
        forkView={turkishView()}
      />,
    );
    expect(buttonTexts()).toEqual(expect.arrayContaining(["Önerilen görevleri aç", "Reddet"]));
  });
});

describe("AttentionInteractionResolver's cancel callback", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    for (const mock of Object.values(issuesApi)) mock.mockReset();
    issuesApi.listInteractions.mockResolvedValue([pendingAskUserQuestionsInteraction]);
    issuesApi.cancelInteraction.mockResolvedValue({ ...pendingAskUserQuestionsInteraction, status: "cancelled" });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const resolverFor = (props: { onResolved: () => void; forkView?: ForkInteractionView }) => (
    <AttentionInteractionResolver
      companyId={pendingAskUserQuestionsInteraction.companyId}
      issueId={pendingAskUserQuestionsInteraction.issueId}
      interactionId={pendingAskUserQuestionsInteraction.id}
      {...props}
    />
  );

  async function cancelQuestion(label: string) {
    const button = [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === label);
    expect(button, label).toBeTruthy();
    await act(async () => button!.click());
    await settle();
  }

  it("reports a cancel as resolved without the prop, as upstream does", async () => {
    const onResolved = vi.fn();
    await render(resolverFor({ onResolved }));
    await cancelQuestion("Cancel question");
    expect(issuesApi.cancelInteraction).toHaveBeenCalledWith(
      pendingAskUserQuestionsInteraction.issueId,
      pendingAskUserQuestionsInteraction.id,
    );
    expect(onResolved).toHaveBeenCalledTimes(1);
  });

  it("reports a cancel to onCancelled with the prop, never as an answer", async () => {
    const onResolved = vi.fn();
    const onCancelled = vi.fn();
    await render(resolverFor({ onResolved, forkView: turkishView({ onCancelled }) }));
    // Compact: the resolver's card has no header of its own.
    expect(container.querySelector('[data-testid="interaction-status-badge"]')).toBeNull();
    await cancelQuestion("Soruyu iptal et");
    expect(onCancelled).toHaveBeenCalledTimes(1);
    expect(onResolved).not.toHaveBeenCalled();
  });
});
