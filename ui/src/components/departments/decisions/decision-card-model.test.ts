import { describe, expect, it } from "vitest";
import type { DecisionCenterItem } from "@paperclipai/shared";
import {
  NO_KEYBOARD_ACTIONS,
  SUMMARY_PREVIEW_CHARS,
  answerModeOf,
  approvalPageHintKey,
  buttonMeaningOf,
  canAnswerInPlace,
  hasForkButtonWords,
  payloadButtonWord,
  clip,
  confirmationExtrasOf,
  confirmationTargetOf,
  decisionQuestion,
  isGovernedConfirmation,
  keyboardActionsOf,
  payloadPrompt,
  pressedOwnWordOf,
  summaryPreview,
  viewerMayAnswer,
} from "./decision-card-model";

function item(overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: "interaction-1",
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-1", identifier: "TES-1", title: "Task" },
    title: null,
    summary: null,
    category: "technical",
    department: null,
    card: null,
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-27T08:00:00.000Z",
    payload: {},
    ...overrides,
  };
}

/** Echoes the key, so the tests see which text was chosen. */
const t = (key: string) => `t:${key}`;

describe("how a card is answered", () => {
  it("follows the server's rule, and isMine on responses without it", () => {
    expect(viewerMayAnswer({ viewerCanAnswer: false, isMine: true })).toBe(false);
    expect(viewerMayAnswer({ viewerCanAnswer: true, isMine: false })).toBe(true);
    expect(viewerMayAnswer({ isMine: true })).toBe(true);
  });

  it("answers confirmations and board approvals with the card's buttons", () => {
    expect(answerModeOf(item())).toBe("buttons");
    expect(answerModeOf(item({ subjectKind: "approval", kind: "request_board_approval", issue: null }))).toBe("buttons");
  });

  it("answers questions, item verdicts, test steps and task suggestions with Paperclip's controls", () => {
    for (const kind of ["ask_user_questions", "request_item_verdicts", "request_checkbox_confirmation", "suggest_tasks"]) {
      expect(answerModeOf(item({ kind })), kind).toBe("resolver");
      expect(canAnswerInPlace(item({ kind })), kind).toBe(true);
    }
  });

  it("sends hires and other approvals that need more input to the approval page", () => {
    for (const kind of ["hire_agent", "budget_override_required", "approve_ceo_strategy"]) {
      expect(answerModeOf(item({ subjectKind: "approval", kind, issue: null })), kind).toBe("approval_page");
      expect(canAnswerInPlace(item({ subjectKind: "approval", kind, issue: null })), kind).toBe(false);
    }
  });

  it("says why each kind of approval opens its page", () => {
    expect(approvalPageHintKey("hire_agent")).toBe("decisionCenter.card.openApprovalHints.hire_agent");
    expect(approvalPageHintKey("approve_ceo_strategy")).toBe("decisionCenter.card.openApprovalHints.approve_ceo_strategy");
    expect(approvalPageHintKey("budget_override_required")).toBe("decisionCenter.card.openApprovalHints.budget_override_required");
    expect(approvalPageHintKey("some_future_type")).toBe("decisionCenter.card.openApprovalHint");
  });

  it("answers any other kind in its task, and nothing for someone who may not answer", () => {
    expect(answerModeOf(item({ kind: "connection_intent" }))).toBe("task");
    expect(answerModeOf(item({ viewerCanAnswer: false }))).toBe("none");
    expect(answerModeOf(item({ viewerCanAnswer: true, issue: null }))).toBe("none");
    expect(canAnswerInPlace(item({ viewerCanAnswer: false }))).toBe(false);
  });

  // Final review: a gated tool call, a secret binding or a connection is never approved blind.
  it("answers governed confirmations with Paperclip's own card, never with the card's buttons or A/R/D", () => {
    const toolAction = {
      version: 1,
      toolName: "send_email",
      toolDisplayName: "Send email",
      appDisplayName: "Gmail",
      risk: "write",
      previewMarkdown: "To: a@example.test",
    };
    for (const payload of [
      { prompt: "Approve?", toolAction },
      { prompt: "Bind?", secretProposal: { version: 1, name: "API_KEY" } },
      { prompt: "Connect?", connectionAuthorization: { version: 1, providerName: "Gmail" } },
    ]) {
      const governed = item({ routeId: null, payload });
      expect(isGovernedConfirmation(governed), JSON.stringify(payload)).toBe(true);
      expect(answerModeOf(governed)).toBe("resolver");
      expect(canAnswerInPlace(governed)).toBe(true);
      expect(keyboardActionsOf(governed)).toEqual(NO_KEYBOARD_ACTIONS);
    }
    // A plain confirmation, with or without a plan or details, keeps the card's buttons ("Değiştir…" stays a request for changes).
    for (const payload of [
      {},
      { prompt: "Plan?", detailsMarkdown: "Read the plan first.", target: { type: "issue_document", key: "plan", revisionId: "r1" } },
      { toolAction: null },
    ]) {
      expect(isGovernedConfirmation(item({ payload })), JSON.stringify(payload)).toBe(false);
      expect(answerModeOf(item({ payload }))).toBe("buttons");
    }
    // Only confirmations: the same keys on another kind change nothing.
    expect(isGovernedConfirmation(item({ kind: "ask_user_questions", payload: { toolAction } }))).toBe(false);
    // Someone who may not answer still gets no controls at all.
    expect(answerModeOf(item({ viewerCanAnswer: false, payload: { toolAction } }))).toBe("none");
  });

  it("offers A, R and D only on cards with the card's own buttons", () => {
    expect(keyboardActionsOf(item())).toEqual({ approve: true, reject: true, change: true, rejectNeedsNote: false });
    expect(keyboardActionsOf(item({ payload: { rejectRequiresReason: true } })).rejectNeedsNote).toBe(true);
    // Fork (design fix): a design proposal's card asks for a reason even without the payload flag.
    expect(keyboardActionsOf(item({ designCard: true })).rejectNeedsNote).toBe(true);
    expect(keyboardActionsOf(item({ designCard: false })).rejectNeedsNote).toBe(false);
    expect(keyboardActionsOf(item({ kind: "ask_user_questions" }))).toEqual(NO_KEYBOARD_ACTIONS);
    expect(keyboardActionsOf(item({ viewerCanAnswer: false }))).toEqual(NO_KEYBOARD_ACTIONS);
    expect(keyboardActionsOf(item({ subjectKind: "approval", kind: "hire_agent", issue: null }))).toEqual(NO_KEYBOARD_ACTIONS);
  });
});

