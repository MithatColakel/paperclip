import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agentWakeupRequests,
  agents,
  authUsers,
  budgetPolicies,
  companies,
  companyMemberships,
  costEvents,
  createDb,
  creativeItems,
  heartbeatRunEvents,
  heartbeatRuns,
  issueComments,
  issues,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { heartbeatService } from "../services/heartbeat.ts";
import { issueRoutes } from "../routes/issues.js";
import { errorHandler } from "../middleware/index.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { issueService } from "../services/issues.js";
import { departmentService } from "../services/departments/index.js";
import { ensureHumanRoleDefaultGrants } from "../services/principal-access-compatibility.js";
import { CHAT_BRIEF_TITLE } from "../services/departments/chat-brief.js";
import { CHAT_LANE_RUN_EVENT, classifyRunLanes } from "../services/heartbeat/run-lanes.ts";
import { runningProcesses } from "../adapters/index.ts";

/**
 * Fork (chat lane, plan §7.13, decision 28): a person's chat turn starts at
 * once instead of waiting behind the agent's normal queue. These cases drive
 * the assembled heartbeat service on embedded Postgres: real chats through
 * the chat and comment routes, the queue's own dispatch, and stored rows for
 * the work the agent already has. The adapter is a stand-in that holds each
 * run until the test lets it finish.
 */

const adapter = vi.hoisted(() => ({
  pending: new Map<string, () => void>(),
  calls: [] as Array<{ runId: string; agentId: string; issueId: string | null; instructions: string }>,
  autoRelease: false,
  onFinish: null as null | ((call: { runId: string; agentId: string; companyId: string; issueId: string | null }) => Promise<void>),
}));

const classifySpy = vi.hoisted(() => ({ agentIds: [] as string[] }));

const mockAdapterExecute = vi.hoisted(() =>
  vi.fn(async (raw: unknown) => {
    const ctx = raw as {
      runId: string;
      agent: { id: string; companyId: string };
      context?: Record<string, unknown>;
    };
    const issueId = typeof ctx.context?.issueId === "string" ? ctx.context.issueId : null;
    const connection = ctx.context?.connectionInstructions as { text?: unknown } | undefined;
    adapter.calls.push({
      runId: ctx.runId,
      agentId: ctx.agent.id,
      issueId,
      instructions: typeof connection?.text === "string" ? connection.text : "",
    });
    if (!adapter.autoRelease) {
      await new Promise<void>((resolve) => adapter.pending.set(ctx.runId, resolve));
    }
    await adapter.onFinish?.({ runId: ctx.runId, agentId: ctx.agent.id, companyId: ctx.agent.companyId, issueId });
    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      errorMessage: null,
      summary: "Chat lane test run.",
      provider: "test",
      model: "test-model",
    };
  }),
);

vi.mock("../adapters/index.ts", async () => {
  const actual = await vi.importActual<typeof import("../adapters/index.ts")>("../adapters/index.ts");
  return {
    ...actual,
    getServerAdapter: vi.fn(() => ({ supportsLocalAgentJwt: false, execute: mockAdapterExecute })),
  };
});

