import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// One wake double for every route: the departments routes take it as their heartbeat, and the issue routes
// and the approval hook build theirs from heartbeatService, which is wrapped here.
const wakeup = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => null));
vi.mock("../services/heartbeat.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/heartbeat.js")>();
  return {
    ...actual,
    heartbeatService: (...args: Parameters<typeof actual.heartbeatService>) => ({
      ...actual.heartbeatService(...args),
      wakeup,
    }),
  };
});

import {
  activityLog,
  agents,
  assets,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  creativeComments,
  creativeItems,
  creativeVersions,
  decisionRoutes,
  designScreens,
  heartbeatRuns,
  issueAccessGrants,
  issueAttachments,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import type {
  CreativeItemDetail,
  DesignScreenCommentResult,
  DesignScreenDetail,
  DesignScreensResponse,
  IssueCreativeItem,
  ProjectDesignRoles,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import {
  buildTaskClosingLine,
  buildTaskExecutionPolicy,
  buildTaskTexts,
  departmentService,
  designRolesService,
  pieceCommentCopy,
  revisionLabel,
  roadmapService,
  versionCardMedia,
} from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const card = {
  question: "Yeni ana ekran tasarımı onaylansın mı?",
  what: "Bağlan düğmesi büyüdü, sunucu listesi kısaldı.",
  why: "Kullanıcılar düğmeyi geç buluyordu.",
  ifYes: "Tasarım yapım için uygulamacıya gider.",
  ifNo: "Notunla yeni bir revizyon gelir.",
};

describe("design revision texts and rules", () => {
  it("copies a piece comment with neutral words and where it points", () => {
    expect(pieceCommentCopy({ kind: "design", body: "Düğme mavi olsun", versionLabel: "v2", pinX: 0.4, pinY: 0.6 }))
      .toBe("Tasarım sohbeti (v2; görselde %40 / %60): Düğme mavi olsun");
    expect(pieceCommentCopy({ kind: "creative", body: "Logo erken gelsin", mediaTimeSec: 12 }))
      .toBe("Kreatif sohbeti (12. saniye): Logo erken gelsin");
    expect(pieceCommentCopy({ kind: "design", body: "Soru" })).toBe("Tasarım sohbeti: Soru");
  });

  it("labels a revision by its proposal and version", () => {
    expect(revisionLabel(1, 2)).toBe("Öneri 1 · v2");
  });

  it("puts the version's picture first in its card, at most six", () => {
    const others = Array.from({ length: 7 }, () => ({ attachmentId: randomUUID() }));
    const media = versionCardMedia("a-1", [{ attachmentId: "a-1", caption: "aynı" }, ...others]);
    expect(media[0]).toEqual({ attachmentId: "a-1" });
    expect(media).toHaveLength(6);
  });

  it("gives the build task a review stage for the designer and an approval stage for the coordinator", () => {
    const policy = buildTaskExecutionPolicy({ builderAgentId: "b", designerAgentId: randomUUID(), coordinatorAgentId: randomUUID() });
    expect(policy?.stages.map((stage) => stage.type)).toEqual(["review", "approval"]);
    expect(policy?.stages.every((stage) => stage.id && stage.participants[0]?.type === "agent")).toBe(true);
    // The builder never reviews or approves its own work; nobody left means no stages.
    const designer = randomUUID();
    expect(buildTaskExecutionPolicy({ builderAgentId: designer, designerAgentId: designer, coordinatorAgentId: null })).toBeNull();
    expect(buildTaskClosingLine("Tasarımcı", "PM")).toBe(
      "İş bitince görevi in_review yap; önce Tasarımcı tasarıma uygunluğu kontrol eder, sonra PM yayından önce onaylar.",
    );
    expect(buildTaskClosingLine(null, null)).toBe("İş bitince görevi done yap.");
  });

  it("writes the build task from the approved revision, the people's lines and the links", () => {
    const texts = buildTaskTexts({
      productName: "Securezone iOS",
      screen: { id: "s-1", name: "Ana ekran", projectId: "p-1" },
      proposalTitle: "x",
      version: { versionNumber: 2, attachmentId: "a-2", note: "Düğme büyüdü" },
      chatLines: [{ name: "Berfu", body: `${"ç".repeat(400)}` }],
      designSiteUrl: "https://design.example.test",
      designerName: "Tasarımcı",
      coordinatorName: "PM",
    });
    expect(texts.title).toBe("Securezone iOS · Ana ekran: onaylanan tasarımı uygula");
    expect(texts.description).toContain("Onaylanan revizyon: v2");
    expect(texts.description).toContain("Görsel: /api/attachments/a-2/content");
    expect(texts.description).toContain("Ekran: /designs/p-1?screen=s-1");
    expect(texts.description).toContain("Tasarım sitesi: https://design.example.test");
    const line = texts.description.split("\n").find((entry) => entry.startsWith("- Berfu: "))!;
    expect(line.length).toBeLessThanOrEqual("- Berfu: ".length + 300);
    expect(texts.description.trim().endsWith("sonra PM yayından önce onaylar.")).toBe(true);
    expect(buildTaskTexts({ ...{
      productName: null, screen: null, proposalTitle: "Kampanya ekranı", version: { versionNumber: 1, attachmentId: null, note: null },
      chatLines: [], designSiteUrl: null, designerName: null, coordinatorName: null,
    } }).title).toBe("Kampanya ekranı: onaylanan tasarımı uygula");
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres design revision tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("design revisions: screen chat, revisions, approval (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const deleteObject = vi.fn(async () => undefined);

  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = {
    mithat: `u-${randomUUID()}`,
    berfu: `u-${randomUUID()}`,
    salih: `u-${randomUUID()}`,
  };
  const pmId = randomUUID();
  const designerId = randomUUID();
  const builderId = randomUUID();
  const otherAgentId = randomUUID();
  const lowTrustId = randomUUID();
  const terminatedId = randomUUID();
  const foreignAgentId = randomUUID();
  const designerRunId = randomUUID();
  let releaseId = "";

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-design-revisions-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      {
        id: companyId,
        name: "Design test",
        issuePrefix: `G${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
        requireBoardApprovalForNewAgents: false,
      },
      {
        id: otherCompanyId,
        name: "Other",
        issuePrefix: `O${otherCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
        requireBoardApprovalForNewAgents: false,
      },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.mithat, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.berfu, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.salih, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values([
      { id: pmId, companyId, name: "Project Manager", role: "pm", status: "idle" },
      { id: designerId, companyId, name: "SecurezoneDesigner", role: "designer", status: "idle" },
      { id: builderId, companyId, name: "SecurezoneiOS", role: "engineer", status: "idle" },
      { id: otherAgentId, companyId, name: "BackendEngineer", role: "engineer", status: "idle" },
      {
        id: lowTrustId,
        companyId,
        name: "İnceleme ajanı",
        role: "engineer",
        status: "idle",
        permissions: {
          trustPreset: "low_trust_review",
          authorizationPolicy: { trustBoundary: { mode: "low_trust_review", companyId, projectIds: [] } },
        } as never,
      },
      { id: terminatedId, companyId, name: "Eski ajan", role: "engineer", status: "terminated" },
      { id: foreignAgentId, companyId: otherCompanyId, name: "Başka şirket", role: "engineer", status: "idle" },
    ]);
    await db.insert(heartbeatRuns).values({ id: designerRunId, companyId, agentId: designerId, status: "succeeded", contextSnapshot: {} });
    const list = await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "teknoloji", userId: users.mithat, role: "decider" },
        { roomKey: "kreatif", userId: users.berfu, role: "decider" },
        { roomKey: "kreatif", userId: users.salih, role: "member" },
      ],
      leads: [{ roomKey: "teknoloji", agentId: pmId }],
    });
    const technology = list.departments.find((room) => room.key === "teknoloji")!;
    const product = await newProduct("Securezone iOS");
    await departmentService(db).setProjects((await departmentService(db).getById(technology.id))!, [product]);
    mainProjectId = product;
    // The low-trust agent may read the main product, so its refusals come from the company-wide read boundary.
    await db
      .update(agents)
      .set({
        permissions: {
          trustPreset: "low_trust_review",
          authorizationPolicy: { trustBoundary: { mode: "low_trust_review", companyId, projectIds: [product] } },
        } as never,
      })
      .where(eq(agents.id, lowTrustId));
    await designRolesService(db).set(
      { id: product, companyId },
      { designerAgentId: designerId, builderAgentId: builderId, decisionCategory: "design", designSiteUrl: null },
      users.mithat,
    );
    const release = await roadmapService(db).create(
      companyId,
      { kind: "release", title: "5.0.9", projectId: product },
      { userId: users.mithat, agentId: null },
    );
    releaseId = release.id;
  }, 60_000);

  let mainProjectId = "";

  beforeEach(() => {
    wakeup.mockClear();
  });

  afterAll(async () => {
    await db.$client.end();
    await tempDb?.cleanup();
  });

  /** The app as app.ts mounts it: the departments routes get the app's heartbeat (`departmentsWakeup`). */
  function appWith(actor: Record<string, unknown>, departmentsWakeup: typeof wakeup) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup: departmentsWakeup } as never }));
    testApp.use("/api", issueRoutes(db, { deleteObject } as never, {}));
    testApp.use(errorHandler);
    return testApp;
  }

  function app(actor: Record<string, unknown>) {
    return appWith(actor, wakeup);
  }

  const board = (userId: string, membershipRole = "owner") => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, status: "active", membershipRole }],
    isInstanceAdmin: false,
  });
  const agent = (agentId: string, runId: string | null = null) => ({ type: "agent", source: "agent_key", companyId, agentId, runId });
  const owner = () => board(users.mithat);
  const berfu = () => board(users.berfu, "operator");

  async function newProduct(name: string): Promise<string> {
    const [row] = await db.insert(projects).values({ companyId, name }).returning();
    return row!.id;
  }

  async function setRoles(projectId: string, roles: { designer?: string | null; builder?: string | null; category?: string }) {
    const res = await request(app(owner()))
      .put(`/api/projects/${projectId}/design-roles`)
      .send({
        designerAgentId: roles.designer ?? null,
        builderAgentId: roles.builder ?? null,
        decisionCategory: roles.category ?? "design",
        designSiteUrl: "https://design.example.test/securezone",
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as ProjectDesignRoles;
  }

  let taskSequence = 0;
  async function task(values: Partial<typeof issues.$inferInsert> = {}) {
    taskSequence += 1;
    const [row] = await db
      .insert(issues)
      .values({ companyId, title: `Görev ${taskSequence}`, status: "todo", priority: "medium", identifier: `DR-${taskSequence}`, ...values })
      .returning();
    return row!;
  }

  async function attach(issueId: string, contentType = "image/png") {
    const [asset] = await db
      .insert(assets)
      .values({ companyId, provider: "local", objectKey: `k-${randomUUID()}`, contentType, byteSize: 10, sha256: "x" })
      .returning();
    const [attachment] = await db.insert(issueAttachments).values({ companyId, issueId, assetId: asset!.id }).returning();
    return attachment!.id;
  }

  /** A screen with a baseline picture, registered by the product's designer. */
  async function newScreen(projectId: string, name: string) {
    const holder = await task({ title: `${name} temel görsel`, projectId });
    const baseline = await attach(holder.id);
    const res = await request(app(agent(designerId)))
      .post(`/api/companies/${companyId}/design-screens`)
      .send({ projectId, area: "Ana", name, currentAttachmentId: baseline, currentVersionLabel: "5.0.8" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { id: res.body.id as string, baseline };
  }

  function say(screenId: string, actor: Record<string, unknown>, body: Record<string, unknown>) {
    return request(app(actor)).post(`/api/design-screens/${screenId}/comments`).send(body);
  }

  async function proposalsOf(screenId: string) {
    return db.select().from(creativeItems).where(eq(creativeItems.designScreenId, screenId));
  }

  /** A revision posted by the designer with its card in one call. */
  async function postRevision(itemId: string, issueId: string, note: string) {
    const attachmentId = await attach(issueId);
    const res = await request(app(agent(designerId, designerRunId)))
      .post(`/api/creative-items/${itemId}/versions`)
      .send({ attachmentId, note, decisionCard: card });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { version: res.body as { id: string; versionNumber: number; decisionInteractionId: string }, attachmentId };
  }

  async function activity(entityId: string, action: string) {
    return db
      .select({ details: activityLog.details, actorId: activityLog.actorId, entityType: activityLog.entityType })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, entityId), eq(activityLog.action, action)));
  }

  it("lets only owners and admins set a product's roles, with agents of the company that work", async () => {
    const projectId = await newProduct("Roller ürünü");
    const operator = await request(app(berfu()))
      .put(`/api/projects/${projectId}/design-roles`)
      .send({ designerAgentId: designerId, builderAgentId: builderId });
    expect(operator.status).toBe(403);
    expect((await request(app(agent(pmId))).put(`/api/projects/${projectId}/design-roles`).send({ designerAgentId: null, builderAgentId: null })).status)
      .toBe(403);
    for (const bad of [foreignAgentId, terminatedId]) {
      const res = await request(app(owner())).put(`/api/projects/${projectId}/design-roles`).send({ designerAgentId: bad, builderAgentId: null });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("design_role_agent_invalid");
    }
    expect((await request(app(owner())).put(`/api/projects/${randomUUID()}/design-roles`).send({ designerAgentId: null, builderAgentId: null })).status)
      .toBe(404);

    // The design site is quoted in build tasks: web links only.
    for (const designSiteUrl of ["javascript:alert(1)", "data:text/html,x", "ftp://design.example.test"]) {
      const res = await request(app(owner()))
        .put(`/api/projects/${projectId}/design-roles`)
        .send({ designerAgentId: null, builderAgentId: null, designSiteUrl });
      expect(res.status, designSiteUrl).toBe(400);
      expect(JSON.stringify(res.body)).toContain("design_site_url_invalid");
    }

    const roles = await setRoles(projectId, { designer: designerId, builder: builderId, category: "technical" });
    expect(roles).toMatchObject({
      projectId,
      designer: { id: designerId, name: "SecurezoneDesigner" },
      builder: { id: builderId, name: "SecurezoneiOS" },
      coordinator: null,
      decisionCategory: "technical",
      designSiteUrl: "https://design.example.test/securezone",
    });
    const [logged] = await activity(projectId, "project.design_roles_set");
    expect(logged!.details).toMatchObject({
      projectId,
      designerAgentId: designerId,
      builderAgentId: builderId,
      decisionCategory: "technical",
      previous: null,
    });
    // The main product's coordinator is the lead of the room that lists it.
    const main = await setRoles(mainProjectId, { designer: designerId, builder: builderId });
    expect(main.coordinator).toEqual({ id: pmId, name: "Project Manager" });
  });

  it("lets only board users and the product's designer write its screens", async () => {
    const res = await request(app(agent(otherAgentId)))
      .post(`/api/companies/${companyId}/design-screens`)
      .send({ projectId: mainProjectId, area: "Ana", name: "Yetkisiz ekran" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("design_screen_write_denied");
    const lowTrust = await request(app(agent(lowTrustId)))
      .post(`/api/companies/${companyId}/design-screens`)
      .send({ projectId: mainProjectId, area: "Ana", name: "Yetkisiz ekran" });
    expect(lowTrust.status).toBe(403);
    const screen = await newScreen(mainProjectId, "Ayarlar");
    expect((await request(app(agent(otherAgentId))).patch(`/api/design-screens/${screen.id}`).send({ notes: "x" })).status).toBe(403);
    expect((await request(app(agent(designerId))).patch(`/api/design-screens/${screen.id}`).send({ notes: "Ayar ekranı" })).status).toBe(200);
    expect((await request(app(berfu())).patch(`/api/design-screens/${screen.id}`).send({ sortOrder: 2 })).status).toBe(200);
    // A last proposal of another product is refused.
    const elsewhere = await newProduct("Başka ürün");
    const foreignProposal = await task({ title: "Başka öneri", projectId: elsewhere });
    const [piece] = await db
      .insert(creativeItems)
      .values({ companyId, issueId: foreignProposal.id, kind: "design", projectId: elsewhere, stage: "draft" })
      .returning();
    const wrong = await request(app(berfu())).patch(`/api/design-screens/${screen.id}`).send({ lastProposalItemId: piece!.id });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe("invalid_design_proposal");
  });

  it("opens one proposal for the designer from a person's message and wakes the designer once", async () => {
    const screen = await newScreen(mainProjectId, "Ana ekran");
    const res = await say(screen.id, berfu(), { body: "Bağlan düğmesi daha büyük olsun", pinX: 0.5, pinY: 0.25, sourceItemId: releaseId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const result = res.body as DesignScreenCommentResult;
    expect(result.openedProposal).toBe(true);
    expect(result.comment).toMatchObject({ body: "Bağlan düğmesi daha büyük olsun", author: { kind: "user", id: users.berfu, name: "berfu" } });
    expect(result.proposal).toMatchObject({ kind: "design", stage: "revision", designScreenId: screen.id, sourceItemId: releaseId });

    const [piece] = await proposalsOf(screen.id);
    const [proposalTask] = await db.select().from(issues).where(eq(issues.id, piece!.issueId));
    expect(proposalTask).toMatchObject({
      // Fork (design fix): a message opens a fix unless it asks for a design change.
      title: "Securezone iOS · Ana ekran: düzeltme",
      projectId: mainProjectId,
      assigneeAgentId: designerId,
      status: "todo",
      createdByUserId: users.berfu,
    });
    expect(proposalTask!.description).toContain("İstek: Bağlan düğmesi daha büyük olsun");
    expect(proposalTask!.description).toContain(`Ekran: /designs/${mainProjectId}?screen=${screen.id}`);
    expect(piece!.brief).toEqual({ goal: "Ana ekran: Bağlan düğmesi daha büyük olsun", intent: "fix" });
    const [screenRow] = await db.select().from(designScreens).where(eq(designScreens.id, screen.id));
    expect(screenRow!.lastProposalItemId).toBe(piece!.id);
    // The task joined the release with the brief's goal as its line.
    const [link] = await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.issueId, proposalTask!.id));
    expect(link).toMatchObject({ roadmapItemId: releaseId, kind: "release", summary: "Ana ekran: Bağlan düğmesi daha büyük olsun" });

    const [copy] = await db.select().from(issueComments).where(eq(issueComments.issueId, proposalTask!.id));
    expect(copy!.body).toBe("Tasarım sohbeti (görselde %50 / %25): Bağlan düğmesi daha büyük olsun");
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(designerId, expect.objectContaining({
      reason: "issue_commented",
      requestedByActorType: "user",
      requestedByActorId: users.berfu,
      payload: { issueId: proposalTask!.id, commentId: copy!.id, mutation: "comment" },
    }));

    for (const [entityId, action] of [
      [mainProjectId, "design_screen.proposal_opened"],
      [mainProjectId, "design_screen.commented"],
      [proposalTask!.id, "issue.created"],
      [proposalTask!.id, "creative_item.created"],
      [proposalTask!.id, "issue.comment_added"],
      [proposalTask!.id, "creative_item.commented"],
    ] as const) {
      expect((await activity(entityId, action)).length, action).toBeGreaterThan(0);
    }
    const [opened] = await activity(mainProjectId, "design_screen.proposal_opened");
    expect(opened).toMatchObject({ entityType: "project", details: expect.objectContaining({ screenId: screen.id, creativeItemId: piece!.id }) });

    // A second message goes to the same proposal.
    wakeup.mockClear();
    const again = await say(screen.id, board(users.salih, "operator"), { body: "Bir de koyu renk dene" });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body.openedProposal).toBe(false);
    expect(again.body.proposal.id).toBe(piece!.id);
    expect(await proposalsOf(screen.id)).toHaveLength(1);
    expect(wakeup).toHaveBeenCalledTimes(1);

    // A message that joins the open proposal does not move it, so its release is not checked.
    const shipped = await roadmapService(db).create(
      companyId,
      { kind: "release", title: "5.0.7", projectId: mainProjectId },
      { userId: users.mithat, agentId: null },
    );
    await db.update(roadmapItems).set({ status: "released" }).where(eq(roadmapItems.id, shipped.id));
    const joined = await say(screen.id, berfu(), { body: "Bir not daha", sourceItemId: shipped.id });
    expect(joined.status, JSON.stringify(joined.body)).toBe(201);
    expect(joined.body.proposal).toMatchObject({ id: piece!.id, sourceItemId: releaseId });
  });

  it("opens only one proposal when two first messages arrive together", async () => {
    const screen = await newScreen(mainProjectId, "Paywall");
    const [first, second] = await Promise.all([
      say(screen.id, berfu(), { body: "Fiyat satırı büyüsün" }),
      say(screen.id, board(users.salih, "operator"), { body: "Deneme süresi görünsün" }),
    ]);
    expect([first.status, second.status], JSON.stringify([first.body, second.body])).toEqual([201, 201]);
    expect([first.body.openedProposal, second.body.openedProposal].filter(Boolean)).toHaveLength(1);
    expect(await proposalsOf(screen.id)).toHaveLength(1);
  });

  it("asks for a designer before opening a proposal, and refuses a retired screen", async () => {
    const projectId = await newProduct("Tasarımcısız ürün");
    const [screen] = await db.insert(designScreens).values({ companyId, projectId, area: "Ana", name: "Giriş" }).returning();
    const res = await say(screen!.id, berfu(), { body: "Renkler değişsin" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("design_roles_missing");
    expect(res.body.details.params).toEqual({ projectId });
    expect(await proposalsOf(screen!.id)).toEqual([]);
    await db.update(designScreens).set({ status: "retired" }).where(eq(designScreens.id, screen!.id));
    const retired = await say(screen!.id, berfu(), { body: "?" });
    expect(retired.status).toBe(409);
    expect(retired.body.code).toBe("design_screen_retired");
    // A low-trust agent: a product it may not read answers 404, one it may read 403 (company-wide boundary).
    expect((await say(screen!.id, agent(lowTrustId), { body: "?" })).status).toBe(404);
    const [readable] = await db.insert(designScreens).values({ companyId, projectId: mainProjectId, area: "Ana", name: "Düşük güven" }).returning();
    const lowTrust = await say(readable!.id, agent(lowTrustId), { body: "?" });
    expect(lowTrust.status).toBe(403);
    expect(lowTrust.body.code).toBe("task_list_access_denied");
  });

  it("lets the PM relay a request, waking the designer as an agent's request", async () => {
    const screen = await newScreen(mainProjectId, "Sunucu listesi");
    const res = await say(screen.id, agent(pmId), { body: "Berfu sohbette ülke bayraklarını istedi" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.openedProposal).toBe(true);
    const [piece] = await proposalsOf(screen.id);
    const [proposalTask] = await db.select().from(issues).where(eq(issues.id, piece!.issueId));
    expect(proposalTask!.createdByAgentId).toBe(pmId);
    const [copy] = await db.select().from(issueComments).where(eq(issueComments.issueId, piece!.issueId));
    expect(copy!.body).toBe("Tasarım sohbeti: Berfu sohbette ülke bayraklarını istedi");
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(designerId, expect.objectContaining({
      reason: "issue_commented",
      requestedByActorType: "agent",
      requestedByActorId: pmId,
    }));
  });

  it("gives the designer its assignment wake when it opens a proposal itself", async () => {
    const screen = await newScreen(mainProjectId, "Profil");
    const res = await say(screen.id, agent(designerId), { body: "Profil ekranını sadeleştiriyorum" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [piece] = await proposalsOf(screen.id);
    expect(await db.select().from(issueComments).where(eq(issueComments.issueId, piece!.issueId))).toEqual([]);
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(designerId, expect.objectContaining({
      source: "assignment",
      reason: "issue_assigned",
      requestedByActorType: "agent",
      payload: { issueId: piece!.issueId, mutation: "create" },
    }));
  });

  it("posts a revision with its routed card in one call and keeps one waiting card", async () => {
    const screen = await newScreen(mainProjectId, "Bildirimler");
    await say(screen.id, berfu(), { body: "Bildirim ekranı daha sade olsun" }).expect(201);
    const [piece] = await proposalsOf(screen.id);

    // A picture without a card is refused for a design in a company with rooms.
    const loose = await request(app(agent(designerId, designerRunId)))
      .post(`/api/creative-items/${piece!.id}/versions`)
      .send({ attachmentId: await attach(piece!.issueId), note: "kartsız" });
    expect(loose.status).toBe(422);
    expect(loose.body.code).toBe("design_version_needs_decision");
    expect(loose.body.details.hint).toContain("decisionCard");
    // An agent's card names its run.
    const noRun = await request(app(agent(designerId)))
      .post(`/api/creative-items/${piece!.id}/versions`)
      .send({ attachmentId: await attach(piece!.issueId), decisionCard: card });
    expect(noRun.status).toBe(401);

    const first = await postRevision(piece!.id, piece!.issueId, "Başlık küçüldü");
    const [interaction] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, first.version.decisionInteractionId));
    expect(interaction).toMatchObject({
      kind: "request_confirmation",
      status: "pending",
      continuationPolicy: "wake_assignee",
      effectiveResolverPolicy: "human_only",
      createdByAgentId: designerId,
      sourceRunId: designerRunId,
      idempotencyKey: `creative-version:${first.version.id}`,
      title: `Securezone iOS · Bildirimler: düzeltme v1`,
    });
    expect(interaction!.payload).toMatchObject({ version: 1, prompt: card.question, acceptLabel: "Onayla", rejectLabel: "Düzelt" });
    const [route] = await db.select().from(decisionRoutes).where(eq(decisionRoutes.subjectId, interaction!.id));
    expect(route).toMatchObject({ subjectKind: "interaction", issueId: piece!.issueId, category: "design", deciderUserIds: [users.berfu] });
    expect((route!.card as { media: Array<{ attachmentId: string }> }).media[0]!.attachmentId).toBe(first.attachmentId);
    const [stored] = await db.select().from(creativeVersions).where(eq(creativeVersions.id, first.version.id));
    expect(stored!.decisionInteractionId).toBe(interaction!.id);
    for (const action of ["issue.thread_interaction_created", "decision.routed", "creative_item.version_added"]) {
      expect((await activity(piece!.issueId, action)).length, action).toBeGreaterThan(0);
    }

    // The next revision of the same agent expires the first card.
    const second = await postRevision(piece!.id, piece!.issueId, "Başlık geri büyüdü");
    const [older] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, interaction!.id));
    expect(older!.status).toBe("expired");
    expect(second.version.versionNumber).toBe(2);

    // A person going back to the first picture closes the agent's waiting card too.
    const back = await request(app(berfu()))
      .post(`/api/creative-items/${piece!.id}/versions`)
      .send({ attachmentId: first.attachmentId, note: "v1'e dönelim", decisionCard: card });
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    const [replaced] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, second.version.decisionInteractionId));
    expect(replaced!.status).toBe("cancelled");
    const waiting = await db
      .select({ id: issueThreadInteractions.id })
      .from(issueThreadInteractions)
      .where(and(eq(issueThreadInteractions.issueId, piece!.issueId), eq(issueThreadInteractions.status, "pending")));
    expect(waiting.map((row) => row.id)).toEqual([back.body.decisionInteractionId]);
  });

  it("moves an approved design to its builder, once, and closes the proposal task", async () => {
    const screen = await newScreen(mainProjectId, "Ana sayfa");
    await say(screen.id, berfu(), { body: "Bağlan düğmesi ortada olsun", sourceItemId: releaseId }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    await request(app(berfu())).post(`/api/creative-items/${piece!.id}/comments`).send({ body: "Yeşil ton daha koyu olsun" }).expect(201);
    const { version, attachmentId } = await postRevision(piece!.id, piece!.issueId, "Düğme ortaya alındı");
    wakeup.mockClear();

    const accept = await request(app(berfu()))
      .post(`/api/issues/${piece!.issueId}/interactions/${version.decisionInteractionId}/accept`)
      .send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);

    const [approved] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
    expect(approved!.stage).toBe("final");
    expect(approved!.buildIssueId).toBeTruthy();
    const [build] = await db.select().from(issues).where(eq(issues.id, approved!.buildIssueId!));
    expect(build).toMatchObject({
      title: "Securezone iOS · Ana sayfa: onaylanan tasarımı uygula",
      assigneeAgentId: builderId,
      status: "todo",
      projectId: mainProjectId,
      createdByUserId: users.berfu,
    });
    expect(build!.description).toContain("Onaylanan revizyon: v1");
    expect(build!.description).toContain(`Görsel: /api/attachments/${attachmentId}/content`);
    expect(build!.description).toContain("- berfu: Yeşil ton daha koyu olsun");
    expect(build!.description).toContain(
      "İş bitince görevi in_review yap; önce SecurezoneDesigner tasarıma uygunluğu kontrol eder, sonra Project Manager yayından önce onaylar.",
    );
    const stages = (build!.executionPolicy as { stages: Array<{ type: string; participants: Array<{ agentId: string }> }> }).stages;
    expect(stages.map((stage) => [stage.type, stage.participants[0]!.agentId])).toEqual([
      ["review", designerId],
      ["approval", pmId],
    ]);
    const [link] = await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.issueId, build!.id));
    expect(link).toMatchObject({ roadmapItemId: releaseId, kind: "release" });
    expect(wakeup).toHaveBeenCalledWith(builderId, expect.objectContaining({
      reason: "issue_assigned",
      payload: { issueId: build!.id, mutation: "create" },
    }));
    const [proposalTask] = await db.select().from(issues).where(eq(issues.id, piece!.issueId));
    expect(proposalTask!.status).toBe("done");
    expect((await activity(piece!.issueId, "design.build_task_created"))[0]!.details).toMatchObject({
      creativeItemId: piece!.id,
      versionId: version.id,
      buildIssueId: build!.id,
      builderAgentId: builderId,
    });
    const [moved] = await activity(piece!.issueId, "creative_item.updated");
    expect(moved!.details).toMatchObject({ stage: "final", previousStage: "revision", source: "design_approval", versionId: version.id });
    expect((await activity(piece!.issueId, "issue.updated")).some((row) => (row.details as Record<string, unknown>).source === "design_approval"))
      .toBe(true);
    expect((await activity(build!.id, "issue.created"))[0]!.details).toMatchObject({ source: "design_approval" });

    // Answering again or asking by hand leaves one build task; an approved design takes no new revision.
    const twice = await request(app(berfu()))
      .post(`/api/issues/${piece!.issueId}/interactions/${version.decisionInteractionId}/accept`)
      .send({});
    expect(twice.status).toBeGreaterThanOrEqual(400);
    const retry = await request(app(owner())).post(`/api/creative-items/${piece!.id}/build-task`);
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe("design_build_not_ready");
    const builds = await db.select().from(issues).where(and(eq(issues.companyId, companyId), eq(issues.assigneeAgentId, builderId)));
    expect(builds.filter((row) => row.title.startsWith("Securezone iOS · Ana sayfa"))).toHaveLength(1);
    const late = await request(app(agent(designerId, designerRunId)))
      .post(`/api/creative-items/${piece!.id}/versions`)
      .send({ attachmentId: await attach(piece!.issueId), decisionCard: card });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("design_already_approved");

    // The piece page shows the build task and the approval in its history.
    const detail = (await request(app(berfu())).get(`/api/creative-items/${piece!.id}`)).body as CreativeItemDetail;
    expect(detail.buildIssue).toMatchObject({ id: build!.id, status: "todo", assigneeAgentName: "SecurezoneiOS" });
    expect(detail.activity.some((entry) => entry.kind === "build_task_created")).toBe(true);
    expect(detail.designScreens.map((entry) => entry.id)).toEqual([screen.id]);

    // The builder hands it on: the designer reviews, then the coordinator approves (upstream stages).
    // Each agent writes from a run on the build task, as agents do.
    const runOn = async (agentId: string) => {
      const [run] = await db
        .insert(heartbeatRuns)
        .values({ companyId, agentId, status: "running", contextSnapshot: { issueId: build!.id } })
        .returning();
      return run!.id;
    };
    wakeup.mockClear();
    const handIn = await request(app(agent(builderId, await runOn(builderId))))
      .patch(`/api/issues/${build!.id}`)
      .send({ status: "done", comment: "Uygulandı" });
    expect(handIn.status, JSON.stringify(handIn.body)).toBe(200);
    expect(handIn.body).toMatchObject({ status: "in_review", assigneeAgentId: designerId });
    expect(wakeup).toHaveBeenCalledWith(designerId, expect.objectContaining({ reason: "execution_review_requested" }));
    wakeup.mockClear();
    const reviewed = await request(app(agent(designerId, await runOn(designerId))))
      .patch(`/api/issues/${build!.id}`)
      .send({ status: "done", comment: "Tasarıma uygun" });
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
    expect(reviewed.body).toMatchObject({ status: "in_review", assigneeAgentId: pmId });
    expect(wakeup).toHaveBeenCalledWith(pmId, expect.objectContaining({ reason: "execution_approval_requested" }));
    const released = await request(app(agent(pmId, await runOn(pmId))))
      .patch(`/api/issues/${build!.id}`)
      .send({ status: "done", comment: "Yayına hazır" });
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect(released.body.status).toBe("done");

    // Built: the screen shows the approved revision as live.
    const list = (await request(app(berfu())).get(`/api/projects/${mainProjectId}/design-screens`)).body as DesignScreensResponse;
    const shown = list.screens.find((entry) => entry.id === screen.id)!;
    expect(shown.live).toMatchObject({ attachmentId, source: "proposal", versionLabel: "Öneri 1 · v1" });
    expect(shown.status).toBe("live");
    expect(list.roles.builder?.id).toBe(builderId);
    expect(list.deciders.map((person) => person.userId)).toEqual([users.berfu]);

    // The chat keeps the decision and the build task after the proposal is no longer open.
    const screenDetail = (await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(screenDetail.openProposal).toBeNull();
    expect(screenDetail.activity.map((entry) => [entry.kind, entry.proposalId, entry.versionNumber])).toEqual(
      expect.arrayContaining([
        ["decision_answered", piece!.id, 1],
        ["build_task_created", piece!.id, 1],
      ]),
    );
    expect(screenDetail.activity.find((entry) => entry.kind === "decision_answered")?.outcome).toBe("approved");

    // Many messages later the chat still shows the decision and the build task (read with their own limit).
    await db.insert(activityLog).values(
      Array.from({ length: 60 }, (_, index) => ({
        companyId,
        actorType: "user",
        actorId: users.berfu,
        action: "creative_item.commented",
        entityType: "issue",
        entityId: piece!.issueId,
        details: { creativeItemId: piece!.id },
        createdAt: new Date(Date.now() + (index + 1) * 1000),
      })),
    );
    const busy = (await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(busy.activity.map((entry) => entry.kind)).toEqual(expect.arrayContaining(["decision_answered", "build_task_created"]));

    // A build task the reader may not read: no details, but the screen says it is open.
    await db
      .update(issues)
      .set({ visibility: "private", createdByUserId: users.mithat, responsibleUserId: users.mithat, privacyRootIssueId: build!.id })
      .where(eq(issues.id, build!.id));
    await db.delete(issueAccessGrants).where(eq(issueAccessGrants.issueId, build!.id));
    const hidden = (await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    const hiddenProposal = hidden.proposals.find((proposal) => proposal.id === piece!.id)!;
    expect(hiddenProposal.buildIssue).toBeNull();
    expect(hiddenProposal.buildIssueHidden).toBe(true);
    const ownerView = (await request(app(owner())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    const ownerProposal = ownerView.proposals.find((proposal) => proposal.id === piece!.id)!;
    expect(ownerProposal.buildIssue?.id).toBe(build!.id);
    expect(ownerProposal.buildIssueHidden).toBe(false);
  });

  it("opens no build task when changes are requested", async () => {
    const screen = await newScreen(mainProjectId, "Ödeme");
    await say(screen.id, berfu(), { body: "Ödeme adımları kısalsın" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const { version } = await postRevision(piece!.id, piece!.issueId, "İki adım kaldı");
    wakeup.mockClear();
    const reject = await request(app(berfu()))
      .post(`/api/issues/${piece!.issueId}/interactions/${version.decisionInteractionId}/reject`)
      .send({ reason: "Düğme yazısı değişsin", decisionChangesRequested: true });
    expect(reject.status, JSON.stringify(reject.body)).toBe(200);
    const [row] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
    expect(row).toMatchObject({ stage: "revision", buildIssueId: null });
    expect(wakeup).not.toHaveBeenCalledWith(builderId, expect.anything());
    // The screen still changes and shows its baseline as live.
    const detail = (await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(detail.screen.status).toBe("changing");
    expect(detail.screen.live).toMatchObject({ attachmentId: screen.baseline, source: "baseline" });
    expect(detail.revisions.map((revision) => revision.kind)).toEqual(["version", "baseline"]);
    expect(detail.revisions[0]).toMatchObject({ label: "Öneri 1 · v1", verdict: "changes_requested", isLive: false });
    expect(detail.revisions[1]).toMatchObject({ key: "baseline", label: "5.0.8", isLive: true });
    expect(detail.openProposal?.id).toBe(piece!.id);
    expect(detail.comments.map((comment) => [comment.proposalId, comment.body])).toEqual([[piece!.id, "Ödeme adımları kısalsın"]]);
  });

  it("logs a skipped build task without a builder, and opens it by hand once the builder is set", async () => {
    const projectId = await newProduct("Panel");
    await setRoles(projectId, { designer: designerId, builder: null, category: "technical" });
    const screen = await newScreen(projectId, "Sunucular");
    await say(screen.id, berfu(), { body: "Sunucu satırları sıkışık" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const { version } = await postRevision(piece!.id, piece!.issueId, "Satırlar açıldı");
    // A technical design is decided by the technology room (Mithat).
    const [route] = await db.select().from(decisionRoutes).where(eq(decisionRoutes.subjectId, version.decisionInteractionId));
    expect(route).toMatchObject({ category: "technical", deciderUserIds: [users.mithat] });
    const accept = await request(app(owner()))
      .post(`/api/issues/${piece!.issueId}/interactions/${version.decisionInteractionId}/accept`)
      .send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);
    const [row] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
    expect(row).toMatchObject({ stage: "final", buildIssueId: null });
    expect((await activity(piece!.issueId, "design.build_task_skipped"))[0]!.details).toMatchObject({ reason: "builder_missing" });

    const missing = await request(app(owner())).post(`/api/creative-items/${piece!.id}/build-task`);
    expect(missing.status).toBe(422);
    expect(missing.body.code).toBe("design_roles_missing");
    // Not a decider of technical designs, not an owner or admin.
    expect((await request(app(berfu())).post(`/api/creative-items/${piece!.id}/build-task`)).status).toBe(403);
    await setRoles(projectId, { designer: designerId, builder: otherAgentId, category: "technical" });
    const opened = await request(app(owner())).post(`/api/creative-items/${piece!.id}/build-task`);
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    expect(opened.body.buildIssue).toMatchObject({ status: "todo", assigneeAgentName: "BackendEngineer" });
    expect((await request(app(owner())).post(`/api/creative-items/${piece!.id}/build-task`)).status).toBe(409);
    const [after] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
    expect(after!.buildIssueId).toBe(opened.body.buildIssue.id);
  });

  it("keeps hidden proposals out of a screen and counts them", async () => {
    const screen = await newScreen(mainProjectId, "Gizli ekran");
    const secret = await task({ title: "Gizli öneri", projectId: mainProjectId, visibility: "private", createdByUserId: users.mithat, assigneeAgentId: designerId });
    await db.update(issues).set({ privacyRootIssueId: secret.id }).where(eq(issues.id, secret.id));
    await db.insert(creativeItems).values({
      companyId,
      issueId: secret.id,
      kind: "design",
      projectId: mainProjectId,
      designScreenId: screen.id,
      stage: "draft",
    });
    const asBerfu = (await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(asBerfu.proposals).toEqual([]);
    expect(asBerfu.hiddenProposalCount).toBe(1);
    expect(asBerfu.screen.status).toBe("live");
    expect(asBerfu.openProposal).toBeNull();
    const asOwner = (await request(app(owner())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(asOwner.proposals.map((proposal) => proposal.issueId)).toEqual([secret.id]);
    expect(asOwner.hiddenProposalCount).toBe(0);
    expect(asOwner.screen.status).toBe("changing");
    const list = (await request(app(berfu())).get(`/api/projects/${mainProjectId}/design-screens`)).body as DesignScreensResponse;
    expect(list.screens.find((entry) => entry.id === screen.id)?.openProposal).toBeNull();

    // A screen write answers with what the writer may read only.
    const [secretPiece] = await db.select().from(creativeItems).where(eq(creativeItems.issueId, secret.id));
    await db.insert(creativeVersions).values({
      companyId,
      creativeItemId: secretPiece!.id,
      versionNumber: 1,
      stage: "draft",
      attachmentId: await attach(secret.id),
      createdByAgentId: designerId,
    });
    await db.update(designScreens).set({ lastProposalItemId: secretPiece!.id }).where(eq(designScreens.id, screen.id));
    const patched = await request(app(berfu())).patch(`/api/design-screens/${screen.id}`).send({ sortOrder: 3 });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    expect(patched.body).toMatchObject({ status: "live", openProposal: null, lastProposal: null, latestRevision: null });
    const ownerPatch = await request(app(owner())).patch(`/api/design-screens/${screen.id}`).send({ sortOrder: 4 });
    expect(ownerPatch.body.openProposal?.id).toBe(secretPiece!.id);
    expect(ownerPatch.body.latestRevision).not.toBeNull();
    // A message on an open proposal the writer may not read is refused before anything is stored.
    const refused = await say(screen.id, berfu(), { body: "Gizli işe not" });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("issue_write_denied");
    expect(await db.select().from(creativeComments).where(eq(creativeComments.creativeItemId, secretPiece!.id))).toEqual([]);
    // An archived screen answers like a missing one.
    await db.update(designScreens).set({ archivedAt: new Date() }).where(eq(designScreens.id, screen.id));
    expect((await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).status).toBe(404);
  });

  it("tells a woken designer which piece a task is", async () => {
    const screen = await newScreen(mainProjectId, "Karşılama");
    await say(screen.id, berfu(), { body: "Karşılama yazısı kısalsın" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const [proposalTask] = await db.select().from(issues).where(eq(issues.id, piece!.issueId));
    const res = await request(app(agent(designerId))).get(`/api/issues/${proposalTask!.identifier}/creative-item`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as IssueCreativeItem;
    expect(body).toMatchObject({
      id: piece!.id,
      designScreenId: screen.id,
      buildIssue: null,
      screen: { id: screen.id, projectId: mainProjectId, area: "Ana", name: "Karşılama" },
    });
    const plain = await task({ title: "Sıradan görev" });
    expect((await request(app(agent(designerId))).get(`/api/issues/${plain.id}/creative-item`)).status).toBe(404);
  });

  it("keeps every revision's picture: deleting it answers 409", async () => {
    const screen = await newScreen(mainProjectId, "Ekran geçmişi");
    await say(screen.id, berfu(), { body: "Kart gölgesi kalksın" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const { attachmentId } = await postRevision(piece!.id, piece!.issueId, "Gölge kalktı");
    for (const id of [attachmentId, screen.baseline]) {
      const res = await request(app(owner())).delete(`/api/attachments/${id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.code).toBe("attachment_in_design_history");
    }
    // Neither can the tasks that hold them: the proposal task (its piece has revisions) and the baseline's task.
    const [baselineFile] = await db.select().from(issueAttachments).where(eq(issueAttachments.id, screen.baseline));
    for (const issueId of [piece!.issueId, baselineFile!.issueId]) {
      const res = await request(app(owner())).delete(`/api/issues/${issueId}`);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.code).toBe("attachment_in_design_history");
    }
    expect(deleteObject).not.toHaveBeenCalled();
    const stillThere = await db.select().from(issueAttachments).where(inArray(issueAttachments.id, [attachmentId, screen.baseline]));
    expect(stillThere).toHaveLength(2);
    expect(await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id))).toHaveLength(1);
    // A task without design history is deleted as before.
    const plain = await task({ title: "Silinecek görev" });
    expect((await request(app(owner())).delete(`/api/issues/${plain.id}`)).status).toBe(200);
  });

  it("wakes an approved design's builder through the app's heartbeat, not one of its own", async () => {
    const screen = await newScreen(mainProjectId, "Kalp simgesi");
    await say(screen.id, berfu(), { body: "Kalp simgesi büyüsün" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const { version } = await postRevision(piece!.id, piece!.issueId, "Simge büyüdü");
    // The departments routes hold the app's heartbeat (with the plugin workers); the issue answer route has
    // its own, from heartbeatService (here the `wakeup` double). The builder's wake must use the app's.
    const appWakeup = vi.fn(async (..._args: unknown[]) => null);
    wakeup.mockClear();
    const accept = await request(appWith(berfu(), appWakeup))
      .post(`/api/issues/${piece!.issueId}/interactions/${version.decisionInteractionId}/accept`)
      .send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);
    const [approved] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
    expect(approved!.buildIssueId).toBeTruthy();
    expect(appWakeup).toHaveBeenCalledWith(builderId, expect.objectContaining({
      reason: "issue_assigned",
      payload: { issueId: approved!.buildIssueId, mutation: "create" },
    }));
    expect(wakeup).not.toHaveBeenCalledWith(builderId, expect.anything());
  });

  it("leaves the proposal task to the designer when a run is on it at approval", async () => {
    const screen = await newScreen(mainProjectId, "Ayar listesi");
    await say(screen.id, berfu(), { body: "Liste satırları ferah olsun" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const { version } = await postRevision(piece!.id, piece!.issueId, "Satır arası açıldı");
    // The real heartbeat claims the designer's continuation of the answer before the hook runs.
    const [run] = await db
      .insert(heartbeatRuns)
      .values({ companyId, agentId: designerId, status: "running", issueId: piece!.issueId, contextSnapshot: { issueId: piece!.issueId } })
      .returning();
    try {
      const accept = await request(app(berfu()))
        .post(`/api/issues/${piece!.issueId}/interactions/${version.decisionInteractionId}/accept`)
        .send({});
      expect(accept.status, JSON.stringify(accept.body)).toBe(200);
      const [approved] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
      expect(approved!.stage).toBe("final");
      expect(approved!.buildIssueId).toBeTruthy();
      const [proposalTask] = await db.select().from(issues).where(eq(issues.id, piece!.issueId));
      expect(proposalTask!.status).not.toBe("done");
      // Its own text tells the designer to close it with the build task's link.
      expect(proposalTask!.description).toContain("bu görev hâlâ açıksa yapım görevini bağlayan tek satırlık bir yorumla done yap");
    } finally {
      await db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, run!.id));
    }
  });

  it("never sends a closed design to the builder", async () => {
    const screen = await newScreen(mainProjectId, "Kapanan ekran");
    await say(screen.id, berfu(), { body: "Kapanış ekranı sade olsun" }).expect(201);
    const [piece] = await proposalsOf(screen.id);
    const first = await postRevision(piece!.id, piece!.issueId, "Sadeleşti");
    // Closing the piece takes its waiting card with it.
    const closed = await request(app(owner())).patch(`/api/creative-items/${piece!.id}`).send({ stage: "cancelled" });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const [withdrawn] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, first.version.decisionInteractionId));
    expect(withdrawn!.status).not.toBe("pending");
    expect(
      (await activity(piece!.issueId, "issue.thread_interaction_withdrawn"))
        .some((row) => (row.details as Record<string, unknown>).source === "creative_item_closed"),
    ).toBe(true);

    // A card that still waits on a piece closed some other way: its approval opens nothing.
    await db.update(creativeItems).set({ stage: "revision" }).where(eq(creativeItems.id, piece!.id));
    const second = await postRevision(piece!.id, piece!.issueId, "Bir daha sadeleşti");
    await db.update(creativeItems).set({ stage: "cancelled" }).where(eq(creativeItems.id, piece!.id));
    wakeup.mockClear();
    const accept = await request(app(berfu()))
      .post(`/api/issues/${piece!.issueId}/interactions/${second.version.decisionInteractionId}/accept`)
      .send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);
    const [after] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece!.id));
    expect(after).toMatchObject({ stage: "cancelled", buildIssueId: null });
    expect(wakeup).not.toHaveBeenCalledWith(builderId, expect.anything());
    const skipped = await activity(piece!.issueId, "design.build_task_skipped");
    expect(skipped.map((row) => row.details)).toEqual([
      expect.objectContaining({ reason: "piece_closed", stage: "cancelled", versionId: second.version.id }),
    ]);
  });

  it("opens a new proposal when the open one's task was closed, and closes the old piece", async () => {
    const screen = await newScreen(mainProjectId, "Soru ekranı");
    await say(screen.id, berfu(), { body: "Bu ekrandaki yazı tipi ne?" }).expect(201);
    const [old] = await proposalsOf(screen.id);
    const { version } = await postRevision(old!.id, old!.issueId, "Yazı tipi örneği");
    // The designer answered and closed the task, but left the piece open.
    await db.update(issues).set({ status: "done" }).where(eq(issues.id, old!.issueId));
    wakeup.mockClear();
    const res = await say(screen.id, berfu(), { body: "Şimdi başlığı büyütelim" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.openedProposal).toBe(true);
    expect(res.body.proposal.id).not.toBe(old!.id);
    const pieces = await proposalsOf(screen.id);
    expect(pieces).toHaveLength(2);
    expect(pieces.find((entry) => entry.id === old!.id)!.stage).toBe("cancelled");
    const fresh = pieces.find((entry) => entry.id !== old!.id)!;
    expect(fresh.stage).toBe("revision");
    const [card] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, version.decisionInteractionId));
    expect(card!.status).not.toBe("pending");
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup).toHaveBeenCalledWith(designerId, expect.objectContaining({
      reason: "issue_commented",
      requestedByActorType: "user",
      payload: expect.objectContaining({ issueId: fresh.issueId }),
    }));
    const [logged] = (await activity(old!.issueId, "creative_item.updated"))
      .filter((row) => (row.details as Record<string, unknown>).reason === "task_closed");
    expect(logged!.details).toMatchObject({ stage: "cancelled", previousStage: "revision", source: "design_screen", taskStatus: "done" });
    // The screen keeps the old proposal's revision; the new one is open.
    const detail = (await request(app(berfu())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(detail.revisions.filter((entry) => entry.kind === "version").map((entry) => entry.label)).toEqual(["Öneri 1 · v1"]);
    expect(detail.openProposal?.id).toBe(fresh.id);
    // The next message joins the new proposal.
    const next = await say(screen.id, berfu(), { body: "Bir de renk" });
    expect(next.body).toMatchObject({ openedProposal: false, proposal: { id: fresh.id } });
  });
});
