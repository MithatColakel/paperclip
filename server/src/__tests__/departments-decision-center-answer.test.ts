import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  approvals,
  assets,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  issueApprovals,
  issueAttachments,
  issueThreadInteractions,
  issues,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import type { DecisionCenterItem, DecisionCenterResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { approvalRoutes } from "../routes/approvals.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import { approvalReadSqlCondition, issueReadSqlCondition } from "../services/authorization.js";
import { decisionViewerAccess } from "../services/departments/decision-routing.js";
import { decisionRoutingService, departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (UI tour B, cards-and-list): every card says whether the viewer may
 * answer it where it is shown (the rule the answer routes apply), carries its
 * pictures, keeps private tasks' questions away from people who may not read
 * them, and every way of answering records how the routed decision ended.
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

describe("decisionViewerAccess", () => {
  const companyId = randomUUID();

  it("lets members who may write answer, and the local board skip the room check", () => {
    expect(decisionViewerAccess(board("u-1", companyId, "operator") as never, companyId)).toEqual({ canWrite: true, skipsRouteCheck: false });
    expect(decisionViewerAccess(board("u-1", companyId, "viewer") as never, companyId)).toEqual({ canWrite: false, skipsRouteCheck: false });
    expect(decisionViewerAccess({ type: "board", source: "local_implicit", userId: "local-board" } as never, companyId)).toEqual({
      canWrite: true,
      skipsRouteCheck: true,
    });
    expect(
      decisionViewerAccess({ ...board("u-1", companyId, "viewer"), isInstanceAdmin: true } as never, companyId),
    ).toEqual({ canWrite: true, skipsRouteCheck: false });
  });

  it("gives nothing to another company's member, an inactive member or an agent", () => {
    expect(decisionViewerAccess(board("u-1", randomUUID()) as never, companyId).canWrite).toBe(false);
    expect(
      decisionViewerAccess(
        { ...board("u-1", companyId), memberships: [{ companyId, status: "suspended", membershipRole: "owner" }] } as never,
        companyId,
      ).canWrite,
    ).toBe(false);
    expect(decisionViewerAccess({ type: "agent", agentId: randomUUID(), companyId } as never, companyId).canWrite).toBe(false);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres decision center tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

/** The size of every test attachment; the content route's stand-in storage sends as many bytes. */
const ATTACHMENT_BYTES = 1024;

const card = (question: string, media?: Array<{ attachmentId: string; caption?: string | null }>) => ({
  question,
  what: "Yeni ekranın ilk hali hazır.",
  why: "Eski ekran yeni kurala uymuyor.",
  ifYes: "Ekran bu haliyle yapılır.",
  ifNo: "Notunla yeni bir hali gelir.",
  ...(media ? { media } : {}),
});

describeEmbeddedPostgres("decision center: who answers, pictures and privacy (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const companyId = randomUUID();
  const users = {
    owner: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    reader: `u-${randomUUID()}`,
  };
  const chatAgentId = randomUUID();
  const ids = {
    task: randomUUID(),
    otherTask: randomUUID(),
    privateTask: randomUUID(),
    chatTask: randomUUID(),
  };
  const rooms: Record<string, string> = {};
  let sequence = 0;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-decision-center-answer-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: "Decision center test",
      issuePrefix: `C${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.reader, status: "active", membershipRole: "viewer" },
    ]);
    await db.insert(agents).values({ id: chatAgentId, companyId, name: "Sohbet ajanı", role: "pm", status: "idle" });
    const list = await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
        { roomKey: "teknoloji", userId: users.owner, role: "decider" },
        { roomKey: "pazarlama", userId: users.decider, role: "decider" },
        { roomKey: "kreatif", userId: users.decider, role: "decider" },
      ],
      leads: [],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    await db.insert(issues).values([
      { id: ids.task, companyId, title: "Açılış ekranı", status: "todo", priority: "medium", identifier: "DC-1" },
      { id: ids.otherTask, companyId, title: "Başka iş", status: "todo", priority: "medium", identifier: "DC-2" },
      {
        id: ids.privateTask,
        companyId,
        title: "Gizli fiyat işi",
        status: "todo",
        priority: "medium",
        identifier: "DC-3",
        visibility: "private",
        createdByUserId: users.owner,
      },
      {
        id: ids.chatTask,
        companyId,
        title: "Sohbet",
        status: "todo",
        priority: "medium",
        identifier: "DC-4",
        assigneeAgentId: chatAgentId,
        conversationAgentId: chatAgentId,
        conversationUserId: users.member,
        conversationState: "active",
      },
    ]);
    await db.update(issues).set({ privacyRootIssueId: ids.privateTask }).where(eq(issues.id, ids.privateTask));
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Actor, storage: unknown = {}) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", issueRoutes(db, storage as any, {}));
    testApp.use("/api", approvalRoutes(db));
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use(errorHandler);
    return testApp;
  }

  async function question(input: {
    issueId?: string;
    kind?: string;
    payload?: Record<string, unknown>;
    route?: { category: string; departmentKey: string; deciders: string[]; card?: Record<string, unknown> } | null;
    addresseeUserId?: string | null;
    createdByUserId?: string | null;
    policy?: "human_only" | "not_creator" | "anyone";
  }) {
    sequence += 1;
    const issueId = input.issueId ?? ids.task;
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId,
        issueId,
        kind: input.kind ?? "request_confirmation",
        status: "pending",
        title: `Soru ${sequence}`,
        payload: (input.payload ?? { version: 1, prompt: `Soru ${sequence}?` }) as never,
        addresseeUserId: input.addresseeUserId ?? null,
        createdByUserId: input.createdByUserId ?? null,
        requestedResolverPolicy: input.policy ?? "human_only",
        effectiveResolverPolicy: input.policy ?? "human_only",
      })
      .returning({ id: issueThreadInteractions.id });
    let routeId: string | null = null;
    if (input.route) {
      const [route] = await db
        .insert(decisionRoutes)
        .values({
          companyId,
          subjectKind: "interaction",
          subjectId: row!.id,
          issueId,
          departmentId: rooms[input.route.departmentKey]!,
          category: input.route.category,
          card: (input.route.card ?? null) as never,
          deciderUserIds: input.route.deciders,
          deadlineAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        })
        .returning({ id: decisionRoutes.id });
      routeId = route!.id;
    }
    return { id: row!.id, issueId, routeId };
  }

  const marketingRoute = (cardValue?: Record<string, unknown>) => ({
    category: "marketing",
    departmentKey: "pazarlama",
    deciders: [users.decider],
    card: cardValue,
  });

  async function approval(input: {
    type?: string;
    payload?: Record<string, unknown>;
    route?: { category: string; departmentKey: string; deciders: string[]; issueId?: string; card?: Record<string, unknown> } | null;
  }) {
    const [row] = await db
      .insert(approvals)
      .values({
        companyId,
        type: input.type ?? "request_board_approval",
        status: "pending",
        payload: (input.payload ?? { title: "Bütçe artsın mı?" }) as never,
      })
      .returning({ id: approvals.id });
    let routeId: string | null = null;
    if (input.route) {
      const [route] = await db
        .insert(decisionRoutes)
        .values({
          companyId,
          subjectKind: "approval",
          subjectId: row!.id,
          issueId: input.route.issueId ?? null,
          departmentId: rooms[input.route.departmentKey]!,
          category: input.route.category,
          card: (input.route.card ?? null) as never,
          deciderUserIds: input.route.deciders,
        })
        .returning({ id: decisionRoutes.id });
      routeId = route!.id;
    }
    return { id: row!.id, routeId };
  }

  async function attachment(issueId: string, contentType: string, originalFilename = "ekran.png") {
    const [asset] = await db
      .insert(assets)
      .values({
        companyId,
        provider: "local_disk",
        objectKey: `decision-center/${randomUUID()}`,
        contentType,
        byteSize: ATTACHMENT_BYTES,
        sha256: randomUUID().replace(/-/g, ""),
        originalFilename,
      })
      .returning({ id: assets.id });
    const [row] = await db.insert(issueAttachments).values({ companyId, issueId, assetId: asset!.id }).returning({ id: issueAttachments.id });
    return row!.id;
  }

  async function centerFor(userId: string, membershipRole = "owner"): Promise<DecisionCenterResponse> {
    const actor = board(userId, companyId, membershipRole);
    return decisionRoutingService(db).center(companyId, userId, "all", {
      readCondition: await issueReadSqlCondition(db, actor as never),
      viewer: decisionViewerAccess(actor as never, companyId),
    });
  }

  function find(response: DecisionCenterResponse, subjectId: string): DecisionCenterItem | undefined {
    return response.items.find((item) => item.subjectId === subjectId);
  }

  async function routeOutcome(routeId: string) {
    const [row] = await db.select({ outcome: decisionRoutes.outcome }).from(decisionRoutes).where(eq(decisionRoutes.id, routeId));
    return row?.outcome ?? null;
  }

  it("lets a routed card's deciders and the owner answer it, and marks the owner's answer", async () => {
    const routed = await question({ route: marketingRoute(card("Kış bildirimi Cuma gitsin mi?")) });
    const asDecider = find(await centerFor(users.decider, "operator"), routed.id)!;
    expect(asDecider).toMatchObject({ isMine: true, viewerCanAnswer: true, answeringAsOwner: false });
    const asOwner = find(await centerFor(users.owner), routed.id)!;
    expect(asOwner).toMatchObject({ isMine: false, viewerCanAnswer: true, answeringAsOwner: true });
    const asMember = find(await centerFor(users.member, "operator"), routed.id)!;
    expect(asMember).toMatchObject({ isMine: false, viewerCanAnswer: false, answeringAsOwner: false });

    // The server agrees: the member is refused, the owner is let through.
    const refused = await request(app(board(users.member, companyId, "operator")))
      .post(`/api/issues/${routed.issueId}/interactions/${routed.id}/reject`)
      .send({ reason: "Hayır" });
    expect(refused.status, refused.text).toBe(403);
    expect(refused.body).toMatchObject({ code: "decision_department_mismatch" });
    const answered = await request(app(board(users.owner, companyId)))
      .post(`/api/issues/${routed.issueId}/interactions/${routed.id}/accept`)
      .send({});
    expect(answered.status, answered.text).toBe(200);
    expect(await routeOutcome(routed.routeId!)).toBe("approved");
  });

  it("keeps a card addressed to its decider away from the owner, as the answer routes do", async () => {
    const addressed = await question({ route: marketingRoute(), addresseeUserId: users.decider });
    expect(find(await centerFor(users.owner), addressed.id)).toMatchObject({ viewerCanAnswer: false, answeringAsOwner: false });
    expect(find(await centerFor(users.decider, "operator"), addressed.id)).toMatchObject({ viewerCanAnswer: true });
    const refused = await request(app(board(users.owner, companyId)))
      .post(`/api/issues/${addressed.issueId}/interactions/${addressed.id}/accept`)
      .send({});
    expect(refused.status, refused.text).toBe(403);
  });

  it("lets any member who may write answer an unrouted question, unless it keeps its creator out", async () => {
    const open = await question({ route: null, policy: "anyone" });
    expect(find(await centerFor(users.member, "operator"), open.id)).toMatchObject({ isMine: false, viewerCanAnswer: true, answeringAsOwner: false });
    expect(find(await centerFor(users.owner), open.id)).toMatchObject({ isMine: true, viewerCanAnswer: true, answeringAsOwner: false });
    // A read-only member sees it but may not answer it.
    expect(find(await centerFor(users.reader, "viewer"), open.id)).toMatchObject({ viewerCanAnswer: false });

    const ownQuestion = await question({ route: null, policy: "not_creator", createdByUserId: users.member });
    expect(find(await centerFor(users.member, "operator"), ownQuestion.id)).toMatchObject({ viewerCanAnswer: false });
    expect(find(await centerFor(users.owner), ownQuestion.id)).toMatchObject({ viewerCanAnswer: true });

    // A direct chat's question is answered only by the person the chat belongs to.
    const chat = await question({ route: null, issueId: ids.chatTask, policy: "anyone" });
    expect(find(await centerFor(users.owner), chat.id)).toMatchObject({ viewerCanAnswer: false });
    expect(find(await centerFor(users.member, "operator"), chat.id)).toMatchObject({ viewerCanAnswer: true });
  });

  it("reads write access from the membership when the caller passes no actor", async () => {
    const routed = await question({ route: { category: "marketing", departmentKey: "pazarlama", deciders: [users.reader] } });
    const routing = decisionRoutingService(db);
    const asReader = (await routing.center(companyId, users.reader, "mine")).items.find((item) => item.subjectId === routed.id);
    // A decider with read-only access still may not answer.
    expect(asReader).toMatchObject({ isMine: true, viewerCanAnswer: false });
    const asOwner = (await routing.center(companyId, users.owner, "all")).items.find((item) => item.subjectId === routed.id);
    expect(asOwner).toMatchObject({ viewerCanAnswer: true, answeringAsOwner: true });
    // The local board answers every routed card without being its decider or the owner.
    const asLocalBoard = (
      await routing.center(companyId, "local-board", "all", { viewer: { canWrite: true, skipsRouteCheck: true } })
    ).items.find((item) => item.subjectId === routed.id);
    expect(asLocalBoard).toMatchObject({ viewerCanAnswer: true, answeringAsOwner: false });
  });

  it("answers approvals by the same rule and names a hire's agent without its payload", async () => {
    const routed = await approval({ route: { category: "budget", departmentKey: "pazarlama", deciders: [users.decider] } });
    expect(find(await centerFor(users.decider, "operator"), routed.id)).toMatchObject({ viewerCanAnswer: true, answeringAsOwner: false });
    expect(find(await centerFor(users.owner), routed.id)).toMatchObject({ viewerCanAnswer: true, answeringAsOwner: true });
    expect(find(await centerFor(users.member, "operator"), routed.id)).toMatchObject({ viewerCanAnswer: false });

    const hire = await approval({
      type: "hire_agent",
      payload: {
        name: "  Tasarım Ajanı  ",
        title: "Tasarımcı",
        adapterType: "process",
        adapterConfig: { command: "secret-tool --token abc" },
      },
    });
    const hireItem = find(await centerFor(users.member, "operator"), hire.id)!;
    expect(hireItem).toMatchObject({ kind: "hire_agent", hireAgentName: "Tasarım Ajanı", payload: {}, viewerCanAnswer: true, media: [] });
    expect(JSON.stringify(hireItem)).not.toContain("secret-tool");
    expect(find(await centerFor(users.member, "operator"), routed.id)?.hireAgentName).toBeNull();
  });

  it("shows a card's own pictures with their captions, in its order, read once for every card", async () => {
    const image = await attachment(ids.task, "image/png");
    const video = await attachment(ids.task, "video/mp4");
    const foreign = await attachment(ids.otherTask, "image/jpeg");
    const routed = await question({
      route: marketingRoute(
        card("Açılış ekranı bu olsun mu?", [
          { attachmentId: video, caption: "  15 sn dikey  " },
          { attachmentId: foreign, caption: "Başka işin görseli" },
          { attachmentId: image, caption: null },
          { attachmentId: video, caption: "Aynı video" },
        ]),
      ),
    });
    const item = find(await centerFor(users.decider, "operator"), routed.id)!;
    expect(item.media).toEqual([
      { attachmentId: video, url: `/api/attachments/${video}/content`, contentType: "video/mp4", caption: "15 sn dikey" },
      { attachmentId: image, url: `/api/attachments/${image}/content`, contentType: "image/png", caption: null },
    ]);
    // A card with no pictures has an empty list.
    const plain = await question({ route: marketingRoute(card("Metin değişsin mi?")) });
    expect(find(await centerFor(users.decider, "operator"), plain.id)?.media).toEqual([]);
  });

  it("plays a video stored with a generic type, with the type the content route serves it with", async () => {
    // Uploads sent without a type (curl -F, an agent) are stored as a generic type.
    const files = [
      await attachment(ids.task, "application/octet-stream", "tanitim.mp4"),
      await attachment(ids.task, "binary/octet-stream", "klip.webm"),
      await attachment(ids.task, "application/x-binary", "Cekim.MOV"),
      await attachment(ids.task, "application/octet-stream", "notlar.bin"),
      await attachment(ids.task, "Image/PNG; charset=binary", "ekran.png"),
    ];
    const routed = await question({
      route: marketingRoute(card("Tanıtım videosu bu olsun mu?", files.map((attachmentId) => ({ attachmentId })))),
    });
    const media = find(await centerFor(users.decider, "operator"), routed.id)!.media!;
    expect(media.map((entry) => entry.contentType)).toEqual([
      "video/mp4",
      "video/webm",
      "video/quicktime",
      "application/octet-stream",
      "image/png",
    ]);

    // The card says what the browser gets: the content route serves each file with the same type.
    const storage = {
      getObject: async () => ({ stream: Readable.from([Buffer.alloc(ATTACHMENT_BYTES)]), contentLength: ATTACHMENT_BYTES }),
    };
    const reader = app(board(users.decider, companyId, "operator"), storage);
    for (const entry of media) {
      const served = await request(reader).get(entry.url);
      expect(served.status, entry.attachmentId).toBe(200);
      expect(served.headers["content-type"], entry.attachmentId).toBe(entry.contentType);
    }
  });

  it("keeps a private task's questions and pictures away from people who may not read it", async () => {
    const privateQuestion = await question({ issueId: ids.privateTask, route: marketingRoute(card("Gizli fiyat değişsin mi?")) });
    const privatePicture = await attachment(ids.privateTask, "image/png");
    const privateApproval = await approval({
      route: {
        category: "pricing",
        departmentKey: "pazarlama",
        deciders: [users.decider],
        issueId: ids.privateTask,
        card: card("Gizli fiyat onayı", [{ attachmentId: privatePicture, caption: "Fiyat tablosu" }]),
      },
    });

    const asOwner = await centerFor(users.owner);
    expect(find(asOwner, privateQuestion.id)).toBeTruthy();
    expect(find(asOwner, privateApproval.id)?.media).toHaveLength(1);

    const asDecider = await centerFor(users.decider, "operator");
    expect(find(asDecider, privateQuestion.id)).toBeUndefined();
    expect(asDecider.counts.all).toBe(asOwner.counts.all - 1);
    expect(asDecider.counts.byDepartment.pazarlama).toBe((asOwner.counts.byDepartment.pazarlama ?? 0) - 1);
    // Approvals are listed as before, but without the private task's picture.
    expect(find(asDecider, privateApproval.id)?.media).toEqual([]);
    expect(JSON.stringify(asDecider)).not.toContain("Gizli fiyat değişsin mi?");

    // The route applies the same filter.
    const routeAsDecider = await request(app(board(users.decider, companyId, "operator"))).get(
      `/api/companies/${companyId}/decision-center?view=all`,
    );
    expect(routeAsDecider.status, routeAsDecider.text).toBe(200);
    expect(routeAsDecider.text).not.toContain(privateQuestion.id);
    expect((routeAsDecider.body as DecisionCenterResponse).items.every((item) => typeof item.viewerCanAnswer === "boolean")).toBe(true);
    const routeAsOwner = await request(app(board(users.owner, companyId))).get(`/api/companies/${companyId}/decision-center?view=all`);
    expect(routeAsOwner.text).toContain(privateQuestion.id);
    const mineAsDecider = await request(app(board(users.decider, companyId, "operator"))).get(
      `/api/companies/${companyId}/decision-center?view=mine`,
    );
    expect((mineAsDecider.body as DecisionCenterResponse).items.some((item) => item.subjectId === privateQuestion.id)).toBe(false);
  });

  // Fork (UI tour B, history-and-integration): approval privacy, as the approval routes judge it.
  it("leaves out an approval linked to a private task for someone who may not read it, and counts it for those who may", async () => {
    const linked = await approval({
      route: { category: "pricing", departmentKey: "pazarlama", deciders: [users.decider], issueId: ids.privateTask },
      payload: { title: "Gizli fiyat tablosu onayı" },
    });
    await db.insert(issueApprovals).values({ companyId, issueId: ids.privateTask, approvalId: linked.id });

    const asOwner = await centerFor(users.owner);
    expect(find(asOwner, linked.id)).toMatchObject({ subjectKind: "approval", viewerCanAnswer: true });

    const routeAsDecider = await request(app(board(users.decider, companyId, "operator"))).get(
      `/api/companies/${companyId}/decision-center?view=all`,
    );
    expect(routeAsDecider.status, routeAsDecider.text).toBe(200);
    const body = routeAsDecider.body as DecisionCenterResponse;
    expect(body.items.some((item) => item.subjectId === linked.id)).toBe(false);
    expect(routeAsDecider.text).not.toContain("Gizli fiyat tablosu onayı");
    const routeAsOwner = (await request(app(board(users.owner, companyId))).get(`/api/companies/${companyId}/decision-center?view=all`))
      .body as DecisionCenterResponse;
    expect(routeAsOwner.items.some((item) => item.subjectId === linked.id)).toBe(true);
    // The approval and the private task's question are both left out of the decider's counts.
    expect(body.counts.all).toBe(routeAsOwner.counts.all - 2);
    expect(body.counts.byDepartment.pazarlama).toBe((routeAsOwner.counts.byDepartment.pazarlama ?? 0) - 2);
    // `view=mine`: the decider decides it, but may not read it, so it is not theirs to see either.
    const mine = (await request(app(board(users.decider, companyId, "operator"))).get(`/api/companies/${companyId}/decision-center?view=mine`))
      .body as DecisionCenterResponse;
    expect(mine.items.some((item) => item.subjectId === linked.id)).toBe(false);
    // The approval route agrees: the approval does not exist for them.
    const refused = await request(app(board(users.decider, companyId, "operator"))).post(`/api/approvals/${linked.id}/approve`).send({});
    expect(refused.status, refused.text).toBe(404);

    // One approval read by its id (the decision detail's item) keeps the same rule.
    const routing = decisionRoutingService(db);
    const deciderActor = board(users.decider, companyId, "operator");
    const single = await routing.center(companyId, users.decider, "all", {
      approvalIds: [linked.id],
      readCondition: await issueReadSqlCondition(db, deciderActor as never),
      approvalReadCondition: await approvalReadSqlCondition(db, deciderActor as never),
      viewer: decisionViewerAccess(deciderActor as never, companyId),
    });
    expect(single.items).toEqual([]);
    const ownerActor = board(users.owner, companyId);
    const singleForOwner = await routing.center(companyId, users.owner, "all", {
      approvalIds: [linked.id],
      readCondition: await issueReadSqlCondition(db, ownerActor as never),
      approvalReadCondition: await approvalReadSqlCondition(db, ownerActor as never),
      viewer: decisionViewerAccess(ownerActor as never, companyId),
    });
    // Only that approval, and no questions.
    expect(singleForOwner.items.map((item) => item.subjectId)).toEqual([linked.id]);
  });

  // Final review: the task page reads its own task's questions, not the company's whole list.
  it("lists one task's open questions only when asked for that task, under the same privacy rule", async () => {
    const onTask = await question({ issueId: ids.task, route: marketingRoute(card("Bu görevde düğme eklensin mi?")) });
    const elsewhere = await question({ issueId: ids.otherTask, route: marketingRoute(card("Başka görevde renk değişsin mi?")) });
    const privateOne = await question({ issueId: ids.privateTask, route: marketingRoute(card("Gizli görevde fiyat değişsin mi?")) });
    const someApproval = await approval({ route: { category: "budget", departmentKey: "pazarlama", deciders: [users.decider] } });
    const path = (issueId: string) => `/api/companies/${companyId}/decision-center?view=all&issueId=${issueId}`;

    const res = await request(app(board(users.decider, companyId, "operator"))).get(path(ids.task));
    expect(res.status, res.text).toBe(200);
    const body = res.body as DecisionCenterResponse;
    expect(body.items.some((item) => item.subjectId === onTask.id)).toBe(true);
    // Only that task's questions: no other task, and no approvals.
    expect(body.items.every((item) => item.subjectKind === "interaction" && item.issue?.id === ids.task)).toBe(true);
    expect(res.text).not.toContain(elsewhere.id);
    expect(res.text).not.toContain(someApproval.id);
    expect(body.counts.all).toBe(body.items.length);
    // The item is the one the whole list has (same answer rule).
    const whole = (await request(app(board(users.decider, companyId, "operator"))).get(`/api/companies/${companyId}/decision-center?view=all`))
      .body as DecisionCenterResponse;
    expect(body.items.find((item) => item.subjectId === onTask.id)).toEqual(whole.items.find((item) => item.subjectId === onTask.id));

    // A private task the decider may not read gives nothing; its owner sees it.
    const hidden = await request(app(board(users.decider, companyId, "operator"))).get(path(ids.privateTask));
    expect(hidden.status, hidden.text).toBe(200);
    expect((hidden.body as DecisionCenterResponse).items).toEqual([]);
    expect(hidden.text).not.toContain(privateOne.id);
    const forOwner = await request(app(board(users.owner, companyId))).get(path(ids.privateTask));
    expect(forOwner.text).toContain(privateOne.id);

    // A malformed task id is the caller's mistake.
    const malformed = await request(app(board(users.decider, companyId, "operator"))).get(path("not-a-uuid"));
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("invalid_id");
  });

  // Fork (UI tour B, history-and-integration): a release page's cards say who may answer from the request's actor.
  it("judges who may answer a release's cards from the request's actor, as the Decision Center does", async () => {
    const releaseId = randomUUID();
    await db.insert(roadmapItems).values({ id: releaseId, companyId, kind: "release", title: "Sürüm 2.0", status: "in_progress" });
    await db.insert(roadmapItemIssues).values({ companyId, roadmapItemId: releaseId, issueId: ids.otherTask, kind: "release" });
    const open = await question({ issueId: ids.otherTask, route: null, policy: "anyone" });
    const cardOf = async (actor: Actor) => {
      const res = await request(app(actor)).get(`/api/roadmap-items/${releaseId}`);
      expect(res.status, res.text).toBe(200);
      return (res.body as { decisions: DecisionCenterItem[] }).decisions.find((item) => item.subjectId === open.id);
    };
    // An instance admin without a membership row may answer it (the answer routes let them write) ...
    const admin: Actor = { ...board(`u-${randomUUID()}`, companyId), memberships: [], isInstanceAdmin: true };
    expect(await cardOf(admin)).toMatchObject({ viewerCanAnswer: true });
    // ... and a read-only member may not, as before.
    expect(await cardOf(board(users.reader, companyId, "viewer"))).toMatchObject({ viewerCanAnswer: false });
    expect(await cardOf(board(users.member, companyId, "operator"))).toMatchObject({ viewerCanAnswer: true });
  });

  describe("every way of answering records the routed decision's outcome", () => {
    it("records item verdicts, a checkbox confirmation and accepted task suggestions", async () => {
      const deciderApp = app(board(users.decider, companyId, "operator"));
      const decider = () => request(deciderApp);

      const verdicts = await question({
        kind: "request_item_verdicts",
        payload: {
          version: 1,
          prompt: "Hangi maddeler düzeltilsin?",
          items: [
            { id: "a", label: "Başlık" },
            { id: "b", label: "Ekran görüntüsü" },
          ],
        },
        route: marketingRoute(),
      });
      const verdictsRes = await decider()
        .post(`/api/issues/${verdicts.issueId}/interactions/${verdicts.id}/verdicts`)
        .send({ verdicts: [{ id: "a", verdict: "approve" }, { id: "b", verdict: "approve" }] });
      expect(verdictsRes.status, verdictsRes.text).toBe(200);
      expect(await routeOutcome(verdicts.routeId!)).toBe("approved");

      const checkbox = await question({
        kind: "request_checkbox_confirmation",
        payload: {
          version: 1,
          prompt: "Test adımları geçti mi?",
          options: [
            { id: "install", label: "Kurulum" },
            { id: "connect", label: "Bağlantı" },
          ],
        },
        route: marketingRoute(),
      });
      const checkboxRes = await decider()
        .post(`/api/issues/${checkbox.issueId}/interactions/${checkbox.id}/accept`)
        .send({ selectedOptionIds: ["install", "connect"] });
      expect(checkboxRes.status, checkboxRes.text).toBe(200);
      expect(await routeOutcome(checkbox.routeId!)).toBe("approved");

      const suggestions = await question({
        kind: "suggest_tasks",
        payload: { version: 1, tasks: [{ clientKey: "copy", title: "Bildirim metnini yaz" }] },
        route: marketingRoute(),
      });
      const suggestionsRes = await decider()
        .post(`/api/issues/${suggestions.issueId}/interactions/${suggestions.id}/accept`)
        .send({ selectedClientKeys: ["copy"] });
      expect(suggestionsRes.status, suggestionsRes.text).toBe(200);
      expect(await routeOutcome(suggestions.routeId!)).toBe("approved");
    });

    it("records a question's answers, a plain no and a change note", async () => {
      const deciderApp = app(board(users.decider, companyId, "operator"));
      const decider = () => request(deciderApp);
      const asked = await question({
        kind: "ask_user_questions",
        payload: {
          version: 1,
          questions: [{ id: "variant", prompt: "Hangisi?", selectionMode: "single", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }],
        },
        route: marketingRoute(),
      });
      const askedRes = await decider()
        .post(`/api/issues/${asked.issueId}/interactions/${asked.id}/respond`)
        .send({ answers: [{ questionId: "variant", optionIds: ["b"] }] });
      expect(askedRes.status, askedRes.text).toBe(200);
      expect(await routeOutcome(asked.routeId!)).toBe("answered");

      const no = await question({ route: marketingRoute() });
      expect((await decider().post(`/api/issues/${no.issueId}/interactions/${no.id}/reject`).send({})).status).toBe(200);
      expect(await routeOutcome(no.routeId!)).toBe("rejected");

      const change = await question({ route: marketingRoute() });
      const changeRes = await decider()
        .post(`/api/issues/${change.issueId}/interactions/${change.id}/reject`)
        .send({ reason: "Fiyat satırı büyüsün", decisionChangesRequested: true });
      expect(changeRes.status, changeRes.text).toBe(200);
      expect(await routeOutcome(change.routeId!)).toBe("changes_requested");
    });

    it("reads a cancelled question's ending from the question, as every outcome reader does", async () => {
      const deciderApp = app(board(users.decider, companyId, "operator"));
      const asked = await question({
        kind: "ask_user_questions",
        payload: {
          version: 1,
          questions: [{ id: "variant", prompt: "Hangisi?", selectionMode: "single", options: [{ id: "a", label: "A" }] }],
        },
        route: marketingRoute(),
      });
      // "Cancel question" in Paperclip's controls.
      const cancelled = await request(deciderApp).post(`/api/issues/${asked.issueId}/interactions/${asked.id}/cancel`).send({});
      expect(cancelled.status, cancelled.text).toBe(200);
      // The cancel route stores nothing in the column (no departments hook there) ...
      expect(await routeOutcome(asked.routeId!)).toBeNull();
      // ... and the readers take the ending from the question itself (effectiveDecisionOutcome).
      const outcomes = await request(deciderApp).get(`/api/issues/${asked.issueId}/decision-outcomes`);
      expect(outcomes.status, outcomes.text).toBe(200);
      const entry = (outcomes.body as { decisions: Array<{ subjectId: string; outcome: string | null }> }).decisions.find(
        (decision) => decision.subjectId === asked.id,
      );
      expect(entry).toMatchObject({ outcome: "cancelled" });
    });

    it("records an approval's approve, reject and change note through the approvals routes", async () => {
      const deciderApp = app(board(users.decider, companyId, "operator"));
      const decider = () => request(deciderApp);
      const route = { category: "budget", departmentKey: "pazarlama", deciders: [users.decider] };

      const yes = await approval({ route });
      const yesRes = await decider().post(`/api/approvals/${yes.id}/approve`).send({});
      expect(yesRes.status, yesRes.text).toBe(200);
      expect(await routeOutcome(yes.routeId!)).toBe("approved");

      const no = await approval({ route });
      const noRes = await decider().post(`/api/approvals/${no.id}/reject`).send({});
      expect(noRes.status, noRes.text).toBe(200);
      expect(await routeOutcome(no.routeId!)).toBe("rejected");

      const change = await approval({ route });
      const changeRes = await decider().post(`/api/approvals/${change.id}/request-revision`).send({ decisionNote: "Yarısı olsun" });
      expect(changeRes.status, changeRes.text).toBe(200);
      expect(await routeOutcome(change.routeId!)).toBe("changes_requested");

      // The owner answering someone else's approval is let through and recorded too.
      const owners = await approval({ route });
      const ownerRes = await request(app(board(users.owner, companyId))).post(`/api/approvals/${owners.id}/approve`).send({});
      expect(ownerRes.status, ownerRes.text).toBe(200);
      expect(await routeOutcome(owners.routeId!)).toBe("approved");
      // Someone outside the room is refused, as the card says.
      const outsider = await approval({ route });
      const outsiderRes = await request(app(board(users.member, companyId, "operator"))).post(`/api/approvals/${outsider.id}/approve`).send({});
      expect(outsiderRes.status, outsiderRes.text).toBe(403);
      expect(await routeOutcome(outsider.routeId!)).toBeNull();
    });
  });
});
