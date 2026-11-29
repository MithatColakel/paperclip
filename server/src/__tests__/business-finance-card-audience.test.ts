import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  issueAccessGrants,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import type { BusinessBudgetRequestCreated, BusinessCardOpenedResult, BusinessDecisionMoneyBlock } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { businessFinanceReturnRoutes } from "../routes/business-finance-returns.js";
import { businessFinanceStopRoutes } from "../routes/business-finance-stops.js";
import { issueRoutes } from "../routes/issues.js";
import { issueReadSqlCondition, type AuthorizationActor } from "../services/authorization.js";
import { decisionRoutingService } from "../services/departments/decision-routing.js";
import { departmentService } from "../services/departments/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase-2 review decision B, 2026-11-29): a finance card on a private product. Its host task sits in the
 * product's private project, so upstream makes it private; the card's deciders (the marketing room's for a stop card, the
 * owners for a budget card) and the active owners get read grants on it, so the Decision Center shows them their card,
 * while a member outside its audience still sees nothing of it. Settle-on-read gives a person of the audience who lacks
 * the grant (a revoked one, an owner who joined later) the grant again, so an open card that blocks the next card for the
 * same work is never hidden from the people who decide it. Synthetic companies, products, people and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance card audience tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

// 2026-11-28 12:00 in Istanbul: the last complete day is 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const DAY_MS = 86_400_000;
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;
const PRODUCT = "Gizli örnek uygulama";

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
}

