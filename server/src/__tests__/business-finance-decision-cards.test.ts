import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  aiAccountHosts,
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  heartbeatRuns,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import { ISSUE_ORIGIN_KINDS, type BusinessBudgetRequestCreated, type BusinessCardOpenedResult, type BusinessDecisionMoneyBlock } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { logger } from "../middleware/logger.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { issueRoutes } from "../routes/issues.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { BUSINESS_FINANCE_CARD_ORIGIN_KIND } from "../services/business-finance/decision-hook.js";
import { decisionRoutingService, departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the decision cards of phase 1b (doc/business-finance.md §10.1–§10.3, §10.5–§10.7, §6.3.5, §6.3.6).
 * Each card opens on its own unassigned host task, routed to the company's owners (never to the marketing room, which
 * exists here), with its category, texts and link; the real answer routes (`issueRoutes`, whose hook calls
 * `decision-hook.ts`) move the budget, the overrun and the source; cards that end without an answer settle on read;
 * duplicates, agents without a run and other companies are refused; no activity row carries an amount or a name.
 * Synthetic companies, products, people and figures only.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance decision card tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov (the current month is November), last complete day 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const NBSP = " ";
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;
type Actor = Record<string, unknown>;

describe("issue origin kinds", () => {
  it("registers the host task's origin kind", () => {
    expect(ISSUE_ORIGIN_KINDS).toContain(BUSINESS_FINANCE_CARD_ORIGIN_KIND);
  });
});

