import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  approvals,
  assets,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  creativeItems,
  decisionRoutes,
  departmentStandingRules,
  designScreens,
  issueAttachments,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import type { CreativeItemDetail, DepartmentsResponse, RoadmapItemDetail } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import {
  activityLine,
  creativeService,
  departmentService,
  performanceService,
  roadmapLinkSummary,
  roadmapService,
} from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const card = {
  question: "Black Friday videosu (v2) yayınlansın mı?",
  what: "15 sn dikey video; TikTok ve Instagram.",
  why: "v1'deki iki not düzeltildi.",
  ifYes: "Cuma 19:00'da yayına girer.",
  ifNo: "Yayınlanmaz; notunla v3 gelir.",
};

describe("history lines of a creative piece", () => {
  const versions = { versionByInteraction: new Map([["interaction-2", 2]]) };
  it("reads only what a line shows from a log row", () => {
    expect(activityLine({ action: "creative_item.updated", details: { stage: "final", previousStage: "revision", notes: "x" } }, versions))
      .toEqual({ kind: "stage_changed", stage: "final", previousStage: "revision", versionNumber: null, outcome: null, roadmapItemId: null });
    expect(activityLine({ action: "creative_item.updated", details: { stage: "draft", previousStage: "draft" } }, versions)?.kind).toBe("updated");
    expect(activityLine({ action: "decision.answered", details: { interactionId: "interaction-2", outcome: "changes_requested" } }, versions))
      .toMatchObject({ kind: "decision_answered", versionNumber: 2, outcome: "changes_requested" });
    expect(activityLine({ action: "decision.answered", details: { interactionId: "other", outcome: "nonsense" } }, versions))
      .toMatchObject({ kind: "decision_answered", versionNumber: null, outcome: null });
    expect(activityLine({ action: "creative_item.version_added", details: { versionNumber: "3" } }, versions)?.versionNumber).toBeNull();
    expect(activityLine({ action: "issue.roadmap_item_set", details: { roadmapItemId: null } }, versions)).toBeNull();
    expect(activityLine({ action: "issue.comment_added", details: {} }, versions)).toBeNull();
  });

  it("uses the task's own answer of a version's card only when the hook did not record one", () => {
    const rejected = { action: "issue.thread_interaction_rejected", details: { interactionId: "interaction-2" } };
    expect(activityLine(rejected, versions)).toMatchObject({ kind: "decision_answered", versionNumber: 2, outcome: "rejected" });
    // The version's verdict tells a request for changes apart from a plain no.
    expect(
      activityLine(rejected, { ...versions, outcomeByInteraction: new Map([["interaction-2", "changes_requested" as const]]) }),
    ).toMatchObject({ outcome: "changes_requested" });
    expect(activityLine(rejected, { ...versions, answeredByHook: new Set(["interaction-2"]) })).toBeNull();
    // Another question on the task is not a version's decision.
    expect(activityLine({ action: "issue.thread_interaction_accepted", details: { interactionId: "other" } }, versions)).toBeNull();
  });
});

