import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  approvals,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  issueApprovals,
  issueRelations,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import type { MyDecisionCountsResponse, MyDecisionsResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { myDecisionRoutes } from "../routes/my-decisions.js";
import { approvalReadSqlCondition, issueReadSqlCondition } from "../services/authorization.js";
import { decisionViewerAccess } from "../services/departments/decision-routing.js";
import { decisionRoutingService, departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (Kararlarım): one person's open decisions in every company where they
 * are an active member. The light count matches each company's own Decision
 * Center count, archived companies and companies the person does not belong
 * to stay out, private tasks stay private, and an owner reads another
 * person's list only in the companies the owner owns, read-only.
 */

type Actor = Record<string, unknown>;
type Membership = { companyId: string; membershipRole: string };

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres Kararlarım tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

describeEmbeddedPostgres("Kararlarım: one person's decisions across companies (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  // `localOwned`: a company where the local board ("local-board") is an active owner, as local_trusted mode makes it.
  const company = { a: randomUUID(), b: randomUUID(), c: randomUUID(), archived: randomUUID(), localOwned: randomUUID() };
  const users = {
    viewer: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    outsider: `u-${randomUUID()}`,
    stranger: `u-${randomUUID()}`,
  };
  const task = {
    a1: randomUUID(),
    a2: randomUUID(),
    aPrivateOther: randomUUID(),
    aBlockedOpen: randomUUID(),
    aBlockedDone: randomUUID(),
    aPrivateViewer: randomUUID(),
    b1: randomUUID(),
    c1: randomUUID(),
    archived1: randomUUID(),
    local1: randomUUID(),
  };
  const subject: Record<string, string> = {};
  const rooms: Record<string, string> = {};

  const memberships: Record<string, Membership[]> = {
    viewer: [
      { companyId: company.a, membershipRole: "owner" },
      { companyId: company.b, membershipRole: "viewer" },
      { companyId: company.archived, membershipRole: "operator" },
    ],
    decider: [{ companyId: company.a, membershipRole: "operator" }],
    outsider: [{ companyId: company.c, membershipRole: "owner" }],
  };

  const board = (userId: string, list: Membership[]): Actor => ({
    type: "board",
    source: "session",
    userId,
    userName: "Test kişisi",
    companyIds: list.map((entry) => entry.companyId),
    memberships: list.map((entry) => ({ ...entry, status: "active" })),
    isInstanceAdmin: false,
  });

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", myDecisionRoutes(db));
    testApp.use(errorHandler);
    return testApp;
  }

  async function question(
    name: string,
    input: {
      companyId: string;
      issueId: string;
      addresseeUserId?: string | null;
      route?: { departmentKey: string; deciders: string[]; urgency?: "urgent" | "normal" } | null;
    },
  ) {
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId: input.companyId,
        issueId: input.issueId,
        kind: "request_confirmation",
        status: "pending",
        title: name,
        payload: { version: 1, prompt: `${name}?` } as never,
        addresseeUserId: input.addresseeUserId ?? null,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
      })
      .returning({ id: issueThreadInteractions.id });
    subject[name] = row!.id;
    if (input.route) {
      await db.insert(decisionRoutes).values({
        companyId: input.companyId,
        subjectKind: "interaction",
        subjectId: row!.id,
        issueId: input.issueId,
        departmentId: rooms[input.route.departmentKey]!,
        category: "technical",
        urgency: input.route.urgency ?? "normal",
        deciderUserIds: input.route.deciders,
        deadlineAt: new Date(Date.now() + DAY_MS),
      });
    }
  }

  async function approval(
    name: string,
    input: { companyId: string; linkedIssueId?: string; route?: { departmentKey: string; deciders: string[] } | null },
  ) {
    const [row] = await db
      .insert(approvals)
      .values({ companyId: input.companyId, type: "request_board_approval", status: "pending", payload: { title: name } as never })
      .returning({ id: approvals.id });
    subject[name] = row!.id;
    if (input.linkedIssueId) {
      await db.insert(issueApprovals).values({ companyId: input.companyId, issueId: input.linkedIssueId, approvalId: row!.id });
    }
    if (input.route) {
      await db.insert(decisionRoutes).values({
        companyId: input.companyId,
        subjectKind: "approval",
        subjectId: row!.id,
        departmentId: rooms[input.route.departmentKey]!,
        category: "budget",
        deciderUserIds: input.route.deciders,
      });
    }
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-my-decisions-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `K${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket A", issuePrefix: prefix(company.a), requireBoardApprovalForNewAgents: false },
      { id: company.b, name: "Örnek şirket B", issuePrefix: prefix(company.b), requireBoardApprovalForNewAgents: false },
      { id: company.c, name: "Örnek şirket C", issuePrefix: prefix(company.c), requireBoardApprovalForNewAgents: false },
      {
        id: company.archived,
        name: "Arşivli örnek şirket",
        issuePrefix: prefix(company.archived),
        requireBoardApprovalForNewAgents: false,
        status: "archived",
      },
      { id: company.localOwned, name: "Yerel örnek şirket", issuePrefix: prefix(company.localOwned), requireBoardApprovalForNewAgents: false },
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
    await db.insert(companyMemberships).values({
      companyId: company.localOwned,
      principalType: "user",
      principalId: "local-board",
      status: "active",
      membershipRole: "owner",
    });
    const roomList = await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.viewer, role: "decider" },
        { roomKey: "teknoloji", userId: users.viewer, role: "decider" },
        { roomKey: "pazarlama", userId: users.decider, role: "decider" },
      ],
      leads: [],
    });
    for (const room of roomList.departments) rooms[room.key] = room.id;
    await db.insert(issues).values([
      { id: task.a1, companyId: company.a, title: "A1", status: "blocked", priority: "medium", identifier: "KA-1" },
      { id: task.a2, companyId: company.a, title: "A2", status: "todo", priority: "medium", identifier: "KA-2" },
      {
        id: task.aPrivateOther,
        companyId: company.a,
        title: "Başkasının gizli işi",
        status: "todo",
        priority: "medium",
        identifier: "KA-3",
        visibility: "private",
        createdByUserId: users.decider,
      },
      { id: task.aBlockedOpen, companyId: company.a, title: "A1'i bekleyen", status: "todo", priority: "medium", identifier: "KA-4" },
      { id: task.aBlockedDone, companyId: company.a, title: "Biten iş", status: "done", priority: "medium", identifier: "KA-5" },
      {
        id: task.aPrivateViewer,
        companyId: company.a,
        title: "Sahibin gizli işi",
        status: "todo",
        priority: "medium",
        identifier: "KA-6",
        visibility: "private",
        createdByUserId: users.viewer,
      },
      { id: task.b1, companyId: company.b, title: "B1", status: "todo", priority: "medium", identifier: "KB-1" },
      { id: task.c1, companyId: company.c, title: "C1", status: "todo", priority: "medium", identifier: "KC-1" },
      { id: task.archived1, companyId: company.archived, title: "Arşiv", status: "todo", priority: "medium", identifier: "KD-1" },
      { id: task.local1, companyId: company.localOwned, title: "Yerel", status: "todo", priority: "medium", identifier: "KL-1" },
    ]);
    for (const id of [task.aPrivateOther, task.aPrivateViewer]) {
      await db.update(issues).set({ privacyRootIssueId: id }).where(eq(issues.id, id));
    }
    await db.insert(issueRelations).values([
      { companyId: company.a, issueId: task.a1, relatedIssueId: task.aBlockedOpen, type: "blocks" },
      { companyId: company.a, issueId: task.a1, relatedIssueId: task.aBlockedDone, type: "blocks" },
    ]);

    // Company A (the viewer owns it).
    await question("routedToViewer", {
      companyId: company.a,
      issueId: task.a1,
      route: { departmentKey: "teknoloji", deciders: [users.viewer], urgency: "urgent" },
    });
    await question("routedToDecider", { companyId: company.a, issueId: task.a1, route: { departmentKey: "pazarlama", deciders: [users.decider] } });
    await question("unroutedToOwners", { companyId: company.a, issueId: task.a2 });
    await question("unroutedToDecider", { companyId: company.a, issueId: task.a2, addresseeUserId: users.decider });
    await question("privateForViewer", {
      companyId: company.a,
      issueId: task.aPrivateOther,
      route: { departmentKey: "teknoloji", deciders: [users.viewer] },
    });
    await question("privateForDecider", {
      companyId: company.a,
      issueId: task.aPrivateViewer,
      route: { departmentKey: "pazarlama", deciders: [users.decider] },
    });
    await approval("approvalToViewer", { companyId: company.a, linkedIssueId: task.a1, route: { departmentKey: "yonetim", deciders: [users.viewer] } });
    await approval("approvalToOwners", { companyId: company.a });
    // Company B (the viewer is a read-only member).
    await question("addressedToViewerInB", { companyId: company.b, issueId: task.b1, addresseeUserId: users.viewer });
    await question("ownersOfB", { companyId: company.b, issueId: task.b1 });
    await approval("approvalOwnersOfB", { companyId: company.b });
    // Company C (the viewer is not a member) and an archived company.
    await question("notAMember", { companyId: company.c, issueId: task.c1, addresseeUserId: users.viewer });
    await question("archivedCompany", { companyId: company.archived, issueId: task.archived1, addresseeUserId: users.viewer });
    // The local board's company: an unrouted question to nobody and an unrouted approval go to its owners.
    await question("localOwners", { companyId: company.localOwned, issueId: task.local1 });
    await approval("localApproval", { companyId: company.localOwned });
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("counts every company the person belongs to, as each company's Karar merkezi counts it", async () => {
    const actor = board(users.viewer, memberships.viewer!);
    const res = await request(app(actor)).get("/api/me/decisions/counts");
    expect(res.status).toBe(200);
    const body = res.body as MyDecisionCountsResponse;
    // The archived company and the company the viewer does not belong to stay out.
    expect(body.companies.map((entry) => entry.companyId)).toEqual([company.a, company.b]);
    const a = body.companies.find((entry) => entry.companyId === company.a)!;
    const b = body.companies.find((entry) => entry.companyId === company.b)!;
    // A: the routed question, the owners' question, the routed and the owners' approval; the private task's question stays out.
    expect(a).toMatchObject({ mine: 4, urgent: 1 });
    expect(typeof a.oldestAt).toBe("string");
    expect(b).toMatchObject({ mine: 1, urgent: 0 });
    expect(body.total).toBe(5);

    // The same rule as the company's own "Bana gelenler" count.
    for (const companyId of [company.a, company.b]) {
      const center = await decisionRoutingService(db).center(companyId, users.viewer, "mine", {
        readCondition: await issueReadSqlCondition(db, actor as never),
        approvalReadCondition: await approvalReadSqlCondition(db, actor as never),
        viewer: decisionViewerAccess(actor as never, companyId),
      });
      expect(body.companies.find((entry) => entry.companyId === companyId)!.mine).toBe(center.counts.mine);
    }
  });

  it("lists the decisions with their company, who may answer them and the work that waits", async () => {
    const res = await request(app(board(users.viewer, memberships.viewer!))).get("/api/me/decisions");
    expect(res.status).toBe(200);
    const body = res.body as MyDecisionsResponse;
    expect(body.person).toMatchObject({ userId: users.viewer, self: true });
    const byId = new Map(body.items.map((item) => [item.subjectId, item]));
    expect([...byId.keys()].sort()).toEqual(
      [subject.routedToViewer, subject.unroutedToOwners, subject.approvalToViewer, subject.approvalToOwners, subject.addressedToViewerInB]
        .map(String)
        .sort(),
    );
    expect(byId.get(subject.routedToViewer!)).toMatchObject({ companyId: company.a, viewerCanAnswer: true, urgency: "urgent" });
    // A1 waits, and so does the open task A1 blocks; the finished one does not.
    expect(byId.get(subject.routedToViewer!)!.waitingTaskCount).toBe(2);
    expect(byId.get(subject.approvalToViewer!)!.waitingTaskCount).toBe(2);
    expect(byId.get(subject.unroutedToOwners!)!.waitingTaskCount).toBe(1);
    expect(byId.get(subject.approvalToOwners!)!.waitingTaskCount).toBe(0);
    // A read-only member of B sees the question but may not answer it.
    expect(byId.get(subject.addressedToViewerInB!)).toMatchObject({ companyId: company.b, viewerCanAnswer: false });
    // The owner of A sees who else has decisions waiting there; the private task's question
    // counts only for people who may read the task (the decider may not read the owner's task).
    expect(body.people).toEqual([{ userId: users.decider, name: "decider kişi", count: 2 }]);
  });

  it("shows an owner another person's list in the companies the owner owns, read-only", async () => {
    const res = await request(app(board(users.viewer, memberships.viewer!))).get(
      `/api/me/decisions?for=${encodeURIComponent(users.decider)}`,
    );
    expect(res.status).toBe(200);
    const body = res.body as MyDecisionsResponse;
    expect(body.person).toEqual({ userId: users.decider, name: "decider kişi", self: false });
    expect(body.companies.map((entry) => entry.companyId)).toEqual([company.a]);
    expect(body.items.map((item) => item.subjectId).sort()).toEqual([subject.routedToDecider, subject.unroutedToDecider].map(String).sort());
    expect(body.items.every((item) => item.viewerCanAnswer === false)).toBe(true);
  });

  it("refuses another person's list to people who own no company, and hides people outside the owner's companies", async () => {
    const asDecider = await request(app(board(users.decider, memberships.decider!))).get(
      `/api/me/decisions?for=${encodeURIComponent(users.viewer)}`,
    );
    expect(asDecider.status).toBe(403);
    expect(asDecider.body).toMatchObject({ code: "my_decisions_owner_only" });
    const outsider = await request(app(board(users.viewer, memberships.viewer!))).get(
      `/api/me/decisions?for=${encodeURIComponent(users.outsider)}`,
    );
    expect(outsider.status).toBe(404);
    const malformed = await request(app(board(users.viewer, memberships.viewer!))).get("/api/me/decisions?for=%0Abad%20id");
    expect(malformed.status).toBe(400);
  });

  it("gives a decider their own list and no one else's", async () => {
    const res = await request(app(board(users.decider, memberships.decider!))).get("/api/me/decisions");
    expect(res.status).toBe(200);
    const body = res.body as MyDecisionsResponse;
    // The owner's private task stays out of the decider's own list too.
    expect(body.items.map((item) => item.subjectId).sort()).toEqual([subject.routedToDecider, subject.unroutedToDecider].map(String).sort());
    expect(body.people).toEqual([]);
  });

  it("answers agents and people with no company plainly", async () => {
    const agent = await request(app({ type: "agent", agentId: randomUUID(), companyId: company.a, source: "agent_key" })).get(
      "/api/me/decisions/counts",
    );
    expect(agent.status).toBe(403);
    const nobody = await request(app(board(users.stranger, []))).get("/api/me/decisions/counts");
    expect(nobody.status).toBe(200);
    expect(nobody.body).toEqual({ total: 0, companies: [] });
  });

  it("counts what the local board owns as its own, as the company's Karar merkezi does", async () => {
    const localBoard = { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true };
    const counts = await request(app(localBoard)).get("/api/me/decisions/counts");
    expect(counts.status).toBe(200);
    const local = (counts.body as MyDecisionCountsResponse).companies.find((entry) => entry.companyId === company.localOwned)!;
    const center = await decisionRoutingService(db).center(company.localOwned, "local-board", "mine", {
      readCondition: await issueReadSqlCondition(db, localBoard as never),
      approvalReadCondition: await approvalReadSqlCondition(db, localBoard as never),
      viewer: decisionViewerAccess(localBoard as never, company.localOwned),
    });
    expect(center.counts.mine).toBe(2);
    expect(local.mine).toBe(center.counts.mine);
    const list = await request(app(localBoard)).get("/api/me/decisions");
    expect(list.status).toBe(200);
    const ids = (list.body as MyDecisionsResponse).items
      .filter((item) => item.companyId === company.localOwned)
      .map((item) => item.subjectId)
      .sort();
    expect(ids).toEqual([subject.localOwners, subject.localApproval].map(String).sort());
  });

  it("reads every live company for the local board", async () => {
    const res = await request(app({ type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true })).get(
      "/api/me/decisions/counts",
    );
    expect(res.status).toBe(200);
    const ids = (res.body as MyDecisionCountsResponse).companies.map((entry) => entry.companyId);
    expect(ids).toEqual(expect.arrayContaining([company.a, company.b, company.c]));
    expect(ids).not.toContain(company.archived);
  });
});
