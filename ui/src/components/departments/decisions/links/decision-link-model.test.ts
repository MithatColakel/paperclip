import { describe, expect, it } from "vitest";
import type { AttentionItem } from "@paperclipai/shared";
import { makeDecision } from "../../rooms/test-fixtures";
import {
  approvalAnswerPlace,
  approvalAnsweredInCenter,
  approvalCenterPath,
  approvalPagePath,
  centerAnswersKind,
  centerListMayMissQuestion,
  decisionTimeLeft,
  deciderNames,
  isCenterQuestionCandidate,
  isOwnerOrAdmin,
  leavesForCenter,
  planTargetOf,
  questionCenterPath,
  roomCenterPath,
  routedCenterItem,
  routedPlanDocument,
  systemAlertBadgeCount,
  systemAlertItems,
  systemAlertQueueChips,
  systemAlertQueueCounts,
  systemAlertsQueuePath,
} from "./decision-link-model";

function attention(overrides: Partial<AttentionItem> & Pick<AttentionItem, "sourceKind">): AttentionItem {
  return {
    id: `${overrides.sourceKind}:x`,
    companyId: "company-1",
    subject: { kind: "issue", id: "s-1", companyId: "company-1", title: "Başlık", identifier: null, status: "pending", href: null },
    whyNow: "",
    decisionVerbs: [],
    inlineResolvable: true,
    entryRule: "",
    exitRule: "",
    dedupKey: "x",
    dismissalKey: "x",
    dismissal: null,
    severity: "medium",
    rank: 0,
    activityAt: "2026-11-27T08:00:00.000Z",
    createdAt: "2026-11-27T08:00:00.000Z",
    updatedAt: "2026-11-27T08:00:00.000Z",
    relatedIssue: null,
    project: null,
    workspace: null,
    expiresAt: null,
    ruleKey: null,
    originAgentName: null,
    queues: [],
    shelf: false,
    retentionDays: 30,
    keep: false,
    archivedAt: null,
    retentionVersion: 1,
    decideBy: null,
    decideByAttribution: null,
    snoozedUntil: null,
    detail: null,
    trainingExampleId: null,
    ...overrides,
  };
}

describe("which kinds the decision center answers (its own rule, decision-card-model)", () => {
  it("answers confirmations, questions, item verdicts, test steps and task suggestions in its card", () => {
    for (const kind of [
      "request_confirmation",
      "ask_user_questions",
      "request_item_verdicts",
      "request_checkbox_confirmation",
      "suggest_tasks",
    ]) {
      expect(centerAnswersKind("interaction", kind), kind).toBe(true);
    }
    expect(centerAnswersKind("interaction", "connection_intent")).toBe(false);
  });

  it("answers board approvals in its card and sends the other approval types to the approval page", () => {
    expect(centerAnswersKind("approval", "request_board_approval")).toBe(true);
    for (const type of ["hire_agent", "approve_ceo_strategy", "budget_override_required", "something_new"]) {
      expect(centerAnswersKind("approval", type), type).toBe(false);
    }
  });
});

describe("isCenterQuestionCandidate", () => {
  const question = { id: "q-1", status: "pending", kind: "request_confirmation", addresseeAgentId: null };

  it("takes an open question asked of a person, of a kind the center answers", () => {
    expect(isCenterQuestionCandidate(question)).toBe(true);
  });

  it("leaves answered questions, questions to an agent, unknown kinds and nothing alone", () => {
    expect(isCenterQuestionCandidate({ ...question, status: "accepted" })).toBe(false);
    expect(isCenterQuestionCandidate({ ...question, addresseeAgentId: "agent-1" })).toBe(false);
    expect(isCenterQuestionCandidate({ ...question, kind: "connection_intent" })).toBe(false);
    expect(isCenterQuestionCandidate(null)).toBe(false);
  });

  it("leaves governed confirmations alone: their services never route them", () => {
    expect(isCenterQuestionCandidate({ ...question, payload: { version: 1, prompt: "Run it?" } })).toBe(true);
    for (const governed of [
      { toolAction: { toolName: "send_email" } },
      { secretProposal: { name: "API_KEY" } },
      { connectionAuthorization: { providerName: "Mail" } },
    ]) {
      expect(isCenterQuestionCandidate({ ...question, payload: { version: 1, ...governed } })).toBe(false);
    }
  });
});

describe("routedCenterItem", () => {
  it("finds the question's card only when it was routed to a room", () => {
    const routed = makeDecision({ subjectId: "q-1", routeId: "route-1" });
    const unrouted = makeDecision({ subjectId: "q-2", routeId: null, department: null });
    const approval = makeDecision({ subjectKind: "approval", subjectId: "q-3" });
    const items = [routed, unrouted, approval];
    expect(routedCenterItem(items, "q-1")).toBe(routed);
    // A question in a direct chat, or older than the rooms, has no route: it stays answerable where it is.
    expect(routedCenterItem(items, "q-2")).toBeNull();
    expect(routedCenterItem(items, "q-3")).toBeNull();
    expect(routedCenterItem(undefined, "q-1")).toBeNull();
  });
});

