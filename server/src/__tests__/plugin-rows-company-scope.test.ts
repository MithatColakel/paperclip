import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  companies,
  createDb,
  pluginJobRuns,
  pluginJobs,
  pluginLogs,
  plugins,
  pluginWebhookDeliveries,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (read-only Sunucu pages, owner decision 2026-12-03): the plugin page's
 * logs, job runs and webhook deliveries are instance-wide tables with a
 * company column. Instance admins read every row; anyone else reads only the
 * rows of the companies they are an active member of, and never a row without
 * a company, because an instance-level message can name any company.
 */

vi.hoisted(() => {
  process.env.PAPERCLIP_HOME = "/tmp/paperclip-test-home";
  process.env.PAPERCLIP_INSTANCE_ID = "vitest";
  process.env.PAPERCLIP_LOG_DIR = "/tmp/paperclip-test-home/logs";
  process.env.PAPERCLIP_IN_WORKTREE = "false";
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

type Db = ReturnType<typeof createDb>;

interface ActorShape {
  userId: string;
  companyIds: string[];
  isInstanceAdmin?: boolean;
}

async function createApp(db: Db, actor: ActorShape) {
  const [{ pluginRoutes }, { pluginJobStore }] = await Promise.all([
    import("../routes/plugins.js"),
    import("../services/plugin-job-store.js"),
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = {
      type: "board",
      userId: actor.userId,
      source: "session",
      companyIds: actor.companyIds,
      memberships: actor.companyIds.map((companyId) => ({ companyId, membershipRole: "admin", status: "active" })),
      isInstanceAdmin: actor.isInstanceAdmin ?? false,
    } as typeof req.actor;
    next();
  });
  app.use("/api", pluginRoutes(
    db,
    { installPlugin: vi.fn() } as never,
    { scheduler: {} as never, jobStore: pluginJobStore(db) },
  ));
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: err.message ?? "Internal server error" });
  });
  return app;
}

