import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  departmentProjects,
  departments,
  heartbeatRuns,
  issueLabels,
  issueRelations,
  issueWaitReasons,
  issues,
  labels,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import type { IssueReleaseTagsResponse } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import { releaseWorkRoutes } from "../routes/release-work.js";
import { releaseLabelsService } from "../services/departments/release-labels.js";
import { roadmapService } from "../services/departments/roadmap.js";
import { issueService } from "../services/issues.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

type Db = ReturnType<typeof createDb>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping release-work tests: ${embeddedPostgresSupport.reason ?? "embedded Postgres unavailable"}`);
}

const BOARD_USER = `board-${randomUUID().slice(0, 8)}`;

function boardActor(companyId: string): Express.Request["actor"] {
  return {
    type: "board",
    userId: BOARD_USER,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: true,
    source: "local_implicit",
  } as Express.Request["actor"];
}

function agentActor(companyId: string, agentId: string): Express.Request["actor"] {
  return { type: "agent", agentId, companyId, source: "agent_key", runId: null } as unknown as Express.Request["actor"];
}

function viewerActor(companyId: string): Express.Request["actor"] {
  return {
    type: "board",
    userId: `viewer-${randomUUID().slice(0, 8)}`,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole: "viewer", status: "active" }],
    isInstanceAdmin: false,
    source: "session",
  } as Express.Request["actor"];
}

function createApp(db: Db, actor: Express.Request["actor"]) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = actor;
    next();
  });
  // Same order as app.ts: the release-work router runs before the departments routes.
  app.use("/api", releaseWorkRoutes(db));
  app.use("/api", departmentRoutes(db));
  app.use("/api", issueRoutes(db, {} as never));
  app.use(errorHandler);
  return app;
}

describeEmbeddedPostgres("release labels, the blocked rule and blocked waits (release-work)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const nonce = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  const prefix = `R${nonce}`;
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const projectId = randomUUID();
  const serverProjectId = randomUUID();
  const roomId = randomUUID();
  const agentId = randomUUID();
  const secondAgentId = randomUUID();
  const otherAgentId = randomUUID();
  let issueNumber = 0;

  async function createIssue(values: Partial<typeof issues.$inferInsert> = {}) {
    issueNumber += 1;
    const [row] = await db
      .insert(issues)
      .values({
        companyId,
        projectId,
        title: `Görev ${issueNumber}`,
        status: "todo",
        priority: "medium",
        identifier: `${prefix}-${issueNumber}`,
        issueNumber,
        responsibleUserId: BOARD_USER,
        ...values,
      })
      .returning();
    return row!;
  }

  async function labelIdsOf(issueId: string) {
    const rows = await db.select({ labelId: issueLabels.labelId }).from(issueLabels).where(eq(issueLabels.issueId, issueId));
    return rows.map((row) => row.labelId).sort();
  }

  async function activity(issueId: string, action: string) {
    return db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityId, issueId), eq(activityLog.action, action)))
      .orderBy(asc(activityLog.createdAt));
  }

  async function createRelease(title: string, label: string, extra: Record<string, unknown> = {}) {
    return roadmapService(db).create(
      companyId,
      { kind: "release", title, projectId, label, metadata: { platform: "ios" }, ...extra },
      { userId: BOARD_USER, agentId: null },
    );
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-release-work-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyId, name: "Sürüm testi", issuePrefix: prefix, requireBoardApprovalForNewAgents: false },
      { id: otherCompanyId, name: "Başka şirket", issuePrefix: `O${nonce}`, requireBoardApprovalForNewAgents: false },
    ]);
    await db.insert(authUsers).values({ id: BOARD_USER, name: "Mithat", email: `${BOARD_USER}@example.test`, createdAt: now, updatedAt: now });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: BOARD_USER,
      status: "active",
      membershipRole: "owner",
    });
    await db.insert(agents).values([
      { id: agentId, companyId, name: "SecurezoneiOS", role: "engineer", status: "idle" },
      { id: secondAgentId, companyId, name: "SecurefieldiOS", role: "engineer", status: "idle" },
      { id: otherAgentId, companyId: otherCompanyId, name: "Başka ajan", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: projectId, companyId, name: "Securezone" },
      { id: serverProjectId, companyId, name: "VPN-Node" },
    ]);
    await db.insert(departments).values({ id: roomId, companyId, key: "teknoloji", name: "Teknoloji", color: "#4338ca" });
    await db.insert(departmentProjects).values({ companyId, departmentId: roomId, projectId });
  }, 120_000);

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  describe("release labels", () => {
    it("creates the label with the version name and the room colour", async () => {
      const release = await createRelease("Securezone 5.0.8", "5.0.8");
      expect(release.issueLabelId).toBeTruthy();
      const [label] = await db.select().from(labels).where(eq(labels.id, release.issueLabelId!));
      expect(label).toMatchObject({ companyId, name: "Securezone iOS 5.0.8", color: "#4338ca" });
      const created = await db
        .select()
        .from(activityLog)
        .where(and(eq(activityLog.entityId, label!.id), eq(activityLog.action, "label.created")));
      expect(created).toHaveLength(1);
      expect(created[0]!.details).toMatchObject({ roadmapItemId: release.id, source: "release_label" });

      const server = await roadmapService(db).create(
        companyId,
        { kind: "release", title: "VPN-Node 3.1.8", projectId: serverProjectId, label: "3.1.8" },
        { userId: BOARD_USER, agentId: null },
      );
      const [serverLabel] = await db.select().from(labels).where(eq(labels.id, server.issueLabelId!));
      // No room for this product: slate.
      expect(serverLabel).toMatchObject({ name: "VPN-Node 3.1.8", color: "#64748b" });
    });

    it("adds the label on link, swaps it on a move (5.0.8 → 5.0.9) and removes it on unlink; own labels stay", async () => {
      const r508 = (await db.select().from(roadmapItems).where(eq(roadmapItems.label, "5.0.8")))[0]!;
      const r509 = await createRelease("Securezone 5.0.9", "5.0.9");
      const own = await issueService(db).createLabel(companyId, { name: "Acil", color: "#dc2626" });
      const task = await createIssue({ title: "Arapça Restore düğmesi" });
      await issueService(db).update(task.id, { labelIds: [own!.id] });
      const roadmap = roadmapService(db);

      await roadmap.setIssueItem(task, "release", r508.id, "Arapça Restore düğmesi tam görünür.");
      expect(await labelIdsOf(task.id)).toEqual([own!.id, r508.issueLabelId!].sort());
      const linkEntries = await activity(task.id, "issue.updated");
      expect(linkEntries.at(-1)!.details).toMatchObject({ source: "release_label", identifier: task.identifier });
      expect((linkEntries.at(-1)!.details as { changes: Record<string, unknown> }).changes).toHaveProperty("labelIds");

      await roadmap.setIssueItem(task, "release", r509.id);
      expect(await labelIdsOf(task.id)).toEqual([own!.id, r509.issueLabelId!].sort());
      const moves = await activity(task.id, "issue.release_changed");
      expect(moves.at(-1)!.details).toMatchObject({
        fromRelease: "Securezone iOS 5.0.8",
        toRelease: "Securezone iOS 5.0.9",
        changes: { release: { from: "Securezone iOS 5.0.8", to: "Securezone iOS 5.0.9" } },
      });
      // The summary moves with the task.
      const items = await roadmap.itemsOfIssue(task.id);
      expect(items).toEqual([expect.objectContaining({ id: r509.id, summary: "Arapça Restore düğmesi tam görünür." })]);

      await roadmap.setIssueItem(task, "release", null);
      expect(await labelIdsOf(task.id)).toEqual([own!.id]);
      expect((await activity(task.id, "issue.release_changed")).at(-1)!.details).toMatchObject({
        fromRelease: "Securezone iOS 5.0.9",
        toRelease: null,
      });
      // A campaign link leaves release labels alone.
      const campaign = await roadmap.create(companyId, { kind: "campaign", title: "Black Friday" }, { userId: BOARD_USER, agentId: null });
      await roadmap.setIssueItem(task, "campaign", campaign.id);
      expect(await labelIdsOf(task.id)).toEqual([own!.id]);
    });

    it("renames the label with the release and the sync puts the labels back in line with the roadmap", async () => {
      const roadmap = roadmapService(db);
      const release = await createRelease("Securezone 5.1", "5.1");
      const linked = await createIssue({ title: "Bağlı iş" });
      const stray = await createIssue({ title: "Etiketi elle eklenmiş iş" });
      await roadmap.setIssueItem(linked, "release", release.id, "Bağlı iş.");

      const renamed = await roadmap.update(release, { label: "5.1.1" });
      const [label] = await db.select().from(labels).where(eq(labels.id, renamed.issueLabelId!));
      expect(label!.name).toBe("Securezone iOS 5.1.1");
      expect(renamed.issueLabelId).toBe(release.issueLabelId);

      // Someone removed the label from the linked task and put it on another one.
      await issueService(db).update(linked.id, { labelIds: [] });
      await issueService(db).update(stray.id, { labelIds: [label!.id] });
      const result = await releaseLabelsService(db).syncCompany(companyId);
      const entry = result.releases.find((item) => item.roadmapItemId === release.id)!;
      expect(entry).toMatchObject({ label: "Securezone iOS 5.1.1", added: [linked.identifier], removed: [stray.identifier] });
      expect(await labelIdsOf(linked.id)).toEqual([label!.id]);
      expect(await labelIdsOf(stray.id)).toEqual([]);
      const removal = (await activity(stray.id, "issue.updated")).at(-1)!;
      expect(removal.details).toMatchObject({ source: "release_label", notInRelease: true });

      // The label was deleted: the next sync makes a new one and labels the task again.
      await db.delete(labels).where(eq(labels.id, label!.id));
      const again = await releaseLabelsService(db).syncCompany(companyId);
      const recreated = again.releases.find((item) => item.roadmapItemId === release.id)!;
      expect(recreated.labelCreated).toBe(true);
      expect(recreated.added).toEqual([linked.identifier]);
      expect(await labelIdsOf(linked.id)).toEqual([recreated.labelId]);

      // A second sync changes nothing.
      const idle = await releaseLabelsService(db).syncCompany(companyId);
      expect(idle.added + idle.removed).toBe(0);
    });

    it("adopts a plain label with the release name; a second release with the same name gets a number", async () => {
      const plain = await issueService(db).createLabel(companyId, { name: "Securezone iOS 6.0", color: "#000000" });
      const first = await createRelease("Securezone 6.0", "6.0");
      expect(first.issueLabelId).toBe(plain!.id);
      const [adopted] = await db.select().from(labels).where(eq(labels.id, plain!.id));
      expect(adopted!.color).toBe("#4338ca");
      const second = await createRelease("Securezone 6.0 (kopya)", "6.0");
      const [numbered] = await db.select().from(labels).where(eq(labels.id, second.issueLabelId!));
      expect(numbered!.name).toBe("Securezone iOS 6.0 (2)");
      // Every screen names each release like the label its tasks carry, the number included.
      const names = new Map(
        (await roadmapService(db).list(companyId, { kind: "release" })).items.map((item) => [item.id, item.displayLabel]),
      );
      expect(names.get(first.id)).toBe("Securezone iOS 6.0");
      expect(names.get(second.id)).toBe("Securezone iOS 6.0 (2)");
      expect((await roadmapService(db).detail(second.id))?.displayLabel).toBe("Securezone iOS 6.0 (2)");
    });

    it("puts the release label back when a person replaces the task's labels", async () => {
      const release = await createRelease("Securezone 6.1", "6.1");
      const task = await createIssue({ title: "Etiketleri değişen iş" });
      await roadmapService(db).setIssueItem(task, "release", release.id);
      const app = createApp(db, boardActor(companyId));
      const res = await request(app).patch(`/api/issues/${task.id}`).send({ labelIds: [] });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await labelIdsOf(task.id)).toEqual([release.issueLabelId!]);
    });

    it("keeps the platform (and so the label) when a patch changes other metadata", async () => {
      const release = await createRelease("Securezone 6.3", "6.3");
      const updated = await roadmapService(db).update(release, { metadata: { buildNumber: "4" } });
      expect(updated.metadata).toMatchObject({ platform: "ios", buildNumber: "4" });
      const [label] = await db.select().from(labels).where(eq(labels.id, updated.issueLabelId!));
      expect(label!.name).toBe("Securezone iOS 6.3");
    });

    it("names the caller of the departments link route as the actor of the label change", async () => {
      const release = await createRelease("Securezone 6.2", "6.2");
      const task = await createIssue({ title: "Arayüzden bağlanan iş" });
      const app = createApp(db, boardActor(companyId));
      const res = await request(app)
        .put(`/api/issues/${task.id}/roadmap-item`)
        .send({ kind: "release", roadmapItemId: release.id, summary: "Bu sürümde: arayüzden bağlandı." });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await labelIdsOf(task.id)).toEqual([release.issueLabelId!]);
      const [entry] = await activity(task.id, "issue.release_changed");
      expect(entry).toMatchObject({ actorType: "user", actorId: BOARD_USER });
    });
  });

  describe("the blocked rule (plan §7.10)", () => {
    let release!: Awaited<ReturnType<typeof createRelease>>;
    let otherRelease!: Awaited<ReturnType<typeof createRelease>>;

    beforeAll(async () => {
      release = await createRelease("Securezone 7.0", "7.0");
      otherRelease = await createRelease("Securezone 7.1", "7.1");
    });

    async function inRelease(title: string, item = release, values: Partial<typeof issues.$inferInsert> = {}) {
      const task = await createIssue({ title, ...values });
      await roadmapService(db).setIssueItem(task, "release", item.id, title);
      return task;
    }

    it("refuses to block a release task on a task of the same release, also when the blocker comes in the same request", async () => {
      const releaseTask = await inRelease("Securezone 7.0 cihaz testi");
      const done = await inRelease("Bitmiş iş");
      const app = createApp(db, boardActor(companyId));
      const res = await request(app)
        .patch(`/api/issues/${done.id}`)
        .send({ status: "blocked", blockedByIssueIds: [releaseTask.id] });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("release_wait_is_not_blocked");
      expect(res.body.error).toContain("bitti");
      expect(res.body.error).toContain("Securezone iOS 7.0");
      expect(res.body.details.params.blockers).toEqual([releaseTask.identifier]);
      expect(res.body.details.params.hiddenCount).toBe(0);
      // Work that is not finished yet: keep it in the queue with the blocker instead.
      expect(res.body.error).toContain("sırada bırak");
      expect(res.body.details.hint).toContain("keep the task todo");
      const [after] = await db.select().from(issues).where(eq(issues.id, done.id));
      expect(after!.status).toBe("todo");
      // The release tag stays.
      expect(await labelIdsOf(done.id)).toEqual([release.issueLabelId!]);
      const relations = await db.select().from(issueRelations).where(eq(issueRelations.relatedIssueId, done.id));
      expect(relations).toHaveLength(0);
    });

    it("refuses when an existing blocker is in the same release, and when one is added to a blocked task", async () => {
      const releaseTask = await inRelease("Securezone 7.0 TestFlight");
      const waiting = await inRelease("Eski yöntemle bekletilen iş");
      await issueService(db).update(waiting.id, { blockedByIssueIds: [releaseTask.id] });
      const app = createApp(db, boardActor(companyId));
      const res = await request(app).patch(`/api/issues/${waiting.id}`).send({ status: "blocked" });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("release_wait_is_not_blocked");

      const onDevice = await inRelease("Cihaz bekleyen iş");
      const blocked = await request(app)
        .patch(`/api/issues/${onDevice.id}`)
        .send({ status: "blocked", waitReason: { kind: "device", note: "Berna iPhone'u şarjda" } });
      expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
      const adding = await request(app).patch(`/api/issues/${onDevice.id}`).send({ blockedByIssueIds: [releaseTask.id] });
      expect(adding.status, JSON.stringify(adding.body)).toBe(422);
      expect(adding.body.code).toBe("release_wait_is_not_blocked");
    });

    it("refuses the same hold through the link path, from either side; a summary edit is not checked again", async () => {
      const roadmap = roadmapService(db);
      const app = createApp(db, boardActor(companyId));
      // A task blocked the old way, before it had a release, cannot join its blocker's release.
      const releaseTask = await inRelease("Securezone 7.0 RC");
      const old = await createIssue({ title: "Eski yöntemle bekleyen sürümsüz iş" });
      await request(app).patch(`/api/issues/${old.id}`).send({ status: "blocked", blockedByIssueIds: [releaseTask.id] }).expect(200);
      const joined = await request(app)
        .put(`/api/issues/${old.id}/roadmap-item`)
        .send({ kind: "release", roadmapItemId: release.id, summary: "Eski iş." });
      expect(joined.status, JSON.stringify(joined.body)).toBe(422);
      expect(joined.body.code).toBe("release_wait_is_not_blocked");
      expect(joined.body.details.params).toMatchObject({ release: "Securezone iOS 7.0", blockers: [releaseTask.identifier], link: true });
      expect(await roadmap.itemsOfIssue(old.id)).toEqual([]);
      expect(await labelIdsOf(old.id)).toEqual([]);
      // Another release is fine, and so is this release once the task is done.
      await roadmap.setIssueItem(old, "release", otherRelease.id);
      await request(app).patch(`/api/issues/${old.id}`).send({ status: "done" }).expect(200);
      await roadmap.setIssueItem(old, "release", release.id, "Bitti, sürümde.");
      expect(await roadmap.itemsOfIssue(old.id)).toEqual([expect.objectContaining({ id: release.id })]);

      // A release task cannot join a release whose blocked tasks wait for it.
      const rc = await createIssue({ title: "Securezone 7.0 (2) RC" });
      const waiting = await inRelease("RC'yi bekleyen iş");
      await request(app).patch(`/api/issues/${waiting.id}`).send({ status: "blocked", blockedByIssueIds: [rc.id] }).expect(200);
      const refused = await request(app).put(`/api/issues/${rc.id}/roadmap-item`).send({ kind: "release", roadmapItemId: release.id });
      expect(refused.status, JSON.stringify(refused.body)).toBe(422);
      expect(refused.body.code).toBe("release_wait_is_not_blocked");
      expect(refused.body.details.params).toMatchObject({ waiting: [waiting.identifier], link: true });
      expect(refused.body.error).toContain("bekleyen");
      expect(await roadmap.itemsOfIssue(rc.id)).toEqual([]);

      // A task already in the release keeps its summary editable, even in a hold made by a service.
      const held = await inRelease("Servisle bekletilen sürüm işi");
      await issueService(db).update(held.id, { status: "blocked", blockedByIssueIds: [releaseTask.id] });
      await roadmap.setIssueItem(held, "release", release.id, "Yeni özet.");
      expect(await roadmap.itemsOfIssue(held.id)).toEqual([expect.objectContaining({ id: release.id, summary: "Yeni özet." })]);
    });

    it("allows a blocker of another release or of no release", async () => {
      const otherReleaseTask = await inRelease("7.1 için altyapı", otherRelease);
      const plainTask = await createIssue({ title: "Sürümsüz iş" });
      const task = await inRelease("7.0 işi");
      const app = createApp(db, boardActor(companyId));
      const res = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", blockedByIssueIds: [otherReleaseTask.id, plainTask.id] });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.status).toBe("blocked");
    });

    it("does not count a finished task of the same release as a hold", async () => {
      const finished = await inRelease("Bitmiş sürüm işi");
      await db.update(issues).set({ status: "done" }).where(eq(issues.id, finished.id));
      const task = await inRelease("Cihaz bekleyen sürüm işi");
      const app = createApp(db, boardActor(companyId));
      const res = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", blockedByIssueIds: [finished.id], waitReason: { kind: "device", note: "Air çevrimdışı" } });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    });

    it("refuses blocked without saying what it waits for, in plain Turkish with a stable code", async () => {
      const task = await createIssue({ title: "Nedensiz bekleyen iş" });
      const app = createApp(db, boardActor(companyId));
      const res = await request(app).patch(`/api/issues/${task.id}`).send({ status: "blocked" });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("blocked_needs_wait");
      expect(res.body.error).toContain("neyi beklediğini");
      // The owner sees this text in the status picker: no API words in it, they are in the hint.
      expect(res.body.error).not.toContain("API");
      expect(res.body.details.hint).toContain("waitReason");
      expect(res.body.details.hint).toContain("blockedByIssueIds");
    });

    it("keeps upstream's English refusal, with the same code, in a company without rooms", async () => {
      issueNumber += 1;
      const [task] = await db
        .insert(issues)
        .values({
          companyId: otherCompanyId,
          title: "Odasız şirketin işi",
          status: "todo",
          priority: "medium",
          identifier: `O${nonce}-${issueNumber}`,
          issueNumber,
          responsibleUserId: BOARD_USER,
        })
        .returning();
      const app = createApp(db, boardActor(otherCompanyId));
      const res = await request(app).patch(`/api/issues/${task!.id}`).send({ status: "blocked" });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("blocked_needs_wait");
      expect(res.body.error).toBe(
        "Entering blocked requires unresolved blockers, a pending interaction/approval, or unblockDescriptor",
      );
      expect(res.body.details.hint).toContain("waitReason");
    });

    it("names in a refusal only the tasks the caller may read", async () => {
      const roadmap = roadmapService(db);
      const secret = await inRelease("Gizli sürüm görevi", release, { visibility: "private" });
      const task = await inRelease("Gizli görevi bekleyen iş", release, { assigneeAgentId: agentId });
      await db.insert(issueRelations).values({ companyId, issueId: secret.id, relatedIssueId: task.id, type: "blocks" });
      const [run] = await db
        .insert(heartbeatRuns)
        .values({ companyId, agentId, status: "running", contextSnapshot: { issueId: task.id } })
        .returning();
      await db
        .update(issues)
        .set({ status: "in_progress", checkoutRunId: run!.id, executionRunId: run!.id })
        .where(eq(issues.id, task.id));
      const agentApp = createApp(db, { ...agentActor(companyId, agentId), runId: run!.id } as Express.Request["actor"]);
      const res = await request(agentApp).patch(`/api/issues/${task.id}`).send({ status: "blocked" });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("release_wait_is_not_blocked");
      expect(res.body.details.params).toMatchObject({ blockers: [], hiddenCount: 1 });
      expect(res.body.error).toContain("görülemeyen 1 iş");
      expect(res.body.error).not.toContain(secret.identifier!);

      // The link path too: the agent's blocked task cannot join, and the private blocker stays unnamed.
      const other = await createIssue({ title: "Gizli görevi bekleyen sürümsüz iş", assigneeAgentId: agentId });
      await db.insert(issueRelations).values({ companyId, issueId: secret.id, relatedIssueId: other.id, type: "blocks" });
      await db.update(issues).set({ status: "blocked" }).where(eq(issues.id, other.id));
      const joined = await request(agentApp)
        .put(`/api/issues/${other.id}/roadmap-item`)
        .send({ kind: "release", roadmapItemId: release.id, summary: "Katılmak isteyen iş." });
      expect(joined.status, JSON.stringify(joined.body)).toBe(422);
      expect(joined.body.details.params).toMatchObject({ blockers: [], hiddenCount: 1, link: true });
      expect(joined.body.error).not.toContain(secret.identifier!);
      expect(await roadmap.itemsOfIssue(other.id)).toEqual([]);
    });

    it("logs the status change before the wait, and keeps a committed change when the wait cannot be stored", async () => {
      const app = createApp(db, boardActor(companyId));
      const task = await createIssue({ title: "Sıralı kayıt" });
      await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "device", note: "Air çevrimdışı" } })
        .expect(200);
      await request(app).patch(`/api/issues/${task.id}`).send({ status: "todo" }).expect(200);
      const entries = await db
        .select({ action: activityLog.action })
        .from(activityLog)
        .where(eq(activityLog.entityId, task.id))
        .orderBy(asc(activityLog.createdAt));
      expect(
        entries.map((entry) => entry.action).filter((action) => action === "issue.updated" || action.startsWith("issue.wait_reason")),
      ).toEqual(["issue.updated", "issue.wait_reason_set", "issue.updated", "issue.wait_reason_cleared"]);

      // The database refuses the wait row: the answer is still 200, the task is blocked and its change is logged.
      await db.execute(
        sql.raw(
          "create or replace function release_work_test_fail_wait() returns trigger language plpgsql as $$ begin raise exception 'simulated wait write failure'; end $$",
        ),
      );
      await db.execute(
        sql.raw(
          "create trigger release_work_test_fail_wait before insert on issue_wait_reasons for each row execute function release_work_test_fail_wait()",
        ),
      );
      try {
        const failing = await createIssue({ title: "Kaydı düşen bekleme" });
        const res = await request(app)
          .patch(`/api/issues/${failing.id}`)
          .send({ status: "blocked", waitReason: { kind: "device", note: "Berna iPhone'u" } });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body.status).toBe("blocked");
        const [stored] = await db.select().from(issues).where(eq(issues.id, failing.id));
        expect(stored!.status).toBe("blocked");
        expect(await activity(failing.id, "issue.updated")).toHaveLength(1);
        expect(await activity(failing.id, "issue.wait_reason_set")).toHaveLength(0);
        expect(await db.select().from(issueWaitReasons).where(eq(issueWaitReasons.issueId, failing.id))).toHaveLength(0);
      } finally {
        await db.execute(sql.raw("drop trigger if exists release_work_test_fail_wait on issue_wait_reasons"));
        await db.execute(sql.raw("drop function if exists release_work_test_fail_wait()"));
      }
    });

    it("stores the wait given in the same request and deletes it when the task leaves blocked", async () => {
      const task = await createIssue({ title: "Cihaz testi bekleyen iş" });
      const app = createApp(db, boardActor(companyId));
      const blocked = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "person", note: "Mithat'ın cihaz testi", waitingOnUserId: BOARD_USER } });
      expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
      expect(blocked.body).not.toHaveProperty("waitReason");
      const [row] = await db.select().from(issueWaitReasons).where(eq(issueWaitReasons.issueId, task.id));
      expect(row).toMatchObject({ kind: "person", note: "Mithat'ın cihaz testi", waitingOnUserId: BOARD_USER, createdByUserId: BOARD_USER });
      // The task history shows the receipt "Wait reason: none → Mithat'ın cihaz testi".
      expect((await activity(task.id, "issue.wait_reason_set"))[0]!.details).toMatchObject({
        kind: "person",
        changes: { waitReason: { from: null, to: "Mithat'ın cihaz testi" } },
      });
      // The upstream receipt does not carry the fork field.
      const updated = (await activity(task.id, "issue.updated")).at(-1)!;
      expect(updated.details).not.toHaveProperty("waitReason");

      const tags = await request(app).get(`/api/companies/${companyId}/issue-release-tags`).query({ issueIds: task.id });
      expect(tags.status).toBe(200);
      const tag = (tags.body as IssueReleaseTagsResponse).tags[0]!;
      expect(tag.wait?.reason).toMatchObject({ kind: "person", note: "Mithat'ın cihaz testi", waitingOnUserName: "Mithat" });

      const todo = await request(app).patch(`/api/issues/${task.id}`).send({ status: "todo" });
      expect(todo.status, JSON.stringify(todo.body)).toBe(200);
      expect(await db.select().from(issueWaitReasons).where(eq(issueWaitReasons.issueId, task.id))).toHaveLength(0);
      expect((await activity(task.id, "issue.wait_reason_cleared"))[0]!.details).toMatchObject({
        reason: "left_blocked",
        status: "todo",
        changes: { waitReason: { from: "Mithat'ın cihaz testi", to: null } },
      });
    });

    it("checks the wait reason itself", async () => {
      const task = await createIssue({ title: "Yanlış bekleme nedeni" });
      const app = createApp(db, boardActor(companyId));
      const notBlocked = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "todo", waitReason: { kind: "device", note: "x" } });
      expect(notBlocked.status).toBe(422);
      expect(notBlocked.body.code).toBe("wait_reason_requires_blocked");
      const taskWait = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "task", note: "Backend işi" } });
      expect(taskWait.status).toBe(422);
      expect(taskWait.body.code).toBe("wait_reason_needs_blocker");
      const noDate = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "date", note: "Apple tatili" } });
      expect(noDate.status).toBe(400);
      const stranger = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "person", note: "Biri", waitingOnUserId: "not-a-member" } });
      expect(stranger.status).toBe(422);
      expect(stranger.body.code).toBe("wait_person_not_member");
      const dated = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "date", note: "Apple tatili bitince", untilAt: "2026-12-01T09:00:00.000Z" } });
      expect(dated.status, JSON.stringify(dated.body)).toBe(200);
      const [row] = await db.select().from(issueWaitReasons).where(eq(issueWaitReasons.issueId, task.id));
      expect(row!.untilAt?.toISOString()).toBe("2026-12-01T09:00:00.000Z");
    });

    it("keeps upstream's other ways to block (an unblock owner) and leaves service status changes alone", async () => {
      const task = await createIssue({ title: "Kurul işi" });
      const app = createApp(db, boardActor(companyId));
      const res = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", unblockDescriptor: { owner: "board", action: "Mağaza sözleşmesini onayla" } });
      expect(res.status, JSON.stringify(res.body)).toBe(200);

      // A system hold through the service: no fork rule applies.
      const releaseTask = await inRelease("Servis tarafından bekletilen sürüm işi");
      const held = await inRelease("Servisle bekletilen iş");
      const updated = await issueService(db).update(held.id, { status: "blocked", blockedByIssueIds: [releaseTask.id] });
      expect(updated?.status).toBe("blocked");
    });

    it("applies the same rules to agents", async () => {
      const releaseTask = await inRelease("Ajanın sürüm görevi");
      const task = await inRelease("Ajanın işi", release, { assigneeAgentId: agentId });
      const [run] = await db
        .insert(heartbeatRuns)
        .values({ companyId, agentId, status: "running", contextSnapshot: { issueId: task.id } })
        .returning();
      await db
        .update(issues)
        .set({ status: "in_progress", checkoutRunId: run!.id, executionRunId: run!.id })
        .where(eq(issues.id, task.id));
      const app = createApp(db, { ...agentActor(companyId, agentId), runId: run!.id } as Express.Request["actor"]);
      const res = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", blockedByIssueIds: [releaseTask.id] });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe("release_wait_is_not_blocked");
      const waiting = await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "device", note: "Air çevrimdışı" } });
      expect(waiting.status, JSON.stringify(waiting.body)).toBe(200);
      const [row] = await db.select().from(issueWaitReasons).where(eq(issueWaitReasons.issueId, task.id));
      expect(row).toMatchObject({ createdByAgentId: agentId, createdByUserId: null });
    });
  });

  describe("wait reason API and release tags", () => {
    it("sets a wait only on a blocked task and keeps it while it is the only explanation", async () => {
      const app = createApp(db, boardActor(companyId));
      const task = await createIssue({ title: "Bekleme API" });
      const early = await request(app).put(`/api/issues/${task.id}/wait-reason`).send({ kind: "device", note: "Mac" });
      expect(early.status).toBe(422);
      expect(early.body.code).toBe("wait_reason_requires_blocked");

      await request(app)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "device", note: "Mac mini kapalı" } })
        .expect(200);
      const changed = await request(app)
        .put(`/api/issues/${task.id}/wait-reason`)
        .send({ kind: "date", note: "Pazartesi açılır", untilAt: "2026-11-30T08:00:00Z" });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body).toMatchObject({ kind: "date", note: "Pazartesi açılır", untilAt: "2026-11-30T08:00:00.000Z" });
      expect((await activity(task.id, "issue.wait_reason_set")).at(-1)!.details).toMatchObject({
        kind: "date",
        previous: { kind: "device" },
      });

      const refused = await request(app).delete(`/api/issues/${task.id}/wait-reason`);
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe("wait_reason_still_needed");

      const blocker = await createIssue({ title: "Önce bitmesi gereken iş" });
      await request(app).patch(`/api/issues/${task.id}`).send({ blockedByIssueIds: [blocker.id] }).expect(200);
      const cleared = await request(app).delete(`/api/issues/${task.id}/wait-reason`);
      expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
      expect(cleared.body).toEqual({ issueId: task.id, removed: true });
      expect((await activity(task.id, "issue.wait_reason_cleared")).at(-1)!.details).toMatchObject({ reason: "cleared" });
    });

    it("lets an agent of the company change the wait of a blocked task", async () => {
      const board = createApp(db, boardActor(companyId));
      const task = await createIssue({ title: "Ajanın bekleme nedeni", assigneeAgentId: agentId });
      await request(board)
        .patch(`/api/issues/${task.id}`)
        .send({ status: "blocked", waitReason: { kind: "person", note: "Kero'nun onayı" } })
        .expect(200);
      const agent = createApp(db, agentActor(companyId, agentId));
      const res = await request(agent).put(`/api/issues/${task.id}/wait-reason`).send({ kind: "device", note: "Berna iPhone'u" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const [entry] = (await activity(task.id, "issue.wait_reason_set")).slice(-1);
      expect(entry).toMatchObject({ actorType: "agent", actorId: agentId });
    });

    it("returns each task's release and what blocked tasks wait for, only inside the company", async () => {
      const app = createApp(db, boardActor(companyId));
      const release = await createRelease("Securezone 8.0", "8.0");
      await roadmapService(db).update(release, { status: "testing" });
      const blocker = await createIssue({ title: "Backend uç noktası" });
      const task = await createIssue({ title: "Sürümdeki bekleyen iş" });
      await roadmapService(db).setIssueItem(task, "release", release.id);
      await request(app).patch(`/api/issues/${task.id}`).send({ status: "blocked", blockedByIssueIds: [blocker.id] }).expect(200);
      const free = await createIssue({ title: "Sürümsüz iş" });
      const [foreign] = await db
        .insert(issues)
        .values({ companyId: otherCompanyId, title: "Başka şirketin işi", status: "blocked", priority: "low" })
        .returning();

      const res = await request(app)
        .get(`/api/companies/${companyId}/issue-release-tags`)
        .query({ issueIds: [task.id, free.id, foreign!.id].join(",") });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const tags = (res.body as IssueReleaseTagsResponse).tags;
      expect(tags.map((tag) => tag.issueId).sort()).toEqual([task.id, free.id].sort());
      const tag = tags.find((entry) => entry.issueId === task.id)!;
      expect(tag.release).toMatchObject({ id: release.id, label: "Securezone iOS 8.0", status: "testing", version: "8.0" });
      expect(tag.wait).toMatchObject({
        reason: null,
        blockers: [{ id: blocker.id, identifier: blocker.identifier, title: "Backend uç noktası", status: "todo" }],
        hiddenBlockerCount: 0,
        pendingDecision: false,
      });
      expect(tags.find((entry) => entry.issueId === free.id)).toEqual({ issueId: free.id, release: null, wait: null });

      expect((await request(app).get(`/api/companies/${companyId}/issue-release-tags`).query({ issueIds: "nope" })).status).toBe(400);
      const agentElsewhere = createApp(db, agentActor(otherCompanyId, otherAgentId));
      expect((await request(agentElsewhere).get(`/api/companies/${companyId}/issue-release-tags`).query({ issueIds: task.id })).status).toBe(403);
      expect((await request(agentElsewhere).put(`/api/issues/${task.id}/wait-reason`).send({ kind: "device", note: "x" })).status).toBe(404);
    });

    it("syncs the labels of every release through the API", async () => {
      const app = createApp(db, boardActor(companyId));
      const release = await createRelease("Securezone 9.0", "9.0");
      const task = await createIssue({ title: "Etiketi kaybolan iş" });
      await roadmapService(db).setIssueItem(task, "release", release.id);
      await db.delete(issueLabels).where(and(eq(issueLabels.issueId, task.id), eq(issueLabels.labelId, release.issueLabelId!)));
      const res = await request(app).post(`/api/companies/${companyId}/release-labels/sync`).send({});
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.added).toBeGreaterThanOrEqual(1);
      const entry = res.body.releases.find((item: { roadmapItemId: string }) => item.roadmapItemId === release.id);
      expect(entry).toMatchObject({ added: [task.identifier], removed: [] });
      const [restored] = await db
        .select()
        .from(activityLog)
        .where(and(eq(activityLog.entityId, task.id), eq(activityLog.action, "issue.updated"), eq(activityLog.actorId, BOARD_USER)));
      expect(restored).toBeTruthy();
      const labelled = await db
        .select({ issueId: issueLabels.issueId })
        .from(issueLabels)
        .where(and(inArray(issueLabels.issueId, [task.id]), eq(issueLabels.labelId, release.issueLabelId!)));
      expect(labelled).toHaveLength(1);
    });

    it("shows a task's last release move in its tag (5.0.8 → 5.0.9 on the task page)", async () => {
      const roadmap = roadmapService(db);
      const app = createApp(db, boardActor(companyId));
      const from = await createRelease("Securezone 10.2", "10.2");
      const to = await createRelease("Securezone 10.3", "10.3");
      const task = await createIssue({ title: "Kayan iş" });
      const tagOf = async () =>
        ((await request(app).get(`/api/companies/${companyId}/issue-release-tags`).query({ issueIds: task.id }))
          .body as IssueReleaseTagsResponse).tags[0]!;

      await roadmap.setIssueItem(task, "release", from.id, "Kayan iş.");
      expect((await tagOf()).release?.movedFrom).toBeNull();
      await roadmap.setIssueItem(task, "release", to.id);
      expect((await tagOf()).release).toMatchObject({
        id: to.id,
        label: "Securezone iOS 10.3",
        movedFrom: { releaseId: from.id, label: "Securezone iOS 10.2" },
      });
      // Moved back: it came from 10.3 now.
      await roadmap.setIssueItem(task, "release", from.id);
      expect((await tagOf()).release).toMatchObject({ id: from.id, movedFrom: { releaseId: to.id, label: "Securezone iOS 10.3" } });
    });
  });

  describe("who may use the link path and the label sync", () => {
    it("lets only a caller who may change the task link, move or unlink it", async () => {
      const roadmap = roadmapService(db);
      const release = await createRelease("Securezone 10.0", "10.0");
      const agentApp = createApp(db, agentActor(companyId, agentId));

      // A private task the agent is no part of does not exist for it.
      const hidden = await createIssue({ title: "Gizli iş", visibility: "private" });
      const privateRes = await request(agentApp)
        .put(`/api/issues/${hidden.id}/roadmap-item`)
        .send({ kind: "release", roadmapItemId: release.id });
      expect(privateRes.status, JSON.stringify(privateRes.body)).toBe(404);
      expect(privateRes.body.code).toBe("not_found");
      expect(await roadmap.itemsOfIssue(hidden.id)).toEqual([]);
      expect(await labelIdsOf(hidden.id)).toEqual([]);

      // Another agent's task in progress stays with that agent's run.
      const busy = await createIssue({ title: "Başka ajanın işi", assigneeAgentId: secondAgentId, status: "in_progress" });
      await roadmap.setIssueItem(busy, "release", release.id, "Başka ajanın işi.");
      const locked = await request(agentApp).put(`/api/issues/${busy.id}/roadmap-item`).send({ kind: "release", roadmapItemId: null });
      expect(locked.status, JSON.stringify(locked.body)).toBe(403);
      expect(locked.body.code).toBe("issue_write_assignee_run_lock");
      expect(await labelIdsOf(busy.id)).toEqual([release.issueLabelId!]);

      // A viewer reads tasks but does not change them.
      const viewed = await request(createApp(db, viewerActor(companyId)))
        .put(`/api/issues/${busy.id}/roadmap-item`)
        .send({ kind: "release", roadmapItemId: null });
      expect(viewed.status, JSON.stringify(viewed.body)).toBe(403);
      expect(await roadmap.itemsOfIssue(busy.id)).toEqual([expect.objectContaining({ id: release.id })]);
      expect(await activity(busy.id, "issue.release_changed")).toHaveLength(1);

      // The agent's own task: linked, and the label follows.
      const own = await createIssue({ title: "Ajanın kendi işi", assigneeAgentId: agentId });
      const linked = await request(agentApp)
        .put(`/api/issues/${own.id}/roadmap-item`)
        .send({ kind: "release", roadmapItemId: release.id, summary: "Ajan bağladı." });
      expect(linked.status, JSON.stringify(linked.body)).toBe(200);
      expect(await labelIdsOf(own.id)).toEqual([release.issueLabelId!]);
      expect((await activity(own.id, "issue.release_changed"))[0]).toMatchObject({ actorType: "agent", actorId: agentId });
    });

    it("answers 404 for a malformed company id and keeps the label sync for the board", async () => {
      const board = createApp(db, boardActor(companyId));
      const tags = await request(board).get("/api/companies/not-a-uuid/issue-release-tags").query({ issueIds: randomUUID() });
      expect(tags.status, JSON.stringify(tags.body)).toBe(404);
      expect(tags.body.code).toBe("not_found");
      const sync = await request(board).post("/api/companies/not-a-uuid/release-labels/sync").send({});
      expect(sync.status, JSON.stringify(sync.body)).toBe(404);
      expect(sync.body.code).toBe("not_found");

      // An agent may not relabel every task of the company (nor learn their keys from the answer).
      const agentSync = await request(createApp(db, agentActor(companyId, agentId)))
        .post(`/api/companies/${companyId}/release-labels/sync`)
        .send({});
      expect(agentSync.status, JSON.stringify(agentSync.body)).toBe(403);
    });
  });
});
