import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMeasures,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  departments,
  heartbeatRuns,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import type { BusinessCardOpenedResult, BusinessDecisionMoneyBlock, BusinessReturnsView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { businessFinanceReturnRoutes } from "../routes/business-finance-returns.js";
import { businessFinanceStopRoutes } from "../routes/business-finance-stops.js";
import { issueRoutes } from "../routes/issues.js";
import { loadCampaignStopDecisions } from "../services/business-finance/stop-cards.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 2): the stop-or-continue card (doc/business-finance.md §10.4, §10.6, §6.4, §5.2). A losing ad
 * campaign's card opens on its own unassigned host task, routed to the room that decides marketing (never an area's own
 * room: decision 4 of the phase-2 integration; the owners in a company without rooms) with the §10.4 texts and every
 * number frozen on the server (the "ayda yaklaşık" clause on the last 30 days: decision 5);
 * the real answer routes settle it ("Durdur" marks the campaign stopped, "Devam et" starts the 14-day wait), a card that
 * ended without an answer settles on read and never blocks a new one; the codes, the actor rules, the money block and the
 * company boundary hold, and no activity row carries an amount or a name. Synthetic companies, products, people and
 * figures only.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance stop card tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: the last complete day is 27 Nov, so the card's month is November.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const NBSP = " ";
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;
type Actor = Record<string, unknown>;

