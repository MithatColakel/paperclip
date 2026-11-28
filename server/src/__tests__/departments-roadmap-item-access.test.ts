import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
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
  issueComments,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import { LOW_TRUST_REVIEW_PRESET } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * `PUT /api/issues/:id/roadmap-item` puts a task into a release or campaign,
 * moves it or takes it out, which rewrites the task's release label. The
 * route itself checks that the caller may read the task (else 404, so a
 * private task cannot be probed) and change it (403 `issue_write_denied`), as
 * the other task-changing departments routes do. Only `departmentRoutes` is
 * mounted here: in the app the release-work router checks the same first, and
 * this suite proves those two checks do not depend on that mount order. The
 * agent run lock (403 `issue_write_assignee_run_lock` on another agent's
 * in-progress task) lives only in the release-work router
 * (release-work.test.ts covers it with both routers mounted), so the last
 * test keeps that router mounted first in app.ts.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres roadmap-item access tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("who may put a task into a release (PUT /issues/:id/roadmap-item)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = {
    owner: `u-${randomUUID()}`,
    operator: `u-${randomUUID()}`,
    viewer: `u-${randomUUID()}`,
    ownerB: `u-${randomUUID()}`,
  };
  const agentIds = { builder: randomUUID(), lowTrust: randomUUID(), bridge: randomUUID(), otherCompany: randomUUID() };
  const projectIds = { app: randomUUID(), side: randomUUID() };
  const releaseId = randomUUID();
  const nextReleaseId = randomUUID();
  const campaignId = randomUUID();
  const taskIds: Record<string, string> = {};
  let sequence = 0;

  async function task(name: string, values: Partial<typeof issues.$inferInsert> = {}) {
    sequence += 1;
    const [row] = await db
      .insert(issues)
      .values({
        companyId,
        title: name,
        status: "todo",
        priority: "medium",
        identifier: `RIA-${sequence}`,
        projectId: projectIds.app,
        ...values,
      })
      .returning();
    taskIds[name] = row!.id;
    if (values.visibility === "private") {
      await db.update(issues).set({ privacyRootIssueId: row!.id }).where(eq(issues.id, row!.id));
    }
    return row!;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-roadmap-item-access-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyId, name: "Release access", issuePrefix: `A${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: otherCompanyId, name: "Other", issuePrefix: `B${otherCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.operator, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.viewer, status: "active", membershipRole: "viewer" },
      { companyId: otherCompanyId, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(projects).values([
      { id: projectIds.app, companyId, name: "Sample App" },
      { id: projectIds.side, companyId, name: "Side Tool" },
    ]);
    await db.insert(agents).values([
      { id: agentIds.builder, companyId, name: "Builder", role: "engineer", status: "idle" },
      {
        id: agentIds.lowTrust,
        companyId,
        name: "Reviewer",
        role: "engineer",
        status: "idle",
        permissions: {
          trustPreset: LOW_TRUST_REVIEW_PRESET,
          authorizationPolicy: { trustBoundary: { mode: LOW_TRUST_REVIEW_PRESET, companyId, projectIds: [projectIds.app] } },
        },
      },
      { id: agentIds.bridge, companyId, name: "Bridge", role: "engineer", status: "idle" },
      { id: agentIds.otherCompany, companyId: otherCompanyId, name: "Other agent", role: "general", status: "idle" },
    ]);
    await db.insert(roadmapItems).values([
      { id: releaseId, companyId, kind: "release", projectId: projectIds.app, title: "Sample App 1.0", label: "1.0", status: "planned" },
      { id: nextReleaseId, companyId, kind: "release", projectId: projectIds.app, title: "Sample App 1.1", label: "1.1", status: "planned" },
      { id: campaignId, companyId, kind: "campaign", title: "Spring launch", status: "idea" },
    ]);

    await task("Open task", { createdByUserId: users.owner });
    await task("Owner's private task", { visibility: "private", createdByUserId: users.owner });
    await task("Builder's task", { assigneeAgentId: agentIds.builder, createdByUserId: users.owner });
    // Outside the low-trust agent's project boundary.
    await task("Side task", { projectId: projectIds.side, createdByUserId: users.owner });
    // Outside the boundary too, but a person mentioned the low-trust agent on it: it may read it, not change it.
    await task("Side task with a mention", { projectId: projectIds.side, createdByUserId: users.owner });
    await db.insert(issueComments).values({
      companyId,
      issueId: taskIds["Side task with a mention"]!,
      authorUserId: users.owner,
      authorType: "user",
      body: `Could you look at this, [@Reviewer](agent://${agentIds.lowTrust})?`,
    });
    await task("Bridge agent's task", { assigneeAgentId: agentIds.bridge, createdByUserId: users.owner });
    await db.insert(issues).values({
      companyId: otherCompanyId,
      title: "Other company's task",
      status: "todo",
      priority: "medium",
      identifier: "OTH-1",
    });
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Record<string, unknown> | null) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor ?? { type: "none", source: "none" };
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
  const agent = (agentId: string, extra: Record<string, unknown> = {}, company = companyId) => ({
    type: "agent",
    source: "agent_key",
    companyId: company,
    agentId,
    runId: null,
    ...extra,
  });

  const put = (actor: Record<string, unknown> | null, taskName: string, body: Record<string, unknown>) =>
    request(app(actor)).put(`/api/issues/${taskIds[taskName]}/roadmap-item`).send(body);
  const intoRelease = { kind: "release", roadmapItemId: releaseId, summary: "What the task does in the release." };

  async function linksOf(taskName: string) {
    return db
      .select({ roadmapItemId: roadmapItemIssues.roadmapItemId, kind: roadmapItemIssues.kind })
      .from(roadmapItemIssues)
      .where(eq(roadmapItemIssues.issueId, taskIds[taskName]!));
  }

  async function auditsOf(taskName: string) {
    return db
      .select({ actorType: activityLog.actorType, actorId: activityLog.actorId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, taskIds[taskName]!), eq(activityLog.action, "issue.roadmap_item_set")));
  }

  it("lets a member who may change the task link, move and unlink it, and logs each change", async () => {
    const operator = board(users.operator, "operator");
    const linked = await put(operator, "Open task", intoRelease);
    expect(linked.status, linked.text).toBe(200);
    expect(linked.body).toEqual([expect.objectContaining({ kind: "release", id: releaseId, summary: intoRelease.summary })]);

    const moved = await put(operator, "Open task", { kind: "release", roadmapItemId: nextReleaseId });
    expect(moved.status, moved.text).toBe(200);
    expect(await linksOf("Open task")).toEqual([{ roadmapItemId: nextReleaseId, kind: "release" }]);

    const unlinked = await put(operator, "Open task", { kind: "release", roadmapItemId: null });
    expect(unlinked.status, unlinked.text).toBe(200);
    expect(unlinked.body).toEqual([]);
    const audits = await auditsOf("Open task");
    expect(audits).toHaveLength(3);
    expect(audits.every((entry) => entry.actorType === "user" && entry.actorId === users.operator)).toBe(true);

    // A standard agent of the company changes a task it may change (its own) the same way.
    const asAgent = await put(agent(agentIds.builder, { keyScope: { kind: "standard" } }), "Builder's task", {
      kind: "campaign",
      roadmapItemId: campaignId,
    });
    expect(asAgent.status, asAgent.text).toBe(200);
    expect(await linksOf("Builder's task")).toEqual([{ roadmapItemId: campaignId, kind: "campaign" }]);
    expect((await auditsOf("Builder's task"))[0]).toMatchObject({ actorType: "agent", actorId: agentIds.builder });
  });

  it("answers 404 for a private task the caller may not read, and changes nothing", async () => {
    const refused = await put(board(users.operator, "operator"), "Owner's private task", intoRelease);
    expect(refused.status, refused.text).toBe(404);
    expect(refused.body.code).toBe("not_found");
    // The same answer as a task that does not exist, so the private task cannot be probed.
    const missing = await request(app(board(users.operator, "operator")))
      .put(`/api/issues/${randomUUID()}/roadmap-item`)
      .send(intoRelease);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("not_found");
    expect(refused.text).not.toContain("Owner's private task");
    expect(await linksOf("Owner's private task")).toEqual([]);
    expect(await auditsOf("Owner's private task")).toEqual([]);

    // Its creator reads it, so the creator may put it into the release.
    const ownerLink = await put(board(users.owner), "Owner's private task", intoRelease);
    expect(ownerLink.status, ownerLink.text).toBe(200);
    expect(await linksOf("Owner's private task")).toEqual([{ roadmapItemId: releaseId, kind: "release" }]);
  });

  it("keeps a low-trust agent to its boundary: 404 for a task it may not read, 403 for one it only reads", async () => {
    const lowTrust = agent(agentIds.lowTrust, { keyScope: { kind: "standard" } });

    const outside = await put(lowTrust, "Side task", intoRelease);
    expect(outside.status, outside.text).toBe(404);
    expect(outside.body.code).toBe("not_found");
    expect(await linksOf("Side task")).toEqual([]);

    // A person's mention lets it read the task (the read route answers), but not change it.
    const read = await request(app(lowTrust)).get(`/api/issues/${taskIds["Side task with a mention"]}/roadmap-items`);
    expect(read.status, read.text).toBe(200);
    const mentioned = await put(lowTrust, "Side task with a mention", intoRelease);
    expect(mentioned.status, mentioned.text).toBe(403);
    expect(mentioned.body.code).toBe("issue_write_denied");
    expect(await linksOf("Side task with a mention")).toEqual([]);
    expect(await auditsOf("Side task with a mention")).toEqual([]);
  });

  it("keeps a scoped key to the tasks it was given", async () => {
    const bridge = agent(agentIds.bridge, { keyId: randomUUID(), keyScope: { kind: "task_bridge", projectId: projectIds.app } });
    // A task bridge key reaches only tasks assigned to its agent or created through it.
    const foreign = await put(bridge, "Open task", intoRelease);
    expect(foreign.status, foreign.text).toBe(404);
    expect(foreign.body.code).toBe("not_found");
    const own = await put(bridge, "Bridge agent's task", intoRelease);
    expect(own.status, own.text).toBe(200);
    expect(await linksOf("Bridge agent's task")).toEqual([{ roadmapItemId: releaseId, kind: "release" }]);

    // A skill-test key reaches only its own harness task.
    const skillTest = agent(agentIds.bridge, { keyScope: { kind: "skill_test", issueId: taskIds["Bridge agent's task"] } });
    const elsewhere = await put(skillTest, "Side task", intoRelease);
    expect(elsewhere.status, elsewhere.text).toBe(404);
    expect(await linksOf("Side task")).toEqual([]);
  });

  it("lets a viewer read a task's release but not change it", async () => {
    const viewer = board(users.viewer, "viewer");
    const read = await request(app(viewer)).get(`/api/issues/${taskIds["Builder's task"]}/roadmap-items`);
    expect(read.status, read.text).toBe(200);
    const refused = await put(viewer, "Builder's task", { kind: "campaign", roadmapItemId: null });
    expect(refused.status, refused.text).toBe(403);
    expect(await linksOf("Builder's task")).toEqual([{ roadmapItemId: campaignId, kind: "campaign" }]);
    expect(await auditsOf("Builder's task")).toHaveLength(1);
  });

  it("keeps other companies and anonymous callers out", async () => {
    const otherBoard = await put(board(users.ownerB, "owner", otherCompanyId), "Builder's task", intoRelease);
    expect(otherBoard.status).toBe(404);
    expect(otherBoard.body.code).toBe("not_found");
    const otherAgent = await put(agent(agentIds.otherCompany, {}, otherCompanyId), "Builder's task", intoRelease);
    expect(otherAgent.status).toBe(404);
    expect((await put(null, "Builder's task", intoRelease)).status).toBe(404);
    expect(await linksOf("Builder's task")).toEqual([{ roadmapItemId: campaignId, kind: "campaign" }]);
  });
});

// No database needed: the agent run lock of this route lives in the release-work router, so the app must
// mount that router before the departments router (a source check, as the route order is not exported).
describe("PUT /issues/:id/roadmap-item in the app", () => {
  it("mounts the release-work router, which holds the agent run lock, before the departments router", async () => {
    const source = await readFile(new URL("../app.ts", import.meta.url), "utf8");
    const releaseWork = source.indexOf("api.use(releaseWorkRoutes(");
    const departments = source.indexOf("api.use(departmentRoutes(");
    expect(releaseWork).toBeGreaterThan(-1);
    expect(departments).toBeGreaterThan(releaseWork);
  });
});