describeEmbeddedPostgres("finance cards on a private product reach their deciders (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = randomUUID();
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, lateOwner: `u-${randomUUID()}` };
  const agent = randomUUID();
  const run = randomUUID();
  const project = randomUUID();
  const area = randomUUID();
  const source = randomUUID();
  const campaign = { first: randomUUID(), second: randomUUID() };
  const item = randomUUID();

  const board = (userId: string, membershipRole: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company],
    memberships: [{ companyId: company, membershipRole, status: "active" }],
    isInstanceAdmin: false,
  });
  const actors = {
    owner: board(users.owner, "owner"),
    decider: board(users.decider, "operator"),
    member: board(users.member, "operator"),
    lateOwner: board(users.lateOwner, "owner"),
    reader: { type: "agent", source: "agent_jwt", companyId: company, agentId: agent, runId: run },
  } satisfies Record<string, Actor>;

  function withActor(actor: Actor, mount: (app: express.Express) => void) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    mount(testApp);
    testApp.use(errorHandler);
    return testApp;
  }
  const financeApp = (actor: Actor) =>
    withActor(actor, (app) => {
      app.use("/api", businessFinanceStopRoutes(db, { now: () => NOW }));
      app.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
      app.use("/api", businessFinanceReturnRoutes(db, { now: () => NOW }));
    });
  const answerApp = (actor: Actor) => withActor(actor, (app) => app.use("/api", issueRoutes(db, {} as any, {})));
  const base = `/api/companies/${company}/business-finance`;

  /** Active grants on a task, as `<subject type>:<subject id>`. */
  const grantsOf = async (issueId: string) =>
    (await db.select().from(issueAccessGrants).where(and(eq(issueAccessGrants.issueId, issueId), isNull(issueAccessGrants.revokedAt))))
      .map((grant) => `${grant.subjectType}:${grant.subjectId}`)
      .sort();
  /** The card as the person's Decision Center lists it (the task read rule of the decision center route), or null. */
  const inCenter = async (actor: Actor, interactionId: string | null) => {
    const center = await decisionRoutingService(db).center(company, actor.userId as string, "all", {
      readCondition: await issueReadSqlCondition(db, actor as AuthorizationActor),
    });
    return center.items.find((entry) => entry.subjectKind === "interaction" && entry.subjectId === interactionId) ?? null;
  };
  const grantActivity = async (actorId: string) =>
    db.select().from(activityLog).where(and(eq(activityLog.companyId, company), eq(activityLog.action, "issue_access_grant.created"), eq(activityLog.actorId, actorId)));

  beforeAll(async () => {
    vi.stubEnv("PAPERCLIP_ISSUE_PRIVACY_MODE", "enforce");
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-card-audience-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: company, name: "Örnek şirket", issuePrefix: `G${company.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(authUsers).values(
      (Object.keys(users) as Array<keyof typeof users>).map((key) => ({ id: users[key], name: key, email: `${key}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    // The late owner joins only in the repair test.
    await db.insert(companyMemberships).values([
      { companyId: company, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values({ id: agent, companyId: company, name: "Büyüme analisti", role: "analyst", status: "idle" });
    await db.insert(heartbeatRuns).values({ id: run, companyId: company, agentId: agent, status: "running", contextSnapshot: {} });
    // A private product: nobody is an access member of its project, the owner included.
    await db.insert(projects).values({ id: project, companyId: company, name: PRODUCT, visibility: "private" });
    await departmentService(db).applyPreset(company, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values({ companyId: company, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent] });
    await db.insert(businessDataSources).values({
      id: source, companyId: company, key: "apple-ads-gizli", name: `Apple Ads · ${PRODUCT}`, mode: "device_push", service: "apple_ads",
      projectId: project, connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt: NOW,
    });
    await db.insert(businessAreas).values({
      id: area, companyId: company, key: "apple-ads-gizli", name: "Apple Ads · Gizli", channel: "apple_ads", projectId: project, returnMeasure: "campaign", status: "active",
    });
    await db.insert(businessCampaigns).values([
      { id: campaign.first, companyId: company, sourceId: source, externalId: "1500000201", name: "Örnek kampanya bir", channel: "apple_ads", projectId: project, areaId: area, firstSeenDay: "2026-09-01", lastSeenDay: "2026-11-27" },
      { id: campaign.second, companyId: company, sourceId: source, externalId: "1500000202", name: "Örnek kampanya iki", channel: "apple_ads", projectId: project, areaId: area, firstSeenDay: "2026-09-01", lastSeenDay: "2026-11-27" },
    ]);
    // Both lose: 50 $ a day from 1 Sep, 60-day cohorts returning 0,58 $ per 1 $.
    for (const id of [campaign.first, campaign.second]) {
      await db.insert(businessLedgerEntries).values(days("2026-09-01", "2026-11-27").map((day) => ({
        companyId: company, day, direction: "expense", category: "ad_spend", entryKind: "manual", areaId: area, projectId: project,
        businessCampaignId: id, amountCents: cents(50), currency: "USD", fxRate: "1", usdCents: cents(50), dedupeKey: `test:${randomUUID()}`, writerKind: "user",
      })));
      await db.insert(businessCohortReturns).values(days("2026-09-01", "2026-09-28").map((installDay) => ({
        companyId: company, projectId: project, scope: "campaign", businessCampaignId: id, installDay, ageDays: 60,
        grossCents: cents(36.25), proceedsCents: cents(31.9), netCents: cents(29), measuredAt: NOW, dedupeKey: `cohort:${randomUUID()}`,
      })));
    }
    await db.insert(roadmapItems).values({
      id: item, companyId: company, kind: "campaign", title: "Gizli ürünün kampanyası", status: "live", projectId: project, startDate: "2026-11-20", targetDate: "2026-12-31",
    });
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("opens a stop card whose deciders and owners see it in the Decision Center, while another member does not", async () => {
    const res = await request(financeApp(actors.reader)).post(`${base}/campaign-stops`).send({ campaignId: campaign.first });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessCardOpenedResult;
    const [task] = await db.select().from(issues).where(eq(issues.id, card.issue.id));
    // The task stays in the private project, so the product's name stays out of other members' view.
    expect(task).toMatchObject({ projectId: project, visibility: "private", createdByAgentId: agent });
    // Upstream's grant for the opening agent, and one for the marketing decider and one for the owner (decision B).
    expect(await grantsOf(card.issue.id)).toEqual([`agent:${agent}`, `user:${users.decider}`, `user:${users.owner}`].sort());
    const granted = await grantActivity(agent);
    expect(granted.map((row) => (row.details as Record<string, unknown>).subjectId).sort()).toEqual([users.decider, users.owner].sort());
    for (const row of granted) {
      expect(row).toMatchObject({ actorType: "agent", runId: run, entityType: "issue_access_grant" });
      expect(row.details).toMatchObject({ issueId: card.issue.id, subjectType: "user", source: "explicit" });
    }

    expect(await inCenter(actors.decider, card.link.interactionId)).toMatchObject({ isMine: true, category: "marketing" });
    expect(await inCenter(actors.owner, card.link.interactionId)).not.toBeNull();
    expect(await inCenter(actors.member, card.link.interactionId)).toBeNull();

    // The decider is the card's audience: its money block names the product the card is about.
    const block = await request(financeApp(actors.decider)).get(`${base}/decision-links/${card.link.interactionId}`);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect((block.body as BusinessDecisionMoneyBlock).stop).toMatchObject({ campaignName: "Örnek kampanya bir", productName: PRODUCT, verdict: "losing" });
    expect((await request(financeApp(actors.member)).get(`${base}/decision-links/${card.link.interactionId}`)).status).toBe(404);

    // And answers it: "Devam et".
    const answered = await request(answerApp(actors.decider)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/reject`).send({});
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect((await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, card.link.id)))[0]).toMatchObject({ state: "rejected" });
  });

  it("gives an open card's deciders the grant they lack on the next finance read, so the card that blocks the next one is never hidden from them", async () => {
    const res = await request(financeApp(actors.owner)).post(`${base}/campaign-stops`).send({ campaignId: campaign.second });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessCardOpenedResult;
    // The decider's grant is revoked (as on a card opened before decision B) and an owner joins after the card opened.
    await db.update(issueAccessGrants).set({ revokedAt: NOW }).where(and(eq(issueAccessGrants.issueId, card.issue.id), eq(issueAccessGrants.subjectId, users.decider)));
    await db.insert(companyMemberships).values({ companyId: company, principalType: "user", principalId: users.lateOwner, status: "active", membershipRole: "owner" });
    expect(await inCenter(actors.decider, card.link.interactionId)).toBeNull();
    expect(await inCenter(actors.lateOwner, card.link.interactionId)).toBeNull();

    // Any finance read settles first; here the authorized agent reads Getiri.
    expect((await request(financeApp(actors.reader)).get(`${base}/returns`)).status).toBe(200);
    expect(await inCenter(actors.decider, card.link.interactionId)).toMatchObject({ isMine: true });
    expect(await inCenter(actors.lateOwner, card.link.interactionId)).not.toBeNull();
    expect(await inCenter(actors.member, card.link.interactionId)).toBeNull();
    const repaired = await grantActivity("business-finance-decisions");
    expect(repaired.map((row) => (row.details as Record<string, unknown>).subjectId).sort()).toEqual([users.decider, users.lateOwner].sort());
    expect(repaired.every((row) => row.actorType === "system")).toBe(true);
    // A second read finds nothing to add.
    expect((await request(financeApp(actors.decider)).get(`${base}/returns`)).status).toBe(200);
    expect(await grantActivity("business-finance-decisions")).toHaveLength(2);

    // The card still blocks a second card for the campaign, and every person who decides it can see it.
    const again = await request(financeApp(actors.decider)).post(`${base}/campaign-stops`).send({ campaignId: campaign.second });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "stop_card_exists", details: { linkId: card.link.id } });
  });

  it("opens a campaign budget request on a private product that the owners who decide it see", async () => {
    const res = await request(financeApp(actors.decider)).post(`${base}/budget-requests`).send({ roadmapItemId: item, amountCents: cents(500), reason: "Hazırlık için" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const created = res.body as BusinessBudgetRequestCreated;
    const [task] = await db.select().from(issues).where(eq(issues.id, created.issue.id));
    expect(task).toMatchObject({ projectId: project, visibility: "private", createdByUserId: users.decider });
    // The requester reads it as its creator; the owners decide it, so they get the grants.
    expect(await grantsOf(created.issue.id)).toEqual([`user:${users.lateOwner}`, `user:${users.owner}`].sort());
    for (const owner of [actors.owner, actors.lateOwner]) expect(await inCenter(owner, created.link.interactionId)).toMatchObject({ category: "budget" });
    expect(await inCenter(actors.member, created.link.interactionId)).toBeNull();
  });

  it("settles first when a budget, overrun or connection card is asked again, so the refusal never comes from a card hidden from its deciders", async () => {
    // Three open cards on the private product that the owners decide and the owner did not open: the campaign budget
    // request above, an overrun card (a 2.800 $ plan against a 3.000 $ month-end forecast) and a connection request.
    await db.insert(businessBudgets).values({ companyId: company, areaId: area, month: "2026-11", amountCents: cents(2800), status: "approved", decidedByUserId: users.owner, decidedAt: NOW });
    const overrun = await request(financeApp(actors.reader)).post(`${base}/budget-overruns`).send({ areaId: area, month: "2026-11" });
    expect(overrun.status, JSON.stringify(overrun.body)).toBe(201);
    const connection = await request(financeApp(actors.reader)).post(`${base}/connection-requests`).send({ service: "adapty", projectId: project });
    expect(connection.status, JSON.stringify(connection.body)).toBe(201);
    const [budgetLink] = await db.select().from(businessDecisionLinks).where(and(eq(businessDecisionLinks.roadmapItemId, item), eq(businessDecisionLinks.state, "open")));
    const opened = (body: unknown) => ({ issueId: (body as BusinessCardOpenedResult).issue.id, interactionId: (body as BusinessCardOpenedResult).link.interactionId });
    const cards = { budget: { issueId: budgetLink!.issueId!, interactionId: budgetLink!.interactionId }, overrun: opened(overrun.body), connection: opened(connection.body) };
    // The owner loses the grant on all three, as on a card opened before decision B or a product made private later.
    const revoke = () =>
      db.update(issueAccessGrants).set({ revokedAt: NOW }).where(
        and(inArray(issueAccessGrants.issueId, Object.values(cards).map((card) => card.issueId)), eq(issueAccessGrants.subjectId, users.owner), isNull(issueAccessGrants.revokedAt)),
      );
    const asks = [
      { card: cards.budget, code: "budget_request_open", ask: () => request(financeApp(actors.owner)).post(`${base}/budget-requests`).send({ roadmapItemId: item, amountCents: cents(600), reason: "Daha fazla hazırlık" }) },
      { card: cards.overrun, code: "overrun_card_exists", ask: () => request(financeApp(actors.owner)).post(`${base}/budget-overruns`).send({ areaId: area, month: "2026-11" }) },
      { card: cards.connection, code: "connection_request_open", ask: () => request(financeApp(actors.reader)).post(`${base}/connection-requests`).send({ service: "adapty", projectId: project }) },
    ];
    for (const { card, code, ask } of asks) {
      await revoke();
      expect(await inCenter(actors.owner, card.interactionId), code).toBeNull();
      const again = await ask();
      expect([again.status, again.body.code]).toEqual([409, code]);
      // The route settled first, so the card that refused it is visible to the owner who decides it.
      expect(await inCenter(actors.owner, card.interactionId), code).not.toBeNull();
    }
  });
});
