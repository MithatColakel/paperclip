import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  aiAccountHosts,
  authUsers,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  heartbeatRuns,
  issues,
  projects,
} from "@paperclipai/db";
import type { BusinessCardOpenedResult } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { issueRoutes } from "../routes/issues.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, owner request 2026-11-30): "Projelerde zorunlu olmasın ama eklenmek istediğinde bildirilsin". A
 * marketing decider (a person) asks the owners for a connection through `POST /connection-requests` (doc §6.3.6, §7.6,
 * §7.7, §10.5); owners connect a source themselves, other members and viewers are refused, and the agents' rules stay
 * as they were. One open request per service and product (a request without a product is its own), the card names who
 * asked, and approving it keeps each service's behaviour. Synthetic companies, products, people and figures only.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance connection request tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const NOW = new Date("2026-11-30T09:00:00.000Z");
type Actor = Record<string, unknown>;

describeEmbeddedPostgres("people's connection requests (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, viewer: `u-${randomUUID()}` };
  const agent = { reader: randomUUID() };
  const run = { reader: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), other: randomUUID() };
  const source = { adaptyA: randomUUID(), appleA: randomUUID() };
  const hostId = randomUUID();

  const board = (userId: string, membershipRole: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company.a],
    memberships: [{ companyId: company.a, membershipRole, status: "active" }],
    isInstanceAdmin: false,
  });
  const actors = {
    owner: board(users.owner, "owner"),
    decider: board(users.decider, "operator"),
    member: board(users.member, "operator"),
    viewer: board(users.viewer, "viewer"),
    reader: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.reader, runId: run.reader } as Actor,
  } satisfies Record<string, Actor>;

  function withActor(actor: Actor, routes: express.Router) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", routes);
    testApp.use(errorHandler);
    return testApp;
  }
  const base = `/api/companies/${company.a}/business-finance`;
  async function ask(actor: Actor, body: unknown) {
    const res = await request(withActor(actor, businessFinanceCardRoutes(db, { now: () => NOW }))).post(`${base}/connection-requests`).send(body as object);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res;
  }
  async function moneyBlock(interactionId: string) {
    return request(withActor(actors.owner, businessFinanceCardRoutes(db, { now: () => NOW }))).get(`${base}/decision-links/${interactionId}`);
  }
  async function answer(card: BusinessCardOpenedResult, verb: "accept" | "reject") {
    return request(withActor(actors.owner, issueRoutes(db, {} as any, {})))
      .post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/${verb}`)
      .send({});
  }
  const linkOf = async (id: string) => (await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, id)))[0]!;
  const routeOf = async (interactionId: string) =>
    (await db.select().from(decisionRoutes).where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, interactionId))))[0]!;
  const sourcesOf = async (service: string) =>
    db.select().from(businessDataSources).where(and(eq(businessDataSources.companyId, company.a), eq(businessDataSources.service, service)));

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-asks-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `A${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    const names: Record<string, string> = { owner: "Sahip", decider: "Karar veren", member: "Üye", viewer: "İzleyici" };
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: names[key]!, email: `${key}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.viewer, status: "active", membershipRole: "viewer" },
    ]);
    await db.insert(agents).values({ id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" });
    await db.insert(heartbeatRuns).values({ id: run.reader, companyId: company.a, agentId: agent.reader, status: "running", contextSnapshot: {} });
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.other, companyId: company.b, name: "Başka ürün" },
    ]);
    // "Karar veren" decides the marketing room; "Üye" decides nothing.
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values({ companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] });
    await db.insert(aiAccountHosts).values({ id: hostId, name: `Örnek Mac ${hostId.slice(0, 4)}`, kind: "mac" });
    await db.insert(businessDataSources).values([
      { id: source.adaptyA, companyId: company.a, key: "adapty-ornek-uygulama-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty", projectId: project.a, connectionStatus: "connected" },
      {
        id: source.appleA,
        companyId: company.a,
        key: "apple-ads-ornek-uygulama-a",
        name: "Apple Ads · Örnek uygulama A",
        mode: "device_push",
        service: "apple_ads",
        projectId: project.a,
        connectionStatus: "not_connected",
        deviceId: hostId,
      },
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("lets a marketing decider ask, tells an owner to connect directly, refuses other people and keeps the agents' rules", async () => {
    const owner = await ask(actors.owner, { service: "appsflyer" });
    expect([owner.status, owner.body.code]).toEqual([403, "business_finance_forbidden"]);
    expect(owner.body.error).toContain("Finans › Kaynaklar");
    const member = await ask(actors.member, { service: "appsflyer" });
    expect([member.status, member.body.code]).toEqual([403, "business_finance_forbidden"]);
    // A viewer never writes (company access answers first, with no finance code).
    const viewer = await ask(actors.viewer, { service: "appsflyer" });
    expect([viewer.status, viewer.body.code]).toEqual([403, undefined]);
    // Agents: the product stays required and the reason stays free of numbers, as before.
    expect((await ask(actors.reader, { service: "appsflyer" })).status).toBe(400);
    const digits = await ask(actors.reader, { service: "appsflyer", projectId: project.b, reason: "Son 30 gün" });
    expect([digits.status, digits.body.code]).toEqual([422, "reason_has_numbers"]);

    const strict = await ask(actors.decider, { service: "appsflyer", value: "secret" });
    expect(strict.status).toBe(400);
    const meta = await ask(actors.decider, { service: "meta_ads" });
    expect([meta.status, meta.body.code]).toEqual([422, "service_not_available"]);
    const foreign = await ask(actors.decider, { service: "appsflyer", projectId: project.other });
    expect([foreign.status, foreign.body.code]).toEqual([422, "link_not_in_company"]);
    expect((await ask(actors.decider, { service: "appsflyer", projectId: randomUUID() })).status).toBe(404);
    // Product A's Adapty source works.
    const connected = await ask(actors.decider, { service: "adapty", projectId: project.a });
    expect([connected.status, connected.body.code, connected.body.details?.sourceId]).toEqual([409, "source_already_connected", source.adaptyA]);
    // While Finance is off, only owners work in it.
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const off = await ask(actors.decider, { service: "appsflyer" });
      expect([off.status, off.body.code]).toEqual([409, "business_finance_disabled"]);
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    expect(await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.companyId, company.a))).toEqual([]);

    // The decider asks for AppsFlyer for the company (no product): the owners' "Erişim ve güvenlik" card.
    const res = await ask(actors.decider, { service: "appsflyer" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessCardOpenedResult;
    expect(await linkOf(card.link.id)).toMatchObject({
      kind: "connection_request",
      state: "open",
      sourceId: null,
      requestedService: "appsflyer",
      requestedProjectId: null,
      openedByActorType: "user",
      openedById: users.decider,
      details: { flow: "key_entry", deviceName: null },
    });
    const route = await routeOf(card.link.interactionId!);
    expect(route).toMatchObject({ category: "access_security", deciderUserIds: [users.owner], departmentId: null });
    expect(route.card).toMatchObject({
      question: "AppsFlyer okuma bağlantısı kurulsun mu?",
      why: "Karar veren bu verinin Finans'a gelmesini istiyor. Bağlamak isteğe bağlı; bağlanmazsa Finans olduğu gibi çalışır.",
      ifYes: "Kaynaklar'da Kaynak ekle ile ürünü seçip AppsFlyer kaynağını eklersin; anahtarı yalnız sen yazarsın.",
    });
    expect(route.card?.technicalDetails).toContain("İsteyen: Karar veren · pazarlama kararlarını veren kişi");
    expect(route.card?.technicalDetails).toContain('Nasıl bağlanır: Finans › Kaynaklar › Kaynak ekle › AppsFlyer › "Nasıl bağlanır?"');
    const [task] = await db.select().from(issues).where(eq(issues.id, card.issue.id));
    expect(task).toMatchObject({ title: "Bağlantı isteği: AppsFlyer", projectId: null, assigneeAgentId: null, createdByUserId: users.decider });
    const [requested] = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.action, "business_finance.connection_requested"), eq(activityLog.entityId, card.link.id)));
    expect(requested).toMatchObject({ actorType: "user", actorId: users.decider, details: { linkId: card.link.id, service: "appsflyer", projectId: null } });
    const block = await moneyBlock(card.link.interactionId!);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect(block.body).toMatchObject({
      openedBy: { actorType: "user", name: "Karar veren" },
      connection: { service: "appsflyer", productName: null, sourceId: null, flow: "key_entry", flowPath: "/finance/sources" },
    });

    // A second request for the same subject answers the open one (the module's duplicate rule).
    const again = await ask(actors.decider, { service: "appsflyer" });
    expect([again.status, again.body.code, again.body.details?.linkId]).toEqual([409, "connection_request_open", card.link.id]);
    // A product is its own subject, and a person's open request for it also answers an agent's.
    const productB = await ask(actors.decider, { service: "appsflyer", projectId: project.b, reason: "Kampanya kurulumlarını 2 ayrı uygulamada görmek için." });
    expect(productB.status, JSON.stringify(productB.body)).toBe(201);
    expect((await routeOf((productB.body as BusinessCardOpenedResult).link.interactionId!)).card?.why).toBe("Kampanya kurulumlarını 2 ayrı uygulamada görmek için.");
    const agentDuplicate = await ask(actors.reader, { service: "appsflyer", projectId: project.b });
    expect([agentDuplicate.status, agentDuplicate.body.code]).toEqual([409, "connection_request_open"]);

    // Product A's Apple Ads source exists but is not connected: the card names its Mac and the device flow.
    const apple = await ask(actors.decider, { service: "apple_ads", projectId: project.a });
    expect(apple.status, JSON.stringify(apple.body)).toBe(201);
    const appleCard = apple.body as BusinessCardOpenedResult;
    expect(await linkOf(appleCard.link.id)).toMatchObject({ sourceId: source.appleA, requestedProjectId: project.a, details: { flow: "device_setup", deviceName: `Örnek Mac ${hostId.slice(0, 4)}` } });
    expect((await routeOf(appleCard.link.interactionId!)).card).toMatchObject({
      question: "Örnek uygulama A için Apple Ads okuma bağlantısı kurulsun mu?",
      ifYes: "Cihazda kurulum akışı açılır; adımlardan biri sende: sağlayıcıda okuma kullanıcısını açmak.",
    });

    // Approvals keep each service's behaviour: AppsFlyer and a request without a product create no source, a named
    // Adapty product gets its source, an existing source stays the one the card links to.
    expect((await answer(card, "accept")).status).toBe(200);
    expect(await linkOf(card.link.id)).toMatchObject({ state: "approved", sourceId: null });
    expect(await sourcesOf("appsflyer")).toEqual([]);
    const adaptyB = await ask(actors.decider, { service: "adapty", projectId: project.b });
    expect(adaptyB.status, JSON.stringify(adaptyB.body)).toBe(201);
    const adaptyCard = adaptyB.body as BusinessCardOpenedResult;
    expect((await answer(adaptyCard, "accept")).status).toBe(200);
    const createdB = (await sourcesOf("adapty")).find((row) => row.projectId === project.b);
    expect(createdB).toMatchObject({ connectionStatus: "not_connected", createdByUserId: users.owner });
    expect(await linkOf(adaptyCard.link.id)).toMatchObject({ state: "approved", sourceId: createdB!.id });
    expect((await answer(appleCard, "reject")).status).toBe(200);
    expect(await linkOf(appleCard.link.id)).toMatchObject({ state: "rejected", sourceId: source.appleA });
    // Once answered, the same subject may be asked again.
    const reopened = await ask(actors.decider, { service: "appsflyer" });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(201);
    // Without a product the request may be about a product still without a source: product A's working Adapty source
    // does not refuse it.
    const adaptyCompany = await ask(actors.decider, { service: "adapty" });
    expect(adaptyCompany.status, JSON.stringify(adaptyCompany.body)).toBe(201);
    expect(await linkOf((adaptyCompany.body as BusinessCardOpenedResult).link.id)).toMatchObject({ sourceId: null, requestedProjectId: null });
  });

  // Fork (finance) AdMob and DigitalOcean (2026-12-01, doc §8.10, §8.11): both are askable; only the owner adds them,
  // with the AdMob app id or the DigitalOcean project names, so an approval creates neither source.
  it("lets a marketing decider ask for AdMob and DigitalOcean, and an approval creates neither source", async () => {
    for (const [service, projectId] of [["admob", project.a], ["digitalocean", null]] as const) {
      const res = await ask(actors.decider, { service, ...(projectId ? { projectId } : {}) });
      expect(res.status, `${service} ${JSON.stringify(res.body)}`).toBe(201);
      const card = res.body as BusinessCardOpenedResult;
      expect((await routeOf(card.link.interactionId!)).card.ifYes, service).toContain("Kaynak ekle");
      expect((await answer(card, "accept")).status).toBe(200);
      expect(await linkOf(card.link.id)).toMatchObject({ state: "approved", sourceId: null });
      expect(await sourcesOf(service)).toEqual([]);
    }
    // One DigitalOcean source per company: once it works (whatever its product), nobody asks for it again.
    await db.insert(businessDataSources).values({
      companyId: company.a, key: "digitalocean", name: "DigitalOcean", mode: "server_pull", service: "digitalocean", projectId: null,
      providerProjectNames: ["ornek-sunucular"], connectionStatus: "connected",
    });
    for (const body of [{ service: "digitalocean" }, { service: "digitalocean", projectId: project.a }]) {
      const refused = await ask(actors.decider, body);
      expect([refused.status, refused.body.code], JSON.stringify(body)).toEqual([409, "source_already_connected"]);
    }
  });

  it("writes no name, product or note into any finance activity row", async () => {
    const rows = await db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), like(activityLog.action, "business_finance.%")));
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      const text = JSON.stringify(row.details ?? {});
      for (const word of ["Örnek", "Karar veren", "Kampanya", "AppsFlyer", "Sahip"]) expect(text, `${row.action}: ${text}`).not.toContain(word);
    }
  });
});
