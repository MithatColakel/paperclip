import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  businessAdKeywordDays,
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
  costEvents,
  createDb,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  BUSINESS_EMPTY_VALUE,
  BUSINESS_LEDGER_CATEGORIES,
  addCents,
  formatMoneyCents,
  formatPercent,
  formatRatio,
  multiplyCentsByRate,
  usdToCents,
  type BusinessBudgetsView,
  type BusinessLedgerCategory,
  type BusinessReturnDetail,
  type BusinessReturnsView,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceReturnRoutes } from "../routes/business-finance-returns.js";
import { departmentService } from "../services/departments/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 2): Getiri, `GET /returns` and `GET /returns/campaigns/:campaignId` (doc/business-finance.md §6.4,
 * §4.4–§4.7, §4.9, §5.2). The sample month of §12.5 is built from database rows (ledger, cohorts, measures, a Paperclip
 * campaign with screens, tasks and cost events, stop cards): payback days 23 / 26 / 7, verdicts 3 Kârlı · 1 Sınırda ·
 * 1 Zararda · 3 Erken, the total ratio 1,29 $ (ads only 0,62 $), the ads' 30-day return 1,05 $ and the weak funnel steps of
 * ABD (tap, download) and Türkiye (trial, paid). Every reader of the §5.2 matrix gets its answer, and the company
 * boundary holds. Fixtures use made-up names and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance returns tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

// 2026-11-28 12:00 in Istanbul: today is 28 Nov, the last complete day (asOfDay) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const NBSP = String.fromCharCode(0xa0);
const TR = { locale: "tr" as const };
const usd = (amount: number | string) => usdToCents(amount);
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;
const CENTS = /^-?\d+\.\d{7}$/;
const AGES = [7, 14, 21, 30, 45, 60];

/** The sample's ad campaigns with a matured history (doc §12.5): November spend, lifetime spend and 7…60-day ratios. */
const MATURED = {
  abd: { name: "ABD genel arama", nov: 1240, lifetime: 5200, curve: ["0.14", "0.25", "0.34", "0.42", "0.51", "0.58"] },
  korfezA: { name: "Körfez ülkeleri", nov: 1620, lifetime: 6100, curve: ["0.38", "0.71", "0.96", "1.22", "1.49", "1.71"] },
  uk: { name: "Birleşik Krallık", nov: 1310, lifetime: 4800, curve: ["0.35", "0.65", "0.90", "1.11", "1.32", "1.48"] },
  tr: { name: "Türkiye", nov: 940, lifetime: 3900, curve: ["0.26", "0.45", "0.61", "0.74", "0.85", "0.92"] },
  marka: { name: "Marka aramaları", nov: 380, lifetime: 1500, curve: ["1.10", "1.85", "2.45", "3.00", "3.50", "3.90"] },
} as const;
type MaturedKey = keyof typeof MATURED;

