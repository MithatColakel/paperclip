import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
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
  projectAccessMembers,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  formatRatio,
  usdToCents,
  type BusinessBudgetsView,
  type BusinessCampaignMoney,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCampaignMoneyRoutes } from "../routes/business-finance-campaign-money.js";
import { businessCampaignDailyRange } from "../services/business-finance/campaign-money.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 2): Paperclip campaign money, the campaign "Para" tab (doc/business-finance.md §4.9, §6.4, §5.2,
 * §13.3 items 7, 11 and 12). The Black Friday sample of §12.5 from database rows: 70 $ booked by hand plus 160 $ and
 * 180 $ of agent cost (410 $), a 600 $ budget (%68, 190 $ left), 3.260 $ of screen revenue against a 285 $ daily
 * baseline (2.120 $ extra), ratio 7,95 $, extra ratio 5,17 $, payback on day 1 and "Erken" at 4 days; the Kreatif üretim
 * area counts its 70 $ only, never the agent cost. Linked ad spend, the money settings, the §5.2 actors and the company
 * boundary.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance campaign money tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today is 28 Nov, the last complete day (asOfDay) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const NBSP = String.fromCharCode(0xa0);
const usd = (amount: number | string) => usdToCents(amount);
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;

describe("campaign daily range (pure)", () => {
  it("lists the campaign's days, one month when asked, at most 92 days", () => {
    expect(businessCampaignDailyRange({ startDay: nov(24), endDay: nov(30), asOfDay: nov(27) })).toEqual({ from: nov(24), to: nov(30) });
    expect(businessCampaignDailyRange({ startDay: nov(20), endDay: null, asOfDay: nov(27) })).toEqual({ from: nov(20), to: nov(27) });
    expect(businessCampaignDailyRange({ startDay: nov(24), endDay: nov(30), asOfDay: nov(27), month: "2026-12" })).toBeNull();
    expect(businessCampaignDailyRange({ startDay: "2026-10-20", endDay: "2026-12-10", asOfDay: nov(27), month: "2026-11" }))
      .toEqual({ from: nov(1), to: nov(30) });
    expect(businessCampaignDailyRange({ startDay: null, endDay: nov(30), asOfDay: nov(27) })).toBeNull();
    // A year-long open campaign: the 92 most recent days that have passed.
    expect(businessCampaignDailyRange({ startDay: "2026-01-01", endDay: null, asOfDay: nov(27) })).toEqual({ from: "2026-08-28", to: nov(27) });
    // A long campaign that has not started: its first 92 days.
    expect(businessCampaignDailyRange({ startDay: "2027-01-01", endDay: "2027-12-31", asOfDay: nov(27) })).toEqual({ from: "2027-01-01", to: "2027-04-02" });
  });
});

