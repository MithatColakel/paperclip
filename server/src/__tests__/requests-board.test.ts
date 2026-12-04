import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  issueThreadInteractions,
  issues,
  requestCards,
} from "@paperclipai/db";
import { deriveRequestColumn, type RequestBoardResponse, type RequestDetail } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { requestRoutes } from "../routes/requests.js";
import { decisionRoutingService, departmentService } from "../services/departments/index.js";
import { laneForRun } from "../services/heartbeat/run-lanes.js";
import { requestRunContextMarkdown, requestSweepService } from "../services/requests/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (Talepler, 2026-12-04): the request board. A person enters a request,
 * the intake agent gets it with a person's wake, its own questions go to the
 * person who entered it, the column follows the request's state, the person
 * accepts, sends back or cancels it, other companies cannot see it, and the
 * 15-minute check nudges, marks stuck requests and closes unchecked ones.
 */

type Actor = Record<string, unknown>;
type Membership = { companyId: string; membershipRole: string };

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres request board tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe("deriveRequestColumn", () => {
  const base = { status: "todo", openRequestQuestions: 0, childTotal: 0, childOpen: 0, heldByIntake: true };
  it("follows the request's state", () => {
    expect(deriveRequestColumn(base)).toBe("new");
    expect(deriveRequestColumn({ ...base, heldByIntake: false })).toBe("planning");
    expect(deriveRequestColumn({ ...base, status: "in_review", openRequestQuestions: 1 })).toBe("waiting");
    expect(deriveRequestColumn({ ...base, status: "blocked", childTotal: 3, childOpen: 1 })).toBe("working");
    expect(deriveRequestColumn({ ...base, status: "blocked", childTotal: 3, childOpen: 0 })).toBe("review");
    expect(deriveRequestColumn({ ...base, status: "in_review", childTotal: 3, childOpen: 0 })).toBe("review");
    // Paperclip moves a blocked task to todo when its blockers finish: still checked at once.
    expect(deriveRequestColumn({ ...base, status: "todo", childTotal: 3, childOpen: 0 })).toBe("review");
    // Sent back after its tasks finished: the intake agent (or the planner) works on it again.
    expect(deriveRequestColumn({ ...base, status: "todo", childTotal: 3, childOpen: 0, reopenedAfterTasks: true })).toBe("new");
    expect(deriveRequestColumn({ ...base, status: "todo", childTotal: 3, childOpen: 0, heldByIntake: false, reopenedAfterTasks: true })).toBe("planning");
    expect(deriveRequestColumn({ ...base, status: "done", openRequestQuestions: 1 })).toBe("done");
    expect(deriveRequestColumn({ ...base, status: "cancelled" })).toBe("cancelled");
  });
});

describe("request run lane", () => {
  it("puts a person's wake on a request the agent holds in the chat lane, and nothing else", () => {
    const companyId = randomUUID();
    const agentId = randomUUID();
    const run = { id: randomUUID(), companyId, agentId, issueId: randomUUID(), wakeupRequestId: randomUUID() };
    const facts = (requestedByActorType: string, originKind: string, assigneeAgentId: string | null) => ({
      wakes: new Map([[run.wakeupRequestId, { companyId, requestedByActorType }]]),
      issues: new Map([[run.issueId, { companyId, conversationAgentId: null, conversationUserId: null, assigneeAgentId, originKind }]]),
      pieces: new Map(),
    });
    expect(laneForRun(run, facts("user", "human_request", agentId))).toBe("chat");
    expect(laneForRun(run, facts("agent", "human_request", agentId))).toBe("normal");
    expect(laneForRun(run, facts("user", "manual", agentId))).toBe("normal");
    expect(laneForRun(run, facts("user", "human_request", randomUUID()))).toBe("normal");
  });
});

