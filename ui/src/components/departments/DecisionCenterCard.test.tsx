// @vitest-environment jsdom

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { ThemeProvider } from "@/context/ThemeContext";
import { i18n } from "../../i18n";
import { DecisionCenterCard, outcomeOfAction, type DecisionCardHandle } from "./DecisionCenterCard";

const departmentsApi = vi.hoisted(() => ({ rejectDecision: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ acceptInteraction: vi.fn(), rejectInteraction: vi.fn() }));
const approvalsApi = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), requestRevision: vi.fn() }));
const pushToast = vi.hoisted(() => vi.fn());
const resolverProps = vi.hoisted(() => ({ last: null as null | Record<string, unknown> }));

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
  // MarkdownBody (a confirmation's details) reads the company softly.
  useOptionalCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));
// Paperclip's own answer controls are tested upstream; here a stand-in shows what the card hands them.
vi.mock("./decisions/DecisionInteractionAnswer", () => ({
  DecisionInteractionAnswer: (props: {
    companyId: string;
    issueId: string;
    interactionId: string;
    onResolved: (outcome: string | null) => void;
  }) => {
    resolverProps.last = props;
    return (
      <button type="button" data-testid="resolver" onClick={() => props.onResolved("answered")}>
        resolver {props.issueId} {props.interactionId}
      </button>
    );
  },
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
    deciders: [{ userId: "user-1", name: "Karar Veren A" }],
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
let client: QueryClient;

async function renderCard(decision: DecisionCenterItem, props: Partial<Parameters<typeof DecisionCenterCard>[0]> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          {/* MarkdownBody (a confirmation's details) reads the theme. */}
          <ThemeProvider>
            <DecisionCenterCard item={decision} {...props} />
          </ThemeProvider>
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

function hasButton(text: string) {
  return [...container.querySelectorAll("button")].some((entry) => entry.textContent?.trim() === text);
}

function link(text: string) {
  const match = [...container.querySelectorAll("a")].find((entry) => entry.textContent?.trim().startsWith(text));
  expect(match, `Missing link "${text}"`).toBeTruthy();
  return match as HTMLAnchorElement;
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
    resolverProps.last = null;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("names no room in a company without rooms: only the decision's type shows", async () => {
    await renderCard(item({ department: null, category: "design" }), { roomless: true });
    expect(container.textContent).not.toContain("Odaya yönlenmemiş");
    expect(container.querySelector('[data-testid="decision-card-type"]')?.textContent).toBe("Tasarım");
    // With rooms, a card no room took still says so.
    await renderCard(item({ department: null, category: "design" }));
    expect(container.textContent).toContain("Odaya yönlenmemiş");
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

  it("approves with the card's own button label, and keeps that word in the answer", async () => {
    await renderCard(item({ payload: { acceptLabel: "Yayınla", rejectLabel: "İptal" } }));
    await click(button("Yayınla"));
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-1", "interaction-1"));
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı · “Yayınla”"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Onaylandı · “Yayınla”", tone: "success" }));
  });

  // E2 (owner's UX list): "Submitted" alone does not say what it confirms, so a line under the buttons does.
  it("says under the buttons what the agent's own words mean, from the card's either-way lines", async () => {
    await renderCard(item({ payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } }));
    const line = container.querySelector<HTMLElement>("[data-testid='decision-button-meaning']")!;
    expect(line.textContent).toBe("“Submitted”: Kampanyaya girer. · “Not yet”: Notunla v3 gelir.");
    // Right under the buttons, and both buttons point to it.
    const submitted = button("Submitted");
    expect(submitted.parentElement!.nextElementSibling).toBe(line);
    expect(submitted.getAttribute("aria-describedby")).toBe(line.id);
    expect(button("Not yet").getAttribute("aria-describedby")).toBe(line.id);
    // The server receives the same answer as before.
    await click(submitted);
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-1", "interaction-1"));
    expect(issuesApi.acceptInteraction.mock.calls[0]).toHaveLength(2);
    // E4: the word that was pressed stays visible in the answer and the toast.
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı · “Submitted”"));
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Onaylandı · “Submitted”" }));
  });

  it("maps the agent's words to a plain yes and no when no card says what happens", async () => {
    await renderCard(
      item({ card: null, title: "Mesajlar gönderildi mi?", payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } }),
    );
    expect(container.querySelector("[data-testid='decision-button-meaning']")?.textContent).toBe(
      "“Submitted”: evet · “Not yet”: hayır — cevabın ajana gider ve iş buna göre devam eder.",
    );
    await click(button("Not yet"));
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-1", { reason: null, changesRequested: false }),
    );
    // Answered: the buttons and their line make way for the answer, which keeps the word that was pressed.
    await waitFor(() => expect(answeredStatus()).toContain("Reddedildi · “Not yet”"));
    expect(container.querySelector("[data-testid='decision-button-meaning']")).toBeNull();
  });

  it("adds no line when the buttons carry the usual words, and the answer reads as usual", async () => {
    await renderCard(item({ payload: { acceptLabel: "Onayla" } }));
    expect(container.querySelector("[data-testid='decision-button-meaning']")).toBeNull();
    expect(button("Onayla").hasAttribute("aria-describedby")).toBe(false);
    await click(button("Onayla"));
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı"));
    expect(answeredStatus()).not.toContain("“");
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Onaylandı" }));
  });

  it("says what the words mean in English too", async () => {
    await i18n.changeLanguage("en");
    try {
      await renderCard(item({ card: null, title: "Sent?", payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } }));
      expect(container.querySelector("[data-testid='decision-button-meaning']")?.textContent).toBe(
        "“Submitted”: yes · “Not yet”: no — your answer goes to the agent, and the work continues from there.",
      );
      await click(button("Submitted"));
      await waitFor(() => expect(answeredStatus()).toContain("Approved · “Submitted”"));
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  // A creative or design version's card carries the fork's own stored words, not the agent's.
  it("shows a version card's stored words in the viewer's language, with no line to explain them", async () => {
    await i18n.changeLanguage("en");
    try {
      await renderCard(item({ payload: { acceptLabel: "Onayla", rejectLabel: "Düzelt" } }));
      expect(hasButton("Approve")).toBe(true);
      expect(hasButton("Revise")).toBe(true);
      expect(hasButton("Onayla")).toBe(false);
      expect(container.querySelector("[data-testid='decision-button-meaning']")).toBeNull();
    } finally {
      await i18n.changeLanguage("tr");
    }
    await renderCard(item({ payload: { acceptLabel: "Onayla", rejectLabel: "Düzelt" } }));
    expect(hasButton("Onayla")).toBe(true);
    expect(hasButton("Düzelt")).toBe(true);
    expect(container.querySelector("[data-testid='decision-button-meaning']")).toBeNull();
  });

  it("a design fix card names its intent, says a no keeps the fix open and always asks for a reason (design fix)", async () => {
    // A card made before the rule: no reason flag in its payload; the design flag alone asks for one.
    await renderCard(
      item({ category: "design", designCard: true, designIntent: "fix", payload: { acceptLabel: "Onayla", rejectLabel: "Düzelt" } }),
    );
    expect(container.querySelector("[data-testid='decision-design-intent']")?.textContent).toBe("Düzeltme");
    const hint = container.querySelector("[data-testid='design-reject-hint']");
    expect(hint?.textContent).toContain("reddedersen kapanmaz");
    expect(button("Düzelt").getAttribute("aria-describedby")).toBe(hint?.id);
    await click(button("Düzelt"));
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
    expect(container.querySelector("label[for='decision-note-interaction-1']")?.textContent).toBe(
      "Neden? Kısaca yaz; tasarımcı yeni sürümü buna göre hazırlar.",
    );
    const send = [...container.querySelectorAll("button")].filter((entry) => entry.textContent?.trim() === "Düzelt");
    expect(send[1]!.disabled).toBe(true);
    await typeInto(container.querySelector<HTMLTextAreaElement>("#decision-note-interaction-1")!, "Kapat düğmesi taşmış.");
    await click(send[1]!);
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-1", {
        reason: "Kapat düğmesi taşmış.",
        changesRequested: false,
      }),
    );
    await waitFor(() => expect(answeredStatus()).toContain("Düzeltme açık kaldı"));
  });

  it("a design change card says a no may close it, and reads its stored 'Reddet' in the viewer's language (design fix)", async () => {
    await renderCard(
      item({ category: "design", designCard: true, designIntent: "change", payload: { acceptLabel: "Onayla", rejectLabel: "Reddet" } }),
    );
    expect(container.querySelector("[data-testid='decision-design-intent']")?.textContent).toBe("Tasarım değişikliği");
    expect(container.querySelector("[data-testid='design-reject-hint']")?.textContent).toContain("kapanabilir");
    // The fork's own words need no "what the words mean" line.
    expect(container.querySelector("[data-testid='decision-button-meaning']")).toBeNull();
    await click(button("Reddet"));
    expect(departmentsApi.rejectDecision).not.toHaveBeenCalled();
    expect(container.querySelector("#decision-note-interaction-1")).not.toBeNull();
    await i18n.changeLanguage("en");
    try {
      await renderCard(
        item({ category: "design", designCard: true, designIntent: "change", payload: { acceptLabel: "Onayla", rejectLabel: "Reddet" } }),
      );
      expect(hasButton("Approve")).toBe(true);
      expect(hasButton("Reject")).toBe(true);
      expect(container.querySelector("[data-testid='decision-design-intent']")?.textContent).toBe("Design change");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("an agent's own 'Reddet' on a card that is no design card stays the agent's word (design fix)", async () => {
    await renderCard(item({ payload: { acceptLabel: "Onayla", rejectLabel: "Reddet" } }));
    expect(container.querySelector("[data-testid='design-reject-hint']")).toBeNull();
    expect(container.querySelector("[data-testid='decision-design-intent']")).toBeNull();
    await click(button("Reddet"));
    // No reason asked: a plain no.
    await waitFor(() =>
      expect(departmentsApi.rejectDecision).toHaveBeenCalledWith("issue-1", "interaction-1", { reason: null, changesRequested: false }),
    );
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

  it("shows the owner rule's order: question, why, what with its pictures, either way, answer, technical details", async () => {
    await renderCard(
      item({
        card: {
          question: "Açılış ekranı bu olsun mu?",
          what: "Yeni açılış ekranı.",
          why: "Eski ekran kurala uymuyor.",
          ifYes: "Ekran yapılır.",
          ifNo: "Yeni hali gelir.",
          technicalDetails: "Çerçeve 3, commit abc.",
        },
        media: [{ attachmentId: "att-1", url: "/api/attachments/att-1/content", contentType: "image/png", caption: "Koyu tema" }],
      }),
    );
    const article = container.querySelector("article")!;
    const order = [...article.querySelectorAll("h2, dt, figure, button, summary")].map((node) =>
      node.tagName === "FIGURE" ? "figure" : node.textContent?.trim(),
    );
    const at = (text: string) => order.indexOf(text);
    expect(at("Açılış ekranı bu olsun mu?")).toBe(0);
    expect(at("Neden")).toBeLessThan(at("Ne öneriyoruz"));
    expect(at("Ne öneriyoruz")).toBeLessThan(at("figure"));
    expect(at("figure")).toBeLessThan(at("Onaylarsan"));
    expect(at("Onaylarsan")).toBeLessThan(at("Reddedersen"));
    expect(at("Reddedersen")).toBeLessThan(at("Onayla"));
    expect(at("Onayla")).toBeLessThan(at("Teknik ayrıntı"));
    // The picture sits under "Ne öneriyoruz", with its caption.
    const whatRow = [...article.querySelectorAll("dt")].find((node) => node.textContent === "Ne öneriyoruz")!.parentElement!;
    expect(whatRow.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/att-1/content");
    expect(whatRow.querySelector("figcaption")?.textContent).toBe("Koyu tema");
    expect(article.querySelector("details")?.hasAttribute("open")).toBe(false);
  });

  it("tells the owner they answer someone else's card as the owner", async () => {
    await renderCard(item({ isMine: false, viewerCanAnswer: true, answeringAsOwner: true }));
    expect(container.textContent).toContain("Sahip olarak cevaplıyorsun");
    expect(hasButton("Onayla")).toBe(true);
  });

  it("follows the server's rule: no buttons when the viewer may not answer, even on their own card", async () => {
    await renderCard(item({ isMine: true, viewerCanAnswer: false }));
    expect(hasButton("Onayla")).toBe(false);
    expect(container.textContent).toContain("Senin kararın değil");
    expect(container.textContent).not.toContain("Sahip olarak cevaplıyorsun");
  });

  it("says plainly that an approval someone else decides is not the viewer's, without a task to comment on", async () => {
    await renderCard(
      item({ subjectKind: "approval", subjectId: "approval-3", kind: "request_board_approval", issue: null, viewerCanAnswer: false }),
    );
    expect(hasButton("Onayla")).toBe(false);
    expect(container.textContent).toContain("Senin kararın değil; odanın sorumluları cevaplar.");
    expect(container.textContent).not.toContain("görevde yorum");
  });

  it("answers a question with Paperclip's controls inside the card and shows it answered", async () => {
    await renderCard(
      item({
        kind: "ask_user_questions",
        card: null,
        title: "Hangi bildirim metni?",
        payload: { version: 1, questions: [{ id: "q", prompt: "Hangisi?" }] },
      }),
    );
    // The fork card keeps its header; the answer controls sit below it.
    expect(container.querySelector("h2")?.textContent).toBe("Hangi bildirim metni?");
    expect(resolverProps.last).toMatchObject({ companyId: "company-1", issueId: "issue-1", interactionId: "interaction-1" });
    expect(hasButton("Onayla")).toBe(false);
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await click(container.querySelector("[data-testid='resolver']")!);
    await waitFor(() => expect(answeredStatus()).toContain("Cevaplandı"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["departments"] });
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Cevaplandı", tone: "success" }));
  });

  it("shows how Paperclip's controls ended the question: a cancel is not an answer", async () => {
    const question = { kind: "ask_user_questions", card: null, title: "Hangi bildirim metni?" };
    await renderCard(item(question));
    const resolved = async (outcome: string | null) => {
      await act(async () => (resolverProps.last!.onResolved as (value: string | null) => void)(outcome));
    };
    await resolved("cancelled");
    await waitFor(() => expect(answeredStatus()).toContain("İptal edildi"));
    expect(answeredStatus()).toContain("Soru iptal edildi");
    expect(answeredStatus()).not.toContain("Cevaplandı");
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "İptal edildi", tone: "info" }));
  });

  it("shows the answer the controls stored, and keeps a question open that still waits", async () => {
    await renderCard(item({ kind: "request_item_verdicts", card: null, title: "Hangi maddeler düzeltilsin?" }));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    // Verdicts for some items only: no answered state, the list refreshes.
    await act(async () => (resolverProps.last!.onResolved as (value: string | null) => void)(null));
    expect(answeredStatus()).toBe("");
    expect(pushToast).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["departments"] });
    expect(container.querySelector("[data-testid='resolver']")).toBeTruthy();
    // The rest given, all approved.
    await act(async () => (resolverProps.last!.onResolved as (value: string | null) => void)("approved"));
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı"));
  });

  it("says why each kind of approval is answered on its page", async () => {
    const approval = (kind: string) =>
      item({ subjectKind: "approval", subjectId: `approval-${kind}`, kind, issue: null, card: null, title: null });
    await renderCard(approval("approve_ceo_strategy"));
    expect(container.querySelector("h2")?.textContent).toBe("Strateji onayı isteniyor");
    expect(container.textContent).toContain("Önce strateji metnini okuman gerekiyor");
    expect(link("Onay sayfasında aç").getAttribute("href")).toBe("/TES/approvals/approval-approve_ceo_strategy");
    await renderCard(approval("budget_override_required"));
    expect(container.textContent).toContain("Bütçe sınırı Maliyetler sayfasından açılır");
    await renderCard(approval("some_future_type"));
    expect(container.textContent).toContain("Bu onay ek bilgi istiyor; onay sayfasında cevaplanır.");
  });

  it("gives a hire a readable title and sends it to the approval page", async () => {
    await renderCard(
      item({
        subjectKind: "approval",
        subjectId: "approval-9",
        kind: "hire_agent",
        issue: null,
        card: null,
        title: "Tasarımcı",
        hireAgentName: "Tasarım Ajanı",
      }),
    );
    expect(container.querySelector("h2")?.textContent).toBe("Yeni ajan işe alma isteği");
    expect(container.textContent).toContain("Ajan: Tasarım Ajanı");
    expect(link("Onay sayfasında aç").getAttribute("href")).toBe("/TES/approvals/approval-9");
    expect(container.textContent).toContain("Ajanın nerede çalışacağını seçmen gerekiyor");
    expect(hasButton("Onayla")).toBe(false);
  });

  it("shows the start of an old card's text and links to its page", async () => {
    const summary = `${"Uzun açıklama ".repeat(40)}son.`;
    await renderCard(item({ card: null, title: "Eski kart sorusu?", summary }));
    const paragraph = [...container.querySelectorAll("p")].find((node) => node.textContent?.includes("Uzun açıklama"))!;
    expect(paragraph.textContent!.length).toBeLessThan(summary.length);
    expect(link("Tamamını gör").getAttribute("href")).toBe("/TES/decision-center/interaction/interaction-1");
    expect(link("Ayrıntı").getAttribute("href")).toBe("/TES/decision-center/interaction/interaction-1");
  });

  // Fork (UI tour B, history-and-integration): on the decision's own page nothing repeats.
  it("on the decision's own page links nowhere else, shows an old card whole and leaves the technical part out", async () => {
    const summary = `${"Uzun açıklama ".repeat(40)}son.`;
    await renderCard(item({ card: null, title: "Eski kart sorusu?", summary }), {
      showDetailLink: false,
      showTechnicalDetails: false,
    });
    const paragraph = [...container.querySelectorAll("p")].find((node) => node.textContent?.includes("Uzun açıklama"))!;
    expect(paragraph.textContent).toContain("son.");
    expect([...container.querySelectorAll("a")].some((entry) => entry.textContent?.trim() === "Tamamını gör")).toBe(false);
    expect([...container.querySelectorAll("a")].some((entry) => entry.textContent?.trim() === "Ayrıntı")).toBe(false);
    // The task link stays.
    expect(link("Görevi aç").getAttribute("href")).toBe("/TES/issues/TES-4");

    await act(async () => root.unmount());
    root = createRoot(container);
    const withDetails = item({ card: { ...item().card!, technicalDetails: "Kodek: h264" } });
    await renderCard(withDetails, { showTechnicalDetails: false });
    expect(container.querySelector("details")).toBeNull();
    expect(container.textContent).not.toContain("Kodek: h264");
    await act(async () => root.unmount());
    root = createRoot(container);
    // By default the card shows both.
    await renderCard(withDetails);
    expect(container.querySelector("details")?.textContent).toContain("Kodek: h264");
    expect(link("Ayrıntı")).toBeTruthy();
  });

  it("asks before a keyboard answer and lets the list send it, A/R/D only where the card has them", async () => {
    const ref = createRef<DecisionCardHandle>();
    const onConfirmAnswer = vi.fn();
    const onCancelAnswer = vi.fn();
    await renderCard(item(), { ref, focused: true, pendingAnswer: "approve", onConfirmAnswer, onCancelAnswer });
    const article = container.querySelector("article")!;
    expect(article.className).toContain("ring-2");
    const alert = container.querySelector("[role='alert']")!;
    expect(alert.textContent).toContain("“Onayla” cevabı gönderilsin mi?");
    expect(alert.textContent).toContain("Enter ya da A");
    await click(button("Evet, gönder"));
    expect(onConfirmAnswer).toHaveBeenCalledTimes(1);
    await click([...alert.querySelectorAll("button")].find((entry) => entry.textContent === "Vazgeç")!);
    expect(onCancelAnswer).toHaveBeenCalledTimes(1);
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();

    expect(ref.current!.keyboardActions()).toEqual({ approve: true, reject: true, change: true, rejectNeedsNote: false });
    await act(async () => ref.current!.openNote("change"));
    expect(document.activeElement).toBe(container.querySelector("#decision-note-interaction-1"));
    await act(async () => ref.current!.answer("approve"));
    await waitFor(() => expect(issuesApi.acceptInteraction).toHaveBeenCalledWith("issue-1", "interaction-1"));
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı"));
    // Answered: no more keyboard answers.
    expect(ref.current!.keyboardActions()).toEqual({ approve: false, reject: false, change: false, rejectNeedsNote: false });
  });

  // Final review: "approve = run" — a gated tool call shows Paperclip's own tool card, never a bare "Onayla".
  it("answers a gated tool call with Paperclip's own card: no card buttons, no keyboard answer", async () => {
    const ref = createRef<DecisionCardHandle>();
    await renderCard(
      item({
        routeId: null,
        department: null,
        card: null,
        title: "Approve tool action",
        summary: "This action needs your approval before it runs.",
        payload: {
          version: 1,
          prompt: "Run Send email?",
          toolAction: { version: 1, toolName: "send_email", toolDisplayName: "Send email", risk: "write", previewMarkdown: "To: x" },
        },
      }),
      { ref },
    );
    expect(resolverProps.last).toMatchObject({ companyId: "company-1", issueId: "issue-1", interactionId: "interaction-1" });
    expect(hasButton("Onayla")).toBe(false);
    expect(hasButton("Reddet")).toBe(false);
    expect(ref.current!.keyboardActions()).toEqual({ approve: false, reject: false, change: false, rejectNeedsNote: false });
    await act(async () => ref.current!.answer("approve"));
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
    // What Paperclip's tool card stored is shown as the ending.
    await act(async () => (resolverProps.last!.onResolved as (value: string | null) => void)("approved"));
    await waitFor(() => expect(answeredStatus()).toContain("Onaylandı"));
  });

  // Final review: a plain confirmation keeps the card's buttons, so its details are shown above them.
  it("shows a plain confirmation's details and the document it asks about above the card's buttons", async () => {
    await renderCard(
      item({
        routeId: null,
        department: null,
        card: null,
        title: "Teknik plan onaylansın mı?",
        payload: {
          version: 1,
          prompt: "Ödeme ekranı planı onaylansın mı?",
          detailsMarkdown: "Önce **plan belgesini** oku.",
          target: { type: "issue_document", key: "spec", revisionId: "rev-3", revisionNumber: 3 },
        },
      }),
    );
    await waitFor(() => expect(container.textContent).toContain("plan belgesini"));
    expect(container.textContent).toContain("Ajanın yazdığı ayrıntılar");
    expect(container.textContent).toContain("Ödeme ekranı planı onaylansın mı?");
    expect(container.textContent).toContain("Neyle ilgili:");
    expect(link("spec v3").getAttribute("href")).toBe("/TES/issues/TES-4#document-spec");
    // The card's own buttons stay, so "Değiştir…" is still a request for changes.
    expect(hasButton("Onayla")).toBe(true);
    expect(hasButton("Değiştir…")).toBe(true);
    expect(resolverProps.last).toBeNull();
  });

  it("offers no keyboard answers on cards answered with Paperclip's controls", async () => {
    const ref = createRef<DecisionCardHandle>();
    await renderCard(item({ kind: "request_item_verdicts" }), { ref });
    expect(ref.current!.keyboardActions().approve).toBe(false);
    await act(async () => ref.current!.answer("approve"));
    expect(issuesApi.acceptInteraction).not.toHaveBeenCalled();
  });
});