// Observe which agents dispatch consulted the lanes for; the rule itself runs unchanged.
vi.mock("../services/heartbeat/run-lanes.ts", async () => {
  const actual = await vi.importActual<typeof import("../services/heartbeat/run-lanes.ts")>("../services/heartbeat/run-lanes.ts");
  return {
    ...actual,
    classifyRunLanes: vi.fn(async (...args: Parameters<typeof actual.classifyRunLanes>) => {
      classifySpy.agentIds.push(...args[1].map((run) => run.agentId));
      return actual.classifyRunLanes(...args);
    }),
  };
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres chat lane tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const users = {
  owner: "chat-lane-owner",
  deciderA: "chat-lane-decider-a",
  deciderB: "chat-lane-decider-b",
} as const;

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

describeEmbeddedPostgres("chat lane in queue dispatch", () => {
  let db!: ReturnType<typeof createDb>;
  let heartbeat!: ReturnType<typeof heartbeatService>;
  let app!: express.Express;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  /** Rows a test inserted as already queued or running work; they never finish on their own. */
  const storedRunIds = new Set<string>();
  const companiesInTest = new Set<string>();

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-heartbeat-chat-lane-");
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
    await db.insert(authUsers).values(
      Object.values(users).map((id) => ({ id, name: id, email: `${id}@example.test`, createdAt: new Date(), updatedAt: new Date() })),
    );
    await instanceSettingsService(db).updateExperimental({ enableAgentChat: true });
    // Every finished turn leaves the agent's reply on its task, like a real run.
    adapter.onFinish = async ({ runId, agentId, companyId, issueId }) => {
      if (!issueId) return;
      await db.insert(issueComments).values({
        companyId,
        issueId,
        authorAgentId: agentId,
        authorType: "agent",
        createdByRunId: runId,
        body: "Tamam, baktım.",
      });
    };
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const userId = String(req.header("x-user"));
      const companyId = String(req.header("x-company"));
      req.actor = {
        type: "board",
        source: "session",
        userId,
        companyIds: [companyId],
        memberships: [{ companyId, membershipRole: "owner", status: "active" }],
        isInstanceAdmin: false,
      } as Express.Request["actor"];
      next();
    });
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
  }, 60_000);

  afterEach(async () => {
    adapter.autoRelease = true;
    for (const release of adapter.pending.values()) release();
    adapter.pending.clear();
    const companyIds = [...companiesInTest];
    if (storedRunIds.size > 0) {
      await db
        .update(heartbeatRuns)
        .set({ status: "cancelled", finishedAt: new Date() })
        .where(and(inArray(heartbeatRuns.id, [...storedRunIds]), inArray(heartbeatRuns.status, ["queued", "running"])));
    }
    if (companyIds.length > 0) {
      const settled = await waitFor(async () => {
        const active = await db
          .select({ id: heartbeatRuns.id })
          .from(heartbeatRuns)
          .where(and(inArray(heartbeatRuns.companyId, companyIds), inArray(heartbeatRuns.status, ["queued", "running"])));
        return active.length === 0;
      }, 15_000);
      if (!settled) {
        await db
          .update(heartbeatRuns)
          .set({ status: "cancelled", finishedAt: new Date() })
          .where(and(inArray(heartbeatRuns.companyId, companyIds), inArray(heartbeatRuns.status, ["queued", "running"])));
      }
    }
    await heartbeat.drainActiveRunExecutions();
    runningProcesses.clear();
    storedRunIds.clear();
    companiesInTest.clear();
    adapter.calls.length = 0;
    classifySpy.agentIds.length = 0;
    adapter.autoRelease = false;
  }, 60_000);

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function company(options: { rooms: boolean }) {
    const companyId = randomUUID();
    companiesInTest.add(companyId);
    await db.insert(companies).values({
      id: companyId,
      name: options.rooms ? "VPN rooms" : "No rooms",
      issuePrefix: `L${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: users.owner,
    });
    for (const userId of Object.values(users)) {
      await db.insert(companyMemberships).values({
        companyId,
        principalType: "user",
        principalId: userId,
        status: "active",
        membershipRole: "owner",
      });
      await ensureHumanRoleDefaultGrants(db, { companyId, principalId: userId, membershipRole: "owner", grantedByUserId: null });
    }
    if (options.rooms) await departmentService(db).applyPreset(companyId, { preset: "app_company" });
    return companyId;
  }

  async function agent(
    companyId: string,
    name: string,
    heartbeatConfig: Record<string, unknown> = {},
    fields: Partial<typeof agents.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(agents)
      .values({
        companyId,
        name,
        role: "pm",
        status: "idle",
        adapterType: "codex_local",
        adapterConfig: {},
        permissions: {},
        runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1, ...heartbeatConfig } },
        ...fields,
      })
      .returning();
    return row!;
  }

  async function task(companyId: string, agentId: string, title: string, status = "in_progress") {
    const [row] = await db
      .insert(issues)
      .values({ companyId, title, status, priority: "medium", assigneeAgentId: agentId, responsibleUserId: users.owner })
      .returning();
    return row!;
  }

  /** A chat made in storage, for work the agent already has; real chats go through the routes. */
  async function storedChat(companyId: string, agentId: string, userId: string) {
    return issueService(db).create(companyId, {
      title: "Chat",
      conversationAgentId: agentId,
      conversationUserId: userId,
      assigneeAgentId: agentId,
      status: "in_review",
      conversationState: "waiting",
    });
  }

  /** Work the agent already has: a queued or running run, with a wake row when its requester matters. */
  async function storedRun(
    companyId: string,
    agentId: string,
    options: {
      status: "queued" | "running";
      issueId: string;
      wake?: { actorType: "user" | "agent" | "system"; actorId: string; reason: string };
      createdAt?: Date;
    },
  ) {
    let wakeupRequestId: string | null = null;
    if (options.wake) {
      const [wake] = await db
        .insert(agentWakeupRequests)
        .values({
          companyId,
          agentId,
          source: options.wake.actorType === "user" ? "on_demand" : "automation",
          reason: options.wake.reason,
          status: options.status === "running" ? "claimed" : "queued",
          requestedByActorType: options.wake.actorType,
          requestedByActorId: options.wake.actorId,
          payload: { issueId: options.issueId },
        })
        .returning();
      wakeupRequestId = wake!.id;
    }
    const [run] = await db
      .insert(heartbeatRuns)
      .values({
        companyId,
        agentId,
        status: options.status,
        scopeKind: "issue",
        issueId: options.issueId,
        invocationSource: "assignment",
        wakeupRequestId,
        contextSnapshot: { issueId: options.issueId, taskKey: options.issueId, wakeReason: options.wake?.reason ?? "issue_assigned" },
        startedAt: options.status === "running" ? new Date() : null,
        createdAt: options.createdAt ?? new Date(Date.now() - 60_000),
      })
      .returning();
    storedRunIds.add(run!.id);
    return run!;
  }

  async function openChat(companyId: string, agentId: string, userId: string) {
    const response = await request(app)
      .post(`/api/companies/${companyId}/chats/${agentId}`)
      .set("x-user", userId)
      .set("x-company", companyId);
    expect(response.status, response.text).toBe(200);
    return response.body as { id: string };
  }

  async function send(companyId: string, issueId: string, userId: string, body: string) {
    return request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set("x-user", userId)
      .set("x-company", companyId)
      .send({ body, clientRequestId: randomUUID() });
  }

  /** A person writes to the agent in a new chat; returns the chat and the run its message queued. */
  async function chatWith(companyId: string, agentId: string, userId: string, body = "Securezone 5.0.9'da ne kaldı?") {
    const chat = await openChat(companyId, agentId, userId);
    const sent = await send(companyId, chat.id, userId, body);
    expect(sent.status, sent.text).toBe(201);
    let runId: string | null = null;
    expect(await waitFor(async () => {
      runId = (await runsOnTask(chat.id))[0]?.id ?? null;
      return runId !== null;
    })).toBe(true);
    return { chatId: chat.id, runId: runId! };
  }

  async function runsOnTask(issueId: string) {
    return db
      .select()
      .from(heartbeatRuns)
      .where(sql`${heartbeatRuns.contextSnapshot}->>'issueId' = ${issueId}`)
      .orderBy(heartbeatRuns.createdAt);
  }

  async function statusOf(runId: string) {
    const [row] = await db.select({ status: heartbeatRuns.status }).from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    return row?.status ?? null;
  }

  async function runningCount(agentId: string) {
    const rows = await db
      .select({ id: heartbeatRuns.id })
      .from(heartbeatRuns)
      .where(and(eq(heartbeatRuns.agentId, agentId), eq(heartbeatRuns.status, "running")));
    return rows.length;
  }

  const started = (runId: string) => waitFor(async () => adapter.pending.has(runId));

  function finish(runId: string) {
    adapter.pending.get(runId)?.();
    adapter.pending.delete(runId);
  }

  async function laneEvents(runId: string) {
    return db
      .select()
      .from(heartbeatRunEvents)
      .where(and(eq(heartbeatRunEvents.runId, runId), eq(heartbeatRunEvents.message, CHAT_LANE_RUN_EVENT.message)));
  }

  /** The agent's busy run ends; dispatch runs again, as it does when a run finishes. */
  async function freeSlot(companyId: string, agentId: string, runId: string) {
    await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, runId));
    return heartbeat.resumeQueuedRunsForAgent(companyId, agentId);
  }

  it("starts the PM's chat turn at once while its normal work stays queued", async () => {
    const companyId = await company({ rooms: true });
    const pm = await agent(companyId, "Project Manager");
    const busy = await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Panel F3")).id });
    const queued = [];
    for (const title of ["Panel F4", "Panel F5", "Bölge kontrolü"]) {
      queued.push(await storedRun(companyId, pm.id, { status: "queued", issueId: (await task(companyId, pm.id, title)).id }));
    }

    const { runId } = await chatWith(companyId, pm.id, users.owner);
    expect(await started(runId)).toBe(true);
    expect(await statusOf(runId)).toBe("running");
    for (const run of queued) expect(await statusOf(run.id)).toBe("queued");
    expect(await statusOf(busy.id)).toBe("running");
    // The chat turn carries the chat rules; the brief is delivered with the run.
    expect(adapter.calls.find((call) => call.runId === runId)?.instructions).toContain(CHAT_BRIEF_TITLE);

    finish(runId);
    expect(await waitFor(async () => (await statusOf(runId)) === "succeeded")).toBe(true);
    // The finished turn frees only the chat slot: the normal work still waits for its own slot.
    await heartbeat.drainActiveRunExecutions();
    for (const run of queued) expect(await statusOf(run.id)).toBe("queued");
  }, 60_000);

  it("lets a second person's chat wait for the chat slot, then go ahead of normal work", async () => {
    const companyId = await company({ rooms: true });
    const pm = await agent(companyId, "Project Manager");
    await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Panel F3")).id });
    const normal = await storedRun(companyId, pm.id, {
      status: "queued",
      issueId: (await task(companyId, pm.id, "Panel F4")).id,
      createdAt: new Date(Date.now() - 10 * 60_000),
    });

    const first = await chatWith(companyId, pm.id, users.owner);
    expect(await started(first.runId)).toBe(true);
    const second = await chatWith(companyId, pm.id, users.deciderA, "Black Friday kampanyası nerede?");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await statusOf(second.runId)).toBe("queued");
    expect(adapter.calls.some((call) => call.runId === second.runId)).toBe(false);

    finish(first.runId);
    expect(await started(second.runId)).toBe(true);
    expect(await statusOf(second.runId)).toBe("running");
    expect(await statusOf(normal.id)).toBe("queued");
    expect(await laneEvents(second.runId)).toHaveLength(1);
  }, 60_000);

  it("keeps today's queue exactly in a company without rooms", async () => {
    const companyId = await company({ rooms: false });
    const pm = await agent(companyId, "Planner");
    const busy = await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Plan")).id });
    const normal = await storedRun(companyId, pm.id, { status: "queued", issueId: (await task(companyId, pm.id, "Plan 2")).id });

    const { runId } = await chatWith(companyId, pm.id, users.owner);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await statusOf(runId)).toBe("queued");
    expect(adapter.calls).toHaveLength(0);
    // Without rooms dispatch never reads the lanes.
    expect(classifySpy.agentIds).not.toContain(pm.id);

    // When the slot frees, today's order picks the in-progress task, not the chat.
    const claimed = await freeSlot(companyId, pm.id, busy.id);
    expect(claimed.map((run) => run.id)).toEqual([normal.id]);
    expect(await statusOf(runId)).toBe("queued");
    expect(await laneEvents(normal.id)).toHaveLength(0);
  }, 60_000);

  it("gives no lane to a runner provider that holds one external turn", async () => {
    const companyId = await company({ rooms: true });
    const grok = await agent(companyId, "Grok", {}, { adapterType: "paperclip_runner", adapterConfig: { provider: "grok_bot" } });
    await storedRun(companyId, grok.id, { status: "running", issueId: (await task(companyId, grok.id, "Araştırma")).id });
    const chat = await storedChat(companyId, grok.id, users.owner);
    const message = await storedRun(companyId, grok.id, {
      status: "queued",
      issueId: chat.id,
      wake: { actorType: "user", actorId: users.owner, reason: "issue_commented" },
    });

    expect(await heartbeat.resumeQueuedRunsForAgent(companyId, grok.id)).toEqual([]);
    expect(await statusOf(message.id)).toBe("queued");
    expect(classifySpy.agentIds).not.toContain(grok.id);
  }, 60_000);

  it("keeps the agent's own wake and a finished-task delivery on its chat normal", async () => {
    const companyId = await company({ rooms: true });
    const pm = await agent(companyId, "Project Manager");
    await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Panel F3")).id });
    const chat = await storedChat(companyId, pm.id, users.owner);
    const delivery = await storedRun(companyId, pm.id, {
      status: "queued",
      issueId: chat.id,
      wake: { actorType: "system", actorId: "chat_completion_delivery", reason: "chat_task_completed" },
    });
    const ownWake = await storedRun(companyId, pm.id, {
      status: "queued",
      issueId: chat.id,
      wake: { actorType: "agent", actorId: pm.id, reason: "issue_commented" },
    });

    // The chat slot is free, but neither run may use it.
    expect(await heartbeat.resumeQueuedRunsForAgent(companyId, pm.id)).toEqual([]);
    expect(await statusOf(delivery.id)).toBe("queued");
    expect(await statusOf(ownWake.id)).toBe("queued");
    expect(classifySpy.agentIds).toContain(pm.id);
  }, 60_000);

  it("puts a person's comment on a piece the agent holds in the lane, never an agent's", async () => {
    const companyId = await company({ rooms: true });
    // An operator gave this designer a chat slot; a designer that is not a coordinator has none by default.
    const designer = await agent(companyId, "SecurezoneDesigner", { maxConcurrentChatRuns: 1 }, { role: "designer" });
    const pm = await agent(companyId, "Project Manager");
    await storedRun(companyId, designer.id, { status: "running", issueId: (await task(companyId, designer.id, "Paywall render")).id });
    const piece = await task(companyId, designer.id, "Ana ekran tasarımı", "in_progress");
    await db.insert(creativeItems).values({ companyId, issueId: piece.id, kind: "design", stage: "draft" });

    const agentComment = await storedRun(companyId, designer.id, {
      status: "queued",
      issueId: piece.id,
      wake: { actorType: "agent", actorId: pm.id, reason: "issue_commented" },
    });
    expect(await heartbeat.resumeQueuedRunsForAgent(companyId, designer.id)).toEqual([]);
    expect(await statusOf(agentComment.id)).toBe("queued");
    await db.update(heartbeatRuns).set({ status: "cancelled", finishedAt: new Date() }).where(eq(heartbeatRuns.id, agentComment.id));

    const comment = await send(companyId, piece.id, users.deciderA, "Başlık biraz daha büyük olsun.");
    expect(comment.status, comment.text).toBe(201);
    let personRunId: string | null = null;
    expect(await waitFor(async () => {
      personRunId = (await runsOnTask(piece.id)).find((run) => run.id !== agentComment.id)?.id ?? null;
      return personRunId !== null && adapter.pending.has(personRunId);
    })).toBe(true);
    expect(await statusOf(personRunId!)).toBe("running");
    expect(await laneEvents(personRunId!)).toHaveLength(1);
  }, 60_000);

  it("keeps an agent that is not a coordinator within its limit by default: a person's turn goes first on a normal slot", async () => {
    const companyId = await company({ rooms: true });
    const designer = await agent(companyId, "SecurezoneDesigner", {}, { role: "designer" });
    const busy = await storedRun(companyId, designer.id, { status: "running", issueId: (await task(companyId, designer.id, "Paywall render")).id });
    const normal = await storedRun(companyId, designer.id, {
      status: "queued",
      issueId: (await task(companyId, designer.id, "Mağaza görseli")).id,
      createdAt: new Date(Date.now() - 10 * 60_000),
    });
    const { runId } = await chatWith(companyId, designer.id, users.owner);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await statusOf(runId)).toBe("queued");
    expect(await runningCount(designer.id)).toBe(1);

    const claimed = await freeSlot(companyId, designer.id, busy.id);
    expect(claimed.map((run) => run.id)).toEqual([runId]);
    expect(await started(runId)).toBe(true);
    expect(await statusOf(normal.id)).toBe("queued");
    expect(await laneEvents(runId)).toHaveLength(0);
  }, 60_000);

  it("orders a chat first without an extra slot at override 0, and gives two extra slots at override 2", async () => {
    const companyId = await company({ rooms: true });
    const ios = await agent(companyId, "SecurezoneiOS", { maxConcurrentChatRuns: 0 }, { role: "engineer" });
    const busy = await storedRun(companyId, ios.id, { status: "running", issueId: (await task(companyId, ios.id, "5.0.9 düzeltmesi")).id });
    const normal = await storedRun(companyId, ios.id, {
      status: "queued",
      issueId: (await task(companyId, ios.id, "5.0.9 testi")).id,
      createdAt: new Date(Date.now() - 10 * 60_000),
    });
    const { runId } = await chatWith(companyId, ios.id, users.owner);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await statusOf(runId)).toBe("queued");

    const claimed = await freeSlot(companyId, ios.id, busy.id);
    expect(claimed.map((run) => run.id)).toEqual([runId]);
    expect(await started(runId)).toBe(true);
    expect(await statusOf(normal.id)).toBe("queued");
    // It used the agent's normal slot, so the run log has no chat-slot note.
    expect(await laneEvents(runId)).toHaveLength(0);

    const panel = await agent(companyId, "PanelEngineer", { maxConcurrentChatRuns: 2 }, { role: "engineer" });
    await storedRun(companyId, panel.id, { status: "running", issueId: (await task(companyId, panel.id, "Panel F3")).id });
    const owner = await chatWith(companyId, panel.id, users.owner);
    const deciderA = await chatWith(companyId, panel.id, users.deciderA, "F4 ne zaman biter?");
    expect(await started(owner.runId)).toBe(true);
    expect(await started(deciderA.runId)).toBe(true);
    const deciderB = await chatWith(companyId, panel.id, users.deciderB, "F5 tasarımı onaylandı mı?");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await statusOf(deciderB.runId)).toBe("queued");
    expect(await runningCount(panel.id)).toBe(3);
  }, 60_000);

  describe("gates that still stop a chat turn", () => {
    /** The PM's normal slot and chat slot are both taken; a person's message waits for the chat slot. */
    async function waitingChat() {
      const companyId = await company({ rooms: true });
      const pm = await agent(companyId, "Project Manager");
      await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Panel F3")).id });
      const otherChat = await storedChat(companyId, pm.id, users.deciderA);
      const chatSlot = await storedRun(companyId, pm.id, {
        status: "running",
        issueId: otherChat.id,
        wake: { actorType: "user", actorId: users.deciderA, reason: "issue_commented" },
      });
      const { runId } = await chatWith(companyId, pm.id, users.owner);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await statusOf(runId)).toBe("queued");
      return { companyId, pm, chatSlot, runId };
    }

    it("the daily run cap", async () => {
      const { companyId, pm, chatSlot, runId } = await waitingChat();
      // The busy run and the other chat turn started today; the cap allows two.
      await db
        .update(agents)
        .set({ runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1, maxDailyRuns: 2 } } })
        .where(eq(agents.id, pm.id));
      expect(await freeSlot(companyId, pm.id, chatSlot.id)).toEqual([]);
      expect(adapter.calls.some((call) => call.runId === runId)).toBe(false);
      expect(await statusOf(runId)).not.toBe("running");
    }, 60_000);

    it("a paused agent", async () => {
      const { companyId, pm, chatSlot, runId } = await waitingChat();
      await db.update(agents).set({ status: "paused", pauseReason: "manual", pausedAt: new Date() }).where(eq(agents.id, pm.id));
      expect(await freeSlot(companyId, pm.id, chatSlot.id)).toEqual([]);
      expect(await statusOf(runId)).toBe("queued");
      expect(adapter.calls.some((call) => call.runId === runId)).toBe(false);
    }, 60_000);

    it("a budget block", async () => {
      const { companyId, pm, chatSlot, runId } = await waitingChat();
      await db.insert(budgetPolicies).values({
        companyId,
        scopeType: "agent",
        scopeId: pm.id,
        metric: "billed_cents",
        windowKind: "calendar_month_utc",
        amount: 1,
        hardStopEnabled: true,
        isActive: true,
      });
      await db.insert(costEvents).values({
        companyId,
        agentId: pm.id,
        provider: "test",
        biller: "test",
        billingType: "tokens",
        model: "test-model",
        costCents: 1,
        occurredAt: new Date(),
      });
      expect(await freeSlot(companyId, pm.id, chatSlot.id)).toEqual([]);
      expect(adapter.calls.some((call) => call.runId === runId)).toBe(false);
      expect(await statusOf(runId)).not.toBe("running");
    }, 60_000);
  });

  it("writes the chat-lane note on a run that took a chat slot", async () => {
    const companyId = await company({ rooms: true });
    const pm = await agent(companyId, "Project Manager");
    await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Panel F3")).id });
    const { runId } = await chatWith(companyId, pm.id, users.owner);
    expect(await started(runId)).toBe(true);
    const events = await laneEvents(runId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "lifecycle",
      stream: "system",
      level: "info",
      message: "Started in the chat lane: a person is waiting for this turn.",
      payload: { lane: "chat" },
    });
  }, 60_000);

  it("never runs more than the agent's limit plus its chat slots", async () => {
    const companyId = await company({ rooms: true });
    const pm = await agent(companyId, "Project Manager");
    await storedRun(companyId, pm.id, { status: "running", issueId: (await task(companyId, pm.id, "Panel F3")).id });
    const chats = await Promise.all([
      openChat(companyId, pm.id, users.owner),
      openChat(companyId, pm.id, users.deciderA),
      openChat(companyId, pm.id, users.deciderB),
    ]);
    const sent = await Promise.all([
      send(companyId, chats[0]!.id, users.owner, "Sürüm ne durumda?"),
      send(companyId, chats[1]!.id, users.deciderA, "Kampanya ne durumda?"),
      send(companyId, chats[2]!.id, users.deciderB, "Tasarım ne durumda?"),
    ]);
    for (const response of sent) expect(response.status, response.text).toBe(201);
    const peaks: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      expect(await waitFor(async () => adapter.pending.size === 1)).toBe(true);
      for (let sample = 0; sample < 5; sample += 1) {
        peaks.push(await runningCount(pm.id));
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      const [current] = [...adapter.pending.keys()];
      finish(current!);
      expect(await waitFor(async () => (await statusOf(current!)) === "succeeded")).toBe(true);
    }
    expect(Math.max(...peaks)).toBeLessThanOrEqual(2);
    // Each person's turn ran, one after another in the chat slot.
    for (const chat of chats) expect(adapter.calls.some((call) => call.issueId === chat.id)).toBe(true);
  }, 90_000);

  it("classifies stored runs with the lane rule, within each run's own company", async () => {
    const companyId = await company({ rooms: true });
    const otherCompanyId = await company({ rooms: true });
    const pm = await agent(companyId, "Project Manager");
    const designer = await agent(companyId, "SecurezoneDesigner", {}, { role: "designer" });
    const chat = await storedChat(companyId, pm.id, users.owner);
    const piece = await task(companyId, designer.id, "Ana ekran tasarımı");
    await db.insert(creativeItems).values({ companyId, issueId: piece.id, kind: "creative", stage: "draft" });
    const build = await task(companyId, pm.id, "Ana ekranı yap");
    const foreignPm = await agent(otherCompanyId, "Other PM");
    const foreignChat = await storedChat(otherCompanyId, foreignPm.id, users.owner);
    const person = { actorType: "user" as const, actorId: users.owner, reason: "issue_commented" };

    const runs = {
      ownerChat: await storedRun(companyId, pm.id, { status: "queued", issueId: chat.id, wake: person }),
      systemChat: await storedRun(companyId, pm.id, { status: "queued", issueId: chat.id, wake: { actorType: "system", actorId: "chat_completion_delivery", reason: "chat_task_completed" } }),
      personPiece: await storedRun(companyId, designer.id, { status: "queued", issueId: piece.id, wake: person }),
      agentPiece: await storedRun(companyId, designer.id, { status: "queued", issueId: piece.id, wake: { actorType: "agent", actorId: pm.id, reason: "issue_commented" } }),
      otherHolder: await storedRun(companyId, pm.id, { status: "queued", issueId: piece.id, wake: person }),
      buildTask: await storedRun(companyId, pm.id, { status: "queued", issueId: build.id, wake: person }),
      foreignIssue: await storedRun(companyId, pm.id, { status: "queued", issueId: foreignChat.id, wake: person }),
    };
    const refs = [
      ...Object.values(runs),
      // No task at all, and a task id that is not a UUID.
      { ...runs.ownerChat, id: randomUUID(), issueId: null, contextSnapshot: null },
      { ...runs.ownerChat, id: randomUUID(), issueId: null, contextSnapshot: { issueId: "LAB-12" } },
    ];
    // Only the first run's task comes from the context snapshot here.
    refs[0] = { ...refs[0]!, issueId: null };

    let reads = 0;
    const counting = new Proxy(db, {
      get(target, property) {
        if (property === "select") reads += 1;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const lanes = await classifyRunLanes(counting, refs);
    expect(reads).toBeLessThanOrEqual(3);
    expect(Object.fromEntries(Object.entries(runs).map(([key, run]) => [key, lanes.get(run.id)]))).toEqual({
      ownerChat: "chat",
      systemChat: "normal",
      personPiece: "chat",
      agentPiece: "normal",
      otherHolder: "normal",
      buildTask: "normal",
      foreignIssue: "normal",
    });
    expect(lanes.get(refs.at(-2)!.id)).toBe("normal");
    expect(lanes.get(refs.at(-1)!.id)).toBe("normal");

    // No person woke any of these runs: one read, no task reads.
    reads = 0;
    await classifyRunLanes(counting, [runs.systemChat, runs.agentPiece]);
    expect(reads).toBe(1);
  }, 60_000);
});