describeEmbeddedPostgres("plugin rows by company (read-only Sunucu pages)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    await import("../routes/plugins.js");
  }, 30_000);

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-plugin-rows-company-scope-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(pluginWebhookDeliveries);
    await db.delete(pluginJobRuns);
    await db.delete(pluginJobs);
    await db.delete(pluginLogs);
    await db.delete(plugins);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function company(name: string) {
    return db
      .insert(companies)
      .values({ name, issuePrefix: `P${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}` })
      .returning()
      .then((rows) => rows[0]!);
  }

  /** One plugin with a log, a job run and a webhook delivery each for company A, company B and no company. */
  async function seed() {
    const a = await company("Company A");
    const b = await company("Company B");
    const plugin = await db
      .insert(plugins)
      .values({
        pluginKey: `test.scope-${randomUUID()}`,
        packageName: "@test/plugin-scope",
        version: "1.0.0",
        manifestJson: { id: "test.scope", displayName: "Scope test", version: "1.0.0" } as never,
        status: "ready",
      })
      .returning()
      .then((rows) => rows[0]!);
    const job = await db
      .insert(pluginJobs)
      .values({ pluginId: plugin.id, jobKey: "sync", schedule: "*/5 * * * *" })
      .returning()
      .then((rows) => rows[0]!);
    const scopes: Array<[string, string | null]> = [["A", a.id], ["B", b.id], ["instance", null]];
    for (const [label, companyId] of scopes) {
      await db.insert(pluginLogs).values({ pluginId: plugin.id, companyId, message: `log for ${label}` });
      await db.insert(pluginJobRuns).values({
        jobId: job.id,
        pluginId: plugin.id,
        companyId,
        trigger: "manual",
        status: "succeeded",
        error: `run for ${label}`,
        logs: [`run log for ${label}`],
      });
      await db.insert(pluginWebhookDeliveries).values({
        pluginId: plugin.id,
        companyId,
        webhookKey: "inbound",
        status: "succeeded",
        error: `delivery for ${label}`,
        payload: { label },
      });
    }
    return { a, b, plugin, job };
  }

  it("gives a company member only their own companies' logs, runs and deliveries", async () => {
    const s = await seed();
    const app = await createApp(db, { userId: "company-admin", companyIds: [s.a.id] });

    const logs = await request(app).get(`/api/plugins/${s.plugin.id}/logs`);
    expect(logs.status, JSON.stringify(logs.body)).toBe(200);
    expect((logs.body as Array<{ message: string }>).map((row) => row.message)).toEqual(["log for A"]);

    const runs = await request(app).get(`/api/plugins/${s.plugin.id}/jobs/${s.job.id}/runs`);
    expect(runs.status, JSON.stringify(runs.body)).toBe(200);
    expect((runs.body as Array<{ error: string }>).map((row) => row.error)).toEqual(["run for A"]);

    const dashboard = await request(app).get(`/api/plugins/${s.plugin.id}/dashboard`);
    expect(dashboard.status, JSON.stringify(dashboard.body)).toBe(200);
    expect((dashboard.body.recentJobRuns as Array<{ error: string }>).map((row) => row.error)).toEqual(["run for A"]);
    expect((dashboard.body.recentWebhookDeliveries as Array<{ error: string }>).map((row) => row.error))
      .toEqual(["delivery for A"]);
    expect(JSON.stringify(dashboard.body)).not.toContain("for B");
    expect(JSON.stringify(dashboard.body)).not.toContain("for instance");
  });

  it("gives a board user with no company nothing", async () => {
    const s = await seed();
    const app = await createApp(db, { userId: "no-company", companyIds: [] });

    // assertBoardOrgAccess still refuses a board user with no company at all.
    expect((await request(app).get(`/api/plugins/${s.plugin.id}/logs`)).status).toBe(403);
  });

  it("keeps a plugin's last error text with the instance admin", async () => {
    const s = await seed();
    await db.update(plugins).set({ lastError: "Mac of Company B lost its link" });
    const member = await createApp(db, { userId: "company-admin", companyIds: [s.a.id] });
    const hidden = "Bu eklentinin bir hatası var; ayrıntısını yalnız sunucu yöneticisi görür.";
    for (const path of ["/api/plugins", `/api/plugins/${s.plugin.id}`, `/api/plugins/${s.plugin.id}/health`, `/api/plugins/${s.plugin.id}/dashboard`]) {
      const res = await request(member).get(path);
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200);
      expect(JSON.stringify(res.body), path).not.toContain("Company B");
    }
    const list = await request(member).get("/api/plugins");
    expect((list.body as Array<{ lastError: string | null }>)[0]?.lastError).toBe(hidden);

    const root = await createApp(db, { userId: "root", companyIds: [], isInstanceAdmin: true });
    const detail = await request(root).get(`/api/plugins/${s.plugin.id}`);
    expect(detail.body.lastError).toBe("Mac of Company B lost its link");
  });

  it("leaves the instance admin's view of every row unchanged", async () => {
    const s = await seed();
    const app = await createApp(db, { userId: "root", companyIds: [], isInstanceAdmin: true });

    const logs = await request(app).get(`/api/plugins/${s.plugin.id}/logs`);
    expect(logs.status).toBe(200);
    expect((logs.body as Array<{ message: string }>).map((row) => row.message).sort())
      .toEqual(["log for A", "log for B", "log for instance"]);

    const runs = await request(app).get(`/api/plugins/${s.plugin.id}/jobs/${s.job.id}/runs`);
    expect(runs.status).toBe(200);
    expect(runs.body).toHaveLength(3);

    const dashboard = await request(app).get(`/api/plugins/${s.plugin.id}/dashboard`);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.recentJobRuns).toHaveLength(3);
    expect(dashboard.body.recentWebhookDeliveries).toHaveLength(3);
  });
});
