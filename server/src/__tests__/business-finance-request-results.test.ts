import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authUsers,
  businessAreas,
  businessBudgets,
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
  projects,
} from "@paperclipai/db";
import type { BusinessBudgetRequestCreated, BusinessBudgetsView, BusinessDecisionMoneyBlock } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 2): expected against actual of approved budget requests (doc/business-finance.md §4.8, §6.3.5
 * `history`, §10.2) and the expected effect of a new request (§4.10). `GET /budgets` lists the requests of the viewed
 * month and the eleven before it with what they expected, what was measured (spend, new paid subscribers, the 60-day
 * ratio once final) and the shared result (Tuttu, Kısmen, Tutmadı, Sürüyor, Başlamadı, Ölçülmedi), plus the summary of
 * the settled ones; a new request card freezes its campaigns' return numbers and the expected effect, and lists the
 * area's earlier requests with the same results. Synthetic companies, products, people and figures only.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance request result tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: the last complete day is 27 Nov, so a month's 60-day result is final up to August.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const DAY_MS = 86_400_000;
const NBSP = " ";
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;
type Actor = Record<string, unknown>;

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
}

describeEmbeddedPostgres("finance budget request results (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const project = { a: randomUUID(), b: randomUUID(), other: randomUUID() };
  const area = { x: randomUUID(), y: randomUUID(), creative: randomUUID(), content: randomUUID(), other: randomUUID() };
  const source = { appleA: randomUUID(), appleB: randomUUID(), appleOther: randomUUID() };
  const campaign = { x: randomUUID(), brand: randomUUID(), y: randomUUID() };
  const budget = {
    julX: randomUUID(),
    augX: randomUUID(),
    octX: randomUUID(),
    novX: randomUUID(),
    junY: randomUUID(),
    augY: randomUUID(),
    sepYOverrun: randomUUID(),
    novCreative: randomUUID(),
    novContent: randomUUID(),
    other: randomUUID(),
  };

  const board = (userId: string, companyId: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  });
  const actors = { owner: board(users.owner, company.a), ownerB: board(users.ownerB, company.b) };

  function financeApp(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;
  async function budgets(actor: Actor, month: string, companyId = company.a): Promise<BusinessBudgetsView> {
    const res = await request(financeApp(actor)).get(`${base(companyId)}/budgets?month=${month}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessBudgetsView;
  }

  function spend(companyId: string, areaId: string, campaignId: string | null, perDay: number, from: string, to: string, category = "ad_spend") {
    return days(from, to).map((day) => ({
      companyId,
      day,
      direction: "expense",
      category,
      entryKind: "manual",
      areaId,
      businessCampaignId: campaignId,
      amountCents: cents(perDay),
      currency: "USD",
      fxRate: "1",
      usdCents: cents(perDay),
      dedupeKey: `test:${randomUUID()}`,
      writerKind: "user",
    }));
  }
  function cohorts(companyId: string, campaignId: string, netPerDay: number, from: string, to: string) {
    return days(from, to).map((installDay) => ({
      companyId,
      scope: "campaign",
      businessCampaignId: campaignId,
      installDay,
      ageDays: 60,
      grossCents: cents(netPerDay * 1.25),
      proceedsCents: cents(netPerDay * 1.1),
      netCents: cents(netPerDay),
      measuredAt: NOW,
      dedupeKey: `cohort:${randomUUID()}`,
    }));
  }
  const paid = (campaignId: string, day: string, value: number) => ({
    companyId: company.a,
    day,
    metric: "new_paid_by_install",
    unit: "count",
    value: String(value),
    businessCampaignId: campaignId,
    dedupeKey: `paid:${randomUUID()}`,
  });

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-request-results-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `R${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values([
      { id: users.owner, name: "Sahip", email: "owner@example.test", createdAt: NOW, updatedAt: NOW },
      { id: users.ownerB, name: "Başka sahip", email: "owner-b@example.test", createdAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.other, companyId: company.b, name: "Başka ürün" },
    ]);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessDataSources).values([
      { id: source.appleA, companyId: company.a, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "connected" },
      { id: source.appleB, companyId: company.a, key: "apple-ads-ornek-uygulama-b", name: "Apple Ads · Örnek uygulama B", mode: "device_push", service: "apple_ads", projectId: project.b, connectionStatus: "connected" },
      { id: source.appleOther, companyId: company.b, key: "apple-ads-baska-urun", name: "Apple Ads · Başka ürün", mode: "device_push", service: "apple_ads", projectId: project.other, connectionStatus: "connected" },
    ]);
    const areaRow = (id: string, companyId: string, name: string, channel: string, projectId: string | null) => ({
      id,
      companyId,
      key: `alan-${id.slice(0, 8)}`,
      name,
      channel,
      projectId,
      returnMeasure: channel === "creative" ? "not_measured" : channel === "content" ? "total_method" : "campaign",
      status: "active",
    });
    await db.insert(businessAreas).values([
      areaRow(area.x, company.a, "Apple Ads · Örnek uygulama A", "apple_ads", project.a),
      areaRow(area.y, company.a, "Apple Ads · Örnek uygulama B", "apple_ads", project.b),
      areaRow(area.creative, company.a, "Kreatif üretim", "creative", null),
      areaRow(area.content, company.a, "İçerik ve influencer", "content", null),
      areaRow(area.other, company.b, "Apple Ads · Başka ürün", "apple_ads", project.other),
    ]);
    await db.insert(businessCampaigns).values([
      { id: campaign.x, companyId: company.a, sourceId: source.appleA, externalId: "1500000011", name: "Örnek kampanya X", channel: "apple_ads", projectId: project.a, areaId: area.x, firstSeenDay: "2026-08-01", lastSeenDay: "2026-10-31" },
      { id: campaign.brand, companyId: company.a, sourceId: source.appleA, externalId: "1500000012", name: "Örnek marka araması", channel: "apple_ads", projectId: project.a, areaId: area.x, brandSearch: true, firstSeenDay: "2026-09-01", lastSeenDay: "2026-09-28" },
      { id: campaign.y, companyId: company.a, sourceId: source.appleB, externalId: "1500000013", name: "Örnek kampanya Y", channel: "apple_ads", projectId: project.b, areaId: area.y, firstSeenDay: "2026-06-01", lastSeenDay: "2026-08-31" },
    ]);
    await db.insert(businessLedgerEntries).values([
      ...spend(company.a, area.x, campaign.x, 100, "2026-08-01", "2026-08-31"),
      ...spend(company.a, area.x, campaign.x, 100, "2026-10-01", "2026-10-31"),
      ...spend(company.a, area.x, campaign.brand, 20, "2026-09-01", "2026-09-28"),
      ...spend(company.a, area.x, null, 500, "2026-07-10", "2026-07-10"),
      ...spend(company.a, area.y, campaign.y, 50, "2026-06-01", "2026-06-30"),
      ...spend(company.a, area.y, campaign.y, 50, "2026-08-01", "2026-08-31"),
      ...spend(company.a, area.creative, null, 100, "2026-11-03", "2026-11-05", "creative"),
      ...spend(company.b, area.other, null, 70, "2026-08-01", "2026-08-31"),
    ]);
    await db.insert(businessCohortReturns).values([
      ...cohorts(company.a, campaign.x, 136, "2026-08-01", "2026-08-31"),
      ...cohorts(company.a, campaign.brand, 78, "2026-09-01", "2026-09-28"),
      ...cohorts(company.a, campaign.y, 51, "2026-08-01", "2026-08-31"),
      ...cohorts(company.a, campaign.y, 40, "2026-06-01", "2026-06-30"),
    ]);
    await db.insert(businessMeasures).values([paid(campaign.x, "2026-08-15", 271), paid(campaign.y, "2026-08-20", 109), paid(campaign.y, "2026-06-10", 60)]);
    const at = (iso: string) => new Date(iso);
    const approved = (
      id: string,
      areaId: string,
      month: string,
      dollars: number,
      previousBudgetId: string | null,
      expected: Record<string, unknown>,
      decidedAt: string,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      companyId: company.a,
      areaId,
      month,
      amountCents: cents(dollars),
      status: "approved",
      reason: "Önceki istek.",
      expected,
      previousBudgetId,
      requestedByUserId: users.owner,
      requestedAt: new Date(at(decidedAt).getTime() - DAY_MS),
      decidedByUserId: users.owner,
      decidedAt: at(decidedAt),
      ...extra,
    });
    await db.insert(businessBudgets).values([
      approved(budget.julX, area.x, "2026-07", 2000, null, {}, "2026-06-26T09:00:00Z"),
      approved(budget.augX, area.x, "2026-08", 3500, budget.julX, { newSubscribersPerMonth: 250, ratio60Min: "1.2000" }, "2026-07-29T10:00:00Z"),
      approved(budget.octX, area.x, "2026-10", 4500, budget.augX, { newSubscribersPerMonth: 320, ratio60Min: "1.2000" }, "2026-09-29T09:00:00Z"),
      approved(budget.junY, area.y, "2026-06", 2000, null, { ratio60Min: "1.0000" }, "2026-05-28T09:00:00Z"),
      approved(budget.augY, area.y, "2026-08", 2500, budget.junY, { newSubscribersPerMonth: 130, ratio60Min: "1.1000" }, "2026-07-29T09:00:00Z"),
      approved(budget.novCreative, area.creative, "2026-11", 800, null, { notes: ["Ayda sekiz yeni reklam görseli"] }, "2026-10-30T10:00:00Z"),
      approved(budget.novContent, area.content, "2026-11", 1000, null, { newSubscribersPerMonth: 120 }, "2026-10-30T09:00:00Z"),
      // Not requests: the owner's direct November plan (no card) and an approved overrun card's budget.
      { id: budget.novX, companyId: company.a, areaId: area.x, month: "2026-11", amountCents: cents(4500), status: "approved", decidedByUserId: users.owner, decidedAt: at("2026-10-30T11:00:00Z") },
      approved(budget.sepYOverrun, area.y, "2026-09", 2600, budget.augY, {}, "2026-09-20T09:00:00Z", { reason: "Aşım kartı" }),
      { ...approved(budget.other, area.other, "2026-08", 900, null, { ratio60Min: "1.0000" }, "2026-07-29T08:00:00Z"), companyId: company.b, requestedByUserId: users.ownerB, decidedByUserId: users.ownerB },
    ]);
    const link = (kind: string, budgetId: string | null, areaId: string, month: string, companyId = company.a, openedById = users.owner) => ({
      companyId,
      kind,
      budgetId,
      areaId,
      month,
      state: "approved",
      openedByActorType: "user",
      openedById,
    });
    await db.insert(businessDecisionLinks).values([
      link("budget_request", budget.julX, area.x, "2026-07"),
      link("budget_request", budget.augX, area.x, "2026-08"),
      link("budget_request", budget.octX, area.x, "2026-10"),
      link("budget_request", budget.junY, area.y, "2026-06"),
      link("budget_request", budget.augY, area.y, "2026-08"),
      link("budget_request", budget.novCreative, area.creative, "2026-11"),
      link("budget_request", budget.novContent, area.content, "2026-11"),
      { ...link("budget_overrun", null, area.y, "2026-09"), details: { planBudgetId: budget.augY, planMonth: "2026-09" } },
      link("budget_request", budget.other, area.other, "2026-08", company.b, users.ownerB),
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("lists approved requests with what they expected, what was measured and the shared result", async () => {
    const view = await budgets(actors.owner, "2026-11");
    expect(view.history.map((row) => [row.budgetId, row.month, row.result])).toEqual([
      [budget.novCreative, "2026-11", "running"],
      [budget.novContent, "2026-11", "not_started"],
      [budget.octX, "2026-10", "running"],
      [budget.augX, "2026-08", "met"],
      [budget.augY, "2026-08", "partial"],
      [budget.julX, "2026-07", "not_evaluated"],
      [budget.junY, "2026-06", "missed"],
    ]);
    const row = (id: string) => view.history.find((entry) => entry.budgetId === id)!;
    expect(row(budget.augX)).toEqual({
      budgetId: budget.augX,
      areaId: area.x,
      areaName: "Apple Ads · Örnek uygulama A",
      month: "2026-08",
      previousAmountCents: cents(2000),
      amountCents: cents(3500),
      decidedAt: "2026-07-29T10:00:00.000Z",
      decidedByName: "Sahip",
      expected: { newSubscribersPerMonth: 250, ratio60Min: "1.2000" },
      actual: { spentCents: cents(3100), newSubscribers: 271, ratio60: "1.3600" },
      result: "met",
      finalOn: "2026-10-30",
    });
    // The 60-day ratio came back (1,02 $) but both targets were missed: partial, not missed.
    expect(row(budget.augY)).toMatchObject({ previousAmountCents: cents(2000), actual: { spentCents: cents(1550), newSubscribers: 109, ratio60: "1.0200" }, result: "partial" });
    expect(row(budget.junY)).toMatchObject({ actual: { spentCents: cents(1500), newSubscribers: 60, ratio60: "0.8000" }, result: "missed", finalOn: "2026-08-29" });
    // Final but nothing to evaluate: no target was written.
    expect(row(budget.julX)).toMatchObject({ actual: { spentCents: cents(500), newSubscribers: null, ratio60: null }, result: "not_evaluated", finalOn: "2026-09-29" });
    // Not final yet: no 60-day ratio is shown before lastDay + 60.
    expect(row(budget.octX)).toMatchObject({ actual: { spentCents: cents(3100), newSubscribers: null, ratio60: null }, result: "running", finalOn: "2026-12-30" });
    expect(row(budget.novCreative)).toMatchObject({
      previousAmountCents: null,
      expected: { notes: ["Ayda sekiz yeni reklam görseli"] },
      actual: { spentCents: cents(300), newSubscribers: null, ratio60: null },
      result: "running",
      finalOn: "2027-01-29",
    });
    expect(row(budget.novContent)).toMatchObject({ actual: { spentCents: cents(0), newSubscribers: null, ratio60: null }, result: "not_started" });
    expect(view.historySummary).toEqual({ settled: 3, met: 1, partial: 1, missed: 1 });

    // An earlier month lists the requests up to it; the results are measured at today's last complete day.
    const august = await budgets(actors.owner, "2026-08");
    expect(august.history.map((entry) => [entry.budgetId, entry.result])).toEqual([
      [budget.augX, "met"],
      [budget.augY, "partial"],
      [budget.julX, "not_evaluated"],
      [budget.junY, "missed"],
    ]);
    expect(august.historySummary).toEqual({ settled: 3, met: 1, partial: 1, missed: 1 });
  });

  it("keeps each company's requests to itself", async () => {
    const other = await budgets(actors.ownerB, "2026-11", company.b);
    expect(other.history.map((row) => [row.budgetId, row.areaName])).toEqual([[budget.other, "Apple Ads · Başka ürün"]]);
    expect(other.history[0]).toMatchObject({ actual: { spentCents: cents(2170), newSubscribers: null, ratio60: null }, result: "not_evaluated" });
    const mine = await budgets(actors.owner, "2026-11");
    expect(mine.history.some((row) => row.budgetId === budget.other)).toBe(false);
    expect((await request(financeApp(actors.ownerB)).get(`${base()}/budgets?month=2026-11`)).status).toBe(403);
  });

  it("freezes the campaigns' return numbers and the expected effect on a new request, with the area's earlier results", async () => {
    const res = await request(financeApp(actors.owner))
      .post(`${base()}/budget-requests`)
      .send({ areaId: area.x, month: "2026-12", amountCents: cents(6000), reason: "Kârlı kampanya tavana takılıyor.", campaignIds: [campaign.x, campaign.brand] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const created = res.body as BusinessBudgetRequestCreated;
    expect(created.budget.evidence.campaigns).toEqual([
      {
        id: campaign.x,
        name: "Örnek kampanya X",
        monthSpendCents: cents(0),
        ratio60: "1.3600",
        verdict: "profitable",
        brandSearch: false,
        ratios: { d7: null, d30: null, d60: "1.3600" },
        paybackDay: 45,
        paidSubscribers: null,
        costPerSubscriberCents: null,
      },
      {
        id: campaign.brand,
        name: "Örnek marka araması",
        monthSpendCents: cents(0),
        ratio60: "3.9000",
        verdict: "profitable",
        brandSearch: true,
        ratios: { d7: null, d30: null, d60: "3.9000" },
        paybackDay: 16,
        paidSubscribers: null,
        costPerSubscriberCents: null,
      },
    ]);
    // 1.500 $ more × 1,36 $ (the brand-search campaign is left out of the basis) = 2.040 $, rounded to 2.000 $.
    expect(created.budget.expectedEffect).toEqual({ increaseCents: cents(1500), revenue60Cents: cents(2000), ratioUsed: "1.3600", basis: [campaign.x] });

    const [route] = await db
      .select({ card: decisionRoutes.card })
      .from(decisionRoutes)
      .where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, created.link.interactionId!)));
    const technical = String(route?.card?.technicalDetails);
    expect(technical).toContain(`Beklenen etki (tahmini): +1.500${NBSP}$ harcama, 60 günde yaklaşık 2.000${NBSP}$ gelir`);
    expect(technical).toContain(`60 günde her 1 $ → 1,36${NBSP}$; hüküm Kârlı`);
    expect(technical).toContain(`- Ekim 2026: 3.500${NBSP}$ → 4.500${NBSP}$ · Sürüyor`);
    expect(technical).toContain(`- Ağustos 2026: 2.000${NBSP}$ → 3.500${NBSP}$ · Tuttu`);

    const block = await request(financeApp(actors.owner)).get(`${base()}/decision-links/${created.link.interactionId}`);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    const money = (block.body as BusinessDecisionMoneyBlock).budgetRequest!;
    expect(money.expectedEffect).toEqual({ increaseCents: cents(1500), revenue60Cents: cents(2000) });
    expect(money.campaigns[0]).toMatchObject({ name: "Örnek kampanya X", ratios: { d7: null, d30: null, d60: "1.3600" }, paybackDay: 45, verdict: "profitable" });
    expect(money.previousRequests).toEqual([
      {
        month: "2026-10",
        fromCents: cents(3500),
        toCents: cents(4500),
        result: "running",
        expected: { newSubscribersPerMonth: 320, ratio60Min: "1.2000" },
        actual: { spentCents: cents(3100), newSubscribers: null, ratio60: null },
      },
      {
        month: "2026-08",
        fromCents: cents(2000),
        toCents: cents(3500),
        result: "met",
        expected: { newSubscribersPerMonth: 250, ratio60Min: "1.2000" },
        actual: { spentCents: cents(3100), newSubscribers: 271, ratio60: "1.3600" },
      },
    ]);
  });

  it("leaves the expected effect out while no selected campaign has a 60-day value", async () => {
    const res = await request(financeApp(actors.owner))
      .post(`${base()}/budget-requests`)
      .send({ areaId: area.y, month: "2026-12", amountCents: cents(3000), reason: "Yeni kampanya için.", campaignIds: [] });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as BusinessBudgetRequestCreated).budget.expectedEffect).toBeNull();
  });
});