describeEmbeddedPostgres("Talepler: the request board (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), other: randomUUID(), noRooms: randomUUID() };
  const users = {
    owner: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    colleague: `u-${randomUUID()}`,
    watcher: `u-${randomUUID()}`,
    outsider: `u-${randomUUID()}`,
  };
  const agent = { intake: randomUUID(), planner: randomUUID(), lead: randomUUID(), otherIntake: randomUUID() };
  const memberships: Record<string, Membership[]> = {
    owner: [{ companyId: company.a, membershipRole: "owner" }],
    member: [{ companyId: company.a, membershipRole: "operator" }],
    colleague: [{ companyId: company.a, membershipRole: "operator" }],
    watcher: [{ companyId: company.a, membershipRole: "viewer" }],
    outsider: [{ companyId: company.other, membershipRole: "owner" }],
  };
  const wakeup = vi.fn(async () => null);
  let nextIssueNumber = 900_000;

  const board = (name: keyof typeof users): Actor => ({
    type: "board",
    source: "session",
    userId: users[name],
    userName: `${name} kişi`,
    companyIds: memberships[name]!.map((entry) => entry.companyId),
    memberships: memberships[name]!.map((entry) => ({ ...entry, status: "active" })),
    isInstanceAdmin: false,
  });

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", requestRoutes(db, { heartbeat: { wakeup } }));
    testApp.use((err: unknown, _req: unknown, _res: unknown, next: (err: unknown) => void) => {
      if (process.env.REQUESTS_TEST_DEBUG) console.error("ROUTE ERROR", err);
      next(err);
    });
    testApp.use(errorHandler);
    return testApp;
  }

  async function boardOf(name: keyof typeof users): Promise<RequestBoardResponse> {
    const res = await request(app(board(name))).get(`/api/companies/${company.a}/requests`);
    if (res.status !== 200) throw new Error(`board read failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body as RequestBoardResponse;
  }

  function columnOf(boardView: RequestBoardResponse, issueId: string): string | null {
    for (const column of boardView.columns) if (column.cards.some((card) => card.id === issueId)) return column.key;
    return null;
  }

  async function createRequest(name: keyof typeof users, title: string): Promise<RequestDetail> {
    const res = await request(app(board(name)))
      .post(`/api/companies/${company.a}/requests`)
      .send({ title, description: `${title} açıklaması`, priority: "high", dueOn: "2026-12-20" });
    expect(res.status).toBe(201);
    return res.body as RequestDetail;
  }

  async function child(parentId: string, title: string, status: string, extra: Record<string, unknown> = {}): Promise<string> {
    const id = randomUUID();
    nextIssueNumber += 1;
    const number = nextIssueNumber;
    await db.insert(issues).values({
      id,
      companyId: company.a,
      parentId,
      title,
      status,
      priority: "medium",
      identifier: `TQ-${number}`,
      issueNumber: number,
      ...extra,
    });
    return id;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-requests-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `T${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a), requireBoardApprovalForNewAgents: false },
      { id: company.other, name: "Başka şirket", issuePrefix: prefix(company.other), requireBoardApprovalForNewAgents: false },
      { id: company.noRooms, name: "Odasız şirket", issuePrefix: prefix(company.noRooms), requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name: `${name} kişi`, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values(
      Object.entries(memberships).flatMap(([name, list]) =>
        list.map((entry) => ({
          companyId: entry.companyId,
          principalType: "user",
          principalId: users[name as keyof typeof users],
          status: "active",
          membershipRole: entry.membershipRole,
        })),
      ),
    );
    await db.insert(agents).values([
      { id: agent.intake, companyId: company.a, name: "Talep Asistanı", role: "general", status: "idle" },
      { id: agent.planner, companyId: company.a, name: "Project Manager", role: "pm", status: "idle" },
      { id: agent.lead, companyId: company.a, name: "Head of Technology", role: "cto", status: "idle" },
      { id: agent.otherIntake, companyId: company.other, name: "Başka asistan", role: "general", status: "idle" },
    ]);
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
        { roomKey: "teknoloji", userId: users.owner, role: "decider" },
        { roomKey: "pazarlama", userId: users.member, role: "decider" },
      ],
      leads: [],
    });
  });

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("refuses requests until an owner or admin sets the board up", async () => {
    const settings = await request(app(board("member"))).get(`/api/companies/${company.a}/request-board`);
    expect(settings.status).toBe(200);
    expect(settings.body).toMatchObject({ configured: false, canManage: false, canCreate: false });

    const early = await request(app(board("member"))).post(`/api/companies/${company.a}/requests`).send({ title: "Erken" });
    expect(early.status).toBe(409);
    expect(early.body.code ?? early.body.details?.code).toBe("request_board_not_set_up");

    const notAdmin = await request(app(board("member")))
      .put(`/api/companies/${company.a}/request-board`)
      .send({ intakeAgentId: agent.intake, plannerAgentId: agent.planner });
    expect(notAdmin.status).toBe(403);

    const otherCompanyAgent = await request(app(board("owner")))
      .put(`/api/companies/${company.a}/request-board`)
      .send({ intakeAgentId: agent.otherIntake, plannerAgentId: agent.planner });
    expect(otherCompanyAgent.status).toBe(422);

    const set = await request(app(board("owner")))
      .put(`/api/companies/${company.a}/request-board`)
      .send({ intakeAgentId: agent.intake, plannerAgentId: agent.planner, autoCloseDays: 3 });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ configured: true, canManage: true, autoCloseDays: 3 });
    expect(set.body.intakeAgent.name).toBe("Talep Asistanı");
    const logged = await db.select().from(activityLog).where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "request_board.updated")));
    expect(logged).toHaveLength(1);
  });

  it("gives a new request to the intake agent with a person's wake", async () => {
    wakeup.mockClear();
    const detail = await createRequest("member", "Paywall metni değişsin");
    expect(detail).toMatchObject({ column: "new", status: "todo", priority: "high", dueOn: "2026-12-20", source: "board" });
    expect(detail.requester).toEqual({ userId: users.member, name: "member kişi" });
    expect(detail.holder).toMatchObject({ kind: "agent", id: agent.intake });
    const [row] = await db.select().from(issues).where(eq(issues.id, detail.id));
    expect(row).toMatchObject({ originKind: "human_request", assigneeAgentId: agent.intake, createdByUserId: users.member, projectId: null });
    await vi.waitFor(() => expect(wakeup).toHaveBeenCalledTimes(1));
    expect(wakeup).toHaveBeenCalledWith(agent.intake, expect.objectContaining({
      requestedByActorType: "user",
      requestedByActorId: users.member,
      contextSnapshot: expect.objectContaining({ issueId: detail.id }),
    }));
    const viewerTry = await request(app(board("watcher"))).post(`/api/companies/${company.a}/requests`).send({ title: "İzleyici" });
    expect(viewerTry.status).toBe(403);
  });

  it("sends the request's own question to the person who entered it, without a card", async () => {
    const detail = await createRequest("member", "Soru sorulacak talep");
    const prepared = await decisionRoutingService(db).prepare({
      companyId: company.a,
      subjectKind: "interaction",
      kind: "ask_user_questions",
      payload: { version: 1, questions: [{ id: "q", prompt: "Hangi ülke?", selectionMode: "single", options: [{ id: "a", label: "TR" }] }] },
      issueId: detail.id,
      enforceCard: true,
    });
    expect(prepared).toMatchObject({ deciderUserIds: [users.member], departmentId: null, source: "request_requester" });

    const [question] = await db.insert(issueThreadInteractions).values({
      companyId: company.a,
      issueId: detail.id,
      kind: "ask_user_questions",
      status: "pending",
      title: "Hangi ülke?",
      payload: { version: 1 } as never,
      requestedResolverPolicy: "human_only",
      effectiveResolverPolicy: "human_only",
    }).returning();
    await decisionRoutingService(db).record({
      companyId: company.a,
      subjectKind: "interaction",
      subjectId: question!.id,
      issueId: detail.id,
      prepared: prepared!,
    });
    await db.update(issues).set({ status: "in_review" }).where(eq(issues.id, detail.id));

    const memberView = await boardOf("member");
    expect(columnOf(memberView, detail.id)).toBe("waiting");
    const card = memberView.columns.find((column) => column.key === "waiting")!.cards.find((item) => item.id === detail.id)!;
    expect(card.waiting).toMatchObject({ count: 1, mine: true, names: ["member kişi"] });
    expect(memberView.waitingOnMe).toBeGreaterThanOrEqual(1);
    const colleagueView = await boardOf("colleague");
    expect(colleagueView.columns.find((column) => column.key === "waiting")!.cards.find((item) => item.id === detail.id)!.waiting.mine).toBe(false);

    const counts = await request(app(board("member"))).get(`/api/companies/${company.a}/requests/counts`);
    expect(counts.body.waitingOnMe).toBeGreaterThanOrEqual(1);

    // Answered: the intake agent hands it to the planner.
    await db.update(issueThreadInteractions).set({ status: "answered" }).where(eq(issueThreadInteractions.id, question!.id));
    await db.update(issues).set({ status: "todo", assigneeAgentId: agent.planner }).where(eq(issues.id, detail.id));
    expect(columnOf(await boardOf("member"), detail.id)).toBe("planning");
  });

  it("tracks the tasks under a request, what waits for whom, and the person's Tamam", async () => {
    const detail = await createRequest("colleague", "Yeni onboarding ekranı");
    const t1 = await child(detail.id, "Tasarım", "in_progress", { assigneeAgentId: agent.lead });
    const t2 = await child(detail.id, "Cihaz testi", "todo", { assigneeUserId: users.owner });
    const grandchild = await child(t1, "Alt iş", "todo", { assigneeAgentId: agent.lead });
    const [deep] = await db.insert(issueThreadInteractions).values({
      companyId: company.a,
      issueId: grandchild,
      kind: "request_confirmation",
      status: "pending",
      title: "Hangi renk?",
      payload: { version: 1, prompt: "Hangi renk?" } as never,
      requestedResolverPolicy: "human_only",
      effectiveResolverPolicy: "human_only",
    }).returning();
    await db.insert(decisionRoutes).values({
      companyId: company.a,
      subjectKind: "interaction",
      subjectId: deep!.id,
      issueId: grandchild,
      category: "marketing",
      urgency: "normal",
      deadlineAt: new Date(Date.now() + DAY_MS),
      deciderUserIds: [users.member],
    });
    await db.update(issues).set({ status: "blocked", assigneeAgentId: agent.intake }).where(eq(issues.id, detail.id));

    const ownerView = await request(app(board("owner"))).get(`/api/requests/${detail.id}`);
    expect(ownerView.status).toBe(200);
    const view = ownerView.body as RequestDetail;
    expect(view.column).toBe("working");
    expect(view.progress).toEqual({ total: 2, done: 0, open: 2 });
    expect(view.tasks.map((task) => task.title)).toEqual(["Tasarım", "Cihaz testi"]);
    const waits = view.waits.map((wait) => ({ title: wait.title, mine: wait.mine, who: wait.waitingOn.map((person) => person.userId) }));
    expect(waits).toEqual(expect.arrayContaining([
      { title: "Cihaz testi", mine: true, who: [users.owner] },
      { title: "Hangi renk?", mine: false, who: [users.member] },
    ]));
    expect(view.canAccept).toBe(false);

    const early = await request(app(board("colleague"))).post(`/api/requests/${detail.id}/accept`);
    expect(early.status).toBe(409);

    await db.update(issueThreadInteractions).set({ status: "answered" }).where(eq(issueThreadInteractions.id, deep!.id));
    for (const id of [t1, t2, grandchild]) await db.update(issues).set({ status: "done", completedAt: new Date() }).where(eq(issues.id, id));
    await db.update(issues).set({ status: "in_review" }).where(eq(issues.id, detail.id));
    const colleagueBoard = await boardOf("colleague");
    expect(columnOf(colleagueBoard, detail.id)).toBe("review");
    // A finished request waits for its writer's check: it counts for the colleague, not for the member.
    expect(colleagueBoard.columns.find((column) => column.key === "review")!.cards.find((item) => item.id === detail.id)!.waiting)
      .toMatchObject({ count: 1, mine: true, names: ["colleague kişi"] });
    expect((await boardOf("member")).columns.find((column) => column.key === "review")!.cards.find((item) => item.id === detail.id)!.waiting.mine)
      .toBe(false);
    const colleagueCheck = await request(app(board("colleague"))).get(`/api/requests/${detail.id}`);
    expect((colleagueCheck.body as RequestDetail).waits.map((wait) => wait.kind)).toEqual(["check"]);
    expect((colleagueCheck.body as RequestDetail).canAccept).toBe(true);

    const notTheirs = await request(app(board("member"))).post(`/api/requests/${detail.id}/accept`);
    expect(notTheirs.status).toBe(403);
    const accepted = await request(app(board("colleague"))).post(`/api/requests/${detail.id}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({ column: "done", closedReason: "accepted" });
    expect(columnOf(await boardOf("colleague"), detail.id)).toBe("done");

    // "Eksik var" after it closed: back to the intake agent with the note, woken by the person.
    wakeup.mockClear();
    const reopened = await request(app(board("colleague"))).post(`/api/requests/${detail.id}/reopen`).send({ note: "Karanlık mod eksik" });
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ column: "new", status: "todo", closedReason: null });
    await vi.waitFor(() => expect(wakeup).toHaveBeenCalledTimes(1));
    expect(wakeup).toHaveBeenCalledWith(agent.intake, expect.objectContaining({ requestedByActorType: "user", reason: "issue_commented" }));
  });

  it("cancels a request and keeps it out of the board unless asked", async () => {
    const detail = await createRequest("member", "Vazgeçilen talep");
    const cancelled = await request(app(board("member"))).post(`/api/requests/${detail.id}/cancel`).send({ note: "Gerek kalmadı" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.request).toMatchObject({ column: "cancelled", closedReason: "cancelled" });
    expect(cancelled.body.openTaskCount).toBe(0);
    const plain = await boardOf("member");
    expect(columnOf(plain, detail.id)).toBeNull();
    expect(plain.cancelledCount).toBeGreaterThanOrEqual(1);
    const withCancelled = await request(app(board("member"))).get(`/api/companies/${company.a}/requests?include=cancelled`);
    expect((withCancelled.body as RequestBoardResponse).cancelled.map((card) => card.id)).toContain(detail.id);
    const again = await request(app(board("member"))).post(`/api/requests/${detail.id}/cancel`).send({});
    expect(again.status).toBe(409);
  });

  it("hides requests from other companies", async () => {
    const detail = await createRequest("member", "Gizli kalacak talep");
    const outsider = await request(app(board("outsider"))).get(`/api/requests/${detail.id}`);
    expect(outsider.status).toBe(404);
    const outsiderBoard = await request(app(board("outsider"))).get(`/api/companies/${company.a}/requests`);
    expect(outsiderBoard.status).toBe(403);
    const outsiderAct = await request(app(board("outsider"))).post(`/api/requests/${detail.id}/cancel`).send({});
    expect(outsiderAct.status).toBe(404);
  });

  it("tells the intake agent and the planner their part on every turn", async () => {
    const detail = await createRequest("member", "Bağlam metni");
    const intakeText = await requestRunContextMarkdown(db, { companyId: company.a, agentId: agent.intake, issueId: detail.id, originKind: "human_request" });
    expect(intakeText).toContain("Talep asistanı");
    expect(intakeText).toContain("member kişi");
    expect(intakeText).toContain(agent.planner);
    const plannerText = await requestRunContextMarkdown(db, { companyId: company.a, agentId: agent.planner, issueId: detail.id, originKind: "human_request" });
    expect(plannerText).toContain("talebi planlamak");
    expect(plannerText).toContain(agent.intake);
    expect(await requestRunContextMarkdown(db, { companyId: company.a, agentId: agent.lead, issueId: detail.id, originKind: "human_request" })).toBe("");
    expect(await requestRunContextMarkdown(db, { companyId: company.a, agentId: agent.intake, issueId: detail.id, originKind: "manual" })).toBe("");
  });

  it("nudges new requests, marks stuck ones and closes finished ones nobody checked", async () => {
    const fresh = await createRequest("member", "Bekleyen yeni talep");
    const stuck = await createRequest("colleague", "Takılan talep");
    const finished = await createRequest("colleague", "Biten ama bakılmayan talep");
    const old = new Date(Date.now() - 3 * DAY_MS);
    await db.update(issues).set({ updatedAt: old }).where(eq(issues.id, fresh.id));
    const stuckTask = await child(stuck.id, "Kıpırdamayan iş", "in_progress", { assigneeAgentId: agent.lead });
    await db.update(issues).set({ updatedAt: old }).where(eq(issues.id, stuckTask));
    await db.update(issues).set({ status: "blocked", assigneeAgentId: agent.intake, updatedAt: old }).where(eq(issues.id, stuck.id));
    await child(finished.id, "Bitmiş iş", "done", { completedAt: new Date() });
    await db.update(issues).set({ status: "in_review" }).where(eq(issues.id, finished.id));

    const sweepWake = vi.fn(async () => null);
    const first = await requestSweepService(db, { heartbeat: { wakeup: sweepWake } }).sweep();
    expect(first.nudged).toBeGreaterThanOrEqual(1);
    expect(first.stalled).toBeGreaterThanOrEqual(1);
    await vi.waitFor(() => expect(sweepWake).toHaveBeenCalledWith(agent.intake, expect.objectContaining({
      requestedByActorType: "system",
      contextSnapshot: expect.objectContaining({ issueId: fresh.id }),
    })));
    const [stuckCard] = await db.select().from(requestCards).where(eq(requestCards.issueId, stuck.id));
    expect(stuckCard!.stalledAt).not.toBeNull();
    const [finishedCard] = await db.select().from(requestCards).where(eq(requestCards.issueId, finished.id));
    expect(finishedCard!.reviewStartedAt).not.toBeNull();
    expect((await boardOf("colleague")).columns.find((column) => column.key === "working")!.cards.find((card) => card.id === stuck.id)!.stalled).toBe(true);

    // The same day: no second nudge.
    sweepWake.mockClear();
    await requestSweepService(db, { heartbeat: { wakeup: sweepWake } }).sweep();
    expect(sweepWake).not.toHaveBeenCalledWith(agent.intake, expect.objectContaining({ contextSnapshot: expect.objectContaining({ issueId: fresh.id }) }));

    const later = await requestSweepService(db, { heartbeat: { wakeup: sweepWake }, now: () => new Date(Date.now() + 4 * DAY_MS) }).sweep();
    expect(later.autoClosed).toBeGreaterThanOrEqual(1);
    const [closed] = await db.select().from(issues).where(eq(issues.id, finished.id));
    expect(closed!.status).toBe("done");
    const [closedCard] = await db.select().from(requestCards).where(eq(requestCards.issueId, finished.id));
    expect(closedCard!.closedReason).toBe("auto_closed");
  });
});