describeEmbeddedPostgres("finance campaign money (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, viewer: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), video: randomUUID(), app: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), secret: randomUUID(), other: randomUUID() };
  const source = { adaptyA: randomUUID(), adaptyB: randomUUID(), adaptySecret: randomUUID(), adaptyArchived: randomUUID(), appleA: randomUUID(), adaptyOther: randomUUID() };
  const area = { creative: randomUUID(), appleA: randomUUID() };
  const item = { bf: randomUUID(), yilbasi: randomUUID(), spring: randomUUID(), secret: randomUUID(), release: randomUUID(), otherCompany: randomUUID() };
  const screen = { bfA: randomUUID(), bfB: randomUUID(), loose: randomUUID(), secret: randomUUID() };
  const adCampaign = { yilbasi: randomUUID() };
  const budget = { bfApproved: randomUUID(), bfRequested: randomUUID() };
  const task = Array.from({ length: 6 }, () => randomUUID());
  const loose = { subTask: randomUUID(), releaseTask: randomUUID(), issueB: randomUUID() };
  const link = { bfRequest: randomUUID() };

  const board = (userId: string, list: Array<{ companyId: string; membershipRole: string }>): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: list.map((entry) => entry.companyId),
    memberships: list.map((entry) => ({ ...entry, status: "active" })),
    isInstanceAdmin: false,
  });
  const actors = {
    owner: board(users.owner, [{ companyId: company.a, membershipRole: "owner" }]),
    decider: board(users.decider, [{ companyId: company.a, membershipRole: "operator" }]),
    member: board(users.member, [{ companyId: company.a, membershipRole: "operator" }]),
    viewer: board(users.viewer, [{ companyId: company.a, membershipRole: "viewer" }]),
    ownerB: board(users.ownerB, [{ companyId: company.b, membershipRole: "owner" }]),
    localBoard: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    reader: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.reader },
    readerScoped: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.reader, keyScope: { kind: "task_bridge", projectId: project.a } },
    otherAgent: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.other },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceCampaignMoneyRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId: string = company.a) => `/api/companies/${companyId}/business-finance`;
  const getMoney = (actor: Actor, itemId: string, query = "", companyId: string = company.a) =>
    request(app(actor)).get(`${base(companyId)}/roadmap-items/${itemId}/money${query}`);
  const putSettings = (actor: Actor, body: unknown, itemId: string = item.spring, companyId: string = company.a) =>
    request(app(actor)).put(`${base(companyId)}/roadmap-items/${itemId}/money-settings`).send(body as object);
  async function moneyAs(actor: Actor, itemId: string, query = ""): Promise<BusinessCampaignMoney> {
    const res = await getMoney(actor, itemId, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessCampaignMoney;
  }
  const settingsActivity = () =>
    db
      .select({ actorId: activityLog.actorId, actorType: activityLog.actorType, entityType: activityLog.entityType, entityId: activityLog.entityId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "business_finance.campaign_money_settings_updated")))
      .orderBy(asc(activityLog.createdAt));
  async function setEnabled(on: boolean) {
    await db.update(businessFinanceSettings).set({ enabledAt: on ? NOW : null }).where(eq(businessFinanceSettings.companyId, company.a));
  }

  let dedupe = 0;
  function ledgerRow(fields: {
    companyId?: string; day: string; category: string; usdCents: string; direction?: string; areaId?: string | null; projectId?: string | null;
    roadmapItemId?: string | null; campaignId?: string | null; sourceId?: string | null; kind?: "new" | "renewal"; voided?: boolean;
  }) {
    dedupe += 1;
    const subscription = fields.kind !== undefined;
    return {
      companyId: fields.companyId ?? company.a,
      day: fields.day,
      direction: fields.direction ?? (subscription ? "income" : "expense"),
      category: fields.category,
      entryKind: fields.sourceId ? "source" : "manual",
      areaId: fields.areaId ?? null,
      projectId: fields.projectId ?? null,
      roadmapItemId: fields.roadmapItemId ?? null,
      businessCampaignId: fields.campaignId ?? null,
      sourceId: fields.sourceId ?? null,
      subscriptionKind: fields.kind ?? null,
      acquisition: subscription ? "organic" : null,
      amountCents: fields.usdCents,
      currency: "USD",
      fxRate: "1",
      usdCents: fields.usdCents,
      dedupeKey: `test:${dedupe}`,
      writerKind: fields.sourceId ? "pull" : "user",
      enteredByUserId: fields.sourceId ? null : users.owner,
      ...(fields.voided ? { voidedAt: NOW, voidedByUserId: users.owner, voidReason: "Yanlış satır" } : {}),
    };
  }
  function measure(screenId: string, projectId: string, day: string, amount: number, metric = "screen_revenue_net", companyId = company.a) {
    dedupe += 1;
    return {
      companyId, day, metric, unit: "usd_cents", value: usd(amount), projectId, businessCampaignId: screenId, sourceId: null, dedupeKey: `m:${dedupe}`,
    };
  }
  /** A product's Adapty source delivered the day: its end-of-day subscriber snapshot (review 2 #10's data-day marker). */
  function snapshot(projectId: string, day: string) {
    dedupe += 1;
    return { companyId: company.a, day, metric: "active_paid_subscribers", unit: "count", value: "40", projectId, businessCampaignId: null, sourceId: null, dedupeKey: `s:${dedupe}` };
  }
  const cost = (agentId: string, issueId: string, occurredAt: string, cents: number, companyId = company.a) => ({
    companyId, agentId, issueId, provider: "anthropic", model: "örnek-model", costCents: cents, occurredAt: new Date(occurredAt),
  });
  async function pendingCard(title: string) {
    const [host] = await db.insert(issues).values({ companyId: company.a, title, status: "todo" }).returning({ id: issues.id });
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({ companyId: company.a, issueId: host!.id, kind: "request_confirmation", status: "pending", payload: { version: 1, prompt: title } })
      .returning({ id: issueThreadInteractions.id });
    return { issueId: host!.id, interactionId: interaction!.id };
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-campaign-money-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `C${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    const names: Record<keyof typeof users, string> = { owner: "Sahip", decider: "Karar veren 1", member: "Üye", viewer: "İzleyici", ownerB: "Başka sahip" };
    await db.insert(authUsers).values(
      (Object.keys(users) as Array<keyof typeof users>).map((key) => ({ id: users[key], name: names[key], email: `${key}@example.test`, createdAt: now, updatedAt: now })),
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
      { id: agent.video, companyId: company.a, name: "Video prodüktörü", role: "designer", status: "idle" },
      { id: agent.app, companyId: company.a, name: "Uygulama ajanı", role: "engineer", status: "idle" },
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
    const adapty = (id: string, companyId: string, key: string, projectId: string, extra: Record<string, unknown> = {}) => ({
      id, companyId, key, name: `Adapty · ${key}`, mode: "server_pull", service: "adapty", projectId, connectionStatus: "connected", lastDataDay: nov(27), ...extra,
    });
    await db.insert(businessDataSources).values([
      adapty(source.adaptyA, company.a, "ornek-uygulama-a", project.a),
      adapty(source.adaptyB, company.a, "ornek-uygulama-b", project.b),
      adapty(source.adaptySecret, company.a, "gizli-urun", project.secret),
      { ...adapty(source.adaptyArchived, company.a, "eski-kaynak", project.a), key: "eski-kaynak", archivedAt: NOW, projectId: null },
      adapty(source.adaptyOther, company.b, "baska-uygulama", project.other),
      { id: source.appleA, companyId: company.a, key: "apple-ads-a", name: "Apple Ads · A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "connected", lastDataDay: nov(27) },
    ]);
    await db.insert(businessAreas).values([
      { id: area.creative, companyId: company.a, key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, returnMeasure: "not_measured", status: "active", sortOrder: 0 },
      { id: area.appleA, companyId: company.a, key: "apple-ads-a", name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: project.a, returnMeasure: "campaign", status: "active", sortOrder: 1 },
    ]);
    await db.insert(roadmapItems).values([
      { id: item.bf, companyId: company.a, kind: "campaign", title: "Black Friday 2026", status: "live", startDate: nov(24), targetDate: nov(30) },
      { id: item.yilbasi, companyId: company.a, kind: "campaign", title: "Yılbaşı hazırlığı", status: "live", startDate: nov(20) },
      { id: item.spring, companyId: company.a, kind: "campaign", title: "Bahar kampanyası", status: "idea" },
      { id: item.secret, companyId: company.a, kind: "campaign", title: "Gizli ürün kampanyası", status: "finished", startDate: nov(21), targetDate: nov(21) },
      { id: item.release, companyId: company.a, kind: "release", title: "Örnek 2.0", status: "in_progress" },
      { id: item.otherCompany, companyId: company.b, kind: "campaign", title: "Başka kampanya", status: "live", startDate: nov(1) },
    ]);
    await db.insert(businessBudgets).values([
      { id: budget.bfApproved, companyId: company.a, roadmapItemId: item.bf, amountCents: usd(600), status: "approved", targetRatio: "3.0000", decidedByUserId: users.owner, decidedAt: new Date("2026-11-18T10:00:00Z") },
      { id: budget.bfRequested, companyId: company.a, roadmapItemId: item.bf, amountCents: usd(800), status: "requested", requestedByUserId: users.decider, requestedAt: NOW },
      { companyId: company.a, roadmapItemId: item.yilbasi, amountCents: usd(900), status: "draft", draftedByUserId: users.decider },
    ]);
    const request = await pendingCard("Bütçe isteği: Black Friday 2026");
    await db.insert(businessDecisionLinks).values({
      id: link.bfRequest, companyId: company.a, kind: "budget_request", interactionId: request.interactionId, issueId: request.issueId,
      budgetId: budget.bfRequested, roadmapItemId: item.bf, openedByActorType: "user", openedById: users.decider,
    });

    // Black Friday's screens (one per app) and a screen no campaign holds.
    const screenRow = (id: string, sourceId: string, externalId: string, filter: string, name: string, projectId: string, roadmapItemId: string | null) => ({
      id, companyId: company.a, sourceId, kind: "adapty_screen", externalId, screenFilter: filter, name, channel: "adapty", projectId, roadmapItemId,
    });
    await db.insert(businessCampaigns).values([
      screenRow(screen.bfA, source.adaptyA, "bf2026_a", "placement_id", "BF ekranı A", project.a, item.bf),
      screenRow(screen.bfB, source.adaptyB, "bf2026_b", "paywall_id", "BF paywall B", project.b, item.bf),
      screenRow(screen.loose, source.adaptyA, "loose_flow", "flow_id", "Bağlı olmayan akış", project.a, null),
      screenRow(screen.secret, source.adaptySecret, "secret_screen", "placement_id", "Gizli ekran", project.secret, item.secret),
      {
        id: adCampaign.yilbasi, companyId: company.a, sourceId: source.appleA, kind: "ad_campaign", externalId: "1500000101", name: "Yılbaşı reklamı",
        channel: "apple_ads", projectId: project.a, areaId: area.appleA, roadmapItemId: item.yilbasi, firstSeenDay: nov(19), lastSeenDay: nov(28),
      },
    ]);
    const netA = [240, 450, 320, 230];
    const netB = [370, 730, 520, 400];
    const grossA = [300, 560, 400, 290];
    const grossB = [460, 910, 650, 500];
    await db.insert(businessMeasures).values([
      ...[24, 25, 26, 27].flatMap((day, index) => [
        measure(screen.bfA, project.a, nov(day), netA[index]!),
        measure(screen.bfB, project.b, nov(day), netB[index]!),
        measure(screen.bfA, project.a, nov(day), grossA[index]!, "screen_revenue_gross"),
        measure(screen.bfB, project.b, nov(day), grossB[index]!, "screen_revenue_gross"),
      ]),
      // Never counted: before the start, after asOfDay, a screen no campaign holds, another company's row.
      measure(screen.bfA, project.a, nov(23), 999),
      measure(screen.bfA, project.a, nov(28), 999),
      measure(screen.loose, project.a, nov(25), 999),
      measure(screen.bfA, project.a, nov(25), 999, "screen_revenue_net", company.b),
      measure(screen.secret, project.secret, nov(21), 100),
      // Both apps' Adapty sources delivered 17–23 Nov (review 2 #10: the baseline averages over the days with data).
      ...[17, 18, 19, 20, 21, 22, 23].flatMap((day) => [snapshot(project.a, nov(day)), snapshot(project.b, nov(day))]),
    ]);

    await db.insert(businessLedgerEntries).values([
      // Black Friday's manual cost: 70 $ of video tools on the Kreatif üretim area.
      ledgerRow({ day: nov(22), category: "creative", usdCents: usd(70), areaId: area.creative, projectId: project.b, roadmapItemId: item.bf }),
      // Never counted: voided, income, after asOfDay, another company's row naming Black Friday.
      ledgerRow({ day: nov(21), category: "creative", usdCents: usd(500), areaId: area.creative, roadmapItemId: item.bf, voided: true }),
      ledgerRow({ day: nov(25), category: "in_app_ads", direction: "income", usdCents: usd(999), roadmapItemId: item.bf }),
      ledgerRow({ day: nov(28), category: "creative", usdCents: usd(40), areaId: area.creative, roadmapItemId: item.bf }),
      ledgerRow({ companyId: company.b, day: nov(22), category: "tools", usdCents: usd(999), roadmapItemId: item.bf }),
      // The baseline: new-subscription income of both apps, 120 $ + 165 $ = 285 $ a day over 17–23 Nov (net).
      ...[17, 18, 19, 20, 21, 22, 23].flatMap((day) => [
        ledgerRow({ day: nov(day), category: "customers_paid", usdCents: usd(150), projectId: project.a, sourceId: source.adaptyA, kind: "new" }),
        ledgerRow({ day: nov(day), category: "store_commission", usdCents: usd(-30), projectId: project.a, sourceId: source.adaptyA, kind: "new" }),
        ledgerRow({ day: nov(day), category: "customers_paid", usdCents: usd(200), projectId: project.b, sourceId: source.adaptyB, kind: "new" }),
        ledgerRow({ day: nov(day), category: "store_tax", usdCents: usd(-15), projectId: project.b, sourceId: source.adaptyB, kind: "new" }),
        ledgerRow({ day: nov(day), category: "store_commission", usdCents: usd(-20), projectId: project.b, sourceId: source.adaptyB, kind: "new" }),
        ledgerRow({ day: nov(day), category: "customers_paid", usdCents: usd(500), projectId: project.a, sourceId: source.adaptyA, kind: "renewal" }),
      ]),
      ledgerRow({ day: nov(16), category: "customers_paid", usdCents: usd(999), projectId: project.a, sourceId: source.adaptyA, kind: "new" }),
      ledgerRow({ day: nov(24), category: "customers_paid", usdCents: usd(999), projectId: project.a, sourceId: source.adaptyA, kind: "new" }),
      ledgerRow({ day: nov(20), category: "customers_paid", usdCents: usd(777), projectId: project.secret, sourceId: source.adaptySecret, kind: "new" }),
      // Yılbaşı: its linked ad campaign spends 100 $ a day from 20 Nov; a row booked on it inside those days counts once.
      ...[19, 20, 21, 22, 23, 24, 25, 26, 27, 28].map((day) =>
        ledgerRow({ day: nov(day), category: "ad_spend", usdCents: usd(100), areaId: area.appleA, projectId: project.a, campaignId: adCampaign.yilbasi, sourceId: source.appleA }),
      ),
      ledgerRow({ day: nov(21), category: "ad_spend", usdCents: usd(50), areaId: area.appleA, projectId: project.a, campaignId: adCampaign.yilbasi, roadmapItemId: item.yilbasi }),
      ledgerRow({ day: nov(18), category: "ad_spend", usdCents: usd(25), areaId: area.appleA, projectId: project.a, campaignId: adCampaign.yilbasi, roadmapItemId: item.yilbasi }),
    ]);

    // Black Friday's tasks (created on 15 Nov) and their agents' cost: 100 $ + 60 $ for the video agent, 3 × 60 $ for the app agent.
    const created = new Date("2026-11-15T09:00:00.000Z");
    await db.insert(issues).values([
      ...task.map((id, index) => ({ id, companyId: company.a, title: `Black Friday işi ${index + 1}`, status: "todo", createdAt: created })),
      { id: loose.subTask, companyId: company.a, title: "Alt iş", status: "todo", parentId: task[0], createdAt: created },
      { id: loose.releaseTask, companyId: company.a, title: "Sürüm işi", status: "todo", createdAt: created },
      { id: loose.issueB, companyId: company.b, title: "Başka şirketin işi", status: "todo", createdAt: created },
    ]);
    await db.insert(roadmapItemIssues).values([
      ...task.map((issueId) => ({ companyId: company.a, roadmapItemId: item.bf, issueId, kind: "campaign" })),
      { companyId: company.a, roadmapItemId: item.release, issueId: loose.releaseTask, kind: "release" },
      { companyId: company.b, roadmapItemId: item.bf, issueId: loose.issueB, kind: "campaign" },
    ]);
    await db.insert(costEvents).values([
      cost(agent.video, task[0]!, "2026-11-20T10:00:00.000Z", 10000),
      cost(agent.video, task[1]!, "2026-11-23T10:00:00.000Z", 6000),
      cost(agent.app, task[2]!, "2026-11-25T10:00:00.000Z", 6000),
      cost(agent.app, task[3]!, "2026-11-26T10:00:00.000Z", 6000),
      // 23:30 on 27 Nov in Istanbul: the last complete day.
      cost(agent.app, task[4]!, "2026-11-27T20:30:00.000Z", 6000),
      // Never counted: 00:30 on 28 Nov in Istanbul (today), a sub-task, a release task, another company's cost.
      cost(agent.video, task[0]!, "2026-11-27T21:30:00.000Z", 9999),
      cost(agent.video, loose.subTask, "2026-11-24T10:00:00.000Z", 7700),
      cost(agent.app, loose.releaseTask, "2026-11-24T10:00:00.000Z", 8800),
      cost(agent.b, loose.issueB, "2026-11-24T10:00:00.000Z", 5500, company.b),
    ]);
  });

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("computes Black Friday: cost 410 $ (70 manual + 340 agent), revenue 3.260 $, ratio 7,95 $, payback on day 1", async () => {
    const money = await moneyAs(actors.owner, item.bf);
    expect(money).toMatchObject({
      roadmapItemId: item.bf, title: "Black Friday 2026", status: "live", startDate: nov(24), targetDate: nov(30), asOfDay: nov(27), basis: "net",
      budget: { budgetId: budget.bfApproved, amountCents: usd(600), status: "approved", decidedByName: "Sahip", targetRatio: "3.0000" },
    });
    expect(money.cost).toEqual({
      manualCents: usd(70), agentCents: usd(340), adCents: usd(0), totalCents: usd(410), budgetUsePercent: "68", budgetLeftCents: usd(190), taskCount: 6,
      lines: [
        { label: "Kreatif üretim", cents: usd(70), source: "manual", category: "creative", entryCount: 1, areaName: "Kreatif üretim", enteredByName: "Sahip" },
        { label: "Uygulama ajanı", cents: usd(180), source: "agent", taskCount: 3 },
        { label: "Video prodüktörü", cents: usd(160), source: "agent", taskCount: 2 },
      ],
    });
    expect(money.revenue).toEqual({
      totalCents: usd(3260),
      daily: [
        { day: nov(24), cents: usd(610) }, { day: nov(25), cents: usd(1180) }, { day: nov(26), cents: usd(840) }, { day: nov(27), cents: usd(630) },
        { day: nov(28), cents: null }, { day: nov(29), cents: null }, { day: nov(30), cents: null },
      ],
      baselinePerDayCents: usd(285), extraCents: usd(2120), firstDay: nov(24), throughDay: nov(27),
    });
    expect(money.byProduct).toEqual([
      { projectId: project.b, name: "Örnek uygulama B", cents: usd(2020), sharePercent: "62" },
      { projectId: project.a, name: "Örnek uygulama A", cents: usd(1240), sharePercent: "38" },
    ]);
    expect(money.verdict).toEqual({ verdict: "early", ratio: "7.9512", extraRatio: "5.1707", paybackDay: 1, target: "3.0000" });
    expect([formatRatio(money.verdict.ratio, { locale: "tr" }), formatRatio(money.verdict.extraRatio, { locale: "tr" })]).toEqual([`7,95${NBSP}$`, `5,17${NBSP}$`]);
    expect(money.screens).toEqual([
      { id: screen.bfA, sourceId: source.adaptyA, filter: "placement_id", externalId: "bf2026_a", label: "BF ekranı A" },
      { id: screen.bfB, sourceId: source.adaptyB, filter: "paywall_id", externalId: "bf2026_b", label: "BF paywall B" },
    ]);
    expect(money.pendingDecisions).toEqual([{ linkId: link.bfRequest, kind: "budget_request", interactionId: expect.any(String) }]);
    // Owners pick a screen from the company's live Adapty sources (archived and other kinds of source left out).
    expect(new Set(money.screenSources?.map((entry) => entry.sourceId))).toEqual(new Set([source.adaptyA, source.adaptyB, source.adaptySecret]));
  });

  it("counts only the manual 70 $ of Black Friday in the Kreatif üretim area, never its 340 $ of agent cost", async () => {
    const res = await request(app(actors.owner)).get(`${base()}/budgets?month=2026-11`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const creative = (res.body as BusinessBudgetsView).areas.find((entry) => entry.areaId === area.creative)!;
    expect(creative.spentCents).toBe(usd(70));
    // Phase-2 integration: the child carries the campaign's verdict of this "Para" tab (4 days old: still "Erken").
    expect(creative.children).toEqual([{ kind: "paperclip_campaign", id: item.bf, name: "Black Friday 2026", spentCents: usd(70), verdict: "early" }]);
  });

  it("reads the gross basis from the gross screen revenue and the gross baseline", async () => {
    await db.update(businessFinanceSettings).set({ incomeBasis: "gross" }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const money = await moneyAs(actors.owner, item.bf);
      expect(money.basis).toBe("gross");
      expect(money.revenue).toMatchObject({ totalCents: usd(4070), baselinePerDayCents: usd(350), extraCents: usd(2670) });
      expect(money.verdict).toMatchObject({ ratio: "9.9268", paybackDay: 1 });
    } finally {
      await db.update(businessFinanceSettings).set({ incomeBasis: "net" }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });

  it("averages the baseline over the days of the 7 before the start that have data, never over 7 regardless (review 2 #10)", async () => {
    const screenOn = (id: string, externalId: string, roadmapItemId: string) => ({
      id, companyId: company.a, sourceId: source.adaptyB, kind: "adapty_screen", externalId, screenFilter: "placement_id", name: externalId,
      channel: "adapty", projectId: project.b, roadmapItemId,
    });
    const winter = { item: randomUUID(), screen: randomUUID() };
    const early = { item: randomUUID(), screen: randomUUID() };
    await db.insert(roadmapItems).values([
      { id: winter.item, companyId: company.a, kind: "campaign", title: "Kış hazırlığı", status: "live", startDate: nov(26) },
      { id: early.item, companyId: company.a, kind: "campaign", title: "Erken kampanya", status: "live", startDate: nov(17), targetDate: nov(17) },
    ]);
    await db.insert(businessCampaigns).values([screenOn(winter.screen, "winter_b", winter.item), screenOn(early.screen, "early_b", early.item)]);
    await db.insert(businessMeasures).values([
      measure(winter.screen, project.b, nov(26), 500), measure(winter.screen, project.b, nov(27), 500), measure(early.screen, project.b, nov(17), 300),
    ]);
    // App B's source delivered 5 of the 7 days before the 26th (17–23 Nov), each with 165 $ of net new-subscription income.
    let money = await moneyAs(actors.owner, winter.item);
    expect(money.revenue).toMatchObject({ totalCents: usd(1000), baselinePerDayCents: usd(165), extraCents: usd(1000 - 2 * 165) });
    // A delivered day without new-subscription income counts as 0: 5 × 165 $ over 6 days.
    await db.insert(businessMeasures).values(snapshot(project.b, nov(24)));
    money = await moneyAs(actors.owner, winter.item);
    expect(money.revenue).toMatchObject({ baselinePerDayCents: usd("137.5"), extraCents: usd(725) });
    // The source has no day before the 17th: no baseline and no extra revenue, never a baseline of 0 $ a day.
    money = await moneyAs(actors.owner, early.item);
    expect(money.revenue).toMatchObject({ totalCents: usd(300), baselinePerDayCents: null, extraCents: null });
    expect(money.verdict.extraRatio).toBeNull();
  });

  it("counts a day only once every live source of the screens delivered it", async () => {
    await db.update(businessDataSources).set({ lastDataDay: nov(26) }).where(eq(businessDataSources.id, source.adaptyB));
    try {
      const money = await moneyAs(actors.owner, item.bf);
      expect(money.revenue).toMatchObject({ totalCents: usd(2630), throughDay: nov(26), extraCents: usd(2630 - 3 * 285) });
      expect(money.revenue.daily.slice(2, 4)).toEqual([{ day: nov(26), cents: usd(840) }, { day: nov(27), cents: null }]);
      // An archived source no longer holds the days back.
      await db.update(businessDataSources).set({ archivedAt: NOW }).where(eq(businessDataSources.id, source.adaptyB));
      expect((await moneyAs(actors.owner, item.bf)).revenue).toMatchObject({ totalCents: usd(3260), throughDay: nov(27) });
    } finally {
      await db.update(businessDataSources).set({ lastDataDay: nov(27), archivedAt: null }).where(eq(businessDataSources.id, source.adaptyB));
    }
  });

  it("counts linked ad spend on the campaign's days in the cost but not in the budget use, and has no ratio without screens", async () => {
    const money = await moneyAs(actors.owner, item.yilbasi);
    expect(money.budget).toMatchObject({ status: "draft", amountCents: usd(900), decidedByName: null });
    expect(money.cost).toEqual({
      manualCents: usd(25), agentCents: usd(0), adCents: usd(850), totalCents: usd(875), budgetUsePercent: null, budgetLeftCents: null, taskCount: 0,
      lines: [
        { label: "Reklam harcaması", cents: usd(25), source: "manual", category: "ad_spend", entryCount: 1, areaName: "Apple Ads · Örnek uygulama A", enteredByName: "Sahip" },
        { label: "Yılbaşı reklamı", cents: usd(850), source: "ad", areaName: "Apple Ads · Örnek uygulama A" },
      ],
    });
    expect(money.revenue).toMatchObject({ totalCents: usd(0), baselinePerDayCents: null, extraCents: null, firstDay: null, throughDay: null });
    expect(money.revenue.daily.map((entry) => entry.day)).toEqual([20, 21, 22, 23, 24, 25, 26, 27].map(nov));
    expect(money.revenue.daily.every((entry) => entry.cents === null)).toBe(true);
    // 8 days old with 875 $ spent, but no screen measures it: "Erken", no ratio, no payback.
    expect(money.verdict).toEqual({ verdict: "early", ratio: null, extraRatio: null, paybackDay: null, target: null });
    expect(money.byProduct).toEqual([]);
  });

  it("limits the daily list to one month, keeps the totals, and refuses a malformed month", async () => {
    const december = await moneyAs(actors.owner, item.bf, "?month=2026-12");
    expect(december.revenue.daily).toEqual([]);
    expect(december.revenue.totalCents).toBe(usd(3260));
    expect((await moneyAs(actors.owner, item.bf, "?month=2026-11")).revenue.daily).toHaveLength(7);
    for (const query of ["?month=2026-13", "?month=11-2026", "?month=2026-11&month=2026-12"]) {
      const res = await getMoney(actors.owner, item.bf, query);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_query");
    }
  });

  it("answers each reader of §5.2: owners, marketing deciders and authorized agents read; others are refused", async () => {
    for (const actor of [actors.owner, actors.localBoard, actors.decider]) {
      expect((await moneyAs(actor, item.bf)).cost.totalCents).toBe(usd(410));
    }
    const agentView = await moneyAs(actors.reader, item.bf);
    expect(agentView.cost.totalCents).toBe(usd(410));
    expect(agentView.screenSources).toBeUndefined();
    expect(JSON.stringify(agentView)).not.toMatch(/vendor|note/i);
    for (const actor of [actors.member, actors.viewer, actors.otherAgent, actors.readerScoped]) {
      const res = await getMoney(actor, item.bf);
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.code).toBe("business_finance_forbidden");
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    expect((await getMoney(actors.ownerB, item.bf)).status).toBe(403);

    await setEnabled(false);
    try {
      expect((await getMoney(actors.owner, item.bf)).status).toBe(200);
      for (const actor of [actors.decider, actors.reader]) {
        const res = await getMoney(actor, item.bf);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("business_finance_disabled");
      }
    } finally {
      await setEnabled(true);
    }
  });

  it("answers each writer of §5.2 before the body: owners and marketing deciders write; agents and others are refused", async () => {
    const refusals: Array<[Actor, number, string | undefined]> = [
      [actors.reader, 403, "business_finance_agent_forbidden"],
      [actors.otherAgent, 403, "business_finance_agent_forbidden"],
      [actors.member, 403, "business_finance_forbidden"],
      [actors.viewer, 403, undefined],
      [actors.ownerB, 403, undefined],
    ];
    for (const [actor, status, code] of refusals) {
      for (const body of [{ targetRatio: null }, { unknown: true }]) {
        const res = await putSettings(actor, body);
        expect(res.status, JSON.stringify(res.body)).toBe(status);
        if (code) expect(res.body.code).toBe(code);
      }
    }
    await setEnabled(false);
    try {
      const refused = await putSettings(actors.decider, { targetRatio: null });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe("business_finance_disabled");
      expect((await putSettings(actors.owner, { targetRatio: null })).status).toBe(200);
    } finally {
      await setEnabled(true);
    }
    expect((await settingsActivity()).length).toBe(0);
  });

  it("keeps the company boundary: another company's item, a release and unknown ids answer 404; other companies' rows never count", async () => {
    for (const [itemId, actor, companyId] of [
      [item.otherCompany, actors.owner, company.a],
      [item.release, actors.owner, company.a],
      [randomUUID(), actors.owner, company.a],
      [item.bf, actors.ownerB, company.b],
    ] as Array<[string, Actor, string]>) {
      const res = await getMoney(actor, itemId, "", companyId);
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(res.body.code).toBe("not_found");
    }
    expect((await getMoney(actors.owner, "not-a-uuid")).status).toBe(404);
    expect((await putSettings(actors.owner, { targetRatio: null }, item.release)).status).toBe(404);
    expect((await putSettings(actors.ownerB, { targetRatio: null }, item.bf, company.b)).status).toBe(404);
    // Company B's ledger row, cost event, task link and measure that name Black Friday's ids stay out of its 410 $ and 3.260 $.
    const money = await moneyAs(actors.owner, item.bf);
    expect([money.cost.totalCents, money.revenue.totalCents, money.cost.taskCount]).toEqual([usd(410), usd(3260), 6]);
  });

  it("hides a private product's name from viewers who are not owners, in the products and the screen sources", async () => {
    const view = async (actor: Actor) => moneyAs(actor, item.secret);
    expect((await view(actors.owner)).byProduct).toEqual([{ projectId: project.secret, name: "Gizli örnek ürün", cents: usd(100), sharePercent: "100" }]);
    expect((await view(actors.decider)).byProduct).toEqual([{ projectId: project.secret, name: null, cents: usd(100), sharePercent: "100" }]);
    expect((await view(actors.reader)).byProduct[0]?.name).toBeNull();
    const deciderSources = (await view(actors.decider)).screenSources?.map((entry) => entry.sourceId) ?? [];
    expect(deciderSources).toEqual(expect.arrayContaining([source.adaptyA, source.adaptyB]));
    expect(deciderSources).not.toContain(source.adaptySecret);
    await db.insert(projectAccessMembers).values({ companyId: company.a, projectId: project.secret, subjectType: "user", subjectId: users.decider });
    expect((await view(actors.decider)).byProduct[0]?.name).toBe("Gizli örnek ürün");
    expect((await view(actors.decider)).screenSources?.map((entry) => entry.sourceId)).toContain(source.adaptySecret);
  });

  it("replaces the screens: adds, relabels, unlinks and relinks the same rows, with one activity row per change", async () => {
    const before = (await settingsActivity()).length;
    const screenA = { sourceId: source.adaptyA, filter: "placement_id", externalId: "spring_a", label: "  Bahar   ekranı A  " };
    let res = await putSettings(actors.owner, { screens: [screenA] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const [added] = (res.body as BusinessCampaignMoney).screens;
    expect(added).toMatchObject({ sourceId: source.adaptyA, filter: "placement_id", externalId: "spring_a", label: "Bahar ekranı A" });
    const row = await db.select().from(businessCampaigns).where(eq(businessCampaigns.id, added!.id)).then((rows) => rows[0]!);
    expect(row).toMatchObject({ companyId: company.a, kind: "adapty_screen", channel: "adapty", projectId: project.a, roadmapItemId: item.spring, mappedByUserId: users.owner, firstSeenDay: null });

    expect((await putSettings(actors.owner, { screens: [screenA] })).status).toBe(200);
    expect((await putSettings(actors.owner, {})).status).toBe(200);
    expect((await settingsActivity()).length).toBe(before + 1);

    res = await putSettings(actors.owner, { screens: [{ ...screenA, filter: "paywall_id", label: "Bahar paywall A" }] });
    expect((res.body as BusinessCampaignMoney).screens).toEqual([{ id: added!.id, sourceId: source.adaptyA, filter: "paywall_id", externalId: "spring_a", label: "Bahar paywall A" }]);

    // A marketing decider replaces the set: the removed screen is unlinked and kept with its revenue rows.
    res = await putSettings(actors.decider, { screens: [{ sourceId: source.adaptyB, filter: "flow_id", externalId: "spring_b", label: "Bahar akışı B" }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as BusinessCampaignMoney).screens.map((entry) => entry.externalId)).toEqual(["spring_b"]);
    const unlinked = await db.select().from(businessCampaigns).where(eq(businessCampaigns.id, added!.id)).then((rows) => rows[0]!);
    expect(unlinked).toMatchObject({ roadmapItemId: null, mappedByUserId: users.decider, externalId: "spring_a" });
    await db.insert(businessMeasures).values(measure(added!.id, project.a, nov(10), 300));

    // Mapping it again relinks the same row, so its earlier revenue counts (the campaign has no start: from its first revenue day).
    res = await putSettings(actors.owner, { screens: [{ sourceId: source.adaptyB, filter: "flow_id", externalId: "spring_b", label: "Bahar akışı B" }, screenA] });
    const relinked = res.body as BusinessCampaignMoney;
    expect(relinked.screens.find((entry) => entry.externalId === "spring_a")?.id).toBe(added!.id);
    expect(relinked.revenue).toMatchObject({ totalCents: usd(300), firstDay: nov(10), throughDay: nov(27) });
    expect(relinked.revenue.daily[0]).toEqual({ day: nov(10), cents: usd(300) });

    res = await putSettings(actors.owner, { screens: [] });
    expect((res.body as BusinessCampaignMoney).screens).toEqual([]);
    const rows = (await settingsActivity()).slice(before);
    expect(rows.map((entry) => entry.details)).toEqual([
      { roadmapItemId: item.spring, screenCount: 1, changed: ["screens"] },
      { roadmapItemId: item.spring, screenCount: 1, changed: ["screens"] },
      { roadmapItemId: item.spring, screenCount: 1, changed: ["screens"] },
      { roadmapItemId: item.spring, screenCount: 2, changed: ["screens"] },
      { roadmapItemId: item.spring, screenCount: 0, changed: ["screens"] },
    ]);
    expect(rows.map((entry) => [entry.actorType, entry.entityType, entry.entityId])).toEqual(Array(5).fill(["user", "roadmap_item", item.spring]));
    expect(rows[2]?.actorId).toBe(users.decider);
  });

  it("validates the settings: the body, the sources, the labels and a screen another campaign holds", async () => {
    const entry = (fields: Record<string, unknown> = {}) => ({ sourceId: source.adaptyA, filter: "placement_id", externalId: "spring_x", label: "Ekran", ...fields });
    for (const body of [
      { other: 1 },
      { screens: Array.from({ length: 11 }, (_, index) => entry({ externalId: `spring_${index}` })) },
      { screens: [entry(), entry({ filter: "paywall_id", label: "Aynı ekran" })] },
      { screens: [entry({ label: "" })] },
      { screens: [entry({ filter: "screen_id" })] },
      { screens: [entry({ externalId: "boşluklu kimlik" })] },
      { screens: [entry({ sourceId: "not-a-uuid" })] },
      { targetRatio: "0" },
      { targetRatio: "1.23456" },
      { targetRatio: "abc" },
    ]) {
      const res = await putSettings(actors.owner, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const coded: Array<[Record<string, unknown>, number, string, Record<string, unknown>]> = [
      [entry({ sourceId: randomUUID() }), 404, "not_found", { field: "screens", index: 0 }],
      [entry({ sourceId: source.adaptyOther }), 422, "link_not_in_company", { field: "screens", index: 0, reason: "other_company" }],
      [entry({ sourceId: source.appleA }), 422, "link_not_in_company", { field: "screens", index: 0, reason: "not_adapty" }],
      [entry({ sourceId: source.adaptyArchived }), 422, "link_not_in_company", { field: "screens", index: 0, reason: "archived" }],
      [entry({ label: "​​" }), 422, "source_name_invalid", { field: "screens", index: 0 }],
    ];
    for (const [screen, status, code, details] of coded) {
      const res = await putSettings(actors.owner, { screens: [screen] });
      expect(res.status, JSON.stringify(res.body)).toBe(status);
      expect(res.body.code).toBe(code);
      expect(res.body.details).toMatchObject(details);
    }
    // One Adapty screen row belongs to one campaign: Black Friday's screen is refused, and Black Friday keeps it.
    const taken = await putSettings(actors.owner, { screens: [entry({ externalId: "bf2026_a", label: "Kopya" })] });
    expect(taken.status, JSON.stringify(taken.body)).toBe(400);
    expect(taken.body.code).toBeUndefined();
    expect(taken.body.details).toMatchObject({ field: "screens", index: 0, reason: "screen_in_other_campaign", roadmapItemId: item.bf });
    const bfScreen = await db.select().from(businessCampaigns).where(eq(businessCampaigns.id, screen.bfA)).then((rows) => rows[0]!);
    expect(bfScreen).toMatchObject({ roadmapItemId: item.bf, name: "BF ekranı A" });
    expect(await db.select().from(businessCampaigns).where(eq(businessCampaigns.externalId, "spring_x"))).toEqual([]);
  });

  it("keeps a target saved before the campaign has a budget for its first budget, and writes it on every live budget row (review 2, decision E)", async () => {
    const before = (await settingsActivity()).length;
    const springRows = () => db.select().from(businessBudgets).where(eq(businessBudgets.roadmapItemId, item.spring));
    // Clearing a target the campaign never had writes nothing.
    expect((await putSettings(actors.owner, { targetRatio: null })).status).toBe(200);
    expect([(await settingsActivity()).length, (await springRows()).length]).toEqual([before, 0]);

    // No budget row yet: the screen and the target are saved together; the target waits on a target-only row, never shown
    // as a budget (a draft of 0 $ that nobody drafted or requested).
    let res = await putSettings(actors.decider, { screens: [{ sourceId: source.adaptyA, filter: "placement_id", externalId: "spring_c", label: "C" }], targetRatio: "2.5" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    let money = res.body as BusinessCampaignMoney;
    expect([money.budget, money.verdict.target, money.screens.map((entry) => entry.externalId)]).toEqual([null, "2.5000", ["spring_c"]]);
    expect(await springRows()).toMatchObject([
      { status: "draft", amountCents: usd(0), targetRatio: "2.5000", reason: null, draftedByUserId: null, draftedByAgentId: null, requestedByUserId: null },
    ]);
    expect((await moneyAs(actors.reader, item.spring)).verdict.target).toBe("2.5000");
    res = await putSettings(actors.owner, { targetRatio: null });
    expect([(res.body as BusinessCampaignMoney).budget, (res.body as BusinessCampaignMoney).verdict.target]).toEqual([null, null]);
    res = await putSettings(actors.owner, { screens: [], targetRatio: "2.5" });
    expect([(res.body as BusinessCampaignMoney).verdict.target, (await springRows()).length]).toEqual(["2.5000", 1]);

    // The campaign's first budget takes the target: the owner's approval copies it.
    const approve = await request(app(actors.owner)).put(`${base()}/budgets/campaigns/${item.spring}`).send({ amountCents: usd(500) });
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);
    money = await moneyAs(actors.owner, item.spring);
    expect(money.budget).toMatchObject({ status: "approved", amountCents: usd(500), targetRatio: "2.5000" });
    const approved = (await springRows()).find((row) => row.status === "approved")!;
    const holder = (await springRows()).find((row) => row.status === "draft")!;

    const draftUpdatedAt = new Date("2026-11-20T08:00:00.000Z");
    const [draft, old] = await db
      .insert(businessBudgets)
      .values([
        { companyId: company.a, roadmapItemId: item.spring, amountCents: usd(700), status: "draft", draftedByUserId: users.decider, updatedAt: draftUpdatedAt },
        { companyId: company.a, roadmapItemId: item.spring, amountCents: usd(300), status: "superseded", targetRatio: "9.0000" },
      ])
      .returning({ id: businessBudgets.id });
    const target = async () =>
      Object.fromEntries(
        (await db.select({ id: businessBudgets.id, targetRatio: businessBudgets.targetRatio, updatedAt: businessBudgets.updatedAt }).from(businessBudgets).where(eq(businessBudgets.roadmapItemId, item.spring)))
          .map((row) => [row.id, row]),
      );
    res = await putSettings(actors.decider, { targetRatio: "3" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    money = res.body as BusinessCampaignMoney;
    expect(money.budget).toMatchObject({ budgetId: approved.id, status: "approved", targetRatio: "3.0000" });
    expect(money.verdict.target).toBe("3.0000");
    let rows = await target();
    expect([rows[approved.id]?.targetRatio, rows[holder.id]?.targetRatio, rows[draft!.id]?.targetRatio, rows[old!.id]?.targetRatio])
      .toEqual(["3.0000", "3.0000", "3.0000", "9.0000"]);
    expect(rows[draft!.id]?.updatedAt.toISOString()).toBe(draftUpdatedAt.toISOString());

    expect((await putSettings(actors.owner, { targetRatio: "3.00" })).status).toBe(200);
    res = await putSettings(actors.owner, { targetRatio: null });
    expect((res.body as BusinessCampaignMoney).budget?.targetRatio).toBeNull();
    rows = await target();
    expect([rows[approved.id]?.targetRatio, rows[holder.id]?.targetRatio, rows[draft!.id]?.targetRatio, rows[old!.id]?.targetRatio])
      .toEqual([null, null, null, "9.0000"]);
    const written = (await settingsActivity()).slice(before);
    expect(written.map((entry) => entry.details)).toEqual([
      { roadmapItemId: item.spring, screenCount: 1, changed: ["screens", "targetRatio"] },
      { roadmapItemId: item.spring, screenCount: 1, changed: ["targetRatio"] },
      { roadmapItemId: item.spring, screenCount: 0, changed: ["screens", "targetRatio"] },
      { roadmapItemId: item.spring, screenCount: 0, changed: ["targetRatio"] },
      { roadmapItemId: item.spring, screenCount: 0, changed: ["targetRatio"] },
    ]);
  });

  it("sends the live draft next to an approved or requested budget, never one older than the approval or the target-only row (review 2 #12)", async () => {
    // Bahar's approval (decision E's test) came after its 700 $ draft, and its target-only row is no draft.
    expect(await moneyAs(actors.owner, item.spring)).toMatchObject({ budget: { status: "approved", amountCents: usd(500) }, draft: null });
    // A campaign whose shown budget is its draft sends no second one.
    expect((await moneyAs(actors.owner, item.yilbasi)).draft).toBeNull();

    const winter = randomUUID();
    const queued = randomUUID();
    await db.insert(roadmapItems).values([
      { id: winter, companyId: company.a, kind: "campaign", title: "Kış kampanyası", status: "live", startDate: nov(10) },
      { id: queued, companyId: company.a, kind: "campaign", title: "Sıradaki kampanya", status: "idea" },
    ]);
    const at = (value: string) => new Date(value);
    const [approved, proposal] = await db
      .insert(businessBudgets)
      .values([
        { companyId: company.a, roadmapItemId: winter, amountCents: usd(600), status: "approved", decidedByUserId: users.owner, decidedAt: at("2026-11-20T10:00:00.000Z"), updatedAt: at("2026-11-20T10:00:00.000Z") },
        // Written before the approval: history, not a proposal.
        { companyId: company.a, roadmapItemId: winter, amountCents: usd(650), status: "draft", draftedByUserId: users.decider, updatedAt: at("2026-11-19T10:00:00.000Z") },
        // A target-only row is never the draft, however new.
        { companyId: company.a, roadmapItemId: winter, amountCents: usd(0), status: "draft", targetRatio: "2.0000", updatedAt: at("2026-11-26T10:00:00.000Z") },
      ])
      .returning({ id: businessBudgets.id });
    expect(await moneyAs(actors.owner, winter)).toMatchObject({ budget: { budgetId: approved!.id, status: "approved" }, draft: null });

    // An authorized agent's proposal after the approval reaches every reader next to the approved budget.
    await db
      .update(businessBudgets)
      .set({ amountCents: usd(900), draftedByUserId: null, draftedByAgentId: agent.reader, updatedAt: at("2026-11-25T10:00:00.000Z") })
      .where(eq(businessBudgets.id, proposal!.id));
    for (const actor of [actors.owner, actors.decider, actors.reader]) {
      const money = await moneyAs(actor, winter);
      expect(money.budget).toMatchObject({ budgetId: approved!.id, status: "approved", amountCents: usd(600) });
      expect(money.draft).toEqual({ budgetId: proposal!.id, amountCents: usd(900), updatedAt: "2026-11-25T10:00:00.000Z", draftedByAgentName: "Büyüme analisti" });
    }

    // Next to a waiting request (its card open, no approval yet), a person's draft shows without an agent name.
    const [requested, personal] = await db
      .insert(businessBudgets)
      .values([
        { companyId: company.a, roadmapItemId: queued, amountCents: usd(1000), status: "requested", requestedByUserId: users.decider, requestedAt: NOW, updatedAt: at("2026-11-27T10:00:00.000Z") },
        { companyId: company.a, roadmapItemId: queued, amountCents: usd(700), status: "draft", draftedByUserId: users.decider, updatedAt: at("2026-11-21T10:00:00.000Z") },
      ])
      .returning({ id: businessBudgets.id });
    const card = await pendingCard("Kampanya bütçesi isteği: Sıradaki kampanya");
    await db.insert(businessDecisionLinks).values({
      companyId: company.a, kind: "budget_request", interactionId: card.interactionId, issueId: card.issueId,
      budgetId: requested!.id, roadmapItemId: queued, openedByActorType: "user", openedById: users.decider,
    });
    expect(await moneyAs(actors.decider, queued)).toMatchObject({
      budget: { budgetId: requested!.id, status: "requested", amountCents: usd(1000) },
      draft: { budgetId: personal!.id, amountCents: usd(700), updatedAt: "2026-11-21T10:00:00.000Z", draftedByAgentName: null },
    });
  });

  it("settles an ended card before it lists the campaign's open cards", async () => {
    const [request] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, roadmapItemId: item.yilbasi, amountCents: usd(1200), status: "requested", requestedByUserId: users.decider, requestedAt: NOW })
      .returning({ id: businessBudgets.id });
    const [host] = await db.insert(issues).values({ companyId: company.a, title: "Bütçe isteği: Yılbaşı hazırlığı", status: "todo" }).returning({ id: issues.id });
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({ companyId: company.a, issueId: host!.id, kind: "request_confirmation", status: "expired", payload: { version: 1, prompt: "Bütçe" }, resolvedAt: new Date("2026-11-27T08:00:00.000Z") })
      .returning({ id: issueThreadInteractions.id });
    const [ended] = await db
      .insert(businessDecisionLinks)
      .values({
        companyId: company.a, kind: "budget_request", interactionId: interaction!.id, issueId: host!.id, budgetId: request!.id,
        roadmapItemId: item.yilbasi, openedByActorType: "user", openedById: users.decider,
      })
      .returning({ id: businessDecisionLinks.id });
    expect((await moneyAs(actors.decider, item.yilbasi)).pendingDecisions).toEqual([]);
    const state = await db.select({ state: businessDecisionLinks.state }).from(businessDecisionLinks).where(eq(businessDecisionLinks.id, ended!.id));
    expect(state).toEqual([{ state: "expired" }]);
    // Black Friday's open request is still listed.
    expect((await moneyAs(actors.owner, item.bf)).pendingDecisions.map((entry) => entry.linkId)).toEqual([link.bfRequest]);
  });

  it("never puts an amount, a ratio, a label or an Adapty id into the settings activity rows (H11)", async () => {
    const rows = await settingsActivity();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(Object.keys(row.details ?? {}).sort()).toEqual(["changed", "roadmapItemId", "screenCount"]);
      expect(JSON.stringify(row.details)).not.toMatch(/Bahar|spring_|2\.5|ekran/i);
    }
  });
});
