import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agents, authUsers, companies, companyMemberships, createDb, projects, roadmapItems } from "@paperclipai/db";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { releaseRoutes } from "../routes/releases.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (release-work), owner 2026-11-30: the roadmap shows server and panel products next to the apps. A web, backend,
 * server or panel release never takes `in_review` (App Review) and has no store text; a release keeps how far it has
 * rolled out over its fleet in `metadata.rollout`; a person (never an agent) can fill in the day a release went out.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres release store/rollout tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("server and panel releases on the roadmap (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);
  const now = new Date();
  const companyId = randomUUID();
  const ownerId = `u-${randomUUID()}`;
  const agentId = randomUUID();
  const project = { node: randomUUID(), panel: randomUUID(), app: randomUUID() };

  const board = {
    type: "board",
    source: "session",
    userId: ownerId,
    companyIds: [companyId],
    memberships: [{ companyId, status: "active", membershipRole: "owner" }],
    isInstanceAdmin: false,
  };
  const agent = { type: "agent", source: "agent_key", companyId, agentId, runId: null };

  function app(actor: Record<string, unknown>) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    server.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    server.use("/api", releaseRoutes(db));
    server.use(errorHandler);
    return server;
  }

  async function createRelease(actor: Record<string, unknown>, body: Record<string, unknown>) {
    return request(app(actor)).post(`/api/companies/${companyId}/roadmap-items`).send({ kind: "release", ...body });
  }

  async function storedRow(id: string) {
    return db.select().from(roadmapItems).where(eq(roadmapItems.id, id)).then((rows) => rows[0]!);
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-release-store-rollout-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: companyId, name: "Örnek şirket", issuePrefix: `N${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(authUsers).values({ id: ownerId, name: "Örnek sahip", email: "owner@example.test", createdAt: now, updatedAt: now });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: ownerId, status: "active", membershipRole: "owner" });
    await db.insert(agents).values({ id: agentId, companyId, name: "Örnek ajan", role: "engineer", status: "idle" });
    await db.insert(projects).values([
      { id: project.node, companyId, name: "Örnek Node" },
      { id: project.panel, companyId, name: "Örnek Panel" },
      { id: project.app, companyId, name: "Örnek iOS" },
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("refuses App Review for a server or panel release and keeps it for a store app", async () => {
    const server = await createRelease(board, { projectId: project.node, title: "Örnek Node 1.0.1", label: "1.0.1", status: "in_review", metadata: { platform: "server" } });
    expect(server.status, server.text).toBe(422);
    expect(server.body.code).toBe("release_no_store_review");
    const panel = await createRelease(board, { projectId: project.panel, title: "Örnek Panel F1", label: "F1", status: "in_review" });
    expect(panel.status, panel.text).toBe(422);

    const ios = await createRelease(board, { projectId: project.app, title: "Örnek iOS 2.0", label: "2.0", status: "in_review" });
    expect(ios.status, ios.text).toBe(201);
    expect(ios.body.metadata.platform).toBe("ios");

    const ready = await createRelease(board, { projectId: project.panel, title: "Örnek Panel F2", label: "F2", status: "ready" });
    expect(ready.status, ready.text).toBe(201);
    const review = await request(app(board)).patch(`/api/roadmap-items/${ready.body.id}`).send({ status: "in_review" });
    expect(review.status, review.text).toBe(422);
    expect(review.body.code).toBe("release_no_store_review");
    const released = await request(app(agent)).patch(`/api/roadmap-items/${ready.body.id}`).send({ status: "released" });
    expect(released.status, released.text).toBe(200);
  });

  it("stores the platform even when the caller brings its own checklist", async () => {
    const res = await createRelease(board, {
      projectId: project.panel,
      title: "Örnek Panel F3",
      label: "F3",
      checklist: [{ key: "deploy", label: "Canlıya çıkış", done: false }],
    });
    expect(res.status, res.text).toBe(201);
    expect(res.body.metadata.platform).toBe("panel");
    expect(res.body.checklist.map((step: { key: string }) => step.key)).toEqual(["deploy"]);
  });

  it("keeps a rollout an agent reports, merged into the metadata, and refuses one that does not add up", async () => {
    const created = await createRelease(board, { projectId: project.node, title: "Örnek Node 1.0.2", label: "1.0.2", status: "in_progress" });
    expect(created.status, created.text).toBe(201);
    const id = created.body.id as string;

    const rollout = { done: 12, total: 45, checkedAt: "2026-11-24T03:24:00.000Z", source: "NODE-1" };
    const reported = await request(app(agent)).patch(`/api/roadmap-items/${id}`).send({ metadata: { rollout } });
    expect(reported.status, reported.text).toBe(200);
    expect(reported.body.metadata).toEqual({ platform: "server", rollout });

    const tooMany = await request(app(agent)).patch(`/api/roadmap-items/${id}`).send({ metadata: { rollout: { done: 46, total: 45 } } });
    expect(tooMany.status, tooMany.text).toBe(400);
    expect((await storedRow(id)).metadata).toEqual({ platform: "server", rollout });

    const cleared = await request(app(board)).patch(`/api/roadmap-items/${id}`).send({ metadata: { rollout: null } });
    expect(cleared.status, cleared.text).toBe(200);
    expect(cleared.body.metadata).toEqual({ platform: "server", rollout: null });
  });

  it("lets a person fill in the day a release went out, and never an agent", async () => {
    const created = await createRelease(board, { projectId: project.node, title: "Örnek Node 1.0.3", label: "1.0.3", status: "ready" });
    const id = created.body.id as string;

    const byAgent = await request(app(agent)).patch(`/api/roadmap-items/${id}`).send({ status: "released", releasedOn: "2026-11-25" });
    expect(byAgent.status, byAgent.text).toBe(403);
    expect(byAgent.body.code).toBe("release_day_person_only");
    expect((await storedRow(id)).status).toBe("ready");

    const notReleased = await request(app(board)).patch(`/api/roadmap-items/${id}`).send({ releasedOn: "2026-11-25" });
    expect(notReleased.status, notReleased.text).toBe(422);
    expect(notReleased.body.code).toBe("release_day_needs_released");

    const backDated = await request(app(board)).patch(`/api/roadmap-items/${id}`).send({ status: "released", releasedOn: "2026-11-25" });
    expect(backDated.status, backDated.text).toBe(200);
    expect(backDated.body.completedAt).toBe("2026-11-25T12:00:00.000Z");

    const tomorrow = new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const future = await request(app(board)).patch(`/api/roadmap-items/${id}`).send({ releasedOn: tomorrow });
    expect(future.status, future.text).toBe(422);
    expect(future.body.code).toBe("release_day_in_future");
    const unknownDay = await request(app(board)).patch(`/api/roadmap-items/${id}`).send({ releasedOn: "2026-02-31" });
    expect(unknownDay.status, unknownDay.text).toBe(422);
    expect(unknownDay.body.code).toBe("release_day_invalid");
    expect((await storedRow(id)).completedAt?.toISOString()).toBe("2026-11-25T12:00:00.000Z");

    const history = await createRelease(board, { projectId: project.node, title: "Örnek Node 1.0.0", label: "1.0.0", status: "released", releasedOn: "2026-11-11" });
    expect(history.status, history.text).toBe(201);
    expect(history.body.completedAt).toBe("2026-11-11T12:00:00.000Z");
    const agentHistory = await createRelease(agent, { projectId: project.node, title: "Örnek Node 0.9", label: "0.9", status: "released", releasedOn: "2026-11-01" });
    expect(agentHistory.status, agentHistory.text).toBe(403);
  });

  it("has no store text for a release that never goes to a store", async () => {
    const node = await createRelease(board, { projectId: project.node, title: "Örnek Node 1.0.4", label: "1.0.4" });
    const refused = await request(app(board)).put(`/api/roadmap-items/${node.body.id}/release-notes/store/tr`).send({ body: "Yenilikler" });
    expect(refused.status, refused.text).toBe(422);
    expect(refused.body.code).toBe("release_note_no_store");

    const ios = await createRelease(board, { projectId: project.app, title: "Örnek iOS 2.1", label: "2.1" });
    const saved = await request(app(board)).put(`/api/roadmap-items/${ios.body.id}/release-notes/store/tr`).send({ body: "Yenilikler" });
    expect(saved.status, saved.text).toBeLessThan(300);
  });
});
