// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { i18n } from "../../i18n";
import { DecisionCenterCard, outcomeOfAction } from "./DecisionCenterCard";

const departmentsApi = vi.hoisted(() => ({ rejectDecision: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ acceptInteraction: vi.fn(), rejectInteraction: vi.fn() }));
const approvalsApi = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), requestRevision: vi.fn() }));
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/issues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/issues")>()),
  issuesApi,
}));
vi.mock("@/api/approvals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/approvals")>()),
  approvalsApi,
}));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function item(overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: "interaction-1",
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-1", identifier: "TES-4", title: "Kış dikey videosu" },
    title: null,
    summary: null,
    category: "creative",
    department: { id: "room-1", key: "kreatif", name: "Kreatif stüdyo", color: null },
    card: {
      question: "Kış videosu (v2) yayınlansın mı?",
      what: "15 sn dikey video.",
      why: "v1 notları düzeltildi.",
      ifYes: "Kampanyaya girer.",
      ifNo: "Notunla v3 gelir.",
    },
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [{ userId: "user-1", name: "Berfu" }],
    isMine: true,
    createdByAgent: { id: "agent-1", name: "Video Prodüktörü" },
    createdAt: "2026-11-26T08:00:00.000Z",
    payload: {},
    ...overrides,
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await settle();
    }
  }
  throw lastError;
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

async function typeInto(element: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

let container: HTMLDivElement;
let root: Root;

async function renderCard(decision: DecisionCenterItem) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <DecisionCenterCard item={decision} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function button(text: string) {
  const match = [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === text);
  expect(match, `Missing button "${text}"`).toBeTruthy();
  return match as HTMLButtonElement;
}

function answeredStatus() {
  return container.querySelector("[role='status']")?.textContent ?? "";
}

describe("DecisionCenterCard", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.rejectDecision.mockReset().mockResolvedValue({});
    issuesApi.acceptInteraction.mockReset().mockResolvedValue({});
    issuesApi.rejectInteraction.mockReset().mockResolvedValue({});
    approvalsApi.approve.mockReset().mockResolvedValue({});
    approvalsApi.reject.mockReset().mockResolvedValue({});
    approvalsApi.requestRevision.mockReset().mockResolvedValue({});
    pushToast.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("maps each button to the outcome the server records", () => {
    expect(outcomeOfAction({ type: "approve" })).toBe("approved");
    expect(outcomeOfAction({ type: "reject" })).toBe("rejected");
    expect(outcomeOfAction({ type: "change" })).toBe("changes_requested");
  });

  it("'Reddet' is a plain no: no marker, and it says 'Reddedildi'", async () => {
    await renderCard(item());
    await click(button("Reddet"));
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-1", {
        reason: null,
        changesRequested: false,
      }),
    );
    expect(issuesApi.rejectInteraction).not.toHaveBeenCalled();
    await waitFor(() => expect(answeredStatus()).toContain("Reddedildi"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Reddedildi", tone: "success" }));
  });

  it("'Değiştir…' asks for changes with the marker and the note, and says 'Düzeltme istendi'", async () => {
    await renderCard(item());
    await click(button("Değiştir…"));
    expect(button("Değiştir…").getAttribute("aria-expanded")).toBe("true");
    const note = container.querySelector<HTMLTextAreaElement>("#decision-note-interaction-1")!;
    // The cursor is in the note box at once.
    expect(document.activeElement).toBe(note);
    expect(button("Notu gönder").disabled).toBe(true);
    await typeInto(note, "Fiyat satırı büyüsün.");
    await click(button("Notu gönder"));
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-1", {
        reason: "Fiyat satırı büyüsün.",
        changesRequested: true,
      }),
    );
    await waitFor(() => expect(answeredStatus()).toContain("Düzeltme istendi"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Düzeltme istendi", tone: "success" }));
  });

  it("asks for the reason first when the card requires one, and sends it as a plain no", async () => {
    await renderCard(item({ payload: { rejectLabel: "İptal", rejectRequiresReason: true } }));
    // The card's own "no" opens the note box instead of answering at once.
    await click(button("İptal"));
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
    expect(button("İptal").getAttribute("aria-expanded")).toBe("true");
    const note = container.querySelector<HTMLTextAreaElement>("#decision-note-interaction-1")!;
    expect(document.activeElement).toBe(note);
    expect(container.querySelector("label[for='decision-note-interaction-1']")?.textContent).toContain("İptal: nedenini yaz");
    const send = [...container.querySelectorAll("button")].filter((entry) => entry.textContent?.trim() === "İptal");
    // The box's send button carries the card's "no" label too, and waits for a reason.
    expect(send).toHaveLength(2);
    expect(send[1]!.disabled).toBe(true);
    await typeInto(note, "Bütçe bu ay yok.");
    await click(send[1]!);
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-1", {
        reason: "Bütçe bu ay yok.",
        changesRequested: false,
      }),
    );
    await waitFor(() => expect(answeredStatus()).toContain("Reddedildi"));
  });

  it("approves with the card's own button label", async () => {
    await renderCard(item({ payload: { acceptLabel: "Yayınla", rejectLabel: "İptal" } }));
    await click(button("Yayınla"));
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-1", "interaction-1"));
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Onaylandı", tone: "success" }));
  });

  it("answers an approval: reject is rejected, 'Değiştir…' asks for a revision", async () => {
    await renderCard(item({ subjectKind: "approval", subjectId: "approval-1", kind: "request_board_approval", issue: null }));
    await click(button("Değiştir…"));
    await typeInto(container.querySelector<HTMLTextAreaElement>("#decision-note-approval-1")!, "Bütçeyi yarıya indir.");
    await click(button("Notu gönder"));
    await waitFor(() => expect(approvalsApi.requestRevision).toHaveBeenCalledWith("approval-1", "Bütçeyi yarıya indir."));
    await waitFor(() => expect(answeredStatus()).toContain("Düzeltme istendi"));
    expect(approvalsApi.reject).not.toHaveBeenCalled();
  });

  it("answers a plain approval rejection as 'Reddedildi'", async () => {
    await renderCard(item({ subjectKind: "approval", subjectId: "approval-2", kind: "request_board_approval", issue: null }));
    await click(button("Reddet"));
    await waitFor(() => expect(approvalsApi.reject).toHaveBeenCalledWith("approval-2"));
    await waitFor(() => expect(answeredStatus()).toContain("Reddedildi"));
  });
});
