import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  projects,
} from "@paperclipai/db";
import { addCents, usdToCents, type BusinessLongTermView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceLongTermRoutes } from "../routes/business-finance-long-term.js";
import { departmentService } from "../services/departments/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 3): beyond 60 days, `GET /returns/long-term` (doc/business-finance.md §6.5, §5.2, §13.3 item 27).
 * Campaigns built from database rows: one with a year of cohorts (its own multipliers), one whose cohorts never reached
 * 180 days (the product's multipliers, scope `all`), one younger than 180 days (no forecast), one on a private product
 * (its name hidden from viewers who are not owners), and another company's campaign (never shown). Every reader of the
 * §5.2 matrix gets its answer. Made-up names and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance long-term tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

// 2026-11-28 12:00 in Istanbul: asOfDay 2026-11-27; install days up to 2026-07-30 are 120 days old.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const usd = (amount: number | string) => usdToCents(amount);
const CENTS = /^-?\d+\.\d{7}$/;

describeEmbeddedPostgres("finance long-term returns (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, viewer: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), secret: randomUUID(), other: randomUUID() };
  const area = { a: randomUUID() };
  const source = { appleA: randomUUID(), adaptyA: randomUUID(), appleSecret: randomUUID(), appleB: randomUUID(), adaptyB: randomUUID() };
  const campaign = { korfez: randomUUID(), tr: randomUUID(), genc: randomUUID(), gizli: randomUUID(), eski: randomUUID(), other: randomUUID() };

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
    testApp.use("/api", businessFinanceLongTermRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const path = (companyId = company.a) => `/api/companies/${companyId}/business-finance/returns/long-term`;
  async function viewAs(actor: Actor, query = "", companyId = company.a): Promise<BusinessLongTermView> {
    const res = await request(app(actor)).get(`${path(companyId)}${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessLongTermView;
  }
  const rowOf = (view: BusinessLongTermView, id: string) => {
    const row = view.rows.find((entry) => entry.campaignId === id);
    if (!row) throw new Error(`row ${id} missing from the view`);
    return row;
  };
  const points = (row: BusinessLongTermView["rows"][number]) => row.points.map((point) => [point.ageDays, point.ratio, point.measured, point.multiplier]);

  let dedupe = 0;
  function spend(campaignId: string, day: string, dollars: number, extra: { companyId?: string; sourceId?: string; projectId?: string; areaId?: string | null } = {}) {
    dedupe += 1;
    const cents = usd(dollars);
    return {
      companyId: extra.companyId ?? company.a, day, direction: "expense", category: "ad_spend", entryKind: "source",
      areaId: extra.areaId ?? null, projectId: extra.projectId ?? project.a, businessCampaignId: campaignId, sourceId: extra.sourceId ?? source.appleA,
      amountCents: cents, currency: "USD", fxRate: "1", usdCents: cents, dedupeKey: `test:l:${dedupe}`, writerKind: "device",
    };
  }
  function cohorts(campaignId: string | null, installDay: string, values: Record<number, number>, extra: { companyId?: string; sourceId?: string; projectId?: string } = {}) {
    return Object.entries(values).map(([age, net]) => {
      dedupe += 1;
      return {
        companyId: extra.companyId ?? company.a, sourceId: extra.sourceId ?? source.adaptyA, projectId: extra.projectId ?? project.a,
        scope: campaignId === null ? "all" : "campaign", businessCampaignId: campaignId, installDay, ageDays: Number(age),
        grossCents: addCents(usd(net), usd(net)), proceedsCents: usd(net), netCents: usd(net), measuredAt: NOW, dedupeKey: `test:c:${dedupe}`,
      };
    });
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-long-term-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `L${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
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
    const src = (id: string, companyId: string, key: string, service: "apple_ads" | "adapty", projectId: string) => ({
      id, companyId, key, name: `${service} ${key}`, mode: service === "adapty" ? "server_pull" : "device_push", service, projectId,
      connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt: NOW,
    });
    await db.insert(businessDataSources).values([
      src(source.appleA, company.a, "apple-ads-a", "apple_ads", project.a),
      src(source.adaptyA, company.a, "adapty-a", "adapty", project.a),
      src(source.appleSecret, company.a, "apple-ads-gizli", "apple_ads", project.secret),
      src(source.appleB, company.b, "apple-ads-b", "apple_ads", project.other),
      src(source.adaptyB, company.b, "adapty-b", "adapty", project.other),
    ]);
    await db.insert(businessAreas).values({ id: area.a, companyId: company.a, key: "apple-ads-a", name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: project.a, returnMeasure: "campaign", status: "active" });
    const ad = (id: string, externalId: string, name: string, extra: Record<string, unknown> = {}) => ({
      id, companyId: company.a, sourceId: source.appleA, externalId, name, channel: "apple_ads", projectId: project.a,
      firstSeenDay: "2025-11-01", lastSeenDay: "2026-11-27", ...extra,
    });
    await db.insert(businessCampaigns).values([
      ad(campaign.korfez, "1500000001", "Körfez ülkeleri", { areaId: area.a }),
      ad(campaign.tr, "1500000002", "Türkiye", { areaId: area.a, brandSearch: true }),
      ad(campaign.genc, "1500000003", "Yeni kampanya"),
      ad(campaign.gizli, "1500000004", "Gizli kampanya", { sourceId: source.appleSecret, projectId: project.secret }),
      ad(campaign.eski, "1500000005", "Eski kampanya"),
      { ...ad(campaign.other, "1500000099", "Başka kampanya", { sourceId: source.appleB, projectId: project.other }), companyId: company.b },
    ]);

    await db.insert(businessLedgerEntries).values([
      // Körfez: a year of history (first spend 1 Nov 2025), a lookback day 73 days old and November spend.
      spend(campaign.korfez, "2025-11-01", 100, { areaId: area.a }),
      spend(campaign.korfez, "2026-09-15", 200, { areaId: area.a }),
      spend(campaign.korfez, "2026-11-20", 50, { areaId: area.a }),
      // Türkiye: first spend 11 May 2026 (200 days old), a lookback day and November spend.
      spend(campaign.tr, "2026-05-11", 40, { areaId: area.a }),
      spend(campaign.tr, "2026-09-20", 100, { areaId: area.a }),
      spend(campaign.tr, "2026-11-21", 80, { areaId: area.a }),
      // The young campaign: first spend 30 Jun 2026 (150 days old).
      spend(campaign.genc, "2026-06-30", 30),
      spend(campaign.genc, "2026-09-25", 100),
      spend(campaign.genc, "2026-11-22", 60),
      // The private product's campaign, and one that did not spend in November (no row).
      spend(campaign.gizli, "2026-11-23", 70, { sourceId: source.appleSecret, projectId: project.secret }),
      spend(campaign.eski, "2026-05-01", 300),
      // Company B: never in company A's view.
      spend(campaign.other, "2025-11-01", 500, { companyId: company.b, sourceId: source.appleB, projectId: project.other }),
      spend(campaign.other, "2026-11-20", 500, { companyId: company.b, sourceId: source.appleB, projectId: project.other }),
    ]);
    await db.insert(businessCohortReturns).values([
      // Körfez: its oldest cohort reached every age (own multipliers: m(365) = 180 ÷ 90 = 2,00); its 60-day value 1,50.
      ...cohorts(campaign.korfez, "2025-11-01", { 60: 90, 120: 117, 180: 135, 270: 153, 365: 180 }),
      ...cohorts(campaign.korfez, "2026-09-15", { 60: 300 }),
      // Türkiye: its cohorts reached 120 days only (a 180-day row is missing); its 60-day value 0,92.
      ...cohorts(campaign.tr, "2026-05-11", { 60: 36, 120: 44 }),
      ...cohorts(campaign.tr, "2026-09-20", { 60: 92 }),
      // The young campaign: measured to 120 days, 60-day value 0,80.
      ...cohorts(campaign.genc, "2026-06-30", { 60: 27, 120: 33 }),
      ...cohorts(campaign.genc, "2026-09-25", { 60: 80 }),
      // The product's every install (scope all): m(180) = 1,50, m(270) = 1,80, m(365) = 2,10.
      ...cohorts(null, "2025-11-12", { 60: 1000, 120: 1300, 180: 1500, 270: 1800, 365: 2100 }),
      // Company B: its campaign's year of cohorts and its product's, which never reach company A.
      ...cohorts(campaign.other, "2025-11-01", { 60: 100, 365: 900 }, { companyId: company.b, sourceId: source.adaptyB, projectId: project.other }),
      ...cohorts(null, "2025-11-12", { 60: 100, 365: 900 }, { companyId: company.b, sourceId: source.adaptyB, projectId: project.other }),
    ]);
  }, 120_000);

  afterAll(async () => {
    await (db as any)?.$client?.end?.();
    await tempDb?.cleanup();
  });

  it("measures what cohorts reached and forecasts 12 months with the campaign's own multipliers, else the product's", async () => {
    const view = await viewAs(actors.owner);
    expect(view).toMatchObject({ month: "2026-11", asOfDay: "2026-11-27", basis: "net", rules: { minHistoryDays: 180, verdictDays: 60, profitableMin: "1.0000", borderlineMin: "0.8000" } });
    // Order: the month's spend (Türkiye 80 $, Gizli 70 $, Yeni 60 $, Körfez 50 $); the campaign without November spend is out.
    expect(view.rows.map((row) => row.campaignId)).toEqual([campaign.tr, campaign.gizli, campaign.genc, campaign.korfez]);

    const korfez = rowOf(view, campaign.korfez);
    expect(points(korfez)).toEqual([
      [60, "1.5000", true, null], [120, "1.1700", true, null], [180, "1.3500", true, null], [270, "1.5300", true, null], [365, "1.8000", true, null],
    ]);
    // 1,50 × 2,00: the current 60-day ratio read forward with the campaign's own year (not the product's 2,10).
    expect(korfez).toMatchObject({
      verdict60: "profitable", expected12: { ratio: "3.0000", verdict: "profitable", multiplier: "campaign" }, reasonNoForecast: null,
      projectId: project.a, channel: "apple_ads", areaId: area.a, brandSearch: false, monthSpendCents: usd(50), historyDays: 391,
    });

    const tr = rowOf(view, campaign.tr);
    expect(points(tr)).toEqual([
      [60, "0.9200", true, null], [120, "1.1000", true, null],
      [180, "1.3800", false, "product"], [270, "1.6560", false, "product"], [365, "1.9320", false, "product"],
    ]);
    expect(tr).toMatchObject({ verdict60: "borderline", expected12: { ratio: "1.9320", verdict: "profitable", multiplier: "product" }, brandSearch: true, historyDays: 200 });

    // Younger than 180 days: measured points stay, no forecast.
    const genc = rowOf(view, campaign.genc);
    expect(points(genc)).toEqual([[60, "0.8000", true, null], [120, "1.1000", true, null], [180, null, false, null], [270, null, false, null], [365, null, false, null]]);
    expect(genc).toMatchObject({ expected12: null, reasonNoForecast: "history_too_short", historyDays: 150 });
    expect(rowOf(view, campaign.gizli)).toMatchObject({ verdict60: "early", expected12: null, reasonNoForecast: "history_too_short", historyDays: 4 });

    expect(view.products).toEqual([
      { projectId: project.secret, name: "Gizli örnek ürün" },
      { projectId: project.a, name: "Örnek uygulama A" },
    ]);
    for (const row of view.rows) expect(row.monthSpendCents).toMatch(CENTS);
  });

  it("filters by product and area, and reads another month's campaigns", async () => {
    expect((await viewAs(actors.owner, `?projectId=${project.a}`)).rows.map((row) => row.campaignId)).toEqual([campaign.tr, campaign.genc, campaign.korfez]);
    expect((await viewAs(actors.owner, `?areaId=${area.a}`)).rows.map((row) => row.campaignId)).toEqual([campaign.tr, campaign.korfez]);
    const may = await viewAs(actors.owner, "?month=2026-05");
    expect(may.rows.map((row) => row.campaignId)).toEqual([campaign.eski, campaign.tr]);
    expect(rowOf(may, campaign.eski)).toMatchObject({ monthSpendCents: usd(300), reasonNoForecast: "no_ratio60", expected12: null });
  });

  it("answers each reader of the §5.2 matrix, keeps finance off for non-owners and checks the query", async () => {
    for (const actor of [actors.owner, actors.localBoard, actors.decider, actors.reader]) {
      expect(rowOf(await viewAs(actor), campaign.korfez).expected12?.ratio).toBe("3.0000");
    }
    for (const actor of [actors.member, actors.viewer, actors.otherAgent, actors.readerScoped]) {
      const res = await request(app(actor)).get(path());
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.code).toBe("business_finance_forbidden");
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      for (const actor of [actors.decider, actors.reader]) {
        const res = await request(app(actor)).get(path());
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("business_finance_disabled");
      }
      expect((await viewAs(actors.owner)).rows).toHaveLength(4);
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    expect((await request(app(actors.owner)).get("/api/companies/not-a-uuid/business-finance/returns/long-term")).status).toBe(404);
    for (const query of ["?month=2026-13", "?projectId=abc", "?areaId=abc", "?month=2026-11&month=2026-10"]) {
      const res = await request(app(actors.owner)).get(`${path()}${query}`);
      expect(res.status, query).toBe(400);
      expect(res.body.code).toBe("invalid_query");
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("keeps the company boundary and writes nothing", async () => {
    const before = await db.select().from(activityLog);
    for (const actor of [actors.ownerB, actors.agentB]) {
      expect((await request(app(actor)).get(path())).status).toBe(403);
    }
    const viewA = await viewAs(actors.owner);
    expect(viewA.rows.map((row) => row.campaignId)).not.toContain(campaign.other);
    // Company B's product cohorts never stand in for company A's product (its m(365) would be 9,00).
    expect(rowOf(viewA, campaign.tr).expected12?.ratio).toBe("1.9320");
    const viewB = await viewAs(actors.ownerB, "", company.b);
    expect(viewB.rows.map((row) => row.campaignId)).toEqual([campaign.other]);
    expect(viewB.products).toEqual([{ projectId: project.other, name: "Başka uygulama" }]);
    // Decision 2 of the phase-3 integration: each company sees its own Adapty source's long-term read state (its long-age
    // rows were read at NOW), never another company's; `?projectId=` keeps the product's source only.
    expect(viewA.reads).toEqual([{ sourceId: source.adaptyA, projectId: project.a, state: "ok", code: null, failedAt: null, readAt: NOW.toISOString() }]);
    expect(viewB.reads).toEqual([{ sourceId: source.adaptyB, projectId: project.other, state: "ok", code: null, failedAt: null, readAt: NOW.toISOString() }]);
    expect((await viewAs(actors.owner, `?projectId=${project.secret}`)).reads).toEqual([]);
    expect((await db.select().from(activityLog)).length).toBe(before.length);
  });

  it("hides a private product's name from viewers who are not owners (decision 6)", async () => {
    for (const actor of [actors.decider, actors.reader]) {
      const view = await viewAs(actor);
      expect(view.products).toEqual([{ projectId: project.secret, name: null }, { projectId: project.a, name: "Örnek uygulama A" }]);
      expect(rowOf(view, campaign.gizli).projectId).toBe(project.secret);
      expect(JSON.stringify(view)).not.toContain("Gizli örnek ürün");
    }
  });
});