describe("approvalAnsweredInCenter", () => {
  it("is true only for a pending board approval", () => {
    expect(approvalAnsweredInCenter({ status: "pending", type: "request_board_approval" })).toBe(true);
    expect(approvalAnsweredInCenter({ status: "revision_requested", type: "request_board_approval" })).toBe(false);
    expect(approvalAnsweredInCenter({ status: "approved", type: "request_board_approval" })).toBe(false);
    expect(approvalAnsweredInCenter({ status: "pending", type: "hire_agent" })).toBe(false);
    expect(approvalAnsweredInCenter(null)).toBe(false);
  });
});

describe("approvalAnswerPlace", () => {
  it("sends a pending board approval to the center and every other pending type to its own page", () => {
    expect(approvalAnswerPlace({ status: "pending", type: "request_board_approval" })).toBe("center");
    for (const type of ["hire_agent", "approve_ceo_strategy", "budget_override_required", "something_new"]) {
      expect(approvalAnswerPlace({ status: "pending", type }), type).toBe("approval_page");
    }
  });

  it("leaves sent-back and answered approvals as Paperclip shows them", () => {
    expect(approvalAnswerPlace({ status: "revision_requested", type: "hire_agent" })).toBeNull();
    expect(approvalAnswerPlace({ status: "approved", type: "request_board_approval" })).toBeNull();
    expect(approvalAnswerPlace(null)).toBeNull();
  });
});

describe("paths", () => {
  it("opens the detail page, the approval page, the room filter and the system alert queues", () => {
    expect(approvalCenterPath("a-1")).toBe("/decision-center/approval/a-1");
    expect(approvalPagePath("a 1")).toBe("/approvals/a%201");
    expect(questionCenterPath("q 1")).toBe("/decision-center/interaction/q%201");
    expect(roomCenterPath("teknoloji")).toBe("/decision-center?room=teknoloji");
    expect(systemAlertsQueuePath(null)).toBe("/decisions");
    expect(systemAlertsQueuePath("pr reviews")).toBe("/decisions/queues/pr%20reviews");
  });
});

describe("centerListMayMissQuestion", () => {
  const firstSeen = Date.parse("2026-11-27T10:00:00.000Z");

  it("reads the list again only when it was read before this browser first saw the question", () => {
    expect(centerListMayMissQuestion(firstSeen, firstSeen - 1)).toBe(true);
    expect(centerListMayMissQuestion(firstSeen, firstSeen)).toBe(false);
    // Once a read after that moment is back, the answer stays no: no second read, whatever the server's clock says.
    expect(centerListMayMissQuestion(firstSeen, firstSeen + 250)).toBe(false);
  });
});

describe("plan confirmations", () => {
  const planQuestion = {
    kind: "request_confirmation",
    payload: { target: { type: "issue_document", key: "plan", revisionId: "rev-2", revisionNumber: 2 } },
  };
  const plan = { latestRevisionId: "rev-2", latestRevisionNumber: 2 };

  it("knows a confirmation about the task's plan", () => {
    expect(planTargetOf(planQuestion)).toEqual({ revisionId: "rev-2", revisionNumber: 2 });
    expect(planTargetOf({ kind: "request_confirmation", payload: { prompt: "Çıksın mı?" } })).toBeNull();
    expect(planTargetOf({ kind: "request_confirmation", payload: { target: { type: "issue_document", key: "notes" } } })).toBeNull();
    expect(planTargetOf({ kind: "ask_user_questions", payload: planQuestion.payload })).toBeNull();
  });

  it("previews the plan only when the question asks about its latest revision", () => {
    expect(routedPlanDocument(planQuestion, plan)).toBe(plan);
    expect(routedPlanDocument(planQuestion, { latestRevisionId: "rev-3", latestRevisionNumber: 3 })).toBeNull();
    expect(routedPlanDocument(planQuestion, { latestRevisionId: null, latestRevisionNumber: 2 })).toEqual({
      latestRevisionId: null,
      latestRevisionNumber: 2,
    });
    expect(routedPlanDocument(planQuestion, null)).toBeNull();
  });
});