describe("roadmap line of a creative piece", () => {
  it("is the brief's goal, cut to the allowed length", () => {
    expect(roadmapLinkSummary({ goal: "  Denemeye çekmek  " })).toBe("Denemeye çekmek");
    expect(roadmapLinkSummary({ goal: "" })).toBeUndefined();
    expect(roadmapLinkSummary(null)).toBeUndefined();
    const long = roadmapLinkSummary({ goal: "x".repeat(600) })!;
    expect(long).toHaveLength(400);
    expect(long.endsWith("…")).toBe(true);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres rooms and creative tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("rooms, creative pieces and their routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const companyId = randomUUID();
  const users = {
    mithat: `u-${randomUUID()}`,
    berfu: `u-${randomUUID()}`,
    salih: `u-${randomUUID()}`,
    viewer: `u-${randomUUID()}`,
  };
  const techLeadId = randomUUID();
  const marketingLeadId = randomUUID();
  const designerId = randomUUID();
  const appProjectId = randomUUID();
  let technologyId = "";
  let marketingId = "";

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-rooms-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: "Rooms test",
      issuePrefix: `R${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.mithat, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.berfu, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.salih, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.viewer, status: "active", membershipRole: "viewer" },
    ]);
    await db.insert(agents).values([
      { id: techLeadId, companyId, name: "Uygulama Yöneticisi", role: "pm", status: "running" },
      { id: marketingLeadId, companyId, name: "Pazarlama Yöneticisi", role: "pm", status: "idle" },
      { id: designerId, companyId, name: "Video Prodüktörü", role: "designer", status: "idle" },
    ]);
    await db.insert(projects).values({ id: appProjectId, companyId, name: "Securezone iOS" });
    const list = await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "teknoloji", userId: users.mithat, role: "decider" },
        { roomKey: "kreatif", userId: users.berfu, role: "decider" },
        { roomKey: "kreatif", userId: users.salih, role: "member" },
      ],
      leads: [
        { roomKey: "teknoloji", agentId: techLeadId },
        { roomKey: "pazarlama", agentId: marketingLeadId },
      ],
    });
    technologyId = list.departments.find((room) => room.key === "teknoloji")!.id;
    marketingId = list.departments.find((room) => room.key === "pazarlama")!.id;
    await departmentService(db).setProjects((await departmentService(db).getById(technologyId))!, [appProjectId]);
  }, 30_000);

  beforeEach(() => {
    wakeup.mockClear();
  });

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

  const board = (userId: string, membershipRole = "owner") => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, status: "active", membershipRole }],
    isInstanceAdmin: false,
  });
  const agent = (agentId: string) => ({ type: "agent", source: "agent_key", companyId, agentId, runId: null });

  let issueSequence = 0;
  async function task(values: Partial<typeof issues.$inferInsert> = {}) {
    issueSequence += 1;
    const [row] = await db
      .insert(issues)
      .values({ companyId, title: `Task ${issueSequence}`, status: "todo", priority: "medium", identifier: `RC-${issueSequence}`, ...values })
      .returning();
    return row!;
  }

  /** A private task only its creator (Mithat) and the people and agents it names can read. */
  async function privateTask(values: Partial<typeof issues.$inferInsert> = {}) {
    const row = await task({ visibility: "private", createdByUserId: users.mithat, ...values });
    await db.update(issues).set({ privacyRootIssueId: row.id }).where(eq(issues.id, row.id));
    return row;
  }

  async function departmentsAs(actor: Record<string, unknown>): Promise<DepartmentsResponse> {
    const res = await request(app(actor)).get(`/api/companies/${companyId}/departments`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as DepartmentsResponse;
  }

  it("lists switched-off rules for people, switches them back on, and gives agents active rules only", async () => {
    const depts = departmentService(db);
    const technology = (await depts.getById(technologyId))!;
    const kept = await depts.createStandingRule(technology, "Sunucu güncellemeleri yalnız 02:00–05:00 arası yapılır.", users.mithat);
    const paused = await depts.createStandingRule(technology, "QA'den geçen küçük backend düzeltmeleri canlıya çıkar.", users.mithat);

    const off = await request(app(board(users.mithat)))
      .patch(`/api/department-standing-rules/${paused.id}`)
      .send({ archived: true });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect(off.body.archivedAt).toEqual(expect.any(String));

    const forPeople = (await departmentsAs(board(users.mithat))).departments.find((room) => room.id === technologyId)!;
    expect(forPeople.standingRules.map((rule) => rule.id)).toEqual([kept.id]);
    expect(forPeople.archivedStandingRules?.map((rule) => [rule.id, typeof rule.archivedAt])).toEqual([[paused.id, "string"]]);

    const forAgents = (await departmentsAs(agent(techLeadId))).departments.find((room) => room.id === technologyId)!;
    expect(forAgents.standingRules.map((rule) => rule.id)).toEqual([kept.id]);
    expect(forAgents.archivedStandingRules).toBeUndefined();

    // Switching off twice keeps the time it first went off.
    const firstOff = off.body.archivedAt as string;
    const again = await request(app(board(users.mithat))).patch(`/api/department-standing-rules/${paused.id}`).send({ archived: true });
    expect(again.body.archivedAt).toBe(firstOff);

    const on = await request(app(board(users.mithat))).patch(`/api/department-standing-rules/${paused.id}`).send({ archived: false });
    expect(on.status).toBe(200);
    expect(on.body.archivedAt).toBeNull();
    const after = (await departmentsAs(agent(techLeadId))).departments.find((room) => room.id === technologyId)!;
    expect(after.standingRules.map((rule) => rule.id).sort()).toEqual([kept.id, paused.id].sort());

    const audit = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "department.standing_rule_updated")));
    const switched = audit.map((row) => (row.details as Record<string, unknown>).switchedOn);
    expect(switched.filter((value) => value === false)).toHaveLength(2);
    expect(switched.filter((value) => value === true)).toHaveLength(1);

    // Someone outside the room's deciders cannot switch it.
    const denied = await request(app(board(users.salih, "operator")))
      .patch(`/api/department-standing-rules/${paused.id}`)
      .send({ archived: true });
    expect(denied.status).toBe(403);
    await db.delete(departmentStandingRules).where(eq(departmentStandingRules.companyId, companyId));
  });

  it("counts company totals once per task, and a room's done tasks as the totals split them", async () => {
    // Teknoloji's product, done by Pazarlama's lead: counted once, in the room of the agent who did it.
    await task({ projectId: appProjectId, assigneeAgentId: marketingLeadId, status: "done", completedAt: new Date() });
    await task({ projectId: appProjectId, status: "in_progress" });
    await task({ status: "done", completedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) });
    // A chat with an agent is not work.
    await task({
      assigneeAgentId: marketingLeadId,
      conversationAgentId: marketingLeadId,
      conversationUserId: users.berfu,
      conversationState: "active",
      status: "in_progress",
    });
    const response = await departmentsAs(board(users.mithat));
    const room = (key: string) => response.departments.find((department) => department.key === key)!;
    // The room cards and the Building's "by room" split show the same number.
    expect(room("teknoloji").stats.doneToday).toBe(0);
    expect(room("pazarlama").stats.doneToday).toBe(1);
    // The single-room summary counts the same way.
    expect((await departmentService(db).summary(technologyId))?.stats.doneToday).toBe(0);
    expect((await departmentService(db).summary(marketingId))?.stats.doneToday).toBe(1);
    expect(room("pazarlama").stats.openTasks).toBe(0);
    expect(response.totals).toMatchObject({ doneLast24h: 1, openTasks: 1, runningAgents: 1 });
    // The split by room counts the shared task once, in the room of the agent who did it.
    expect(response.totals?.doneLast24hByDepartment).toEqual({ [marketingId]: 1 });

    const companyWithoutRooms = randomUUID();
    await db.insert(companies).values({ id: companyWithoutRooms, name: "No rooms", issuePrefix: "NOR", requireBoardApprovalForNewAgents: false });
    const plain = await departmentService(db).list(companyWithoutRooms);
    expect(plain).toMatchObject({ enabled: false, departments: [] });
    expect(plain.totals).toBeUndefined();
  });

  it("answers 404 not_found for malformed and unknown ids, and 400 for a malformed id filter", async () => {
    const unknown = randomUUID();
    const calls: Array<[method: "get" | "patch" | "put" | "post", path: string, body?: Record<string, unknown>]> = [
      ["patch", "/departments/:id", {}],
      ["get", "/departments/:id/open-work"],
      ["put", "/departments/:id/members", { members: [] }],
      ["put", "/departments/:id/agents", { agentIds: [] }],
      ["put", "/departments/:id/projects", { projectIds: [] }],
      ["post", "/departments/:id/standing-rules", { body: "Kural" }],
      ["patch", "/department-standing-rules/:id", { archived: true }],
      ["get", "/roadmap-items/:id"],
      ["patch", "/roadmap-items/:id", {}],
      ["get", "/creative-items/:id"],
      ["patch", "/creative-items/:id", {}],
      ["post", "/creative-items/:id/versions", {}],
      ["patch", "/creative-versions/:id", {}],
      ["post", "/creative-items/:id/comments", { body: "Yorum" }],
      ["get", "/projects/:id/design-screens"],
      ["patch", "/design-screens/:id", {}],
      ["get", "/issues/:id/roadmap-items"],
      ["put", "/issues/:id/roadmap-item", { kind: "campaign", roadmapItemId: null }],
      ["get", "/issues/:id/decision-outcomes"],
      ["get", "/companies/:id/departments"],
      ["get", "/companies/:id/creative-items"],
    ];
    for (const [method, path, body] of calls) {
      for (const id of ["not-a-uuid", "1' or '1'='1", unknown]) {
        const url = `/api${path.replace(":id", encodeURIComponent(id))}`;
        const req = request(app({ type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true }))[method](url);
        const res = body ? await req.send(body) : await req;
        if (path.startsWith("/companies/") && id === unknown) continue;
        expect(res.status, `${method.toUpperCase()} ${url}: ${JSON.stringify(res.body)}`).toBe(404);
        expect(res.body.code, `${method.toUpperCase()} ${url}`).toBe("not_found");
      }
    }
    const filter = await request(app(board(users.mithat))).get(`/api/companies/${companyId}/creative-items?sourceItemId=nope`);
    expect(filter.status).toBe(400);
    expect(filter.body.code).toBe("invalid_id");
    // A row of another company looks the same as a missing one.
    const otherCompany = randomUUID();
    const foreign = await request(app({ type: "agent", source: "agent_key", companyId: otherCompany, agentId: randomUUID(), runId: null }))
      .patch(`/api/departments/${technologyId}`)
      .send({});
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe("not_found");
  });

  it("wakes the task's agent when a person comments on a piece, the way a task comment does", async () => {
    const work = await task({ title: "Black Friday dikey video", assigneeAgentId: designerId, status: "in_progress" });
    const item = await creativeService(db).create(companyId, { issueId: work.id, brief: { goal: "Denemeye çekmek" } });

    const res = await request(app(board(users.berfu, "operator")))
      .post(`/api/creative-items/${item.id}/comments`)
      .send({ body: "Logo daha erken görünsün", mediaTimeSec: 3 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);

    const [taskComment] = await db.select().from(issueComments).where(eq(issueComments.issueId, work.id));
    expect(taskComment!.body).toBe("Kreatif sohbeti (3. saniye): Logo daha erken görünsün");
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(designerId, {
      source: "automation",
      triggerDetail: "system",
      reason: "issue_commented",
      payload: { issueId: work.id, commentId: taskComment!.id, mutation: "comment" },
      requestedByActorType: "user",
      requestedByActorId: users.berfu,
      contextSnapshot: {
        issueId: work.id,
        taskId: work.id,
        commentId: taskComment!.id,
        wakeCommentId: taskComment!.id,
        source: "issue.comment",
        wakeReason: "issue_commented",
      },
    });

    // The copy is in the task's own log, like a comment written on the task.
    const commentLog = await db
      .select({ details: activityLog.details, actorId: activityLog.actorId })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, work.id), eq(activityLog.action, "issue.comment_added")));
    expect(commentLog).toEqual([
      {
        actorId: users.berfu,
        details: expect.objectContaining({
          commentId: taskComment!.id,
          bodySnippet: "Kreatif sohbeti (3. saniye): Logo daha erken görünsün",
          identifier: work.identifier,
          source: "creative_item",
          creativeItemId: item.id,
        }),
      },
    ]);

    // The agent's own note on the piece stays out of the task and wakes nobody.
    wakeup.mockClear();
    const own = await request(app(agent(designerId))).post(`/api/creative-items/${item.id}/comments`).send({ body: "v2 hazır" });
    expect(own.status).toBe(201);
    expect(wakeup).not.toHaveBeenCalled();

    // A closed task wakes nobody, and neither does a task nobody works on.
    await db.update(issues).set({ status: "done", completedAt: new Date() }).where(eq(issues.id, work.id));
    await request(app(board(users.berfu, "operator"))).post(`/api/creative-items/${item.id}/comments`).send({ body: "Bir not" }).expect(201);
    const unassigned = await task({ title: "Görsel seti" });
    const loose = await creativeService(db).create(companyId, { issueId: unassigned.id });
    await request(app(board(users.berfu, "operator"))).post(`/api/creative-items/${loose.id}/comments`).send({ body: "Bir not" }).expect(201);
    expect(wakeup).not.toHaveBeenCalled();
  });

  it("puts a new piece's task into its campaign with the brief's goal, and moves it with the source", async () => {
    const roadmap = roadmapService(db);
    const campaign = await roadmap.create(companyId, { kind: "campaign", title: "Black Friday 2026" }, { userId: users.berfu, agentId: null });
    const release = await roadmap.create(companyId, { kind: "release", title: "5.0.9", projectId: appProjectId }, { userId: users.mithat, agentId: null });
    const work = await task({ title: "Mağaza önizleme videosu" });

    const res = await request(app(board(users.berfu, "operator")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: work.id, sourceItemId: campaign.id, requestedByDepartmentId: marketingId, brief: { goal: "Hiç almamışları denemeye çekmek" } });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const detail = await roadmap.detail(campaign.id);
    expect(detail?.issues).toEqual([expect.objectContaining({ id: work.id, summary: "Hiç almamışları denemeye çekmek" })]);
    const linkAudit = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, work.id), eq(activityLog.action, "issue.roadmap_item_set")));
    expect(linkAudit[0]?.details).toMatchObject({ roadmapItemId: campaign.id, source: "creative_item" });

    const moved = await request(app(board(users.berfu, "operator")))
      .patch(`/api/creative-items/${res.body.id}`)
      .send({ sourceItemId: release.id });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await roadmap.detail(campaign.id))?.issues).toEqual([]);
    expect((await roadmap.detail(release.id))?.issues.map((issue) => issue.id)).toEqual([work.id]);
    // The task's log records the move too, as when the piece was made.
    const moveAudit = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, work.id), eq(activityLog.action, "issue.roadmap_item_set")));
    expect(moveAudit.map((row) => row.details)).toContainEqual(
      expect.objectContaining({ roadmapItemId: release.id, previousRoadmapItemId: campaign.id, source: "creative_item" }),
    );

    // An archived plan takes no new work: nothing is left half made.
    const archived = await roadmap.create(companyId, { kind: "campaign", title: "Eski kampanya" }, { userId: users.berfu, agentId: null });
    await roadmap.update(archived, { archived: true });
    const other = await task({ title: "Eski görsel" });
    const refused = await request(app(board(users.berfu, "operator")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: other.id, sourceItemId: archived.id });
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe("source_archived");
    expect(await db.select().from(creativeItems).where(eq(creativeItems.issueId, other.id))).toEqual([]);
    expect(await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.issueId, other.id))).toEqual([]);

    // Nor does one that is over (released, finished, stopped or cancelled), on create or on a move.
    const shipped = await roadmap.create(companyId, { kind: "release", title: "5.0.7", projectId: appProjectId }, { userId: users.mithat, agentId: null });
    await db.update(roadmapItems).set({ status: "released" }).where(eq(roadmapItems.id, shipped.id));
    const late = await request(app(board(users.berfu, "operator")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: other.id, sourceItemId: shipped.id });
    expect(late.status).toBe(422);
    expect(late.body.code).toBe("source_closed");
    expect(await db.select().from(creativeItems).where(eq(creativeItems.issueId, other.id))).toEqual([]);
    const lateMove = await request(app(board(users.berfu, "operator")))
      .patch(`/api/creative-items/${res.body.id}`)
      .send({ sourceItemId: shipped.id });
    expect(lateMove.status).toBe(422);
    expect((await roadmap.detail(release.id))?.issues.map((issue) => issue.id)).toEqual([work.id]);
  });

  it("gives each version its decision card and the board the newest version's state", async () => {
    const creative = creativeService(db);
    const work = await task({ title: "Black Friday dikey video", assigneeAgentId: designerId, status: "in_progress" });
    const item = await creative.create(companyId, { issueId: work.id, brief: { goal: "Denemeye çekmek" } });
    const [asset] = await db
      .insert(assets)
      .values({ companyId, provider: "local", objectKey: `k-${randomUUID()}`, contentType: "video/mp4", byteSize: 10, sha256: "x" })
      .returning();
    const [attachment] = await db.insert(issueAttachments).values({ companyId, issueId: work.id, assetId: asset!.id }).returning();
    const question = async (status: string, result: Record<string, unknown> | null) => {
      const [row] = await db
        .insert(issueThreadInteractions)
        .values({
          companyId,
          issueId: work.id,
          kind: "request_confirmation",
          status,
          result: result as never,
          payload: { version: 1, prompt: "v yayınlansın mı?", acceptLabel: "Yayınla", rejectLabel: "İptal" } as never,
          requestedResolverPolicy: "human_only",
          effectiveResolverPolicy: "human_only",
          resolvedByUserId: status === "pending" ? null : users.berfu,
        })
        .returning();
      return row!;
    };
    // Both cards are open when their versions are made; v1's is answered "change it" afterwards.
    const first = await question("pending", null);
    const second = await question("pending", null);
    await db.insert(decisionRoutes).values([
      { companyId, subjectKind: "interaction", subjectId: first.id, issueId: work.id, category: "creative", deciderUserIds: [users.berfu], outcome: "changes_requested" },
      {
        companyId,
        subjectKind: "interaction",
        subjectId: second.id,
        issueId: work.id,
        category: "creative",
        card,
        urgency: "urgent",
        deciderUserIds: [users.berfu],
      },
    ]);
    await creative.addVersion(item, { note: "İlk kesim", decisionInteractionId: first.id }, { userId: null, agentId: designerId });
    await creative.addVersion(item, { attachmentId: attachment!.id, decisionInteractionId: second.id }, { userId: users.salih, agentId: null });
    await db
      .update(issueThreadInteractions)
      .set({
        status: "rejected",
        resolvedByUserId: users.berfu,
        result: { version: 1, outcome: "rejected", reason: "Logo erken görünsün" } as never,
      })
      .where(eq(issueThreadInteractions.id, first.id));
    await performanceService(db).record(companyId, {
      subjectKind: "creative_item",
      subjectId: item.id,
      metrics: [{ metricKey: "trial_to_paid", label: "Deneme → ücretli", value: 8, target: 12 }],
    }, { userId: null, agentId: marketingLeadId });

    const res = await request(app(board(users.berfu, "operator"))).get(`/api/creative-items/${item.id}`);
    expect(res.status).toBe(200);
    const detail = res.body as CreativeItemDetail;
    const [v2, v1] = detail.versions;
    expect(v1).toMatchObject({ versionNumber: 1, verdict: "changes_requested", decidedByName: "berfu", decisionNote: "Logo erken görünsün" });
    expect(v2).toMatchObject({ versionNumber: 2, verdict: "pending", createdByUserName: "salih" });
    expect(v2!.decision).toMatchObject({
      interactionId: second.id,
      kind: "request_confirmation",
      question: card.question,
      card: expect.objectContaining({ what: card.what, ifNo: card.ifNo }),
      acceptLabel: "Yayınla",
      rejectLabel: "İptal",
      urgency: "urgent",
      deciders: [{ userId: users.berfu, name: "berfu" }],
      isMine: true,
    });
    const salihView = (await request(app(board(users.salih, "operator"))).get(`/api/creative-items/${item.id}`)).body as CreativeItemDetail;
    expect(salihView.versions[0]!.decision?.isMine).toBe(false);

    const list = await creative.list(companyId);
    const summary = list.items.find((entry) => entry.id === item.id)!;
    expect(summary).toMatchObject({
      latestVersion: 2,
      latestVersionVerdict: "pending",
      latestVersionDecisionPending: true,
      latestVersionDecisionInteractionId: second.id,
      latestVersionPreview: { attachmentId: attachment!.id, contentType: "video/mp4", url: `/api/attachments/${attachment!.id}/content` },
      performanceVerdict: "below_target",
    });

    // A plain "no" from before the outcome column (NULL) still reads as rejected.
    await db.update(issueThreadInteractions).set({ status: "rejected", result: { version: 1, outcome: "rejected" } as never }).where(eq(issueThreadInteractions.id, second.id));
    const after = (await creative.list(companyId)).items.find((entry) => entry.id === item.id)!;
    expect(after).toMatchObject({ latestVersionVerdict: "rejected", latestVersionDecisionPending: false });
  });

  it("leaves pieces closed long ago out of the board's list on request, and counts them", async () => {
    const creative = creativeService(db);
    const fresh = await creative.create(companyId, { issueId: (await task({ title: "Yeni görsel" })).id, stage: "finished" });
    const old = await creative.create(companyId, { issueId: (await task({ title: "Geçen yaz videosu" })).id, stage: "finished" });
    const open = await creative.create(companyId, { issueId: (await task({ title: "Açık iş" })).id, stage: "draft" });
    const longAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    await db.update(creativeItems).set({ updatedAt: longAgo }).where(eq(creativeItems.id, old.id));
    // An open piece never leaves the board, however old its last change.
    await db.update(creativeItems).set({ updatedAt: longAgo }).where(eq(creativeItems.id, open.id));

    const recent = await request(app(board(users.berfu, "operator"))).get(`/api/companies/${companyId}/creative-items?closedWithinDays=30`);
    expect(recent.status, JSON.stringify(recent.body)).toBe(200);
    const recentIds = (recent.body.items as Array<{ id: string }>).map((entry) => entry.id);
    expect(recentIds).toEqual(expect.arrayContaining([fresh.id, open.id]));
    expect(recentIds).not.toContain(old.id);
    expect(recent.body.hiddenClosedCount).toBe(1);

    const all = await request(app(board(users.berfu, "operator"))).get(`/api/companies/${companyId}/creative-items`);
    expect((all.body.items as Array<{ id: string }>).map((entry) => entry.id)).toContain(old.id);
    expect(all.body.hiddenClosedCount).toBeUndefined();

    for (const bad of ["0", "-1", "abc", "99999", "1.5"]) {
      const res = await request(app(board(users.berfu, "operator"))).get(`/api/companies/${companyId}/creative-items?closedWithinDays=${bad}`);
      expect(res.status, bad).toBe(400);
      expect(res.body.code).toBe("invalid_query");
    }
  });

  it("gives a design proposal the screens it changes, and the piece a plain history", async () => {
    const creative = creativeService(db);
    const work = await task({ title: "Kampanya ekranı önerisi", projectId: appProjectId, assigneeAgentId: designerId, status: "in_progress" });
    const campaign = await roadmapService(db).create(companyId, { kind: "campaign", title: "Kış kampanyası" }, { userId: users.berfu, agentId: null });
    const created = await request(app(board(users.berfu, "operator")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: work.id, kind: "design", sourceItemId: campaign.id, brief: { goal: "Fiyat satırı okunsun" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const itemId = created.body.id as string;
    const [screen] = await db
      .insert(designScreens)
      .values({
        companyId,
        projectId: appProjectId,
        area: "Satın alma",
        name: "Kampanya ekranı",
        status: "changing",
        currentAttachmentId: randomUUID(),
        currentVersionLabel: "5.0.8",
        lastProposalItemId: itemId,
        sourceUrl: "https://design.example.test/kampanya",
      })
      .returning();
    // Screens are written by people and the product's designer only (design revisions); this agent is neither.
    const agentWrite = await request(app(agent(designerId))).patch(`/api/design-screens/${screen!.id}`).send({ notes: "x" });
    expect(agentWrite.status).toBe(403);
    expect(agentWrite.body.code).toBe("design_screen_write_denied");
    // A screen this proposal does not change, and an archived one, stay out.
    await db.insert(designScreens).values([
      { companyId, projectId: appProjectId, area: "Ana ekran", name: "Ana ekran", status: "live" },
      { companyId, projectId: appProjectId, area: "Satın alma", name: "Eski ekran", status: "retired", lastProposalItemId: itemId, archivedAt: new Date() },
    ]);

    await request(app(agent(designerId))).post(`/api/creative-items/${itemId}/versions`).send({ note: "v1" }).expect(201);
    await request(app(board(users.salih, "operator")))
      .post(`/api/creative-items/${itemId}/comments`)
      .send({ body: "Gizli olmayan bir not", pinX: 0.5, pinY: 0.5 })
      .expect(201);
    await request(app(board(users.berfu, "operator"))).patch(`/api/creative-items/${itemId}`).send({ stage: "draft" }).expect(200);

    const detail = (await request(app(board(users.berfu, "operator"))).get(`/api/creative-items/${itemId}`)).body as CreativeItemDetail;
    expect(detail.designScreens.map((entry) => entry.id)).toEqual([screen!.id]);
    expect(detail.designScreens[0]).toMatchObject({
      name: "Kampanya ekranı",
      current: { url: `/api/attachments/${screen!.currentAttachmentId}/content`, versionLabel: "5.0.8" },
      lastProposal: { id: itemId, issueId: work.id, title: "Kampanya ekranı önerisi" },
    });

    // Newest first; the piece and its campaign link were written by the same request.
    const kinds = detail.activity.map((entry) => entry.kind);
    expect(kinds.slice(0, 3)).toEqual(["stage_changed", "commented", "version_added"]);
    expect(kinds.slice(3).sort()).toEqual(["created", "linked"]);
    expect(detail.activity[0]).toMatchObject({ actor: { kind: "user", name: "berfu" }, stage: "draft", previousStage: "brief" });
    expect(detail.activity[1]).toMatchObject({ actor: { kind: "user", name: "salih" } });
    expect(detail.activity[2]).toMatchObject({ actor: { kind: "agent", name: "Video Prodüktörü" }, versionNumber: 1 });
    expect(detail.activity.find((entry) => entry.kind === "linked")).toMatchObject({
      actor: { kind: "user", name: "berfu" },
      roadmapItem: { id: campaign.id, kind: "campaign", title: "Kış kampanyası" },
    });
    // Only the fields a line shows: no comment text, no raw log details.
    expect(JSON.stringify(detail.activity)).not.toContain("Gizli olmayan bir not");
    expect(Object.keys(detail.activity[0]!).sort()).toEqual(
      ["actor", "createdAt", "id", "kind", "outcome", "previousStage", "roadmapItem", "stage", "versionNumber"],
    );

    // A creative piece (not a design) changes no screen.
    const plain = await creative.create(companyId, { issueId: (await task({ title: "Video" })).id });
    expect((await creative.detail(plain.id))?.designScreens).toEqual([]);
  });

  it("returns switched-off rules with the setup result too", async () => {
    const depts = departmentService(db);
    const rule = await depts.createStandingRule((await depts.getById(technologyId))!, "Kapalı kural", users.mithat);
    await depts.updateStandingRule(rule, { archived: true });
    const res = await request(app(board(users.mithat)))
      .post(`/api/companies/${companyId}/departments/setup`)
      .send({ preset: "app_company" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const room = (res.body as DepartmentsResponse).departments.find((entry) => entry.id === technologyId)!;
    expect(room.archivedStandingRules?.map((entry) => entry.id)).toContain(rule.id);
    expect(room.standingRules.map((entry) => entry.id)).not.toContain(rule.id);
    await db.delete(departmentStandingRules).where(eq(departmentStandingRules.companyId, companyId));
  });

  it("lists a room's open tasks by priority, each task once, with the first few", async () => {
    const depts = departmentService(db);
    const room = await depts.create(companyId, { key: "deneme-oda", name: "Deneme odası" });
    const [product] = await db.insert(projects).values({ companyId, name: "Deneme ürünü" }).returning();
    const [roomAgent] = await db.insert(agents).values({ companyId, name: "Oda ajanı", role: "engineer", status: "idle" }).returning();
    await depts.setProjects(room, [product!.id]);
    await depts.setAgents(room, [roomAgent!.id]);
    const critical = await task({ title: "Acil iş", projectId: product!.id, priority: "critical" });
    await task({ title: "Ajanın işi", assigneeAgentId: roomAgent!.id, priority: "high", status: "in_progress" });
    // In the room's product and with its agent: counted once.
    await task({ title: "İkisi birden", projectId: product!.id, assigneeAgentId: roomAgent!.id, priority: "high" });
    await task({ title: "Biten iş", projectId: product!.id, status: "done", completedAt: new Date() });
    await task({
      title: "Sohbet",
      assigneeAgentId: roomAgent!.id,
      conversationAgentId: roomAgent!.id,
      conversationUserId: users.berfu,
      conversationState: "active",
      priority: "critical",
    });
    await task({ title: "Başka oda", priority: "low" });

    const res = await request(app(agent(roomAgent!.id))).get(`/api/departments/${room.id}/open-work`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      departmentId: room.id,
      total: 3,
      byPriority: { critical: 1, high: 2, medium: 0, low: 0 },
    });
    expect(res.body.top[0]).toMatchObject({ id: critical.id, title: "Acil iş", priority: "critical" });
    expect(res.body.top.map((entry: { title: string }) => entry.title).sort()).toEqual(["Acil iş", "Ajanın işi", "İkisi birden"].sort());
    expect(res.body.top.find((entry: { title: string }) => entry.title === "Ajanın işi").assigneeAgentName).toBe("Oda ajanı");

    // A room with no products and no agents has no open work.
    const empty = await depts.create(companyId, { key: "bos-oda", name: "Boş oda" });
    expect((await request(app(board(users.mithat))).get(`/api/departments/${empty.id}/open-work`)).body).toMatchObject({
      total: 0,
      top: [],
    });
    await depts.update(room.id, { archived: true });
    await depts.update(empty.id, { archived: true });
  });

  it("keeps private tasks out of a room's open work, the creative board and design proposals", async () => {
    const depts = departmentService(db);
    const creative = creativeService(db);
    const room = await depts.create(companyId, { key: "gizli-oda", name: "Gizli oda" });
    const [product] = await db.insert(projects).values({ companyId, name: "Gizli ürün" }).returning();
    const [roomAgent] = await db.insert(agents).values({ companyId, name: "Gizli oda ajanı", role: "engineer", status: "idle" }).returning();
    await depts.setProjects(room, [product!.id]);
    await depts.setAgents(room, [roomAgent!.id]);
    const open = await task({ title: "Açık iş", projectId: product!.id, priority: "medium" });
    const secret = await privateTask({ title: "Gizli kampanya ekranı", projectId: product!.id, priority: "critical" });
    const openPiece = await creative.create(companyId, { issueId: open.id, kind: "design", projectId: product!.id });
    const secretPiece = await creative.create(companyId, { issueId: secret.id, kind: "design", projectId: product!.id });

    const openWorkTitles = async (actor: Record<string, unknown>) => {
      const res = await request(app(actor)).get(`/api/departments/${room.id}/open-work`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return { total: res.body.total as number, titles: (res.body.top as Array<{ title: string }>).map((entry) => entry.title) };
    };
    // Someone the private task does not name sees neither its title nor its count; its creator does.
    expect(await openWorkTitles(board(users.berfu, "operator"))).toEqual({ total: 1, titles: ["Açık iş"] });
    expect(await openWorkTitles(agent(roomAgent!.id))).toEqual({ total: 1, titles: ["Açık iş"] });
    expect(await openWorkTitles(board(users.mithat))).toEqual({ total: 2, titles: ["Gizli kampanya ekranı", "Açık iş"] });

    const boardIds = async (actor: Record<string, unknown>) =>
      ((await request(app(actor)).get(`/api/companies/${companyId}/creative-items`)).body.items as Array<{ id: string }>).map(
        (entry) => entry.id,
      );
    expect(await boardIds(board(users.berfu, "operator"))).toContain(openPiece.id);
    expect(await boardIds(board(users.berfu, "operator"))).not.toContain(secretPiece.id);
    expect(await boardIds(agent(roomAgent!.id))).not.toContain(secretPiece.id);
    expect(await boardIds(board(users.mithat))).toContain(secretPiece.id);

    // The piece itself answers like a missing one, for reads and writes alike.
    for (const [method, path, body] of [
      ["get", `/api/creative-items/${secretPiece.id}`, undefined],
      ["patch", `/api/creative-items/${secretPiece.id}`, { notes: "x" }],
      ["post", `/api/creative-items/${secretPiece.id}/comments`, { body: "Bir not" }],
      ["post", `/api/creative-items/${secretPiece.id}/versions`, { note: "v1" }],
    ] as const) {
      const req = request(app(board(users.berfu, "operator")))[method](path);
      const res = body ? await req.send(body) : await req;
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.body.code).toBe("not_found");
    }
    expect((await request(app(agent(roomAgent!.id))).get(`/api/creative-items/${secretPiece.id}`)).status).toBe(404);
    expect((await request(app(board(users.mithat))).get(`/api/creative-items/${secretPiece.id}`)).status).toBe(200);
    // Nor can the private task be made into a piece by someone it does not name.
    const other = await privateTask({ title: "Başka gizli iş" });
    const made = await request(app(board(users.berfu, "operator")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: other.id });
    expect(made.status).toBe(422);

    const proposals = async (actor: Record<string, unknown>) => {
      const res = await request(app(actor)).get(`/api/projects/${product!.id}/design-screens`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body.proposals as Array<{ id: string }>).map((entry) => entry.id);
    };
    expect(await proposals(board(users.berfu, "operator"))).toEqual([openPiece.id]);
    expect((await proposals(board(users.mithat))).sort()).toEqual([openPiece.id, secretPiece.id].sort());

    await db.update(creativeItems).set({ stage: "cancelled" }).where(eq(creativeItems.id, secretPiece.id));
    await db.update(creativeItems).set({ stage: "cancelled" }).where(eq(creativeItems.id, openPiece.id));
    await depts.update(room.id, { archived: true });
  });

  it("keeps private and hidden tasks, and their decision cards, out of a release's detail", async () => {
    const roadmap = roadmapService(db);
    const release = await roadmap.create(
      companyId,
      { kind: "release", title: "Securezone 9.1", label: "9.1", projectId: appProjectId },
      { userId: users.mithat, agentId: null },
    );
    const open = await task({ title: "Açık sürüm işi", projectId: appProjectId });
    const secret = await privateTask({ title: "Gizli sürüm işi", projectId: appProjectId });
    const hidden = await task({ title: "Gizlenmiş sistem işi", projectId: appProjectId, hiddenAt: new Date() });
    for (const issue of [open, secret, hidden]) {
      await roadmap.setIssueItem(issue, "release", release.id, `Sürümdeki özeti: ${issue.title}`);
    }
    // An open board question on the readable task and on the private one.
    for (const issue of [open, secret]) {
      await db.insert(issueThreadInteractions).values({
        companyId,
        issueId: issue.id,
        kind: "request_confirmation",
        status: "pending",
        payload: { version: 1, prompt: `${issue.title} sürüme girsin mi?` } as never,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
      });
    }
    const detailAs = async (actor: Record<string, unknown>): Promise<RoadmapItemDetail> => {
      const res = await request(app(actor)).get(`/api/roadmap-items/${release.id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body as RoadmapItemDetail;
    };

    // An agent and a member the private task does not name see neither it nor its card; they see it is there.
    for (const actor of [agent(techLeadId), board(users.berfu, "operator")]) {
      const detail = await detailAs(actor);
      expect(detail.issues.map((issue) => issue.title)).toEqual(["Açık sürüm işi"]);
      expect(detail.hiddenIssueCount).toBe(1);
      expect(detail.decisions.map((decision) => decision.issue?.id)).toEqual([open.id]);
      expect(JSON.stringify(detail)).not.toContain("Gizli sürüm işi");
      expect(JSON.stringify(detail)).not.toContain("Gizlenmiş sistem işi");
    }
    // Its creator sees both; the hidden task is left out for everyone and is not counted as private.
    const forCreator = await detailAs(board(users.mithat));
    expect(forCreator.issues.map((issue) => issue.title).sort()).toEqual(["Açık sürüm işi", "Gizli sürüm işi"]);
    expect(forCreator.hiddenIssueCount).toBe(0);
    expect(forCreator.decisions.map((decision) => decision.issue?.id).sort()).toEqual([open.id, secret.id].sort());

    // The private task's own line in the release is not readable through the task either.
    expect((await request(app(agent(techLeadId))).get(`/api/issues/${secret.id}/roadmap-items`)).status).toBe(404);
    const own = await request(app(board(users.mithat))).get(`/api/issues/${secret.id}/roadmap-items`);
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject([{ id: release.id, summary: "Sürümdeki özeti: Gizli sürüm işi" }]);
    await db
      .update(issueThreadInteractions)
      .set({ status: "cancelled" })
      .where(inArray(issueThreadInteractions.issueId, [open.id, secret.id]));
  });

  it("lets only those who may change the task change a piece, and only deciders or its agent move it on from final", async () => {
    const creative = creativeService(db);
    const work = await task({ title: "Kış dikey videosu", assigneeAgentId: designerId, status: "in_progress" });
    const piece = await creative.create(companyId, { issueId: work.id, stage: "draft" });

    // A viewer may look but not change.
    expect((await request(app(board(users.viewer, "viewer"))).get(`/api/creative-items/${piece.id}`)).status).toBe(200);
    const viewerPatch = await request(app(board(users.viewer, "viewer"))).patch(`/api/creative-items/${piece.id}`).send({ notes: "x" });
    expect(viewerPatch.status).toBe(403);
    // An agent the task rules do not let change tasks (here: a policy it cannot use) is refused like on the task.
    const [restricted] = await db
      .insert(agents)
      .values({ companyId, name: "Kısıtlı ajan", role: "designer", status: "idle", permissions: { trustPreset: "nonsense" } as never })
      .returning();
    const restrictedPatch = await request(app(agent(restricted!.id))).patch(`/api/creative-items/${piece.id}`).send({ notes: "x" });
    expect([403, 404]).toContain(restrictedPatch.status);
    expect((await creative.getRow(piece.id))?.notes ?? null).toBeNull();
    const viewerMake = await request(app(board(users.viewer, "viewer")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: (await task({ title: "Görsel" })).id });
    expect(viewerMake.status).toBe(403);
    const viewerNote = await request(app(board(users.viewer, "viewer")))
      .post(`/api/creative-items/${piece.id}/comments`)
      .send({ body: "Bir not" });
    expect(viewerNote.status).toBe(403);

    const stage = (actor: Record<string, unknown>, value: string) =>
      request(app(actor)).patch(`/api/creative-items/${piece.id}`).send({ stage: value });
    // Before final anyone who may change the task moves it.
    expect((await stage(board(users.salih, "operator"), "revision")).status).toBe(200);
    // From final on: not a room member who does not decide, not another agent.
    const member = await stage(board(users.salih, "operator"), "final");
    expect(member.status).toBe(403);
    expect(member.body.code).toBe("creative_stage_deciders_only");
    expect((await stage(agent(marketingLeadId), "final")).status).toBe(403);
    const byVersion = await request(app(agent(marketingLeadId))).post(`/api/creative-items/${piece.id}/versions`).send({ stage: "final" });
    expect(byVersion.status).toBe(403);
    // The piece's decider, the agent doing the task and a company owner do.
    expect((await stage(board(users.berfu, "operator"), "final")).status).toBe(200);
    expect((await stage(agent(designerId), "live")).status).toBe(200);
    expect((await stage(board(users.mithat), "measuring")).status).toBe(200);
    // Keeping the stage it has needs no decider.
    expect((await request(app(board(users.salih, "operator"))).patch(`/api/creative-items/${piece.id}`).send({ stage: "measuring", notes: "Not" })).status).toBe(200);
    // Making a piece straight into a decided stage follows the same rule.
    const early = await request(app(board(users.salih, "operator")))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: (await task({ title: "Hazır video" })).id, stage: "live" });
    expect(early.status).toBe(403);
  });

  it("lets the agent doing the task move a piece to final only after a person approved its newest version", async () => {
    const creative = creativeService(db);
    const work = await task({ title: "Bahar ikonu", assigneeAgentId: designerId, status: "in_progress" });
    const piece = await creative.create(companyId, { issueId: work.id, kind: "design", stage: "draft" });
    const card = async () => {
      const [row] = await db
        .insert(issueThreadInteractions)
        .values({
          companyId,
          issueId: work.id,
          kind: "request_confirmation",
          status: "pending",
          payload: { version: 1, prompt: "Bu ikon kullanılsın mı?" } as never,
          requestedResolverPolicy: "human_only",
          effectiveResolverPolicy: "human_only",
        })
        .returning();
      return row!;
    };
    const answer = (id: string, status: "accepted" | "rejected") =>
      db
        .update(issueThreadInteractions)
        .set({ status, resolvedByUserId: users.berfu, result: { version: 1, outcome: status } as never })
        .where(eq(issueThreadInteractions.id, id));
    const toStage = (value: string) =>
      request(app(agent(designerId))).patch(`/api/creative-items/${piece.id}`).send({ stage: value });
    const expectNeedsApproval = (res: request.Response) => {
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.code).toBe("creative_stage_needs_approval");
    };

    // No version yet, then a version still waiting for its card: the agent cannot call it approved.
    expectNeedsApproval(await toStage("final"));
    const first = await card();
    const v1 = await request(app(agent(designerId))).post(`/api/creative-items/${piece.id}/versions`).send({ decisionInteractionId: first.id });
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expectNeedsApproval(await toStage("final"));
    expectNeedsApproval(await toStage("live"));
    // A rejected version is no approval either.
    await answer(first.id, "rejected");
    expectNeedsApproval(await toStage("final"));
    // A new version sent together with the move has not been approved by anyone.
    const second = await card();
    expectNeedsApproval(
      await request(app(agent(designerId)))
        .post(`/api/creative-items/${piece.id}/versions`)
        .send({ decisionInteractionId: second.id, stage: "final" }),
    );
    const v2 = await request(app(agent(designerId))).post(`/api/creative-items/${piece.id}/versions`).send({ decisionInteractionId: second.id });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    // The refused moves left the piece where it was.
    expect((await creative.getRow(piece.id))?.stage).toBe("draft");

    // Once a person approved the newest version, the agent carries the piece on.
    await answer(second.id, "accepted");
    expect((await toStage("final")).status).toBe(200);
    expect((await toStage("live")).status).toBe(200);
    expect((await creative.getRow(piece.id))?.stage).toBe("live");

    // Nor can the agent make a piece straight into an approved stage.
    const made = await request(app(agent(designerId)))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: (await task({ title: "Hazır ikon", assigneeAgentId: designerId })).id, stage: "final" });
    expectNeedsApproval(made);
    // Closing a piece claims no approval, so the agent may still do it; but a closed piece is not
    // an approved one, so taking it on to an approved stage needs a person's yes again.
    const unused = await creative.create(companyId, { issueId: (await task({ title: "Eski ikon", assigneeAgentId: designerId })).id, stage: "draft" });
    const closeUnused = (value: string) =>
      request(app(agent(designerId))).patch(`/api/creative-items/${unused.id}`).send({ stage: value });
    expect((await closeUnused("cancelled")).status).toBe(200);
    expectNeedsApproval(await closeUnused("live"));
    await db.update(creativeItems).set({ stage: "cancelled" }).where(eq(creativeItems.id, piece.id));
  });

  it("takes as a version's decision only an open question for people that no other version uses", async () => {
    const creative = creativeService(db);
    const work = await task({ title: "Mağaza görseli", assigneeAgentId: designerId, status: "in_progress" });
    const piece = await creative.create(companyId, { issueId: work.id });
    const question = async (values: Partial<typeof issueThreadInteractions.$inferInsert> = {}) => {
      const [row] = await db
        .insert(issueThreadInteractions)
        .values({
          companyId,
          issueId: work.id,
          kind: "request_confirmation",
          status: "pending",
          payload: { version: 1, prompt: "Yayınlansın mı?" } as never,
          requestedResolverPolicy: "human_only",
          effectiveResolverPolicy: "human_only",
          ...values,
        })
        .returning();
      return row!;
    };
    const version = (decisionInteractionId: string) =>
      request(app(agent(designerId))).post(`/api/creative-items/${piece.id}/versions`).send({ decisionInteractionId });

    const answered = await question({ status: "accepted", resolvedByUserId: users.berfu, result: { version: 1, outcome: "accepted" } as never });
    const stale = await version(answered.id);
    expect(stale.status).toBe(422);
    expect(stale.body.code).toBe("decision_already_answered");
    const forAgent = await question({ addresseeAgentId: marketingLeadId });
    const toAgent = await version(forAgent.id);
    expect(toAgent.status).toBe(422);
    expect(toAgent.body.code).toBe("decision_not_for_people");

    const open = await question();
    const v1 = await version(open.id);
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    const reused = await version(open.id);
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("decision_in_use");
    // Saving a version with the card it already has is fine, even once the card is answered.
    await db.update(issueThreadInteractions).set({ status: "rejected", resolvedByUserId: users.berfu }).where(eq(issueThreadInteractions.id, open.id));
    const same = await request(app(agent(designerId))).patch(`/api/creative-versions/${v1.body.id}`).send({ decisionInteractionId: open.id, note: "v1" });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    // Another version cannot take an answered card over.
    const v2 = await request(app(agent(designerId))).post(`/api/creative-items/${piece.id}/versions`).send({ note: "v2" });
    const takeOver = await request(app(agent(designerId))).patch(`/api/creative-versions/${v2.body.id}`).send({ decisionInteractionId: open.id });
    expect(takeOver.status).toBe(422);
  });

  it("tells agents how a task's routed decisions ended", async () => {
    const work = await task({ title: "Kampanya kararları", assigneeAgentId: designerId, status: "in_progress" });
    const question = async (status: string, result: Record<string, unknown> | null) => {
      const [row] = await db
        .insert(issueThreadInteractions)
        .values({
          companyId,
          issueId: work.id,
          kind: "request_confirmation",
          status,
          result: result as never,
          payload: { version: 1, prompt: "?" } as never,
          requestedResolverPolicy: "human_only",
          effectiveResolverPolicy: "human_only",
        })
        .returning();
      return row!;
    };
    const change = await question("rejected", { version: 1, outcome: "rejected", reason: "Fiyat satırı büyüsün" });
    const plainNo = await question("rejected", { version: 1, outcome: "rejected" });
    const open = await question("pending", null);
    const [revision] = await db
      .insert(approvals)
      .values({ companyId, type: "request_board_approval", status: "revision_requested", payload: { title: "Bütçe" } })
      .returning();
    const base = { companyId, issueId: work.id, category: "creative", deciderUserIds: [users.berfu] };
    await db.insert(decisionRoutes).values([
      { ...base, subjectKind: "interaction", subjectId: change.id, departmentId: null, outcome: "changes_requested", createdAt: new Date(Date.now() - 4000) },
      // An old row from before the outcome column: read from the question itself.
      { ...base, subjectKind: "interaction", subjectId: plainNo.id, createdAt: new Date(Date.now() - 3000) },
      { ...base, subjectKind: "interaction", subjectId: open.id, createdAt: new Date(Date.now() - 2000) },
      { ...base, subjectKind: "approval", subjectId: revision!.id, category: "budget", createdAt: new Date(Date.now() - 1000) },
    ]);

    const res = await request(app(agent(designerId))).get(`/api/issues/${work.identifier}/decision-outcomes`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.issueId).toBe(work.id);
    expect(
      (res.body.decisions as Array<{ subjectId: string; outcome: string | null; subjectKind: string }>).map((entry) => [
        entry.subjectKind,
        entry.subjectId,
        entry.outcome,
      ]),
    ).toEqual([
      ["approval", revision!.id, "changes_requested"],
      ["interaction", open.id, null],
      ["interaction", plainNo.id, "rejected"],
      ["interaction", change.id, "changes_requested"],
    ]);

    // A task the caller may not read has no decisions for them.
    const secret = await privateTask({ title: "Gizli karar" });
    expect((await request(app(agent(designerId))).get(`/api/issues/${secret.id}/decision-outcomes`)).status).toBe(404);
    expect((await request(app(board(users.mithat))).get(`/api/issues/${secret.id}/decision-outcomes`)).status).toBe(200);
  });
});
