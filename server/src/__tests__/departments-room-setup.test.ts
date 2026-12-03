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
  departmentMembers,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  DECISION_CATEGORIES,
  DECISION_TIMING,
  companyRoleCanDecide,
  departmentKeyFromName,
  describeDecisionRouting,
  hasArchiveBlockers,
  type DepartmentSettingsResponse,
  type DepartmentsResponse,
  type OrganizationSetupPreview,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

describe("room setup helpers", () => {
  it("makes a room address from a Turkish name", () => {
    expect(departmentKeyFromName("Müşteri hizmetleri")).toBe("musteri-hizmetleri");
    expect(departmentKeyFromName("  İç Denetim & Güvenlik  ")).toBe("ic-denetim-guvenlik");
    expect(departmentKeyFromName("Çağrı Ölçümü")).toBe("cagri-olcumu");
    expect(departmentKeyFromName("???")).toBe("oda");
    const long = departmentKeyFromName("a".repeat(39) + " bb");
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith("-")).toBe(false);
  });

  it("says who decides each type: the room's deciders, the owners, or nobody yet", () => {
    const owners = [{ userId: "owner", name: "Mithat" }];
    const rows = describeDecisionRouting({
      categoryRooms: {
        technical: { id: "r1", key: "teknoloji", name: "Teknoloji", color: null, members: [
          { userId: "owner", name: "Mithat", role: "decider" },
          { userId: "owner", name: "Mithat", role: "decider" },
          { userId: "salih", name: "Salih", role: "member" },
        ] },
        marketing: { id: "r2", key: "pazarlama", name: "Pazarlama", color: null, members: [{ userId: "salih", name: "Salih", role: "member" }] },
      },
      owners,
    });
    expect(rows.map((row) => row.category)).toEqual([...DECISION_CATEGORIES]);
    expect(rows.find((row) => row.category === "technical")).toMatchObject({ decidedBy: "room", deciders: [{ userId: "owner" }] });
    expect(rows.find((row) => row.category === "marketing")).toMatchObject({ decidedBy: "owners", deciders: owners });
    // Fork (2026-12-03, one rule): a type no room holds goes to the owners.
    expect(rows.find((row) => row.category === "pricing")).toMatchObject({ decidedBy: "unrouted", department: null, deciders: owners });
  });

  it("leaves deciders who left the company or cannot decide out, so the owners decide", () => {
    const owners = [{ userId: "owner", name: "Mithat" }];
    const rows = describeDecisionRouting({
      categoryRooms: {
        marketing: { id: "r2", key: "pazarlama", name: "Pazarlama", color: null, members: [
          { userId: "salih", name: "Salih", role: "decider", skip: "cannot_decide" },
          { userId: "gone", name: "Ayrılan", role: "decider", skip: "left" },
        ] },
        technical: { id: "r1", key: "teknoloji", name: "Teknoloji", color: null, members: [
          { userId: "berfu", name: "Berfu", role: "decider", skip: null },
          { userId: "gone", name: "Ayrılan", role: "decider", skip: "left" },
        ] },
      },
      owners,
    });
    expect(rows.find((row) => row.category === "marketing")).toEqual({
      category: "marketing",
      department: { id: "r2", key: "pazarlama", name: "Pazarlama", color: null },
      deciders: owners,
      decidedBy: "owners",
      skippedDeciders: [
        { userId: "salih", name: "Salih", reason: "cannot_decide" },
        { userId: "gone", name: "Ayrılan", reason: "left" },
      ],
    });
    expect(rows.find((row) => row.category === "technical")).toMatchObject({
      decidedBy: "room",
      deciders: [{ userId: "berfu" }],
      skippedDeciders: [{ userId: "gone", reason: "left" }],
    });
    expect(rows.find((row) => row.category === "pricing")).not.toHaveProperty("skippedDeciders");
    expect(companyRoleCanDecide("viewer")).toBe(false);
    expect(companyRoleCanDecide("operator")).toBe(true);
    expect(companyRoleCanDecide(null)).toBe(true);
  });

  it("tells an empty room from one that still holds work", () => {
    const empty = { categories: [], agents: [], projects: [], roadmapItems: [], openTasks: 0, pendingDecisions: 0 };
    expect(hasArchiveBlockers(empty)).toBe(false);
    expect(hasArchiveBlockers({ ...empty, openTasks: 1 })).toBe(true);
    expect(hasArchiveBlockers({ ...empty, categories: ["technical"] })).toBe(true);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres room setup tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("Settings › Odalar: room setup routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const companyId = randomUUID();
  const emptyCompanyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = {
    mithat: `u-${randomUUID()}`,
    kero: `u-${randomUUID()}`,
    berfu: `u-${randomUUID()}`,
    salih: `u-${randomUUID()}`,
    outsider: `u-${randomUUID()}`,
  };
  const ids = {
    techLead: randomUUID(),
    marketingLead: randomUUID(),
    backend: randomUUID(),
    qa: randomUUID(),
    designer: randomUUID(),
    otherCompanyAgent: randomUUID(),
    appProject: randomUUID(),
    serverProject: randomUUID(),
    otherCompanyProject: randomUUID(),
  };
  const rooms: Record<string, string> = {};
  let otherCompanyRoomId = "";

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-room-setup-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyId, name: "Rooms", issuePrefix: `R${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`, requireBoardApprovalForNewAgents: false },
      { id: emptyCompanyId, name: "No rooms", issuePrefix: `E${emptyCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`, requireBoardApprovalForNewAgents: false },
      { id: otherCompanyId, name: "Other", issuePrefix: `O${otherCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`, requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.mithat, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.kero, status: "active", membershipRole: "admin" },
      { companyId, principalType: "user", principalId: users.berfu, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.salih, status: "active", membershipRole: "viewer" },
      { companyId: emptyCompanyId, principalType: "user", principalId: users.mithat, status: "active", membershipRole: "owner" },
      { companyId: otherCompanyId, principalType: "user", principalId: users.outsider, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: ids.techLead, companyId, name: "Uygulama Yöneticisi", role: "pm", status: "idle" },
      { id: ids.marketingLead, companyId, name: "Pazarlama Yöneticisi", role: "pm", status: "idle" },
      { id: ids.backend, companyId, name: "BackendEngineer", role: "engineer", status: "idle" },
      { id: ids.qa, companyId, name: "QA", role: "qa", status: "idle" },
      { id: ids.designer, companyId, name: "Video Prodüktörü", role: "designer", status: "idle" },
      { id: ids.otherCompanyAgent, companyId: otherCompanyId, name: "Başka ajan", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: ids.appProject, companyId, name: "Securezone iOS" },
      { id: ids.serverProject, companyId, name: "VPN Platform" },
      { id: ids.otherCompanyProject, companyId: otherCompanyId, name: "Başka ürün" },
    ]);
    const depts = departmentService(db);
    const list = await depts.applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.mithat, role: "decider" },
        { roomKey: "teknoloji", userId: users.mithat, role: "decider" },
        { roomKey: "kreatif", userId: users.kero, role: "decider" },
        { roomKey: "kreatif", userId: users.berfu, role: "member" },
      ],
      leads: [
        { roomKey: "teknoloji", agentId: ids.techLead },
        { roomKey: "pazarlama", agentId: ids.marketingLead },
      ],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    await depts.setAgents((await depts.getById(rooms.teknoloji!))!, [ids.techLead, ids.backend, ids.qa]);
    await depts.setProjects((await depts.getById(rooms.teknoloji!))!, [ids.appProject, ids.serverProject]);
    const other = await depts.create(otherCompanyId, { key: "teknoloji", name: "Başka şirketin odası" });
    otherCompanyRoomId = other.id;
  }, 60_000);

  afterAll(async () => {
    await db.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Record<string, unknown>) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use(errorHandler);
    return testApp;
  }

  const board = (userId: string, membershipRole = "owner", company = companyId) => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company],
    memberships: [{ companyId: company, status: "active", membershipRole }],
    isInstanceAdmin: false,
  });
  const owner = board(users.mithat);
  const admin = board(users.kero, "admin");
  const operator = board(users.berfu, "operator");
  const viewer = board(users.salih, "viewer");
  const agent = (agentId: string) => ({ type: "agent", source: "agent_key", companyId, agentId, runId: null });

  async function listAs(actor: Record<string, unknown> = owner, company = companyId): Promise<DepartmentsResponse> {
    const res = await request(app(actor)).get(`/api/companies/${company}/departments`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as DepartmentsResponse;
  }

  async function settingsAs(actor: Record<string, unknown> = owner, company = companyId): Promise<DepartmentSettingsResponse> {
    const res = await request(app(actor)).get(`/api/companies/${company}/departments/settings`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as DepartmentSettingsResponse;
  }

  async function activity(action: string, entityId?: string) {
    const rows = await db
      .select({ details: activityLog.details, entityId: activityLog.entityId, actorId: activityLog.actorId })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, action)));
    return rows.filter((row) => !entityId || row.entityId === entityId);
  }

  const room = (list: DepartmentsResponse, key: string) => list.departments.find((entry) => entry.key === key)!;

  it("previews the preset for a company without rooms, changing nothing", async () => {
    const res = await request(app(board(users.mithat, "owner", emptyCompanyId)))
      .get(`/api/companies/${emptyCompanyId}/departments/setup-preview`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const preview = res.body as OrganizationSetupPreview;
    expect(preview.preset).toBe("app_company");
    expect(preview.rooms.map((entry) => [entry.key, entry.state, entry.departmentId])).toEqual([
      ["yonetim", "new", null],
      ["teknoloji", "new", null],
      ["pazarlama", "new", null],
      ["kreatif", "new", null],
    ]);
    expect(preview.categoryMoves).toEqual([]);
    expect(preview.timing).toEqual(DECISION_TIMING);
    // Nobody is chosen yet, so the owners decide every type at first.
    expect(preview.routing.every((row) => row.decidedBy === "owners")).toBe(true);
    expect(preview.routing.find((row) => row.category === "pricing")?.department?.key).toBe("pazarlama");
    expect(preview.owners).toEqual([{ userId: users.mithat, name: "mithat" }]);

    // The preview created nothing: the company still behaves as upstream.
    expect((await listAs(board(users.mithat, "owner", emptyCompanyId), emptyCompanyId)).enabled).toBe(false);
    const settings = await settingsAs(board(users.mithat, "owner", emptyCompanyId), emptyCompanyId);
    expect(settings).toMatchObject({ enabled: false, canManage: true, archivedDepartments: [] });
    expect(settings.routing.every((row) => row.decidedBy === "unrouted")).toBe(true);

    const unknown = await request(app(board(users.mithat, "owner", emptyCompanyId)))
      .get(`/api/companies/${emptyCompanyId}/departments/setup-preview?preset=nope`);
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe("invalid_query");
    const asAgent = await request(app(agent(ids.backend))).get(`/api/companies/${companyId}/departments/setup-preview`);
    expect(asAgent.status).toBe(403);
    const otherCompany = await request(app(owner)).get(`/api/companies/${otherCompanyId}/departments/setup-preview`);
    expect(otherCompany.status).toBe(403);
  });

  it("previews kept rooms and moved types for a company that has rooms", async () => {
    const depts = departmentService(db);
    // Pricing sits with Kreatif for a moment: applying the preset would move it back to Pazarlama.
    await request(app(owner)).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: ["design", "creative", "pricing"] });
    const res = await request(app(viewer)).get(`/api/companies/${companyId}/departments/setup-preview?preset=app_company`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const preview = res.body as OrganizationSetupPreview;
    expect(preview.rooms.every((entry) => entry.state === "active")).toBe(true);
    expect(preview.categoryMoves).toEqual([
      { category: "pricing", from: { id: rooms.kreatif, key: "kreatif", name: "Kreatif stüdyo" }, toKey: "pazarlama" },
    ]);
    expect(preview.routing.find((row) => row.category === "technical")).toMatchObject({
      decidedBy: "room",
      deciders: [{ userId: users.mithat }],
    });
    await request(app(owner)).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: ["design", "creative"] });
    await request(app(owner)).put(`/api/departments/${rooms.pazarlama}/categories`).send({ categories: ["marketing", "pricing"] });
    expect((await depts.list(companyId)).categoryRoutes.pricing).toBe(rooms.pazarlama);
  });

  it("reads who decides each type, the owners and whether the viewer may change rooms", async () => {
    const settings = await settingsAs(owner);
    expect(settings.enabled).toBe(true);
    expect(settings.canManage).toBe(true);
    expect(settings.owners).toEqual([{ userId: users.mithat, name: "mithat" }]);
    expect(settings.timing).toEqual({ normal: { answerHours: 24, ownerHours: 48 }, urgent: { answerHours: 2, ownerHours: 4 } });
    expect(settings.routing.find((row) => row.category === "technical")).toMatchObject({
      department: { key: "teknoloji" },
      decidedBy: "room",
      deciders: [{ userId: users.mithat, name: "mithat" }],
    });
    // Pazarlama has nobody who decides: its types go to the owners.
    expect(settings.routing.find((row) => row.category === "marketing")).toMatchObject({
      department: { key: "pazarlama" },
      decidedBy: "owners",
      deciders: [{ userId: users.mithat }],
    });
    // The overview says what the router does for a question of that type.
    const depts = departmentService(db);
    for (const row of settings.routing) {
      const target = await depts.resolveRoutingTarget(companyId, { category: row.category });
      expect(row.department?.id ?? null, row.category).toBe(target.department?.id ?? null);
      expect(new Set(row.deciders.map((person) => person.userId)), row.category).toEqual(new Set(target.deciderUserIds));
    }

    expect((await settingsAs(admin)).canManage).toBe(true);
    expect((await settingsAs(operator)).canManage).toBe(false);
    expect((await settingsAs(viewer)).canManage).toBe(false);
    const asAgent = await request(app(agent(ids.backend))).get(`/api/companies/${companyId}/departments/settings`);
    expect(asAgent.status).toBe(403);
    const malformed = await request(app(owner)).get(`/api/companies/not-a-uuid/departments/settings`);
    expect(malformed.status).toBe(404);
  });

  it("creates a room with an address from its name, last in order, with its lead among its agents", async () => {
    const before = await listAs();
    const lastOrder = Math.max(...before.departments.map((entry) => entry.sortOrder));
    const created = await request(app(admin))
      .post(`/api/companies/${companyId}/departments`)
      .send({ name: "Müşteri hizmetleri", color: "#0f766e", leadAgentId: ids.designer });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ key: "musteri-hizmetleri", name: "Müşteri hizmetleri", color: "#0f766e" });
    expect(created.body.sortOrder).toBeGreaterThan(lastOrder);
    const after = await listAs();
    expect(after.departments.at(-1)?.id).toBe(created.body.id);
    expect(room(after, "musteri-hizmetleri").agents.map((entry) => entry.id)).toEqual([ids.designer]);
    const [log] = await activity("department.created", created.body.id);
    expect(log?.details).toMatchObject({ key: "musteri-hizmetleri", leadAgentId: ids.designer, color: "#0f766e" });

    const again = await request(app(owner)).post(`/api/companies/${companyId}/departments`).send({ name: "Müşteri Hizmetleri" });
    expect(again.status).toBe(201);
    expect(again.body.key).toBe("musteri-hizmetleri-2");

    const denied = await request(app(operator)).post(`/api/companies/${companyId}/departments`).send({ name: "Yeni oda" });
    expect(denied.status).toBe(403);
    const foreignLead = await request(app(owner))
      .post(`/api/companies/${companyId}/departments`)
      .send({ name: "Başka", leadAgentId: ids.otherCompanyAgent });
    expect(foreignLead.status).toBe(422);
    expect(foreignLead.body.code).toBe("agent_not_in_company");
    const leadsTechnology = await request(app(owner))
      .post(`/api/companies/${companyId}/departments`)
      .send({ name: "Başka", leadAgentId: ids.techLead });
    expect(leadsTechnology.status).toBe(409);
    expect(leadsTechnology.body.code).toBe("agent_leads_other_room");

    // Tidy up: the two rooms are empty except the designer; give it back and archive both.
    await request(app(owner)).patch(`/api/departments/${created.body.id}`).send({ leadAgentId: null });
    await request(app(owner)).put(`/api/departments/${created.body.id}/agents`).send({ agentIds: [] });
    for (const id of [created.body.id, again.body.id]) {
      const archived = await request(app(owner)).post(`/api/departments/${id}/archive`).send({});
      expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    }
  });

  it("keeps a lead in its room and refuses an agent that leads another room", async () => {
    const intoMarketing = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/agents`)
      .send({ agentIds: [ids.marketingLead, ids.techLead] });
    expect(intoMarketing.status).toBe(409);
    expect(intoMarketing.body).toMatchObject({
      code: "agent_leads_other_room",
      details: { params: { agentId: ids.techLead, agentName: "Uygulama Yöneticisi", departmentId: rooms.teknoloji, departmentName: "Teknoloji" } },
    });

    // Leaving the lead out keeps it in the room.
    const kept = await request(app(owner)).put(`/api/departments/${rooms.teknoloji}/agents`).send({ agentIds: [ids.backend] });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(kept.body.agents.map((entry: { id: string }) => entry.id).sort()).toEqual([ids.backend, ids.techLead].sort());
    const [keptLog] = (await activity("department.agents_set", rooms.teknoloji)).slice(-1);
    expect(keptLog?.details).toMatchObject({ leadKept: true, removed: [ids.qa], previousAgentIds: expect.arrayContaining([ids.qa]) });

    const leadOfTechnology = await request(app(owner)).patch(`/api/departments/${rooms.pazarlama}`).send({ leadAgentId: ids.techLead });
    expect(leadOfTechnology.status).toBe(409);
    expect(leadOfTechnology.body.code).toBe("agent_leads_other_room");

    // A new lead leaves its old room and works in this one.
    const moved = await request(app(owner)).patch(`/api/departments/${rooms.pazarlama}`).send({ leadAgentId: ids.backend });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const list = await listAs();
    expect(room(list, "pazarlama").leadAgent?.id).toBe(ids.backend);
    expect(room(list, "pazarlama").agents.map((entry) => entry.id).sort()).toEqual([ids.backend, ids.marketingLead].sort());
    expect(room(list, "teknoloji").agents.map((entry) => entry.id)).toEqual([ids.techLead]);
    const [movedLog] = (await activity("department.updated", rooms.pazarlama)).slice(-1);
    expect(movedLog?.details).toMatchObject({ leadAgentId: ids.backend, leadMovedFromDepartmentId: rooms.teknoloji });

    // Put things back.
    await request(app(owner)).patch(`/api/departments/${rooms.pazarlama}`).send({ leadAgentId: ids.marketingLead });
    const back = await request(app(owner))
      .put(`/api/departments/${rooms.teknoloji}/agents`)
      .send({ agentIds: [ids.techLead, ids.backend, ids.qa] });
    expect(back.status).toBe(200);
    expect(room(await listAs(), "pazarlama").agents.map((entry) => entry.id)).toEqual([ids.marketingLead]);
  });

  it("moves a decision type between rooms, each type in one room", async () => {
    const res = await request(app(owner))
      .put(`/api/departments/${rooms.kreatif}/categories`)
      .send({ categories: ["design", "creative", "pricing", "pricing"] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const list = res.body as DepartmentsResponse;
    expect(list.categoryRoutes.pricing).toBe(rooms.kreatif);
    expect(room(list, "pazarlama").categories).toEqual(["marketing"]);
    expect(room(list, "kreatif").categories.sort()).toEqual(["creative", "design", "pricing"]);
    const [log] = (await activity("department.categories_set", rooms.kreatif)).slice(-1);
    expect(log?.details).toMatchObject({
      added: ["pricing"],
      removed: [],
      moved: [{ category: "pricing", fromDepartmentId: rooms.pazarlama, fromName: "Pazarlama ve büyüme" }],
    });
    // Kreatif has a decider now deciding pricing too.
    expect((await settingsAs()).routing.find((row) => row.category === "pricing")).toMatchObject({
      decidedBy: "room",
      deciders: [{ userId: users.kero }],
    });

    // A type taken off a room has no room: the owners decide (Fork 2026-12-03: one rule, the type's room).
    const off = await request(app(owner)).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: ["design", "creative"] });
    expect(off.status).toBe(200);
    expect((off.body as DepartmentsResponse).categoryRoutes.pricing).toBeUndefined();
    expect((await settingsAs()).routing.find((row) => row.category === "pricing")).toMatchObject({ decidedBy: "unrouted", department: null });
    const unrouted = await departmentService(db).resolveRoutingTarget(companyId, { category: "pricing" });
    expect(unrouted.department).toBeNull();
    expect(unrouted.source).toBe("owners");
    expect(unrouted.deciderUserIds).toEqual([users.mithat]);

    const same = await request(app(owner)).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: ["creative", "design"] });
    expect(same.status).toBe(200);
    expect(await activity("department.categories_set", rooms.kreatif)).toHaveLength(4);
    await request(app(owner)).put(`/api/departments/${rooms.pazarlama}/categories`).send({ categories: ["marketing", "pricing"] });

    const invalid = await request(app(owner)).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: ["nonsense"] });
    expect(invalid.status).toBe(400);
    expect((await request(app(operator)).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: [] })).status).toBe(403);
    expect((await request(app(agent(ids.techLead))).put(`/api/departments/${rooms.kreatif}/categories`).send({ categories: [] })).status).toBe(403);
    const foreign = await request(app(owner)).put(`/api/departments/${otherCompanyRoomId}/categories`).send({ categories: [] });
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe("not_found");
    const missing = await request(app(owner)).put(`/api/departments/${randomUUID()}/categories`).send({ categories: [] });
    expect(missing.status).toBe(404);
  });

  it("orders the rooms, refusing a list that is out of date", async () => {
    const original = (await listAs()).departments.map((entry) => entry.id);
    const reversed = [...original].reverse();
    const res = await request(app(admin)).put(`/api/companies/${companyId}/departments/order`).send({ departmentIds: reversed });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as DepartmentsResponse).departments.map((entry) => entry.id)).toEqual(reversed);
    expect((await listAs()).departments.map((entry) => entry.sortOrder)).toEqual(reversed.map((_id, index) => index * 10));
    const logs = await activity("department.reordered", companyId);
    expect(logs).toHaveLength(1);
    expect(logs[0]?.details).toMatchObject({ departmentIds: reversed, previousDepartmentIds: original });

    // The same order again changes nothing and logs nothing.
    await request(app(admin)).put(`/api/companies/${companyId}/departments/order`).send({ departmentIds: reversed });
    expect(await activity("department.reordered", companyId)).toHaveLength(1);

    const duplicate = await request(app(owner))
      .put(`/api/companies/${companyId}/departments/order`)
      .send({ departmentIds: [reversed[0], reversed[0], ...reversed.slice(2)] });
    expect(duplicate.status).toBe(422);
    expect(duplicate.body.code).toBe("room_order_invalid");
    const stale = await request(app(owner))
      .put(`/api/companies/${companyId}/departments/order`)
      .send({ departmentIds: reversed.slice(1) });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "room_order_stale", details: { params: { missing: [reversed[0]], unknown: [] } } });
    const foreign = await request(app(owner))
      .put(`/api/companies/${companyId}/departments/order`)
      .send({ departmentIds: [...reversed, otherCompanyRoomId] });
    expect(foreign.status).toBe(409);
    expect((await request(app(operator)).put(`/api/companies/${companyId}/departments/order`).send({ departmentIds: original })).status).toBe(403);

    await request(app(owner)).put(`/api/companies/${companyId}/departments/order`).send({ departmentIds: original });
    expect((await listAs()).departments.map((entry) => entry.id)).toEqual(original);
  });

  it("archives an empty room, opens it again, and lists it while it is archived", async () => {
    const created = await request(app(owner)).post(`/api/companies/${companyId}/departments`).send({ name: "Deneme odası" });
    expect(created.status).toBe(201);
    const archived = await request(app(owner)).post(`/api/departments/${created.body.id}/archive`);
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(archived.body.department.archivedAt).toEqual(expect.any(String));
    expect(archived.body.releasedCategories).toEqual([]);
    expect((await listAs()).departments.some((entry) => entry.id === created.body.id)).toBe(false);
    expect((await settingsAs()).archivedDepartments.map((entry) => entry.id)).toContain(created.body.id);
    expect(await activity("department.archived", created.body.id)).toHaveLength(1);
    expect((await activity("department.archived", created.body.id))[0]?.details).toMatchObject({ forced: false });

    // Archiving again changes nothing.
    const again = await request(app(owner)).post(`/api/departments/${created.body.id}/archive`).send({});
    expect(again.status).toBe(200);
    expect(await activity("department.archived", created.body.id)).toHaveLength(1);

    const restored = await request(app(owner)).patch(`/api/departments/${created.body.id}`).send({ archived: false });
    expect(restored.status).toBe(200);
    expect(restored.body.archivedAt).toBeNull();
    expect((await listAs()).departments.some((entry) => entry.id === created.body.id)).toBe(true);

    expect((await request(app(operator)).post(`/api/departments/${created.body.id}/archive`)).status).toBe(403);
    const bad = await request(app(owner)).post(`/api/departments/${created.body.id}/archive`).send({ force: "yes" });
    expect(bad.status).toBe(400);
    const foreign = await request(app(owner)).post(`/api/departments/${otherCompanyRoomId}/archive`);
    expect(foreign.status).toBe(404);
    await request(app(owner)).patch(`/api/departments/${created.body.id}`).send({ archived: true });
  });

  it("refuses to archive a room that still holds work and says what is in it, unless forced", async () => {
    const created = await request(app(owner))
      .post(`/api/companies/${companyId}/departments`)
      .send({ name: "Dolu oda", leadAgentId: ids.designer });
    const id = created.body.id as string;
    const [product] = await db.insert(projects).values({ companyId, name: "Dolu ürün" }).returning();
    await request(app(owner)).put(`/api/departments/${id}/projects`).send({ projectIds: [product!.id] });
    await request(app(owner)).put(`/api/departments/${id}/categories`).send({ categories: ["strategy"] });
    const [task] = await db
      .insert(issues)
      .values({ companyId, projectId: product!.id, title: "Açık iş", status: "todo", priority: "medium", identifier: "RS-1" })
      .returning();
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({ companyId, issueId: task!.id, kind: "request_confirmation", status: "pending", payload: { version: 1, prompt: "?" } as never })
      .returning();
    await db.insert(decisionRoutes).values({
      companyId,
      subjectKind: "interaction",
      subjectId: interaction!.id,
      issueId: task!.id,
      departmentId: id,
      category: "strategy",
      deciderUserIds: [users.mithat],
    });

    const refused = await request(app(owner)).post(`/api/departments/${id}/archive`).send({});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("department_not_empty");
    expect(refused.body.details.blockers).toMatchObject({
      categories: ["strategy"],
      agents: [{ id: ids.designer, name: "Video Prodüktörü" }],
      projects: [{ id: product!.id, name: "Dolu ürün" }],
      roadmapItems: [],
      openTasks: 1,
      pendingDecisions: 1,
    });
    const viaPatch = await request(app(owner)).patch(`/api/departments/${id}`).send({ archived: true });
    expect(viaPatch.status).toBe(409);
    expect(viaPatch.body.code).toBe("department_not_empty");
    expect((await listAs()).departments.some((entry) => entry.id === id)).toBe(true);

    const forced = await request(app(owner)).post(`/api/departments/${id}/archive`).send({ force: true });
    expect(forced.status, JSON.stringify(forced.body)).toBe(200);
    expect(forced.body.releasedCategories).toEqual(["strategy"]);
    const [log] = await activity("department.archived", id);
    expect(log?.details).toMatchObject({ forced: true, releasedCategories: ["strategy"], blockers: { openTasks: 1, pendingDecisions: 1 } });
    // Its type has no room now; the question already asked keeps its deciders.
    expect((await settingsAs()).routing.find((row) => row.category === "strategy")?.decidedBy).toBe("unrouted");
    const [route] = await db.select().from(decisionRoutes).where(eq(decisionRoutes.subjectId, interaction!.id));
    expect(route?.deciderUserIds).toEqual([users.mithat]);

    // The designer leads another room while this one is archived; opening it again leaves it without a lead.
    const elsewhere = await request(app(owner)).patch(`/api/departments/${rooms.kreatif}`).send({ leadAgentId: ids.designer });
    expect(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(200);
    const reopened = await request(app(owner)).patch(`/api/departments/${id}`).send({ archived: false });
    expect(reopened.status).toBe(200);
    expect(reopened.body.leadAgentId).toBeNull();
    const [reopenLog] = (await activity("department.updated", id)).slice(-1);
    expect(reopenLog?.details).toMatchObject({ archived: false, leadCleared: true, previousLeadAgentId: ids.designer });

    // Tidy up: strategy back to Yönetim, the room archived again, Kreatif without the designer as lead.
    await request(app(owner)).put(`/api/departments/${rooms.yonetim}/categories`).send({
      categories: ["budget", "legal_privacy", "access_security", "strategy"],
    });
    await request(app(owner)).post(`/api/departments/${id}/archive`).send({ force: true });
    await request(app(owner)).patch(`/api/departments/${rooms.kreatif}`).send({ leadAgentId: null });
    expect((await listAs()).categoryRoutes.strategy).toBe(rooms.yonetim);
  });

  it("reopens a room with its lead only while the lead works nowhere else", async () => {
    // QA leads a short-lived room (it leaves Teknoloji for it), which is then archived.
    const created = await request(app(owner)).post(`/api/companies/${companyId}/departments`).send({ name: "Geçici oda", leadAgentId: ids.qa });
    const id = created.body.id as string;
    expect((await listAs()).departments.find((entry) => entry.id === id)?.agents.map((entry) => entry.id)).toEqual([ids.qa]);
    expect((await request(app(owner)).post(`/api/departments/${id}/archive`).send({ force: true })).status).toBe(200);

    // Reopened while QA still sits only in it: the lead stays.
    const kept = await request(app(owner)).patch(`/api/departments/${id}`).send({ archived: false });
    expect(kept.body.leadAgentId).toBe(ids.qa);
    expect((await request(app(owner)).post(`/api/departments/${id}/archive`).send({ force: true })).status).toBe(200);

    // QA goes back to work in Teknoloji meanwhile: reopening leaves the room without a lead.
    const back = await request(app(owner))
      .put(`/api/departments/${rooms.teknoloji}/agents`)
      .send({ agentIds: [ids.techLead, ids.backend, ids.qa] });
    expect(back.status).toBe(200);
    const reopened = await request(app(owner)).patch(`/api/departments/${id}`).send({ archived: false });
    expect(reopened.body.leadAgentId).toBeNull();
    const [log] = (await activity("department.updated", id)).slice(-1);
    expect(log?.details).toMatchObject({ leadCleared: true, previousLeadAgentId: ids.qa });
    expect(room(await listAs(), "teknoloji").agents.map((entry) => entry.id).sort()).toEqual([ids.backend, ids.qa, ids.techLead].sort());
    expect((await request(app(owner)).post(`/api/departments/${id}/archive`).send({})).status).toBe(200);
  });

  it("checks people, agents and products against the company", async () => {
    const outsider = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/members`)
      .send({ members: [{ userId: users.outsider, role: "decider" }] });
    expect(outsider.status).toBe(422);
    expect(outsider.body.code).toBe("member_not_active");

    const people = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/members`)
      .send({ members: [{ userId: users.berfu, role: "decider" }, { userId: users.salih, role: "member" }] });
    expect(people.status, JSON.stringify(people.body)).toBe(200);
    expect(people.body.members.map((member: { userId: string; role: string }) => [member.userId, member.role]).sort()).toEqual(
      [[users.berfu, "decider"], [users.salih, "member"]].sort(),
    );
    const [log] = (await activity("department.members_set", rooms.pazarlama)).slice(-1);
    expect(log?.details).toMatchObject({ previousMembers: [] });
    expect((await settingsAs()).routing.find((row) => row.category === "marketing")).toMatchObject({
      decidedBy: "room",
      deciders: [{ userId: users.berfu }],
    });
    await request(app(owner)).put(`/api/departments/${rooms.pazarlama}/members`).send({ members: [] });

    const foreignAgent = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/agents`)
      .send({ agentIds: [ids.otherCompanyAgent] });
    expect(foreignAgent.status).toBe(422);
    expect(foreignAgent.body.code).toBe("agent_not_in_company");
    const foreignProject = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/projects`)
      .send({ projectIds: [ids.otherCompanyProject] });
    expect(foreignProject.status).toBe(422);
    expect(foreignProject.body.code).toBe("project_not_in_company");

    // Moving a product records the room it left.
    const product = await request(app(owner)).put(`/api/departments/${rooms.pazarlama}/projects`).send({ projectIds: [ids.serverProject] });
    expect(product.status).toBe(200);
    const [projectLog] = (await activity("department.projects_set", rooms.pazarlama)).slice(-1);
    expect(projectLog?.details).toMatchObject({ added: [ids.serverProject], movedFrom: [{ id: ids.serverProject, departmentId: rooms.teknoloji }] });
    await request(app(owner)).put(`/api/departments/${rooms.teknoloji}/projects`).send({ projectIds: [ids.appProject, ids.serverProject] });
    expect(room(await listAs(), "pazarlama").projects).toEqual([]);
  });

  it("refuses a viewer as a decider and leaves deciders who cannot answer out of the routing", async () => {
    const depts = departmentService(db);
    const membersLogged = (await activity("department.members_set", rooms.pazarlama)).length;
    // A viewer answers nothing (every write is refused), so it cannot decide; as a member it is fine.
    const refused = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/members`)
      .send({ members: [{ userId: users.berfu, role: "decider" }, { userId: users.salih, role: "decider" }] });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      code: "decider_cannot_decide",
      details: { params: { userIds: [users.salih], names: ["salih"] } },
    });
    expect(room(await listAs(), "pazarlama").members).toEqual([]);
    const viaPreset = await request(app(owner))
      .post(`/api/companies/${companyId}/departments/setup`)
      .send({ preset: "app_company", people: [{ roomKey: "pazarlama", userId: users.salih, role: "decider" }] });
    expect(viaPreset.status).toBe(422);
    expect(viaPreset.body.code).toBe("decider_cannot_decide");
    expect(await activity("department.members_set", rooms.pazarlama)).toHaveLength(membersLogged);

    // Older data (or a role changed later) can still name a viewer as a decider: the router skips it,
    // so the owners decide, and the settings page says why.
    await db.insert(departmentMembers).values({ companyId, departmentId: rooms.pazarlama, userId: users.salih, role: "decider" });
    const viewerOnly = await depts.resolveRoutingTarget(companyId, { category: "marketing" });
    expect(viewerOnly.department?.id).toBe(rooms.pazarlama);
    expect(viewerOnly.deciderUserIds).toEqual([users.mithat]);
    let settings = await settingsAs(owner);
    expect(settings.routing.find((row) => row.category === "marketing")).toMatchObject({
      decidedBy: "owners",
      deciders: [{ userId: users.mithat }],
      skippedDeciders: [{ userId: users.salih, name: "salih", reason: "cannot_decide" }],
    });
    expect(settings.skippedRoomPeople).toContainEqual({
      departmentId: rooms.pazarlama,
      userId: users.salih,
      name: "salih",
      role: "decider",
      reason: "cannot_decide",
    });
    // Company roles go to the people who manage rooms only.
    expect(settings.memberRoles).toContainEqual({ userId: users.salih, membershipRole: "viewer" });
    expect(settings.memberRoles).toContainEqual({ userId: users.berfu, membershipRole: "operator" });
    expect((await settingsAs(operator)).memberRoles).toEqual([]);

    // A decider who left the company does not count either.
    const berfuDecides = await request(app(owner))
      .put(`/api/departments/${rooms.pazarlama}/members`)
      .send({ members: [{ userId: users.berfu, role: "decider" }] });
    expect(berfuDecides.status, JSON.stringify(berfuDecides.body)).toBe(200);
    expect((await depts.resolveRoutingTarget(companyId, { category: "marketing" })).deciderUserIds).toEqual([users.berfu]);
    const berfuMembership = and(eq(companyMemberships.companyId, companyId), eq(companyMemberships.principalId, users.berfu));
    await db.update(companyMemberships).set({ status: "archived" }).where(berfuMembership);
    try {
      expect((await depts.resolveRoutingTarget(companyId, { category: "marketing" })).deciderUserIds).toEqual([users.mithat]);
      settings = await settingsAs(owner);
      expect(settings.routing.find((row) => row.category === "pricing")).toMatchObject({
        decidedBy: "owners",
        skippedDeciders: [{ userId: users.berfu, reason: "left" }],
      });
      // Berfu was also a member of Kreatif: flagged there as gone, while Kero still decides it.
      expect(settings.skippedRoomPeople).toContainEqual(
        expect.objectContaining({ departmentId: rooms.kreatif, userId: users.berfu, role: "member", reason: "left" }),
      );
      expect(settings.routing.find((row) => row.category === "design")).toMatchObject({ decidedBy: "room", deciders: [{ userId: users.kero }] });
    } finally {
      await db.update(companyMemberships).set({ status: "active" }).where(berfuMembership);
    }
    await request(app(owner)).put(`/api/departments/${rooms.pazarlama}/members`).send({ members: [] });
    expect((await settingsAs(owner)).skippedRoomPeople).toEqual([]);
  });

  it("writes no activity entry for a request that changes nothing", async () => {
    const tech = room(await listAs(), "teknoloji");
    const counts = async () => ({
      members: (await activity("department.members_set", rooms.teknoloji)).length,
      agents: (await activity("department.agents_set", rooms.teknoloji)).length,
      projects: (await activity("department.projects_set", rooms.teknoloji)).length,
      updated: (await activity("department.updated", rooms.teknoloji)).length,
    });
    const before = await counts();
    const same = [
      await request(app(owner))
        .put(`/api/departments/${rooms.teknoloji}/members`)
        .send({ members: tech.members.map((member) => ({ userId: member.userId, role: member.role })) }),
      await request(app(owner)).put(`/api/departments/${rooms.teknoloji}/agents`).send({ agentIds: tech.agents.map((entry) => entry.id) }),
      // Leaving the lead out only keeps it: still the same agents.
      await request(app(owner))
        .put(`/api/departments/${rooms.teknoloji}/agents`)
        .send({ agentIds: tech.agents.map((entry) => entry.id).filter((id) => id !== tech.leadAgentId) }),
      await request(app(owner))
        .put(`/api/departments/${rooms.teknoloji}/projects`)
        .send({ projectIds: tech.projects.map((entry) => entry.id).reverse() }),
      await request(app(owner))
        .patch(`/api/departments/${rooms.teknoloji}`)
        .send({ name: tech.name, color: tech.color, leadAgentId: tech.leadAgentId, sortOrder: tech.sortOrder, archived: false }),
    ];
    for (const res of same) expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await counts()).toEqual(before);
    const after = room(await listAs(), "teknoloji");
    expect(after.agents.map((entry) => entry.id).sort()).toEqual(tech.agents.map((entry) => entry.id).sort());
    expect(after.members).toEqual(tech.members);

    // A real change is still logged.
    const described = await request(app(owner)).patch(`/api/departments/${rooms.teknoloji}`).send({ description: "Uygulamalar ve sunucular" });
    expect(described.status).toBe(200);
    expect((await counts()).updated).toBe(before.updated + 1);
    await request(app(owner)).patch(`/api/departments/${rooms.teknoloji}`).send({ description: tech.description });
    expect((await counts()).updated).toBe(before.updated + 2);
  });

  it("says what a room still holds before it is archived, to owners and admins only", async () => {
    const [campaign] = await db
      .insert(roadmapItems)
      .values({ companyId, kind: "campaign", title: "Kara Cuma", status: "preparing", departmentId: rooms.pazarlama })
      .returning();
    const [finished] = await db
      .insert(roadmapItems)
      .values({ companyId, kind: "campaign", title: "Eski kampanya", status: "finished", departmentId: rooms.pazarlama })
      .returning();
    try {
      const res = await request(app(admin)).get(`/api/departments/${rooms.pazarlama}/archive-blockers`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.categories.sort()).toEqual(["marketing", "pricing"]);
      expect(res.body.agents).toEqual([{ id: ids.marketingLead, name: "Pazarlama Yöneticisi" }]);
      // Only open releases and campaigns hold a room.
      expect(res.body.roadmapItems).toEqual([{ id: campaign!.id, kind: "campaign", title: "Kara Cuma" }]);
      expect(res.body.roadmapItems.some((item: { id: string }) => item.id === finished!.id)).toBe(false);
      expect(res.body).toHaveProperty("openTasks");
      expect(res.body).toHaveProperty("pendingDecisions");

      expect((await request(app(operator)).get(`/api/departments/${rooms.pazarlama}/archive-blockers`)).status).toBe(403);
      expect((await request(app(viewer)).get(`/api/departments/${rooms.pazarlama}/archive-blockers`)).status).toBe(403);
      expect((await request(app(agent(ids.marketingLead))).get(`/api/departments/${rooms.pazarlama}/archive-blockers`)).status).toBe(403);
      const foreign = await request(app(owner)).get(`/api/departments/${otherCompanyRoomId}/archive-blockers`);
      expect(foreign.status).toBe(404);
      expect(foreign.body.code).toBe("not_found");
      expect((await request(app(owner)).get(`/api/departments/${randomUUID()}/archive-blockers`)).status).toBe(404);
      expect((await request(app(owner)).get(`/api/departments/not-a-uuid/archive-blockers`)).status).toBe(404);
      // Reading changes nothing.
      expect((await listAs()).departments.some((entry) => entry.id === rooms.pazarlama)).toBe(true);
    } finally {
      await db.delete(roadmapItems).where(eq(roadmapItems.companyId, companyId));
    }
  });
});
