import { describe, expect, it } from "vitest";
import type { MyDecisionItem } from "@paperclipai/shared";
import {
  companyDecisionCenterPath,
  companyDecisionDetailPath,
  companyTaskPath,
  groupByCompany,
  isQuickDecision,
  itemsOfCompany,
  parseMyDecisionsQuery,
  sortByUrgency,
  summarize,
  urgencyRank,
  waitedFor,
  writeMyDecisionsQuery,
} from "./my-decisions-model";

const NOW = new Date("2026-11-28T12:00:00");
const hoursFromNow = (hours: number) => new Date(NOW.getTime() + hours * 60 * 60 * 1000).toISOString();

function item(id: string, overrides: Partial<MyDecisionItem> = {}): MyDecisionItem {
  return {
    companyId: "company-a",
    waitingTaskCount: 1,
    routeId: `route-${id}`,
    subjectKind: "interaction",
    subjectId: id,
    kind: "request_confirmation",
    status: "pending",
    issue: { id: `issue-${id}`, identifier: `KA-${id}`, title: "Görev" },
    title: null,
    summary: null,
    category: "technical",
    department: null,
    card: null,
    urgency: "normal",
    deadlineAt: hoursFromNow(48),
    escalated: false,
    deciders: [],
    isMine: true,
    viewerCanAnswer: true,
    answeringAsOwner: false,
    media: [],
    createdByAgent: null,
    createdAt: hoursFromNow(-2),
    payload: {},
    ...overrides,
  };
}

