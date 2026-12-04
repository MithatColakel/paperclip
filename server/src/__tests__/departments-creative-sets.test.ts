import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Fork (creative sets, owner 2026-12-04): a version that is a set of pictures (an App Store screenshot set),
// the deciders' look at each picture, comments on one picture, and an `ok` that stays on a picture that comes
// back unchanged. Same harness as departments-design-fix.test.ts.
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
  heartbeatRuns,
  issueAttachments,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import type { CreativeItemDetail, CreativeItemsResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import { creativeService, departmentService } from "../services/departments/index.js";
import { mediaCopyLabel, setReviewComment } from "../services/departments/creative-sets.js";
import { pieceCommentCopy } from "../services/departments/piece-comments.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const card = {
  question: "İsrail mağaza görselleri bu haliyle kullanılsın mı?",
  what: "5 görsel İngilizce, 5 görsel İbranice; ekranlar 7.6 sürümünün simülatör görüntüleri.",
  why: "İsrail kampanyasında reklama dokunan az.",
  ifYes: "Görseller mağaza testine girer.",
  ifNo: "İşaretlediğiniz görseller yeniden yapılır.",
};

describe("creative set texts", () => {
  it("lists the pictures to fix, the noted ones, the fine ones and the unseen ones for the designer", () => {
    const text = setReviewComment({
      versionNumber: 2,
      outcome: "rejected",
      reason: null,
      pictures: [
        { name: "görsel 1 · en", verdict: "ok", notes: [] },
        { name: "görsel 2 · en", verdict: "fix", notes: ["Yamuk", "Kaymış"] },
        { name: "görsel 1 · he", verdict: null, notes: [] },
      ],
    });
    expect(text.startsWith("Set v2 reddedildi.\n\nDüzeltilecek görseller:\n- görsel 2 · en: \"Yamuk\"; \"Kaymış\"")).toBe(true);
    expect(text).toContain("Tamam: görsel 1 · en\nBakılmadı: görsel 1 · he");
    expect(text).not.toContain("Notlu görseller");
  });

  it("names one picture of a set in a task copy", () => {
    expect(mediaCopyLabel({ position: 2, locale: "he", label: null })).toBe("görsel 3 · he");
    expect(mediaCopyLabel({ position: 0, locale: null, label: "Tek dokunuş" })).toBe("görsel Tek dokunuş");
    expect(pieceCommentCopy({ kind: "creative", body: "Telefon yamuk", versionLabel: "v1", mediaLabel: "görsel 2 · en", pinX: 0.5, pinY: 0.25 }))
      .toBe("Kreatif sohbeti (v1; görsel 2 · en; görselde %50 / %25): Telefon yamuk");
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres creative set tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("creative sets: set versions, picture verdicts, picture comments (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const deleteObject = vi.fn(async () => undefined);

  const companyId = randomUUID();
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}` };
  const pmId = randomUUID();
  const designerId = randomUUID();
  const designerRunId = randomUUID();
  let productId = "";

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-creative-sets-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: "Creative sets test",
      issuePrefix: `S${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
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
    ]);
    await db.insert(heartbeatRuns).values({ id: designerRunId, companyId, agentId: designerId, status: "succeeded", contextSnapshot: {} });
    await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "teknoloji", userId: users.owner, role: "decider" },
        { roomKey: "kreatif", userId: users.decider, role: "decider" },
        { roomKey: "kreatif", userId: users.member, role: "member" },
      ],
      leads: [{ roomKey: "teknoloji", agentId: pmId }],
    });
    const [product] = await db.insert(projects).values({ companyId, name: "Test App" }).returning();
    productId = product!.id;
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
  const decider = () => board(users.decider, "operator");
  const member = () => board(users.member, "operator");
  const designer = () => agent(designerId, designerRunId);

  let taskSequence = 0;
  async function task(values: Partial<typeof issues.$inferInsert> = {}) {
    taskSequence += 1;
    const [row] = await db
      .insert(issues)
      .values({
        companyId,
        title: `Mağaza seti ${taskSequence}`,
        status: "in_progress",
        priority: "medium",
        identifier: `CS-${taskSequence}`,
        projectId: productId,
        assigneeAgentId: designerId,
        ...values,
      })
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

  async function newPiece() {
    const work = await task();
    const piece = await creativeService(db).create(companyId, {
      issueId: work.id,
      projectId: productId,
      format: "app_store_screenshots",
      channel: "app_store",
      brief: { goal: "İsrail'de reklama dokunan artsın" },
    });
    return { work, piece };
  }

  function postSet(itemId: string, media: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
    return request(app(designer())).post(`/api/creative-items/${itemId}/versions`).send({ media, ...extra });
  }

  function mark(mediaId: string, actor: Record<string, unknown>, body: Record<string, unknown>) {
    return request(app(actor)).put(`/api/creative-version-media/${mediaId}/verdict`).send(body);
  }

  async function detail(itemId: string) {
    const res = await request(app(decider())).get(`/api/creative-items/${itemId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as CreativeItemDetail;
  }

  it("stores a set version in order, with the first picture as the version's picture and the card's pictures", async () => {
    const { work, piece } = await newPiece();
    const en1 = await attach(work.id);
    const en2 = await attach(work.id);
    const he1 = await attach(work.id);
    const res = await postSet(
      piece.id,
      [
        { attachmentId: en1, label: "1", locale: "en-GB", device: "iphone-6.9", caption: "Ana ekran, bağlı (7.6 simülatör)" },
        { attachmentId: en2, label: "2", locale: "en-GB", device: "iphone-6.9" },
        { attachmentId: he1, label: "1", locale: "he", device: "iphone-6.9" },
      ],
      { note: "İlk set", decisionCard: card },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.attachmentId).toBe(en1);

    const body = await detail(piece.id);
    const [version] = body.versions;
    expect(version!.attachment?.id).toBe(en1);
    expect(version!.media.map((entry) => [entry.position, entry.attachment.id, entry.locale, entry.label])).toEqual([
      [0, en1, "en-GB", "1"],
      [1, en2, "en-GB", "2"],
      [2, he1, "he", "1"],
    ]);
    expect(version!.media[0]).toMatchObject({
      device: "iphone-6.9",
      caption: "Ana ekran, bağlı (7.6 simülatör)",
      verdict: null,
      verdictCarried: false,
      commentCount: 0,
    });
    // The card shows the set's pictures, the first one first.
    expect(version!.decision?.card?.media?.map((entry) => entry.attachmentId)).toEqual([en1, en2, he1]);

    const list = (await request(app(decider())).get(`/api/companies/${companyId}/creative-items`)).body as CreativeItemsResponse;
    const summary = list.items.find((entry) => entry.id === piece.id);
    expect(summary?.latestVersionSet).toEqual({
      count: 3,
      okCount: 0,
      fixCount: 0,
      first: [
        { attachmentId: en1, url: `/api/attachments/${en1}/content`, locale: "en-GB", label: "1" },
        { attachmentId: en2, url: `/api/attachments/${en2}/content`, locale: "en-GB", label: "2" },
        { attachmentId: he1, url: `/api/attachments/${he1}/content`, locale: "he", label: "1" },
      ],
    });
  });

  it("refuses a set with a picture twice, a picture of another task, a non-picture or another first picture", async () => {
    const { work, piece } = await newPiece();
    const a = await attach(work.id);
    const b = await attach(work.id);
    const other = await task();
    const foreign = await attach(other.id);
    const video = await attach(work.id, "video/mp4");

    const twice = await postSet(piece.id, [{ attachmentId: a }, { attachmentId: a }]);
    expect(twice.status).toBe(422);
    expect(twice.body.details.code).toBe("creative_set_duplicate");
    const outside = await postSet(piece.id, [{ attachmentId: a }, { attachmentId: foreign }]);
    expect(outside.status).toBe(422);
    expect(outside.body.details).toMatchObject({ code: "creative_set_attachment_invalid", attachmentIds: [foreign] });
    const notPicture = await postSet(piece.id, [{ attachmentId: a }, { attachmentId: video }]);
    expect(notPicture.status).toBe(422);
    expect(notPicture.body.details.code).toBe("creative_set_not_image");
    const cover = await postSet(piece.id, [{ attachmentId: a }, { attachmentId: b }], { attachmentId: b });
    expect(cover.status).toBe(422);
    expect(cover.body.details.code).toBe("creative_set_cover_mismatch");
    // One picture is not a set.
    expect((await postSet(piece.id, [{ attachmentId: a }])).status).toBe(400);
    expect((await detail(piece.id)).versions).toHaveLength(0);
  });

  it("lets the deciders mark each picture; notes stay on the piece while the card waits, then go to the designer", async () => {
    const { work, piece } = await newPiece();
    const ids = [await attach(work.id), await attach(work.id), await attach(work.id)];
    const posted = await postSet(
      piece.id,
      ids.map((attachmentId, index) => ({ attachmentId, label: String(index + 1), locale: "en-GB" })),
      { decisionCard: card },
    );
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const v1 = (await detail(piece.id)).versions[0]!;
    const [first, second, third] = v1.media;

    // People who decide only: no agent, no member of the room who does not decide.
    const byAgent = await mark(first!.id, designer(), { verdict: "ok" });
    expect(byAgent.status).toBe(403);
    expect(byAgent.body.details.code).toBe("creative_media_people_only");
    const byMember = await mark(first!.id, member(), { verdict: "ok" });
    expect(byMember.status).toBe(403);
    expect(byMember.body.details.code).toBe("creative_media_deciders_only");

    expect((await mark(first!.id, decider(), { verdict: "ok" })).status).toBe(200);
    const fixed = await mark(second!.id, decider(), { verdict: "fix", note: "Telefon yamuk duruyor", pinX: 0.4, pinY: 0.6 });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    expect(fixed.body).toMatchObject({ verdict: "fix", commentId: expect.any(String) });
    // A plain comment on the third picture while the card waits.
    const note = await request(app(decider()))
      .post(`/api/creative-items/${piece.id}/comments`)
      .send({ body: "Başlık biraz küçük", mediaId: third!.id, pinX: 0.5, pinY: 0.1 });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    expect(note.body).toMatchObject({ versionId: v1.id, mediaId: third!.id });

    // Nothing reached the task or woke the designer yet: the answer will.
    expect(await db.select().from(issueComments).where(eq(issueComments.issueId, work.id))).toEqual([]);
    expect(wakeup).not.toHaveBeenCalled();

    const after = (await detail(piece.id)).versions[0]!;
    expect(after.media.map((entry) => [entry.verdict, entry.commentCount])).toEqual([["ok", 0], ["fix", 1], [null, 1]]);
    expect(after.media[0]!.verdictByName).toBe("decider");
    const pinned = await db.select().from(creativeComments).where(eq(creativeComments.mediaId, second!.id));
    expect(pinned).toEqual([expect.objectContaining({ body: "Telefon yamuk duruyor", pinX: 0.4, pinY: 0.6, versionId: v1.id })]);
    const [log] = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, work.id), eq(activityLog.action, "creative_item.media_verdict_set")));
    expect(log!.details).toMatchObject({ creativeItemId: piece.id, versionNumber: 1, position: 0, verdict: "ok" });

    // A picture of another piece is refused.
    const other = await newPiece();
    const stray = await request(app(decider()))
      .post(`/api/creative-items/${other.piece.id}/comments`)
      .send({ body: "?", mediaId: first!.id });
    expect(stray.status).toBe(422);
    expect(stray.body.details.code).toBe("creative_media_invalid");

    // The decider asks for changes; the designer brings v2 with the ok picture unchanged.
    const rejected = await request(app(decider()))
      .post(`/api/issues/${work.id}/interactions/${v1.decisionInteractionId}/reject`)
      .send({ reason: "2. görseli düzeltin", decisionChangesRequested: true });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    // The designer's task gets the deciders' look at each picture, as the decider.
    const review = (await db.select().from(issueComments).where(eq(issueComments.issueId, work.id)))
      .find((comment) => comment.body.startsWith("Set v1"));
    expect(review?.authorUserId).toBe(users.decider);
    expect(review?.body).toContain("Set v1 değişiklik istendi. Gerekçe: 2. görseli düzeltin");
    expect(review?.body).toContain('Düzeltilecek görseller:\n- görsel 2 · en-GB: "Telefon yamuk duruyor"');
    expect(review?.body).toContain('Notlu görseller:\n- görsel 3 · en-GB: "Başlık biraz küçük"');
    expect(review?.body).toContain("Tamam: görsel 1 · en-GB");
    const [reviewLog] = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, work.id), eq(activityLog.action, "issue.comment_added")));
    expect(reviewLog?.details).toMatchObject({ source: "creative_set_review", fixCount: 1, outcome: "changes_requested" });
    wakeup.mockClear();
    const redone = await attach(work.id);
    const v2posted = await postSet(
      piece.id,
      [
        { attachmentId: ids[0]!, label: "1", locale: "en-GB" },
        { attachmentId: redone, label: "2", locale: "en-GB" },
        { attachmentId: ids[2]!, label: "3", locale: "en-GB" },
      ],
      { decisionCard: card },
    );
    expect(v2posted.status, JSON.stringify(v2posted.body)).toBe(201);
    const v2 = (await detail(piece.id)).versions[0]!;
    expect(v2.versionNumber).toBe(2);
    // The ok picture stays ok; the one marked fix and the one nobody marked are looked at again.
    expect(v2.media.map((entry) => [entry.attachment.id, entry.verdict, entry.verdictCarried])).toEqual([
      [ids[0], "ok", true],
      [redone, null, false],
      [ids[2], null, false],
    ]);
    // Only the newest version's pictures are marked.
    const old = await mark(third!.id, decider(), { verdict: "ok" });
    expect(old.status).toBe(409);
    expect(old.body.details.code).toBe("creative_media_old_version");
  });

  it("copies a note on a picture to the task and wakes the designer when no card waits", async () => {
    const { work, piece } = await newPiece();
    const ids = [await attach(work.id), await attach(work.id)];
    const posted = await postSet(piece.id, ids.map((attachmentId, index) => ({ attachmentId, locale: "he", label: String(index + 1) })));
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const [, secondPicture] = (await detail(piece.id)).versions[0]!.media;
    const res = await mark(secondPicture!.id, decider(), { verdict: "fix", note: "Sayfa sağa kaymış", pinX: 0.9, pinY: 0.5 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [copy] = await db.select().from(issueComments).where(eq(issueComments.issueId, work.id));
    expect(copy!.body).toBe("Kreatif sohbeti (v1; görsel 2 · he; görselde %90 / %50): Sayfa sağa kaymış");
    expect(wakeup).toHaveBeenCalledTimes(1);
    expect(wakeup.mock.calls[0]![0]).toBe(designerId);
    // No pending cards were made for this version.
    expect(await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.issueId, work.id))).toEqual([]);
  });
});