// Final review: a plain confirmation keeps the card's buttons, so what Paperclip's card would show goes in the card.
describe("what a plain confirmation adds to its card", () => {
  const issue = { id: "issue-1", identifier: "TES-1" };

  it("names the document it asks about as Paperclip does, with a safe link", () => {
    expect(confirmationTargetOf({ type: "issue_document", key: "plan", revisionId: "r", revisionNumber: 3 }, issue)).toEqual({
      label: "Plan v3",
      href: "/issues/TES-1#document-plan",
    });
    expect(confirmationTargetOf({ type: "issue_document", key: "spec", revisionId: "r", issueId: "issue-9" }, issue)).toEqual({
      label: "spec",
      href: "/issues/issue-9#document-spec",
    });
    expect(confirmationTargetOf({ type: "custom", key: "github:org/repo:pull:16", label: "PR #16", href: "https://example.test/pull/16" }, issue))
      .toEqual({ label: "PR #16", href: "https://example.test/pull/16" });
    // A custom target without a label is a machine key: nothing to show.
    expect(confirmationTargetOf({ type: "custom", key: "github:org/repo:pull:16" }, issue)).toBeNull();
    // Only app paths and http(s) addresses become links.
    expect(confirmationTargetOf({ type: "custom", key: "x", label: "Kötü", href: "javascript:alert(1)" }, issue)).toEqual({ label: "Kötü", href: null });
    expect(confirmationTargetOf(null, issue)).toBeNull();
    expect(confirmationTargetOf("plan", issue)).toBeNull();
  });

  it("shows the agent's details, the target and, without a decision card, the question's own text", () => {
    const plain = item({
      card: null,
      title: "Yayın yapılsın mı?",
      summary: "Kısa özet.",
      payload: {
        prompt: "5.0.9 sürümü bugün mağazaya gönderilsin mi?",
        detailsMarkdown: "- Testler geçti\n- Notlar hazır",
        target: { type: "issue_document", key: "plan", revisionId: "r", revisionNumber: 2 },
      },
    });
    expect(confirmationExtrasOf(plain, "Yayın yapılsın mı?")).toEqual({
      prompt: "5.0.9 sürümü bugün mağazaya gönderilsin mi?",
      detailsMarkdown: "- Testler geçti\n- Notlar hazır",
      target: { label: "Plan v2", href: "/issues/TES-1#document-plan" },
    });
    // A routed card's own question and rows explain it: its prompt is not repeated; a prompt equal to the question neither.
    const card = { question: "Kart sorusu?", what: "w", why: "y", ifYes: "e", ifNo: "h" };
    expect(confirmationExtrasOf(item({ card, payload: { prompt: "Başka metin?" } }), "Kart sorusu?")).toBeNull();
    expect(confirmationExtrasOf(item({ card: null, payload: { prompt: "Aynı soru?" } }), "Aynı soru?")).toBeNull();
    // Nothing beyond the card, another kind or an approval: nothing to add.
    expect(confirmationExtrasOf(item({ payload: {} }), "Soru?")).toBeNull();
    expect(confirmationExtrasOf(item({ kind: "ask_user_questions", payload: { detailsMarkdown: "x" } }), "Soru?")).toBeNull();
    expect(
      confirmationExtrasOf(item({ subjectKind: "approval", kind: "request_board_approval", issue: null, payload: { detailsMarkdown: "x" } }), "Soru?"),
    ).toBeNull();
  });
});

