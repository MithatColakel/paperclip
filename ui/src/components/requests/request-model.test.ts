import { describe, expect, it } from "vitest";
import type { RequestBoardColumn, RequestCardSummary } from "@paperclipai/shared";
import { countFor, filterColumns, formatDay, initialsOf, waitingLine } from "./request-model";

function card(overrides: Partial<RequestCardSummary> & { id: string }): RequestCardSummary {
  return {
    identifier: null,
    title: overrides.id,
    column: "new",
    status: "todo",
    priority: "medium",
    requester: { userId: "u-member", name: "Member" },
    project: null,
    dueOn: null,
    holder: null,
    progress: { total: 0, done: 0, open: 0 },
    waiting: { count: 0, mine: false, names: [] },
    stalled: false,
    source: "board",
    closedReason: null,
    createdAt: "2026-12-04T10:00:00.000Z",
    updatedAt: "2026-12-04T10:00:00.000Z",
    closedAt: null,
    ...overrides,
  };
}

const t = (key: string, values?: Record<string, unknown>) => (values?.names ? `${key}:${values.names}` : key);

describe("request board model", () => {
  const columns: RequestBoardColumn[] = [
    { key: "new", cards: [card({ id: "a" }), card({ id: "b", requester: { userId: "u-colleague", name: "Colleague" } })] },
    { key: "waiting", cards: [card({ id: "c", waiting: { count: 1, mine: true, names: ["Member"] } })] },
  ];

  it("filters the board for my requests and what waits for me", () => {
    expect(countFor(columns, "all", "u-member")).toBe(3);
    expect(countFor(columns, "mine", "u-member")).toBe(2);
    expect(countFor(columns, "waitingOnMe", "u-colleague")).toBe(1);
    expect(filterColumns(columns, "mine", "u-colleague").map((column) => column.cards.map((item) => item.id))).toEqual([["b"], []]);
    expect(countFor(columns, "mine", null)).toBe(0);
  });

  it("says who a card waits for", () => {
    expect(waitingLine(card({ id: "x" }), t)).toBeNull();
    expect(waitingLine(card({ id: "x", waiting: { count: 2, mine: true, names: ["Member"] } }), t)).toEqual({
      text: "requests.card.waitingMine",
      mine: true,
    });
    expect(waitingLine(card({ id: "x", waiting: { count: 2, mine: false, names: ["Colleague", "owners"] } }), t)).toEqual({
      text: "requests.card.waitingOthers:Colleague, requests.card.owners",
      mine: false,
    });
  });

  it("formats a wanted day without moving it across time zones, and initials", () => {
    expect(formatDay("2026-12-20", "en")).toContain("20");
    expect(formatDay(null, "tr")).toBeNull();
    expect(formatDay("yarın", "tr")).toBeNull();
    expect(initialsOf("örnek kişi")).toBe("ÖK");
    expect(initialsOf("ilker")).toBe("İ");
    expect(initialsOf(null)).toBe("?");
  });
});

describe("answered questions in the conversation", () => {
  const tKey = (key: string) => key;
  it("shows the chosen words and typed text of an answered question", async () => {
    const { answeredQuestionOf, answerText } = await import("./request-model");
    const question = answeredQuestionOf({
      kind: "ask_user_questions",
      status: "answered",
      payload: { questions: [{ id: "q1", prompt: "Hangi ülke?", options: [{ id: "sa", label: "Suudi Arabistan" }, { id: "x", label: "Başka" }] }] },
      result: { answers: [{ questionId: "q1", optionIds: ["sa", "x"], otherText: "Mısır" }] },
      resolvedAt: "2026-12-04T11:05:04.234Z",
    });
    expect(question).toMatchObject({ prompt: "Hangi ülke?", answers: ["Suudi Arabistan", "Başka", "Mısır"], at: "2026-12-04T11:05:04.234Z" });
    expect(answerText(question!, tKey)).toBe("Suudi Arabistan, Başka, Mısır");
    expect(answeredQuestionOf({ kind: "ask_user_questions", status: "pending" })).toBeNull();
    expect(answeredQuestionOf({ kind: "suggest_tasks", status: "accepted" })).toBeNull();
    const confirmation = answeredQuestionOf({ kind: "request_confirmation", status: "rejected", payload: { prompt: "Plan uygun mu?" } });
    expect(answerText(confirmation!, tKey)).toBe("requests.detail.outcomeRejected");
    const empty = answeredQuestionOf({ kind: "ask_user_questions", status: "answered", result: { answers: [] } });
    expect(answerText(empty!, tKey)).toBe("requests.detail.answerEmpty");
  });
});
