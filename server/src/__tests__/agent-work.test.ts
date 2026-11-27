import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import {
  agentWakeupRequests,
  agents,
  approvals,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  creativeItems,
  decisionRoutes,
  heartbeatRuns,
  issueApprovals,
  issueThreadInteractions,
  issues,
  projects,
  resourceWaitEpisodes,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import { AGENT_DEFAULT_MAX_CONCURRENT_RUNS, type AgentWorkResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { agentWorkRoutes } from "../routes/agent-work.js";
import { agentMaxConcurrentRuns, agentWorkService, resolveDayStart } from "../services/agent-work.js";
import { decisionRoutingService, departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

describe("agent work helpers", () => {
  it("reads the agent's run limit the way the run queue applies it", () => {
    const agent = (runtimeConfig: unknown, adapterType = "process", adapterConfig: unknown = {}) =>
      agentMaxConcurrentRuns({ adapterType, adapterConfig, runtimeConfig });
    expect(agent({})).toBe(AGENT_DEFAULT_MAX_CONCURRENT_RUNS);
    expect(agent({ heartbeat: { maxConcurrentRuns: 2 } })).toBe(2);
    expect(agent({ heartbeat: { maxConcurrentRuns: 2.7 } })).toBe(2);
    expect(agent({ heartbeat: { maxConcurrentRuns: 0 } })).toBe(1);
    expect(agent({ heartbeat: { maxConcurrentRuns: 500 } })).toBe(50);
    expect(agent({ heartbeat: { maxConcurrentRuns: "3" } })).toBe(AGENT_DEFAULT_MAX_CONCURRENT_RUNS);
    expect(agent({ heartbeat: { maxConcurrentRuns: 4 } }, "paperclip_runner", { provider: "grok_bot" })).toBe(1);
    expect(agent({ heartbeat: { maxConcurrentRuns: 4 } }, "paperclip_runner", { provider: "codex" })).toBe(4);
  });

  it("takes the viewer's midnight for today only when it is within the last day", () => {
    const now = new Date("2026-11-26T09:40:00Z");
    const midnight = new Date("2026-11-25T21:00:00Z");
    expect(resolveDayStart(midnight, now)).toEqual(midnight);
    expect(resolveDayStart(null, now)).toEqual(new Date("2026-11-25T09:40:00Z"));
    expect(resolveDayStart(new Date("2026-11-26T10:00:00Z"), now)).toEqual(new Date("2026-11-25T09:40:00Z"));
    expect(resolveDayStart(new Date("2026-11-20T00:00:00Z"), now)).toEqual(new Date("2026-11-25T09:40:00Z"));
    expect(resolveDayStart(new Date("invalid"), now)).toEqual(new Date("2026-11-25T09:40:00Z"));
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("agent work overview", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;

  const companyA = randomUUID();
  const companyB = randomUUID();
  const users = {
    owner: `u-${randomUUID()}`,
    operator: `u-${randomUUID()}`,
    ownerB: `u-${randomUUID()}`,
    deciderC: `u-${randomUUID()}`,
  };
  const agentIds = {
    backend: randomUUID(),
    qa: randomUUID(),
    guard: randomUUID(),
    idle: randomUUID(),
    gone: randomUUID(),
    other: randomUUID(),
  };
  const issueIds = {
    running: randomUUID(),
    queuedRun: randomUUID(),
    waiting: randomUUID(),
    review: randomUUID(),
    done: randomUUID(),
    secret: randomUUID(),
    unassigned: randomUUID(),
    betweenRuns: randomUUID(),
    otherCompany: randomUUID(),
  };
  const runIds = {
    running: randomUUID(),
    queued: randomUUID(),
    finished: randomUUID(),
    timer: randomUUID(),
    secret: randomUUID(),
    old: randomUUID(),
    otherCompany: randomUUID(),
  };
  const question = "Somali için yeni alan adına geçelim mi?";
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const actors: Record<string, Express.Request["actor"]> = {};

  function app() {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      req.actor = actors[String(req.header("x-actor"))] ?? { type: "none", source: "none" };
      next();
    });
    server.use("/api", agentWorkRoutes(db));
    server.use(errorHandler);
    return server;
  }

  beforeAll(async () => {
    const started = await startEmbeddedPostgresTestDatabase("paperclip-agent-work-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    await db.insert(companies).values([
      { id: companyA, name: "VPN test", issuePrefix: `W${companyA.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyB, name: "Other company", issuePrefix: `X${companyB.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: companyA, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: companyA, principalType: "user", principalId: users.operator, status: "active", membershipRole: "operator" },
      { companyId: companyB, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      {
        id: agentIds.backend,
        companyId: companyA,
        name: "BackendEngineer",
        role: "engineer",
        status: "running",
        runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } },
      },
      { id: agentIds.qa, companyId: companyA, name: "QA", role: "qa", status: "running" },
      { id: agentIds.guard, companyId: companyA, name: "AppReviewGuard", role: "qa", status: "idle" },
      { id: agentIds.idle, companyId: companyA, name: "Metin Yazarı", role: "general", status: "idle" },
      { id: agentIds.gone, companyId: companyA, name: "Eski ajan", role: "general", status: "terminated" },
      { id: agentIds.other, companyId: companyB, name: "Other agent", role: "general", status: "running" },
    ]);

    await departmentService(db).applyPreset(companyA, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
        { roomKey: "teknoloji", userId: users.owner, role: "decider" },
      ],
    });
    const depts = departmentService(db);
    const technology = (await depts.list(companyA)).departments.find((room) => room.key === "teknoloji")!;
    await depts.setAgents((await depts.getById(technology.id))!, [agentIds.backend, agentIds.qa]);

    await db.insert(issues).values([
      { id: issueIds.running, companyId: companyA, title: "Bağlantı hataları ölçümü", status: "in_progress", priority: "high", identifier: "VPN-1", assigneeAgentId: agentIds.backend },
      { id: issueIds.queuedRun, companyId: companyA, title: "Veri silme planı", status: "todo", priority: "medium", identifier: "VPN-2", assigneeAgentId: agentIds.backend },
      { id: issueIds.waiting, companyId: companyA, title: "Somali alan adı", status: "todo", priority: "critical", identifier: "VPN-3", assigneeAgentId: agentIds.backend, createdAt: ago(5 * HOUR_MS) },
      { id: issueIds.review, companyId: companyA, title: "Yedek TCP testi", status: "in_review", priority: "medium", identifier: "VPN-4", assigneeAgentId: agentIds.qa, updatedAt: ago(3 * HOUR_MS) },
      { id: issueIds.done, companyId: companyA, title: "Panel düzeltmesi", status: "done", priority: "medium", identifier: "VPN-5", assigneeAgentId: agentIds.qa, completedAt: ago(HOUR_MS) },
      {
        id: issueIds.secret,
        companyId: companyA,
        title: "Gizli maaş tablosu",
        status: "todo",
        priority: "medium",
        identifier: "VPN-6",
        assigneeAgentId: agentIds.qa,
        visibility: "private",
        privacyRootIssueId: issueIds.secret,
        responsibleUserId: users.owner,
      },
      { id: issueIds.unassigned, companyId: companyA, title: "Mağaza görseli", status: "todo", priority: "low", identifier: "VPN-7", createdAt: ago(2 * HOUR_MS) },
      // In progress between two runs: back in QA's queue.
      { id: issueIds.betweenRuns, companyId: companyA, title: "Bölge kontrolü", status: "in_progress", priority: "medium", identifier: "VPN-8", assigneeAgentId: agentIds.qa, createdAt: ago(HOUR_MS) },
      { id: issueIds.otherCompany, companyId: companyB, title: "Other company task", status: "todo", priority: "high", identifier: "OTH-1", assigneeAgentId: agentIds.other },
    ]);

    await db.insert(heartbeatRuns).values([
      { id: runIds.running, companyId: companyA, agentId: agentIds.backend, scopeKind: "issue", issueId: issueIds.running, status: "running", invocationSource: "assignment", createdAt: ago(31 * MINUTE_MS), startedAt: ago(30 * MINUTE_MS) },
      { id: runIds.timer, companyId: companyA, agentId: agentIds.backend, scopeKind: "company", status: "running", invocationSource: "timer", createdAt: ago(21 * MINUTE_MS), startedAt: ago(20 * MINUTE_MS) },
      { id: runIds.queued, companyId: companyA, agentId: agentIds.backend, scopeKind: "issue", issueId: issueIds.queuedRun, status: "queued", invocationSource: "assignment", createdAt: ago(5 * MINUTE_MS) },
      { id: runIds.finished, companyId: companyA, agentId: agentIds.backend, scopeKind: "issue", issueId: issueIds.waiting, status: "succeeded", invocationSource: "assignment", createdAt: ago(3 * HOUR_MS), startedAt: ago(3 * HOUR_MS), finishedAt: ago(2 * HOUR_MS) },
      { id: runIds.old, companyId: companyA, agentId: agentIds.backend, scopeKind: "company", status: "succeeded", invocationSource: "timer", createdAt: ago(30 * HOUR_MS), startedAt: ago(30 * HOUR_MS), finishedAt: ago(29 * HOUR_MS) },
      { id: runIds.secret, companyId: companyA, agentId: agentIds.qa, scopeKind: "issue", issueId: issueIds.secret, status: "running", invocationSource: "assignment", createdAt: ago(11 * MINUTE_MS), startedAt: ago(10 * MINUTE_MS) },
      { id: runIds.otherCompany, companyId: companyB, agentId: agentIds.other, scopeKind: "issue", issueId: issueIds.otherCompany, status: "running", invocationSource: "assignment", startedAt: ago(15 * MINUTE_MS) },
    ]);

    const routing = decisionRoutingService(db);
    const prepared = await routing.prepare({
      companyId: companyA,
      subjectKind: "interaction",
      kind: "request_confirmation",
      payload: { prompt: question },
      issueId: issueIds.waiting,
      issueProjectId: null,
      creatorAgentId: agentIds.backend,
      category: "technical",
      card: {
        question,
        what: "Somali'deki kullanıcılar eski adrese ulaşamıyor.",
        why: "Eski adres bu ülkede engellendi.",
        ifYes: "Yeni adres bu hafta devreye girer.",
        ifNo: "Somali'deki kullanıcılar bağlanamamaya devam eder.",
      },
      enforceCard: true,
    });
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId: companyA,
        issueId: issueIds.waiting,
        kind: "request_confirmation",
        status: "pending",
        payload: { version: 1, prompt: question } as never,
        createdByAgentId: agentIds.backend,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
        createdAt: ago(4 * HOUR_MS),
      })
      .returning();
    await routing.record({ companyId: companyA, subjectKind: "interaction", subjectId: interaction!.id, issueId: issueIds.waiting, prepared: prepared! });
    // A question addressed to an agent is agent work, not a decision.
    await db.insert(issueThreadInteractions).values({
      companyId: companyA,
      issueId: issueIds.review,
      kind: "request_confirmation",
      status: "pending",
      payload: { version: 1, prompt: "QA, bakar mısın?" } as never,
      addresseeAgentId: agentIds.qa,
    });

    await db.insert(resourceWaitEpisodes).values({
      companyId: companyA,
      agentId: agentIds.guard,
      kind: "ai_account",
      reason: "usage_limit",
      scope: "account",
      resourceKey: `account:${randomUUID()}`,
      since: ago(2 * HOUR_MS),
      resumeAt: new Date(now.getTime() + 10 * HOUR_MS),
    });

    const board = (userId: string, companyId: string, membershipRole: string): Express.Request["actor"] => ({
      type: "board",
      source: "session",
      userId,
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole, status: "active" }],
      isInstanceAdmin: false,
    });
    actors.owner = board(users.owner, companyA, "owner");
    actors.operator = board(users.operator, companyA, "operator");
    actors.ownerB = board(users.ownerB, companyB, "owner");
    actors.agentB = { type: "agent", agentId: agentIds.other, companyId: companyB, source: "agent_key" };
    actors.local = { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true };
  }, 60_000);

  afterAll(async () => {
    await stopDb?.();
  });

  async function overview(readCondition?: SQL<boolean>) {
    return agentWorkService(db).overview(companyA, { now, dayStart: ago(2 * HOUR_MS), readCondition });
  }

  it("lists the company's agents with their room, run limit, active runs and timeline", async () => {
    const result = await overview();
    expect(result.agents.map((agent) => agent.name)).toEqual(["AppReviewGuard", "BackendEngineer", "Metin Yazarı", "QA"]);

    const backend = result.agents.find((agent) => agent.id === agentIds.backend)!;
    expect(backend.room?.key).toBe("teknoloji");
    expect(backend.maxConcurrentRuns).toBe(2);
    expect(backend.activeRuns.map((run) => [run.id, run.status, run.issue?.identifier ?? null])).toEqual([
      [runIds.running, "running", "VPN-1"],
      [runIds.timer, "running", null],
      [runIds.queued, "queued", "VPN-2"],
    ]);
    expect(backend.activeRuns[1]).toMatchObject({ restricted: false, invocationSource: "timer" });
    expect(backend.activeRuns[2]!.startedAt).toBeNull();
    // Fork (chat lane): in a company with rooms only coordinators get a chat slot by default; no person woke these runs.
    expect(backend.chatLaneSlots).toBe(0);
    expect(backend.activeRuns.map((run) => run.lane)).toEqual(["normal", "normal", "normal"]);
    // Oldest first; the 30-hour-old run is outside the 12-hour window.
    expect(backend.timelineRuns.map((run) => run.id)).toEqual([runIds.finished, runIds.running, runIds.timer]);
    expect(backend.timelineRuns[0]).toMatchObject({ status: "succeeded", finishedAt: ago(2 * HOUR_MS).toISOString() });
    expect(backend.timelineRuns[1]!.finishedAt).toBeNull();
    expect(backend.lastRunAt).toBe(ago(20 * MINUTE_MS).toISOString());

    const idle = result.agents.find((agent) => agent.id === agentIds.idle)!;
    expect(idle).toMatchObject({ room: null, maxConcurrentRuns: 1, activeRuns: [], timelineRuns: [], waiting: [], limitWait: null, lastRunAt: null });
    expect(result.window.end).toBe(now.toISOString());
    expect(result.window.start).toBe(ago(12 * HOUR_MS).toISOString());
  });

  it("queues the agent's open tasks without a run and flags the ones waiting for a decision", async () => {
    const backend = (await overview()).agents.find((agent) => agent.id === agentIds.backend)!;
    // VPN-1 runs and VPN-2 has a queued run, so only VPN-3 waits in the queue.
    expect(backend.queued.count).toBe(1);
    const qa = (await overview()).agents.find((agent) => agent.id === agentIds.qa)!;
    // VPN-6 runs and VPN-4 is in review; VPN-8 is in progress with no run.
    expect(qa.queued).toEqual({
      count: 1,
      items: [{ id: issueIds.betweenRuns, identifier: "VPN-8", title: "Bölge kontrolü", status: "in_progress", priority: "medium", waitingDecision: false }],
    });
    expect(backend.queued.items).toEqual([
      { id: issueIds.waiting, identifier: "VPN-3", title: "Somali alan adı", status: "todo", priority: "critical", waitingDecision: true },
    ]);
    expect(backend.waiting).toHaveLength(1);
    expect(backend.waiting[0]).toMatchObject({
      subjectKind: "interaction",
      issue: { identifier: "VPN-3" },
      question,
      room: { key: "teknoloji" },
      deciders: [{ userId: users.owner, name: "owner" }],
      urgency: "normal",
      since: ago(4 * HOUR_MS).toISOString(),
    });
    expect(backend.waiting[0]!.deadlineAt).not.toBeNull();
  });

  it("shows a usage-limit wait on the agent that waits for it", async () => {
    const guard = (await overview()).agents.find((agent) => agent.id === agentIds.guard)!;
    expect(guard.limitWait).toEqual({
      kind: "ai_account",
      reason: "usage_limit",
      since: ago(2 * HOUR_MS).toISOString(),
      resumeAt: new Date(now.getTime() + 10 * HOUR_MS).toISOString(),
    });
  });

  it("counts each flow stage company-wide and lists the readable tasks", async () => {
    const { flow } = await overview();
    // VPN-3 (critical), VPN-8 (in progress between runs), VPN-2 (its run waits for a slot) and VPN-7 (low) wait.
    expect(flow.queued.count).toBe(4);
    expect(flow.queued.items.map((item) => [item.issue?.identifier, item.waitingForSlot])).toEqual([
      ["VPN-3", false],
      ["VPN-8", false],
      ["VPN-2", true],
      ["VPN-7", false],
    ]);
    expect(flow.queued.oldestSince).toBe(ago(5 * HOUR_MS).toISOString());
    // Running now: VPN-1, the timer run without a task (listed as the run) and VPN-6. VPN-2's run is only queued.
    expect(flow.running.count).toBe(3);
    expect(flow.running.items.map((item) => item.issue?.identifier ?? item.run?.id)).toEqual(["VPN-1", runIds.timer, "VPN-6"]);
    expect(flow.running.items[1]).toEqual({
      issue: null,
      run: { id: runIds.timer, invocationSource: "timer" },
      assigneeAgentId: agentIds.backend,
      assigneeUserName: null,
      since: ago(20 * MINUTE_MS).toISOString(),
      deciders: [],
      waitingForSlot: false,
    });
    expect(flow.running.oldestSince).toBe(ago(30 * MINUTE_MS).toISOString());
    expect(flow.inReview).toMatchObject({ count: 1, oldestSince: ago(3 * HOUR_MS).toISOString() });
    expect(flow.inReview.items[0]).toMatchObject({ issue: { identifier: "VPN-4" }, assigneeAgentId: agentIds.qa });
    expect(flow.waitingDecision.count).toBe(1);
    expect(flow.waitingDecision.items[0]).toMatchObject({
      issue: { identifier: "VPN-3" },
      assigneeAgentId: agentIds.backend,
      deciders: [{ userId: users.owner, name: "owner" }],
    });
    expect(flow.doneToday).toMatchObject({ count: 1, items: [{ issue: { identifier: "VPN-5" } }] });

    const yesterdayOnly = await agentWorkService(db).overview(companyA, { now, dayStart: ago(30 * MINUTE_MS) });
    expect(yesterdayOnly.flow.doneToday).toEqual({ count: 0, oldestSince: null, items: [] });
  });

  it("withholds the title of a task the viewer cannot read but keeps its run's timing and the counts", async () => {
    const result = await overview(sql<boolean>`${issues.visibility} = 'open'`);
    const qa = result.agents.find((agent) => agent.id === agentIds.qa)!;
    expect(qa.activeRuns).toHaveLength(1);
    expect(qa.activeRuns[0]).toMatchObject({ id: runIds.secret, issue: null, restricted: true, status: "running" });
    expect(qa.timelineRuns[0]).toMatchObject({ id: runIds.secret, issue: null, restricted: true });
    expect(result.flow.running.count).toBe(3);
    expect(result.flow.running.items.map((item) => item.issue?.identifier ?? null)).toEqual(["VPN-1", null]);
    expect(JSON.stringify(result)).not.toContain("Gizli maaş tablosu");
    expect(JSON.stringify(result)).not.toContain("VPN-6");
  });

  it("serves members of the company and refuses other companies", async () => {
    const local = await request(app()).get(`/api/companies/${companyA}/agent-work`).set("x-actor", "local");
    expect(local.status, local.text).toBe(200);
    const body = local.body as AgentWorkResponse;
    expect(body.agents.map((agent) => agent.id)).not.toContain(agentIds.other);
    expect(body.agents.map((agent) => agent.id)).not.toContain(agentIds.gone);
    expect(local.text).not.toContain("Other company task");

    const owner = await request(app())
      .get(`/api/companies/${companyA}/agent-work`)
      .query({ dayStart: ago(2 * HOUR_MS).toISOString() })
      .set("x-actor", "owner");
    expect(owner.status, owner.text).toBe(200);
    expect((owner.body as AgentWorkResponse).dayStart).toBe(ago(2 * HOUR_MS).toISOString());
    expect(owner.text).toContain("Gizli maaş tablosu");

    // The operator is neither responsible for nor granted the private task, and still sees the open ones.
    const operator = await request(app()).get(`/api/companies/${companyA}/agent-work`).set("x-actor", "operator");
    expect(operator.status, operator.text).toBe(200);
    expect(operator.text).not.toContain("Gizli maaş tablosu");
    const operatorView = operator.body as AgentWorkResponse;
    const qa = operatorView.agents.find((agent) => agent.id === agentIds.qa)!;
    expect(qa.activeRuns[0]).toMatchObject({ restricted: true, issue: null });
    const backend = operatorView.agents.find((agent) => agent.id === agentIds.backend)!;
    expect(backend.activeRuns[0]).toMatchObject({ restricted: false, issue: { identifier: "VPN-1", title: "Bağlantı hataları ölçümü" } });
    expect(backend.waiting.map((item) => item.issue.identifier)).toEqual(["VPN-3"]);
    expect(operatorView.flow.running.count).toBe(3);
    expect(operatorView.flow.running.items.map((item) => item.issue?.identifier ?? item.run?.id)).toEqual([
      "VPN-1",
      runIds.timer,
    ]);

    expect((await request(app()).get(`/api/companies/${companyA}/agent-work`).set("x-actor", "ownerB")).status).toBe(403);
    expect((await request(app()).get(`/api/companies/${companyA}/agent-work`).set("x-actor", "agentB")).status).toBe(403);
    expect((await request(app()).get(`/api/companies/${companyA}/agent-work`)).status).toBe(401);
  });

  it("lists pending approvals, drops limit waits that ended, and keeps a run going for over a day", async () => {
    // A company of its own, so the counts above stay as they are.
    const companyC = randomUUID();
    await db.insert(companies).values({
      id: companyC,
      name: "Approvals",
      issuePrefix: `Y${companyC.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
    });
    const agentC = {
      approver: randomUUID(),
      closedTask: randomUUID(),
      settledRun: randomUUID(),
      creditWait: randomUUID(),
      longRun: randomUUID(),
    };
    await db.insert(agents).values([
      { id: agentC.approver, companyId: companyC, name: "Onay bekleyen", role: "general", status: "idle" },
      { id: agentC.closedTask, companyId: companyC, name: "Kapanan iş", role: "general", status: "idle" },
      { id: agentC.settledRun, companyId: companyC, name: "Biten çalışma", role: "general", status: "idle" },
      { id: agentC.creditWait, companyId: companyC, name: "Kredi bekleyen", role: "general", status: "idle" },
      { id: agentC.longRun, companyId: companyC, name: "Uzun çalışma", role: "general", status: "running" },
    ]);
    const issueC = {
      budget: randomUUID(),
      release: randomUUID(),
      closed: randomUUID(),
      settled: randomUUID(),
      credit: randomUUID(),
      long: randomUUID(),
    };
    await db.insert(issues).values([
      { id: issueC.budget, companyId: companyC, title: "Bütçe artışı", status: "todo", priority: "high", identifier: "APR-1", assigneeAgentId: agentC.approver },
      { id: issueC.release, companyId: companyC, title: "Sürüm yayını", status: "in_review", priority: "medium", identifier: "APR-2", assigneeAgentId: agentC.approver },
      { id: issueC.closed, companyId: companyC, title: "Kapanan iş", status: "done", priority: "medium", identifier: "APR-3", assigneeAgentId: agentC.closedTask, completedAt: ago(26 * HOUR_MS) },
      { id: issueC.settled, companyId: companyC, title: "Yarım kalan iş", status: "todo", priority: "medium", identifier: "APR-4", assigneeAgentId: agentC.settledRun },
      { id: issueC.credit, companyId: companyC, title: "Kredi bekleyen iş", status: "todo", priority: "medium", identifier: "APR-5", assigneeAgentId: agentC.creditWait },
      { id: issueC.long, companyId: companyC, title: "Uzun taşıma", status: "in_progress", priority: "medium", identifier: "APR-6", assigneeAgentId: agentC.longRun },
    ]);

    const approvalC = { routed: randomUUID(), linked: randomUUID(), decided: randomUUID() };
    await db.insert(approvals).values([
      { id: approvalC.routed, companyId: companyC, type: "budget_override", status: "pending", payload: { title: "Bütçe aşımı" }, requestedByAgentId: agentC.approver, createdAt: ago(6 * HOUR_MS) },
      { id: approvalC.linked, companyId: companyC, type: "release", status: "pending", payload: { title: "Sürüm 5.1 yayınlansın mı?" }, requestedByAgentId: agentC.approver, createdAt: ago(2 * HOUR_MS) },
      { id: approvalC.decided, companyId: companyC, type: "release", status: "approved", payload: { title: "Eski onay" }, requestedByAgentId: agentC.approver, createdAt: ago(8 * HOUR_MS) },
    ]);
    // Routed to a decider and also linked to the task: listed once, with the card's question.
    await db.insert(decisionRoutes).values({
      companyId: companyC,
      subjectKind: "approval",
      subjectId: approvalC.routed,
      issueId: issueC.budget,
      card: { question: "Bütçeyi ayda 200 dolar artıralım mı?" },
      urgency: "urgent",
      deciderUserIds: [users.deciderC],
    });
    await db.insert(issueApprovals).values([
      { companyId: companyC, issueId: issueC.budget, approvalId: approvalC.routed },
      { companyId: companyC, issueId: issueC.release, approvalId: approvalC.linked },
      { companyId: companyC, issueId: issueC.release, approvalId: approvalC.decided },
    ]);

    const runC = { settled: randomUUID(), retry: randomUUID(), long: randomUUID() };
    await db.insert(heartbeatRuns).values([
      { id: runC.settled, companyId: companyC, agentId: agentC.settledRun, scopeKind: "issue", issueId: issueC.settled, status: "failed", invocationSource: "assignment", createdAt: ago(28 * HOUR_MS), startedAt: ago(28 * HOUR_MS), finishedAt: ago(27 * HOUR_MS) },
      { id: runC.retry, companyId: companyC, agentId: agentC.creditWait, scopeKind: "issue", issueId: issueC.credit, status: "scheduled_retry", invocationSource: "assignment", createdAt: ago(HOUR_MS) },
      { id: runC.long, companyId: companyC, agentId: agentC.longRun, scopeKind: "issue", issueId: issueC.long, status: "running", invocationSource: "assignment", createdAt: ago(30 * HOUR_MS), startedAt: ago(30 * HOUR_MS) },
    ]);
    const waitEpisode = (agentId: string, issueId: string, extra: Partial<typeof resourceWaitEpisodes.$inferInsert>) => ({
      companyId: companyC,
      agentId,
      issueId,
      kind: "ai_account" as const,
      reason: "usage_limit",
      scope: "account" as const,
      resourceKey: `account:${randomUUID()}`,
      since: ago(3 * HOUR_MS),
      resumeAt: new Date(now.getTime() + 5 * HOUR_MS),
      ...extra,
    });
    await db.insert(resourceWaitEpisodes).values([
      // The task closed while it waited: no longer a wait.
      waitEpisode(agentC.closedTask, issueC.closed, {}),
      // The run that waited has settled (the issue gate cancelled it): no longer a wait.
      waitEpisode(agentC.settledRun, issueC.settled, { currentRunId: runC.settled }),
      // Waiting for credit on a device's own login; the retry is scheduled, the reset time unknown.
      waitEpisode(agentC.creditWait, issueC.credit, {
        currentRunId: runC.retry,
        kind: "device_login",
        reason: "credit_balance",
        scope: "device",
        resourceKey: `device:${randomUUID()}`,
        since: ago(HOUR_MS),
        resumeAt: null,
      }),
    ]);

    const result = await agentWorkService(db).overview(companyC, { now, dayStart: ago(2 * HOUR_MS) });
    const agentOf = (id: string) => result.agents.find((agent) => agent.id === id)!;

    const approver = agentOf(agentC.approver);
    expect(approver.waiting).toEqual([
      {
        subjectKind: "approval",
        subjectId: approvalC.routed,
        issue: { id: issueC.budget, identifier: "APR-1", title: "Bütçe artışı" },
        question: "Bütçeyi ayda 200 dolar artıralım mı?",
        room: null,
        deciders: [{ userId: users.deciderC, name: "deciderC" }],
        urgency: "urgent",
        since: ago(6 * HOUR_MS).toISOString(),
        deadlineAt: null,
      },
      {
        subjectKind: "approval",
        subjectId: approvalC.linked,
        issue: { id: issueC.release, identifier: "APR-2", title: "Sürüm yayını" },
        question: "Sürüm 5.1 yayınlansın mı?",
        room: null,
        deciders: [],
        urgency: "normal",
        since: ago(2 * HOUR_MS).toISOString(),
        deadlineAt: null,
      },
    ]);
    expect(approver.queued.items).toEqual([
      { id: issueC.budget, identifier: "APR-1", title: "Bütçe artışı", status: "todo", priority: "high", waitingDecision: true },
    ]);
    expect(result.flow.waitingDecision.count).toBe(2);
    expect(result.flow.waitingDecision.oldestSince).toBe(ago(6 * HOUR_MS).toISOString());
    expect(result.flow.waitingDecision.items.map((item) => [item.issue?.identifier, item.deciders.map((person) => person.name)])).toEqual([
      ["APR-1", ["deciderC"]],
      ["APR-2", []],
    ]);

    expect(agentOf(agentC.closedTask).limitWait).toBeNull();
    expect(agentOf(agentC.settledRun).limitWait).toBeNull();
    expect(agentOf(agentC.creditWait).limitWait).toEqual({
      kind: "device_login",
      reason: "credit_balance",
      since: ago(HOUR_MS).toISOString(),
      resumeAt: null,
    });

    // Started 30 hours ago, before the timeline's lookback, and still running: it stays on the timeline.
    const longRun = agentOf(agentC.longRun);
    expect(longRun.activeRuns.map((run) => run.id)).toEqual([runC.long]);
    expect(longRun.timelineRuns).toEqual([
      {
        id: runC.long,
        status: "running",
        issue: { id: issueC.long, identifier: "APR-6", title: "Uzun taşıma" },
        restricted: false,
        invocationSource: "assignment",
        startedAt: ago(30 * HOUR_MS).toISOString(),
        finishedAt: null,
      },
    ]);
    // The settled run ended before the window, so it is not on the timeline.
    expect(agentOf(agentC.settledRun).timelineRuns).toEqual([]);
    expect(result.flow.running).toMatchObject({ count: 1, oldestSince: ago(30 * HOUR_MS).toISOString() });
    expect(result.flow.running.items.map((item) => item.issue?.identifier)).toEqual(["APR-6"]);
  });

  // Fork (chat lane, plan §7.13): the lane of each active run and the agent's chat slots, as dispatch applies them.
  it("marks the runs a person waits for and waits for a slot by lane", async () => {
    const companyL = randomUUID();
    const companyN = randomUUID();
    await db.insert(companies).values([
      { id: companyL, name: "Lanes", issuePrefix: `L${companyL.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyN, name: "No rooms", issuePrefix: `N${companyN.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await departmentService(db).applyPreset(companyL, { preset: "app_company" });
    const agentL = { pm: randomUUID(), designer: randomUUID(), ios: randomUUID(), grok: randomUUID(), plain: randomUUID() };
    await db.insert(agents).values([
      { id: agentL.pm, companyId: companyL, name: "Project Manager", role: "pm", status: "running", runtimeConfig: { heartbeat: { maxConcurrentRuns: 1 } } },
      // An operator gave the designer a chat slot (a designer that is not a coordinator has none by default).
      { id: agentL.designer, companyId: companyL, name: "SecurezoneDesigner", role: "designer", status: "running", runtimeConfig: { heartbeat: { maxConcurrentRuns: 1, maxConcurrentChatRuns: 1 } } },
      { id: agentL.ios, companyId: companyL, name: "SecurezoneiOS", role: "engineer", status: "running", runtimeConfig: { heartbeat: { maxConcurrentRuns: 1, maxConcurrentChatRuns: 0 } } },
      { id: agentL.grok, companyId: companyL, name: "Grok", role: "general", status: "running", adapterType: "paperclip_runner", adapterConfig: { provider: "grok_bot" } },
      { id: agentL.plain, companyId: companyN, name: "Planner", role: "pm", status: "running" },
    ]);
    const issueL = {
      chat: randomUUID(), pmTask: randomUUID(), designerTask: randomUUID(), designerPiece: randomUUID(),
      designerQueued: randomUUID(), iosTask: randomUUID(), iosPiece: randomUUID(), grokChat: randomUUID(), plainChat: randomUUID(),
    };
    const issueN = randomUUID();
    const chatOf = (agentId: string) => ({ conversationAgentId: agentId, conversationUserId: users.owner, conversationState: "active" as const });
    await db.insert(issues).values([
      { id: issueL.chat, companyId: companyL, title: "Chat with Project Manager", status: "in_progress", priority: "medium", identifier: "LAN-1", assigneeAgentId: agentL.pm, ...chatOf(agentL.pm) },
      { id: issueL.pmTask, companyId: companyL, title: "Sürüm planı", status: "in_progress", priority: "medium", identifier: "LAN-2", assigneeAgentId: agentL.pm },
      { id: issueL.designerTask, companyId: companyL, title: "Paywall render", status: "in_progress", priority: "medium", identifier: "LAN-3", assigneeAgentId: agentL.designer },
      { id: issueL.designerPiece, companyId: companyL, title: "Ana ekran tasarımı", status: "in_progress", priority: "high", identifier: "LAN-4", assigneeAgentId: agentL.designer, createdAt: ago(3 * HOUR_MS) },
      { id: issueL.designerQueued, companyId: companyL, title: "Mağaza görseli", status: "todo", priority: "high", identifier: "LAN-5", assigneeAgentId: agentL.designer, createdAt: ago(2 * HOUR_MS) },
      { id: issueL.iosTask, companyId: companyL, title: "5.0.9 düzeltmesi", status: "in_progress", priority: "medium", identifier: "LAN-6", assigneeAgentId: agentL.ios },
      { id: issueL.iosPiece, companyId: companyL, title: "Ayarlar ekranı", status: "in_progress", priority: "high", identifier: "LAN-7", assigneeAgentId: agentL.ios, createdAt: ago(HOUR_MS) },
      { id: issueL.grokChat, companyId: companyL, title: "Chat with Grok", status: "in_progress", priority: "medium", identifier: "LAN-8", assigneeAgentId: agentL.grok, ...chatOf(agentL.grok) },
      { id: issueN, companyId: companyN, title: "Chat with Planner", status: "in_progress", priority: "medium", identifier: "NOR-1", assigneeAgentId: agentL.plain, ...chatOf(agentL.plain) },
    ]);
    await db.insert(creativeItems).values([
      { companyId: companyL, issueId: issueL.designerPiece, kind: "design", stage: "revision" },
      { companyId: companyL, issueId: issueL.iosPiece, kind: "design", stage: "revision" },
    ]);
    const personWake = async (companyId: string, agentId: string, issueId: string) => {
      const [wake] = await db.insert(agentWakeupRequests).values({
        companyId, agentId, source: "on_demand", reason: "issue_commented", status: "queued",
        requestedByActorType: "user", requestedByActorId: users.owner, payload: { issueId },
      }).returning();
      return wake!.id;
    };
    const runL = {
      pmNormal: randomUUID(), pmChat: randomUUID(), designerNormal: randomUUID(), designerPiece: randomUUID(),
      designerQueued: randomUUID(), iosNormal: randomUUID(), iosPiece: randomUUID(), grokChat: randomUUID(), plainChat: randomUUID(),
    };
    const run = (id: string, companyId: string, agentId: string, issueId: string, status: "queued" | "running", wakeupRequestId: string | null = null) => ({
      id, companyId, agentId, scopeKind: "issue" as const, issueId, status, invocationSource: "on_demand", wakeupRequestId,
      contextSnapshot: { issueId }, createdAt: ago(10 * MINUTE_MS), startedAt: status === "running" ? ago(9 * MINUTE_MS) : null,
    });
    await db.insert(heartbeatRuns).values([
      run(runL.pmNormal, companyL, agentL.pm, issueL.pmTask, "running"),
      run(runL.pmChat, companyL, agentL.pm, issueL.chat, "running", await personWake(companyL, agentL.pm, issueL.chat)),
      run(runL.designerNormal, companyL, agentL.designer, issueL.designerTask, "running"),
      run(runL.designerPiece, companyL, agentL.designer, issueL.designerPiece, "queued", await personWake(companyL, agentL.designer, issueL.designerPiece)),
      run(runL.designerQueued, companyL, agentL.designer, issueL.designerQueued, "queued"),
      run(runL.iosNormal, companyL, agentL.ios, issueL.iosTask, "running"),
      run(runL.iosPiece, companyL, agentL.ios, issueL.iosPiece, "queued", await personWake(companyL, agentL.ios, issueL.iosPiece)),
      run(runL.grokChat, companyL, agentL.grok, issueL.grokChat, "running", await personWake(companyL, agentL.grok, issueL.grokChat)),
      run(runL.plainChat, companyN, agentL.plain, issueN, "running", await personWake(companyN, agentL.plain, issueN)),
    ]);

    const lanes = await agentWorkService(db).overview(companyL, { now });
    const byName = new Map(lanes.agents.map((agent) => [agent.name, agent]));
    const laneOf = (name: string) => Object.fromEntries((byName.get(name)?.activeRuns ?? []).map((active) => [active.id, active.lane]));
    expect(byName.get("Project Manager")!.chatLaneSlots).toBe(1);
    expect(laneOf("Project Manager")).toEqual({ [runL.pmNormal]: "normal", [runL.pmChat]: "chat" });
    expect(byName.get("SecurezoneDesigner")!.chatLaneSlots).toBe(1);
    expect(laneOf("SecurezoneDesigner")).toEqual({ [runL.designerNormal]: "normal", [runL.designerPiece]: "chat", [runL.designerQueued]: "normal" });
    // Override 0: no chat slot, though a person's comment still makes a chat-lane run.
    expect(byName.get("SecurezoneiOS")!.chatLaneSlots).toBe(0);
    expect(laneOf("SecurezoneiOS")).toEqual({ [runL.iosNormal]: "normal", [runL.iosPiece]: "chat" });
    // A single-turn runner provider gets no lane at all.
    expect(byName.get("Grok")!.chatLaneSlots).toBe(0);
    expect(laneOf("Grok")).toEqual({ [runL.grokChat]: "normal" });

    // The designer's chat slot is free, so its piece does not wait for a slot; the iOS agent has none free.
    const queued = new Map(lanes.flow.queued.items.map((item) => [item.issue?.identifier, item.waitingForSlot]));
    expect(queued.get("LAN-4")).toBe(false);
    expect(queued.get("LAN-7")).toBe(true);
    // A normal queued run keeps today's meaning: it waits for a slot.
    expect(queued.get("LAN-5")).toBe(true);

    // Without rooms there are no lanes: every run is normal and no agent has chat slots.
    const plain = (await agentWorkService(db).overview(companyN, { now })).agents.find((agent) => agent.id === agentL.plain)!;
    expect(plain.chatLaneSlots).toBe(0);
    expect(plain.activeRuns.map((active) => [active.id, active.lane])).toEqual([[runL.plainChat, "normal"]]);
  });

  // Fork (flow-waits): the rail's company totals of the rooms' waits (plan §7.12).
  it("adds the rooms' unassigned and coordinator-held tasks, each once, for tasks the viewer may read", async () => {
    // Company A's rooms have no products, releases or leads: nothing waits there.
    const empty = { count: 0, oldestSince: null, oldestTask: null, rooms: [] };
    expect((await overview()).flowWaits).toEqual({
      companyId: companyA,
      generatedAt: now.toISOString(),
      unassigned: empty,
      coordinator: empty,
    });

    const companyD = randomUUID();
    await db.insert(companies).values({
      id: companyD,
      name: "Waits",
      issuePrefix: `Z${companyD.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
    });
    const lead = randomUUID();
    await db.insert(agents).values({ id: lead, companyId: companyD, name: "Uygulama Yöneticisi", role: "pm", status: "idle" });
    const [product] = await db.insert(projects).values({ companyId: companyD, name: "Control Center" }).returning();
    const depts = departmentService(db);
    const preset = await depts.applyPreset(companyD, { preset: "app_company", leads: [{ roomKey: "teknoloji", agentId: lead }] });
    const technology = preset.departments.find((room) => room.key === "teknoloji")!;
    await depts.setProjects((await depts.getById(technology.id))!, [product!.id]);
    const [release] = await db
      .insert(roadmapItems)
      .values({ companyId: companyD, kind: "release", projectId: product!.id, departmentId: technology.id, title: "Panel 2.0", status: "planned" })
      .returning();
    const issueD = { open: randomUUID(), secret: randomUUID(), held: randomUUID() };
    await db.insert(issues).values([
      { id: issueD.open, companyId: companyD, title: "Panel F3", status: "todo", priority: "medium", identifier: "WAI-1", projectId: product!.id, createdAt: ago(50 * HOUR_MS) },
      { id: issueD.secret, companyId: companyD, title: "Gizli panel işi", status: "backlog", priority: "medium", identifier: "WAI-2", projectId: product!.id, visibility: "private", privacyRootIssueId: issueD.secret, createdAt: ago(70 * HOUR_MS) },
      { id: issueD.held, companyId: companyD, title: "Panel tablosu", status: "todo", priority: "high", identifier: "WAI-3", projectId: product!.id, assigneeAgentId: lead, createdAt: ago(30 * HOUR_MS) },
    ]);
    await db.insert(roadmapItemIssues).values({ companyId: companyD, roadmapItemId: release!.id, issueId: issueD.held, kind: "release" });

    const all = (await agentWorkService(db).overview(companyD, { now })).flowWaits;
    expect(all.unassigned).toMatchObject({
      count: 2,
      oldestSince: ago(70 * HOUR_MS).toISOString(),
      oldestTask: { identifier: "WAI-2" },
      rooms: [{ room: { key: "teknoloji" }, count: 2 }],
    });
    expect(all.coordinator).toMatchObject({
      count: 1,
      oldestSince: ago(30 * HOUR_MS).toISOString(),
      oldestTask: { identifier: "WAI-3", title: "Panel tablosu" },
      rooms: [{ room: { key: "teknoloji", name: "Teknoloji" }, count: 1 }],
    });

    // A viewer who may not read the private task neither sees nor counts it.
    const limited = await agentWorkService(db).overview(companyD, { now, readCondition: sql<boolean>`${issues.visibility} = 'open'` });
    expect(limited.flowWaits.unassigned).toMatchObject({
      count: 1,
      oldestSince: ago(50 * HOUR_MS).toISOString(),
      oldestTask: { identifier: "WAI-1" },
    });
    expect(JSON.stringify(limited.flowWaits)).not.toContain("Gizli panel işi");
  });
});