describe("Kararlarım model", () => {
  it("reads and writes the page state in the address bar", () => {
    expect(parseMyDecisionsQuery(new URLSearchParams(""))).toEqual({ view: "company", company: null, person: null });
    expect(parseMyDecisionsQuery(new URLSearchParams("view=urgency&company=c-1&for=u-1"))).toEqual({
      view: "urgency",
      company: "c-1",
      person: "u-1",
    });
    // An unknown view is the default one.
    expect(parseMyDecisionsQuery(new URLSearchParams("view=other")).view).toBe("company");
    const next = writeMyDecisionsQuery(new URLSearchParams("view=urgency&company=c-1"), { view: "company", person: "u-2" });
    expect(next.toString()).toBe("company=c-1&for=u-2");
    expect(writeMyDecisionsQuery(next, { company: null, person: null }).toString()).toBe("");
  });

  it("ranks a decision by its deadline: time up, due later today, anything else", () => {
    expect(urgencyRank(item("1", { deadlineAt: hoursFromNow(-1) }), NOW)).toBe(0);
    expect(urgencyRank(item("2", { deadlineAt: hoursFromNow(2) }), NOW)).toBe(1);
    expect(urgencyRank(item("3", { deadlineAt: hoursFromNow(30) }), NOW)).toBe(2);
    expect(urgencyRank(item("4", { deadlineAt: null }), NOW)).toBe(2);
  });

  it("lists time-up and due-today decisions first, then the longest waiting", () => {
    const list = sortByUrgency(
      [
        item("young", { createdAt: hoursFromNow(-1) }),
        item("old", { createdAt: hoursFromNow(-90) }),
        item("today", { deadlineAt: hoursFromNow(3), createdAt: hoursFromNow(-1) }),
        item("late", { deadlineAt: hoursFromNow(-5), createdAt: hoursFromNow(-2) }),
      ],
      NOW,
    );
    expect(list.map((entry) => entry.subjectId)).toEqual(["late", "today", "old", "young"]);
  });

  it("puts the company with the most pressing decision on top", () => {
    const groups = groupByCompany(
      [
        item("a-old", { companyId: "company-a", createdAt: hoursFromNow(-100) }),
        item("b-late", { companyId: "company-b", deadlineAt: hoursFromNow(-1) }),
        item("b-new", { companyId: "company-b", createdAt: hoursFromNow(-1) }),
        item("c-new", { companyId: "company-c", createdAt: hoursFromNow(-3) }),
      ],
      NOW,
    );
    expect(groups.map((group) => group.companyId)).toEqual(["company-b", "company-a", "company-c"]);
    expect(groups[0]!.items.map((entry) => entry.subjectId)).toEqual(["b-late", "b-new"]);
    expect(groups[1]!.oldestCreatedAt).toBe(hoursFromNow(-100));
    expect(itemsOfCompany(groups.flatMap((group) => group.items), "company-c").map((entry) => entry.subjectId)).toEqual(["c-new"]);
  });

  it("sums up the list for the tiles", () => {
    const summary = summarize(
      [
        item("1", { companyId: "company-a", deadlineAt: hoursFromNow(-1), waitingTaskCount: 3 }),
        item("2", { companyId: "company-a", deadlineAt: hoursFromNow(1), waitingTaskCount: 0 }),
        item("3", { companyId: "company-b", createdAt: hoursFromNow(-50), waitingTaskCount: 2 }),
      ],
      NOW,
    );
    expect(summary).toMatchObject({ waiting: 3, companiesWithWork: 2, dueOrOverdue: 2, overdue: 1, waitingTasks: 5 });
    expect(summary.oldest?.subjectId).toBe("3");
    expect(summarize([], NOW)).toMatchObject({ waiting: 0, companiesWithWork: 0, oldest: null });
  });

  it("answers only a plain yes or no with nothing more to see here", () => {
    const question = "Soru?";
    expect(isQuickDecision(item("confirm"), question)).toBe(true);
    expect(isQuickDecision(item("board", { subjectKind: "approval", kind: "request_board_approval", issue: null }), question)).toBe(true);
    // A reason, steps or items, an approval page, a governed card or no right to answer: the full card.
    expect(isQuickDecision(item("reason", { payload: { rejectRequiresReason: true } }), question)).toBe(false);
    // Fork (design fix): no one-press "no" on a design proposal's card.
    expect(isQuickDecision(item("design", { designCard: true }), question)).toBe(false);
    expect(isQuickDecision(item("questions", { kind: "ask_user_questions" }), question)).toBe(false);
    expect(isQuickDecision(item("hire", { subjectKind: "approval", kind: "hire_agent", issue: null }), question)).toBe(false);
    expect(isQuickDecision(item("tool", { payload: { toolAction: { app: "x" } } }), question)).toBe(false);
    expect(isQuickDecision(item("viewer", { viewerCanAnswer: false }), question)).toBe(false);
    // Pictures, the agent's details or a document to read are never approved unseen.
    const picture = { attachmentId: "att-1", url: "/api/attachments/att-1/content", contentType: "image/png", caption: null };
    expect(isQuickDecision(item("media", { media: [picture] }), question)).toBe(false);
    expect(isQuickDecision(item("details", { payload: { detailsMarkdown: "Üç adım kontrol edildi." } }), question)).toBe(false);
    expect(isQuickDecision(item("doc", { payload: { target: { type: "issue_document", key: "plan", revisionNumber: 2 } } }), question)).toBe(false);
    // The prompt of a card-less question counts only when it says more than the question shown.
    expect(isQuickDecision(item("same", { payload: { prompt: question } }), question)).toBe(true);
    expect(isQuickDecision(item("more", { payload: { prompt: "Uzun açıklama ve iki koşul." } }), question)).toBe(false);
  });

  it("says how long a decision has waited in its largest whole unit", () => {
    expect(waitedFor(hoursFromNow(0), NOW)).toEqual({ unit: "minute", count: 1 });
    expect(waitedFor(new Date(NOW.getTime() - 25 * 60 * 1000).toISOString(), NOW)).toEqual({ unit: "minute", count: 25 });
    expect(waitedFor(hoursFromNow(-5), NOW)).toEqual({ unit: "hour", count: 5 });
    expect(waitedFor(hoursFromNow(-96), NOW)).toEqual({ unit: "day", count: 4 });
  });

  it("opens each decision in its own company", () => {
    expect(companyDecisionCenterPath("iki")).toBe("/IKI/decision-center");
    expect(companyDecisionDetailPath("IKI", { subjectKind: "approval", subjectId: "ap-1" })).toBe("/IKI/decision-center/approval/ap-1");
    expect(companyTaskPath("IKI", item("1"))).toBe("/IKI/issues/KA-1");
    expect(companyTaskPath("IKI", item("2", { issue: null }))).toBeNull();
  });
});