describe("what a card asks", () => {
  const card = { question: "Kart sorusu?", what: "w", why: "y", ifYes: "e", ifNo: "h" };

  it("asks the card's question first", () => {
    expect(decisionQuestion(item({ card, title: "Başlık" }), t)).toBe("Kart sorusu?");
  });

  it("gives a hire a readable title instead of the new agent's job title", () => {
    expect(decisionQuestion(item({ subjectKind: "approval", kind: "hire_agent", title: "Tasarımcı", issue: null }), t)).toBe(
      "t:decisionCenter.card.approvalTitles.hire_agent",
    );
    expect(decisionQuestion(item({ subjectKind: "approval", kind: "budget_override_required", issue: null }), t)).toBe(
      "t:decisionCenter.card.approvalTitles.budget_override_required",
    );
    expect(decisionQuestion(item({ subjectKind: "approval", kind: "approve_ceo_strategy", title: "Q1 planı", issue: null }), t)).toBe(
      "Q1 planı",
    );
  });

  it("falls back to the title, the question's own prompt, then the summary's first line", () => {
    expect(decisionQuestion(item({ title: "  Başlık  " }), t)).toBe("Başlık");
    expect(decisionQuestion(item({ payload: { prompt: "Sürüm çıksın mı?" } }), t)).toBe("Sürüm çıksın mı?");
    expect(
      decisionQuestion(item({ kind: "ask_user_questions", payload: { questions: [{ id: "q", prompt: "Hangisi?" }] } }), t),
    ).toBe("Hangisi?");
    expect(decisionQuestion(item({ kind: "suggest_tasks" }), t)).toBe("t:decisionCenter.card.suggestTasksTitle");
    expect(decisionQuestion(item({ summary: "İlk satır\nİkinci satır" }), t)).toBe("İlk satır");
    expect(decisionQuestion(item(), t)).toBe("t:decisionCenter.card.untitled");
    expect(payloadPrompt(item({ subjectKind: "approval", payload: { prompt: "x" } }))).toBeNull();
  });
});

describe("an old card's text", () => {
  it("shows at most 300 characters, cut at a word, with a mark", () => {
    const long = `${"kelime ".repeat(80)}son`;
    const preview = summaryPreview({ summary: long }, "Soru?")!;
    expect(preview.clipped).toBe(true);
    expect(preview.text.length).toBeLessThanOrEqual(SUMMARY_PREVIEW_CHARS + 1);
    expect(preview.text.endsWith("kelime…")).toBe(true);
    expect(summaryPreview({ summary: "Kısa özet." }, "Soru?")).toEqual({ text: "Kısa özet.", clipped: false });
    // Nothing more than the question itself.
    expect(summaryPreview({ summary: "Soru?" }, "Soru?")).toBeNull();
    expect(summaryPreview({ summary: "   " }, "Soru?")).toBeNull();
  });

  it("cuts a word without spaces where it must", () => {
    expect(clip("a".repeat(20), 10)).toEqual({ text: `${"a".repeat(10)}…`, clipped: true });
  });
});

