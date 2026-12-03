import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  authUsers,
  companies,
  companyMemberships,
  createDb,
  instanceUserRoles,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (read-only Sunucu pages, owner decision 2026-12-03): company owners and
 * admins read the Access page's user directory, but only the people who share
 * an active company with them and only those companies. "Hiç kimse kendi dahil
 * olmadığı projeyi görememeli": nobody sees a company they are not a member of.
 * Instance admins keep the whole directory, and every write stays theirs.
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
  source?: "session" | "local_implicit";
  companyIds: string[];
  memberships: Array<{ companyId: string; membershipRole: string; status: string }>;
  isInstanceAdmin?: boolean;
}

async function createApp(db: Db, actor: ActorShape) {
  const { accessRoutes } = await import("../routes/access.js");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.actor = {
      type: "board",
      userId: actor.userId,
      source: actor.source ?? "session",
      companyIds: actor.companyIds,
      memberships: actor.memberships,
      isInstanceAdmin: actor.isInstanceAdmin ?? false,
    } as typeof req.actor;
    next();
  });
  app.use("/api", accessRoutes(db, {
    deploymentMode: "authenticated",
    deploymentExposure: "private",
    bindHost: "127.0.0.1",
    allowedHostnames: [],
  }));
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: err.message ?? "Internal server error" });
  });
  return app;
}