/** Every day from `from` to `to`, both included. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
}

describeEmbeddedPostgres("finance stop-or-continue cards (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider1: `u-${randomUUID()}`, decider2: `u-${randomUUID()}`, member: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const run = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), other: randomUUID() };
  const area = { a: randomUUID(), b: randomUUID(), otherCompany: randomUUID() };
  const source = { appleA: randomUUID(), appleB: randomUUID(), adaptyA: randomUUID(), appleOther: randomUUID() };
  const campaign = {
    losing: randomUUID(),
    profitable: randomUUID(),
    borderline: randomUUID(),
    early: randomUUID(),
    kept: randomUUID(),
    roomed: randomUUID(),
    screen: randomUUID(),
    otherCompany: randomUUID(),
  };
  const room: { marketing: string; creative: string } = { marketing: "", creative: "" };

  const board = (userId: string, companyId: string, membershipRole: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole, status: "active" }],
    isInstanceAdmin: false,
  });
  const agentActor = (agentId: string, companyId: string, runId?: string): Actor => ({
    type: "agent",
    source: "agent_jwt",
    companyId,
    agentId,
    ...(runId ? { runId } : {}),
  });
  const actors = {
    owner: board(users.owner, company.a, "owner"),
    decider1: board(users.decider1, company.a, "operator"),
    decider2: board(users.decider2, company.a, "operator"),
    member: board(users.member, company.a, "operator"),
    ownerB: board(users.ownerB, company.b, "owner"),
    reader: agentActor(agent.reader, company.a, run.reader),
    readerNoRun: agentActor(agent.reader, company.a),
    other: agentActor(agent.other, company.a, run.other),
    agentB: agentActor(agent.b, company.b, run.b),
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
  const financeApp = (actor: Actor, at: Date = NOW) =>
    withActor(actor, (app) => {
      app.use("/api", businessFinanceStopRoutes(db, { now: () => at }));
      app.use("/api", businessFinanceCardRoutes(db, { now: () => at }));
      app.use("/api", businessFinanceReturnRoutes(db, { now: () => at }));
    });
  const answerApp = (actor: Actor) => withActor(actor, (app) => app.use("/api", issueRoutes(db, {} as any, {})));
  const base = (companyId: string = company.a) => `/api/companies/${companyId}/business-finance`;

  async function stop(actor: Actor, body: unknown, options: { companyId?: string; at?: Date } = {}) {
    const res = await request(financeApp(actor, options.at)).post(`${base(options.companyId)}/campaign-stops`).send(body as object);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res;
  }
  async function opened(actor: Actor, campaignId: string, options: { companyId?: string; at?: Date } = {}): Promise<BusinessCardOpenedResult> {
    const res = await stop(actor, { campaignId }, options);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as BusinessCardOpenedResult;
  }
  const accept = (card: BusinessCardOpenedResult, actor: Actor) =>
    request(answerApp(actor)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/accept`).send({});
  const reject = (card: BusinessCardOpenedResult, actor: Actor) =>
    request(answerApp(actor)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/reject`).send({});
  const linkOf = async (id: string) => (await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, id)))[0]!;
  const issueOf = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0]!;
  const interactionOf = async (id: string) => (await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, id)))[0]!;
  const routeOf = async (interactionId: string) =>
    (await db.select().from(decisionRoutes).where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, interactionId))))[0]!;
  const activity = async (action: string, entityId: string, companyId = company.a) =>
    db.select().from(activityLog).where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, action), eq(activityLog.entityId, entityId)));

  function spend(companyId: string, campaignId: string, areaId: string, projectId: string, perDay: number, from: string, to: string) {
    return days(from, to).map((day) => ({
      companyId,
      day,
      direction: "expense",
      category: "ad_spend",
      entryKind: "manual",
      areaId,
      projectId,
      businessCampaignId: campaignId,
      amountCents: cents(perDay),
      currency: "USD",
      fxRate: "1",
      usdCents: cents(perDay),
      dedupeKey: `test:${randomUUID()}`,
      writerKind: "user",
    }));
  }
  function cohorts(companyId: string, campaignId: string, projectId: string, ageDays: number, netPerDay: number, from: string, to: string) {
    return days(from, to).map((installDay) => ({
      companyId,
      projectId,
      scope: "campaign",
      businessCampaignId: campaignId,
      installDay,
      ageDays,
      grossCents: cents(netPerDay * 1.25),
      proceedsCents: cents(netPerDay * 1.1),
      netCents: cents(netPerDay),
      measuredAt: NOW,
      dedupeKey: `cohort:${randomUUID()}`,
    }));
  }
  const paid = (companyId: string, campaignId: string, projectId: string, day: string, value: number) => ({
    companyId,
    day,
    metric: "new_paid_by_install",
    unit: "count",
    value: String(value),
    projectId,
    businessCampaignId: campaignId,
    dedupeKey: `paid:${randomUUID()}`,
  });

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-stop-cards-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `S${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    const names: Record<string, string> = { owner: "Sahip", decider1: "Karar veren 1", decider2: "Karar veren 2", member: "Üye", ownerB: "Başka sahip" };
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: names[key]!, email: `${key}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider1, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.decider2, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.b, companyId: company.b, name: "Diğer şirketin ajanı", role: "engineer", status: "idle" },
    ]);
    await db.insert(heartbeatRuns).values([
      { id: run.reader, companyId: company.a, agentId: agent.reader, status: "running", contextSnapshot: {} },
      { id: run.other, companyId: company.a, agentId: agent.other, status: "running", contextSnapshot: {} },
      { id: run.b, companyId: company.b, agentId: agent.b, status: "running", contextSnapshot: {} },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.other, companyId: company.b, name: "Başka ürün" },
    ]);
    // Company A has rooms: "Karar veren 1" decides marketing, "Karar veren 2" decides in the creative room. Company B has none.
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [
        { roomKey: "pazarlama", userId: users.decider1, role: "decider" },
        { roomKey: "kreatif", userId: users.decider2, role: "decider" },
      ],
      leads: [],
    });
    const rooms = await db.select({ id: departments.id, key: departments.key }).from(departments).where(eq(departments.companyId, company.a));
    room.marketing = rooms.find((row) => row.key === "pazarlama")!.id;
    room.creative = rooms.find((row) => row.key === "kreatif")!.id;
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessDataSources).values([
      { id: source.appleA, companyId: company.a, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "connected" },
      { id: source.appleB, companyId: company.a, key: "apple-ads-ornek-uygulama-b", name: "Apple Ads · Örnek uygulama B", mode: "device_push", service: "apple_ads", projectId: project.b, connectionStatus: "connected" },
      { id: source.adaptyA, companyId: company.a, key: "adapty-ornek-uygulama-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty", projectId: project.a, connectionStatus: "connected" },
      { id: source.appleOther, companyId: company.b, key: "apple-ads-baska-urun", name: "Apple Ads · Başka ürün", mode: "device_push", service: "apple_ads", projectId: project.other, connectionStatus: "connected" },
    ]);
    const areaRow = (id: string, companyId: string, name: string, projectId: string, departmentId: string | null = null) => ({
      id,
      companyId,
      key: `alan-${id.slice(0, 8)}`,
      name,
      channel: "apple_ads",
      projectId,
      departmentId,
      returnMeasure: "campaign",
      status: "active",
    });
    await db.insert(businessAreas).values([
      areaRow(area.a, company.a, "Apple Ads · Örnek uygulama A", project.a),
      // Area B names its own room: its stop cards go to that room's decider.
      areaRow(area.b, company.a, "Apple Ads · Örnek uygulama B", project.b, room.creative),
      areaRow(area.otherCompany, company.b, "Apple Ads · Başka ürün", project.other),
    ]);
    const campaignRow = (id: string, companyId: string, sourceId: string, externalId: string, name: string, projectId: string, extra: Record<string, unknown> = {}) => ({
      id,
      companyId,
      sourceId,
      externalId,
      name,
      channel: "apple_ads",
      projectId,
      firstSeenDay: "2026-08-01",
      lastSeenDay: "2026-11-27",
      ...extra,
    });
    await db.insert(businessCampaigns).values([
      // Not mapped: its area is the one its spend rows carry (area A).
      campaignRow(campaign.losing, company.a, source.appleA, "1500000001", "Örnek kampanya ABD", project.a),
      campaignRow(campaign.profitable, company.a, source.appleA, "1500000002", "Örnek kampanya 1", project.a, { areaId: area.a }),
      campaignRow(campaign.borderline, company.a, source.appleA, "1500000003", "Örnek kampanya Türkiye", project.a, { areaId: area.a }),
      campaignRow(campaign.early, company.a, source.appleA, "1500000004", "Örnek kampanya yeni", project.a, { areaId: area.a }),
      campaignRow(campaign.kept, company.a, source.appleA, "1500000005", "Örnek kampanya Körfez", project.a, { areaId: area.a }),
      campaignRow(campaign.roomed, company.a, source.appleB, "1500000006", "Örnek kampanya B", project.b, { areaId: area.b }),
      campaignRow(campaign.otherCompany, company.b, source.appleOther, "1500000007", "Başka kampanya", project.other, { areaId: area.otherCompany }),
      { id: campaign.screen, companyId: company.a, sourceId: source.adaptyA, kind: "adapty_screen", screenFilter: "placement_id", externalId: "ornek-ekran", name: "Örnek ekran", channel: "adapty", projectId: project.a },
    ]);
    await db.insert(businessLedgerEntries).values([
      // Losing: 50 $ a day from 1 Sep (88 days, 4.400 $; 1.350 $ in November). 7, 30 and 60-day cohorts return 0,14 · 0,42 · 0,58 $.
      ...spend(company.a, campaign.losing, area.a, project.a, 50, "2026-09-01", "2026-11-27"),
      // Profitable: 40 $ a day in August and November; August's cohorts return 1,36 $ at 60 days.
      ...spend(company.a, campaign.profitable, area.a, project.a, 40, "2026-08-01", "2026-08-31"),
      ...spend(company.a, campaign.profitable, area.a, project.a, 40, "2026-11-01", "2026-11-27"),
      // Borderline at 0,92 $; early (8 days old); kept (losing at 0,50 $); the creative room's campaign (losing at 0,50 $).
      ...spend(company.a, campaign.borderline, area.a, project.a, 30, "2026-09-01", "2026-11-27"),
      ...spend(company.a, campaign.early, area.a, project.a, 100, "2026-11-20", "2026-11-27"),
      ...spend(company.a, campaign.kept, area.a, project.a, 50, "2026-09-01", "2026-11-27"),
      ...spend(company.a, campaign.roomed, area.b, project.b, 50, "2026-09-01", "2026-11-27"),
      ...spend(company.b, campaign.otherCompany, area.otherCompany, project.other, 50, "2026-09-01", "2026-11-27"),
    ]);
    await db.insert(businessCohortReturns).values([
      ...cohorts(company.a, campaign.losing, project.a, 7, 7, "2026-09-01", "2026-11-20"),
      ...cohorts(company.a, campaign.losing, project.a, 30, 21, "2026-09-01", "2026-10-28"),
      ...cohorts(company.a, campaign.losing, project.a, 60, 29, "2026-09-01", "2026-09-28"),
      ...cohorts(company.a, campaign.profitable, project.a, 60, 54.4, "2026-08-01", "2026-08-31"),
      ...cohorts(company.a, campaign.borderline, project.a, 60, 27.6, "2026-09-01", "2026-09-28"),
      ...cohorts(company.a, campaign.kept, project.a, 60, 25, "2026-09-01", "2026-09-28"),
      ...cohorts(company.a, campaign.roomed, project.b, 60, 25, "2026-09-01", "2026-09-28"),
      ...cohorts(company.b, campaign.otherCompany, project.other, 60, 25, "2026-09-01", "2026-09-28"),
    ]);
    await db.insert(businessMeasures).values([
      paid(company.a, campaign.losing, project.a, "2026-11-05", 15),
      paid(company.a, campaign.losing, project.a, "2026-11-20", 22),
      paid(company.a, campaign.profitable, project.a, "2026-11-10", 90),
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("opens a losing campaign's card on its own host task, routed to the marketing room, with every number frozen", async () => {
    const card = await opened(actors.decider1, campaign.losing);
    const link = await linkOf(card.link.id);
    expect(link).toMatchObject({
      companyId: company.a,
      kind: "campaign_stop",
      state: "open",
      businessCampaignId: campaign.losing,
      areaId: area.a,
      month: "2026-11",
      interactionId: card.link.interactionId,
      issueId: card.issue.id,
      openedByActorType: "user",
      openedById: users.decider1,
    });
    expect(link.details).toEqual({
      verdict: "losing",
      ratio60: "0.5800",
      monthSpendCents: cents(1350),
      month: "2026-11",
      asOfDay: "2026-11-27",
      projectId: project.a,
      verdictDays: 60,
      verdictRatio: "0.5800",
      targetRatio: "1.0000",
      borderlineRatio: "0.8000",
      ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
      paybackDay: null,
      paidSubscribers: 37,
      costPerSubscriberCents: "3648.6486486",
      lifetimeSpendCents: cents(4400),
      // The last 30 complete days, 29 October to 27 November (decision 5): 30 × 50 $.
      last30SpendCents: cents(1500),
      startDay: "2026-09-01",
      ageDays: 88,
      // Only the profitable campaign of the same product is compared; the borderline, early and kept ones are not.
      otherCampaigns: [{ campaignId: campaign.profitable, costPerSubscriberCents: cents(12) }],
    });

    const task = await issueOf(card.issue.id);
    expect(task).toMatchObject({
      companyId: company.a,
      status: "todo",
      assigneeAgentId: null,
      assigneeUserId: null,
      projectId: project.a,
      originKind: "business_finance_card",
      originId: link.id,
      createdByUserId: users.decider1,
      // Product and channel only: the title reaches `issue.created`, an activity row agents read (H11).
      title: "Durdurma kararı: Örnek uygulama A · Apple Ads",
    });
    expect(JSON.stringify((await activity("issue.created", task.id))[0]?.details)).not.toContain("Örnek kampanya");

    const interaction = await interactionOf(card.link.interactionId!);
    const question = "Örnek uygulama A · Örnek kampanya ABD reklamı durdurulsun mu?";
    expect(interaction).toMatchObject({
      kind: "request_confirmation",
      status: "pending",
      issueId: task.id,
      idempotencyKey: `business-finance:link:${link.id}`,
      title: "Durdurma kararı: Örnek uygulama A · Örnek kampanya ABD",
    });
    expect(interaction.payload).toMatchObject({ prompt: question, acceptLabel: "Durdur", rejectLabel: "Devam et" });
    const route = await routeOf(interaction.id);
    expect(route).toMatchObject({ category: "marketing", departmentId: room.marketing, deciderUserIds: [users.decider1], urgency: "normal", issueId: task.id });
    expect(route.deadlineAt?.toISOString()).toBe("2026-11-29T09:00:00.000Z");
    expect(route.card).toMatchObject({
      question,
      what: "“Örnek kampanya ABD” kampanyası reklam panelinde durdurulur.",
      why: `Kasım harcaması 1.350${NBSP}$, 37 ücretli abone (abone başı 36,49${NBSP}$); 60 günde her 1 $ 0,58${NBSP}$ getiriyor, hedef en az 1,00${NBSP}$.`,
      // "A month" is the last 30 days (1.500 $), never November so far (1.350 $): decision 5.
      ifYes: `Kampanya durur; ayda yaklaşık 1.500${NBSP}$ harcanmaz. Durdurmayı doğru cihazdan bir kişi ya da uygulamanın ajanı yapar.`,
      ifNo: "Yayında kalır; 14 gün sonra yeniden ölçülür.",
    });
    expect(String(route.card?.technicalDetails)).toContain(`- Örnek kampanya 1: 12,00${NBSP}$`);
    expect(String(route.card?.technicalDetails)).toContain("Açan: Karar veren 1 · Getiri'de hüküm Zararda çıktığı için");
    expect((await activity("business_finance.stop_card_opened", link.id)).map((row) => row.details)).toEqual([{ linkId: link.id, campaignId: campaign.losing }]);
    expect((await activity("decision.routed", task.id))[0]?.details).toMatchObject({ category: "marketing", departmentId: room.marketing, deciderUserIds: [users.decider1], source: "category" });

    // The money block: the card's deciders and the owners read it; another member gets 404.
    const block = await request(financeApp(actors.decider1)).get(`${base()}/decision-links/${card.link.interactionId}`);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect((block.body as BusinessDecisionMoneyBlock).stop).toEqual({
      campaignName: "Örnek kampanya ABD",
      productName: "Örnek uygulama A",
      month: "2026-11",
      monthSpendCents: cents(1350),
      last30SpendCents: cents(1500),
      paidSubscribers: 37,
      costPerSubscriberCents: "3648.6486486",
      otherCampaignsCostPerSubscriber: [{ name: "Örnek kampanya 1", costPerSubscriberCents: cents(12) }],
      ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" },
      target: "1.0000",
      verdict: "losing",
      verdictDays: 60,
      paybackDay: null,
      answer: null,
      reopenAfter: null,
    });
    expect((await request(financeApp(actors.owner)).get(`${base()}/decision-links/${card.link.interactionId}`)).status).toBe(200);
    expect((await request(financeApp(actors.member)).get(`${base()}/decision-links/${card.link.interactionId}`)).status).toBe(404);

    // One open card per campaign.
    const again = await stop(actors.owner, { campaignId: campaign.losing });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: "stop_card_exists", details: { linkId: link.id } });
  });

  it("\"Durdur\" marks the campaign stopped; a new card may still open, and one that ends unanswered settles on read", async () => {
    const [{ interactionId, id: linkId, issueId }] = await db
      .select()
      .from(businessDecisionLinks)
      .where(and(eq(businessDecisionLinks.businessCampaignId, campaign.losing), eq(businessDecisionLinks.state, "open")));
    const card: BusinessCardOpenedResult = { link: { id: linkId, interactionId }, issue: { id: issueId!, identifier: null } };
    const answered = await accept(card, actors.decider1);
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    const link = await linkOf(linkId);
    expect(link.state).toBe("approved");
    expect(link.outcomeAt).not.toBeNull();
    expect(link.details).toMatchObject({ verdict: "losing", monthSpendCents: cents(1350), answer: "stop" });
    expect(link.details).not.toHaveProperty("reopenAfter");
    expect(await issueOf(issueId!)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.stop_decided", linkId)).map((row) => [row.actorType, row.actorId, row.details])).toEqual([
      ["user", users.decider1, { linkId, outcome: "approved", campaignId: campaign.losing, decision: "stop" }],
    ]);
    expect((await loadCampaignStopDecisions(db, company.a, [campaign.losing])).get(campaign.losing)).toEqual({
      linkId,
      interactionId,
      state: "approved",
      answer: "stop",
      reopenAfter: null,
    });
    const block = await request(financeApp(actors.owner)).get(`${base()}/decision-links/${interactionId}`);
    expect((block.body as BusinessDecisionMoneyBlock)).toMatchObject({ state: "approved", stop: { answer: "stop", reopenAfter: null } });

    // An approved card does not hold the campaign back; the next card expires without an answer.
    const second = await opened(actors.owner, campaign.losing);
    await db
      .update(issueThreadInteractions)
      .set({ status: "expired", result: { version: 1, outcome: "expired" }, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, second.link.interactionId!));
    // The next request settles it first (no answer, no wait), then opens a third card.
    const third = await opened(actors.owner, campaign.losing);
    const expired = await linkOf(second.link.id);
    expect(expired.state).toBe("expired");
    expect(expired.details).not.toHaveProperty("answer");
    expect(await issueOf(second.issue.id)).toMatchObject({ status: "cancelled" });
    expect((await activity("business_finance.stop_decided", second.link.id)).map((row) => [row.actorType, row.actorId, row.details])).toEqual([
      ["system", "business-finance-decisions", { linkId: second.link.id, outcome: "expired", campaignId: campaign.losing, decision: null }],
    ]);
    expect((await loadCampaignStopDecisions(db, company.a, [campaign.losing])).get(campaign.losing)).toMatchObject({ linkId: third.link.id, state: "open" });
  });

  it("an authorized agent opens a card inside its run; \"Devam et\" holds the campaign back for 14 days", async () => {
    const card = await opened(actors.reader, campaign.kept);
    expect(await linkOf(card.link.id)).toMatchObject({ openedByActorType: "agent", openedById: agent.reader });
    const openedRow = (await activity("business_finance.stop_card_opened", card.link.id))[0]!;
    expect(openedRow).toMatchObject({ actorType: "agent", actorId: agent.reader, runId: run.reader, details: { linkId: card.link.id, campaignId: campaign.kept } });
    expect(String((await routeOf(card.link.interactionId!)).card?.technicalDetails)).toContain("Açan: Büyüme analisti ·");

    const answered = await reject(card, actors.decider1);
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    const link = await linkOf(card.link.id);
    expect(link.state).toBe("rejected");
    const reopenAfter = new Date(link.outcomeAt!.getTime() + 14 * DAY_MS);
    expect(link.details).toMatchObject({ verdict: "losing", answer: "keep", reopenAfter: reopenAfter.toISOString() });
    expect(await issueOf(card.issue.id)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.stop_decided", card.link.id)).map((row) => row.details)).toEqual([
      { linkId: card.link.id, outcome: "rejected", campaignId: campaign.kept, decision: "keep" },
    ]);
    expect((await loadCampaignStopDecisions(db, company.a, [campaign.kept])).get(campaign.kept)).toEqual({
      linkId: card.link.id,
      interactionId: card.link.interactionId,
      state: "rejected",
      answer: "keep",
      reopenAfter: reopenAfter.toISOString(),
    });

    const tooSoon = await stop(actors.owner, { campaignId: campaign.kept });
    expect(tooSoon.status).toBe(409);
    expect(tooSoon.body).toMatchObject({ code: "stop_card_too_soon", details: { linkId: card.link.id, reopenAfter: reopenAfter.toISOString() } });
    const minuteBefore = await stop(actors.owner, { campaignId: campaign.kept }, { at: new Date(reopenAfter.getTime() - MINUTE_MS) });
    expect(minuteBefore.body).toMatchObject({ code: "stop_card_too_soon" });

    // Decision C of the phase-2 review: Getiri's row carries the end of the wait while it runs, and no decision once it is
    // over, so the screens show the day, offer no card before it and read the verdict again after it.
    const keptRow = async (at: Date) => {
      const res = await request(financeApp(actors.decider1, at)).get(`${base()}/returns?month=2026-11`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return (res.body as BusinessReturnsView).rows.find((row) => row.id === campaign.kept)!;
    };
    expect((await keptRow(new Date(reopenAfter.getTime() - MINUTE_MS))).decision).toEqual({
      linkId: card.link.id, interactionId: card.link.interactionId, state: "rejected", answer: "keep", reopenAfter: reopenAfter.toISOString(),
    });
    const afterWait = await keptRow(new Date(reopenAfter.getTime() + MINUTE_MS));
    expect(afterWait).toMatchObject({ verdict: "losing", decision: null });
    // Fourteen days later the campaign, still losing, gets a new card.
    const later = await opened(actors.owner, campaign.kept, { at: new Date(reopenAfter.getTime() + MINUTE_MS) });
    expect(await linkOf(later.link.id)).toMatchObject({ state: "open", businessCampaignId: campaign.kept });
  });

  it("routes a campaign whose area names a room to the room that decides marketing, and a company without rooms to its owners", async () => {
    // Decision 4 of the phase-2 integration (2026-11-29): stop cards go to the marketing deciders, the people who also
    // hold marketing-decider access to Getiri and the money block; the area's own room (creative) is not used.
    const card = await opened(actors.owner, campaign.roomed);
    expect(await routeOf(card.link.interactionId!)).toMatchObject({ category: "marketing", departmentId: room.marketing, deciderUserIds: [users.decider1] });
    expect(await linkOf(card.link.id)).toMatchObject({ areaId: area.b, businessCampaignId: campaign.roomed });
    expect((await activity("decision.routed", card.issue.id))[0]?.details).toMatchObject({ departmentId: room.marketing, source: "category" });
    // The marketing decider reads the card's money block and answers it.
    expect((await request(financeApp(actors.decider1)).get(`${base()}/decision-links/${card.link.interactionId}`)).status).toBe(200);
    const answered = await accept(card, actors.decider1);
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(await linkOf(card.link.id)).toMatchObject({ state: "approved", details: expect.objectContaining({ answer: "stop" }) });

    const other = await opened(actors.ownerB, campaign.otherCompany, { companyId: company.b });
    expect(await routeOf(other.link.interactionId!)).toMatchObject({ category: "marketing", departmentId: null, deciderUserIds: [users.ownerB] });
    expect((await activity("decision.routed", other.issue.id, company.b))[0]?.details).toMatchObject({ source: "owners" });
  });

  it("refuses campaigns that are not losing, unknown or other companies' campaigns and screens, and a switched-off card", async () => {
    const borderline = await stop(actors.owner, { campaignId: campaign.borderline });
    expect(borderline.status).toBe(409);
    expect(borderline.body).toMatchObject({ code: "not_losing", details: { verdict: "borderline" } });
    const early = await stop(actors.owner, { campaignId: campaign.early });
    expect(early.body).toMatchObject({ code: "not_losing", details: { verdict: "early" } });
    const profitable = await stop(actors.decider1, { campaignId: campaign.profitable });
    expect(profitable.body).toMatchObject({ code: "not_losing", details: { verdict: "profitable" } });
    for (const campaignId of [randomUUID(), campaign.otherCompany, campaign.screen]) {
      const res = await stop(actors.owner, { campaignId });
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(res.body).toMatchObject({ code: "not_found" });
    }
    await db.update(businessFinanceSettings).set({ stopCardSuggestionsEnabled: false }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const off = await stop(actors.owner, { campaignId: campaign.borderline });
      expect(off.status).toBe(409);
      expect(off.body).toMatchObject({ code: "stop_cards_off" });
    } finally {
      await db.update(businessFinanceSettings).set({ stopCardSuggestionsEnabled: true }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    // Nothing was opened for these campaigns.
    const links = await db
      .select({ id: businessDecisionLinks.id })
      .from(businessDecisionLinks)
      .where(inArray(businessDecisionLinks.businessCampaignId, [campaign.borderline, campaign.early, campaign.profitable, campaign.screen]));
    expect(links).toEqual([]);
  });

  it("checks the caller, the module switch and the body before anything else; another company is refused", async () => {
    const body = { campaignId: campaign.borderline };
    const member = await stop(actors.member, body);
    expect(member.status).toBe(403);
    expect(member.body).toMatchObject({ code: "business_finance_forbidden" });
    const unlisted = await stop(actors.other, body);
    expect(unlisted.status).toBe(403);
    expect(unlisted.body).toMatchObject({ code: "business_finance_forbidden" });
    const noRun = await stop(actors.readerNoRun, body);
    expect(noRun.status).toBe(401);
    expect(noRun.body).toMatchObject({ code: "agent_run_required" });
    expect((await stop(actors.agentB, body)).status).toBe(403);
    expect((await stop(actors.ownerB, body)).status).toBe(403);
    const malformedCompany = await request(financeApp(actors.owner)).post("/api/companies/not-a-uuid/business-finance/campaign-stops").send(body);
    expect(malformedCompany.status).toBe(404);
    // Ids only (H2): a number in the body or a malformed id is a 400.
    expect((await stop(actors.reader, { campaignId: campaign.borderline, monthSpendCents: cents(10) })).status).toBe(400);
    expect((await stop(actors.owner, { campaignId: "not-a-uuid" })).status).toBe(400);
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const disabled = await stop(actors.decider1, body);
      expect(disabled.status).toBe(409);
      expect(disabled.body).toMatchObject({ code: "business_finance_disabled" });
      const agentDisabled = await stop(actors.reader, body);
      expect(agentDisabled.body).toMatchObject({ code: "business_finance_disabled" });
      // Owners pass the switch: the next refusal is the campaign's own.
      expect((await stop(actors.owner, body)).body).toMatchObject({ code: "not_losing" });
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });

  it("never puts an amount, a name or a ratio into the stop activity rows", async () => {
    const rows = await db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(like(activityLog.action, "business_finance.stop_%"));
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const allowed = new Set(["linkId", "campaignId", "outcome", "decision"]);
    for (const row of rows) {
      const details = (row.details ?? {}) as Record<string, unknown>;
      for (const key of Object.keys(details)) expect(allowed.has(key), `${row.action}: ${key}`).toBe(true);
      const text = JSON.stringify(details);
      expect(text).not.toMatch(/Örnek|kampanya|0\.58/);
    }
  });
});