describe("system alerts (the old Decisions page)", () => {
  const approval = attention({
    sourceKind: "approval",
    subject: { kind: "approval", id: "a-1", companyId: "company-1", title: "Bütçe", identifier: null, status: "pending", href: null },
  });
  const sentBack = attention({
    sourceKind: "approval",
    subject: { kind: "approval", id: "a-2", companyId: "company-1", title: "Bütçe", identifier: null, status: "revision_requested", href: null },
  });
  const question = attention({
    sourceKind: "issue_thread_interaction",
    subject: {
      kind: "interaction",
      id: "q-1",
      companyId: "company-1",
      title: "Soru",
      identifier: null,
      status: "pending",
      href: null,
      metadata: { kind: "request_confirmation" },
    },
  });
  const toAgent = attention({
    ...question,
    resolverAudience: {
      requestedResolverPolicy: "human_only",
      effectiveResolverPolicy: "human_only",
      effectiveResolverPolicySource: "requested",
      resolverPolicyProvenance: "inherited",
      addresseeAgentId: "agent-1",
      addresseeName: "Deneme",
      createdByAgentId: null,
      createdByAgentName: null,
    },
  });
  const failedRun = attention({ sourceKind: "failed_run" });
  const joinRequest = attention({ sourceKind: "join_request" });
  const budget = attention({ sourceKind: "budget_alert", createdAt: "2026-11-20T08:00:00.000Z" });
  const agentDecision = attention({ sourceKind: "decision" });

  it("sends approvals and questions to the center and keeps the rest", () => {
    expect(leavesForCenter(approval)).toBe(true);
    expect(leavesForCenter(question)).toBe(true);
    // A question addressed to an agent is agent work; a sent-back approval is not in the center.
    expect(leavesForCenter(toAgent)).toBe(false);
    expect(leavesForCenter(sentBack)).toBe(false);
    for (const item of [failedRun, joinRequest, budget, agentDecision]) expect(leavesForCenter(item)).toBe(false);
  });

  it("filters only while the rule is on", () => {
    const items = [approval, question, failedRun, joinRequest, budget];
    expect(systemAlertItems(items, true)).toEqual([failedRun, joinRequest, budget]);
    expect(systemAlertItems(items, false)).toBe(items);
  });

  it("counts each queue's system alerts and leaves out a queue whose items all moved to the center", () => {
    const inQueue = (item: AttentionItem, ...keys: string[]) => ({ ...item, queues: keys.map((key) => ({ key, title: key })) });
    const dismissedRun = { ...inQueue(failedRun, "ops"), dismissal: { isActive: true } } as AttentionItem;
    const counts = systemAlertQueueCounts([
      inQueue(question, "questions"),
      inQueue(approval, "ops"),
      inQueue(failedRun, "ops", "prs"),
      dismissedRun,
      inQueue(joinRequest, "prs"),
    ]);
    expect(Object.fromEntries(counts)).toEqual({ ops: 1, prs: 2 });

    const queues = [
      { key: "questions", itemCount: 3 },
      { key: "ops", itemCount: 2 },
      { key: "empty", itemCount: 0 },
      { key: "plans", itemCount: 1 },
    ];
    expect(systemAlertQueueChips(queues, counts, null).map(({ queue, count }) => [queue.key, count])).toEqual([
      ["ops", 1],
      ["empty", 0],
    ]);
    // The queue on screen stays, even when its items all moved.
    expect(systemAlertQueueChips(queues, counts, "questions").map(({ queue }) => queue.key)).toEqual(["questions", "ops", "empty"]);
    // Without the feed every queue shows, with no count.
    expect(systemAlertQueueChips(queues, null, null).map(({ count }) => count)).toEqual([null, null, null, null]);
  });

  it("counts system alerts that came up today, like the desk badge", () => {
    const now = Date.parse("2026-11-27T12:00:00.000Z");
    expect(systemAlertBadgeCount([approval, question, failedRun, joinRequest, budget], now)).toBe(2);
    expect(systemAlertBadgeCount([{ ...budget, decideBy: "today" }], now)).toBe(1);
  });
});

describe("isOwnerOrAdmin", () => {
  const base = { source: "session", isInstanceAdmin: false };

  it("knows owners, admins, the local board and instance admins", () => {
    const member = (membershipRole: "owner" | "admin" | "member") => ({
      ...base,
      memberships: [{ companyId: "company-1", membershipRole, status: "active" as const }],
    });
    expect(isOwnerOrAdmin(member("owner"), "company-1")).toBe(true);
    expect(isOwnerOrAdmin(member("admin"), "company-1")).toBe(true);
    expect(isOwnerOrAdmin(member("member"), "company-1")).toBe(false);
    expect(isOwnerOrAdmin(member("owner"), "company-2")).toBe(false);
    expect(isOwnerOrAdmin({ ...base, source: "local_implicit" }, "company-1")).toBe(true);
    expect(isOwnerOrAdmin({ ...base, isInstanceAdmin: true }, "company-1")).toBe(true);
    expect(isOwnerOrAdmin(null, "company-1")).toBeNull();
  });
});

describe("time left and deciders", () => {
  it("says how long a card may wait", () => {
    const now = new Date("2026-11-27T10:00:00.000Z");
    expect(decisionTimeLeft("2026-11-27T12:30:00.000Z", now)).toEqual({ overdue: false, minutes: 150 });
    expect(decisionTimeLeft("2026-11-27T09:00:00.000Z", now)).toEqual({ overdue: true, minutes: 0 });
    expect(decisionTimeLeft(null, now)).toBeNull();
    expect(decisionTimeLeft("not a date", now)).toBeNull();
  });

  it("names the people who decide", () => {
    expect(deciderNames({ deciders: [{ userId: "u-1", name: "Ayşe" }, { userId: "u-2", name: null }, { userId: "u-3", name: "Ali" }] })).toBe(
      "Ayşe, Ali",
    );
    expect(deciderNames({ deciders: [] })).toBe("");
  });
});
