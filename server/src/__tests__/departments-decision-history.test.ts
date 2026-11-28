import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  approvals,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  heartbeatRuns,
  issueApprovals,
  issueComments,
  issueThreadInteractions,
  issueWaitReasons,
  issues,
} from "@paperclipai/db";
import {
  DECISION_FOLLOW_UP_IDLE_HOURS,
  decisionFollowUps,
  type DecisionHistoryItem,
  type DecisionHistoryResponse,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { approvalRoutes } from "../routes/approvals.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import { followUpOf, historyNote, historyOutcome, nextOpenDecision } from "../services/departments/decision-history.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (UI tour B5, history-and-integration): "Verdiğim kararlar" lists the
 * decisions the viewer gave in the window, routed or not, with what happened to
 * the work since ("Sonra ne oldu"), and "Takipte" counts the approved work that
 * is not finished and has not moved for more than a day.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

describe("follow-up rules", () => {
  const now = new Date("2026-11-27T12:00:00.000Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it("names what happened to the task, in order: closed, asked again, waiting for a decision, waiting, idle, started, not started", () => {
    const base = { answeredAt: ago(2 * HOUR_MS), lastActivityAt: ago(HOUR_MS), lastRunAt: null, openDecision: null, now };
    expect(followUpOf({ ...base, task: null })).toEqual({ state: "no_task", idleHours: null, idle: false });
    expect(followUpOf({ ...base, task: { status: "done" } }).state).toBe("done");
    expect(followUpOf({ ...base, task: { status: "cancelled" } }).state).toBe("cancelled");
    expect(followUpOf({ ...base, task: { status: "todo" }, openDecision: "after" }).state).toBe("asked_again");
    expect(followUpOf({ ...base, task: { status: "todo" }, openDecision: "before" }).state).toBe("waiting_decision");
    // A closed task wins over an open card.
    expect(followUpOf({ ...base, task: { status: "done" }, openDecision: "after" }).state).toBe("done");
    expect(followUpOf({ ...base, task: { status: "blocked" } })).toMatchObject({ state: "waiting", idle: false });
    expect(followUpOf({ ...base, task: { status: "in_progress" } }).state).toBe("started");
    expect(followUpOf({ ...base, task: { status: "in_review" } }).state).toBe("started");
    expect(followUpOf({ ...base, task: { status: "todo" } }).state).toBe("not_started");
    // A run started after the answer counts as started, one before it does not.
    expect(followUpOf({ ...base, task: { status: "todo" }, lastRunAt: ago(HOUR_MS) }).state).toBe("started");
    expect(followUpOf({ ...base, task: { status: "todo" }, lastRunAt: ago(3 * HOUR_MS) }).state).toBe("not_started");
    // An approval open again after a request for changes is asked again, even without a task.
    expect(followUpOf({ ...base, task: null, openDecision: "after" })).toEqual({ state: "asked_again", idleHours: null, idle: false });
  });

  it("calls an open task idle after more than 24 hours without an update, comment or run, counted from the answer", () => {
    const idle = followUpOf({
      task: { status: "in_progress" },
      answeredAt: ago(2 * DAY_MS),
      lastActivityAt: ago(3 * DAY_MS),
      lastRunAt: null,
      openDecision: null,
      now,
    });
    // The task last moved before the answer, so the clock starts at the answer.
    expect(idle).toEqual({ state: "idle", idleHours: 48, idle: true });
    const exactly = followUpOf({
      task: { status: "todo" },
      answeredAt: ago(DECISION_FOLLOW_UP_IDLE_HOURS * HOUR_MS),
      lastActivityAt: null,
      lastRunAt: null,
      openDecision: null,
      now,
    });
    expect(exactly).toEqual({ state: "not_started", idleHours: 24, idle: false });
    const justOver = followUpOf({
      task: { status: "todo" },
      answeredAt: ago(DECISION_FOLLOW_UP_IDLE_HOURS * HOUR_MS + MINUTE_MS),
      lastActivityAt: null,
      lastRunAt: null,
      openDecision: null,
      now,
    });
    expect(justOver).toEqual({ state: "idle", idleHours: 24, idle: true });
    // Movement after the answer restarts the clock.
    expect(
      followUpOf({
        task: { status: "in_progress" },
        answeredAt: ago(3 * DAY_MS),
        lastActivityAt: ago(2 * HOUR_MS),
        lastRunAt: null,
        openDecision: null,
        now,
      }),
    ).toEqual({ state: "started", idleHours: 2, idle: false });
    const unmoved = { answeredAt: ago(2 * DAY_MS), lastActivityAt: null, lastRunAt: null, openDecision: null, now };
    // A blocked task still says what it waits for, and is idle too; a closed one or one waiting on a card never is.
    expect(followUpOf({ ...unmoved, task: { status: "blocked" } })).toMatchObject({ state: "waiting", idle: true });
    expect(followUpOf({ ...unmoved, task: { status: "done" } })).toMatchObject({ state: "done", idle: false });
    expect(followUpOf({ ...unmoved, task: { status: "todo" }, openDecision: "after" })).toMatchObject({ state: "asked_again", idle: false });
    expect(followUpOf({ ...unmoved, task: { status: "todo" }, openDecision: "before" })).toMatchObject({
      state: "waiting_decision",
      idle: false,
      idleHours: 48,
    });
    // A blocked task waiting for a date still to come is not idle; once the date passed it is.
    expect(followUpOf({ ...unmoved, task: { status: "blocked" }, waitUntil: new Date(now.getTime() + DAY_MS) })).toMatchObject({
      state: "waiting",
      idle: false,
    });
    expect(followUpOf({ ...unmoved, task: { status: "blocked" }, waitUntil: ago(DAY_MS) })).toMatchObject({ state: "waiting", idle: true });
  });

  it("finds the open card the work waits on: one asked after the answer, else an older one, never the decision itself", () => {
    const answeredAt = ago(DAY_MS);
    const card = (id: string, createdAt: Date) => ({ subjectKind: "interaction" as const, subjectId: id, question: id, createdAt });
    const self = card("self", answeredAt);
    const row = { subjectId: "self", answeredAt, reopened: false };
    expect(nextOpenDecision(row, [], self)).toBeNull();
    // Only the decision itself is open: nothing else waits.
    expect(nextOpenDecision(row, [card("self", ago(2 * DAY_MS))], self)).toBeNull();
    // Asked after the answer: the newest such card.
    expect(
      nextOpenDecision(row, [card("older", ago(3 * DAY_MS)), card("newer", ago(HOUR_MS)), card("newest", ago(MINUTE_MS))], self),
    ).toEqual({ card: card("newest", ago(MINUTE_MS)), asked: "after" });
    // Asked before the answer (an older card, or one asked in parallel): the newest of them.
    expect(nextOpenDecision(row, [card("older", ago(3 * DAY_MS)), card("parallel", ago(DAY_MS + HOUR_MS))], self)).toEqual({
      card: card("parallel", ago(DAY_MS + HOUR_MS)),
      asked: "before",
    });
    // An approval open again waits on itself, as asked again.
    expect(nextOpenDecision({ ...row, reopened: true }, [card("other", ago(MINUTE_MS))], self)).toEqual({ card: self, asked: "after" });
  });

  it("keeps a typed reason as the note, never an answer's Markdown summary", () => {
    expect(historyNote({ version: 1, outcome: "rejected", reason: "  Rengi koyu olsun. " })).toBe("Rengi koyu olsun.");
    expect(historyNote({ rejectionReason: "Daha kısa olsun" })).toBe("Daha kısa olsun");
    expect(historyNote({ cancellationReason: "Gerek kalmadı" })).toBe("Gerek kalmadı");
    expect(historyNote({ answers: [], summaryMarkdown: "**Mavi** seçildi" })).toBeNull();
    expect(historyNote(null)).toBeNull();
    expect(historyNote("text")).toBeNull();
    expect(historyNote({ reason: "x".repeat(600) })).toHaveLength(501);
  });

  it("reads a card that closed without a choice as cancelled", () => {
    expect(historyOutcome("expired")).toBe("cancelled");
    expect(historyOutcome("changes_requested")).toBe("changes_requested");
    expect(historyOutcome(null)).toBeNull();
  });

  it("follows up each unfinished task of an approval once, the idle ones first, the longest idle first", () => {
    const row = (
      id: string,
      task: string | null,
      status: string,
      outcome: DecisionHistoryItem["outcome"],
      idleHours: number | null,
      idle = (idleHours ?? 0) > DECISION_FOLLOW_UP_IDLE_HOURS,
    ) => ({
      subjectId: id,
      outcome,
      answeredAt: "2026-11-26T10:00:00.000Z",
      idleHours,
      idle,
      task: task ? { id: task, identifier: null, title: task, status, assignee: null } : null,
    });
    const followUps = decisionFollowUps([
      row("newer-on-a", "a", "in_progress", "approved", 2),
      row("older-on-a", "a", "in_progress", "approved", 30),
      row("b", "b", "todo", "approved", 50),
      // Asked again: 70 hours, but the next move is the person's, so it is not idle.
      row("asked-again", "e", "todo", "approved", 70, false),
      row("rejected", "c", "todo", "rejected", 90),
      row("done", "d", "done", "approved", 90),
      row("no-task", null, "todo", "approved", null),
    ]);
    expect(followUps.map((entry) => entry.subjectId)).toEqual(["b", "asked-again", "newer-on-a"]);
  });

  // Final review: v3 approved, then v4 rejected on the same task — the old approval is not work to follow.
  it("follows a task only when the person's newest decision on it is an approval", () => {
    const row = (id: string, task: string, outcome: DecisionHistoryItem["outcome"], idleHours: number) => ({
      subjectId: id,
      outcome,
      answeredAt: "2026-11-26T10:00:00.000Z",
      idleHours,
      idle: idleHours > DECISION_FOLLOW_UP_IDLE_HOURS,
      task: { id: task, identifier: null, title: task, status: "in_progress", assignee: null },
    });
    const followUps = decisionFollowUps([
      // Newest answer first: on task "video" v4 was rejected after v3 was approved.
      row("v4-rejected", "video", "rejected", 30),
      row("v3-approved", "video", "approved", 50),
      // On task "banner" a change request came after the approval.
      row("banner-changes", "banner", "changes_requested", 30),
      row("banner-approved", "banner", "approved", 60),
      // On task "copy" the approval is the newest decision, after an older "no".
      row("copy-approved", "copy", "approved", 26),
      row("copy-rejected", "copy", "rejected", 80),
    ]);
    expect(followUps.map((entry) => entry.subjectId)).toEqual(["copy-approved"]);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres decision history tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("decision history and follow-up (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const now = Date.now();
  const ago = (ms: number) => new Date(now - ms);
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}`, outsider: `u-${randomUUID()}` };
  const agentIds = { lead: randomUUID(), builder: randomUUID(), designer: randomUUID(), requester: randomUUID(), otherCompany: randomUUID() };
  const rooms: Record<string, string> = {};
  const tasks: Record<string, string> = {};
  const subjects: Record<string, string> = {};
  let sequence = 0;

  const card = (question: string) => ({
    question,
    what: "Ekrana yeni bir düğme eklenir.",
    why: "Kullanıcılar ayarı bulamıyor.",
    ifYes: "Düğme bu hafta eklenir.",
    ifNo: "Ekran böyle kalır.",
  });

  async function task(name: string, values: Partial<typeof issues.$inferInsert> = {}) {
    sequence += 1;
    const [row] = await db
      .insert(issues)
      .values({
        companyId,
        title: name,
        status: "todo",
        priority: "medium",
        identifier: `HS-${sequence}`,
        assigneeAgentId: agentIds.builder,
        createdAt: ago(10 * DAY_MS),
        updatedAt: ago(5 * DAY_MS),
        ...values,
      })
      .returning();
    tasks[name] = row!.id;
    return row!.id;
  }

  async function answered(
    name: string,
    input: {
      task: string;
      company?: string;
      kind?: string;
      status?: string;
      result?: Record<string, unknown>;
      resolvedBy?: string;
      resolvedAt: Date;
      createdAt?: Date;
      payload?: Record<string, unknown>;
      title?: string | null;
      route?: { question: string; room?: string; category?: string; outcome?: string | null } | null;
    },
  ) {
    const company = input.company ?? companyId;
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId: company,
        issueId: tasks[input.task]!,
        kind: input.kind ?? "request_confirmation",
        status: input.status ?? "accepted",
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
        title: input.title !== undefined ? input.title : input.route ? null : name,
        payload: (input.payload ?? { version: 1, prompt: input.route?.question ?? name }) as never,
        result: (input.result ?? { version: 1, outcome: "accepted" }) as never,
        createdByAgentId: company === companyId ? agentIds.builder : agentIds.otherCompany,
        resolvedByUserId: input.resolvedBy ?? users.member,
        resolvedAt: input.resolvedAt,
        createdAt: input.createdAt ?? new Date(input.resolvedAt.getTime() - HOUR_MS),
        updatedAt: input.resolvedAt,
      })
      .returning({ id: issueThreadInteractions.id });
    subjects[name] = row!.id;
    if (input.route) {
      await db.insert(decisionRoutes).values({
        companyId: company,
        subjectKind: "interaction",
        subjectId: row!.id,
        issueId: tasks[input.task]!,
        departmentId: rooms[input.route.room ?? "teknoloji"] ?? null,
        category: input.route.category ?? "technical",
        card: card(input.route.question),
        deadlineAt: new Date(input.resolvedAt.getTime() + DAY_MS),
        deciderUserIds: [users.member],
        outcome: input.route.outcome === undefined ? "approved" : input.route.outcome,
        createdAt: input.createdAt ?? new Date(input.resolvedAt.getTime() - HOUR_MS),
      });
    }
    return row!.id;
  }

  async function pendingCard(name: string, taskName: string, createdAt: Date, route?: { question: string }) {
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId,
        issueId: tasks[taskName]!,
        kind: "request_confirmation",
        status: "pending",
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
        title: route ? null : name,
        payload: { version: 1, prompt: route?.question ?? name } as never,
        createdByAgentId: agentIds.builder,
        createdAt,
        updatedAt: createdAt,
      })
      .returning({ id: issueThreadInteractions.id });
    subjects[name] = row!.id;
    if (route) {
      await db.insert(decisionRoutes).values({
        companyId,
        subjectKind: "interaction",
        subjectId: row!.id,
        issueId: tasks[taskName]!,
        departmentId: rooms.teknoloji!,
        category: "technical",
        card: card(route.question),
        deadlineAt: new Date(createdAt.getTime() + DAY_MS),
        deciderUserIds: [users.member],
        createdAt,
      });
    }
    return row!.id;
  }

  async function decidedApproval(
    name: string,
    input: {
      type?: string;
      status: string;
      decidedAt: Date;
      decidedBy?: string;
      note?: string | null;
      payload?: Record<string, unknown>;
      linkTask?: string;
      route?: { question: string; room?: string; category?: string; task?: string } | null;
    },
  ) {
    const [row] = await db
      .insert(approvals)
      .values({
        companyId,
        type: input.type ?? "request_board_approval",
        status: input.status,
        payload: (input.payload ?? { title: name }) as never,
        requestedByAgentId: agentIds.builder,
        decidedByUserId: input.decidedBy ?? users.member,
        decidedAt: input.decidedAt,
        decisionNote: input.note ?? null,
        createdAt: new Date(input.decidedAt.getTime() - HOUR_MS),
        updatedAt: input.decidedAt,
      })
      .returning({ id: approvals.id });
    subjects[name] = row!.id;
    if (input.linkTask) {
      await db.insert(issueApprovals).values({ companyId, issueId: tasks[input.linkTask]!, approvalId: row!.id });
    }
    if (input.route) {
      await db.insert(decisionRoutes).values({
        companyId,
        subjectKind: "approval",
        subjectId: row!.id,
        issueId: input.route.task ? tasks[input.route.task]! : null,
        departmentId: rooms[input.route.room ?? "teknoloji"] ?? null,
        category: input.route.category ?? "budget",
        card: card(input.route.question),
        deadlineAt: input.decidedAt,
        deciderUserIds: [users.member],
        outcome: null,
        createdAt: new Date(input.decidedAt.getTime() - HOUR_MS),
      });
    }
    return row!.id;
  }

  /** An open board approval on a task, routed to the member (Teknoloji), asked three hours ago. */
  async function pendingApproval(name: string, input: { task: string; question: string }) {
    const [row] = await db
      .insert(approvals)
      .values({
        companyId,
        type: "request_board_approval",
        status: "pending",
        payload: { title: name } as never,
        requestedByAgentId: agentIds.requester,
        createdAt: ago(3 * HOUR_MS),
        updatedAt: ago(3 * HOUR_MS),
      })
      .returning({ id: approvals.id });
    subjects[name] = row!.id;
    await db.insert(issueApprovals).values({ companyId, issueId: tasks[input.task]!, approvalId: row!.id });
    await db.insert(decisionRoutes).values({
      companyId,
      subjectKind: "approval",
      subjectId: row!.id,
      issueId: tasks[input.task]!,
      departmentId: rooms.teknoloji!,
      category: "budget",
      card: card(input.question),
      deadlineAt: new Date(now + DAY_MS),
      deciderUserIds: [users.member],
      createdAt: ago(3 * HOUR_MS),
    });
    return row!.id;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-decision-history-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "History test", issuePrefix: `H${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: otherCompanyId, name: "Other", issuePrefix: `O${otherCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    const stamp = new Date(now);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: stamp, updatedAt: stamp })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: otherCompanyId, principalType: "user", principalId: users.outsider, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agentIds.lead, companyId, name: "Teknoloji Yöneticisi", role: "pm", status: "idle" },
      { id: agentIds.builder, companyId, name: "Panel Ajanı", role: "engineer", status: "idle" },
      { id: agentIds.designer, companyId, name: "Tasarım Ajanı", role: "designer", status: "idle" },
      // Asks the board approvals the routes decide; paused, so an approval wakes no run in the test.
      { id: agentIds.requester, companyId, name: "Bütçe Ajanı", role: "general", status: "paused" },
      { id: agentIds.otherCompany, companyId: otherCompanyId, name: "Other agent", role: "general", status: "idle" },
    ]);
    const depts = departmentService(db);
    const list = await depts.applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "teknoloji", userId: users.member, role: "decider" },
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
      ],
      leads: [{ roomKey: "teknoloji", agentId: agentIds.lead }],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    await depts.setAgents((await depts.getById(rooms.teknoloji!))!, [agentIds.lead, agentIds.builder]);

    // Work in progress, moved two hours ago.
    await task("Başlayan iş", { status: "in_progress", updatedAt: ago(2 * HOUR_MS) });
    await answered("started", { task: "Başlayan iş", resolvedAt: ago(5 * HOUR_MS), route: { question: "Düğme eklensin mi?" } });
    // Finished work.
    await task("Biten iş", { status: "done", updatedAt: ago(DAY_MS) });
    await answered("done", { task: "Biten iş", resolvedAt: ago(3 * DAY_MS), route: { question: "Rapor sayfası açılsın mı?" } });
    // Approved two days ago; the task has not moved since.
    await task("Bekleyen iş", { status: "todo", updatedAt: ago(3 * DAY_MS) });
    await answered("idle", {
      task: "Bekleyen iş",
      resolvedAt: ago(2 * DAY_MS + 30 * MINUTE_MS),
      route: { question: "Ayarlar sayfası yenilensin mi?" },
    });
    // Blocked on a device test for 30 hours.
    await task("Takılan iş", { status: "blocked", updatedAt: ago(30 * HOUR_MS) });
    await db.insert(issueWaitReasons).values({
      companyId,
      issueId: tasks["Takılan iş"]!,
      kind: "device",
      note: "Telefonda cihaz testi bekleniyor.",
    });
    await answered("waiting", { task: "Takılan iş", resolvedAt: ago(2 * DAY_MS), route: { question: "Yeni sürüm denensin mi?" } });
    // "Change it", and the agent asked again.
    await task("Tekrar sorulan iş", { status: "todo", updatedAt: ago(4 * HOUR_MS) });
    await answered("changes", {
      task: "Tekrar sorulan iş",
      status: "rejected",
      result: { version: 1, outcome: "rejected", reason: "Rengi koyu olsun." },
      resolvedAt: ago(DAY_MS),
      route: { question: "Bu renk olsun mu?", outcome: "changes_requested" },
    });
    await pendingCard("asked-again", "Tekrar sorulan iş", ago(5 * HOUR_MS), { question: "Koyu renk olsun mu?" });
    // Cancelled work, after a plain "no".
    await task("İptal edilen iş", { status: "cancelled", updatedAt: ago(DAY_MS) });
    await answered("rejected", {
      task: "İptal edilen iş",
      status: "rejected",
      result: { version: 1, outcome: "rejected" },
      resolvedAt: ago(2 * DAY_MS),
      route: { question: "Eski ekran kaldırılsın mı?", outcome: "rejected" },
    });
    // Approved 30 hours ago; a comment two hours ago and a run since the answer: started, not idle.
    await task("Yorumlu iş", { status: "todo", updatedAt: ago(3 * DAY_MS) });
    await answered("commented", { task: "Yorumlu iş", resolvedAt: ago(30 * HOUR_MS), route: { question: "Yardım metni eklensin mi?" } });
    await db.insert(issueComments).values({
      companyId,
      issueId: tasks["Yorumlu iş"]!,
      body: "Başladım.",
      authorAgentId: agentIds.builder,
      createdAt: ago(2 * HOUR_MS),
      updatedAt: ago(2 * HOUR_MS),
    });
    await db.insert(heartbeatRuns).values({
      companyId,
      agentId: agentIds.builder,
      invocationSource: "on_demand",
      status: "succeeded",
      issueId: tasks["Yorumlu iş"]!,
      startedAt: ago(20 * HOUR_MS),
      createdAt: ago(20 * HOUR_MS),
    });
    // An unrouted question the member answered (a reply, not a yes or no).
    await task("Soru işi", { status: "in_progress", updatedAt: ago(HOUR_MS), assigneeAgentId: agentIds.designer });
    await answered("answered", {
      task: "Soru işi",
      kind: "ask_user_questions",
      status: "answered",
      payload: {
        version: 1,
        questions: [{ id: "q", prompt: "Hangi renk?", selectionMode: "single", options: [{ id: "a", label: "Mavi" }] }],
      },
      result: { version: 1, answers: [{ questionId: "q", optionIds: ["a"] }] },
      resolvedAt: ago(3 * HOUR_MS),
      // No title: the question is read from the card's first question.
      title: null,
      route: null,
    });
    // A question the member cancelled.
    await answered("cancelled-question", {
      task: "Soru işi",
      kind: "ask_user_questions",
      status: "cancelled",
      payload: {
        version: 1,
        questions: [{ id: "q", prompt: "Hangi yazı tipi?", selectionMode: "single", options: [{ id: "a", label: "A" }] }],
      },
      result: { version: 1, cancelled: true },
      resolvedAt: ago(4 * HOUR_MS),
      route: { question: "Hangi yazı tipi olsun?", outcome: null },
    });
    // A card a new revision withdrew while the member acted: closed, not answered by them.
    await answered("withdrawn", {
      task: "Başlayan iş",
      status: "cancelled",
      result: { version: 1, outcome: "withdrawn", reason: "Yeni revizyon geldi." },
      resolvedAt: ago(5 * HOUR_MS + 30 * MINUTE_MS),
      route: { question: "Eski revizyon?", outcome: null },
    });
    // Not the member's decisions: replaced by their comment, answered by the owner, too old, in a chat, another company.
    await answered("superseded", {
      task: "Başlayan iş",
      status: "expired",
      result: { version: 1, outcome: "superseded_by_comment" },
      resolvedAt: ago(6 * HOUR_MS),
      route: { question: "Eski soru?", outcome: null },
    });
    await answered("owner-answer", {
      task: "Başlayan iş",
      resolvedBy: users.owner,
      resolvedAt: ago(7 * HOUR_MS),
      route: { question: "Sahibin cevabı?" },
    });
    await task("Eski iş", { status: "in_progress", updatedAt: ago(40 * DAY_MS) });
    await answered("old", { task: "Eski iş", resolvedAt: ago(40 * DAY_MS), route: { question: "Kırk gün önceki soru?" } });
    await task("Sohbet", {
      status: "todo",
      conversationAgentId: agentIds.lead,
      conversationUserId: users.member,
      conversationState: "active",
      assigneeAgentId: agentIds.lead,
    });
    await answered("chat", { task: "Sohbet", resolvedAt: ago(HOUR_MS), route: null });
    sequence += 1;
    const [otherTask] = await db
      .insert(issues)
      .values({ companyId: otherCompanyId, title: "Başka şirket işi", status: "todo", priority: "medium", identifier: "OT-1" })
      .returning();
    tasks["Başka şirket işi"] = otherTask!.id;
    await answered("other-company", {
      task: "Başka şirket işi",
      company: otherCompanyId,
      resolvedBy: users.member,
      resolvedAt: ago(HOUR_MS),
      route: null,
    });
    // A private task the member may not read: the owner created it, the member answered on it earlier.
    await task("Gizli iş", { status: "todo", visibility: "private", createdByUserId: users.owner });
    await db.update(issues).set({ privacyRootIssueId: tasks["Gizli iş"] }).where(eq(issues.id, tasks["Gizli iş"]!));
    await answered("private", { task: "Gizli iş", resolvedAt: ago(2 * HOUR_MS), route: { question: "Gizli fiyat değişsin mi?" } });
    await answered("private-owner", {
      task: "Gizli iş",
      resolvedBy: users.owner,
      resolvedAt: ago(90 * MINUTE_MS),
      route: { question: "Gizli fiyat bugün değişsin mi?" },
    });

    // Approvals: a routed board approval on a task (approved), one asking for changes, a hire without a task, one on the private task.
    await task("Sunucu işi", { status: "in_progress", updatedAt: ago(HOUR_MS) });
    await decidedApproval("approval-approved", {
      status: "approved",
      decidedAt: ago(10 * HOUR_MS),
      route: { question: "Yeni sunucu alınsın mı?", task: "Sunucu işi" },
    });
    await decidedApproval("approval-changes", {
      status: "revision_requested",
      decidedAt: ago(12 * HOUR_MS),
      note: "Daha küçük bir sunucu olsun.",
      linkTask: "Sunucu işi",
      route: null,
    });
    await decidedApproval("approval-hire", {
      type: "hire_agent",
      status: "approved",
      decidedAt: ago(20 * HOUR_MS),
      payload: { name: "Yeni Ajan", adapterConfig: { command: "secret-tool --token abc" } },
      route: null,
    });
    await decidedApproval("approval-private", {
      status: "approved",
      decidedAt: ago(9 * HOUR_MS),
      payload: { title: "Gizli bütçe onayı" },
      linkTask: "Gizli iş",
      route: null,
    });
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Record<string, unknown> | null) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor ?? { type: "none", source: "none" };
      next();
    });
    testApp.use("/api", issueRoutes(db, {} as never, {}));
    testApp.use("/api", approvalRoutes(db));
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use(errorHandler);
    return testApp;
  }

  const board = (userId: string, membershipRole = "operator", company = companyId) => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company],
    memberships: [{ companyId: company, status: "active", membershipRole }],
    isInstanceAdmin: false,
  });
  const path = (query = "", company = companyId) => `/api/companies/${company}/decision-center?view=history${query}`;

  async function history(actor: Record<string, unknown>, query = ""): Promise<DecisionHistoryResponse> {
    const res = await request(app(actor)).get(path(query));
    expect(res.status, res.text).toBe(200);
    return res.body as DecisionHistoryResponse;
  }

  const find = (response: DecisionHistoryResponse, name: string) =>
    response.items.find((item) => item.subjectId === subjects[name]);

  it("lists the member's own decisions of the last 30 days, routed or not, newest answer first", async () => {
    const response = await history(board(users.member));
    expect(response).toMatchObject({ companyId, view: "history", days: 30, truncated: false });
    expect(Date.parse(response.since)).toBeLessThan(now - 29 * DAY_MS);
    const listed = response.items.map((item) => item.subjectId);
    for (const name of [
      "started",
      "done",
      "idle",
      "waiting",
      "changes",
      "rejected",
      "commented",
      "answered",
      "cancelled-question",
      "approval-approved",
      "approval-changes",
      "approval-hire",
    ]) {
      expect(listed, name).toContain(subjects[name]);
    }
    // Not the member's decisions, older than the window, in a chat, or of another company.
    for (const name of ["superseded", "withdrawn", "owner-answer", "old", "chat", "other-company", "asked-again", "private-owner"]) {
      expect(listed, name).not.toContain(subjects[name]);
    }
    const times = response.items.map((item) => Date.parse(item.answeredAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("says how each decision ended, with its note, room and task", async () => {
    const response = await history(board(users.member));
    expect(find(response, "started")).toMatchObject({
      subjectKind: "interaction",
      kind: "request_confirmation",
      question: "Düğme eklensin mi?",
      outcome: "approved",
      room: { id: rooms.teknoloji, key: "teknoloji" },
      category: "technical",
      task: {
        id: tasks["Başlayan iş"],
        title: "Başlayan iş",
        status: "in_progress",
        assignee: { kind: "agent", id: agentIds.builder, name: "Panel Ajanı" },
      },
    });
    expect(find(response, "changes")).toMatchObject({ outcome: "changes_requested", note: "Rengi koyu olsun." });
    expect(find(response, "rejected")).toMatchObject({ outcome: "rejected" });
    expect(find(response, "answered")).toMatchObject({ outcome: "answered", question: "Hangi renk?", room: null, category: null });
    expect(find(response, "cancelled-question")).toMatchObject({ outcome: "cancelled", question: "Hangi yazı tipi olsun?" });
    expect(find(response, "approval-approved")).toMatchObject({
      subjectKind: "approval",
      kind: "request_board_approval",
      question: "Yeni sunucu alınsın mı?",
      outcome: "approved",
      category: "budget",
      task: { id: tasks["Sunucu işi"] },
    });
    // An approval linked to a task through the task link; its note is the decision note.
    expect(find(response, "approval-changes")).toMatchObject({
      outcome: "changes_requested",
      note: "Daha küçük bir sunucu olsun.",
      question: "approval-changes",
      task: { id: tasks["Sunucu işi"] },
    });
    // A hire names nothing of its payload and has no task to follow.
    const hire = find(response, "approval-hire")!;
    expect(hire).toMatchObject({ kind: "hire_agent", question: null, task: null, followUp: "no_task", idleHours: null });
    expect(JSON.stringify(response)).not.toContain("secret-tool");
    expect(JSON.stringify(response)).not.toContain("Yeni Ajan");
  });

  it("follows up each decision's work: started, done, idle, waiting, asked again, cancelled", async () => {
    const response = await history(board(users.member));
    expect(find(response, "started")).toMatchObject({ followUp: "started", idle: false, idleHours: 2 });
    expect(find(response, "done")).toMatchObject({ followUp: "done", idle: false });
    const idle = find(response, "idle")!;
    expect(idle).toMatchObject({ followUp: "idle", idle: true, idleHours: 48 });
    // The task last moved before the answer.
    expect(Date.parse(idle.lastActivityAt!)).toBeLessThan(now - 2 * DAY_MS);
    expect(find(response, "waiting")).toMatchObject({
      followUp: "waiting",
      idle: true,
      idleHours: 30,
      waitReason: { kind: "device", note: "Telefonda cihaz testi bekleniyor." },
    });
    expect(find(response, "changes")).toMatchObject({
      followUp: "asked_again",
      idle: false,
      nextDecision: { subjectKind: "interaction", subjectId: subjects["asked-again"], question: "Koyu renk olsun mu?" },
    });
    expect(find(response, "rejected")).toMatchObject({ followUp: "cancelled", idle: false });
    // A comment two hours ago and a run after the answer: the work started and is not idle.
    const commented = find(response, "commented")!;
    expect(commented).toMatchObject({ followUp: "started", idle: false, idleHours: 2 });
    expect(Math.abs(Date.parse(commented.lastActivityAt!) - (now - 2 * HOUR_MS))).toBeLessThan(MINUTE_MS);
    // "Oda yöneticisine sor": the lead of the room the assignee works in.
    expect(find(response, "started")?.roomLead).toEqual({ id: agentIds.lead, name: "Teknoloji Yöneticisi", roomName: "Teknoloji" });
    // An assignee outside every room on an unrouted question: nobody to ask.
    expect(find(response, "answered")?.roomLead).toBeNull();
  });

  it("counts the unfinished approved work and the part of it idle for over a day", async () => {
    const response = await history(board(users.member));
    // Open approved tasks: Başlayan iş, Bekleyen iş, Takılan iş, Yorumlu iş, Sunucu işi (each once).
    expect(response.summary).toEqual({ openApproved: 5, idleOver24h: 2 });
    const followed = decisionFollowUps(response.items);
    expect(followed[0]?.subjectId).toBe(subjects.idle);
    expect(followed[1]?.subjectId).toBe(subjects.waiting);
  });

  it("leaves out a private task's decisions and approvals linked to it for a member who may not read them", async () => {
    const forMember = await history(board(users.member));
    expect(find(forMember, "private")).toBeUndefined();
    expect(find(forMember, "approval-private")).toBeUndefined();
    expect(JSON.stringify(forMember)).not.toContain("Gizli");
    // The owner, who may read the task, sees their own decision on it.
    const forOwner = await history(board(users.owner, "owner"));
    expect(find(forOwner, "private-owner")).toMatchObject({ question: "Gizli fiyat bugün değişsin mi?", task: { id: tasks["Gizli iş"] } });
    // ... but never the member's decisions.
    expect(find(forOwner, "private")).toBeUndefined();
    expect(find(forOwner, "started")).toBeUndefined();
  });

  it("reads a longer window when asked, and refuses a window outside 1 to 90 days", async () => {
    const wider = await history(board(users.member), "&days=60");
    expect(wider.days).toBe(60);
    expect(find(wider, "old")).toMatchObject({ followUp: "idle", question: "Kırk gün önceki soru?" });
    const narrow = await history(board(users.member), "&days=1");
    expect(find(narrow, "started")).toBeTruthy();
    expect(find(narrow, "idle")).toBeUndefined();
    for (const days of ["0", "91", "abc", "1.5"]) {
      const res = await request(app(board(users.member))).get(path(`&days=${days}`));
      expect(res.status, days).toBe(400);
      expect(res.body).toMatchObject({ code: "invalid_query" });
    }
  });

  it("is for signed-in board users of the company only", async () => {
    const outsider = await request(app(board(users.outsider, "owner", otherCompanyId))).get(path());
    expect(outsider.status).toBe(403);
    const agent = await request(
      app({ type: "agent", source: "agent_key", companyId, agentId: agentIds.builder, runId: null }),
    ).get(path());
    expect(agent.status).toBe(403);
    const anonymous = await request(app(null)).get(path());
    expect(anonymous.status).toBe(401);
    const malformed = await request(app(board(users.member))).get("/api/companies/not-a-company/decision-center?view=history");
    expect(malformed.status).toBe(404);
  });

  it("lists an answer given through the issues route, with the outcome the route recorded", async () => {
    await task("Canlı cevap işi", { status: "todo", updatedAt: ago(HOUR_MS), assigneeAgentId: null });
    const id = await pendingCard("live", "Canlı cevap işi", ago(30 * MINUTE_MS), { question: "Bildirim metni değişsin mi?" });
    const answer = await request(app(board(users.member)))
      .post(`/api/issues/${tasks["Canlı cevap işi"]}/interactions/${id}/reject`)
      .send({ reason: "Daha kısa olsun", decisionChangesRequested: true });
    expect(answer.status, answer.text).toBe(200);
    const response = await history(board(users.member));
    expect(response.items[0]).toMatchObject({
      subjectId: id,
      outcome: "changes_requested",
      note: "Daha kısa olsun",
      question: "Bildirim metni değişsin mi?",
      task: { id: tasks["Canlı cevap işi"] },
    });
  });

  it("keeps a request for changes on an approval after the agent resubmits it, as asked again, until a newer decision", async () => {
    await task("Bütçe işi", { status: "in_progress", updatedAt: ago(HOUR_MS) });
    await task("Ekran işi", { status: "in_progress", updatedAt: ago(HOUR_MS) });
    const resubmitted = await pendingApproval("approval-resubmitted", { task: "Bütçe işi", question: "Reklam bütçesi artsın mı?" });
    const redecided = await pendingApproval("approval-redecided", { task: "Ekran işi", question: "Yeni ekran alınsın mı?" });
    const member = app(board(users.member));
    const agent = app({ type: "agent", source: "agent_key", companyId, agentId: agentIds.requester, runId: null });
    for (const id of [resubmitted, redecided]) {
      const revise = await request(member).post(`/api/approvals/${id}/request-revision`).send({ decisionNote: "Yarısı olsun" });
      expect(revise.status, revise.text).toBe(200);
    }
    let response = await history(board(users.member));
    expect(find(response, "approval-resubmitted")).toMatchObject({ outcome: "changes_requested", note: "Yarısı olsun", nextDecision: null });

    for (const id of [resubmitted, redecided]) {
      const resubmit = await request(agent).post(`/api/approvals/${id}/resubmit`).send({});
      expect(resubmit.status, resubmit.text).toBe(200);
    }
    // The owner approves the second one after its resubmit.
    const byOwner = await request(app(board(users.owner, "owner"))).post(`/api/approvals/${redecided}/approve`).send({});
    expect(byOwner.status, byOwner.text).toBe(200);

    response = await history(board(users.member));
    // Upstream cleared the approval's decider and note; the request for changes is still the member's.
    expect(find(response, "approval-resubmitted")).toMatchObject({
      subjectKind: "approval",
      outcome: "changes_requested",
      note: null,
      question: "Reklam bütçesi artsın mı?",
      task: { id: tasks["Bütçe işi"] },
      followUp: "asked_again",
      idle: false,
      nextDecision: { subjectKind: "approval", subjectId: resubmitted, question: "Reklam bütçesi artsın mı?" },
    });
    // Decided again by the owner: the member's request stays, and the work is followed as usual.
    expect(find(response, "approval-redecided")).toMatchObject({ outcome: "changes_requested", note: null, followUp: "started" });
    const forOwner = await history(board(users.owner, "owner"));
    expect(find(forOwner, "approval-redecided")).toMatchObject({ outcome: "approved" });
    expect(find(forOwner, "approval-resubmitted")).toBeUndefined();

    // The member answers the resubmitted approval: one row, the newest decision.
    const yes = await request(member).post(`/api/approvals/${resubmitted}/approve`).send({});
    expect(yes.status, yes.text).toBe(200);
    response = await history(board(users.member));
    expect(response.items.filter((item) => item.subjectId === resubmitted)).toHaveLength(1);
    expect(find(response, "approval-resubmitted")).toMatchObject({ outcome: "approved", followUp: "started", nextDecision: null });
  });

  it("keeps work waiting on an open card from going idle, and tells a card asked in parallel from one asked again", async () => {
    // An older card still waits on the task: the approval two days ago is not idle work.
    await task("Kartlı iş", { status: "todo", updatedAt: ago(3 * DAY_MS) });
    await pendingCard("older-open", "Kartlı iş", ago(3 * DAY_MS), { question: "Eski soru hâlâ açık mı?" });
    await answered("with-older-card", { task: "Kartlı iş", resolvedAt: ago(2 * DAY_MS), route: { question: "Düğme rengi değişsin mi?" } });
    // A card asked while the decision waited (after it was asked, before the answer) is not "asked again".
    await task("Paralel iş", { status: "todo", updatedAt: ago(3 * DAY_MS) });
    await answered("with-parallel-card", {
      task: "Paralel iş",
      createdAt: ago(2 * DAY_MS + 2 * HOUR_MS),
      resolvedAt: ago(2 * DAY_MS),
      route: { question: "Kampanya metni bu olsun mu?" },
    });
    await pendingCard("parallel-open", "Paralel iş", ago(2 * DAY_MS + HOUR_MS), { question: "Kampanya görseli bu olsun mu?" });

    const response = await history(board(users.member));
    expect(find(response, "with-older-card")).toMatchObject({
      outcome: "approved",
      followUp: "waiting_decision",
      idle: false,
      nextDecision: { subjectKind: "interaction", subjectId: subjects["older-open"], question: "Eski soru hâlâ açık mı?" },
    });
    expect(find(response, "with-parallel-card")).toMatchObject({
      followUp: "waiting_decision",
      idle: false,
      nextDecision: { subjectId: subjects["parallel-open"], question: "Kampanya görseli bu olsun mu?" },
    });
    // Neither reaches "Takipte" as idle work.
    const idle = decisionFollowUps(response.items).filter((item) => item.idle).map((item) => item.subjectId);
    expect(idle).not.toContain(subjects["with-older-card"]);
    expect(idle).not.toContain(subjects["with-parallel-card"]);
  });

  it("counts a run known only by its context as movement, never a queued run, and does not call a future date wait idle", async () => {
    await task("Bağlamlı iş", { status: "todo", updatedAt: ago(3 * DAY_MS) });
    await answered("context-run", { task: "Bağlamlı iş", resolvedAt: ago(2 * DAY_MS), route: { question: "Bildirim saati değişsin mi?" } });
    // A promoted deferred wake names its task only in its context.
    await db.insert(heartbeatRuns).values({
      companyId,
      agentId: agentIds.builder,
      invocationSource: "on_demand",
      status: "succeeded",
      contextSnapshot: { issueId: tasks["Bağlamlı iş"] },
      startedAt: ago(3 * HOUR_MS),
      createdAt: ago(3 * HOUR_MS),
    });
    await task("Sıradaki iş", { status: "todo", updatedAt: ago(3 * DAY_MS) });
    await answered("queued-run", { task: "Sıradaki iş", resolvedAt: ago(2 * DAY_MS), route: { question: "Ayar ekranı sadeleşsin mi?" } });
    // Queued an hour ago and never started: no movement.
    await db.insert(heartbeatRuns).values({
      companyId,
      agentId: agentIds.builder,
      invocationSource: "on_demand",
      status: "queued",
      issueId: tasks["Sıradaki iş"]!,
      createdAt: ago(HOUR_MS),
    });
    await task("Tarihli iş", { status: "blocked", updatedAt: ago(3 * DAY_MS) });
    await db.insert(issueWaitReasons).values({
      companyId,
      issueId: tasks["Tarihli iş"]!,
      kind: "date",
      note: "Kampanya pazartesi başlıyor.",
      untilAt: new Date(now + 2 * DAY_MS),
    });
    await answered("date-wait", { task: "Tarihli iş", resolvedAt: ago(2 * DAY_MS), route: { question: "Kampanya pazartesi başlasın mı?" } });

    const response = await history(board(users.member));
    const contextRun = find(response, "context-run")!;
    expect(contextRun).toMatchObject({ followUp: "started", idle: false, idleHours: 3 });
    expect(Math.abs(Date.parse(contextRun.lastActivityAt!) - (now - 3 * HOUR_MS))).toBeLessThan(MINUTE_MS);
    expect(find(response, "queued-run")).toMatchObject({ followUp: "idle", idle: true, idleHours: 48 });
    expect(find(response, "date-wait")).toMatchObject({
      followUp: "waiting",
      idle: false,
      waitReason: { kind: "date", note: "Kampanya pazartesi başlıyor." },
    });
  });
});
