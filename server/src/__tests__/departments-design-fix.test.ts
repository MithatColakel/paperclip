import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Fork (design fix, owner 2026-12-03): fix or change proposals, a reason on every design card's rejection,
// a rejected fix that stays open, no agent closing an open fix, and an approved fix that becomes the screen's
// current picture. Same harness as departments-design-revisions.test.ts.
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
  creativeItems,
  creativeVersions,
  designScreens,
  heartbeatRuns,
  issueAttachments,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import type { DecisionCenterResponse, DesignScreenDetail, DesignScreensResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import {
  briefForCreate,
  briefForUpdate,
  departmentService,
  designCardPayload,
  designRolesService,
  proposalTaskDescription,
  rejectedFixComment,
} from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const card = {
  question: "Düzeltilen ekran onaylansın mı?",
  what: "Başlık tek satıra indi, düğme geri geldi.",
  why: "Ekran onaylı tasarımından kaymıştı.",
  ifYes: "Tasarım yapım için uygulamacıya gider.",
  ifNo: "Gerekçenle yeni bir revizyon gelir.",
};

describe("design fix texts and brief rules", () => {
  it("says fix or change in the task text and the card", () => {
    const screen = { id: "s-1", name: "Paywall", projectId: "p-1" };
    const fix = proposalTaskDescription({ productName: "Ürün", screen, message: "Paywall bozuk" });
    expect(fix).toContain("Ürün · Paywall için düzeltme istendi.");
    expect(fix).toContain("ekranı amaçlanan tasarımına geri getir");
    expect(fix).toContain("Parçayı iptal etme, görevi kapatma");
    const change = proposalTaskDescription({ productName: "Ürün", screen, message: "Yeni düzen", intent: "change" });
    expect(change).toContain("için tasarım değişikliği istendi.");
    expect(change).not.toContain("Parçayı iptal etme");
    expect(designCardPayload("?", "fix")).toMatchObject({ rejectLabel: "Düzelt", acceptLabel: "Onayla", rejectRequiresReason: true });
    expect(designCardPayload("?", "change").rejectLabel).toBe("Reddet");
    expect(designCardPayload("?", null).rejectLabel).toBe("Reddet");
    expect(rejectedFixComment({ outcome: "rejected", versionNumber: 2, reason: "Başlık taşıyor" }))
      .toContain("Düzeltme v2 reddedildi. Gerekçe: Başlık taşıyor");
  });

  it("keeps the brief's server-owned keys", () => {
    const replaced = { attachmentId: "a-1", versionLabel: "5.0.8", replacedAt: "2026-12-03T10:00:00.000Z" };
    expect(briefForCreate({ goal: "x", intent: "fix", replacedBaseline: replaced })).toEqual({ goal: "x", intent: "fix" });
    expect(briefForCreate({ goal: "x", intent: "sometime" as never })).toEqual({ goal: "x" });
    expect(briefForUpdate({ goal: "a", intent: "fix", replacedBaseline: replaced }, { goal: "b", intent: "change", replacedBaseline: null } as never))
      .toEqual({ goal: "b", intent: "fix", replacedBaseline: replaced });
    expect(briefForUpdate({ goal: "a" }, { goal: "b", intent: "fix" })).toEqual({ goal: "b" });
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres design fix tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("design fix: intents, reasons, open fixes, approved fixes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const deleteObject = vi.fn(async () => undefined);

  const companyId = randomUUID();
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}` };
  const pmId = randomUUID();
  const designerId = randomUUID();
  const builderId = randomUUID();
  const designerRunId = randomUUID();
  let productId = "";

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-design-fix-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: "Design fix test",
      issuePrefix: `F${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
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
    await db.insert(agents).values([
      { id: pmId, companyId, name: "Project Manager", role: "pm", status: "idle" },
      { id: designerId, companyId, name: "ProductDesigner", role: "designer", status: "idle" },
      { id: builderId, companyId, name: "ProductBuilder", role: "engineer", status: "idle" },
    ]);
    await db.insert(heartbeatRuns).values({ id: designerRunId, companyId, agentId: designerId, status: "succeeded", contextSnapshot: {} });
    const list = await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "teknoloji", userId: users.owner, role: "decider" },
        { roomKey: "kreatif", userId: users.decider, role: "decider" },
        { roomKey: "kreatif", userId: users.member, role: "member" },
      ],
      leads: [{ roomKey: "teknoloji", agentId: pmId }],
    });
    const technology = list.departments.find((room) => room.key === "teknoloji")!;
    const [product] = await db.insert(projects).values({ companyId, name: "Test App" }).returning();
    productId = product!.id;
    await departmentService(db).setProjects((await departmentService(db).getById(technology.id))!, [productId]);
    await designRolesService(db).set(
      { id: productId, companyId },
      { designerAgentId: designerId, builderAgentId: builderId, decisionCategory: "design", designSiteUrl: null },
      users.owner,
    );
  }, 60_000);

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
    testApp.use("/api", issueRoutes(db, { deleteObject } as never, {}));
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
  const agent = (agentId: string, runId: string | null = null) => ({ type: "agent", source: "agent_key", companyId, agentId, runId });
  const owner = () => board(users.owner);
  const decider = () => board(users.decider, "operator");

  let taskSequence = 0;
  async function task(values: Partial<typeof issues.$inferInsert> = {}) {
    taskSequence += 1;
    const [row] = await db
      .insert(issues)
      .values({ companyId, title: `Görev ${taskSequence}`, status: "todo", priority: "medium", identifier: `DF-${taskSequence}`, ...values })
      .returning();
    return row!;
  }

  async function attach(issueId: string) {
    const [asset] = await db
      .insert(assets)
      .values({ companyId, provider: "local", objectKey: `k-${randomUUID()}`, contentType: "image/png", byteSize: 10, sha256: "x" })
      .returning();
    const [attachment] = await db.insert(issueAttachments).values({ companyId, issueId, assetId: asset!.id }).returning();
    return attachment!.id;
  }

  /** A screen with a picture registered from the app (label 5.0.8). */
  async function newScreen(name: string) {
    const holder = await task({ title: `${name} temel görsel`, projectId: productId });
    const baseline = await attach(holder.id);
    const res = await request(app(agent(designerId)))
      .post(`/api/companies/${companyId}/design-screens`)
      .send({ projectId: productId, area: "Ana", name, currentAttachmentId: baseline, currentVersionLabel: "5.0.8" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { id: res.body.id as string, baseline, holderId: holder.id };
  }

  function say(screenId: string, actor: Record<string, unknown>, body: Record<string, unknown>) {
    return request(app(actor)).post(`/api/design-screens/${screenId}/comments`).send(body);
  }

  async function proposalOf(screenId: string) {
    const [piece] = await db.select().from(creativeItems).where(eq(creativeItems.designScreenId, screenId));
    return piece!;
  }

  async function postRevision(itemId: string, issueId: string, note: string) {
    const attachmentId = await attach(issueId);
    const res = await request(app(agent(designerId, designerRunId)))
      .post(`/api/creative-items/${itemId}/versions`)
      .send({ attachmentId, note, decisionCard: card });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return { version: res.body as { id: string; versionNumber: number; decisionInteractionId: string }, attachmentId };
  }

  function reject(issueId: string, interactionId: string, body: Record<string, unknown>, actor = decider()) {
    return request(app(actor)).post(`/api/issues/${issueId}/interactions/${interactionId}/reject`).send(body);
  }

  async function activity(entityId: string, action: string) {
    return db
      .select({ details: activityLog.details, actorId: activityLog.actorId })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, entityId), eq(activityLog.action, action)));
  }

  /** The designer working on the task, as agents do: from a run on it. */
  async function designerOn(issueId: string) {
    const [run] = await db
      .insert(heartbeatRuns)
      .values({ companyId, agentId: designerId, status: "running", issueId, contextSnapshot: { issueId } })
      .returning();
    return {
      actor: agent(designerId, run!.id),
      done: () => db.update(heartbeatRuns).set({ status: "succeeded" }).where(eq(heartbeatRuns.id, run!.id)),
    };
  }

  it("opens a fix by default and a change on request; a message that joins keeps the proposal's intent", async () => {
    const screen = await newScreen("Paywall");
    const opened = await say(screen.id, decider(), { body: "Paywall bozuk" });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const piece = await proposalOf(screen.id);
    expect(piece.brief).toEqual({ goal: "Paywall: Paywall bozuk", intent: "fix" });
    const [proposalTask] = await db.select().from(issues).where(eq(issues.id, piece.issueId));
    expect(proposalTask!.title).toBe("Test App · Paywall: düzeltme");
    expect(proposalTask!.description).toContain("Test App · Paywall için düzeltme istendi.");
    expect(proposalTask!.description).toContain("Parçayı iptal etme, görevi kapatma; sunucu izin vermez.");
    expect(opened.body.proposal.brief).toMatchObject({ intent: "fix" });
    for (const [entityId, action] of [
      [piece.issueId, "issue.created"],
      [piece.issueId, "creative_item.created"],
      [productId, "design_screen.proposal_opened"],
    ] as const) {
      const [row] = await activity(entityId, action);
      expect(row!.details, action).toMatchObject({ intent: "fix" });
    }

    // Joining with another intent changes nothing.
    const joined = await say(screen.id, decider(), { body: "Aslında yeni bir düzen olsun", intent: "change" });
    expect(joined.status, JSON.stringify(joined.body)).toBe(201);
    expect(joined.body.openedProposal).toBe(false);
    expect((await proposalOf(screen.id)).brief).toMatchObject({ intent: "fix" });
    // An unknown intent is refused by the schema.
    expect((await say(screen.id, decider(), { body: "?", intent: "redesign" })).status).toBe(400);

    const other = await newScreen("Ayarlar");
    const change = await say(other.id, decider(), { body: "Ayarlar yeni düzende olsun", intent: "change" });
    expect(change.status, JSON.stringify(change.body)).toBe(201);
    const changePiece = await proposalOf(other.id);
    expect(changePiece.brief).toEqual({ goal: "Ayarlar: Ayarlar yeni düzende olsun", intent: "change" });
    const [changeTask] = await db.select().from(issues).where(eq(issues.id, changePiece.issueId));
    expect(changeTask!.title).toBe("Test App · Ayarlar: tasarım değişikliği");
    expect(changeTask!.description).not.toContain("Parçayı iptal etme");

    // The screens say which kind their open proposal is.
    const list = (await request(app(decider())).get(`/api/projects/${productId}/design-screens`)).body as DesignScreensResponse;
    expect(list.screens.find((entry) => entry.id === screen.id)?.openProposal).toMatchObject({ id: piece.id, intent: "fix" });
    expect(list.screens.find((entry) => entry.id === other.id)?.openProposal).toMatchObject({ id: changePiece.id, intent: "change" });
    const { version } = await postRevision(piece.id, piece.issueId, "Paywall onarıldı");
    const detail = (await request(app(decider())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(detail.screen.openProposal).toMatchObject({ intent: "fix" });
    expect(detail.revisions.find((entry) => entry.versionId === version.id)?.proposal).toMatchObject({ intent: "fix" });
  });

  it("needs a reason to reject a design card, also one made before the flag; other cards keep a plain no", async () => {
    const fixScreen = await newScreen("Giriş");
    await say(fixScreen.id, decider(), { body: "Giriş düğmesi kaymış" }).expect(201);
    const fix = await proposalOf(fixScreen.id);
    const fixCard = await postRevision(fix.id, fix.issueId, "Düğme yerine döndü");
    const [fixInteraction] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, fixCard.version.decisionInteractionId));
    expect(fixInteraction!.title).toBe("Test App · Giriş: düzeltme v1");
    expect(fixInteraction!.payload).toMatchObject({
      acceptLabel: "Onayla",
      rejectLabel: "Düzelt",
      rejectRequiresReason: true,
      rejectReasonLabel: "Neden? Tasarımcı bir sonraki sürümü buna göre hazırlar.",
    });
    const changeScreen = await newScreen("Profil");
    await say(changeScreen.id, decider(), { body: "Profil yeni düzende olsun", intent: "change" }).expect(201);
    const change = await proposalOf(changeScreen.id);
    const changeCard = await postRevision(change.id, change.issueId, "Yeni düzen");
    const [changeInteraction] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, changeCard.version.decisionInteractionId));
    expect(changeInteraction!.payload).toMatchObject({ rejectLabel: "Reddet", rejectRequiresReason: true });

    for (const body of [{}, { reason: "   " }, { decisionChangesRequested: true }]) {
      const res = await reject(fix.issueId, fixCard.version.decisionInteractionId, body);
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("design_reject_reason_required");
    }
    // A card made before the flag (its payload has none) is held to the same rule.
    await db
      .update(issueThreadInteractions)
      .set({ payload: { version: 1, prompt: card.question, acceptLabel: "Onayla", rejectLabel: "Düzelt" } as never })
      .where(eq(issueThreadInteractions.id, changeCard.version.decisionInteractionId));
    const old = await reject(change.issueId, changeCard.version.decisionInteractionId, {});
    expect(old.status, JSON.stringify(old.body)).toBe(422);
    expect(old.body.code).toBe("design_reject_reason_required");
    for (const id of [fixCard.version.decisionInteractionId, changeCard.version.decisionInteractionId]) {
      const [row] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, id));
      expect(row!.status).toBe("pending");
    }

    // The Decision Center says which kind each card is and asks for the reason, the old card too.
    const center = (await request(app(decider())).get(`/api/companies/${companyId}/decision-center?view=all`)).body as DecisionCenterResponse;
    const fixItem = center.items.find((item) => item.subjectId === fixCard.version.decisionInteractionId);
    const oldItem = center.items.find((item) => item.subjectId === changeCard.version.decisionInteractionId);
    expect(fixItem).toMatchObject({ designCard: true, designIntent: "fix", payload: { rejectRequiresReason: true } });
    expect(oldItem).toMatchObject({
      designCard: true,
      designIntent: "change",
      payload: { rejectRequiresReason: true, rejectReasonLabel: "Neden? Tasarımcı bir sonraki sürümü buna göre hazırlar." },
    });
    // The piece page asks for it too.
    const pieceDetail = (await request(app(decider())).get(`/api/creative-items/${change.id}`)).body as {
      versions: Array<{ decision: { rejectRequiresReason: boolean } | null }>;
    };
    expect(pieceDetail.versions[0]!.decision?.rejectRequiresReason).toBe(true);

    // A plain question on another task keeps its reasonless "no", and is no design card in the list.
    const plain = await task({ title: "Sıradan soru", assigneeAgentId: pmId });
    const [question] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId,
        issueId: plain.id,
        kind: "request_confirmation",
        status: "pending",
        payload: { version: 1, prompt: "Devam edilsin mi?" } as never,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
      })
      .returning();
    const plainCenter = (await request(app(owner())).get(`/api/companies/${companyId}/decision-center?view=all`)).body as DecisionCenterResponse;
    const plainItem = plainCenter.items.find((item) => item.subjectId === question!.id);
    expect(plainItem?.designCard).toBeUndefined();
    expect((plainItem?.payload as Record<string, unknown> | undefined)?.rejectRequiresReason).toBeUndefined();
    const plainNo = await reject(plain.id, question!.id, {}, owner());
    expect(plainNo.status, JSON.stringify(plainNo.body)).toBe(200);

    // A creative (non-design) piece's card is unchanged.
    const creativeTask = await task({ title: "Kampanya görseli", assigneeAgentId: designerId, status: "in_progress" });
    const creative = await request(app(owner()))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({ issueId: creativeTask.id, kind: "creative", stage: "draft" });
    expect(creative.status, JSON.stringify(creative.body)).toBe(201);
    const creativeVersion = await request(app(agent(designerId, designerRunId)))
      .post(`/api/creative-items/${creative.body.id}/versions`)
      .send({ attachmentId: await attach(creativeTask.id), decisionCard: card });
    expect(creativeVersion.status, JSON.stringify(creativeVersion.body)).toBe(201);
    const [creativeInteraction] = await db
      .select()
      .from(issueThreadInteractions)
      .where(eq(issueThreadInteractions.id, creativeVersion.body.decisionInteractionId));
    expect(creativeInteraction!.payload).toMatchObject({ version: 1, prompt: card.question, acceptLabel: "Onayla", rejectLabel: "Düzelt" });
    expect((creativeInteraction!.payload as Record<string, unknown>).rejectRequiresReason).toBeUndefined();
  });

  it("keeps a rejected fix open with the reason on its task; a rejected change is left as before", async () => {
    const screen = await newScreen("Ödeme");
    await say(screen.id, decider(), { body: "Ödeme ekranı bozuk" }).expect(201);
    const piece = await proposalOf(screen.id);
    const { version } = await postRevision(piece.id, piece.issueId, "Ödeme onarıldı");
    // The designer had moved the piece on; the rejection brings it back to revision.
    await db.update(creativeItems).set({ stage: "draft" }).where(eq(creativeItems.id, piece.id));
    wakeup.mockClear();
    const res = await reject(piece.issueId, version.decisionInteractionId, { reason: "Fiyat satırı hâlâ taşıyor" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [row] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece.id));
    expect(row!.stage).toBe("revision");
    const [moved] = (await activity(piece.issueId, "creative_item.updated"))
      .filter((entry) => (entry.details as Record<string, unknown>).source === "design_fix_rejected");
    expect(moved!.details).toMatchObject({ stage: "revision", previousStage: "draft", versionId: version.id });
    const comments = await db.select().from(issueComments).where(eq(issueComments.issueId, piece.issueId));
    const reasonComment = comments.find((comment) => comment.body.includes("Fiyat satırı hâlâ taşıyor"));
    expect(reasonComment).toMatchObject({ authorUserId: users.decider });
    expect(reasonComment!.body).toContain("Düzeltme v1 reddedildi.");
    const [logged] = (await activity(piece.issueId, "issue.comment_added"))
      .filter((entry) => (entry.details as Record<string, unknown>).source === "design_fix_rejected");
    expect(logged).toMatchObject({ actorId: users.decider, details: expect.objectContaining({ commentId: reasonComment!.id, creativeItemId: piece.id }) });
    // One wake for the designer: the card's own continuation, which carries the reason.
    expect(wakeup.mock.calls.filter(([agentId]) => agentId === designerId)).toHaveLength(1);
    // The screen's history shows the version with its verdict, the reason and who gave it.
    const detail = (await request(app(decider())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(detail.revisions.find((entry) => entry.versionId === version.id)).toMatchObject({
      verdict: "rejected",
      decisionNote: "Fiyat satırı hâlâ taşıyor",
      decidedByName: "decider",
      isCurrent: false,
    });
    expect(detail.revisions.at(-1)).toMatchObject({ kind: "baseline", isCurrent: true });

    // A change: the rejection changes nothing on the server, and the designer may close it as before.
    const other = await newScreen("Bildirim");
    await say(other.id, decider(), { body: "Bildirim yeni düzende", intent: "change" }).expect(201);
    const change = await proposalOf(other.id);
    const changeCard = await postRevision(change.id, change.issueId, "Yeni düzen");
    expect((await reject(change.issueId, changeCard.version.decisionInteractionId, { reason: "Gerek yok" })).status).toBe(200);
    expect((await db.select().from(issueComments).where(eq(issueComments.issueId, change.issueId)))
      .some((comment) => comment.body.includes("Gerek yok"))).toBe(false);
    const designer = await designerOn(change.issueId);
    try {
      expect((await request(app(designer.actor)).patch(`/api/creative-items/${change.id}`).send({ stage: "cancelled" })).status).toBe(200);
      const closed = await request(app(designer.actor)).patch(`/api/issues/${change.issueId}`).send({ status: "done", comment: "Kapatıldı" });
      expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    } finally {
      await designer.done();
    }
  });

  it("refuses an agent closing an open fix, and lets people, a question and an approved fix through", async () => {
    const screen = await newScreen("Sunucular");
    await say(screen.id, decider(), { body: "Sunucu listesi bozuk" }).expect(201);
    const piece = await proposalOf(screen.id);
    const { version } = await postRevision(piece.id, piece.issueId, "Liste onarıldı");
    await reject(piece.issueId, version.decisionInteractionId, { reason: "Bayraklar eksik" }).expect(200);
    const designer = await designerOn(piece.issueId);
    try {
      const expectOpenFix = (res: request.Response) => {
        expect(res.status, JSON.stringify(res.body)).toBe(403);
        expect(res.body.code).toBe("design_fix_open");
      };
      expectOpenFix(await request(app(designer.actor)).patch(`/api/creative-items/${piece.id}`).send({ stage: "cancelled" }));
      expectOpenFix(await request(app(designer.actor)).patch(`/api/creative-items/${piece.id}`).send({ stage: "finished" }));
      expectOpenFix(
        await request(app(designer.actor))
          .post(`/api/creative-items/${piece.id}/versions`)
          .send({ stage: "cancelled", note: "bırakıyorum" }),
      );
      for (const status of ["done", "cancelled"]) {
        expectOpenFix(await request(app(designer.actor)).patch(`/api/issues/${piece.issueId}`).send({ status }));
      }
      // Other changes of the task still go through.
      expect((await request(app(designer.actor)).patch(`/api/issues/${piece.issueId}`).send({ priority: "high" })).status).toBe(200);
      const [still] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece.id));
      expect(still!.stage).toBe("revision");

      // The approval race: the newest card was accepted, the hook has not moved the piece on yet.
      const next = await postRevision(piece.id, piece.issueId, "Bayraklar eklendi");
      await db
        .update(issueThreadInteractions)
        .set({ status: "accepted", resolvedByUserId: users.decider, result: { version: 1, outcome: "accepted" } as never })
        .where(eq(issueThreadInteractions.id, next.version.decisionInteractionId));
      const racing = await request(app(designer.actor)).patch(`/api/issues/${piece.issueId}`).send({ status: "done", comment: "Onaylandı" });
      expect(racing.status, JSON.stringify(racing.body)).toBe(200);
    } finally {
      await designer.done();
    }

    // People cancel a fix: a decider closes the piece and its task.
    const second = await newScreen("Ayar listesi");
    await say(second.id, decider(), { body: "Ayar listesi bozuk" }).expect(201);
    const secondPiece = await proposalOf(second.id);
    await postRevision(secondPiece.id, secondPiece.issueId, "Onarıldı");
    expect((await request(app(decider())).patch(`/api/creative-items/${secondPiece.id}`).send({ stage: "cancelled" })).status).toBe(200);
    const personClose = await request(app(decider())).patch(`/api/issues/${secondPiece.issueId}`).send({ status: "cancelled" });
    expect(personClose.status, JSON.stringify(personClose.body)).toBe(200);

    // A fix with no version yet (the message was a question): its agent may close it.
    const question = await newScreen("Yazı tipi");
    await say(question.id, decider(), { body: "Bu ekrandaki yazı tipi ne?" }).expect(201);
    const questionPiece = await proposalOf(question.id);
    const answering = await designerOn(questionPiece.issueId);
    try {
      expect((await request(app(answering.actor)).patch(`/api/creative-items/${questionPiece.id}`).send({ stage: "cancelled" })).status).toBe(200);
      const answered = await request(app(answering.actor)).patch(`/api/issues/${questionPiece.issueId}`).send({ status: "done", comment: "Inter" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    } finally {
      await answering.done();
    }

    // A proposal from before intents keeps the old rules.
    const legacyTask = await task({ title: "Eski öneri", projectId: productId, assigneeAgentId: designerId });
    const [legacy] = await db
      .insert(creativeItems)
      .values({ companyId, issueId: legacyTask.id, kind: "design", projectId: productId, stage: "revision", brief: { goal: "Eski" } })
      .returning();
    await db.insert(creativeVersions).values({
      companyId,
      creativeItemId: legacy!.id,
      versionNumber: 1,
      stage: "revision",
      attachmentId: await attach(legacyTask.id),
      createdByAgentId: designerId,
    });
    const legacyRun = await designerOn(legacyTask.id);
    try {
      expect((await request(app(legacyRun.actor)).patch(`/api/creative-items/${legacy!.id}`).send({ stage: "cancelled" })).status).toBe(200);
      const legacyClose = await request(app(legacyRun.actor)).patch(`/api/issues/${legacyTask.id}`).send({ status: "done" });
      expect(legacyClose.status, JSON.stringify(legacyClose.body)).toBe(200);
    } finally {
      await legacyRun.done();
    }
  });

  it("makes an approved fix the screen's current picture and keeps the replaced one in its history", async () => {
    const screen = await newScreen("Ana ekran");
    await say(screen.id, decider(), { body: "Bağlan düğmesi bozuk" }).expect(201);
    const piece = await proposalOf(screen.id);
    const first = await postRevision(piece.id, piece.issueId, "Düğme onarıldı");
    await reject(piece.issueId, first.version.decisionInteractionId, { reason: "Renk yanlış" }).expect(200);
    const second = await postRevision(piece.id, piece.issueId, "Renk düzeldi");
    const accept = await request(app(decider()))
      .post(`/api/issues/${piece.issueId}/interactions/${second.version.decisionInteractionId}/accept`)
      .send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);

    const [screenRow] = await db.select().from(designScreens).where(eq(designScreens.id, screen.id));
    expect(screenRow).toMatchObject({
      currentAttachmentId: second.attachmentId,
      currentVersionLabel: "Öneri 1 · v2",
      lastProposalItemId: piece.id,
    });
    const [approved] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece.id));
    expect(approved!.stage).toBe("final");
    expect(approved!.buildIssueId).toBeTruthy();
    expect(approved!.brief).toMatchObject({
      goal: "Ana ekran: Bağlan düğmesi bozuk",
      intent: "fix",
      replacedBaseline: { attachmentId: screen.baseline, versionLabel: "5.0.8", replacedAt: expect.any(String) },
    });
    const [logged] = await activity(productId, "design_screen.updated").then((rows) =>
      rows.filter((row) => (row.details as Record<string, unknown>).source === "design_fix_approved"));
    expect(logged).toMatchObject({
      actorId: users.decider,
      details: expect.objectContaining({
        screenId: screen.id,
        creativeItemId: piece.id,
        versionId: second.version.id,
        previousAttachmentId: screen.baseline,
        previousVersionLabel: "5.0.8",
        currentAttachmentId: second.attachmentId,
        currentVersionLabel: "Öneri 1 · v2",
      }),
    });

    // The history: both versions, the approved one is current; the replaced picture stays, no baseline entry.
    const detail = (await request(app(decider())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(detail.revisions.map((entry) => [entry.kind, entry.isCurrent])).toEqual([
      ["version", true],
      ["version", false],
      ["replaced", false],
    ]);
    expect(detail.revisions[1]).toMatchObject({ versionId: first.version.id, verdict: "rejected", decisionNote: "Renk yanlış" });
    expect(detail.revisions[2]).toMatchObject({
      key: `replaced:${piece.id}`,
      label: "5.0.8",
      proposal: null,
      attachment: { id: screen.baseline, contentType: "image/png" },
    });
    expect(detail.screen.current).toMatchObject({ attachmentId: second.attachmentId, versionLabel: "Öneri 1 · v2" });

    // The replaced picture and the task holding it are not deleted.
    const deletePicture = await request(app(owner())).delete(`/api/attachments/${screen.baseline}`);
    expect(deletePicture.status, JSON.stringify(deletePicture.body)).toBe(409);
    expect(deletePicture.body.code).toBe("attachment_in_design_history");
    const deleteHolder = await request(app(owner())).delete(`/api/issues/${screen.holderId}`);
    expect(deleteHolder.status, JSON.stringify(deleteHolder.body)).toBe(409);
    expect(deleteHolder.body.code).toBe("attachment_in_design_history");

    // A brief update keeps the server-owned keys, whatever the body says.
    const patched = await request(app(owner()))
      .patch(`/api/creative-items/${piece.id}`)
      .send({ brief: { goal: "Yeni hedef", intent: "change", replacedBaseline: { attachmentId: second.attachmentId, versionLabel: null, replacedAt: new Date().toISOString() } } });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    const [kept] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece.id));
    expect(kept!.brief).toEqual({ goal: "Yeni hedef", intent: "fix", replacedBaseline: (approved!.brief as Record<string, unknown>).replacedBaseline });
    const erased = await request(app(owner())).patch(`/api/creative-items/${piece.id}`).send({ brief: { goal: "Yalnız hedef" } });
    expect(erased.status).toBe(200);
    expect((await db.select().from(creativeItems).where(eq(creativeItems.id, piece.id)))[0]!.brief).toMatchObject({
      goal: "Yalnız hedef",
      intent: "fix",
      replacedBaseline: { attachmentId: screen.baseline },
    });
    // A new piece cannot bring a replaced picture of its own.
    const forged = await request(app(owner()))
      .post(`/api/companies/${companyId}/creative-items`)
      .send({
        issueId: (await task({ title: "Sahte geçmiş", projectId: productId })).id,
        kind: "design",
        brief: { goal: "x", intent: "fix", replacedBaseline: { attachmentId: second.attachmentId, versionLabel: null, replacedAt: new Date().toISOString() } },
      });
    expect(forged.status, JSON.stringify(forged.body)).toBe(201);
    expect((await db.select().from(creativeItems).where(eq(creativeItems.id, forged.body.id)))[0]!.brief).toEqual({ goal: "x", intent: "fix" });
  });

  it("leaves the screen's picture alone when a design change is approved", async () => {
    const screen = await newScreen("Karşılama");
    await say(screen.id, decider(), { body: "Karşılama yeni düzende", intent: "change" }).expect(201);
    const piece = await proposalOf(screen.id);
    const { version } = await postRevision(piece.id, piece.issueId, "Yeni düzen");
    const accept = await request(app(decider()))
      .post(`/api/issues/${piece.issueId}/interactions/${version.decisionInteractionId}/accept`)
      .send({});
    expect(accept.status, JSON.stringify(accept.body)).toBe(200);
    const [screenRow] = await db.select().from(designScreens).where(eq(designScreens.id, screen.id));
    expect(screenRow).toMatchObject({ currentAttachmentId: screen.baseline, currentVersionLabel: "5.0.8" });
    const [approved] = await db.select().from(creativeItems).where(eq(creativeItems.id, piece.id));
    expect(approved!.stage).toBe("final");
    expect((approved!.brief as Record<string, unknown>).replacedBaseline).toBeUndefined();
    const detail = (await request(app(decider())).get(`/api/design-screens/${screen.id}`)).body as DesignScreenDetail;
    expect(detail.revisions.map((entry) => [entry.kind, entry.isCurrent])).toEqual([
      ["version", false],
      ["baseline", true],
    ]);
  });
});