describeEmbeddedPostgres("finance decision cards (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider1: `u-${randomUUID()}`, decider2: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), device: randomUUID(), other: randomUUID(), b: randomUUID() };
  const run = { reader: randomUUID(), device: randomUUID(), other: randomUUID(), b: randomUUID(), cancelled: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), other: randomUUID() };
  const area = {
    a: randomUUID(),
    b: randomUUID(),
    creative: randomUUID(),
    store: randomUUID(),
    content: randomUUID(),
    meta: randomUUID(),
    spare: randomUUID(),
    archived: randomUUID(),
    otherCompany: randomUUID(),
  };
  const plan = { a: randomUUID(), b: randomUUID(), storeOctober: randomUUID(), content: randomUUID(), meta: randomUUID(), spare: randomUUID() };
  const source = { adaptyA: randomUUID(), appleA: randomUUID() };
  const campaign = { gulf: randomUUID(), brand: randomUUID(), otherArea: randomUUID() };
  const hostId = randomUUID();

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
    ownerB: board(users.ownerB, company.b, "owner"),
    reader: agentActor(agent.reader, company.a, run.reader),
    readerNoRun: agentActor(agent.reader, company.a),
    readerCancelledRun: agentActor(agent.reader, company.a, run.cancelled),
    device: agentActor(agent.device, company.a, run.device),
    other: agentActor(agent.other, company.a, run.other),
    agentB: agentActor(agent.b, company.b, run.b),
  } satisfies Record<string, Actor>;

  function cardsApp(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  function answerApp(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", issueRoutes(db, {} as any, {}));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;

  async function post(actor: Actor, path: string, body: unknown, companyId = company.a) {
    const res = await request(cardsApp(actor)).post(`${base(companyId)}${path}`).send(body as object);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res;
  }
  async function moneyBlock(actor: Actor, interactionId: string, companyId = company.a) {
    const res = await request(cardsApp(actor)).get(`${base(companyId)}/decision-links/${interactionId}`);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res;
  }
  async function accept(card: BusinessCardOpenedResult, actor: Actor = actors.owner) {
    return request(answerApp(actor)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/accept`).send({});
  }
  async function reject(card: BusinessCardOpenedResult, body: Record<string, unknown> = {}, actor: Actor = actors.owner) {
    return request(answerApp(actor)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/reject`).send(body);
  }
  const linkOf = async (id: string) => (await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, id)))[0]!;
  const budgetOf = async (id: string) => (await db.select().from(businessBudgets).where(eq(businessBudgets.id, id)))[0]!;
  const issueOf = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0]!;
  const interactionOf = async (id: string) => (await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, id)))[0]!;
  const routeOf = async (interactionId: string) =>
    (await db.select().from(decisionRoutes).where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, interactionId))))[0]!;
  const activity = async (action: string, entityId?: string) =>
    db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action), entityId ? eq(activityLog.entityId, entityId) : undefined));
  const approvedBudgets = async (areaId: string, month: string) =>
    db
      .select()
      .from(businessBudgets)
      .where(and(eq(businessBudgets.areaId, areaId), eq(businessBudgets.month, month), eq(businessBudgets.status, "approved")));

  function spendRows(areaId: string, perDay: (day: number) => number, days: number[], extra: Record<string, unknown> = {}, category = "ad_spend") {
    return days.map((day) => ({
      companyId: company.a,
      day: `2026-11-${String(day).padStart(2, "0")}`,
      direction: "expense",
      category,
      entryKind: "manual",
      areaId,
      amountCents: cents(perDay(day)),
      currency: "USD",
      fxRate: "1",
      usdCents: cents(perDay(day)),
      dedupeKey: `test:${randomUUID()}`,
      writerKind: "user",
      ...extra,
    }));
  }
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-cards-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `K${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    const names: Record<string, string> = { owner: "Sahip", decider1: "Karar veren 1", decider2: "Karar veren 2", ownerB: "Başka sahip" };
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: names[key]!, email: `${key}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider1, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.decider2, status: "active", membershipRole: "operator" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.device, companyId: company.a, name: "Örnek uygulama A cihaz ajanı", role: "engineer", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.b, companyId: company.b, name: "Diğer şirketin ajanı", role: "engineer", status: "idle" },
    ]);
    await db.insert(heartbeatRuns).values([
      { id: run.reader, companyId: company.a, agentId: agent.reader, status: "running", contextSnapshot: {} },
      { id: run.device, companyId: company.a, agentId: agent.device, status: "running", contextSnapshot: {} },
      { id: run.other, companyId: company.a, agentId: agent.other, status: "running", contextSnapshot: {} },
      { id: run.b, companyId: company.b, agentId: agent.b, status: "running", contextSnapshot: {} },
      { id: run.cancelled, companyId: company.a, agentId: agent.reader, status: "cancelled", contextSnapshot: {} },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.other, companyId: company.b, name: "Başka ürün" },
    ]);
    // Rooms exist, and the marketing room's decider is "Karar veren 1": finance cards still go to the owners only.
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider1, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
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
        deviceAgentId: agent.device,
        deviceId: hostId,
      },
    ]);
    const areaRow = (id: string, name: string, channel: string, projectId: string | null, status = "active") => ({
      id,
      companyId: company.a,
      key: `alan-${id.slice(0, 8)}`,
      name,
      channel,
      projectId,
      returnMeasure: channel === "creative" ? "not_measured" : channel === "store_page" || channel === "content" ? "total_method" : "campaign",
      status,
      archivedAt: status === "archived" ? NOW : null,
    });
    await db.insert(businessAreas).values([
      areaRow(area.a, "Apple Ads · Örnek uygulama A", "apple_ads", project.a),
      areaRow(area.b, "Apple Ads · Örnek uygulama B", "apple_ads", project.b),
      areaRow(area.creative, "Kreatif üretim", "creative", null, "draft"),
      areaRow(area.store, "Mağaza sayfası çalışması", "store_page", null),
      areaRow(area.content, "İçerik ve influencer", "content", null),
      areaRow(area.meta, "Meta · Örnek uygulama A", "meta", project.a),
      areaRow(area.spare, "Google Ads · Örnek uygulama B", "google_ads", project.b),
      areaRow(area.archived, "Eski alan", "apple_ads", project.b, "archived"),
    ]);
    await db.insert(businessAreas).values({
      id: area.otherCompany,
      companyId: company.b,
      key: "baska-alan",
      name: "Başka alan",
      channel: "apple_ads",
      projectId: project.other,
      returnMeasure: "campaign",
      status: "active",
    });
    const approved = (id: string, areaId: string, month: string, dollars: number) => ({
      id,
      companyId: company.a,
      areaId,
      month,
      amountCents: cents(dollars),
      status: "approved",
      decidedByUserId: users.owner,
      decidedAt: new Date("2026-10-25T09:00:00.000Z"),
    });
    await db.insert(businessBudgets).values([
      approved(plan.a, area.a, "2026-11", 4500),
      approved(plan.b, area.b, "2026-11", 2500),
      approved(plan.storeOctober, area.store, "2026-10", 300),
      approved(plan.content, area.content, "2026-11", 1000),
      approved(plan.meta, area.meta, "2026-11", 1000),
      approved(plan.spare, area.spare, "2026-11", 1000),
    ]);
    await db.insert(businessCampaigns).values([
      { id: campaign.gulf, companyId: company.a, sourceId: source.appleA, externalId: "1500000001", name: "Örnek kampanya 1", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
      { id: campaign.brand, companyId: company.a, sourceId: source.appleA, externalId: "1500000002", name: "Örnek marka araması", channel: "apple_ads", areaId: area.a, brandSearch: true, firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
      { id: campaign.otherArea, companyId: company.a, sourceId: source.appleA, externalId: "1500000003", name: "Başka alanın kampanyası", channel: "apple_ads", areaId: area.b, firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
    ]);
    // Area A: 160 $ a day on 1–20 Nov, then 140 $ (160 $ on the 27th): spent 4.200 $ of 4.500 $, last 7 days 1.000 $,
    // forecast 4.200 + 1.000 × 3 ÷ 7 = 4.628,57 $ → over by 128,57 $ (129 $ in whole dollars), fills on 30 Nov.
    await db.insert(businessLedgerEntries).values([
      ...spendRows(area.a, () => 160, range(1, 20)),
      ...spendRows(area.a, () => 140, range(21, 24)),
      ...spendRows(area.a, (day) => (day === 27 ? 160 : 140), range(25, 27), { businessCampaignId: campaign.gulf }),
      // Area B: 50 $ a day, forecast 1.500 $ of 2.500 $ (under the plan).
      ...spendRows(area.b, () => 50, range(1, 27)),
      // Store page: 20 $ a day against October's 300 $ carried over (filled on 15 Nov, forecast 600 $).
      ...spendRows(area.store, () => 20, range(1, 27), {}, "store_page"),
      // Content and Meta: 50 $ a day against 1.000 $ (forecast 1.500 $).
      ...spendRows(area.content, () => 50, range(1, 27), {}, "content"),
      ...spendRows(area.meta, () => 50, range(1, 27)),
      ...spendRows(area.spare, () => 50, range(1, 27)),
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  // ---------------------------------------------------------------------------
  // §10.2 Budget requests
  // ---------------------------------------------------------------------------

  it("opens a budget request card on its own unassigned host task, decided by the owners and not the marketing room", async () => {
    const res = await post(actors.decider1, "/budget-requests", {
      areaId: area.a,
      month: "2026-12",
      amountCents: cents(6000),
      reason: "Kârlı iki kampanya günlük tavana takılıyor.",
      campaignIds: [campaign.gulf, campaign.brand],
      expected: { newSubscribersPerMonth: 250, ratio60Min: "1.20" },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const created = res.body as BusinessBudgetRequestCreated;
    expect(created.budget).toMatchObject({
      areaId: area.a,
      month: "2026-12",
      amountCents: cents(6000),
      status: "requested",
      previousBudgetId: plan.a,
      requestedByUserId: users.decider1,
      expectedEffect: null,
    });
    expect(created.budget.evidence).toMatchObject({
      campaignIds: [campaign.gulf, campaign.brand],
      campaigns: [
        { id: campaign.gulf, name: "Örnek kampanya 1", monthSpendCents: cents(440), ratio60: null, verdict: "early", brandSearch: false },
        { id: campaign.brand, name: "Örnek marka araması", monthSpendCents: cents(0), ratio60: null, verdict: "early", brandSearch: true },
      ],
      monthStatus: { planCents: cents(4500), spentCents: cents(4200), forecastCents: "462857.1428571", fillDay: "2026-11-30" },
    });

    const link = await linkOf(created.link.id);
    expect(link).toMatchObject({
      companyId: company.a,
      kind: "budget_request",
      state: "open",
      budgetId: created.budget.id,
      areaId: area.a,
      month: "2026-12",
      interactionId: created.link.interactionId,
      issueId: created.issue.id,
      openedByActorType: "user",
      openedById: users.decider1,
    });
    // December carries November's plan over.
    expect(link.details).toEqual({ currentPlanCents: cents(4500), currentPlanBudgetId: plan.a, carriedOverFrom: "2026-11" });

    const task = await issueOf(created.issue.id);
    expect(task).toMatchObject({
      companyId: company.a,
      status: "todo",
      assigneeAgentId: null,
      assigneeUserId: null,
      projectId: project.a,
      originKind: "business_finance_card",
      originId: link.id,
      createdByUserId: users.decider1,
      title: "Bütçe isteği: Apple Ads · Örnek uygulama A · Aralık 2026",
    });
    expect(task.identifier).toBe(created.issue.identifier);

    const interaction = await interactionOf(created.link.interactionId!);
    expect(interaction).toMatchObject({ kind: "request_confirmation", status: "pending", issueId: task.id, idempotencyKey: `business-finance:link:${link.id}` });
    const question = `Apple Ads · Örnek uygulama A Aralık bütçesi 4.500${NBSP}$'dan 6.000${NBSP}$'a çıksın mı?`;
    expect(interaction.payload).toMatchObject({ prompt: question, acceptLabel: "Onayla", rejectLabel: "Reddet" });
    const route = await routeOf(interaction.id);
    expect(route).toMatchObject({ category: "budget", departmentId: null, deciderUserIds: [users.owner], urgency: "normal", issueId: task.id });
    expect(route.deadlineAt?.toISOString()).toBe("2026-11-29T09:00:00.000Z");
    expect(route.card).toMatchObject({
      question,
      what: `Aylık bütçe 6.000${NBSP}$ olur. Artış şu kampanyalara gider: Örnek kampanya 1, Örnek marka araması.`,
      why: "Kârlı iki kampanya günlük tavana takılıyor.",
      ifNo: `Aralık bütçesi 4.500${NBSP}$ kalır.`,
    });
    expect(String(route.card?.technicalDetails)).toContain(`Kasım 2026 durumu: plan 4.500${NBSP}$, harcanan 4.200${NBSP}$`);

    expect((await activity("business_finance.budget_requested", created.budget.id)).map((row) => row.details)).toEqual([
      { budgetId: created.budget.id, linkId: link.id, areaId: area.a, roadmapItemId: null, month: "2026-12", campaignCount: 2 },
    ]);
    expect((await activity("decision.routed", task.id))[0]?.details).toMatchObject({
      interactionId: interaction.id,
      category: "budget",
      deciderUserIds: [users.owner],
      source: "business_finance_owners",
    });
    expect(await activity("issue.thread_interaction_created", task.id)).toHaveLength(1);
    expect((await activity("issue.created", task.id))[0]?.details).toMatchObject({ source: "business_finance_card", linkId: link.id, kind: "budget_request" });

    // A second open card for the same area and month is refused.
    const again = await post(actors.decider1, "/budget-requests", { areaId: area.a, month: "2026-12", amountCents: cents(5000), reason: "Yine" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("budget_request_open");

    // The owners read the money block; the marketing room may not answer the budget card, the owner rejects it.
    const block = await moneyBlock(actors.owner, interaction.id);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect(block.body as BusinessDecisionMoneyBlock).toMatchObject({
      linkId: link.id,
      kind: "budget_request",
      state: "open",
      openedBy: { actorType: "user", name: "Karar veren 1" },
      budgetRequest: {
        areaName: "Apple Ads · Örnek uygulama A",
        month: "2026-12",
        currentPlanCents: cents(4500),
        requestedCents: cents(6000),
        increaseCents: cents(1500),
        monthStatus: { planCents: cents(4500), spentCents: cents(4200), fillDay: "2026-11-30" },
        requesterName: "Karar veren 1",
        draftedByAgentName: null,
        expectedEffect: null,
        expected: { newSubscribersPerMonth: 250, ratio60Min: "1.20" },
      },
    });
    expect((block.body as BusinessDecisionMoneyBlock).budgetRequest?.campaigns.map((row) => row.name)).toEqual(["Örnek kampanya 1", "Örnek marka araması"]);
    expect((await accept(created, actors.decider1)).status).toBe(403);
    const rejected = await reject(created, { reason: "Ocak'ta bakalım" });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "rejected", decidedByUserId: users.owner, decisionNote: null });
    expect((await budgetOf(created.budget.id)).decidedAt).not.toBeNull();
    expect(await linkOf(link.id)).toMatchObject({ state: "rejected" });
    expect((await linkOf(link.id)).outcomeAt).not.toBeNull();
    expect(await issueOf(task.id)).toMatchObject({ status: "done", assigneeAgentId: null, assigneeUserId: null });
    const rejectedRows = await activity("business_finance.budget_rejected", link.id);
    expect(rejectedRows).toHaveLength(1);
    expect(rejectedRows[0]).toMatchObject({ actorType: "user", actorId: users.owner, entityType: "business_decision_link" });
    expect(rejectedRows[0]!.details).toEqual({ linkId: link.id, outcome: "rejected", budgetId: created.budget.id, areaId: area.a, month: "2026-12", applied: true });
    // November's plan is untouched by a December answer.
    expect(await budgetOf(plan.a)).toMatchObject({ status: "approved" });
  });

  it("approves a request: the month's plan is superseded and the request becomes the approved budget", async () => {
    const res = await post(actors.decider1, "/budget-requests", { areaId: area.b, month: "2026-11", amountCents: cents(3000), reason: "Yeni ülke denemesi." });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const created = res.body as BusinessBudgetRequestCreated;
    const route = await routeOf(created.link.interactionId!);
    expect(route.card?.question).toBe(`Apple Ads · Örnek uygulama B Kasım bütçesi 2.500${NBSP}$'dan 3.000${NBSP}$'a çıksın mı?`);
    const answered = await accept(created);
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "approved", decidedByUserId: users.owner, previousBudgetId: plan.b });
    expect(await budgetOf(plan.b)).toMatchObject({ status: "superseded" });
    expect((await approvedBudgets(area.b, "2026-11")).map((row) => row.id)).toEqual([created.budget.id]);
    expect(await linkOf(created.link.id)).toMatchObject({ state: "approved" });
    expect(await issueOf(created.issue.id)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.budget_approved", created.link.id))[0]).toMatchObject({ actorType: "user", actorId: users.owner });
    expect((await routeOf(created.link.interactionId!)).outcome).toBe("approved");
  });

  it("sends a request back to a draft with the note on 'change it'; the draft is sent again and its approval activates the area", async () => {
    const res = await post(actors.decider1, "/budget-requests", { areaId: area.creative, month: "2026-12", amountCents: cents(800), reason: "Yılbaşı videoları." });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const created = res.body as BusinessBudgetRequestCreated;
    const route = await routeOf(created.link.interactionId!);
    expect(route.card?.question).toBe(`Kreatif üretim için Aralık bütçesi 800${NBSP}$ olsun mu?`);
    expect(route.card?.ifYes).toBe(`Aralık planı 800${NBSP}$ olur.`);
    expect(route.card?.ifNo).toBe("Aralık için onaylı bütçe olmaz.");
    expect(await issueOf(created.issue.id)).toMatchObject({ projectId: null });

    const changed = await reject(created, { reason: "Önce ocak planını görelim", decisionChangesRequested: true });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "draft", decisionNote: "Önce ocak planını görelim", decidedByUserId: null });
    expect(await linkOf(created.link.id)).toMatchObject({ state: "changes_requested" });
    expect(await issueOf(created.issue.id)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.budget_changes_requested", created.link.id))[0]?.details).toMatchObject({ outcome: "changes_requested", applied: true });

    // The draft goes out again as the same row.
    const again = await post(actors.decider1, "/budget-requests", {
      areaId: area.creative,
      month: "2026-12",
      amountCents: cents(700),
      reason: "Küçültüldü.",
      fromDraftId: created.budget.id,
    });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    const second = again.body as BusinessBudgetRequestCreated;
    expect(second.budget).toMatchObject({ id: created.budget.id, status: "requested", amountCents: cents(700), decisionNote: null, reason: "Küçültüldü." });
    expect(second.link.id).not.toBe(created.link.id);
    expect(second.issue.id).not.toBe(created.issue.id);
    expect((await accept(second)).status).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "approved" });
    const [creative] = await db.select().from(businessAreas).where(eq(businessAreas.id, area.creative));
    expect(creative).toMatchObject({ status: "active" });
  });

  it("settles cards that ended without an answer on read, and a card whose answer hook did not run", async () => {
    // Expired: the request goes back to a draft; a draft written while it waited makes room for it.
    const expiredRes = await post(actors.decider1, "/budget-requests", { areaId: area.a, month: "2027-01", amountCents: cents(5000), reason: "Ocak." });
    expect(expiredRes.status, JSON.stringify(expiredRes.body)).toBe(201);
    const expired = expiredRes.body as BusinessBudgetRequestCreated;
    const [otherDraft] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, areaId: area.a, month: "2027-01", amountCents: cents(4800), status: "draft", draftedByAgentId: agent.reader })
      .returning();
    // Superseded (an ending without an answer): cancelled, back to a draft. Both cards are opened before either ends,
    // because opening a card settles the company's ended cards first (phase-2 review decision B).
    const supersededRes = await post(actors.decider1, "/budget-requests", { areaId: area.a, month: "2027-03", amountCents: cents(5000), reason: "Mart." });
    expect(supersededRes.status, JSON.stringify(supersededRes.body)).toBe(201);
    const superseded = supersededRes.body as BusinessBudgetRequestCreated;
    await db
      .update(issueThreadInteractions)
      .set({ status: "expired", result: { version: 1, outcome: "expired" }, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, expired.link.interactionId!));
    await db
      .update(issueThreadInteractions)
      .set({ status: "expired", result: { version: 1, outcome: "superseded_by_newer_request" }, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, superseded.link.interactionId!));

    expect(await settleBusinessDecisionLinks(db, company.a, NOW)).toBe(2);
    expect(await budgetOf(expired.budget.id)).toMatchObject({ status: "draft", decidedByUserId: null });
    expect(await budgetOf(otherDraft!.id)).toMatchObject({ status: "superseded" });
    expect(await linkOf(expired.link.id)).toMatchObject({ state: "expired" });
    expect(await issueOf(expired.issue.id)).toMatchObject({ status: "cancelled" });
    const closed = await activity("business_finance.budget_request_closed", expired.link.id);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ actorType: "system", actorId: "business-finance-decisions" });
    expect(closed[0]!.details).toMatchObject({ outcome: "expired", supersededDraftIds: [otherDraft!.id] });
    expect(await budgetOf(superseded.budget.id)).toMatchObject({ status: "draft" });
    expect(await linkOf(superseded.link.id)).toMatchObject({ state: "cancelled" });
    expect(await issueOf(superseded.issue.id)).toMatchObject({ status: "cancelled" });
    // A second read changes nothing.
    expect(await settleBusinessDecisionLinks(db, company.a, NOW)).toBe(0);
    expect(await activity("business_finance.budget_request_closed", expired.link.id)).toHaveLength(1);

    // Accepted while the hook did not run: the money block's read settles it, with the answering person as decider.
    const missedRes = await post(actors.decider1, "/budget-requests", { areaId: area.a, month: "2027-02", amountCents: cents(5200), reason: "Şubat." });
    const missed = missedRes.body as BusinessBudgetRequestCreated;
    await db
      .update(issueThreadInteractions)
      .set({ status: "accepted", result: { version: 1, outcome: "accepted" }, resolvedByUserId: users.owner, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, missed.link.interactionId!));
    const block = await moneyBlock(actors.owner, missed.link.interactionId!);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect(block.body).toMatchObject({ state: "approved", budgetRequest: { month: "2027-02", requestedCents: cents(5200) } });
    expect(await budgetOf(missed.budget.id)).toMatchObject({ status: "approved", decidedByUserId: users.owner });
    expect(await issueOf(missed.issue.id)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.budget_approved", missed.link.id))[0]).toMatchObject({ actorType: "system", actorId: "business-finance-decisions" });
  });

  it("refuses budget requests from agents, other members, past months, archived areas, unknown subjects and other companies", async () => {
    const body = { areaId: area.b, month: "2026-12", amountCents: cents(100), reason: "Deneme." };
    const reader = await post(actors.reader, "/budget-requests", body);
    expect([reader.status, reader.body.code]).toEqual([403, "business_finance_agent_forbidden"]);
    const member = await post(actors.decider2, "/budget-requests", body);
    expect([member.status, member.body.code]).toEqual([403, "business_finance_forbidden"]);
    const past = await post(actors.decider1, "/budget-requests", { ...body, month: "2026-10" });
    expect([past.status, past.body.code]).toEqual([422, "budget_month_past"]);
    const archived = await post(actors.decider1, "/budget-requests", { ...body, areaId: area.archived });
    expect([archived.status, archived.body.code]).toEqual([409, "area_archived"]);
    // Phase-2 integration: a campaign budget request opens its card (business-finance-campaign-budgets.test.ts), so an
    // unknown campaign item is now refused as not found (it answered 422 `area_required` before campaign requests existed).
    const campaignBudget = await post(actors.decider1, "/budget-requests", { roadmapItemId: randomUUID(), amountCents: cents(100), reason: "Kampanya." });
    expect([campaignBudget.status, campaignBudget.body.code]).toEqual([404, "not_found"]);
    const wrongCampaign = await post(actors.decider1, "/budget-requests", { ...body, areaId: area.a, campaignIds: [campaign.otherArea] });
    expect([wrongCampaign.status, wrongCampaign.body.code]).toEqual([422, "campaign_not_in_area"]);
    const notDraft = await post(actors.decider1, "/budget-requests", { ...body, fromDraftId: plan.b });
    expect([notDraft.status, notDraft.body.code]).toEqual([404, "not_found"]);
    const unknownArea = await post(actors.decider1, "/budget-requests", { ...body, areaId: randomUUID() });
    expect([unknownArea.status, unknownArea.body.code]).toEqual([404, "not_found"]);
    // Another company's area from its own owner's company path: not found there.
    const crossCompany = await post(actors.ownerB, "/budget-requests", { ...body, areaId: area.a }, company.b);
    expect([crossCompany.status, crossCompany.body.code]).toEqual([404, "not_found"]);
    const otherCompanyPath = await post(actors.ownerB, "/budget-requests", body);
    expect(otherCompanyPath.status).toBe(403);
    // Marketing deciders need Finance on; nothing was written by any refusal.
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const off = await post(actors.decider1, "/budget-requests", body);
      expect([off.status, off.body.code]).toEqual([409, "business_finance_disabled"]);
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    const decemberB = await db
      .select()
      .from(businessBudgets)
      .where(and(eq(businessBudgets.areaId, area.b), eq(businessBudgets.month, "2026-12")));
    expect(decemberB).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // §10.3 Overrun cards
  // ---------------------------------------------------------------------------

  it("opens an overrun card from an authorized agent's run with every number frozen, and its approval raises the plan", async () => {
    const noRun = await post(actors.readerNoRun, "/budget-overruns", { areaId: area.a, month: "2026-11" });
    expect([noRun.status, noRun.body.code]).toEqual([401, "agent_run_required"]);
    const res = await post(actors.reader, "/budget-overruns", { areaId: area.a, month: "2026-11" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessCardOpenedResult;
    const link = await linkOf(card.link.id);
    expect(link).toMatchObject({ kind: "budget_overrun", state: "open", areaId: area.a, month: "2026-11", openedByActorType: "agent", openedById: agent.reader, budgetId: null });
    expect(link.details).toEqual({
      planBudgetId: plan.a,
      planMonth: "2026-11",
      carriedOverFrom: null,
      planCents: cents(4500),
      spentCents: cents(4200),
      spentPercent: "93",
      forecastCents: "462857.1428571",
      overByCents: cents(129),
      newAmountCents: cents(4629),
      fillDay: "2026-11-30",
      filled: false,
      paceCentsPerDay: "14285.7142857",
      dataThroughDay: "2026-11-27",
      missingDays: 0,
      asOfDay: "2026-11-27",
    });
    const interaction = await interactionOf(card.link.interactionId!);
    expect(interaction).toMatchObject({ createdByAgentId: agent.reader, sourceRunId: run.reader, status: "pending" });
    expect(interaction.payload).toMatchObject({ acceptLabel: `129${NBSP}$ ek ver`, rejectLabel: "Tavanı koru" });
    const route = await routeOf(interaction.id);
    expect(route).toMatchObject({ category: "budget", deciderUserIds: [users.owner], departmentId: null });
    expect(route.card).toMatchObject({
      question: `Apple Ads · Örnek uygulama A bütçesi ay bitmeden dolacak: 129${NBSP}$ ek verilsin mi?`,
      what: `4.500${NBSP}$'ın 4.200${NBSP}$'ı harcandı; bu hızla 30 Kasım tarihinde dolar.`,
      why: `Ay sonu tahmini 4.629${NBSP}$; son 7 günün harcama hızıyla hesaplandı.`,
    });
    expect(String(route.card?.technicalDetails)).toContain("Açan: Büyüme analisti");
    expect(await issueOf(card.issue.id)).toMatchObject({ assigneeAgentId: null, assigneeUserId: null, createdByAgentId: agent.reader, originKind: "business_finance_card" });
    const opened = await activity("business_finance.overrun_card_opened", link.id);
    expect(opened[0]).toMatchObject({ actorType: "agent", actorId: agent.reader, runId: run.reader });
    expect(opened[0]!.details).toEqual({ linkId: link.id, areaId: area.a, month: "2026-11" });

    const again = await post(actors.reader, "/budget-overruns", { areaId: area.a, month: "2026-11" });
    expect([again.status, again.body.code]).toEqual([409, "overrun_card_exists"]);

    const block = await moneyBlock(actors.owner, interaction.id);
    expect(block.body).toMatchObject({
      kind: "budget_overrun",
      openedBy: { actorType: "agent", name: "Büyüme analisti" },
      overrun: {
        areaName: "Apple Ads · Örnek uygulama A",
        month: "2026-11",
        planCents: cents(4500),
        spentCents: cents(4200),
        spentPercent: "93",
        forecastCents: "462857.1428571",
        overByCents: cents(129),
        newAmountCents: cents(4629),
        fillDay: "2026-11-30",
        paceCentsPerDay: "14285.7142857",
      },
    });

    expect((await accept(card)).status).toBe(200);
    const approved = await approvedBudgets(area.a, "2026-11");
    expect(approved).toHaveLength(1);
    expect(approved[0]).toMatchObject({ amountCents: cents(4629), previousBudgetId: plan.a, reason: "Aşım kartı", decidedByUserId: users.owner, requestedByUserId: null });
    expect(await budgetOf(plan.a)).toMatchObject({ status: "superseded" });
    expect(await linkOf(link.id)).toMatchObject({ state: "approved" });
    expect(await issueOf(card.issue.id)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.overrun_approved", link.id))[0]?.details).toEqual({ linkId: link.id, outcome: "approved", areaId: area.a, month: "2026-11", applied: true });
    // An answered card keeps blocking a second one for the month.
    const afterAnswer = await post(actors.owner, "/budget-overruns", { areaId: area.a, month: "2026-11" });
    expect([afterAnswer.status, afterAnswer.body.code]).toEqual([409, "overrun_card_exists"]);
  });

  it("refuses overrun cards that are not needed or not allowed", async () => {
    const under = await post(actors.owner, "/budget-overruns", { areaId: area.b, month: "2026-11" });
    expect([under.status, under.body.code]).toEqual([409, "no_overrun"]);
    const past = await post(actors.owner, "/budget-overruns", { areaId: area.content, month: "2026-10" });
    expect([past.status, past.body.code]).toEqual([409, "no_overrun"]);
    const decider = await post(actors.decider1, "/budget-overruns", { areaId: area.content, month: "2026-11" });
    expect([decider.status, decider.body.code]).toEqual([403, "business_finance_owner_required"]);
    const otherAgent = await post(actors.other, "/budget-overruns", { areaId: area.content, month: "2026-11" });
    expect([otherAgent.status, otherAgent.body.code]).toEqual([403, "business_finance_forbidden"]);
    const archived = await post(actors.owner, "/budget-overruns", { areaId: area.archived, month: "2026-11" });
    expect([archived.status, archived.body.code]).toEqual([409, "area_archived"]);
    const unknown = await post(actors.owner, "/budget-overruns", { areaId: randomUUID(), month: "2026-11" });
    expect([unknown.status, unknown.body.code]).toEqual([404, "not_found"]);
    const otherCompany = await post(actors.agentB, "/budget-overruns", { areaId: area.content, month: "2026-11" });
    expect(otherCompany.status).toBe(403);
    const otherCompanyArea = await post(actors.owner, "/budget-overruns", { areaId: area.otherCompany, month: "2026-11" });
    expect([otherCompanyArea.status, otherCompanyArea.body.code]).toEqual([404, "not_found"]);
    await db.update(businessFinanceSettings).set({ overrunCardsEnabled: false }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const off = await post(actors.reader, "/budget-overruns", { areaId: area.content, month: "2026-11" });
      expect([off.status, off.body.code]).toEqual([409, "overrun_cards_off"]);
    } finally {
      await db.update(businessFinanceSettings).set({ overrunCardsEnabled: true }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    const links = await db
      .select()
      .from(businessDecisionLinks)
      .where(and(eq(businessDecisionLinks.areaId, area.content), eq(businessDecisionLinks.kind, "budget_overrun")));
    expect(links).toEqual([]);
  });

  it("approves a carried-over plan's overrun with a budget of the month and keeps the earlier month's budget", async () => {
    const res = await post(actors.owner, "/budget-overruns", { areaId: area.store, month: "2026-11" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessCardOpenedResult;
    const link = await linkOf(card.link.id);
    expect(link.details).toMatchObject({
      planBudgetId: plan.storeOctober,
      planMonth: "2026-10",
      carriedOverFrom: "2026-10",
      planCents: cents(300),
      spentCents: cents(540),
      overByCents: cents(300),
      newAmountCents: cents(600),
      fillDay: "2026-11-15",
      filled: true,
    });
    const route = await routeOf(card.link.interactionId!);
    expect(route.card?.question).toBe(`Mağaza sayfası çalışması bütçesi doldu: 300${NBSP}$ ek verilsin mi?`);
    expect(route.card?.ifNo).toBe(`Tavan 300${NBSP}$ kalır; bu ay için ek harcama onaylanmaz.`);
    expect((await accept(card)).status).toBe(200);
    const november = await approvedBudgets(area.store, "2026-11");
    expect(november).toHaveLength(1);
    expect(november[0]).toMatchObject({ amountCents: cents(600), previousBudgetId: plan.storeOctober, requestedByUserId: users.owner });
    expect(await budgetOf(plan.storeOctober)).toMatchObject({ status: "approved" });
  });

  it("declines an overrun without touching the budgets, and keeps an approval that no longer fits the plan as an answer only", async () => {
    const declineRes = await post(actors.owner, "/budget-overruns", { areaId: area.content, month: "2026-11" });
    expect(declineRes.status, JSON.stringify(declineRes.body)).toBe(201);
    const decline = declineRes.body as BusinessCardOpenedResult;
    expect((await reject(decline)).status).toBe(200);
    expect(await linkOf(decline.link.id)).toMatchObject({ state: "rejected" });
    expect((await approvedBudgets(area.content, "2026-11")).map((row) => row.id)).toEqual([plan.content]);
    expect((await activity("business_finance.overrun_declined", decline.link.id))[0]?.details).toEqual({
      linkId: decline.link.id,
      outcome: "rejected",
      areaId: area.content,
      month: "2026-11",
      applied: false,
    });

    const staleRes = await post(actors.owner, "/budget-overruns", { areaId: area.meta, month: "2026-11" });
    expect(staleRes.status, JSON.stringify(staleRes.body)).toBe(201);
    const stale = staleRes.body as BusinessCardOpenedResult;
    // The owner sets the month's budget directly while the card waits.
    await db.update(businessBudgets).set({ status: "superseded" }).where(eq(businessBudgets.id, plan.meta));
    const [direct] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, areaId: area.meta, month: "2026-11", amountCents: cents(5000), status: "approved", decidedByUserId: users.owner, decidedAt: NOW })
      .returning();
    expect((await accept(stale)).status).toBe(200);
    expect(await linkOf(stale.link.id)).toMatchObject({ state: "approved" });
    expect((await approvedBudgets(area.meta, "2026-11")).map((row) => row.id)).toEqual([direct!.id]);
    expect((await activity("business_finance.overrun_approved", stale.link.id))[0]?.details).toMatchObject({ applied: false });
  });

  it("opens a card in one transaction: a refused run or a failure after the card step leaves nothing behind", async () => {
    const counts = async () => ({
      links: (await db.select({ id: businessDecisionLinks.id }).from(businessDecisionLinks).where(eq(businessDecisionLinks.areaId, area.spare))).length,
      tasks: (await db.select({ id: issues.id }).from(issues).where(and(eq(issues.companyId, company.a), eq(issues.originKind, "business_finance_card")))).length,
      interactions: (await db.select({ id: issueThreadInteractions.id }).from(issueThreadInteractions).where(eq(issueThreadInteractions.companyId, company.a))).length,
      routes: (await db.select({ id: decisionRoutes.id }).from(decisionRoutes).where(eq(decisionRoutes.companyId, company.a))).length,
      opened: (await activity("business_finance.overrun_card_opened")).length,
    });
    const before = await counts();
    // A stopped run may not write: refused before anything is written.
    const cancelled = await post(actors.readerCancelledRun, "/budget-overruns", { areaId: area.spare, month: "2026-11" });
    expect([cancelled.status, cancelled.body.code]).toEqual([403, "agent_run_cancelled"]);
    expect(await counts()).toEqual(before);

    // A failure after the card was created (the link's interaction id cannot be stored) rolls the task, the link,
    // the interaction and its route back together.
    await db.execute(sql.raw(`
      CREATE OR REPLACE FUNCTION finance_card_test_fault() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'injected finance card fault';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER finance_card_test_fault BEFORE UPDATE ON business_decision_links
        FOR EACH ROW WHEN (OLD.interaction_id IS NULL AND NEW.interaction_id IS NOT NULL)
        EXECUTE FUNCTION finance_card_test_fault();
    `));
    try {
      const failed = await post(actors.reader, "/budget-overruns", { areaId: area.spare, month: "2026-11" });
      expect(failed.status).toBe(500);
      expect(await counts()).toEqual(before);
    } finally {
      await db.execute(sql.raw("DROP TRIGGER IF EXISTS finance_card_test_fault ON business_decision_links; DROP FUNCTION IF EXISTS finance_card_test_fault();"));
    }
    // The same agent inside its live run opens it.
    const ok = await post(actors.reader, "/budget-overruns", { areaId: area.spare, month: "2026-11" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(await counts()).toEqual({ ...before, links: 1, tasks: before.tasks + 1, interactions: before.interactions + 1, routes: before.routes + 1, opened: before.opened + 1 });
  });

  // ---------------------------------------------------------------------------
  // §7.6 / §10.5 Connection requests
  // ---------------------------------------------------------------------------

  it("opens connection requests for authorized agents and a source's device agent, creates the source on approval and closes on a no", async () => {
    const owner = await post(actors.owner, "/connection-requests", { service: "adapty", projectId: project.b });
    expect([owner.status, owner.body.code]).toEqual([403, "business_finance_forbidden"]);
    const noRun = await post(actors.readerNoRun, "/connection-requests", { service: "adapty", projectId: project.b });
    expect([noRun.status, noRun.body.code]).toEqual([401, "agent_run_required"]);
    const digits = await post(actors.reader, "/connection-requests", { service: "adapty", projectId: project.b, reason: "Son 30 gün eksik" });
    expect([digits.status, digits.body.code]).toEqual([422, "reason_has_numbers"]);
    const meta = await post(actors.reader, "/connection-requests", { service: "meta_ads", projectId: project.b });
    expect([meta.status, meta.body.code]).toEqual([422, "service_not_available"]);
    const connected = await post(actors.reader, "/connection-requests", { service: "adapty", projectId: project.a });
    expect([connected.status, connected.body.code]).toEqual([409, "source_already_connected"]);
    const foreignProject = await post(actors.reader, "/connection-requests", { service: "adapty", projectId: project.other });
    expect([foreignProject.status, foreignProject.body.code]).toEqual([422, "link_not_in_company"]);
    const stranger = await post(actors.other, "/connection-requests", { service: "apple_ads", projectId: project.a });
    expect([stranger.status, stranger.body.code]).toEqual([403, "business_finance_forbidden"]);

    // An authorized agent asks for an Adapty connection (key entry) of product B, which has no source yet.
    const keyRes = await post(actors.reader, "/connection-requests", { service: "adapty", projectId: project.b, reason: "Getiri hesabı için gelir verisi gerekiyor." });
    expect(keyRes.status, JSON.stringify(keyRes.body)).toBe(201);
    const keyCard = keyRes.body as BusinessCardOpenedResult;
    const keyLink = await linkOf(keyCard.link.id);
    expect(keyLink).toMatchObject({
      kind: "connection_request",
      state: "open",
      sourceId: null,
      requestedService: "adapty",
      requestedProjectId: project.b,
      openedByActorType: "agent",
      openedById: agent.reader,
      details: { flow: "key_entry", deviceName: null },
    });
    const keyRoute = await routeOf(keyCard.link.interactionId!);
    expect(keyRoute).toMatchObject({ category: "access_security", deciderUserIds: [users.owner], departmentId: null });
    expect(keyRoute.card).toMatchObject({
      question: "Örnek uygulama B için Adapty okuma bağlantısı kurulsun mu?",
      what: "Paperclip'in her sabah çektiği bir Adapty bağlantısı kurulur. Anahtar kasada durur; hiçbir ajan görmez.",
      why: "Getiri hesabı için gelir verisi gerekiyor.",
      ifYes: "Anahtar girişi akışı açılır; anahtarı yalnız sen yazarsın.",
    });
    expect((await interactionOf(keyCard.link.interactionId!)).payload).toMatchObject({ acceptLabel: "Kurulumu başlat", rejectLabel: "Şimdi değil" });
    expect(await issueOf(keyCard.issue.id)).toMatchObject({ projectId: project.b, assigneeAgentId: null, title: "Bağlantı isteği: Adapty · Örnek uygulama B" });
    expect((await activity("business_finance.connection_requested", keyLink.id))[0]?.details).toEqual({ linkId: keyLink.id, service: "adapty", projectId: project.b });
    const duplicate = await post(actors.reader, "/connection-requests", { service: "adapty", projectId: project.b });
    expect([duplicate.status, duplicate.body.code]).toEqual([409, "connection_request_open"]);

    // The bound device agent of product A's Apple Ads source asks for its device connection; not for another source.
    const notBound = await post(actors.device, "/connection-requests", { service: "adapty", projectId: project.b });
    expect([notBound.status, notBound.body.code]).toEqual([403, "business_finance_forbidden"]);
    const deviceRes = await post(actors.device, "/connection-requests", { service: "apple_ads", projectId: project.a });
    expect(deviceRes.status, JSON.stringify(deviceRes.body)).toBe(201);
    const deviceCard = deviceRes.body as BusinessCardOpenedResult;
    expect(await linkOf(deviceCard.link.id)).toMatchObject({ sourceId: source.appleA, requestedService: "apple_ads" });
    const deviceRoute = await routeOf(deviceCard.link.interactionId!);
    expect(deviceRoute.card?.what).toBe("Uygulamanın kendi cihazında yalnız okuyan bir Apple Ads bağlantısı kurulur. Anahtar cihazda kalır.");
    expect(deviceRoute.card?.why).toBe("Bu veri bugün Finans'a gelmiyor.");
    const deviceBlock = await moneyBlock(actors.owner, deviceCard.link.interactionId!);
    expect(deviceBlock.status, JSON.stringify(deviceBlock.body)).toBe(200);
    expect(deviceBlock.body).toMatchObject({
      kind: "connection_request",
      openedBy: { actorType: "agent", name: "Örnek uygulama A cihaz ajanı" },
      connection: {
        service: "apple_ads",
        productName: "Örnek uygulama A",
        permission: "Apple Ads API kullanıcısı (okuma; yazma yetkisi de olabilir, Finans yalnız okur)",
        deviceName: `Örnek Mac ${hostId.slice(0, 4)}`,
        flow: "device_setup",
        sourceId: source.appleA,
        flowPath: `/finance/sources/${source.appleA}/device-setup`,
      },
    });

    // "Kurulumu başlat" creates product B's Adapty source; "Şimdi değil" only closes the request.
    expect((await accept(keyCard)).status).toBe(200);
    const [created] = await db
      .select()
      .from(businessDataSources)
      .where(and(eq(businessDataSources.companyId, company.a), eq(businessDataSources.service, "adapty"), eq(businessDataSources.projectId, project.b)));
    expect(created).toMatchObject({ connectionStatus: "not_connected", mode: "server_pull", createdByUserId: users.owner });
    expect(await linkOf(keyLink.id)).toMatchObject({ state: "approved", sourceId: created!.id });
    expect((await activity("business_finance.connection_request_approved", keyLink.id))[0]?.details).toEqual({ linkId: keyLink.id, outcome: "approved", sourceId: created!.id });
    expect(await activity("business_finance.source_created", created!.id)).toHaveLength(1);
    const keyBlock = await moneyBlock(actors.owner, keyCard.link.interactionId!);
    expect(keyBlock.body).toMatchObject({ state: "approved", connection: { flow: "key_entry", sourceId: created!.id, flowPath: `/finance/sources/${created!.id}/connect` } });

    expect((await reject(deviceCard)).status).toBe(200);
    expect(await linkOf(deviceCard.link.id)).toMatchObject({ state: "rejected", sourceId: source.appleA });
    expect((await activity("business_finance.connection_request_declined", deviceCard.link.id))[0]?.details).toEqual({
      linkId: deviceCard.link.id,
      outcome: "rejected",
      sourceId: source.appleA,
    });
    const [apple] = await db.select().from(businessDataSources).where(eq(businessDataSources.id, source.appleA));
    expect(apple).toMatchObject({ connectionStatus: "not_connected" });

    // Fork (finance) AppsFlyer (§8.9): its source needs the app id only the owner types, so "Kurulumu başlat" counts the
    // answer and creates no source; the owner adds it in Kaynaklar.
    const appsflyerRes = await post(actors.reader, "/connection-requests", { service: "appsflyer", projectId: project.b });
    expect(appsflyerRes.status, JSON.stringify(appsflyerRes.body)).toBe(201);
    const appsflyerCard = appsflyerRes.body as BusinessCardOpenedResult;
    const warn = vi.spyOn(logger, "warn");
    expect((await accept(appsflyerCard)).status).toBe(200);
    // No source create is tried (it could only fail without the app id), so nothing is logged as a failure.
    expect(warn.mock.calls.filter((args) => args.includes("finance connection approval could not create its source"))).toEqual([]);
    warn.mockRestore();
    expect(await linkOf(appsflyerCard.link.id)).toMatchObject({ state: "approved", sourceId: null, requestedService: "appsflyer" });
    expect(await db.select().from(businessDataSources).where(and(eq(businessDataSources.companyId, company.a), eq(businessDataSources.service, "appsflyer"))))
      .toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // §6.3.6 / §10.7 Money block access and the company boundary
  // ---------------------------------------------------------------------------

  it("reads the money block for owners only and answers 404 for everyone else and for other companies", async () => {
    const res = await post(actors.decider1, "/budget-requests", { areaId: area.b, month: "2027-01", amountCents: cents(2600), reason: "Ocak." });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessBudgetRequestCreated;
    const interactionId = card.link.interactionId!;
    expect((await moneyBlock(actors.owner, interactionId)).status).toBe(200);
    for (const actor of [actors.decider1, actors.decider2, actors.reader]) {
      const denied = await moneyBlock(actor, interactionId);
      expect([denied.status, denied.body.code]).toEqual([404, "not_found"]);
    }
    expect((await moneyBlock(actors.owner, "not-a-uuid")).status).toBe(404);
    expect((await moneyBlock(actors.owner, randomUUID())).status).toBe(404);
    expect((await moneyBlock(actors.ownerB, interactionId)).status).toBe(403);
    const otherCompany = await moneyBlock(actors.ownerB, interactionId, company.b);
    expect([otherCompany.status, otherCompany.body.code]).toEqual([404, "not_found"]);
    // Company B's settle-on-read never touches company A's cards.
    expect(await linkOf(card.link.id)).toMatchObject({ state: "open" });

    // A person the card's route names as a decider (an escalation, or a stop card's room) reads it while Finance is on.
    await db
      .update(decisionRoutes)
      .set({ deciderUserIds: [users.owner, users.decider1] })
      .where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, interactionId)));
    const decider = await moneyBlock(actors.decider1, interactionId);
    expect(decider.status, JSON.stringify(decider.body)).toBe(200);
    expect(decider.body).toMatchObject({ kind: "budget_request", budgetRequest: { requestedCents: cents(2600) } });
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      expect((await moneyBlock(actors.decider1, interactionId)).status).toBe(404);
      expect((await moneyBlock(actors.owner, interactionId)).status).toBe(200);
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });

  it("works in a company without rooms: the card reaches the owner's Decision Center and the owner answers it", async () => {
    const res = await post(actors.ownerB, "/budget-requests", { areaId: area.otherCompany, month: "2026-12", amountCents: cents(500), reason: "İlk bütçe." }, company.b);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const card = res.body as BusinessBudgetRequestCreated;
    expect(await routeOf(card.link.interactionId!)).toMatchObject({ companyId: company.b, deciderUserIds: [users.ownerB], departmentId: null });
    const center = await decisionRoutingService(db).center(company.b, users.ownerB, "mine");
    const item = center.items.find((entry) => entry.subjectId === card.link.interactionId);
    expect(item).toMatchObject({
      category: "budget",
      isMine: true,
      department: null,
      card: { question: `Başka alan için Aralık bütçesi 500${NBSP}$ olsun mu?` },
    });
    expect((await accept(card, actors.ownerB)).status).toBe(200);
    expect(await budgetOf(card.budget.id)).toMatchObject({ status: "approved", decidedByUserId: users.ownerB });
    const [otherArea] = await db.select().from(businessAreas).where(eq(businessAreas.id, area.otherCompany));
    expect(otherArea).toMatchObject({ status: "active" });
  });

  it("writes no amount, name or note into any finance activity row", async () => {
    const rows = await db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), like(activityLog.action, "business_finance.%")));
    expect(rows.length).toBeGreaterThan(20);
    const forbidden = [".0000000", "$", "Örnek", "Apple Ads", "Kreatif", "kampanya 1", "marka araması", "Kârlı", "ocak planını", "Getiri hesabı", "Karar veren", "Büyüme"];
    for (const row of rows) {
      const text = JSON.stringify(row.details ?? {});
      for (const word of forbidden) expect(text, `${row.action}: ${text}`).not.toContain(word);
    }
  });
});
