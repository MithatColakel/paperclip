// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { DecisionInteractionAnswer, interactionAnswerOutcome } from "./DecisionInteractionAnswer";
import { FORK_INTERACTION_LABEL_KEYS, type ForkInteractionView } from "./interaction-fork-view";

const resolver = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
const authApi = vi.hoisted(() => ({ getSession: vi.fn() }));
const agentsApi = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("@/api/auth", () => ({ authApi }));
vi.mock("@/api/agents", () => ({ agentsApi }));
vi.mock("@/components/AttentionInteractionResolver", () => ({
  AttentionInteractionResolver: (props: Record<string, unknown>) => {
    resolver.props = props;
    return <p>controls</p>;
  },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("DecisionInteractionAnswer", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    resolver.props = null;
    authApi.getSession.mockReset().mockResolvedValue({ user: { id: "user-7" }, session: { userId: "user-7" } });
    agentsApi.list.mockReset().mockResolvedValue([{ id: "agent-1", name: "Tasarımcı" }]);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("hands the question to Paperclip's answer controls with the viewer and the agents", async () => {
    const onResolved = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <DecisionInteractionAnswer companyId="company-1" issueId="issue-1" interactionId="interaction-1" onResolved={onResolved} />
        </QueryClientProvider>,
      );
    });
    await settle();
    await settle();
    expect(container.textContent).toBe("controls");
    expect(agentsApi.list).toHaveBeenCalledWith("company-1");
    expect(resolver.props).toMatchObject({
      companyId: "company-1",
      issueId: "issue-1",
      interactionId: "interaction-1",
      currentUserId: "user-7",
    });
    const agentMap = resolver.props!.agentMap as Map<string, { name: string }>;
    expect(agentMap.get("agent-1")?.name).toBe("Tasarımcı");
  });

  it("says how the question ended, read from the question the controls just stored", async () => {
    const onResolved = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <DecisionInteractionAnswer companyId="company-1" issueId="issue-1" interactionId="interaction-1" onResolved={onResolved} />
        </QueryClientProvider>,
      );
    });
    const resolved = (status: string | null) => {
      client.setQueryData(queryKeys.issues.interactions("issue-1"), [
        { id: "other", status: "answered" },
        ...(status ? [{ id: "interaction-1", status }] : []),
      ]);
      act(() => (resolver.props!.onResolved as () => void)());
      return onResolved.mock.lastCall?.[0];
    };
    // "Cancel question" is not an answer.
    expect(resolved("cancelled")).toBe("cancelled");
    expect(resolved("accepted")).toBe("approved");
    expect(resolved("rejected")).toBe("rejected");
    expect(resolved("answered")).toBe("answered");
    // Verdicts for some items only: the question still waits.
    expect(resolved("pending")).toBeNull();
    // Not in the list: an answer, as before.
    expect(resolved(null)).toBe("answered");
  });

  // Fork (UI tour B, history-and-integration): the compact view, the viewer's words and the cancel path.
  it("shows the controls compact and in the viewer's language, and tells a cancel apart", async () => {
    await i18n.changeLanguage("tr");
    const onResolved = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <DecisionInteractionAnswer companyId="company-1" issueId="issue-1" interactionId="interaction-1" onResolved={onResolved} />
        </QueryClientProvider>,
      );
    });
    const view = resolver.props!.forkView as ForkInteractionView;
    expect(view.compact).toBe(true);
    expect(view.label?.("submitAnswers")).toBe("Cevapları gönder");
    expect(view.label?.("cancelQuestion")).toBe("Soruyu iptal et");
    expect(view.label?.("applyVerdicts", { count: 2 })).toBe("Kararları uygula (2)");
    expect(view.label?.("questionNumber", { number: 1 })).toBe("Soru 1");
    // Every word the controls may ask for exists in both languages.
    for (const key of FORK_INTERACTION_LABEL_KEYS) {
      const values = { count: 2, number: 1 };
      expect(view.label?.(key, values), key).toBeTruthy();
    }
    act(() => view.onCancelled?.());
    expect(onResolved).toHaveBeenLastCalledWith("cancelled");

    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      const english = resolver.props!.forkView as ForkInteractionView;
      expect(english.label?.("submitAnswers")).toBe("Send answers");
      for (const key of FORK_INTERACTION_LABEL_KEYS) {
        expect(english.label?.(key, { count: 2, number: 1 }), key).toBeTruthy();
      }
    } finally {
      await act(async () => {
        await i18n.changeLanguage("tr");
      });
    }
  });

  it("maps every stored status to how the card shows it", () => {
    expect(interactionAnswerOutcome("pending")).toBeNull();
    expect(interactionAnswerOutcome("accepted")).toBe("approved");
    expect(interactionAnswerOutcome("rejected")).toBe("rejected");
    expect(interactionAnswerOutcome("cancelled")).toBe("cancelled");
    for (const status of ["answered", "expired", "failed", undefined]) {
      expect(interactionAnswerOutcome(status), String(status)).toBe("answered");
    }
  });
});
