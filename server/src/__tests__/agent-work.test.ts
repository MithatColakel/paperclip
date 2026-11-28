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
  issueComments,
  issueRelations,
  issueThreadInteractions,
  issueWaitReasons,
  issues,
  projects,
  resourceWaitEpisodes,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import { AGENT_DEFAULT_MAX_CONCURRENT_RUNS, AGENT_WORK_DEFAULT_RUN_MS, type AgentWorkResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { agentWorkRoutes } from "../routes/agent-work.js";
import {
  agentMaxConcurrentRuns,
  agentWorkService,
  agentWorkState,
  blockedKindFor,
  dispatchOrder,
  resolveDayStart,
  runEstimateFor,
  wakeCodeFor,
} from "../services/agent-work.js";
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

  // Fork (agent work UX §C2): the stored wake reason in the words the page uses.
  it("maps the stored wake reasons of queued runs to the page's wake codes", () => {
    const code = (reason: string | null, extra: Partial<Parameters<typeof wakeCodeFor>[0]> = {}) =>
      wakeCodeFor({ reason, invocationSource: "automation", interactionResolved: false, conversation: false, ...extra });
    expect(code("issue_blockers_resolved")).toBe("blockers_resolved");
    expect(code("issue_assigned")).toBe("assigned");
    expect(code("issue_commented")).toBe("commented");
    // A comment wake that carries an answered question is the answer to a decision.
    expect(code("issue_commented", { interactionResolved: true })).toBe("decision_answered");
    // A person's message in the agent's chat.
    expect(code("issue_commented", { conversation: true })).toBe("chat_message");
    expect(code("issue_comment_mentioned")).toBe("mentioned");
    expect(code("issue_children_completed")).toBe("children_completed");
    expect(code("execution_changes_requested")).toBe("changes_requested");
    expect(code("retry_failed_run")).toBe("retry");
    expect(code("transient_failure_retry")).toBe("retry");
    expect(code("provider_quota_recovery")).toBe("limit_reset");
    expect(code("issue_monitor_due")).toBe("monitor");
    // A reason the page does not word gets the neutral fallback, except on a timer run.
    expect(code("some_new_reason")).toBe("other");
    expect(code("some_new_reason", { invocationSource: "timer" })).toBe("timer");
    // Without a stored reason, how the run started names it.
    expect(code(null, { invocationSource: "timer" })).toBe("timer");
    expect(code(null, { invocationSource: "assignment" })).toBe("assigned");
    expect(code(null, { invocationSource: "on_demand" })).toBe("manual");
    expect(code("  ", { invocationSource: "automation" })).toBe("other");
  });

  // Fork (agent work UX §C1): one state per agent, the first rule that applies.
  it("gives each agent one state: working, in line, waiting or idle", () => {
    const base = {
      status: "idle",
      runningCount: 0,
      queuedRunCount: 0,
      queuedTaskCount: 0,
      limitWait: false,
      decisionCount: 0,
      blockedCount: 0,
    };
    const state = (extra: Partial<typeof base>) => agentWorkState({ ...base, ...extra });
    expect(state({ runningCount: 1, limitWait: true, queuedRunCount: 3 })).toEqual({ state: "running", reason: "running" });
    expect(state({ limitWait: true, queuedRunCount: 2 })).toEqual({ state: "waiting", reason: "limit" });
    expect(state({ status: "paused", queuedTaskCount: 1 })).toEqual({ state: "waiting", reason: "agent_status" });
    expect(state({ queuedRunCount: 2, queuedTaskCount: 4 })).toEqual({ state: "queued", reason: "queued_runs" });
    expect(state({ queuedTaskCount: 4, decisionCount: 1 })).toEqual({ state: "queued", reason: "queued_tasks" });
    expect(state({ decisionCount: 1, blockedCount: 5 })).toEqual({ state: "waiting", reason: "decision" });
    expect(state({ blockedCount: 5 })).toEqual({ state: "waiting", reason: "blocked" });
    // A paused agent with nothing waiting is idle; its status shows next to the state.
    expect(state({ status: "paused" })).toEqual({ state: "idle", reason: "idle" });
    expect(state({})).toEqual({ state: "idle", reason: "idle" });
  });

  // Fork (agent work UX §C2): the queue order dispatch uses (heartbeat/queue.ts), read-only.
  it("orders an agent's queued runs the way queue dispatch starts them", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 10, 27, 20, minute));
    const issues: Record<string, { status: string; priority: string }> = {
      started: { status: "in_progress", priority: "low" },
      critical: { status: "todo", priority: "critical" },
      medium: { status: "todo", priority: "medium" },
      blocked: { status: "todo", priority: "critical" },
    };
    const runs = [
      { id: "medium-old", createdAt: at(1), issueId: "medium" },
      { id: "no-task", createdAt: at(2), issueId: null },
      { id: "blocked", createdAt: at(3), issueId: "blocked" },
      { id: "critical", createdAt: at(4), issueId: "critical" },
      { id: "started", createdAt: at(5), issueId: "started" },
      { id: "chat", createdAt: at(6), issueId: "medium" },
    ];
    const facts = { issue: (id: string) => issues[id] ?? null, dependencyReady: (id: string) => id !== "blocked" };
    // In progress first, then ready tasks by priority, then runs without a task, then tasks still blocked.
    expect(dispatchOrder(runs, facts, new Map()).map((run) => run.id)).toEqual([
      "started",
      "critical",
      "medium-old",
      "chat",
      "no-task",
      "blocked",
    ]);
    // A chat-lane run goes first (plan §7.13).
    expect(dispatchOrder(runs, facts, new Map([["chat", "chat" as const]])).map((run) => run.id)[0]).toBe("chat");
  });

  // Fork (agent work UX §C3): the stated wait first, then the blockers, then a reason found elsewhere.
  it("says what a blocked task waits for, or that no reason is written", () => {
    const release = { id: "release-1", label: "Ürün A iOS 2.0", status: "in_progress" };
    const base = {
      reasonKind: null,
      blockerReleases: [],
      hiddenBlockerCount: 0,
      pendingDecision: false,
      limit: false,
      unblockOwner: false,
      resolvedBlockerCount: 0,
    };
    const kind = (extra: Partial<Parameters<typeof blockedKindFor>[0]>) => blockedKindFor({ ...base, ...extra });
    expect(kind({ reasonKind: "device", blockerReleases: [null], pendingDecision: true })).toEqual({ kind: "device", release: null });
    expect(kind({ blockerReleases: [null], pendingDecision: true })).toEqual({ kind: "task", release: null });
    expect(kind({ blockerReleases: [release, release] })).toEqual({ kind: "release", release });
    // Blockers in two places, or one the viewer cannot see, are tasks to wait for.
    expect(kind({ blockerReleases: [release, null] }).kind).toBe("task");
    expect(kind({ blockerReleases: [release], hiddenBlockerCount: 1 }).kind).toBe("task");
    expect(kind({ hiddenBlockerCount: 2 }).kind).toBe("task");
    expect(kind({ pendingDecision: true, limit: true }).kind).toBe("decision");
    expect(kind({ limit: true, unblockOwner: true }).kind).toBe("limit");
    expect(kind({ unblockOwner: true }).kind).toBe("person");
    // Every blocker finished: the task waits for the agent's turn, unless something else explains the wait.
    expect(kind({ resolvedBlockerCount: 1 })).toEqual({ kind: "unblocked", release: null });
    expect(kind({ resolvedBlockerCount: 2, blockerReleases: [null] }).kind).toBe("task");
    expect(kind({ resolvedBlockerCount: 1, reasonKind: "device" }).kind).toBe("device");
    expect(kind({ resolvedBlockerCount: 1, pendingDecision: true }).kind).toBe("decision");
    expect(kind({ resolvedBlockerCount: 1, unblockOwner: true }).kind).toBe("person");
    expect(kind({}).kind).toBe("missing");
  });

  // Fork (agent work UX §D): the estimated length of the next runs.
  it("estimates a run from the agent's own average, else the company's, else a fixed guess", () => {
    const company = { samples: 4, totalMs: 4 * 30 * MINUTE_MS };
    expect(runEstimateFor({ samples: 2, totalMs: 75 * MINUTE_MS }, company)).toEqual({
      runMs: 38 * MINUTE_MS,
      basis: "agent",
      sampleCount: 2,
    });
    expect(runEstimateFor(undefined, company)).toEqual({ runMs: 30 * MINUTE_MS, basis: "company", sampleCount: 4 });
    expect(runEstimateFor({ samples: 0, totalMs: 0 }, { samples: 0, totalMs: 0 })).toEqual({
      runMs: AGENT_WORK_DEFAULT_RUN_MS,
      basis: "default",
      sampleCount: 0,
    });
    // A run of a few seconds still counts as a minute.
    expect(runEstimateFor({ samples: 1, totalMs: 5_000 }, company).runMs).toBe(MINUTE_MS);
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
  const question = "Ülke A için yeni alan adına geçelim mi?";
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
      { id: companyA, name: "Test company", issuePrefix: `W${companyA.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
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
      { id: issueIds.running, companyId: companyA, title: "Bağlantı hataları ölçümü", status: "in_progress", priority: "high", identifier: "TST-1", assigneeAgentId: agentIds.backend },
      { id: issueIds.queuedRun, companyId: companyA, title: "Veri silme planı", status: "todo", priority: "medium", identifier: "TST-2", assigneeAgentId: agentIds.backend },
      { id: issueIds.waiting, companyId: companyA, title: "Ülke A alan adı", status: "todo", priority: "critical", identifier: "TST-3", assigneeAgentId: agentIds.backend, createdAt: ago(5 * HOUR_MS) },
      { id: issueIds.review, companyId: companyA, title: "Yedek TCP testi", status: "in_review", priority: "medium", identifier: "TST-4", assigneeAgentId: agentIds.qa, updatedAt: ago(3 * HOUR_MS) },
      { id: issueIds.done, companyId: companyA, title: "Panel düzeltmesi", status: "done", priority: "medium", identifier: "TST-5", assigneeAgentId: agentIds.qa, completedAt: ago(HOUR_MS) },
      {
        id: issueIds.secret,
        companyId: companyA,
        title: "Gizli maaş tablosu",
        status: "todo",
        priority: "medium",
        identifier: "TST-6",
        assigneeAgentId: agentIds.qa,
        visibility: "private",
        privacyRootIssueId: issueIds.secret,
        responsibleUserId: users.owner,
      },
      { id: issueIds.unassigned, companyId: companyA, title: "Mağaza görseli", status: "todo", priority: "low", identifier: "TST-7", createdAt: ago(2 * HOUR_MS) },
      // In progress between two runs: back in QA's queue.
      { id: issueIds.betweenRuns, companyId: companyA, title: "Bölge kontrolü", status: "in_progress", priority: "medium", identifier: "TST-8", assigneeAgentId: agentIds.qa, createdAt: ago(HOUR_MS) },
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
        what: "Ülke A'daki kullanıcılar eski adrese ulaşamıyor.",
        why: "Eski adres bu ülkede engellendi.",
        ifYes: "Yeni adres bu hafta devreye girer.",
        ifNo: "Ülke A'daki kullanıcılar bağlanamamaya devam eder.",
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
    // Fork (agent work UX): by room (Teknoloji), then the agents without a room, each by name.
    expect(result.agents.map((agent) => agent.name)).toEqual(["BackendEngineer", "QA", "AppReviewGuard", "Metin Yazarı"]);

    const backend = result.agents.find((agent) => agent.id === agentIds.backend)!;
    expect(backend.room?.key).toBe("teknoloji");
    expect(backend.maxConcurrentRuns).toBe(2);
    expect(backend.activeRuns.map((run) => [run.id, run.status, run.issue?.identifier ?? null])).toEqual([
      [runIds.running, "running", "TST-1"],
      [runIds.timer, "running", null],
      [runIds.queued, "queued", "TST-2"],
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
    // TST-1 runs and TST-2 has a queued run, so only TST-3 waits in the queue.
    expect(backend.queued.count).toBe(1);
    const qa = (await overview()).agents.find((agent) => agent.id === agentIds.qa)!;
    // TST-6 runs and TST-4 is in review; TST-8 is in progress with no run.
    expect(qa.queued).toEqual({
      count: 1,
      items: [{ id: issueIds.betweenRuns, identifier: "TST-8", title: "Bölge kontrolü", status: "in_progress", priority: "medium", waitingDecision: false }],
    });
    expect(backend.queued.items).toEqual([
      { id: issueIds.waiting, identifier: "TST-3", title: "Ülke A alan adı", status: "todo", priority: "critical", waitingDecision: true },
    ]);
    expect(backend.waiting).toHaveLength(1);
    expect(backend.waiting[0]).toMatchObject({
      subjectKind: "interaction",
      issue: { identifier: "TST-3" },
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
    // TST-3 (critical), TST-8 (in progress between runs), TST-2 (its run waits for a slot) and TST-7 (low) wait.
    expect(flow.queued.count).toBe(4);
    expect(flow.queued.items.map((item) => [item.issue?.identifier, item.waitingForSlot])).toEqual([
      ["TST-3", false],
      ["TST-8", false],
      ["TST-2", true],
      ["TST-7", false],
    ]);
    expect(flow.queued.oldestSince).toBe(ago(5 * HOUR_MS).toISOString());
    // Running now: TST-1, the timer run without a task (listed as the run) and TST-6. TST-2's run is only queued.
    expect(flow.running.count).toBe(3);
    expect(flow.running.items.map((item) => item.issue?.identifier ?? item.run?.id)).toEqual(["TST-1", runIds.timer, "TST-6"]);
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
    expect(flow.inReview.items[0]).toMatchObject({ issue: { identifier: "TST-4" }, assigneeAgentId: agentIds.qa });
    expect(flow.waitingDecision.count).toBe(1);
    expect(flow.waitingDecision.items[0]).toMatchObject({
      issue: { identifier: "TST-3" },
      assigneeAgentId: agentIds.backend,
      deciders: [{ userId: users.owner, name: "owner" }],
    });
    expect(flow.doneToday).toMatchObject({ count: 1, items: [{ issue: { identifier: "TST-5" } }] });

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
    expect(result.flow.running.items.map((item) => item.issue?.identifier ?? null)).toEqual(["TST-1", null]);
    expect(JSON.stringify(result)).not.toContain("Gizli maaş tablosu");
    expect(JSON.stringify(result)).not.toContain("TST-6");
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
    expect(backend.activeRuns[0]).toMatchObject({ restricted: false, issue: { identifier: "TST-1", title: "Bağlantı hataları ölçümü" } });
    expect(backend.waiting.map((item) => item.issue.identifier)).toEqual(["TST-3"]);
    expect(operatorView.flow.running.count).toBe(3);
    expect(operatorView.flow.running.items.map((item) => item.issue?.identifier ?? item.run?.id)).toEqual([
      "TST-1",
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
      { id: agentL.designer, companyId: companyL, name: "ProductDesigner", role: "designer", status: "running", runtimeConfig: { heartbeat: { maxConcurrentRuns: 1, maxConcurrentChatRuns: 1 } } },
      { id: agentL.ios, companyId: companyL, name: "MobileEngineer", role: "engineer", status: "running", runtimeConfig: { heartbeat: { maxConcurrentRuns: 1, maxConcurrentChatRuns: 0 } } },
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
    expect(byName.get("ProductDesigner")!.chatLaneSlots).toBe(1);
    expect(laneOf("ProductDesigner")).toEqual({ [runL.designerNormal]: "normal", [runL.designerPiece]: "chat", [runL.designerQueued]: "normal" });
    // Override 0: no chat slot, though a person's comment still makes a chat-lane run.
    expect(byName.get("MobileEngineer")!.chatLaneSlots).toBe(0);
    expect(laneOf("MobileEngineer")).toEqual({ [runL.iosNormal]: "normal", [runL.iosPiece]: "chat" });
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

  // Fork (agent work UX, doc/plans/2026-11-27-vpn-yapi/ux-duzeltmeleri.md §C–D).
  describe("every agent's state, queue, waits, backlog and next work", () => {
    const companyU = randomUUID();
    const agentU = {
      pm: randomUUID(),
      lead: randomUUID(),
      backend: randomUUID(),
      ios: randomUUID(),
      designer: randomUUID(),
      marketer: randomUUID(),
      loner: randomUUID(),
    };
    const issueU = {
      p1: randomUUID(), p2: randomUUID(), p3: randomUUID(), p4: randomUUID(), p5: randomUUID(),
      p6: randomUUID(), p7: randomUUID(), p8: randomUUID(),
      b1: randomUUID(), b2: randomUUID(), b3: randomUUID(), b4: randomUUID(), b5: randomUUID(), b6: randomUUID(),
      t1: randomUUID(), t2: randomUUID(), t3: randomUUID(), t4: randomUUID(), t5: randomUUID(), t6: randomUUID(), t7: randomUUID(),
      t8: randomUUID(),
      k1: randomUUID(), k2: randomUUID(), k3: randomUUID(),
      m1: randomUUID(),
    };
    const runU = {
      r1: randomUUID(), r2: randomUUID(), q1: randomUUID(), q2: randomUUID(), q3: randomUUID(), q4: randomUUID(), q5: randomUUID(),
      lead: randomUUID(),
    };
    const releaseId = randomUUID();
    const openOnly = () => sql<boolean>`${issues.visibility} = 'open'`;
    const secret = (id: string) => ({ visibility: "private" as const, privacyRootIssueId: id, responsibleUserId: users.owner });

    beforeAll(async () => {
      await db.insert(companies).values({
        id: companyU,
        name: "Structure",
        issuePrefix: `U${companyU.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      });
      await db.insert(agents).values([
        { id: agentU.pm, companyId: companyU, name: "Project Manager", role: "pm", status: "running", runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } } },
        { id: agentU.lead, companyId: companyU, name: "Head of Technology", role: "cto", status: "idle" },
        { id: agentU.backend, companyId: companyU, name: "Backend Engineer", role: "engineer", status: "idle" },
        { id: agentU.ios, companyId: companyU, name: "Mobile Engineer", role: "engineer", status: "idle" },
        { id: agentU.designer, companyId: companyU, name: "Creative Designer", role: "designer", status: "idle" },
        { id: agentU.marketer, companyId: companyU, name: "Marketing Manager", role: "general", status: "paused" },
        { id: agentU.loner, companyId: companyU, name: "Loner", role: "general", status: "idle" },
      ]);
      const depts = departmentService(db);
      const preset = await depts.applyPreset(companyU, { preset: "app_company", leads: [{ roomKey: "teknoloji", agentId: agentU.lead }] });
      const room = (key: string) => preset.departments.find((entry) => entry.key === key)!;
      await depts.setAgents((await depts.getById(room("yonetim").id))!, [agentU.pm]);
      await depts.setAgents((await depts.getById(room("teknoloji").id))!, [agentU.backend, agentU.ios]);
      await depts.setAgents((await depts.getById(room("kreatif").id))!, [agentU.designer]);
      await depts.setAgents((await depts.getById(room("pazarlama").id))!, [agentU.marketer]);

      const task = (id: string, identifier: string, title: string, fields: Partial<typeof issues.$inferInsert>) => ({
        id, companyId: companyU, identifier, title, status: "todo", priority: "medium", ...fields,
      });
      await db.insert(issues).values([
        task(issueU.p1, "STR-1", "PM işi bir", { status: "in_progress", assigneeAgentId: agentU.pm }),
        task(issueU.p2, "STR-2", "PM işi iki", { status: "in_progress", assigneeAgentId: agentU.pm }),
        task(issueU.p3, "STR-3", "Yeni atanan iş", { assigneeAgentId: agentU.pm, priority: "medium" }),
        task(issueU.p4, "STR-4", "Engeli kalkan iş", { assigneeAgentId: agentU.pm, priority: "high" }),
        task(issueU.p5, "STR-5", "Yorum gelen iş", { status: "in_progress", assigneeAgentId: agentU.pm, priority: "low" }),
        task(issueU.p6, "STR-6", "Özel PM işi", { assigneeAgentId: agentU.pm, priority: "critical", ...secret(issueU.p6) }),
        task(issueU.p7, "STR-7", "Hâlâ engelli sıradaki iş", { assigneeAgentId: agentU.pm, priority: "critical" }),
        task(issueU.p8, "STR-8", "Çalışması açılmamış iş", { assigneeAgentId: agentU.pm, priority: "high" }),
        task(issueU.b1, "STR-9", "Biten engel", { status: "done", assigneeAgentId: agentU.backend, completedAt: ago(15 * MINUTE_MS) }),
        task(issueU.b2, "STR-10", "Açık engel", {}),
        task(issueU.b3, "STR-11", "Backend'deki engel", { status: "in_progress", assigneeAgentId: agentU.backend }),
        task(issueU.b4, "STR-12", "Özel engelleyen", { ...secret(issueU.b4) }),
        task(issueU.b5, "STR-13", "Sürümdeki engel", {}),
        task(issueU.t1, "STR-14", "Cihaz bekleyen iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(6 * HOUR_MS) }),
        task(issueU.t2, "STR-15", "İş bekleyen iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(5 * HOUR_MS) }),
        task(issueU.t3, "STR-16", "Nedensiz engelli iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(4 * HOUR_MS) }),
        task(issueU.t4, "STR-17", "Karar bekleyen iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(3 * HOUR_MS) }),
        task(issueU.t5, "STR-18", "Görülemeyen engeli olan iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(2 * HOUR_MS) }),
        task(issueU.t6, "STR-19", "Sürüm bekleyen iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(HOUR_MS) }),
        task(issueU.t7, "STR-20", "Özel bekleyen iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(30 * MINUTE_MS), ...secret(issueU.t7) }),
        // Its only blocker is a private task that finished; a run woke the lead for it.
        task(issueU.t8, "STR-25", "Engeli kalkan açık iş", { status: "blocked", assigneeAgentId: agentU.lead, blockedTransitionAt: ago(20 * MINUTE_MS) }),
        task(issueU.b6, "STR-26", "Özel biten engel", { status: "done", assigneeAgentId: agentU.backend, completedAt: ago(10 * MINUTE_MS), ...secret(issueU.b6) }),
        task(issueU.k1, "STR-21", "Başlamamış iş bir", { status: "backlog", assigneeAgentId: agentU.ios }),
        task(issueU.k2, "STR-22", "Başlamamış iş iki", { status: "backlog", assigneeAgentId: agentU.ios }),
        task(issueU.k3, "STR-23", "Özel başlamamış iş", { status: "backlog", assigneeAgentId: agentU.ios, ...secret(issueU.k3) }),
        task(issueU.m1, "STR-24", "Duraklatılmış ajanın işi", { assigneeAgentId: agentU.marketer }),
      ]);
      await db.insert(issueRelations).values([
        { companyId: companyU, issueId: issueU.b2, relatedIssueId: issueU.p7, type: "blocks" },
        { companyId: companyU, issueId: issueU.b3, relatedIssueId: issueU.t2, type: "blocks" },
        { companyId: companyU, issueId: issueU.b4, relatedIssueId: issueU.t5, type: "blocks" },
        { companyId: companyU, issueId: issueU.b5, relatedIssueId: issueU.t6, type: "blocks" },
        // A finished blocker no longer holds the task: it waits for the agent's turn.
        { companyId: companyU, issueId: issueU.b1, relatedIssueId: issueU.t3, type: "blocks" },
        { companyId: companyU, issueId: issueU.b6, relatedIssueId: issueU.t8, type: "blocks" },
      ]);
      await db.insert(issueWaitReasons).values({
        companyId: companyU,
        issueId: issueU.t1,
        kind: "device",
        note: "Test telefonunda cihaz testi",
      });
      await db.insert(issueThreadInteractions).values({
        companyId: companyU,
        issueId: issueU.t4,
        kind: "request_confirmation",
        status: "pending",
        payload: { version: 1, prompt: "Bu ekran gitsin mi?" } as never,
        createdByAgentId: agentU.lead,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
      });
      await db.insert(roadmapItems).values({ id: releaseId, companyId: companyU, kind: "release", title: "Örnek 2.0", label: "2.0", status: "in_progress" });
      await db.insert(roadmapItemIssues).values({ companyId: companyU, roadmapItemId: releaseId, issueId: issueU.b5, kind: "release" });

      const [commentOnP5, commentOnP6] = await db
        .insert(issueComments)
        .values([
          { companyId: companyU, issueId: issueU.p5, authorUserId: users.owner, body: "Şuna da bakar mısın?" },
          { companyId: companyU, issueId: issueU.p6, authorUserId: users.owner, body: "Özel yorum" },
        ])
        .returning();
      const wake = async (
        reason: string,
        actorType: string,
        actorId: string | null,
        payload: Record<string, unknown>,
        agentId: string = agentU.pm,
      ) => {
        const [row] = await db
          .insert(agentWakeupRequests)
          .values({ companyId: companyU, agentId, source: "automation", reason, status: "queued", requestedByActorType: actorType, requestedByActorId: actorId, payload })
          .returning();
        return row!.id;
      };
      const queued = (id: string, issueId: string, minutesAgo: number, wakeupRequestId: string | null, context: Record<string, unknown>) => ({
        id, companyId: companyU, agentId: agentU.pm, scopeKind: "issue" as const, issueId, status: "queued", invocationSource: "automation",
        wakeupRequestId, contextSnapshot: { issueId, ...context }, createdAt: ago(minutesAgo * MINUTE_MS),
      });
      const finished = (agentId: string, status: string, startedHoursAgo: number, minutes: number) => ({
        companyId: companyU, agentId, scopeKind: "company" as const, status, invocationSource: "timer",
        createdAt: ago(startedHoursAgo * HOUR_MS), startedAt: ago(startedHoursAgo * HOUR_MS),
        finishedAt: new Date(now.getTime() - startedHoursAgo * HOUR_MS + minutes * MINUTE_MS),
      });
      await db.insert(heartbeatRuns).values([
        { id: runU.r1, companyId: companyU, agentId: agentU.pm, scopeKind: "issue", issueId: issueU.p1, status: "running", invocationSource: "assignment", createdAt: ago(40 * MINUTE_MS), startedAt: ago(40 * MINUTE_MS) },
        { id: runU.r2, companyId: companyU, agentId: agentU.pm, scopeKind: "issue", issueId: issueU.p2, status: "running", invocationSource: "assignment", createdAt: ago(35 * MINUTE_MS), startedAt: ago(35 * MINUTE_MS) },
        queued(runU.q1, issueU.p3, 30, await wake("issue_assigned", "agent", agentU.lead, { issueId: issueU.p3 }), { wakeReason: "issue_assigned" }),
        queued(runU.q2, issueU.p4, 20, await wake("issue_blockers_resolved", "system", null, { issueId: issueU.p4, resolvedBlockerIssueId: issueU.b1 }), {
          wakeReason: "issue_blockers_resolved",
          resolvedBlockerIssueId: issueU.b1,
        }),
        queued(runU.q3, issueU.p5, 10, await wake("issue_commented", "user", users.owner, { issueId: issueU.p5, commentId: commentOnP5!.id }), {
          wakeReason: "issue_commented",
          wakeCommentId: commentOnP5!.id,
        }),
        queued(runU.q4, issueU.p6, 8, await wake("issue_commented", "user", users.owner, { issueId: issueU.p6, commentId: commentOnP6!.id }), {
          wakeReason: "issue_commented",
          wakeCommentId: commentOnP6!.id,
        }),
        queued(runU.q5, issueU.p7, 5, null, { wakeReason: "issue_assigned" }),
        // A person finished the lead's private blocker: who it was must not show (the task is private).
        {
          id: runU.lead, companyId: companyU, agentId: agentU.lead, scopeKind: "issue" as const, issueId: issueU.t8, status: "queued",
          invocationSource: "automation", createdAt: ago(9 * MINUTE_MS),
          wakeupRequestId: await wake("issue_blockers_resolved", "user", users.owner, { issueId: issueU.t8, resolvedBlockerIssueId: issueU.b6 }, agentU.lead),
          contextSnapshot: { issueId: issueU.t8, wakeReason: "issue_blockers_resolved", resolvedBlockerIssueId: issueU.b6 },
        },
        // The run estimate: Backend 30 and 50 minutes; PM 10 minutes. A cancelled run and an older one do not count,
        // nor a run that failed within seconds or one stuck for 7 hours.
        finished(agentU.backend, "succeeded", 3, 30),
        finished(agentU.backend, "failed", 2, 50),
        finished(agentU.backend, "cancelled", 1, 1),
        finished(agentU.backend, "succeeded", 30, 200),
        finished(agentU.backend, "failed", 4, 1 / 3),
        finished(agentU.backend, "timed_out", 8, 7 * 60),
        finished(agentU.pm, "succeeded", 5, 10),
      ]);
    }, 60_000);

    const byName = (result: AgentWorkResponse) => new Map(result.agents.map((agent) => [agent.name, agent]));

    it("shows every agent in the owner's room order, the room's lead first, with its state", async () => {
      const result = await agentWorkService(db).overview(companyU, { now });
      expect(result.agents.map((agent) => [agent.name, agent.room?.key ?? null, agent.roomLead])).toEqual([
        ["Project Manager", "yonetim", false],
        ["Head of Technology", "teknoloji", true],
        ["Backend Engineer", "teknoloji", false],
        ["Mobile Engineer", "teknoloji", false],
        ["Creative Designer", "kreatif", false],
        ["Marketing Manager", "pazarlama", false],
        ["Loner", null, false],
      ]);
      expect(result.agents.map((agent) => [agent.name, agent.state, agent.stateReason])).toEqual([
        ["Project Manager", "running", "running"],
        ["Head of Technology", "queued", "queued_runs"],
        ["Backend Engineer", "queued", "queued_tasks"],
        ["Mobile Engineer", "idle", "idle"],
        ["Creative Designer", "idle", "idle"],
        ["Marketing Manager", "waiting", "agent_status"],
        ["Loner", "idle", "idle"],
      ]);
    });

    it("says why each queued run woke and its place in the agent's queue", async () => {
      const pm = byName(await agentWorkService(db).overview(companyU, { now })).get("Project Manager")!;
      const queuedRuns = new Map(pm.activeRuns.filter((run) => run.status === "queued").map((run) => [run.id, run]));
      // The in-progress task first, then ready tasks by priority, then the task that is still blocked.
      expect(Object.fromEntries([...queuedRuns].map(([id, run]) => [id, run.queuePosition]))).toEqual({
        [runU.q3]: 1,
        [runU.q4]: 2,
        [runU.q2]: 3,
        [runU.q1]: 4,
        [runU.q5]: 5,
      });
      expect(pm.activeRuns.filter((run) => run.status === "running").map((run) => run.queuePosition)).toEqual([null, null]);
      expect(queuedRuns.get(runU.q1)!.wake).toEqual({
        code: "assigned",
        issue: null,
        issueStatus: null,
        actor: { kind: "agent", name: "Head of Technology" },
      });
      expect(queuedRuns.get(runU.q2)!.wake).toEqual({
        code: "blockers_resolved",
        issue: { id: issueU.b1, identifier: "STR-9", title: "Biten engel" },
        issueStatus: "done",
        actor: null,
      });
      // The comment's author is who woke it.
      expect(queuedRuns.get(runU.q3)!.wake).toEqual({ code: "commented", issue: null, issueStatus: null, actor: { kind: "user", name: "owner" } });
      expect(queuedRuns.get(runU.q5)!.wake).toMatchObject({ code: "assigned", actor: null });

      // The next work: queued runs in queue order, then open tasks without a run by priority.
      expect(pm.plan.map((item) => [item.kind, item.issue?.identifier ?? null, item.queuePosition])).toEqual([
        ["run", "STR-5", 1],
        ["run", "STR-6", 2],
        ["run", "STR-4", 3],
        ["run", "STR-3", 4],
        ["run", "STR-7", 5],
        ["task", "STR-8", null],
      ]);
      expect(pm.planTotal).toBe(6);
    });

    it("never says who finished a blocker, even when the viewer may read it", async () => {
      const lead = byName(await agentWorkService(db).overview(companyU, { now })).get("Head of Technology")!;
      // A person finished the blocker, but a blockers-resolved wake names only the task.
      expect(lead.activeRuns.find((run) => run.id === runU.lead)).toMatchObject({
        queuePosition: 1,
        wake: { code: "blockers_resolved", issue: { id: issueU.b6, identifier: "STR-26" }, issueStatus: "done", actor: null },
      });
    });

    it("says what each blocked task waits for, from the stated wait, the blockers, or nothing", async () => {
      const lead = byName(await agentWorkService(db).overview(companyU, { now })).get("Head of Technology")!;
      expect(lead.blocked.count).toBe(8);
      expect(lead.blocked.hiddenCount).toBe(0);
      const items = new Map(lead.blocked.items.map((item) => [item.identifier, item]));
      // The longest-blocked first.
      expect(lead.blocked.items.map((item) => item.identifier)).toEqual([
        "STR-14", "STR-15", "STR-16", "STR-17", "STR-18", "STR-19", "STR-20", "STR-25",
      ]);
      expect(items.get("STR-14")).toMatchObject({ kind: "device", note: "Test telefonunda cihaz testi", blockers: [] });
      expect(items.get("STR-15")).toMatchObject({
        kind: "task",
        blockers: [
          {
            identifier: "STR-11",
            title: "Backend'deki engel",
            status: "in_progress",
            holder: { kind: "agent", id: agentU.backend, name: "Backend Engineer" },
            release: null,
          },
        ],
        hiddenBlockerCount: 0,
      });
      // Its only blocker is done: it waits for the agent's turn (no run is queued for it yet).
      expect(items.get("STR-16")).toMatchObject({
        kind: "unblocked",
        note: null,
        blockers: [],
        hiddenBlockerCount: 0,
        resolvedBlockers: [
          {
            id: issueU.b1,
            identifier: "STR-9",
            title: "Biten engel",
            status: "done",
            holder: { kind: "agent", id: agentU.backend, name: "Backend Engineer" },
            release: null,
          },
        ],
        hiddenResolvedBlockerCount: 0,
        pendingDecision: false,
        queuePosition: null,
      });
      // Its blocker finished and the lead's queued run for it is first in line.
      expect(items.get("STR-25")).toMatchObject({
        kind: "unblocked",
        resolvedBlockers: [{ identifier: "STR-26", status: "done" }],
        hiddenResolvedBlockerCount: 0,
        queuePosition: 1,
      });
      // A task with a written wait never reads its finished blockers.
      expect(items.get("STR-14")).toMatchObject({ resolvedBlockers: [], hiddenResolvedBlockerCount: 0, queuePosition: null });
      expect(items.get("STR-17")).toMatchObject({ kind: "decision", pendingDecision: true });
      expect(items.get("STR-18")).toMatchObject({ kind: "task", blockers: [{ identifier: "STR-12", holder: null }] });
      const releaseWait = items.get("STR-19")!;
      expect(releaseWait.kind).toBe("release");
      expect(releaseWait.release).toMatchObject({ id: releaseId, status: "in_progress" });
      expect(releaseWait.release?.label).toContain("2.0");
      expect(releaseWait.blockers[0]).toMatchObject({ identifier: "STR-13", release: { id: releaseId } });
      // No wait, no blocker at all: nothing says why it is blocked.
      expect(items.get("STR-20")).toMatchObject({ kind: "missing", resolvedBlockers: [], hiddenResolvedBlockerCount: 0 });
      expect(lead.blocked.byKind).toEqual({ device: 1, task: 2, unblocked: 2, missing: 1, decision: 1, release: 1 });
    });

    it("counts the tasks not started yet and estimates the next runs", async () => {
      const agents = byName(await agentWorkService(db).overview(companyU, { now }));
      expect(agents.get("Mobile Engineer")!.notStarted).toEqual({ count: 3 });
      expect(agents.get("Loner")!.notStarted).toEqual({ count: 0 });
      // The 20-second failure and the 7-hour timeout are left out of the average.
      expect(agents.get("Backend Engineer")!.estimate).toEqual({ runMs: 40 * MINUTE_MS, basis: "agent", sampleCount: 2 });
      expect(agents.get("Project Manager")!.estimate).toEqual({ runMs: 10 * MINUTE_MS, basis: "agent", sampleCount: 1 });
      // No run of its own: the company's average of the last day.
      expect(agents.get("Mobile Engineer")!.estimate).toEqual({ runMs: 30 * MINUTE_MS, basis: "company", sampleCount: 3 });
      // Backend has an open task without a run: that is its next work.
      expect(agents.get("Backend Engineer")!.plan).toEqual([
        { kind: "task", runId: null, issue: { id: issueU.b3, identifier: "STR-11", title: "Backend'deki engel" }, restricted: false, queuePosition: null, lane: "normal", priority: "medium" },
      ]);
      expect(agents.get("Backend Engineer")!.planTotal).toBe(1);
    });

    it("plans every queued run and up to the task limit, and counts the rest", async () => {
      // A company of its own: one agent with more queued runs and open tasks than the plan used to hold.
      const companyP = randomUUID();
      await db.insert(companies).values({
        id: companyP,
        name: "Plans",
        issuePrefix: `P${companyP.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      });
      const planner = randomUUID();
      await db.insert(agents).values({
        id: planner, companyId: companyP, name: "Planner", role: "pm", status: "running",
        runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } },
      });
      const runTasks = Array.from({ length: 12 }, (_, index) => ({ id: randomUUID(), identifier: `PLN-${index + 1}` }));
      const openTasks = Array.from({ length: 11 }, (_, index) => ({ id: randomUUID(), identifier: `PLN-${index + 20}` }));
      const privateTask = randomUUID();
      await db.insert(issues).values([
        ...runTasks.map((entry) => ({
          id: entry.id, companyId: companyP, identifier: entry.identifier, title: `Sıradaki çalışma ${entry.identifier}`,
          status: "todo", priority: "medium", assigneeAgentId: planner,
        })),
        ...openTasks.map((entry, index) => ({
          id: entry.id, companyId: companyP, identifier: entry.identifier, title: `Yapılacak iş ${entry.identifier}`,
          status: "todo", priority: "medium", assigneeAgentId: planner, createdAt: ago((60 - index) * MINUTE_MS),
        })),
        {
          id: privateTask, companyId: companyP, identifier: "PLN-99", title: "Özel plan işi", status: "todo", priority: "critical",
          assigneeAgentId: planner, visibility: "private" as const, privacyRootIssueId: privateTask, responsibleUserId: users.owner,
        },
      ]);
      await db.insert(heartbeatRuns).values(
        runTasks.map((entry, index) => ({
          companyId: companyP, agentId: planner, scopeKind: "issue" as const, issueId: entry.id, status: "queued",
          invocationSource: "automation", createdAt: ago((30 - index) * MINUTE_MS),
        })),
      );

      const planned = (await agentWorkService(db).overview(companyP, { now })).agents[0]!;
      // Every queued run, oldest first (same priority), then 10 of the 12 open tasks: the private one first.
      expect(planned.plan).toHaveLength(22);
      expect(planned.plan.slice(0, 12).map((item) => [item.kind, item.issue?.identifier, item.queuePosition])).toEqual(
        runTasks.map((entry, index) => ["run", entry.identifier, index + 1]),
      );
      expect(planned.plan.slice(12).map((item) => item.kind)).toEqual(Array(10).fill("task"));
      expect(planned.plan[12]!.issue?.identifier).toBe("PLN-99");
      // 12 queued runs and 12 open tasks without a run: 2 tasks are counted, not listed.
      expect(planned.planTotal).toBe(24);

      // A viewer who may not read the private task gets the readable tasks instead; the total stays.
      const limited = (await agentWorkService(db).overview(companyP, { now, readCondition: openOnly() })).agents[0]!;
      expect(limited.plan).toHaveLength(22);
      expect(limited.plan.slice(12).map((item) => item.issue?.identifier)).toEqual(openTasks.slice(0, 10).map((entry) => entry.identifier));
      expect(limited.planTotal).toBe(24);
      expect(JSON.stringify(limited)).not.toContain("Özel plan işi");
    });

    it("never names a task the viewer may not read, and keeps the totals", async () => {
      const result = await agentWorkService(db).overview(companyU, { now, readCondition: openOnly() });
      const agents = byName(result);
      const pm = agents.get("Project Manager")!;
      const privateRun = pm.activeRuns.find((run) => run.id === runU.q4)!;
      // Its place in line and the kind of wake stay; the task and the person do not.
      expect(privateRun).toMatchObject({ restricted: true, issue: null, queuePosition: 2 });
      expect(privateRun.wake).toEqual({ code: "commented", issue: null, issueStatus: null, actor: null });
      expect(pm.plan[1]).toMatchObject({ kind: "run", issue: null, restricted: true, queuePosition: 2 });

      const lead = agents.get("Head of Technology")!;
      expect(lead.blocked.count).toBe(8);
      // The private blocked task is counted, never listed.
      expect(lead.blocked.hiddenCount).toBe(1);
      expect(lead.blocked.items.map((item) => item.identifier)).not.toContain("STR-20");
      expect(lead.blocked.items.find((item) => item.identifier === "STR-18")).toMatchObject({
        kind: "task",
        blockers: [],
        hiddenBlockerCount: 1,
      });
      // Its finished blocker is private: counted, never named; the task still waits for its turn.
      expect(lead.blocked.items.find((item) => item.identifier === "STR-25")).toMatchObject({
        kind: "unblocked",
        resolvedBlockers: [],
        hiddenResolvedBlockerCount: 1,
        queuePosition: 1,
      });
      expect(lead.blocked.byKind).toEqual({ device: 1, task: 2, unblocked: 2, decision: 1, release: 1 });
      // The wake names neither the private task that finished nor the person who finished it.
      expect(lead.activeRuns.find((run) => run.id === runU.lead)!.wake).toEqual({
        code: "blockers_resolved",
        issue: null,
        issueStatus: null,
        actor: null,
      });
      expect(agents.get("Mobile Engineer")!.notStarted).toEqual({ count: 3 });

      const json = JSON.stringify(result);
      for (const hidden of [
        "Özel PM işi", "STR-6", "Özel engelleyen", "STR-12", "Özel bekleyen iş", "STR-20", "Özel başlamamış iş", "STR-23", "Özel yorum",
        "Özel biten engel", "STR-26",
      ]) {
        expect(json).not.toContain(hidden);
      }
    });
  });
});
