import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  projects,
} from "@paperclipai/db";
import type { BusinessForecastProposalView, BusinessForecastView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceForecastRoutes } from "../routes/business-finance-forecast.js";
import { departmentService } from "../services/departments/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance) plan 2026-12-04: who may read the 1-year forecast and a new campaign's outlook
 * (`GET /returns/forecast`, `GET /returns/forecast/proposal`; doc/business-finance.md §4.12, §5.2, §5.3). The same
 * readers as `GET /returns/long-term`: owners, marketing deciders and authorized agents; every other member and agent
 * 403, finance off 409 for non-owners, a bad query 400, the company boundary kept, private product names hidden from
 * readers who are not owners, nothing written. The numbers themselves are business-finance-forecast.test.ts's.
 * Made-up names only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance forecast route tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

const NOW = new Date("2026-11-28T09:00:00.000Z");

describeEmbeddedPostgres("finance 1-year forecast routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, viewer: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), secret: randomUUID(), other: randomUUID() };

  const board = (userId: string, companyId: string, membershipRole: string): Actor => ({
    type: "board", source: "session", userId, companyIds: [companyId], memberships: [{ companyId, membershipRole, status: "active" }], isInstanceAdmin: false,
  });
  const actors = {
    owner: board(users.owner, company.a, "owner"),
    decider: board(users.decider, company.a, "operator"),
    member: board(users.member, company.a, "operator"),
    viewer: board(users.viewer, company.a, "viewer"),
    ownerB: board(users.ownerB, company.b, "owner"),
    localBoard: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    reader: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.reader },
    readerScoped: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.reader, keyScope: { kind: "task_bridge", projectId: project.a } },
    otherAgent: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.other },
    agentB: { type: "agent", source: "agent_key", companyId: company.b, agentId: agent.b },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceForecastRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const forecastPath = (companyId = company.a) => `/api/companies/${companyId}/business-finance/returns/forecast`;
  const proposalPath = (companyId = company.a, projectId = project.a) => `${forecastPath(companyId)}/proposal?projectId=${projectId}`;
  async function read<T>(actor: Actor, path: string): Promise<T> {
    const res = await request(app(actor)).get(path);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as T;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-forecast-routes-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `F${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values(
      (Object.keys(users) as Array<keyof typeof users>).map((key) => ({ id: users[key], name: key, email: `${key}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.viewer, status: "active", membershipRole: "viewer" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.b, companyId: company.b, name: "Diğer şirketin ajanı", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.secret, companyId: company.a, name: "Gizli örnek ürün", visibility: "private" },
      { id: project.other, companyId: company.b, name: "Başka uygulama" },
    ]);
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    // An Adapty source per product puts the product on the forecast page even before it has a model.
    const adapty = (companyId: string, key: string, projectId: string) => ({
      companyId, key, name: `adapty ${key}`, mode: "server_pull", service: "adapty", projectId,
      connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt: NOW,
    });
    await db.insert(businessDataSources).values([
      adapty(company.a, "adapty-a", project.a),
      adapty(company.a, "adapty-gizli", project.secret),
      adapty(company.b, "adapty-b", project.other),
    ]);
  });

  afterAll(async () => {
    await (db as any)?.$client?.end?.();
    await tempDb?.cleanup();
  });

  it("answers each reader of the §5.2 matrix, keeps finance off for non-owners and checks the query", async () => {
    for (const actor of [actors.owner, actors.localBoard, actors.decider, actors.reader]) {
      const view = await read<BusinessForecastView>(actor, forecastPath());
      expect(view.products.map((product) => product.projectId).sort()).toEqual([project.a, project.secret].sort());
      const proposal = await read<BusinessForecastProposalView>(actor, `${proposalPath()}&country=tr`);
      expect(proposal).toMatchObject({ projectId: project.a, country: "TR", forecast: null });
    }
    for (const actor of [actors.member, actors.viewer, actors.otherAgent, actors.readerScoped]) {
      for (const path of [forecastPath(), proposalPath()]) {
        const res = await request(app(actor)).get(path);
        expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(403);
        expect(res.body.code).toBe("business_finance_forbidden");
        expect(res.headers["cache-control"]).toBe("no-store");
      }
    }
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      for (const actor of [actors.decider, actors.reader]) {
        for (const path of [forecastPath(), proposalPath()]) {
          const res = await request(app(actor)).get(path);
          expect(res.status, path).toBe(409);
          expect(res.body.code).toBe("business_finance_disabled");
        }
      }
      await read<BusinessForecastView>(actors.owner, forecastPath());
      await read<BusinessForecastProposalView>(actors.owner, proposalPath());
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    expect((await request(app(actors.owner)).get("/api/companies/not-a-uuid/business-finance/returns/forecast")).status).toBe(404);
    for (const path of [
      `${forecastPath()}?month=2026-13`,
      `${forecastPath()}?projectId=abc`,
      `${forecastPath()}?month=2026-11&month=2026-10`,
      `${forecastPath()}/proposal`,
      `${forecastPath()}/proposal?projectId=abc`,
      `${proposalPath()}&country=TUR`,
      `${proposalPath()}&cpiCents=abc`,
      `${proposalPath()}&spendCents=-5`,
    ]) {
      const res = await request(app(actors.owner)).get(path);
      expect(res.status, path).toBe(400);
      expect(res.body.code).toBe("invalid_query");
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("keeps the company boundary, hides a private product's name from readers who are not owners and writes nothing", async () => {
    const before = await db.select().from(activityLog);
    for (const actor of [actors.ownerB, actors.agentB]) {
      for (const path of [forecastPath(), proposalPath()]) expect((await request(app(actor)).get(path)).status, path).toBe(403);
    }
    const ownerView = await read<BusinessForecastView>(actors.owner, forecastPath());
    expect(ownerView.products.find((product) => product.projectId === project.secret)?.name).toBe("Gizli örnek ürün");
    for (const actor of [actors.decider, actors.reader]) {
      const view = await read<BusinessForecastView>(actor, forecastPath());
      expect(view.products.find((product) => product.projectId === project.secret)?.name ?? null).toBeNull();
      expect(view.products.find((product) => product.projectId === project.a)?.name).toBe("Örnek uygulama A");
      expect(JSON.stringify(view)).not.toContain("Gizli örnek ürün");
    }
    const viewB = await read<BusinessForecastView>(actors.ownerB, forecastPath(company.b));
    expect(viewB.products.map((product) => product.projectId)).toEqual([project.other]);
    expect(JSON.stringify(viewB)).not.toContain("Örnek uygulama A");
    // Another company's product id reads nothing of it: every query is company-scoped.
    const foreign = await read<BusinessForecastProposalView>(actors.owner, proposalPath(company.a, project.other));
    expect(foreign).toMatchObject({ projectId: project.other, cpiCents: null, cpiSource: null, forecast: null });
    expect((await db.select().from(activityLog)).length).toBe(before.length);
  });
});