// E2 (owner's UX list): "Submitted" alone does not say what it confirms.
describe("what the card's own button words mean", () => {
  const defaults = { accept: "Onayla", reject: "Reddet" };
  const card = { question: "Mesajlar gönderildi mi?", what: "Üç mesaj.", why: "İnceleme bekliyor.", ifYes: "İş kapanır.", ifNo: "Ajan bekler." };

  it("maps the agent's own words to a plain yes and no", () => {
    expect(buttonMeaningOf(item({ payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } }), defaults)).toEqual({
      accept: { label: "Submitted", outcome: null },
      reject: { label: "Not yet", outcome: null },
      fromCard: false,
    });
    // One word of its own is enough; the other button keeps the usual word.
    expect(buttonMeaningOf(item({ payload: { acceptLabel: "Gönderdim" } }), defaults)).toMatchObject({
      accept: { label: "Gönderdim" },
      reject: { label: "Reddet" },
    });
  });

  it("uses what the decision card says happens either way", () => {
    expect(buttonMeaningOf(item({ card, payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } }), defaults)).toEqual({
      accept: { label: "Submitted", outcome: "İş kapanır." },
      reject: { label: "Not yet", outcome: "Ajan bekler." },
      fromCard: true,
    });
    // A card missing one side falls back to the plain yes and no.
    const half = { ...card, ifNo: "  " };
    expect(buttonMeaningOf(item({ card: half, payload: { acceptLabel: "Submitted" } }), defaults)?.fromCard).toBe(false);
  });

  it("says nothing for the usual words, other answer modes or a viewer who may not answer", () => {
    expect(buttonMeaningOf(item(), defaults)).toBeNull();
    expect(buttonMeaningOf(item({ payload: { acceptLabel: " onayla ", rejectLabel: "REDDET" } }), defaults)).toBeNull();
    expect(buttonMeaningOf(item({ payload: { acceptLabel: "   " } }), defaults)).toBeNull();
    expect(buttonMeaningOf(item({ viewerCanAnswer: false, payload: { acceptLabel: "Submitted" } }), defaults)).toBeNull();
    expect(
      buttonMeaningOf(item({ kind: "ask_user_questions", payload: { acceptLabel: "Submitted" } }), defaults),
    ).toBeNull();
    // A governed confirmation is answered with Paperclip's own card, never with these buttons.
    expect(
      buttonMeaningOf(item({ payload: { acceptLabel: "Run", toolAction: { toolName: "send_email" } } }), defaults),
    ).toBeNull();
    expect(
      buttonMeaningOf(item({ subjectKind: "approval", kind: "request_board_approval", issue: null, payload: { acceptLabel: "Pay" } }), defaults),
    ).toBeNull();
  });

  it("treats the fork's own stored pair as its words: translated, never explained as the agent's", () => {
    const stored = { acceptLabel: "Onayla", rejectLabel: "Düzelt" };
    expect(hasForkButtonWords(stored)).toBe(true);
    expect(buttonMeaningOf(item({ payload: stored }), { accept: "Approve", reject: "Reject" })).toBeNull();
    const t = (key: string) => ({ "common.approve": "Approve", "decisionCenter.card.revise": "Revise" })[key] ?? key;
    expect(payloadButtonWord(stored, "acceptLabel", t)).toBe("Approve");
    expect(payloadButtonWord(stored, "rejectLabel", t)).toBe("Revise");
    // Only the exact pair: an agent's own "Düzelt" next to another word stays its own word.
    expect(hasForkButtonWords({ acceptLabel: "Gönderdim", rejectLabel: "Düzelt" })).toBe(false);
    expect(payloadButtonWord({ acceptLabel: "Gönderdim", rejectLabel: "Düzelt" }, "rejectLabel", t)).toBe("Düzelt");
    expect(payloadButtonWord({ acceptLabel: "  " }, "acceptLabel", t)).toBeNull();
    expect(payloadButtonWord(null, "acceptLabel", t)).toBeNull();
  });

  // E4: after the answer, the word that was pressed stays on the card.
  it("keeps the agent's own word that was pressed, never a usual word", () => {
    const both = buttonMeaningOf(item({ payload: { acceptLabel: "Submitted", rejectLabel: "Not yet" } }), defaults);
    expect(pressedOwnWordOf(both, "approved", defaults)).toBe("Submitted");
    expect(pressedOwnWordOf(both, "rejected", defaults)).toBe("Not yet");
    // "Değiştir…" is the usual word, and other endings name no button.
    expect(pressedOwnWordOf(both, "changes_requested", defaults)).toBeNull();
    expect(pressedOwnWordOf(both, "answered", defaults)).toBeNull();
    expect(pressedOwnWordOf(both, "cancelled", defaults)).toBeNull();
    // Only the "no" is the agent's own: a yes reads as usual.
    const ownNo = buttonMeaningOf(item({ payload: { acceptLabel: "onayla", rejectLabel: "Düzelt" } }), defaults);
    expect(pressedOwnWordOf(ownNo, "approved", defaults)).toBeNull();
    expect(pressedOwnWordOf(ownNo, "rejected", defaults)).toBe("Düzelt");
    // No words of its own (or not answered with the card's buttons): nothing to keep.
    expect(pressedOwnWordOf(null, "approved", defaults)).toBeNull();
  });
});