describeEmbeddedPostgres("instance user directory read scope (read-only Sunucu pages)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    await import("../routes/access.js");
  }, 30_000);

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-instance-user-directory-scope-");
    db = createDb(tempDb.connectionString);
  }, 20_000);

  afterEach(async () => {
    await db.delete(instanceUserRoles);
    await db.delete(companyMemberships);
    await db.delete(companies);
    await db.delete(authUsers);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function company(name: string) {
    return db
      .insert(companies)
      .values({ name, issuePrefix: `D${randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}` })
      .returning()
      .then((rows) => rows[0]!);
  }

  async function person(name: string) {
    const now = new Date();
    const id = `${name}-${randomUUID()}`;
    await db.insert(authUsers).values({
      id,
      name,
      email: `${id}@example.test`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  async function member(companyId: string, userId: string, membershipRole: string, status = "active") {
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: userId,
      status,
      membershipRole,
    });
  }

  /**
   * Company A: viewer (admin), alice, dave (archived). Company B: viewer (operator), bob.
   * Company C (the viewer is not in it): alice, carol, dave.
   */
  async function seed() {
    const a = await company("Company A");
    const b = await company("Company B");
    const c = await company("Company C");
    const viewer = await person("viewer");
    const alice = await person("alice");
    const bob = await person("bob");
    const carol = await person("carol");
    const dave = await person("dave");
    const operatorOnly = await person("operator-only");
    const root = await person("root");
    await member(a.id, viewer, "admin");
    await member(b.id, viewer, "operator");
    await member(a.id, alice, "operator");
    await member(c.id, alice, "admin");
    await member(b.id, bob, "operator");
    await member(c.id, carol, "owner");
    await member(a.id, dave, "operator", "archived");
    await member(c.id, dave, "operator");
    await member(a.id, operatorOnly, "operator");
    await db.insert(instanceUserRoles).values({ userId: root, role: "instance_admin" });
    const viewerActor: ActorShape = {
      userId: viewer,
      companyIds: [a.id, b.id],
      memberships: [
        { companyId: a.id, membershipRole: "admin", status: "active" },
        { companyId: b.id, membershipRole: "operator", status: "active" },
      ],
    };
    return { a, b, c, viewer, alice, bob, carol, dave, operatorOnly, root, viewerActor };
  }

  it("gives a company admin only the people of their own companies, counted only there", async () => {
    const s = await seed();
    const app = await createApp(db, s.viewerActor);

    const res = await request(app).get("/api/admin/users");

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ids = (res.body as Array<{ id: string }>).map((user) => user.id).sort();
    expect(ids).toEqual([s.viewer, s.alice, s.bob, s.operatorOnly].sort());
    const alice = (res.body as Array<{ id: string; activeCompanyMembershipCount: number }>)
      .find((user) => user.id === s.alice)!;
    // Alice is also in Company C, which the viewer must not learn about.
    expect(alice.activeCompanyMembershipCount).toBe(1);

    const search = await request(app).get("/api/admin/users").query({ query: "carol" });
    expect(search.status).toBe(200);
    expect(search.body).toEqual([]);
  });

  it("shows a shared person's memberships only in the viewer's companies", async () => {
    const s = await seed();
    const app = await createApp(db, s.viewerActor);

    const res = await request(app).get(`/api/admin/users/${s.alice}/company-access`);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.user.id).toBe(s.alice);
    const companyIds = (res.body.companyAccess as Array<{ companyId: string }>).map((row) => row.companyId);
    expect(companyIds).toEqual([s.a.id]);
    expect(JSON.stringify(res.body)).not.toContain("Company C");
  });

  it("answers 404 for a person who shares no active company with the viewer", async () => {
    const s = await seed();
    const app = await createApp(db, s.viewerActor);

    const carol = await request(app).get(`/api/admin/users/${s.carol}/company-access`);
    expect(carol.status).toBe(404);
    // Dave's Company A membership is archived; his only active company is C.
    const dave = await request(app).get(`/api/admin/users/${s.dave}/company-access`);
    expect(dave.status).toBe(404);
    const missing = await request(app).get(`/api/admin/users/no-such-user/company-access`);
    expect(missing.status).toBe(404);
  });

  it("keeps the 403 for people who are not an owner or admin anywhere", async () => {
    const s = await seed();
    const app = await createApp(db, {
      userId: s.operatorOnly,
      companyIds: [s.a.id],
      memberships: [{ companyId: s.a.id, membershipRole: "operator", status: "active" }],
    });

    expect((await request(app).get("/api/admin/users")).status).toBe(403);
    expect((await request(app).get(`/api/admin/users/${s.viewer}/company-access`)).status).toBe(403);
  });

  it("refuses every write to a company admin", async () => {
    const s = await seed();
    const app = await createApp(db, s.viewerActor);

    const access = await request(app)
      .put(`/api/admin/users/${s.alice}/company-access`)
      .send({ companyIds: [s.a.id, s.b.id] });
    expect(access.status).toBe(403);
    const promote = await request(app).post(`/api/admin/users/${s.alice}/promote-instance-admin`).send({});
    expect(promote.status).toBe(403);
    const demote = await request(app).post(`/api/admin/users/${s.root}/demote-instance-admin`).send({});
    expect(demote.status).toBe(403);

    const rows = await db.select().from(companyMemberships);
    expect(rows.filter((row) => row.principalId === s.alice && row.companyId === s.b.id)).toEqual([]);
  });

  it("leaves the instance admin's whole directory unchanged", async () => {
    const s = await seed();
    const app = await createApp(db, { userId: s.root, companyIds: [], memberships: [], isInstanceAdmin: true });

    const res = await request(app).get("/api/admin/users");
    expect(res.status).toBe(200);
    const ids = (res.body as Array<{ id: string }>).map((user) => user.id);
    expect(ids).toEqual(expect.arrayContaining([s.viewer, s.alice, s.bob, s.carol, s.dave, s.operatorOnly, s.root]));
    const alice = (res.body as Array<{ id: string; activeCompanyMembershipCount: number }>)
      .find((user) => user.id === s.alice)!;
    expect(alice.activeCompanyMembershipCount).toBe(2);

    const access = await request(app).get(`/api/admin/users/${s.alice}/company-access`);
    expect(access.status).toBe(200);
    expect((access.body.companyAccess as Array<{ companyId: string }>).map((row) => row.companyId).sort())
      .toEqual([s.a.id, s.c.id].sort());
  });
});
