import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  heartbeatRuns,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (UI tour B6): closing a question routed to a room without an answer
 * ("Cancel question", Skip, a person's Withdraw) is allowed to the people who
 * may answer it (its deciders and the company's owners), as accept and reject
 * are. Unrouted questions keep Paperclip's rule, the local board skips the room
 * check, the person or agent who asked may still withdraw, and agents still
 * cannot use the board-only cancel and skip routes.
 */

type Actor = Record<string, unknown>;

const board = (userId: string, companyId: string, membershipRole = "owner"): Actor => ({
  type: "board",
  source: "session",
  userId,
  companyIds: [companyId],
  memberships: [{ companyId, status: "active", membershipRole }],
  isInstanceAdmin: false,
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres decision cancel tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("cancel route: a routed question is cancelled by the people who may answer it (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const companyId = randomUUID();
  const users = {
    owner: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
  };
  const agentId = randomUUID();
  const tasks = { first: randomUUID(), second: randomUUID() };
  const rooms: Record<string, string> = {};
  let sequence = 0;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-decision-cancel-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: "Cancel test",
      issuePrefix: `X${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values({ id: agentId, companyId, name: "Deneme ajanı", role: "engineer", status: "idle" });
    const list = await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
        { roomKey: "pazarlama", userId: users.decider, role: "decider" },
      ],
      leads: [],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    await db.insert(issues).values([
      { id: tasks.first, companyId, title: "Kış bildirimi", status: "todo", priority: "medium", identifier: "CX-1" },
      { id: tasks.second, companyId, title: "Başka iş", status: "todo", priority: "medium", identifier: "CX-2" },
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", issueRoutes(db, {} as any, {}));
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use(errorHandler);
    return testApp;
  }

  /** An open "Seçim" question on a task, routed to Pazarlama (its decider) unless `routed` is false. */
  async function question(
    input: { issueId?: string; routed?: boolean; createdByUserId?: string; createdByAgentId?: string } = {},
  ) {
    sequence += 1;
    const issueId = input.issueId ?? tasks.first;
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId,
        issueId,
        kind: "ask_user_questions",
        status: "pending",
        createdByUserId: input.createdByUserId ?? null,
        createdByAgentId: input.createdByAgentId ?? null,
        title: `Soru ${sequence}`,
        payload: {
          version: 1,
          questions: [{ id: "variant", prompt: "Hangi metin?", selectionMode: "single", options: [{ id: "a", label: "A" }] }],
        } as never,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
      })
      .returning({ id: issueThreadInteractions.id });
    if (input.routed !== false) {
      await db.insert(decisionRoutes).values({
        companyId,
        subjectKind: "interaction",
        subjectId: row!.id,
        issueId,
        departmentId: rooms.pazarlama!,
        category: "marketing",
        deciderUserIds: [users.decider],
        deadlineAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
    }
    return { id: row!.id, issueId };
  }

  async function statusOf(interactionId: string) {
    const [row] = await db
      .select({ status: issueThreadInteractions.status })
      .from(issueThreadInteractions)
      .where(eq(issueThreadInteractions.id, interactionId));
    return row?.status ?? null;
  }

  const cancel = (actor: Actor, issueId: string, interactionId: string) =>
    request(app(actor)).post(`/api/issues/${issueId}/interactions/${interactionId}/cancel`).send({});

  it("refuses a member who does not decide, and leaves the question open", async () => {
    const asked = await question();
    const res = await cancel(board(users.member, companyId, "operator"), asked.issueId, asked.id);
    expect(res.status, res.text).toBe(403);
    expect(res.body).toMatchObject({ code: "decision_department_mismatch" });
    expect(res.body.details).toMatchObject({ departmentId: rooms.pazarlama, deciderUserIds: [users.decider] });
    expect(await statusOf(asked.id)).toBe("pending");
  });

  it("lets the room's decider and a company owner cancel it", async () => {
    const forDecider = await question();
    const byDecider = await cancel(board(users.decider, companyId, "operator"), forDecider.issueId, forDecider.id);
    expect(byDecider.status, byDecider.text).toBe(200);
    expect(await statusOf(forDecider.id)).toBe("cancelled");

    const forOwner = await question();
    const byOwner = await cancel(board(users.owner, companyId), forOwner.issueId, forOwner.id);
    expect(byOwner.status, byOwner.text).toBe(200);
    expect(await statusOf(forOwner.id)).toBe("cancelled");
  });

  it("keeps Paperclip's rule for a question without a route", async () => {
    const asked = await question({ routed: false });
    const res = await cancel(board(users.member, companyId, "operator"), asked.issueId, asked.id);
    expect(res.status, res.text).toBe(200);
    expect(await statusOf(asked.id)).toBe("cancelled");
  });

  it("lets the local board cancel a routed question, as it answers one", async () => {
    const asked = await question();
    const res = await cancel({ type: "board", source: "local_implicit", userId: "local-board" }, asked.issueId, asked.id);
    expect(res.status, res.text).toBe(200);
    expect(await statusOf(asked.id)).toBe("cancelled");
  });

  it("does not read another task's route through this task (no room or decider details)", async () => {
    const asked = await question({ issueId: tasks.first });
    const res = await cancel(board(users.member, companyId, "operator"), tasks.second, asked.id);
    expect(res.status, res.text).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain(users.decider);
    expect(await statusOf(asked.id)).toBe("pending");
  });

  it("still sends agents away from this board-only route", async () => {
    const asked = await question();
    const res = await cancel({ type: "agent", agentId, companyId, source: "agent_key", runId: null }, asked.issueId, asked.id);
    expect(res.status, res.text).toBe(403);
    expect(res.body.code).not.toBe("decision_department_mismatch");
    expect(await statusOf(asked.id)).toBe("pending");
  });

  const skip = (actor: Actor, issueId: string, interactionId: string) =>
    request(app(actor)).post(`/api/issues/${issueId}/interactions/${interactionId}/skip`).send({});
  const withdraw = (actor: Actor, issueId: string, interactionId: string) =>
    request(app(actor)).post(`/api/issues/${issueId}/interactions/${interactionId}/withdraw`).send({});

  it("applies the same rule to Skip", async () => {
    const asked = await question();
    const refused = await skip(board(users.member, companyId, "operator"), asked.issueId, asked.id);
    expect(refused.status, refused.text).toBe(403);
    expect(refused.body).toMatchObject({ code: "decision_department_mismatch" });
    expect(await statusOf(asked.id)).toBe("pending");

    const byDecider = await skip(board(users.decider, companyId, "operator"), asked.issueId, asked.id);
    expect(byDecider.status, byDecider.text).toBe(200);
    expect(await statusOf(asked.id)).toBe("cancelled");

    const forOwner = await question();
    const byOwner = await skip(board(users.owner, companyId), forOwner.issueId, forOwner.id);
    expect(byOwner.status, byOwner.text).toBe(200);

    const unrouted = await question({ routed: false });
    const plain = await skip(board(users.member, companyId, "operator"), unrouted.issueId, unrouted.id);
    expect(plain.status, plain.text).toBe(200);
    expect(await statusOf(unrouted.id)).toBe("cancelled");

    const otherTask = await question({ issueId: tasks.first });
    const elsewhere = await skip(board(users.member, companyId, "operator"), tasks.second, otherTask.id);
    expect(elsewhere.status, elsewhere.text).toBe(404);
    expect(JSON.stringify(elsewhere.body)).not.toContain(users.decider);
  });

  it("applies it to a person's Withdraw, while the person who asked may still withdraw", async () => {
    const asked = await question();
    const refused = await withdraw(board(users.member, companyId, "operator"), asked.issueId, asked.id);
    expect(refused.status, refused.text).toBe(403);
    expect(refused.body).toMatchObject({ code: "decision_department_mismatch" });
    expect(await statusOf(asked.id)).toBe("pending");

    const byOwner = await withdraw(board(users.owner, companyId), asked.issueId, asked.id);
    expect(byOwner.status, byOwner.text).toBe(200);
    expect(await statusOf(asked.id)).toBe("cancelled");

    const own = await question({ createdByUserId: users.member });
    const byAsker = await withdraw(board(users.member, companyId, "operator"), own.issueId, own.id);
    expect(byAsker.status, byAsker.text).toBe(200);
    expect(await statusOf(own.id)).toBe("cancelled");

    const local = await question();
    const byLocalBoard = await withdraw({ type: "board", source: "local_implicit", userId: "local-board" }, local.issueId, local.id);
    expect(byLocalBoard.status, byLocalBoard.text).toBe(200);
  });

  it("lets the agent that asked a routed question withdraw it, as Paperclip does", async () => {
    const [run] = await db
      .insert(heartbeatRuns)
      .values({ companyId, agentId, status: "running", issueId: tasks.first, contextSnapshot: { issueId: tasks.first } })
      .returning({ id: heartbeatRuns.id });
    try {
      const asked = await question({ createdByAgentId: agentId });
      const res = await withdraw({ type: "agent", source: "agent_key", companyId, agentId, runId: run!.id }, asked.issueId, asked.id);
      expect(res.status, res.text).toBe(200);
      expect(await statusOf(asked.id)).toBe("cancelled");
    } finally {
      await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, run!.id));
    }
  });
});