describeEmbeddedPostgres("finance returns (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, viewer: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), secret: randomUUID(), other: randomUUID() };
  const area = { a: randomUUID(), b: randomUUID(), creative: randomUUID(), store: randomUUID(), content: randomUUID(), other: randomUUID() };
  const source = { appleA: randomUUID(), appleB: randomUUID(), adaptyA: randomUUID(), adaptyB: randomUUID(), appleOther: randomUUID() };
  const campaign = {
    abd: randomUUID(), korfezA: randomUUID(), uk: randomUUID(), tr: randomUUID(), marka: randomUUID(), korfezB: randomUUID(),
    idle: randomUUID(), screenA: randomUUID(), screenB: randomUUID(), other: randomUUID(),
  };
  const item = { blackFriday: randomUUID(), summer: randomUUID() };
  const link = { abdOpen: randomUUID(), trStopped: randomUUID(), markaExpired: randomUUID() };

  const board = (userId: string, companyId: string, membershipRole: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole, status: "active" }],
    isInstanceAdmin: false,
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
    testApp.use("/api", businessFinanceReturnRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;
  async function returnsAs(actor: Actor, query = "", companyId = company.a): Promise<BusinessReturnsView> {
    const res = await request(app(actor)).get(`${base(companyId)}/returns${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessReturnsView;
  }
  async function detailAs(actor: Actor, campaignId: string, query = ""): Promise<BusinessReturnDetail> {
    const res = await request(app(actor)).get(`${base()}/returns/campaigns/${campaignId}${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessReturnDetail;
  }
  const rowOf = (view: BusinessReturnsView, id: string) => {
    const row = view.rows.find((entry) => entry.id === id);
    if (!row) throw new Error(`row ${id} missing from the view`);
    return row;
  };
  async function setEnabled(on: boolean) {
    await db.update(businessFinanceSettings).set({ enabledAt: on ? NOW : null }).where(eq(businessFinanceSettings.companyId, company.a));
  }

  let dedupe = 0;
  function ledger(fields: {
    companyId?: string; day: string; category: BusinessLedgerCategory; usdCents: string; areaId?: string | null; projectId?: string | null;
    campaignId?: string | null; roadmapItemId?: string | null; sourceId?: string | null; country?: string | null;
    subscriptionKind?: "new" | "renewal"; acquisition?: "ad" | "organic"; voided?: boolean;
  }) {
    dedupe += 1;
    return {
      companyId: fields.companyId ?? company.a,
      day: fields.day,
      direction: BUSINESS_LEDGER_CATEGORIES[fields.category].direction,
      category: fields.category,
      entryKind: fields.sourceId ? "source" : "manual",
      areaId: fields.areaId ?? null,
      projectId: fields.projectId ?? null,
      businessCampaignId: fields.campaignId ?? null,
      roadmapItemId: fields.roadmapItemId ?? null,
      sourceId: fields.sourceId ?? null,
      country: fields.country ?? null,
      subscriptionKind: fields.subscriptionKind ?? null,
      acquisition: fields.acquisition ?? null,
      amountCents: fields.usdCents,
      currency: "USD",
      fxRate: "1",
      usdCents: fields.usdCents,
      dedupeKey: `test:l:${dedupe}`,
      writerKind: fields.sourceId ? "device" : "user",
      ...(fields.voided ? { voidedAt: NOW, voidedByUserId: users.owner, voidReason: "Yanlış satır" } : {}),
    };
  }
  function measure(fields: {
    companyId?: string; day: string; metric: string; value: number | string; projectId?: string | null; campaignId?: string | null;
    country?: string | null; acquisition?: "ad" | "organic" | null; sourceId?: string | null;
  }) {
    dedupe += 1;
    return {
      companyId: fields.companyId ?? company.a,
      day: fields.day,
      metric: fields.metric,
      unit: fields.metric.startsWith("screen_revenue") ? "usd_cents" : "count",
      value: String(fields.value),
      projectId: fields.projectId ?? null,
      businessCampaignId: fields.campaignId ?? null,
      country: fields.country ?? null,
      acquisition: fields.acquisition ?? null,
      sourceId: fields.sourceId ?? null,
      dedupeKey: `test:m:${dedupe}`,
    };
  }
  function cohort(fields: { companyId?: string; campaignId: string; installDay: string; ageDays: number; netCents: string; projectId: string; sourceId: string }) {
    dedupe += 1;
    return {
      companyId: fields.companyId ?? company.a,
      sourceId: fields.sourceId,
      projectId: fields.projectId,
      scope: "campaign",
      businessCampaignId: fields.campaignId,
      installDay: fields.installDay,
      ageDays: fields.ageDays,
      grossCents: addCents(fields.netCents, fields.netCents),
      proceedsCents: fields.netCents,
      netCents: fields.netCents,
      measuredAt: NOW,
      dedupeKey: `test:c:${dedupe}`,
    };
  }
  async function card(companyId: string, title: string, status: string) {
    const [issue] = await db.insert(issues).values({ companyId, title, status: "todo" }).returning({ id: issues.id });
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({ companyId, issueId: issue!.id, kind: "request_confirmation", status, payload: { version: 1, prompt: title } })
      .returning({ id: issueThreadInteractions.id });
    return { issueId: issue!.id, interactionId: interaction!.id };
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-returns-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `R${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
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
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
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
    const src = (id: string, companyId: string, key: string, service: "apple_ads" | "adapty", projectId: string, name: string, lastSuccessAt = NOW) => ({
      id, companyId, key, name, mode: service === "adapty" ? "server_pull" : "device_push", service, projectId,
      connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt,
    });
    await db.insert(businessDataSources).values([
      src(source.appleA, company.a, "apple-ads-a", "apple_ads", project.a, "Apple Ads · Örnek uygulama A"),
      // Area B's device has been quiet for three days: "Gecikti" (36 hours, §7.2).
      src(source.appleB, company.a, "apple-ads-b", "apple_ads", project.b, "Apple Ads · Örnek uygulama B", new Date("2026-11-25T05:00:00Z")),
      src(source.adaptyA, company.a, "adapty-a", "adapty", project.a, "Adapty · Örnek uygulama A"),
      src(source.adaptyB, company.a, "adapty-b", "adapty", project.b, "Adapty · Örnek uygulama B"),
      src(source.appleOther, company.b, "apple-ads-baska", "apple_ads", project.other, "Apple Ads · Başka uygulama"),
    ]);
    const liveArea = (id: string, key: string, name: string, channel: string, projectId: string | null, returnMeasure: string, companyId = company.a) => ({
      id, companyId, key, name, channel, projectId, returnMeasure, status: "active",
    });
    await db.insert(businessAreas).values([
      liveArea(area.a, "apple-ads-a", "Apple Ads · Örnek uygulama A", "apple_ads", project.a, "campaign"),
      liveArea(area.b, "apple-ads-b", "Apple Ads · Örnek uygulama B", "apple_ads", project.b, "campaign"),
      liveArea(area.creative, "kreatif-uretim", "Kreatif üretim", "creative", null, "not_measured"),
      liveArea(area.store, "magaza-sayfasi", "Mağaza sayfası testi", "store_page", project.a, "total_method"),
      liveArea(area.content, "icerik", "İçerik ve influencer", "content", null, "total_method"),
      liveArea(area.other, "apple-ads-baska", "Başka şirketin alanı", "apple_ads", project.other, "campaign", company.b),
    ]);
    await db.insert(roadmapItems).values([
      { id: item.blackFriday, companyId: company.a, kind: "campaign", title: "Black Friday 2026", status: "active", startDate: "2026-11-24", targetDate: "2026-11-30" },
      { id: item.summer, companyId: company.a, kind: "campaign", title: "Yaz kampanyası", status: "done", startDate: "2026-06-01", targetDate: "2026-06-30" },
    ]);
    const ad = (id: string, sourceId: string, externalId: string, name: string, projectId: string, areaId: string, extra: Record<string, unknown> = {}) => ({
      id, companyId: company.a, sourceId, externalId, name, channel: "apple_ads", projectId, areaId,
      firstSeenDay: "2026-06-01", lastSeenDay: "2026-11-27", ...extra,
    });
    const screen = (id: string, sourceId: string, externalId: string, projectId: string) => ({
      id, companyId: company.a, sourceId, kind: "adapty_screen", screenFilter: "placement_id", externalId, name: "Black Friday ekranı",
      channel: "adapty", projectId, roadmapItemId: item.blackFriday,
    });
    await db.insert(businessCampaigns).values([
      ad(campaign.abd, source.appleA, "1500000001", MATURED.abd.name, project.a, area.a),
      ad(campaign.korfezA, source.appleA, "1500000002", MATURED.korfezA.name, project.a, area.a),
      ad(campaign.tr, source.appleA, "1500000003", MATURED.tr.name, project.a, area.a),
      ad(campaign.marka, source.appleA, "1500000004", MATURED.marka.name, project.a, area.a, { brandSearch: true }),
      ad(campaign.idle, source.appleA, "1500000005", "Eski kampanya", project.a, area.a),
      // The UK campaign is linked to Black Friday: its detail shows that campaign's money (§4.9).
      ad(campaign.uk, source.appleB, "1500000011", MATURED.uk.name, project.b, area.b, { roadmapItemId: item.blackFriday }),
      ad(campaign.korfezB, source.appleB, "1500000012", "Körfez ülkeleri", project.b, area.b, { firstSeenDay: "2026-11-19" }),
      screen(campaign.screenA, source.adaptyA, "bf-placement-a", project.a),
      screen(campaign.screenB, source.adaptyB, "bf-placement-b", project.b),
      { ...ad(campaign.other, source.appleOther, "1500000099", "Başka kampanya", project.other, area.other), companyId: company.b },
    ]);

    // Ledger: each matured campaign spent its November amount on 15 Sep (at least 60 days old), the rest of its lifetime
    // spend on 1 Jun (before the 120-day lookback, its first day) and its November amount on one day of 21–23 Nov.
    const sourceOf = (key: MaturedKey) => (key === "uk" ? source.appleB : source.appleA);
    const projectOf = (key: MaturedKey) => (key === "uk" ? project.b : project.a);
    const areaOf = (key: MaturedKey) => (key === "uk" ? area.b : area.a);
    const novemberDay: Record<MaturedKey, number> = { abd: 21, korfezA: 22, uk: 21, tr: 23, marka: 22 };
    const novemberCountry: Record<MaturedKey, string | null> = { abd: "US", korfezA: null, uk: "GB", tr: "TR", marka: null };
    const rows: Array<ReturnType<typeof ledger>> = [];
    for (const key of Object.keys(MATURED) as MaturedKey[]) {
      const entry = MATURED[key];
      const base = { category: "ad_spend" as const, campaignId: campaign[key], sourceId: sourceOf(key), projectId: projectOf(key), areaId: areaOf(key) };
      rows.push(ledger({ ...base, day: "2026-06-01", usdCents: usd(entry.lifetime - 2 * entry.nov) }));
      rows.push(ledger({ ...base, day: "2026-09-15", usdCents: usd(entry.nov) }));
      if (key === "korfezA") {
        for (const [country, amount] of [["AE", 760], ["KW", 420], ["SA", 440]] as const) {
          rows.push(ledger({ ...base, day: nov(novemberDay[key]), usdCents: usd(amount), country }));
        }
      } else {
        rows.push(ledger({ ...base, day: nov(novemberDay[key]), usdCents: usd(entry.nov), country: novemberCountry[key] }));
      }
    }
    const korfezB = { category: "ad_spend" as const, campaignId: campaign.korfezB, sourceId: source.appleB, projectId: project.b, areaId: area.b };
    rows.push(ledger({ ...korfezB, day: nov(19), usdCents: usd(500), country: "AE" }), ledger({ ...korfezB, day: nov(27), usdCents: usd(430), country: "SA" }));
    rows.push(ledger({ category: "ad_spend", campaignId: campaign.idle, sourceId: source.appleA, projectId: project.a, areaId: area.a, day: "2026-05-01", usdCents: usd(300) }));
    // Rows that never count: voided, after asOfDay.
    rows.push(ledger({ category: "ad_spend", campaignId: campaign.abd, sourceId: source.appleA, projectId: project.a, areaId: area.a, day: nov(20), usdCents: usd(999), voided: true }));
    rows.push(ledger({ category: "ad_spend", campaignId: campaign.abd, sourceId: source.appleA, projectId: project.a, areaId: area.a, day: nov(28), usdCents: usd(999) }));
    // Kreatif üretim 610 $ (A 380, B 230, of which 70 $ is Black Friday's video), the store-page test 120 $ from 10 Nov.
    rows.push(ledger({ category: "creative", areaId: area.creative, projectId: project.a, day: nov(5), usdCents: usd(380) }));
    rows.push(ledger({ category: "creative", areaId: area.creative, projectId: project.b, day: nov(24), usdCents: usd(70), roadmapItemId: item.blackFriday }));
    rows.push(ledger({ category: "creative", areaId: area.creative, projectId: project.b, day: nov(10), usdCents: usd(160) }));
    rows.push(ledger({ category: "store_page", areaId: area.store, projectId: project.a, day: nov(10), usdCents: usd(120) }));
    rows.push(ledger({ category: "creative", areaId: area.creative, projectId: project.a, day: "2026-06-10", usdCents: usd(50), roadmapItemId: item.summer }));
    // A private product's server bill: it names the product in the month without changing any return figure.
    rows.push(ledger({ category: "servers", projectId: project.secret, day: nov(3), usdCents: usd(100) }));
    // Subscription income per product × kind × acquisition (new 9.240 $: ads 3.980 $, without ads 5.260 $).
    const groups = [
      { projectId: project.a, sourceId: source.adaptyA, kind: "new", acquisition: "ad", paid: 3890, tax: -280, refunds: -80, commission: -640 },
      { projectId: project.a, sourceId: source.adaptyA, kind: "new", acquisition: "organic", paid: 4790, tax: -340, refunds: -110, commission: -780 },
      { projectId: project.b, sourceId: source.adaptyB, kind: "new", acquisition: "ad", paid: 1460, tax: -110, refunds: -30, commission: -230 },
      { projectId: project.b, sourceId: source.adaptyB, kind: "new", acquisition: "organic", paid: 2290, tax: -160, refunds: -50, commission: -380 },
      { projectId: project.a, sourceId: source.adaptyA, kind: "renewal", acquisition: "organic", paid: 14380, tax: -1020, refunds: -320, commission: -2350 },
    ] as const;
    groups.forEach((group, index) => {
      const common = { day: nov(10 + index), projectId: group.projectId, sourceId: group.sourceId, subscriptionKind: group.kind, acquisition: group.acquisition };
      rows.push(ledger({ ...common, category: "customers_paid", usdCents: usd(group.paid) }));
      rows.push(ledger({ ...common, category: "store_tax", usdCents: usd(group.tax) }));
      rows.push(ledger({ ...common, category: "refunds", usdCents: usd(group.refunds) }));
      rows.push(ledger({ ...common, category: "store_commission", usdCents: usd(group.commission) }));
    });
    // Company B: its own campaign, which never shows in company A.
    rows.push(ledger({ companyId: company.b, category: "ad_spend", campaignId: campaign.other, sourceId: source.appleOther, projectId: project.other, areaId: area.other, day: nov(20), usdCents: usd(700) }));
    await db.insert(businessLedgerEntries).values(rows);

    // Cohorts: the 15 Sep install day at every age of each matured campaign, and Körfez B's first week (0,19 $).
    const cohorts: Array<ReturnType<typeof cohort>> = [];
    for (const key of Object.keys(MATURED) as MaturedKey[]) {
      const entry = MATURED[key];
      AGES.forEach((ageDays, index) => {
        cohorts.push(cohort({
          campaignId: campaign[key], installDay: "2026-09-15", ageDays, netCents: multiplyCentsByRate(usd(entry.nov), entry.curve[index]!),
          projectId: projectOf(key), sourceId: key === "uk" ? source.adaptyB : source.adaptyA,
        }));
      });
    }
    cohorts.push(cohort({ campaignId: campaign.korfezB, installDay: nov(19), ageDays: 7, netCents: usd(95), projectId: project.b, sourceId: source.adaptyB }));
    cohorts.push(cohort({ companyId: company.b, campaignId: campaign.other, installDay: "2026-09-15", ageDays: 30, netCents: usd(5000), projectId: project.other, sourceId: source.appleOther }));
    await db.insert(businessCohortReturns).values(cohorts);

    // Measures: the funnel of November (§4.7) and the new paid subscribers by acquisition (§4.6).
    const measures: Array<ReturnType<typeof measure>> = [];
    const funnel = (campaignId: string, device: string, adapty: string, projectId: string, day: number, steps: { taps: number; tapInstalls?: number; installs: number; trials: number; paid: number }, country: string | null = null) => {
      const common = { campaignId, projectId, day: nov(day) };
      measures.push(measure({ ...common, metric: "ad_taps", value: steps.taps, sourceId: device, country }));
      measures.push(measure({ ...common, metric: "ad_installs", value: steps.installs, sourceId: device, country }));
      if (steps.tapInstalls !== undefined) measures.push(measure({ ...common, metric: "ad_tap_installs", value: steps.tapInstalls, sourceId: device, country }));
      measures.push(measure({ ...common, metric: "trials_started_by_install", value: steps.trials, sourceId: adapty }));
      measures.push(measure({ ...common, metric: "new_paid_by_install", value: steps.paid, sourceId: adapty }));
    };
    // Device A sends Apple's tap installs (the download step uses them); device B sends only total installs.
    funnel(campaign.abd, source.appleA, source.adaptyA, project.a, 21, { taps: 590, tapInstalls: 270, installs: 300, trials: 150, paid: 37 }, "US");
    funnel(campaign.tr, source.appleA, source.adaptyA, project.a, 23, { taps: 3130, tapInstalls: 1720, installs: 1800, trials: 640, paid: 88 }, "TR");
    funnel(campaign.marka, source.appleA, source.adaptyA, project.a, 22, { taps: 540, tapInstalls: 410, installs: 420, trials: 230, paid: 61 });
    funnel(campaign.uk, source.appleB, source.adaptyB, project.b, 21, { taps: 1190, installs: 700, trials: 380, paid: 97 }, "GB");
    funnel(campaign.korfezB, source.appleB, source.adaptyB, project.b, 20, { taps: 1240, installs: 690, trials: 330, paid: 21 });
    // Körfez A by country (Adapty's paid subscribers too, so its country table shows them): 2.310 taps → 142 paid.
    for (const [country, taps, tapInstalls, paid] of [["AE", 1200, 680, 71], ["KW", 560, 300, 38], ["SA", 550, 310, 33]] as const) {
      const common = { campaignId: campaign.korfezA, projectId: project.a, day: nov(22), country };
      measures.push(measure({ ...common, metric: "ad_taps", value: taps, sourceId: source.appleA }));
      measures.push(measure({ ...common, metric: "ad_tap_installs", value: tapInstalls, sourceId: source.appleA }));
      measures.push(measure({ ...common, metric: "new_paid_by_install", value: paid, sourceId: source.adaptyA }));
    }
    measures.push(measure({ campaignId: campaign.korfezA, projectId: project.a, day: nov(22), metric: "trials_started_by_install", value: 610, sourceId: source.adaptyA }));
    for (const [day, projectId, acquisition, value] of [
      [5, project.a, "ad", 200], [20, project.a, "ad", 128], [6, project.a, "organic", 402], [7, project.b, "ad", 118], [8, project.b, "organic", 192], [28, project.a, "ad", 50],
    ] as const) {
      measures.push(measure({ day: nov(day), metric: "new_paid_subscribers", value, projectId, acquisition, sourceId: projectId === project.a ? source.adaptyA : source.adaptyB }));
    }
    // Black Friday's screens: 610 + 1.180 + 840 + 630 = 3.260 $ on 24–27 Nov.
    for (const [screenId, sourceId, projectId, day, cents] of [
      [campaign.screenA, source.adaptyA, project.a, 24, 61000], [campaign.screenA, source.adaptyA, project.a, 25, 118000],
      [campaign.screenB, source.adaptyB, project.b, 26, 84000], [campaign.screenB, source.adaptyB, project.b, 27, 63000],
    ] as const) {
      measures.push(measure({ day: nov(day), metric: "screen_revenue_net", value: `${cents}.0000000`, campaignId: screenId, projectId, sourceId }));
    }
    measures.push(measure({ companyId: company.b, day: nov(20), metric: "new_paid_by_install", value: 9, campaignId: campaign.other, projectId: project.other, sourceId: source.appleOther }));
    await db.insert(businessMeasures).values(measures);

    // Black Friday: a 600 $ budget with its own target, two tasks whose agent runs cost 160 $ + 180 $ (§4.9).
    await db.insert(businessBudgets).values({
      companyId: company.a, roadmapItemId: item.blackFriday, amountCents: usd(600), status: "approved", targetRatio: "3.0000",
      decidedByUserId: users.owner, decidedAt: new Date("2026-11-18T09:00:00Z"),
    });
    const created = new Date("2026-11-15T09:00:00Z");
    const [task1, task2, unrelated] = await db
      .insert(issues)
      .values([
        { companyId: company.a, title: "Black Friday videosu", status: "done", createdAt: created },
        { companyId: company.a, title: "Black Friday metni", status: "done", createdAt: created },
        { companyId: company.a, title: "Başka iş", status: "done", createdAt: created },
      ])
      .returning({ id: issues.id });
    await db.insert(roadmapItemIssues).values([
      { companyId: company.a, roadmapItemId: item.blackFriday, issueId: task1!.id, kind: "campaign" },
      { companyId: company.a, roadmapItemId: item.blackFriday, issueId: task2!.id, kind: "campaign" },
    ]);
    const cost = (issueId: string, cents: number, at: string) => ({
      companyId: company.a, agentId: agent.reader, issueId, provider: "test", model: "test-model", costCents: cents, occurredAt: new Date(at),
    });
    await db.insert(costEvents).values([
      cost(task1!.id, 16000, "2026-11-20T10:00:00Z"),
      cost(task2!.id, 18000, "2026-11-22T10:00:00Z"),
      cost(unrelated!.id, 99900, "2026-11-22T10:00:00Z"),
    ]);

    // Stop cards: ABD's is open (its row comes first), Türkiye's was answered "Durdur", Marka's expired unanswered.
    const open = await card(company.a, "ABD genel arama durdurulsun mu?", "pending");
    const stopped = await card(company.a, "Türkiye durdurulsun mu?", "accepted");
    const expired = await card(company.a, "Marka aramaları durdurulsun mu?", "expired");
    const stopLink = (id: string, campaignId: string, opened: { issueId: string; interactionId: string }, state: string) => ({
      id, companyId: company.a, kind: "campaign_stop", interactionId: opened.interactionId, issueId: opened.issueId, businessCampaignId: campaignId,
      state, openedByActorType: "user", openedById: users.decider, details: {}, ...(state === "open" ? {} : { outcomeAt: NOW }),
    });
    await db.insert(businessDecisionLinks).values([
      stopLink(link.abdOpen, campaign.abd, open, "open"),
      stopLink(link.trStopped, campaign.tr, stopped, "approved"),
      stopLink(link.markaExpired, campaign.marka, expired, "open"),
    ]);
  }, 180_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("builds the sample month from database rows: paybacks 23 / 26 / 7, verdicts 3 · 1 · 1 · 3, 1,05 $ in 30 days", async () => {
    const view = await returnsAs(actors.owner);
    expect(view).toMatchObject({
      month: "2026-11",
      asOfDay: "2026-11-27",
      basis: "net",
      rule: { verdictDays: 60, profitableMin: "1.0000", borderlineMin: "0.8000", earlyAgeDays: 30, earlySpendMinCents: usd(200) },
    });
    // Open decision first, ads by spend, then the Paperclip campaign and the row without ads.
    expect(view.rows.map((row) => row.id)).toEqual([
      campaign.abd, campaign.korfezA, campaign.uk, campaign.tr, campaign.korfezB, campaign.marka, item.blackFriday, area.store,
    ]);
    expect(view.summary).toEqual({
      adSpendCents: usd(6420),
      adCampaignCount: 6,
      adReturn30: "1.0541",
      lossSpendCents: usd(1240),
      verdictCounts: { profitable: 3, borderline: 1, losing: 1, early: 3 },
    });
    expect(formatRatio(view.summary.adReturn30, TR)).toBe(`1,05${NBSP}$`);

    expect(rowOf(view, campaign.abd)).toEqual({
      id: campaign.abd, kind: "ad_campaign", name: "ABD genel arama", projectIds: [project.a], areaId: area.a, channel: "apple_ads",
      monthSpendCents: usd(1240), paidSubscribers: 37, costPerSubscriberCents: "3351.3513514",
      // Owner 2026-12-04: the month's installs (Apple's total) and the CPI, 1.240 $ ÷ 300 = 4,13 $.
      monthInstalls: 300, costPerInstallCents: "413.3333333",
      ratios: { d7: "0.1400", d30: "0.4200", d60: "0.5800" }, estimated: false, payback: { day: null, exact: null },
      verdict: "losing", verdictFrom: null, verdictSample: null, brandSearch: false,
      decision: { linkId: link.abdOpen, interactionId: expect.any(String), state: "open", reopenAfter: null },
      ageDays: 180, lifetimeSpendCents: usd(5200),
    });
    expect(formatMoneyCents(rowOf(view, campaign.abd).costPerSubscriberCents, { ...TR, decimals: 2 })).toBe(`33,51${NBSP}$`);
    expect(rowOf(view, campaign.korfezA)).toMatchObject({ payback: { day: 23, exact: "22.38" }, verdict: "profitable", paidSubscribers: 142, ratios: { d60: "1.7100" } });
    expect(rowOf(view, campaign.uk)).toMatchObject({ payback: { day: 26, exact: "25.29" }, verdict: "profitable", projectIds: [project.b], areaId: area.b });
    expect(rowOf(view, campaign.marka)).toMatchObject({ payback: { day: 7, exact: "6.36" }, verdict: "profitable", brandSearch: true, decision: null });
    expect(rowOf(view, campaign.tr)).toMatchObject({ payback: { day: null }, verdict: "borderline", decision: { linkId: link.trStopped, state: "approved", answer: "stop" } });
    expect(rowOf(view, campaign.korfezB)).toMatchObject({
      verdict: "early", verdictFrom: "2027-01-18", ageDays: 9, monthSpendCents: usd(930), lifetimeSpendCents: usd(930),
      ratios: { d7: "0.1900", d30: null, d60: null }, paidSubscribers: 21,
    });
    // Black Friday: the numbers of its "Para" tab (cost 70 $ manual + 340 $ agent, revenue 3.260 $), early at 4 days.
    expect(rowOf(view, item.blackFriday)).toMatchObject({
      kind: "paperclip_campaign", name: "Black Friday 2026", projectIds: [project.a, project.b].sort(), areaId: null,
      monthSpendCents: usd(410), lifetimeSpendCents: usd(410), revenueCents: usd(3260), flatRatio: "7.9512",
      payback: { day: 1, exact: null }, verdict: "early", ageDays: 4, paidSubscribers: null, decision: null,
    });
    // The store-page test: product A's total ratio, estimated, early (18 days, 120 $).
    expect(rowOf(view, area.store)).toMatchObject({
      kind: "non_ad", name: "Mağaza sayfası testi", projectIds: [project.a], areaId: area.store, channel: "store_page",
      monthSpendCents: usd(120), flatRatio: "1.3782", estimated: true, verdict: "early", verdictFrom: "2027-01-09", ageDays: 18,
      ratios: { d7: null, d30: null, d60: null },
    });
    // Neither the idle campaign, the summer campaign, the empty content area nor company B has a row.
    for (const id of [campaign.idle, item.summer, area.content, campaign.other]) expect(view.rows.some((row) => row.id === id)).toBe(false);
  });

  it("gives the total picture: 1,29 $ in total, 0,62 $ for ads, per product, with the month still open", async () => {
    const view = await returnsAs(actors.owner);
    expect(view.totalPicture.all).toMatchObject({
      ad: { subscribers: 446, incomeCents: usd(3980) }, organic: { subscribers: 594, incomeCents: usd(5260) }, unknown: { subscribers: 0, incomeCents: usd(0) },
      newIncomeCents: usd(9240), marketingSpendCents: usd(7150), adSpendCents: usd(6420), ratio: "1.2923", adRatio: "0.6199",
      adSharePercent: "43", monthOpen: true,
    });
    expect([formatRatio(view.totalPicture.all!.ratio, TR), formatRatio(view.totalPicture.all!.adRatio, TR)]).toEqual([`1,29${NBSP}$`, `0,62${NBSP}$`]);
    expect(view.totalPicture[project.a]).toMatchObject({ ratio: "1.3782", adRatio: "0.6914", marketingSpendCents: usd(4680) });
    expect(view.totalPicture[project.b]).toMatchObject({ ratio: "1.1296", adRatio: "0.4866", marketingSpendCents: usd(2470) });
    expect(view.products).toEqual([
      { projectId: project.secret, name: "Gizli örnek ürün", rowCount: 0 },
      { projectId: project.a, name: "Örnek uygulama A", rowCount: 6 },
      { projectId: project.b, name: "Örnek uygulama B", rowCount: 3 },
    ]);
    expect(view.sources).toEqual([
      { sourceId: source.adaptyA, name: "Adapty · Örnek uygulama A", displayStatus: "connected", lastDataDay: "2026-11-27" },
      { sourceId: source.adaptyB, name: "Adapty · Örnek uygulama B", displayStatus: "connected", lastDataDay: "2026-11-27" },
      { sourceId: source.appleA, name: "Apple Ads · Örnek uygulama A", displayStatus: "connected", lastDataDay: "2026-11-27" },
      { sourceId: source.appleB, name: "Apple Ads · Örnek uygulama B", displayStatus: "late", lastDataDay: "2026-11-27" },
    ]);
  });

  it("filters the rows and the summary by product and by area", async () => {
    const productB = await returnsAs(actors.owner, `?projectId=${project.b}`);
    expect(productB.rows.map((row) => row.id)).toEqual([campaign.uk, campaign.korfezB, item.blackFriday]);
    expect(productB.summary).toEqual({
      adSpendCents: usd(2240), adCampaignCount: 2, adReturn30: "1.1100", lossSpendCents: usd(0),
      verdictCounts: { profitable: 1, borderline: 0, losing: 0, early: 2 },
    });
    expect(productB.products.map((product) => product.rowCount)).toEqual([0, 6, 3]);
    expect(productB.sources.map((entry) => entry.sourceId)).toEqual([source.adaptyB, source.appleB]);

    const areaA = await returnsAs(actors.owner, `?areaId=${area.a}`);
    expect(areaA.rows.map((row) => row.id)).toEqual([campaign.abd, campaign.korfezA, campaign.tr, campaign.marka]);
    expect(areaA.summary).toMatchObject({ adSpendCents: usd(4180), adCampaignCount: 4, adReturn30: "1.0366", lossSpendCents: usd(1240) });
    expect(areaA.products.map((product) => product.rowCount)).toEqual([0, 4, 0]);
  });

  it("opens one ad campaign: its curve, the weak funnel steps of ABD and Türkiye, and Körfez B's pending paid step", async () => {
    const abd = await detailAs(actors.owner, campaign.abd);
    expect(abd).toMatchObject({ month: "2026-11", asOfDay: "2026-11-27", incomplete: false, payback: { day: null, exact: null }, money: null });
    expect(abd.row).toMatchObject({ id: campaign.abd, verdict: "losing", decision: { linkId: link.abdOpen, state: "open" } });
    // Each age counts the 15 Sep install day only: 21 Nov is too young for 7 days, 1 Jun is before the look-back.
    expect(abd.curve).toEqual(AGES.map((ageDays, index) => ({
      ageDays, ratio: `${MATURED.abd.curve[index]}00`, basisSpendCents: usd(1240), installFromDay: "2026-09-15", installThroughDay: "2026-09-15",
      dayCount: 1, installs: null, paidSubscribers: null,
    })));
    expect(abd.funnel.map((step) => [step.step, step.count, step.weak, step.pending])).toEqual([
      ["tap", 590, true, false], ["download", 270, true, false], ["trial", 150, false, false], ["paid", 37, false, false],
    ]);
    expect(abd.funnel.map((step) => [formatMoneyCents(step.costCents, { ...TR, decimals: 2 }), formatPercent(step.ratePercent, TR)])).toEqual([
      [`2,10${NBSP}$`, BUSINESS_EMPTY_VALUE], [`4,59${NBSP}$`, "%46"], [`8,27${NBSP}$`, "%56"], [`33,51${NBSP}$`, "%25"],
    ]);
    expect(abd.links).toEqual({ areaId: area.a, roadmapItemId: null });
    expect(abd.freshness).toEqual({ lastDataDay: "2026-11-27", late: false });
    expect(abd.countries).toEqual([{ country: "US", spendCents: usd(1240), taps: 590, installs: 270, paidSubscribers: null, ratio60: null, verdict: null }]);

    const turkiye = await detailAs(actors.owner, campaign.tr);
    expect(turkiye.funnel.filter((step) => step.weak).map((step) => step.step)).toEqual(["trial", "paid"]);
    expect(formatPercent(turkiye.funnel[3]!.ratePercent, TR)).toBe("%14");
    for (const id of [campaign.korfezA, campaign.uk, campaign.marka, campaign.korfezB]) {
      expect((await detailAs(actors.owner, id)).funnel.some((step) => step.weak), id).toBe(false);
    }
    const korfezB = await detailAs(actors.owner, campaign.korfezB);
    expect(korfezB.funnel[1]).toMatchObject({ step: "download", count: 690 });
    expect(korfezB.funnel[3]).toEqual({ step: "paid", count: 21, ratePercent: null, costCents: null, weak: false, pending: true });
    expect(korfezB.curve[0]).toEqual({
      ageDays: 7, ratio: "0.1900", basisSpendCents: usd(500), installFromDay: "2026-11-19", installThroughDay: "2026-11-19",
      dayCount: 1, installs: null, paidSubscribers: null,
    });
  });

  it("gives the campaign panel its facts, the install days the curve counts, the window's days and a picked window", async () => {
    // Körfez B started on 19 Nov (its first day with spend), so its default window starts there, not 120 days back.
    const korfezB = await detailAs(actors.owner, campaign.korfezB);
    expect(korfezB.campaign).toEqual({
      externalId: "1500000012", channel: "apple_ads", providerStatus: null, countries: [],
      firstSeenDay: "2026-11-19", lastSeenDay: "2026-11-27", startDay: "2026-11-19",
    });
    expect(korfezB.window).toEqual({ fromDay: "2026-11-19", throughDay: "2026-11-27", picked: false });
    // Newest first: spend from the ledger, taps and installs from the device's measures.
    expect(korfezB.daily).toEqual([
      { day: "2026-11-27", spendCents: usd(430), taps: 0, installs: 0 },
      { day: "2026-11-20", spendCents: usd(0), taps: 1240, installs: 690 },
      { day: "2026-11-19", spendCents: usd(500), taps: 0, installs: 0 },
    ]);
    // ABD is older than the look-back: the default window is its last 120 days.
    const abd = await detailAs(actors.owner, campaign.abd);
    expect(abd.window).toEqual({ fromDay: "2026-07-31", throughDay: "2026-11-27", picked: false });
    expect(abd.campaign?.startDay).toBe("2026-06-01");
    expect(abd.daily?.map((day) => day.day)).toEqual(["2026-11-21", "2026-09-15"]);

    // A picked window: September only gives the 15 Sep cohort at every age.
    const september = await detailAs(actors.owner, campaign.abd, "?from=2026-09-01&to=2026-09-30");
    expect(september.window).toEqual({ fromDay: "2026-09-01", throughDay: "2026-09-30", picked: true });
    expect(september.curve.map((point) => [point.ageDays, point.ratio, point.installFromDay])).toEqual(
      AGES.map((ageDays, index) => [ageDays, `${MATURED.abd.curve[index]}00`, "2026-09-15"]),
    );
    expect(september.daily).toEqual([{ day: "2026-09-15", spendCents: usd(1240), taps: 0, installs: 0 }]);
    // June is outside the 120 days the default counts; picked, it counts, and its missing cohort flags the curve.
    const june = await detailAs(actors.owner, campaign.abd, "?from=2026-06-01&to=2026-06-30");
    expect(june.incomplete).toBe(true);
    expect(june.curve.every((point) => point.ratio === null && point.installFromDay === null)).toBe(true);
    expect(june.daily).toEqual([{ day: "2026-06-01", spendCents: usd(5200 - 2 * 1240), taps: 0, installs: 0 }]);
    // A window that ends after the last complete day stops there; the month of the funnel stays the page's.
    const late = await detailAs(actors.owner, campaign.korfezB, "?from=2026-11-01&to=2026-12-31");
    expect(late.window).toEqual({ fromDay: "2026-11-01", throughDay: "2026-11-27", picked: true });
    expect(late.month).toBe("2026-11");

    for (const query of ["?from=2026-09-01", "?to=2026-09-30", "?from=2026-09-30&to=2026-09-01", "?from=2025-01-01&to=2026-01-05", "?from=2026-13-01&to=2026-13-02"]) {
      const res = await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.abd}${query}`);
      expect(res.status, query).toBe(400);
      expect(res.body.code, query).toBe("invalid_query");
    }
  });

  it("lists the campaign's keywords over the window, by spend, and keeps the company boundary", async () => {
    const empty = await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.abd}/keywords`);
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.headers["cache-control"]).toBe("no-store");
    expect(empty.body).toEqual({
      campaignId: campaign.abd, window: { fromDay: "2026-10-29", throughDay: "2026-11-27" }, currencies: [], firstDay: null, lastDay: null, rows: [],
    });
    const keyword = (day: string, keywordId: string, text: string, spend: number, taps: number, installs: number, country: string | null = null) => ({
      companyId: company.a, sourceId: source.appleA, businessCampaignId: campaign.abd, day, country, adGroupExternalId: "ag-1", adGroupName: "Genel",
      keywordExternalId: keywordId, keyword: text, matchType: "EXACT", spendCents: usd(spend), currency: "USD", impressions: taps * 10, taps, installs,
      dedupeKey: `test:k:${day}:${keywordId}:${country ?? "-"}`,
    });
    await db.insert(businessAdKeywordDays).values([
      keyword(nov(20), "kw-vpn", "vpn", 300, 100, 40, "US"),
      keyword(nov(21), "kw-vpn", "vpn", 100, 50, 10, "GB"),
      keyword(nov(21), "kw-free", "free vpn", 100, 80, 0),
      keyword("2026-09-15", "kw-old", "old keyword", 999, 1, 1),
      { ...keyword(nov(21), "kw-other", "other company", 50, 5, 5), companyId: company.b, businessCampaignId: campaign.other, sourceId: source.appleOther, dedupeKey: "test:k:other" },
    ]);
    const res = await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.abd}/keywords?from=2026-11-01&to=2026-11-30`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ window: { fromDay: "2026-11-01", throughDay: "2026-11-27" }, currencies: ["USD"], firstDay: "2026-09-15", lastDay: "2026-11-21" });
    expect(res.body.rows).toEqual([
      {
        keywordId: "kw-vpn", keyword: "vpn", matchType: "EXACT", adGroupId: "ag-1", adGroupName: "Genel", spendCents: usd(400), impressions: 1500,
        taps: 150, installs: 50, costPerInstallCents: usd(8), conversionPercent: "33.3", spendSharePercent: "80.0", countries: ["GB", "US"],
      },
      {
        keywordId: "kw-free", keyword: "free vpn", matchType: "EXACT", adGroupId: "ag-1", adGroupName: "Genel", spendCents: usd(100), impressions: 800,
        taps: 80, installs: 0, costPerInstallCents: null, conversionPercent: "0.0", spendSharePercent: "20.0", countries: [],
      },
    ]);
    // An authorized agent reads them; another company's campaign, a screen row and a bad window are refused.
    expect((await request(app(actors.reader)).get(`${base()}/returns/campaigns/${campaign.abd}/keywords`)).status).toBe(200);
    expect((await request(app(actors.member)).get(`${base()}/returns/campaigns/${campaign.abd}/keywords`)).status).toBe(403);
    expect((await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.other}/keywords`)).status).toBe(404);
    expect((await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.screenA}/keywords`)).status).toBe(404);
    expect((await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.abd}/keywords?from=2026-11-01`)).status).toBe(400);
  });

  it("shows the country table where data allows, freshness and the linked Paperclip campaign's money", async () => {
    const korfezA = await detailAs(actors.owner, campaign.korfezA);
    expect(korfezA.countries).toEqual([
      { country: "AE", spendCents: usd(760), taps: 1200, installs: 680, paidSubscribers: 71, ratio60: null, verdict: null },
      { country: "SA", spendCents: usd(440), taps: 550, installs: 310, paidSubscribers: 33, ratio60: null, verdict: null },
      { country: "KW", spendCents: usd(420), taps: 560, installs: 300, paidSubscribers: 38, ratio60: null, verdict: null },
    ]);
    const uk = await detailAs(actors.owner, campaign.uk);
    expect(uk.links).toEqual({ areaId: area.b, roadmapItemId: item.blackFriday });
    // Area B's device is late, so the campaign's numbers are flagged.
    expect(uk.freshness).toEqual({ lastDataDay: "2026-11-27", late: true });
    expect(uk.countries).toEqual([{ country: "GB", spendCents: usd(1310), taps: 1190, installs: 700, paidSubscribers: null, ratio60: null, verdict: null }]);
    expect(uk.money).toMatchObject({
      roadmapItemId: item.blackFriday, title: "Black Friday 2026", startDate: "2026-11-24", targetRatio: "3.0000",
      totalCostCents: usd(410), budgetUsePercent: "68", budgetLeftCents: usd(190), revenueCents: usd(3260), ratio: "7.9512", paybackDay: 1,
      verdict: { verdict: "early", ageDays: 4 },
    });
  });

  it("answers each reader of the §5.2 matrix, keeps finance off for non-owners and checks every path id and query", async () => {
    for (const actor of [actors.owner, actors.localBoard, actors.decider, actors.reader]) {
      expect((await returnsAs(actor)).summary.verdictCounts).toEqual({ profitable: 3, borderline: 1, losing: 1, early: 3 });
      expect((await detailAs(actor, campaign.abd)).row.id).toBe(campaign.abd);
    }
    for (const actor of [actors.member, actors.viewer, actors.otherAgent, actors.readerScoped]) {
      for (const path of ["/returns", `/returns/campaigns/${campaign.abd}`]) {
        const res = await request(app(actor)).get(`${base()}${path}`);
        expect(res.status, JSON.stringify(res.body)).toBe(403);
        expect(res.body.code).toBe("business_finance_forbidden");
        expect(res.headers["cache-control"]).toBe("no-store");
      }
    }
    await setEnabled(false);
    try {
      for (const actor of [actors.decider, actors.reader]) {
        const res = await request(app(actor)).get(`${base()}/returns`);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("business_finance_disabled");
      }
      expect((await returnsAs(actors.owner)).rows).toHaveLength(8);
    } finally {
      await setEnabled(true);
    }
    expect((await request(app(actors.owner)).get(`/api/companies/not-a-uuid/business-finance/returns`)).status).toBe(404);
    for (const [path, status, code] of [
      ["/returns/campaigns/not-a-uuid", 404, "not_found"],
      [`/returns/campaigns/${randomUUID()}`, 404, "not_found"],
      [`/returns/campaigns/${campaign.screenA}`, 404, "not_found"],
      ["/returns?month=2026-13", 400, "invalid_query"],
      ["/returns?projectId=abc", 400, "invalid_query"],
      ["/returns?areaId=abc", 400, "invalid_query"],
      [`/returns/campaigns/${campaign.abd}?month=11-2026`, 400, "invalid_query"],
    ] as const) {
      const res = await request(app(actors.owner)).get(`${base()}${path}`);
      expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(status);
      expect(res.body.code).toBe(code);
    }
  });

  it("keeps the company boundary: other companies' callers are refused and their rows never show", async () => {
    for (const actor of [actors.ownerB, actors.agentB]) {
      expect((await request(app(actor)).get(`${base()}/returns`)).status).toBe(403);
      expect((await request(app(actor)).get(`${base()}/returns/campaigns/${campaign.abd}`)).status).toBe(403);
    }
    // Company B's campaign under company A's path is a campaign that does not exist.
    const foreign = await request(app(actors.owner)).get(`${base()}/returns/campaigns/${campaign.other}`);
    expect(foreign.status).toBe(404);
    const viewB = await returnsAs(actors.ownerB, "", company.b);
    expect(viewB.rows.map((row) => row.id)).toEqual([campaign.other]);
    expect(viewB.summary).toMatchObject({ adSpendCents: usd(700), adCampaignCount: 1 });
    expect(viewB.rows[0]).toMatchObject({ paidSubscribers: 9, verdict: "early" });
    expect(viewB.products.map((product) => product.projectId)).toEqual([project.other]);
  });

  it("hides a private product's name from viewers who are not owners (decision 6)", async () => {
    for (const actor of [actors.decider, actors.reader]) {
      const view = await returnsAs(actor);
      expect(view.products.map((product) => product.name)).toEqual([null, "Örnek uygulama A", "Örnek uygulama B"]);
    }
    expect((await returnsAs(actors.owner)).products[0]!.name).toBe("Gizli örnek ürün");
  });

  it("names a private product's source by its service only for viewers who are not owners (decision A of the phase-2 review)", async () => {
    // The owner added an Adapty source to the private product without typing a name: it is stored as "<service> · <product>".
    const secretSource = randomUUID();
    await db.insert(businessDataSources).values({
      id: secretSource, companyId: company.a, key: "adapty-gizli", name: "Adapty · Gizli örnek ürün", mode: "server_pull", service: "adapty",
      projectId: project.secret, connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt: NOW,
    });
    try {
      const owner = await returnsAs(actors.owner);
      expect(owner.sources.find((entry) => entry.sourceId === secretSource)).toEqual({
        sourceId: secretSource, name: "Adapty · Gizli örnek ürün", displayStatus: "connected", lastDataDay: "2026-11-27",
      });
      for (const actor of [actors.decider, actors.reader]) {
        const view = await returnsAs(actor);
        // The source stays with its status under its service's label, first by that label; the readable ones keep theirs.
        expect(view.sources.map((entry) => [entry.sourceId, entry.name])).toEqual([
          [secretSource, "Adapty"],
          [source.adaptyA, "Adapty · Örnek uygulama A"],
          [source.adaptyB, "Adapty · Örnek uygulama B"],
          [source.appleA, "Apple Ads · Örnek uygulama A"],
          [source.appleB, "Apple Ads · Örnek uygulama B"],
        ]);
        expect(view.sources[0]).toMatchObject({ displayStatus: "connected", lastDataDay: "2026-11-27" });
        expect(JSON.stringify(view)).not.toContain("Gizli örnek ürün");
      }
    } finally {
      await db.delete(businessDataSources).where(eq(businessDataSources.id, secretSource));
    }
  });

  it("reads past and future months, settles an ended stop card first and writes nothing else", async () => {
    // October: no spend, so only the campaign with an open stop card has a row; the curve still reads to asOfDay.
    const october = await returnsAs(actors.owner, "?month=2026-10");
    expect(october.rows.map((row) => row.id)).toEqual([campaign.abd]);
    expect(october.rows[0]).toMatchObject({ monthSpendCents: usd(0), verdict: "losing", paidSubscribers: null });
    expect(october.summary).toEqual({
      adSpendCents: usd(0), adCampaignCount: 0, adReturn30: "0.4200", lossSpendCents: usd(0),
      verdictCounts: { profitable: 0, borderline: 0, losing: 1, early: 0 },
    });
    expect(october.totalPicture.all).toMatchObject({ ratio: null, monthOpen: false });
    const december = await returnsAs(actors.owner, "?month=2026-12");
    expect(december.rows.map((row) => row.id)).toEqual([campaign.abd]);
    expect(december.summary.adSpendCents).toBe(usd(0));

    // Marka's card expired unanswered: the first read settled it, so its row carries no decision.
    const [markaLink] = await db.select({ state: businessDecisionLinks.state }).from(businessDecisionLinks).where(eq(businessDecisionLinks.id, link.markaExpired));
    expect(markaLink?.state).toBe("expired");
    const activity = async () => db.select({ id: activityLog.id }).from(activityLog).where(eq(activityLog.companyId, company.a));
    const before = (await activity()).length;
    const view = await returnsAs(actors.decider);
    await detailAs(actors.reader, campaign.marka);
    expect((await activity()).length).toBe(before);
    expect(rowOf(view, campaign.marka).decision).toBeNull();
    const settled = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "business_finance.stop_decided"), eq(activityLog.entityId, link.markaExpired)));
    expect(settled).toHaveLength(1);
    expect(settled[0]!.details).toMatchObject({ linkId: link.markaExpired, outcome: "expired" });
  });

  it("sends every amount as a canonical cents string", async () => {
    const view = await returnsAs(actors.owner);
    const amounts = [
      view.rule.earlySpendMinCents, view.summary.adSpendCents, view.summary.lossSpendCents,
      ...view.rows.flatMap((row) => [row.monthSpendCents, row.lifetimeSpendCents, row.costPerSubscriberCents, row.revenueCents]),
      ...Object.values(view.totalPicture).flatMap((picture) => [picture.newIncomeCents, picture.marketingSpendCents, picture.adSpendCents]),
    ].filter((value): value is string => typeof value === "string");
    expect(amounts.length).toBeGreaterThan(20);
    for (const value of amounts) expect(value).toMatch(CENTS);
    const detail = await detailAs(actors.owner, campaign.uk);
    for (const value of [...detail.curve.map((point) => point.basisSpendCents), ...detail.countries.map((entry) => entry.spendCents), detail.money!.totalCostCents]) {
      expect(value).toMatch(CENTS);
    }
  });

  // Phase-2 integration (2026-11-29): Bütçe's campaign children carry Getiri's verdicts, by the same rule (§6.3.5).
  it("gives Bütçe's ad and Paperclip campaign children the verdict of their Getiri row", async () => {
    const budgetsApp = (actor: Actor) => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use((req, _res, next) => {
        (req as any).actor = actor;
        next();
      });
      testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
      testApp.use(errorHandler);
      return testApp;
    };
    const view = await returnsAs(actors.owner);
    for (const actor of [actors.owner, actors.decider, actors.reader]) {
      const res = await request(budgetsApp(actor)).get(`${base()}/budgets`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const children = (res.body as BusinessBudgetsView).areas.flatMap((area) => area.children);
      const verdicts = Object.fromEntries(children.filter((child) => child.kind !== "entries").map((child) => [child.id, child.verdict]));
      // The sample's November campaigns: ABD loses, Körfez A, the UK and the brand search are profitable, Türkiye is
      // borderline, Körfez B (9 days old) and Black Friday (4 days old, booked in Kreatif üretim) are still early.
      expect(verdicts).toEqual({
        [campaign.abd]: "losing",
        [campaign.korfezA]: "profitable",
        [campaign.uk]: "profitable",
        [campaign.marka]: "profitable",
        [campaign.tr]: "borderline",
        [campaign.korfezB]: "early",
        [item.blackFriday]: "early",
      });
      for (const [id, verdict] of Object.entries(verdicts)) expect(verdict, id).toBe(rowOf(view, id).verdict);
      // The "other entries" child carries none.
      for (const child of children.filter((entry) => entry.kind === "entries")) expect(child).not.toHaveProperty("verdict");
    }
  });

  it("keeps a thin value from a verdict once the cohorts carry Adapty's counts: Erken, with what it stands on (2026-12-04)", async () => {
    // Owner 2026-12-04, plan K2: ABD's 60-day value stands on one install day, 120 installs and 6 paying subscribers.
    const abdCohorts = and(eq(businessCohortReturns.companyId, company.a), eq(businessCohortReturns.businessCampaignId, campaign.abd));
    await db.update(businessCohortReturns).set({ installs: 120, paidSubscribers: 6 }).where(abdCohorts);
    try {
      const view = await returnsAs(actors.owner);
      expect(rowOf(view, campaign.abd)).toMatchObject({
        verdict: "early",
        verdictFrom: null,
        verdictSample: { installDays: 1, installs: 120, paidSubscribers: 6 },
        ratios: { d60: "0.5800" },
        monthInstalls: 300,
        costPerInstallCents: "413.3333333",
      });
      // The only losing campaign is now early: no stop card can open on a thin value.
      expect(view.summary.verdictCounts).toEqual({ profitable: 3, borderline: 1, losing: 0, early: 4 });
      const detail = await detailAs(actors.owner, campaign.abd);
      expect(detail.curve.find((point) => point.ageDays === 60)).toMatchObject({ dayCount: 1, installs: 120, paidSubscribers: 6 });
    } finally {
      await db.update(businessCohortReturns).set({ installs: null, paidSubscribers: null }).where(abdCohorts);
    }
  });
});
