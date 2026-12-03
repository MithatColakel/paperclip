/**
 * Fork (owner decisions 2026-12-03, doc/plans/2026-12-03-oda-yonetimi-ve-yetkiler.md): a room's Sorumlu manages
 * that room, the agent tree lives in the rooms (an agent of a room reports to someone in its room, a room's
 * manager agent to another room's manager agent or to nobody), decisions go by one rule (the type's room, else
 * the owners), and owners and admins can do everything an operator can.
 */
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
  projects,
} from "@paperclipai/db";
import type { DepartmentSettingsResponse, DepartmentsResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { agentRoutes } from "../routes/agents.js";
import { departmentService } from "../services/departments/index.js";
import { decisionRoutingService } from "../services/departments/decision-routing.js";
import { grantsForHumanRole } from "../services/company-member-roles.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

describe("company roles", () => {
  it("lets owners and admins do everything an operator can", () => {
    const keys = (role: "owner" | "admin" | "operator") => new Set(grantsForHumanRole(role).map((grant) => grant.permissionKey));
    const operator = keys("operator");
    for (const key of operator) {
      expect(keys("admin").has(key), `admin lacks ${key}`).toBe(true);
      expect(keys("owner").has(key), `owner lacks ${key}`).toBe(true);
    }
    // Managing people stays with the owner (owner decision 2026-12-03: Üyeler stays the owner's).
    expect(keys("admin").has("users:manage_permissions")).toBe(false);
    expect(keys("owner").has("users:manage_permissions")).toBe(true);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres room management tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("room management: Sorumlu, agent tree, one routing rule (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-room-management-");
    db = createDb(tempDb.connectionString);
  }, 60_000);

  afterAll(async () => {
    await db.$client.end();
    await tempDb?.cleanup();
  });

  /**
   * A fresh company shaped like VPNProjects: Yönetim (PM leads), Teknoloji (HoT leads; BE under HoT, NodeOps
   * under BE), Pazarlama (MM leads; Growth under MM; Berfu decides), Kreatif (CL leads; Kero decides, Salih in
   * the team), and two agents in no room.
   */
  async function seed() {
    const companyId = randomUUID();
    const users = {
      mithat: `u-${randomUUID()}`,
      kero: `u-${randomUUID()}`,
      berfu: `u-${randomUUID()}`,
      salih: `u-${randomUUID()}`,
    };
    const a = {
      pm: randomUUID(),
      hot: randomUUID(),
      be: randomUUID(),
      nodeops: randomUUID(),
      mm: randomUUID(),
      growth: randomUUID(),
      cl: randomUUID(),
      free: randomUUID(),
      free2: randomUUID(),
    };
    const p = { app: randomUUID(), loose: randomUUID() };
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: `Rooms ${companyId.slice(0, 6)}`,
      issuePrefix: `M${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${id}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.mithat, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.kero, status: "active", membershipRole: "admin" },
      { companyId, principalType: "user", principalId: users.berfu, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.salih, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values([
      { id: a.pm, companyId, name: "Project Manager", role: "pm", status: "idle", reportsTo: null },
      { id: a.hot, companyId, name: "Head of Technology", role: "engineer", status: "idle", reportsTo: a.pm },
      { id: a.be, companyId, name: "BackendEngineer", role: "engineer", status: "idle", reportsTo: a.hot },
      { id: a.nodeops, companyId, name: "NodeOps", role: "engineer", status: "idle", reportsTo: a.be },
      { id: a.mm, companyId, name: "Marketing Manager", role: "general", status: "idle", reportsTo: a.pm },
      { id: a.growth, companyId, name: "Growth Analyst", role: "general", status: "idle", reportsTo: a.mm },
      { id: a.cl, companyId, name: "Creative Lead", role: "designer", status: "idle", reportsTo: a.pm },
      { id: a.free, companyId, name: "Roomless", role: "general", status: "idle", reportsTo: a.pm },
      { id: a.free2, companyId, name: "Roomless Two", role: "general", status: "idle", reportsTo: null },
    ]);
    await db.insert(projects).values([
      { id: p.app, companyId, name: "Securezone iOS" },
      { id: p.loose, companyId, name: "Loose product" },
    ]);
    const depts = departmentService(db);
    const list = await depts.applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.mithat, role: "decider" },
        { roomKey: "teknoloji", userId: users.mithat, role: "decider" },
        { roomKey: "pazarlama", userId: users.berfu, role: "decider" },
        { roomKey: "kreatif", userId: users.kero, role: "decider" },
        { roomKey: "kreatif", userId: users.salih, role: "member" },
      ],
      leads: [
        { roomKey: "yonetim", agentId: a.pm },
        { roomKey: "teknoloji", agentId: a.hot },
        { roomKey: "pazarlama", agentId: a.mm },
        { roomKey: "kreatif", agentId: a.cl },
      ],
    });
    const rooms: Record<string, string> = {};
    for (const room of list.departments) rooms[room.key] = room.id;
    await depts.setAgents((await depts.getById(rooms.yonetim!))!, [a.pm]);
    await depts.setAgents((await depts.getById(rooms.teknoloji!))!, [a.hot, a.be, a.nodeops]);
    await depts.setAgents((await depts.getById(rooms.pazarlama!))!, [a.mm, a.growth]);
    await depts.setAgents((await depts.getById(rooms.kreatif!))!, [a.cl]);
    await depts.setProjects((await depts.getById(rooms.teknoloji!))!, [p.app]);

    const board = (userId: string, membershipRole: string) => ({
      type: "board",
      source: "session",
      userId,
      companyIds: [companyId],
      memberships: [{ companyId, status: "active", membershipRole }],
      isInstanceAdmin: false,
    });
    const actors = {
      owner: board(users.mithat, "owner"),
      admin: board(users.kero, "admin"),
      berfu: board(users.berfu, "operator"),
      salih: board(users.salih, "operator"),
      local: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    };
    return { companyId, users, a, p, rooms, actors };
  }

  function app(actor: Record<string, unknown>) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use("/api", agentRoutes(db));
    testApp.use(errorHandler);
    return testApp;
  }

  async function managerOf(agentId: string) {
    const [row] = await db.select({ reportsTo: agents.reportsTo }).from(agents).where(eq(agents.id, agentId));
    return row?.reportsTo ?? null;
  }

  async function activity(companyId: string, action: string) {
    return db
      .select({ details: activityLog.details, entityId: activityLog.entityId, actorId: activityLog.actorId })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, action)));
  }

  it("sends a question to the Sorumlu of its type's room, and everything else to the owners", async () => {
    const s = await seed();
    const routing = decisionRoutingService(db);
    const card = {
      question: "Fiyatı değiştirelim mi?",
      what: "Yıllık plan bir ülkede pahalı.",
      why: "Dönüşüm düştü.",
      ifYes: "Fiyat düşer.",
      ifNo: "Fiyat aynı kalır.",
    };
    const marketing = await routing.prepare({
      companyId: s.companyId,
      subjectKind: "interaction",
      kind: "request_confirmation",
      payload: { prompt: card.question },
      issueId: null,
      category: "pricing",
      card,
      enforceCard: false,
    });
    expect(marketing?.departmentId).toBe(s.rooms.pazarlama);
    expect(marketing?.deciderUserIds).toEqual([s.users.berfu]);
    expect(marketing?.source).toBe("category");

    const untyped = await routing.prepare({
      companyId: s.companyId,
      subjectKind: "interaction",
      kind: "request_confirmation",
      payload: { prompt: card.question },
      issueId: null,
      category: null,
      enforceCard: false,
    });
    expect(untyped?.departmentId).toBeNull();
    expect(untyped?.deciderUserIds).toEqual([s.users.mithat]);
    expect(untyped?.source).toBe("owners");
  });

  it("says which rooms each person may change", async () => {
    const s = await seed();
    const settings = async (actor: Record<string, unknown>) => {
      const res = await request(app(actor)).get(`/api/companies/${s.companyId}/departments/settings`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body as DepartmentSettingsResponse;
    };
    const admin = await settings(s.actors.admin);
    expect(admin.canManage).toBe(true);
    expect(new Set(admin.manageableRoomIds)).toEqual(new Set(Object.values(s.rooms)));
    const berfu = await settings(s.actors.berfu);
    expect(berfu.canManage).toBe(false);
    expect(berfu.manageableRoomIds).toEqual([s.rooms.pazarlama]);
    const salih = await settings(s.actors.salih);
    expect(salih.manageableRoomIds).toEqual([]);
  });

  it("lets a room's Sorumlu change that room, and nothing that belongs to owners and admins", async () => {
    const s = await seed();
    const berfu = app(s.actors.berfu);

    const renamed = await request(berfu).patch(`/api/departments/${s.rooms.pazarlama}`).send({ name: "Pazarlama", description: "Kampanyalar" });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(renamed.body.name).toBe("Pazarlama");
    expect((await activity(s.companyId, "department.updated")).some((row) => row.actorId === s.users.berfu)).toBe(true);

    for (const body of [{ key: "pazar" }, { sortOrder: 1 }, { archived: true }]) {
      const res = await request(berfu).patch(`/api/departments/${s.rooms.pazarlama}`).send(body);
      expect(res.status, JSON.stringify(body)).toBe(403);
    }
    const otherRoom = await request(berfu).patch(`/api/departments/${s.rooms.teknoloji}`).send({ name: "X" });
    expect(otherRoom.status).toBe(403);
    expect(otherRoom.body.code).toBe("room_manage_forbidden");
    expect((await request(app(s.actors.salih)).patch(`/api/departments/${s.rooms.kreatif}`).send({ name: "X" })).status).toBe(403);
    expect((await request(berfu).put(`/api/departments/${s.rooms.pazarlama}/members`).send({ members: [] })).status).toBe(403);
    expect((await request(berfu).put(`/api/departments/${s.rooms.pazarlama}/categories`).send({ categories: ["marketing"] })).status).toBe(403);

    // Agents: one of no room comes in (and reports to the room's manager agent); one of another room does not.
    const added = await request(berfu).put(`/api/departments/${s.rooms.pazarlama}/agents`).send({ agentIds: [s.a.mm, s.a.growth, s.a.free] });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(await managerOf(s.a.free)).toBe(s.a.mm);
    const [agentsSet] = (await activity(s.companyId, "department.agents_set")).filter((row) => row.actorId === s.users.berfu);
    expect((agentsSet?.details as Record<string, unknown>)?.managerChanges).toEqual([{ agentId: s.a.free, from: s.a.pm, to: s.a.mm }]);
    const taken = await request(berfu).put(`/api/departments/${s.rooms.pazarlama}/agents`).send({ agentIds: [s.a.mm, s.a.growth, s.a.free, s.a.be] });
    expect(taken.status).toBe(403);
    expect(taken.body.code).toBe("room_agent_in_other_room");

    // Products: the same.
    expect((await request(berfu).put(`/api/departments/${s.rooms.pazarlama}/projects`).send({ projectIds: [s.p.loose] })).status).toBe(200);
    const product = await request(berfu).put(`/api/departments/${s.rooms.pazarlama}/projects`).send({ projectIds: [s.p.loose, s.p.app] });
    expect(product.status).toBe(403);
    expect(product.body.code).toBe("room_project_in_other_room");

    // A new manager agent from the room: it takes the old one's manager, and the old one reports to it.
    const leadFromElsewhere = await request(berfu).patch(`/api/departments/${s.rooms.pazarlama}`).send({ leadAgentId: s.a.be });
    expect(leadFromElsewhere.status).toBe(403);
    expect(leadFromElsewhere.body.code).toBe("room_agent_in_other_room");
    const newLead = await request(berfu).patch(`/api/departments/${s.rooms.pazarlama}`).send({ leadAgentId: s.a.growth });
    expect(newLead.status, JSON.stringify(newLead.body)).toBe(200);
    expect(await managerOf(s.a.growth)).toBe(s.a.pm);
    expect(await managerOf(s.a.mm)).toBe(s.a.growth);
  });

  it("keeps the agent tree inside the rooms", async () => {
    const s = await seed();
    const owner = app(s.actors.owner);
    const manager = (roomKey: string, agentId: string, reportsTo: string | null, actor = owner) =>
      request(actor).put(`/api/departments/${s.rooms[roomKey]}/agents/${agentId}/manager`).send({ reportsTo });

    const ok = await manager("teknoloji", s.a.nodeops, s.a.hot);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await managerOf(s.a.nodeops)).toBe(s.a.hot);
    const [logged] = await activity(s.companyId, "department.agent_manager_set");
    expect(logged?.details).toMatchObject({ agentId: s.a.nodeops, reportsTo: s.a.hot, previousReportsTo: s.a.be });
    const tree = (ok.body as DepartmentsResponse["departments"][number]).agents.find((agent) => agent.id === s.a.nodeops);
    expect(tree?.reportsTo).toBe(s.a.hot);

    const outside = await manager("teknoloji", s.a.nodeops, s.a.mm);
    expect(outside.status).toBe(422);
    expect(outside.body.code).toBe("room_agent_manager_outside_room");
    const nobody = await manager("teknoloji", s.a.nodeops, null);
    expect(nobody.status).toBe(422);
    expect(nobody.body.code).toBe("room_agent_manager_required");

    // A room's manager agent reports to another room's manager agent, or to nobody.
    expect((await manager("teknoloji", s.a.hot, s.a.mm)).status).toBe(200);
    const notLead = await manager("teknoloji", s.a.hot, s.a.growth);
    expect(notLead.status).toBe(422);
    expect(notLead.body.code).toBe("room_lead_manager_not_lead");
    expect((await manager("teknoloji", s.a.hot, null)).status).toBe(200);
    expect(await managerOf(s.a.hot)).toBeNull();

    // A loop is refused by the agent checks.
    expect((await manager("teknoloji", s.a.hot, s.a.pm)).status).toBe(200);
    const loop = await manager("yonetim", s.a.pm, s.a.hot);
    expect(loop.status).toBe(422);

    expect((await manager("teknoloji", s.a.growth, s.a.hot)).status).toBe(404);
    expect((await manager("teknoloji", s.a.nodeops, s.a.be, app(s.actors.salih))).status).toBe(403);
    expect((await manager("teknoloji", s.a.nodeops, s.a.be, app(s.actors.berfu))).status).toBe(403);

    // The agent page follows the same rule, only when the manager changes.
    const local = app(s.actors.local);
    const viaAgent = await request(local).patch(`/api/agents/${s.a.nodeops}`).send({ reportsTo: s.a.growth });
    expect(viaAgent.status).toBe(422);
    expect(viaAgent.body.code).toBe("room_agent_manager_outside_room");
    expect((await request(local).patch(`/api/agents/${s.a.nodeops}`).send({ reportsTo: s.a.hot, title: "Node operator" })).status).toBe(200);
    expect((await request(local).patch(`/api/agents/${s.a.free2}`).send({ reportsTo: s.a.be })).status).toBe(200);
  });

  it("moves agents into the room's tree when an admin moves them between rooms", async () => {
    const s = await seed();
    const admin = app(s.actors.admin);
    const moved = await request(admin)
      .put(`/api/departments/${s.rooms.teknoloji}/agents`)
      .send({ agentIds: [s.a.hot, s.a.be, s.a.nodeops, s.a.growth] });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await managerOf(s.a.growth)).toBe(s.a.hot);

    // Taking BE out leaves NodeOps under the room's manager agent.
    const out = await request(admin).put(`/api/departments/${s.rooms.teknoloji}/agents`).send({ agentIds: [s.a.hot, s.a.nodeops, s.a.growth] });
    expect(out.status).toBe(200);
    expect(await managerOf(s.a.nodeops)).toBe(s.a.hot);
  });
});
