import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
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
  companies,
  companyMemberships,
  createDb,
  departments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  businessTextHasNumbers,
  formatMoneyCents,
  subtractCents,
  sumCents,
  usdToCents,
  type BusinessBudgetView,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessFinanceAccess,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
// Decision 3 (2026-11-29): the agents' number rule is the one shared helper; drafts call it from the shared module.
import { loadBusinessBudgetMonth } from "../services/business-finance/budgets.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): marketing budgets (doc/business-finance.md §6.3.5, §4.3, §2.3.3, §13.3 items 1–5 and 23). The sample
 * month of §12.5 is built from database rows (Apple Ads · A ends the month at 4.640 $, area B's late device is
 * projected to 2.656,67 $ "Aşacak", the totals are 8.096,67 $ with two areas over and A fills on 30 Nov), and
 * `GET /access` counts the same areas. The routes answer every actor of the §5.2 matrix with its code, keep the company
 * boundary, carry plans over, apply the 80 % rule, never stop anything, and write activity rows without amounts.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance budget tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today is 28 Nov, the last complete day (asOfDay) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
/** The no-break space between a Turkish amount and "$" (§3.3). */
const NBSP = String.fromCharCode(0xa0);
const usd = (amount: number | string) => usdToCents(amount);
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;

describe("budget text rule (pure)", () => {
  it("finds a number in any script, so an agent's reason carries none (H2)", () => {
    expect(businessTextHasNumbers("Körfez kampanyası tavana takılıyor")).toBe(false);
    expect(businessTextHasNumbers("Tavan 150 $ artsın")).toBe(true);
    expect(businessTextHasNumbers("٣ kampanya")).toBe(true);
    expect(businessTextHasNumbers("½ daha")).toBe(true);
    expect(businessTextHasNumbers(null)).toBe(false);
  });
});

describeEmbeddedPostgres("finance budgets (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = {
    owner: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    viewer: `u-${randomUUID()}`,
    ownerB: `u-${randomUUID()}`,
  };
  const userNames: Record<keyof typeof users, string> = {
    owner: "Sahip",
    decider: "Karar veren 1",
    member: "Üye",
    viewer: "İzleyici",
    ownerB: "Başka sahip",
  };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), other: randomUUID() };
  const area = {
    a: randomUUID(),
    b: randomUUID(),
    creative: randomUUID(),
    store: randomUUID(),
    content: randomUUID(),
    otherCompany: randomUUID(),
    otherArchivedSpent: randomUUID(),
    otherArchivedIdle: randomUUID(),
    otherDraft: randomUUID(),
  };
  const source = { appleA: randomUUID(), appleB: randomUUID(), adaptyA: randomUUID(), appleOther: randomUUID() };
  const campaign = { korfez: randomUUID(), abd: randomUUID(), marka: randomUUID() };
  const item = { blackFriday: randomUUID(), release: randomUUID() };
  const budget = { aOct: randomUUID(), aNov: randomUUID(), bOct: randomUUID(), creativeNov: randomUUID(), aDec: randomUUID() };
  const card = { request: { issueId: "", interactionId: "", linkId: randomUUID() } };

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
    readerScoped: {
      type: "agent",
      source: "agent_key",
      companyId: company.a,
      agentId: agent.reader,
      keyScope: { kind: "task_bridge", projectId: project.a },
    },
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
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;

  async function budgetsAs(actor: Actor, query = "", companyId = company.a): Promise<BusinessBudgetsView> {
    const res = await request(app(actor)).get(`${base(companyId)}/budgets${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessBudgetsView;
  }
  const areaOf = (view: BusinessBudgetsView, areaId: string): BusinessBudgetsAreaView => {
    const found = view.areas.find((entry) => entry.areaId === areaId);
    if (!found) throw new Error(`area ${areaId} missing from the view`);
    return found;
  };
  async function budgetActivity(action: string) {
    return db
      .select({
        actorType: activityLog.actorType,
        actorId: activityLog.actorId,
        agentId: activityLog.agentId,
        entityType: activityLog.entityType,
        entityId: activityLog.entityId,
        details: activityLog.details,
      })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action)));
  }
  async function setEnabled(on: boolean) {
    await db.update(businessFinanceSettings).set({ enabledAt: on ? NOW : null }).where(eq(businessFinanceSettings.companyId, company.a));
  }

  let dedupe = 0;
  function ledgerRow(fields: {
    companyId?: string;
    day: string;
    areaId: string | null;
    projectId: string | null;
    usdCents: string;
    category?: string;
    campaignId?: string | null;
    roadmapItemId?: string | null;
    sourceId?: string | null;
    voided?: boolean;
  }) {
    dedupe += 1;
    return {
      companyId: fields.companyId ?? company.a,
      day: fields.day,
      direction: "expense",
      category: fields.category ?? "ad_spend",
      entryKind: fields.sourceId ? "source" : "manual",
      areaId: fields.areaId,
      projectId: fields.projectId,
      businessCampaignId: fields.campaignId ?? null,
      roadmapItemId: fields.roadmapItemId ?? null,
      sourceId: fields.sourceId ?? null,
      amountCents: fields.usdCents,
      currency: "USD",
      fxRate: "1",
      usdCents: fields.usdCents,
      dedupeKey: `test:${dedupe}`,
      writerKind: fields.sourceId ? "device" : "user",
      ...(fields.voided ? { voidedAt: NOW, voidedByUserId: users.owner, voidReason: "Yanlış satır" } : {}),
    };
  }
  /** One area's daily rows as in the shared fixture: fixed last-7-day values, a flat middle, day 1 carrying the rest. */
  function areaRows(
    fields: { areaId: string; projectId: string; sourceId: string },
    total: string,
    lastDay: number,
    lastSeven: string[],
    middle: string,
    campaignOf: (day: number) => string | null = () => null,
  ) {
    const rows: Array<ReturnType<typeof ledgerRow>> = [];
    lastSeven.forEach((cents, index) => {
      const day = lastDay - 6 + index;
      rows.push(ledgerRow({ ...fields, day: nov(day), usdCents: cents, campaignId: campaignOf(day) }));
    });
    for (let day = 2; day <= lastDay - 7; day += 1) rows.push(ledgerRow({ ...fields, day: nov(day), usdCents: middle, campaignId: campaignOf(day) }));
    rows.push(ledgerRow({ ...fields, day: nov(1), usdCents: subtractCents(total, sumCents(rows.map((row) => row.usdCents))), campaignId: campaignOf(1) }));
    return rows;
  }
  async function pendingCard(companyId: string, title: string) {
    const [issue] = await db.insert(issues).values({ companyId, title, status: "todo" }).returning({ id: issues.id });
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({ companyId, issueId: issue!.id, kind: "request_confirmation", status: "pending", payload: { version: 1, prompt: title } })
      .returning({ id: issueThreadInteractions.id });
    return { issueId: issue!.id, interactionId: interaction!.id };
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-budgets-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `F${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values(
      (Object.keys(users) as Array<keyof typeof users>).map((key) => ({
        id: users[key],
        name: userNames[key],
        email: `${key}@example.test`,
        createdAt: now,
        updatedAt: now,
      })),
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
      { id: project.other, companyId: company.b, name: "Başka uygulama" },
    ]);
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    const kreatif = await db
      .select({ id: departments.id })
      .from(departments)
      .where(and(eq(departments.companyId, company.a), eq(departments.key, "kreatif")))
      .then((rows) => rows[0]!);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    const deviceSource = (id: string, companyId: string, key: string, projectId: string, lastDataDay: string) => ({
      id,
      companyId,
      key,
      name: `Apple Ads · ${key}`,
      mode: "device_push",
      service: "apple_ads",
      projectId,
      connectionStatus: "connected",
      lastDataDay,
      connectedAt: NOW,
      lastSuccessAt: NOW,
    });
    await db.insert(businessDataSources).values([
      deviceSource(source.appleA, company.a, "apple-ads-ornek-uygulama-a", project.a, "2026-11-27"),
      // Area B's device last delivered 25 Nov: its two missing days are projected at its pace (§4.3 item 4).
      deviceSource(source.appleB, company.a, "apple-ads-ornek-uygulama-b", project.b, "2026-11-25"),
      deviceSource(source.appleOther, company.b, "apple-ads-baska", project.other, "2026-11-27"),
      {
        id: source.adaptyA,
        companyId: company.a,
        key: "adapty-ornek-uygulama-a",
        name: "Adapty · Örnek uygulama A",
        mode: "server_pull",
        service: "adapty",
        projectId: project.a,
        connectionStatus: "connected",
        lastDataDay: "2026-11-27",
      },
    ]);
    const liveArea = (id: string, key: string, name: string, channel: string, projectId: string | null, returnMeasure: string, sortOrder: number) => ({
      id,
      companyId: company.a,
      key,
      name,
      channel,
      projectId,
      returnMeasure,
      status: "active",
      sortOrder,
    });
    await db.insert(businessAreas).values([
      liveArea(area.a, "apple-ads-ornek-uygulama-a", "Apple Ads · Örnek uygulama A", "apple_ads", project.a, "campaign", 0),
      liveArea(area.b, "apple-ads-ornek-uygulama-b", "Apple Ads · Örnek uygulama B", "apple_ads", project.b, "campaign", 1),
      { ...liveArea(area.creative, "kreatif-uretim", "Kreatif üretim", "creative", null, "not_measured", 2), departmentId: kreatif.id },
      liveArea(area.store, "magaza-sayfasi-calismasi", "Mağaza sayfası çalışması", "store_page", project.a, "total_method", 3),
      liveArea(area.content, "icerik-ve-influencer", "İçerik ve influencer", "content", null, "total_method", 4),
      { ...liveArea(area.otherCompany, "apple-ads-baska", "Başka şirketin alanı", "apple_ads", project.other, "campaign", 0), companyId: company.b },
      {
        ...liveArea(area.otherArchivedSpent, "eski-alan-harcamali", "Eski alan harcamalı", "meta", project.other, "campaign", 1),
        companyId: company.b,
        status: "archived",
        archivedAt: NOW,
      },
      {
        ...liveArea(area.otherArchivedIdle, "eski-alan-bos", "Eski alan boş", "meta", project.other, "campaign", 2),
        companyId: company.b,
        status: "archived",
        archivedAt: NOW,
      },
      { ...liveArea(area.otherDraft, "yeni-alan", "Yeni alan", "tiktok", project.other, "campaign", 3), companyId: company.b, status: "draft" },
    ]);
    const seen = { firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27", channel: "apple_ads", projectId: project.a, areaId: area.a };
    await db.insert(businessCampaigns).values([
      { id: campaign.korfez, companyId: company.a, sourceId: source.appleA, externalId: "1500000001", name: "Körfez ülkeleri", ...seen },
      { id: campaign.abd, companyId: company.a, sourceId: source.appleA, externalId: "1500000002", name: "ABD genel arama", ...seen },
      { id: campaign.marka, companyId: company.a, sourceId: source.appleA, externalId: "1500000003", name: "Marka aramaları", brandSearch: true, ...seen },
    ]);
    await db.insert(roadmapItems).values([
      { id: item.blackFriday, companyId: company.a, kind: "campaign", title: "Black Friday 2026", status: "active" },
      { id: item.release, companyId: company.a, kind: "release", title: "Örnek 2.0", status: "in_progress" },
    ]);
    await db.insert(businessBudgets).values([
      { id: budget.aOct, companyId: company.a, areaId: area.a, month: "2026-10", amountCents: usd(3500), status: "approved", decidedByUserId: users.owner, decidedAt: new Date("2026-09-29T10:00:00Z") },
      { id: budget.aNov, companyId: company.a, areaId: area.a, month: "2026-11", amountCents: usd(4500), status: "approved", decidedByUserId: users.owner, decidedAt: new Date("2026-10-30T10:00:00Z") },
      { companyId: company.a, areaId: area.a, month: "2026-11", amountCents: usd(4000), status: "superseded" },
      // Area B has no November budget: October's carries over ("önceki ayın bütçesi", §13.3 item 4).
      { id: budget.bOct, companyId: company.a, areaId: area.b, month: "2026-10", amountCents: usd(2500), status: "approved", decidedByUserId: users.owner, decidedAt: new Date("2026-07-29T10:00:00Z") },
      { id: budget.creativeNov, companyId: company.a, areaId: area.creative, month: "2026-11", amountCents: usd(800), status: "approved", decidedByUserId: users.owner, decidedAt: new Date("2026-10-30T11:00:00Z") },
      { companyId: company.a, areaId: area.store, month: "2026-11", amountCents: usd(300), status: "approved", decidedByUserId: users.owner, decidedAt: new Date("2026-10-30T11:00:00Z") },
      { companyId: company.a, areaId: area.content, month: "2026-11", amountCents: usd(1000), status: "approved", decidedByUserId: users.owner, decidedAt: new Date("2026-10-30T11:00:00Z") },
      { id: budget.aDec, companyId: company.a, areaId: area.a, month: "2026-12", amountCents: usd(6000), status: "requested", reason: "Kârlı kampanyalar tavana takılıyor", requestedByUserId: users.decider, requestedAt: NOW },
      { companyId: company.a, areaId: area.creative, month: "2026-12", amountCents: usd(1000), status: "draft", reason: "Yılbaşı videosu için", draftedByAgentId: agent.reader },
      { companyId: company.b, areaId: area.otherCompany, month: "2026-11", amountCents: usd(100), status: "approved", decidedByUserId: users.ownerB, decidedAt: NOW },
      { companyId: company.b, areaId: area.otherArchivedSpent, month: "2026-10", amountCents: usd(50), status: "approved", decidedByUserId: users.ownerB, decidedAt: NOW },
    ]);
    // The December request's card is open (the link names its area only through its budget).
    card.request = { ...(await pendingCard(company.a, "Bütçe isteği: Apple Ads · Örnek uygulama A · Aralık 2026")), linkId: card.request.linkId };
    await db.insert(businessDecisionLinks).values({
      id: card.request.linkId,
      companyId: company.a,
      kind: "budget_request",
      interactionId: card.request.interactionId,
      issueId: card.request.issueId,
      budgetId: budget.aDec,
      month: "2026-12",
      openedByActorType: "user",
      openedById: users.decider,
    });

    const lastSevenA = [...Array(6).fill("15333.3333333"), "15333.3333336"];
    const lastSevenB = [...Array(6).fill("8333.3333333"), "8333.3333336"];
    const campaignOfA = (day: number) => (day >= 21 ? campaign.korfez : day === 20 ? campaign.marka : day >= 2 ? campaign.abd : null);
    await db.insert(businessLedgerEntries).values([
      // Apple Ads · A: 4.180 $ through 27 Nov, last 7 days 1.073,33 $ (pace 153,33 $/day).
      ...areaRows({ areaId: area.a, projectId: project.a, sourceId: source.appleA }, usd(4180), 27, lastSevenA, "15000", campaignOfA),
      // Apple Ads · B: 2.240 $ through 25 Nov, last 7 days 583,33 $.
      ...areaRows({ areaId: area.b, projectId: project.b, sourceId: source.appleB }, usd(2240), 25, lastSevenB, "9000"),
      // Kreatif üretim 610 $; its last 7 days hold 163,33 $ (Black Friday's video).
      ledgerRow({ day: nov(5), areaId: area.creative, projectId: project.a, usdCents: usd(380), category: "creative" }),
      ledgerRow({ day: nov(24), areaId: area.creative, projectId: project.b, usdCents: "16333.3333334", category: "creative", roadmapItemId: item.blackFriday }),
      ledgerRow({ day: nov(10), areaId: area.creative, projectId: project.b, usdCents: "6666.6666666", category: "creative" }),
      ledgerRow({ day: nov(8), areaId: area.store, projectId: project.a, usdCents: usd(120), category: "store_page" }),
      // Rows that never count: voided, after asOfDay; October counts only for October.
      ledgerRow({ day: nov(15), areaId: area.a, projectId: project.a, usdCents: usd(999), voided: true }),
      ledgerRow({ day: nov(28), areaId: area.a, projectId: project.a, usdCents: usd(999), sourceId: source.appleA }),
      ledgerRow({ day: "2026-10-10", areaId: area.a, projectId: project.a, usdCents: usd(3000), sourceId: source.appleA }),
      // Ad spend without an area ("Alana bağlı değil"): of no product, a pair no live Apple Ads area holds, so it stays out
      // of every area (decision B of the phase-1b review counts a pair's unassigned rows in its only live area).
      ledgerRow({ day: nov(12), areaId: null, projectId: null, usdCents: usd(50), sourceId: source.appleA }),
      // Company B: its own area and an archived area that still spent in November.
      ledgerRow({ companyId: company.b, day: nov(20), areaId: area.otherCompany, projectId: project.other, usdCents: usd(70), sourceId: source.appleOther }),
      ledgerRow({ companyId: company.b, day: nov(9), areaId: area.otherArchivedSpent, projectId: project.other, usdCents: usd(60), category: "ad_spend" }),
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("builds the sample month from database rows: A 4.640 $, B 2.656,67 $ Aşacak, totals 8.096,67 $ with two areas over", async () => {
    const view = await budgetsAs(actors.owner);
    expect(view).toMatchObject({ month: "2026-11", asOfDay: "2026-11-27", daysInMonth: 30, daysElapsed: 27, monthElapsedPercent: "90", history: [] });
    expect(view.areas.map((entry) => entry.areaId)).toEqual([area.a, area.b, area.creative, area.store, area.content]);

    const a = areaOf(view, area.a);
    expect(a).toMatchObject({
      name: "Apple Ads · Örnek uygulama A",
      projectName: "Örnek uygulama A",
      status: "active",
      returnMeasure: "campaign",
      plan: { budgetId: budget.aNov, amountCents: usd(4500), carriedOverFrom: null, decidedAt: "2026-10-30T10:00:00.000Z", decidedByName: "Sahip" },
      spentCents: usd(4180),
      spentPercent: "93",
      dataThroughDay: "2026-11-27",
      missingDays: 0,
      paceCentsPerDay: "15333.3333333",
      forecastCents: usd(4640),
      forecastPercent: "103",
      paceStatus: "will_exceed",
      overByCents: usd(140),
      fillDay: "2026-11-30",
      filled: false,
      warn: true,
      cardNeeded: true,
      deciders: { budget: "owners", marketing: [{ userId: users.decider, name: "Karar veren 1" }] },
    });
    expect(formatMoneyCents(a.forecastCents, { locale: "tr" })).toBe(`4.640${NBSP}$`);

    const b = areaOf(view, area.b);
    expect(b).toMatchObject({
      plan: { budgetId: budget.bOct, amountCents: usd(2500), carriedOverFrom: "2026-10" },
      spentCents: usd(2240),
      spentPercent: "90",
      dataThroughDay: "2026-11-25",
      missingDays: 2,
      forecastCents: "265666.6666667",
      paceStatus: "will_exceed",
      overByCents: "15666.6666667",
      fillDay: "2026-11-29",
      warn: true,
    });
    expect(formatMoneyCents(b.forecastCents, { locale: "tr", decimals: 2 })).toBe(`2.656,67${NBSP}$`);

    expect(areaOf(view, area.creative)).toMatchObject({
      spentCents: usd(610), spentPercent: "76", forecastCents: usd(680), forecastPercent: "85", paceStatus: "on_track", warn: false, cardNeeded: false,
      // Kreatif's own room has no decider, so its owners make in-budget decisions (as routing does).
      deciders: { budget: "owners", marketing: [{ userId: users.owner, name: "Sahip" }] },
    });
    expect(areaOf(view, area.store)).toMatchObject({ spentCents: usd(120), forecastCents: usd(120), spentPercent: "40", paceStatus: "under", warn: false });
    expect(areaOf(view, area.content)).toMatchObject({ spentCents: usd(0), forecastCents: usd(0), paceStatus: "not_started", fillDay: null });

    expect(view.totals).toEqual({
      planCents: usd(9100), spentCents: usd(7150), forecastCents: "809666.6666667", spentPercent: "79", areasOver: 2,
      approvedCount: 4, areaCount: 5, underByCents: "100333.3333333",
    });
    expect(formatMoneyCents(view.totals.forecastCents, { locale: "tr", decimals: 2 })).toBe(`8.096,67${NBSP}$`);
    expect(view.unmapped).toEqual({ spentCents: usd(50) });
  });

  it("splits each area's spend into ad campaigns, Paperclip campaigns and other entries", async () => {
    const view = await budgetsAs(actors.owner);
    // Phase-2 integration: each campaign child carries Getiri's verdict (business-finance-returns-routes.test.ts compares
    // them with the Getiri rows); this fixture has no cohorts or screens, so every campaign is still "Erken".
    expect(areaOf(view, area.a).children).toEqual([
      { kind: "ad_campaign", id: campaign.abd, name: "ABD genel arama", brandSearch: false, spentCents: usd(2700), verdict: "early" },
      { kind: "ad_campaign", id: campaign.korfez, name: "Körfez ülkeleri", brandSearch: false, spentCents: "107333.3333334", verdict: "early" },
      { kind: "ad_campaign", id: campaign.marka, name: "Marka aramaları", brandSearch: true, spentCents: usd(150), verdict: "early" },
      // Review 1b #10: the rest has a label (the screen words it by kind; the name is the Turkish fallback).
      { kind: "entries", id: null, name: "Diğer kayıtlar", spentCents: "25666.6666666" },
    ]);
    expect(areaOf(view, area.creative).children).toEqual([
      { kind: "paperclip_campaign", id: item.blackFriday, name: "Black Friday 2026", spentCents: "16333.3333334", verdict: "early" },
      { kind: "entries", id: null, name: "Diğer kayıtlar", spentCents: "44666.6666666" },
    ]);
    expect(areaOf(view, area.content).children).toEqual([]);
  });

  it("shows the next month's draft and open request with its card, and the open cards of each area", async () => {
    const view = await budgetsAs(actors.owner);
    const a = areaOf(view, area.a);
    expect(a.next).toMatchObject({
      month: "2026-12",
      draft: null,
      approved: null,
      requested: { budgetId: budget.aDec, amountCents: usd(6000), status: "requested", interactionId: card.request.interactionId },
    });
    // Each open card names its own month (review 1b #8).
    expect(a.openLinks).toEqual([
      { linkId: card.request.linkId, kind: "budget_request", interactionId: card.request.interactionId, state: "open", month: "2026-12" },
    ]);
    expect(areaOf(view, area.creative).next).toMatchObject({
      draft: { amountCents: usd(1000), status: "draft", reason: "Yılbaşı videosu için", draftedByAgentName: "Büyüme analisti" },
      requested: null,
    });
  });

  it("settles ended cards first: an expired request is a draft again on Bütçe and no longer blocks the owner", async () => {
    const endedRequest = async (areaId: string, month: string) => {
      const opened = await pendingCard(company.a, `Bütçe isteği · ${month}`);
      await db.update(issueThreadInteractions).set({ status: "expired" }).where(eq(issueThreadInteractions.id, opened.interactionId));
      const [requested] = await db
        .insert(businessBudgets)
        .values({ companyId: company.a, areaId, month, amountCents: usd(700), status: "requested", requestedByUserId: users.decider, requestedAt: NOW })
        .returning({ id: businessBudgets.id });
      const [link] = await db
        .insert(businessDecisionLinks)
        .values({
          companyId: company.a, kind: "budget_request", interactionId: opened.interactionId, issueId: opened.issueId,
          budgetId: requested!.id, areaId, month, openedByActorType: "user", openedById: users.decider,
        })
        .returning({ id: businessDecisionLinks.id });
      return { budgetId: requested!.id, linkId: link!.id };
    };
    const linkState = async (linkId: string) =>
      (await db.select({ state: businessDecisionLinks.state }).from(businessDecisionLinks).where(eq(businessDecisionLinks.id, linkId)))[0]?.state;

    // GET /budgets: the card of Mağaza's April request expired, so April shows a draft and no open card.
    const april = await endedRequest(area.store, "2027-04");
    const march = await budgetsAs(actors.owner, "?month=2027-03");
    expect(await linkState(april.linkId)).toBe("expired");
    expect(areaOf(march, area.store).next).toMatchObject({ requested: null, draft: { budgetId: april.budgetId, status: "draft" } });
    expect(areaOf(march, area.store).openLinks).toEqual([]);

    // PUT: İçerik's May request ended the same way; the owner's direct approval is not refused with budget_request_open.
    const may = await endedRequest(area.content, "2027-05");
    const res = await request(app(actors.owner)).put(`${base()}/budgets/areas/${area.content}/months/2027-05`).send({ amountCents: usd(900) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await linkState(may.linkId)).toBe("expired");
  });

  it("counts the same areas over budget on GET /access as on Bütçe", async () => {
    const res = await request(app(actors.owner)).get(`${base()}/access`);
    expect(res.status).toBe(200);
    expect((res.body as BusinessFinanceAccess).counts?.areasOver).toBe(2);
    const decider = await request(app(actors.decider)).get(`${base()}/access`);
    expect((decider.body as BusinessFinanceAccess).counts?.areasOver).toBe(2);
    const loaded = await loadBusinessBudgetMonth(db, { companyId: company.a, settings: null, now: NOW });
    expect(loaded.totals.areasOver).toBe(2);
  });

  it("stops asking for an overrun card while one is open, and asks again after it expired", async () => {
    const opened = await pendingCard(company.a, "Apple Ads · Örnek uygulama A bütçesi ay bitmeden dolacak");
    const [link] = await db
      .insert(businessDecisionLinks)
      .values({
        companyId: company.a,
        kind: "budget_overrun",
        interactionId: opened.interactionId,
        issueId: opened.issueId,
        areaId: area.a,
        month: "2026-11",
        openedByActorType: "agent",
        openedById: agent.reader,
      })
      .returning({ id: businessDecisionLinks.id });
    try {
      const a = areaOf(await budgetsAs(actors.owner), area.a);
      expect(a.cardNeeded).toBe(false);
      expect(a.paceStatus).toBe("will_exceed");
      expect(a.openLinks).toContainEqual({ linkId: link!.id, kind: "budget_overrun", interactionId: opened.interactionId, state: "open", month: "2026-11" });
      // Review 1b #8: December's view still lists November's unanswered card, named with its own month, so the screen
      // never takes it for December's card.
      const december = areaOf(await budgetsAs(actors.owner, "?month=2026-12"), area.a);
      expect(december.openLinks).toContainEqual({ linkId: link!.id, kind: "budget_overrun", interactionId: opened.interactionId, state: "open", month: "2026-11" });
      await db.update(businessDecisionLinks).set({ state: "expired" }).where(eq(businessDecisionLinks.id, link!.id));
      const again = areaOf(await budgetsAs(actors.owner), area.a);
      expect(again.cardNeeded).toBe(true);
      expect(again.openLinks.map((entry) => entry.linkId)).not.toContain(link!.id);
    } finally {
      await db.update(businessDecisionLinks).set({ state: "cancelled" }).where(eq(businessDecisionLinks.id, link!.id));
    }
  });

  it("reads a past month at its spend and a future month with the carried-over plan and no data", async () => {
    const october = await budgetsAs(actors.owner, "?month=2026-10");
    expect(areaOf(october, area.a)).toMatchObject({
      plan: { budgetId: budget.aOct, carriedOverFrom: null }, spentCents: usd(3000), forecastCents: usd(3000), paceStatus: "on_track", cardNeeded: false,
    });
    expect(areaOf(october, area.b)).toMatchObject({ plan: { budgetId: budget.bOct }, spentCents: usd(0), paceStatus: "not_started" });
    expect(areaOf(october, area.creative)).toMatchObject({ plan: null, paceStatus: "no_budget" });
    expect(october).toMatchObject({ daysElapsed: 31, monthElapsedPercent: "100", unmapped: null });
    expect(areaOf(october, area.a).next.approved).toMatchObject({ budgetId: budget.aNov });

    const december = await budgetsAs(actors.owner, "?month=2026-12");
    expect(areaOf(december, area.a)).toMatchObject({ plan: { budgetId: budget.aNov, carriedOverFrom: "2026-11" }, spentCents: usd(0), paceStatus: "not_started" });
    expect(december.daysElapsed).toBe(0);

    const bad = await request(app(actors.owner)).get(`${base()}/budgets?month=2026-13`);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("invalid_query");
  });

  it("opens Bütçe to owners, marketing deciders and authorized agents only, and only while the module is on", async () => {
    expect((await budgetsAs(actors.decider)).totals.areasOver).toBe(2);
    expect((await budgetsAs(actors.reader)).areas).toHaveLength(5);
    expect((await budgetsAs(actors.localBoard)).areas).toHaveLength(5);
    for (const actor of [actors.member, actors.viewer, actors.otherAgent, actors.readerScoped]) {
      const res = await request(app(actor)).get(`${base()}/budgets`);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("business_finance_forbidden");
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    await setEnabled(false);
    try {
      for (const actor of [actors.decider, actors.reader]) {
        const res = await request(app(actor)).get(`${base()}/budgets`);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe("business_finance_disabled");
      }
      expect((await budgetsAs(actors.owner)).areas).toHaveLength(5);
    } finally {
      await setEnabled(true);
    }
  });

  it("keeps the company boundary: no foreign reads, no foreign rows, and archived areas only with spend", async () => {
    for (const actor of [actors.ownerB, actors.agentB]) {
      const res = await request(app(actor)).get(`${base()}/budgets`);
      expect(res.status).toBe(403);
    }
    const unknown = await request(app(actors.localBoard)).get(`${base(randomUUID())}/budgets`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("not_found");

    const viewB = await budgetsAs(actors.ownerB, "", company.b);
    // B's live area, its draft area, and the archived area that still spent in November; never A's rows.
    expect(viewB.areas.map((entry) => entry.areaId)).toEqual([area.otherCompany, area.otherArchivedSpent, area.otherDraft]);
    // Over its carried-over plan, yet no overrun card is asked for an archived area.
    expect(areaOf(viewB, area.otherArchivedSpent)).toMatchObject({
      status: "archived", spentCents: usd(60), paceStatus: "will_exceed", cardNeeded: false, plan: { carriedOverFrom: "2026-10" },
    });
    expect(areaOf(viewB, area.otherDraft)).toMatchObject({ status: "draft", plan: null, paceStatus: "no_budget" });
    expect(viewB.totals).toMatchObject({ spentCents: usd(130), areaCount: 3, areasOver: 1 });
    expect(viewB.unmapped).toBeNull();
    const viewA = await budgetsAs(actors.owner);
    expect(viewA.areas.map((entry) => entry.areaId)).not.toContain(area.otherCompany);
  });

  it("lets only the owner approve a budget directly, with every refusal coded", async () => {
    const put = (actor: Actor, areaId: string, month: string, body: unknown) =>
      request(app(actor)).put(`${base()}/budgets/areas/${areaId}/months/${month}`).send(body as object);
    const valid = { amountCents: usd(820) };
    const logged = (await budgetActivity("business_finance.budget_set")).length;

    const decider = await put(actors.decider, area.creative, "2026-11", valid);
    expect([decider.status, decider.body.code]).toEqual([403, "business_finance_owner_required"]);
    const reader = await put(actors.reader, area.creative, "2026-11", valid);
    expect([reader.status, reader.body.code]).toEqual([403, "business_finance_agent_forbidden"]);
    const member = await put(actors.member, area.creative, "2026-11", valid);
    expect([member.status, member.body.code]).toEqual([403, "business_finance_owner_required"]);
    expect((await put(actors.viewer, area.creative, "2026-11", valid)).status).toBe(403);
    expect((await put(actors.ownerB, area.creative, "2026-11", valid)).status).toBe(403);

    const malformedArea = await put(actors.owner, "not-an-area", "2026-11", valid);
    expect([malformedArea.status, malformedArea.body.code]).toEqual([404, "not_found"]);
    for (const month of ["2026-13", "2026-1", "kasim"]) {
      const res = await put(actors.owner, area.creative, month, valid);
      expect([res.status, res.body.code]).toEqual([400, "invalid_query"]);
    }
    expect((await put(actors.owner, area.creative, "2026-11", { amountCents: "-1" })).status).toBe(400);
    expect((await put(actors.owner, area.creative, "2026-11", { ...valid, extra: true })).status).toBe(400);
    for (const areaId of [randomUUID(), area.otherCompany]) {
      const res = await put(actors.owner, areaId, "2026-11", valid);
      expect([res.status, res.body.code]).toEqual([404, "not_found"]);
    }
    const past = await put(actors.owner, area.creative, "2026-10", valid);
    expect([past.status, past.body.code]).toEqual([422, "budget_month_past"]);
    const requested = await put(actors.owner, area.a, "2026-12", { amountCents: usd(5000) });
    expect([requested.status, requested.body.code]).toEqual([409, "budget_request_open"]);

    const archivedId = randomUUID();
    await db.insert(businessAreas).values({
      id: archivedId, companyId: company.a, key: "eski-meta", name: "Eski Meta", channel: "meta", projectId: project.a,
      returnMeasure: "campaign", status: "archived", archivedAt: NOW,
    });
    const archived = await put(actors.owner, archivedId, "2026-11", valid);
    expect([archived.status, archived.body.code]).toEqual([409, "area_archived"]);
    // No refusal wrote anything.
    expect((await budgetActivity("business_finance.budget_set")).length).toBe(logged);
  });

  it("approves directly: supersedes the month's budget, follows a carried plan, activates a draft area and skips a no-op", async () => {
    const put = (areaId: string, month: string, body: unknown) =>
      request(app(actors.owner)).put(`${base()}/budgets/areas/${areaId}/months/${month}`).send(body as object);
    // The 80 % rule (§4.3 item 5): Kreatif's forecast of 680 $ is exactly 80 % of 850 $ ("Yolunda") and below 80 % of 851 $.
    const first = await put(area.creative, "2026-11", { amountCents: usd(850), note: "Yılbaşı hazırlığı" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const set = first.body as BusinessBudgetView;
    expect(set).toMatchObject({ areaId: area.creative, month: "2026-11", amountCents: usd(850), status: "approved", reason: "Yılbaşı hazırlığı", previousBudgetId: budget.creativeNov, decidedByUserId: users.owner });
    expect(areaOf(await budgetsAs(actors.owner), area.creative)).toMatchObject({ paceStatus: "on_track", forecastPercent: "80" });
    const second = await put(area.creative, "2026-11", { amountCents: usd(851) });
    expect(second.body.previousBudgetId).toBe(set.id);
    expect(areaOf(await budgetsAs(actors.owner), area.creative)).toMatchObject({ paceStatus: "under", plan: { budgetId: second.body.id } });
    const statuses = await db
      .select({ id: businessBudgets.id, status: businessBudgets.status })
      .from(businessBudgets)
      .where(inArray(businessBudgets.id, [budget.creativeNov, set.id, second.body.id]));
    expect(Object.fromEntries(statuses.map((row) => [row.id, row.status]))).toEqual({
      [budget.creativeNov]: "superseded", [set.id]: "superseded", [second.body.id]: "approved",
    });

    // The same amount again is a no-op: same row, no activity.
    const before = (await budgetActivity("business_finance.budget_set")).length;
    const repeat = await put(area.creative, "2026-11", { amountCents: usd(851) });
    expect(repeat.body.id).toBe(second.body.id);
    expect((await budgetActivity("business_finance.budget_set")).length).toBe(before);

    // B had only October's budget: November's new budget follows it.
    const carried = await put(area.b, "2026-11", { amountCents: usd(2600) });
    expect(carried.body).toMatchObject({ previousBudgetId: budget.bOct, status: "approved" });
    expect(areaOf(await budgetsAs(actors.owner), area.b).plan).toMatchObject({ amountCents: usd(2600), carriedOverFrom: null, decidedByName: "Sahip" });

    // A draft area becomes active with its first budget, also for a later month.
    const draftArea = randomUUID();
    await db.insert(businessAreas).values({
      id: draftArea, companyId: company.a, key: "meta-deneme", name: "Meta (deneme)", channel: "meta", projectId: project.a,
      returnMeasure: "campaign", status: "draft", sortOrder: 9,
    });
    const firstBudget = await put(draftArea, "2027-01", { amountCents: usd(1500) });
    expect(firstBudget.body).toMatchObject({ previousBudgetId: null, month: "2027-01" });
    const activated = await db.select({ status: businessAreas.status }).from(businessAreas).where(eq(businessAreas.id, draftArea));
    expect(activated[0]?.status).toBe("active");

    const rows = await budgetActivity("business_finance.budget_set");
    expect(rows.length).toBe(before + 2);
    for (const row of rows) {
      expect(row).toMatchObject({ actorType: "user", actorId: users.owner, entityType: "business_budget" });
      expect(Object.keys(row.details ?? {}).sort()).toEqual(["areaId", "budgetId", "month", "previousBudgetId"]);
    }
    // Back to the sample plan for the tests that follow.
    await put(area.creative, "2026-11", { amountCents: usd(800) });
  });

  it("saves drafts for owners, marketing deciders and authorized agents, refusing an agent's numbers", async () => {
    const save = (actor: Actor, body: unknown) => request(app(actor)).put(`${base()}/budget-drafts`).send(body as object);
    const draft = { areaId: area.a, month: "2027-01", amountCents: usd(5200), reason: "Körfez kampanyası tavana takılıyor", expected: { newSubscribersPerMonth: 300, ratio60Min: "1.20" } };

    const byAgent = await save(actors.reader, draft);
    expect(byAgent.status, JSON.stringify(byAgent.body)).toBe(200);
    expect(byAgent.headers["cache-control"]).toBe("no-store");
    expect(byAgent.body).toMatchObject({ status: "draft", areaId: area.a, month: "2027-01", amountCents: usd(5200), draftedByAgentId: agent.reader, draftedByUserId: null, expected: { newSubscribersPerMonth: 300, ratio60Min: "1.20" }, previousBudgetId: budget.aNov });
    const agentRows = await budgetActivity("business_finance.budget_draft_saved");
    expect(agentRows).toEqual([
      expect.objectContaining({ actorType: "agent", actorId: agent.reader, agentId: agent.reader, entityId: byAgent.body.id, details: { budgetId: byAgent.body.id, areaId: area.a, roadmapItemId: null, month: "2027-01", byAgent: true } }),
    ]);
    // Saving the same draft again changes nothing.
    expect((await save(actors.reader, draft)).body.id).toBe(byAgent.body.id);
    expect((await budgetActivity("business_finance.budget_draft_saved")).length).toBe(1);

    for (const reason of ["Tavan 150 $ artsın", "٣ kampanya için"]) {
      const res = await save(actors.reader, { ...draft, reason });
      expect([res.status, res.body.code]).toEqual([422, "reason_has_numbers"]);
    }
    // A person's words may hold numbers; the person becomes the drafter (the draft is no longer an agent's).
    const byOwner = await save(actors.owner, { ...draft, amountCents: usd(5500), reason: "Aralık'ta 2 kampanya daha" });
    expect(byOwner.body).toMatchObject({ id: byAgent.body.id, amountCents: usd(5500), draftedByAgentId: null, draftedByUserId: users.owner });
    const byDecider = await save(actors.decider, { areaId: area.store, month: "2026-12", amountCents: usd(400) });
    expect(byDecider.body).toMatchObject({ draftedByUserId: users.decider, reason: null, expected: {} });

    // Viewed from December, January's draft is the next month's.
    const decemberView = await budgetsAs(actors.owner, "?month=2026-12");
    expect(areaOf(decemberView, area.a).next.draft).toMatchObject({ budgetId: byAgent.body.id, amountCents: usd(5500), draftedByAgentName: null });

    for (const actor of [actors.member, actors.otherAgent]) {
      const res = await save(actor, draft);
      expect([res.status, res.body.code]).toEqual([403, "business_finance_forbidden"]);
    }
    expect((await save(actors.viewer, draft)).status).toBe(403);
    expect((await save(actors.owner, { ...draft, roadmapItemId: item.blackFriday })).status).toBe(400);
    expect((await save(actors.owner, { areaId: area.a, amountCents: usd(1) })).status).toBe(400);
    const foreign = await save(actors.owner, { ...draft, areaId: area.otherCompany });
    expect([foreign.status, foreign.body.code]).toEqual([422, "link_not_in_company"]);
    const missing = await save(actors.owner, { ...draft, areaId: randomUUID() });
    expect([missing.status, missing.body.code]).toEqual([404, "not_found"]);
    const past = await save(actors.reader, { ...draft, month: "2026-10" });
    expect([past.status, past.body.code]).toEqual([422, "budget_month_past"]);
    const archivedId = randomUUID();
    await db.insert(businessAreas).values({
      id: archivedId, companyId: company.a, key: "eski-tiktok", name: "Eski TikTok", channel: "tiktok", projectId: project.b,
      returnMeasure: "campaign", status: "archived", archivedAt: NOW,
    });
    const archived = await save(actors.decider, { ...draft, areaId: archivedId });
    expect([archived.status, archived.body.code]).toEqual([409, "area_archived"]);

    await setEnabled(false);
    try {
      for (const actor of [actors.decider, actors.reader]) {
        const res = await save(actor, draft);
        expect([res.status, res.body.code]).toEqual([409, "business_finance_disabled"]);
      }
      expect((await save(actors.owner, draft)).status).toBe(200);
    } finally {
      await setEnabled(true);
    }
  });

  it("keeps one draft per Paperclip campaign and refuses roadmap items that are not live campaigns", async () => {
    const save = (actor: Actor, body: unknown) => request(app(actor)).put(`${base()}/budget-drafts`).send(body as object);
    const first = await save(actors.reader, { roadmapItemId: item.blackFriday, amountCents: usd(600), reason: "Kampanya hazırlığı" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ roadmapItemId: item.blackFriday, areaId: null, month: null, status: "draft" });
    const second = await save(actors.decider, { roadmapItemId: item.blackFriday, amountCents: usd(650) });
    expect(second.body).toMatchObject({ id: first.body.id, amountCents: usd(650), draftedByUserId: users.decider });
    const drafts = await db
      .select({ id: businessBudgets.id })
      .from(businessBudgets)
      .where(and(eq(businessBudgets.roadmapItemId, item.blackFriday), eq(businessBudgets.status, "draft")));
    expect(drafts).toHaveLength(1);
    const release = await save(actors.owner, { roadmapItemId: item.release, amountCents: usd(1) });
    expect([release.status, release.body.code]).toEqual([404, "not_found"]);
    const unknown = await save(actors.owner, { roadmapItemId: randomUUID(), amountCents: usd(1) });
    expect([unknown.status, unknown.body.code]).toEqual([404, "not_found"]);
  });

  it("copies a month's plans as drafts once, for the areas that have nothing in the target month", async () => {
    const copy = (actor: Actor, body: unknown) => request(app(actor)).post(`${base()}/budgets/copy-month`).send(body as object);
    const res = await copy(actors.owner, { fromMonth: "2026-11", toMonth: "2027-02" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    // The five sample areas each have a plan in November (B's own since the direct approval above).
    expect(res.body).toEqual({ created: 5 });
    const drafts = await db
      .select({ areaId: businessBudgets.areaId, amountCents: businessBudgets.amountCents, draftedByUserId: businessBudgets.draftedByUserId })
      .from(businessBudgets)
      .where(and(eq(businessBudgets.companyId, company.a), eq(businessBudgets.month, "2027-02"), eq(businessBudgets.status, "draft")));
    expect(Object.fromEntries(drafts.map((row) => [row.areaId, row.amountCents]))).toEqual({
      [area.a]: usd(4500), [area.b]: usd(2600), [area.creative]: usd(800), [area.store]: usd(300), [area.content]: usd(1000),
    });
    expect(drafts.every((row) => row.draftedByUserId === users.owner)).toBe(true);
    expect(await budgetActivity("business_finance.budgets_copied")).toEqual([
      expect.objectContaining({ actorType: "user", actorId: users.owner, entityId: company.a, details: { fromMonth: "2026-11", toMonth: "2027-02", created: 5 } }),
    ]);
    // Again: every area has a draft now, nothing is created and nothing is logged.
    expect((await copy(actors.decider, { fromMonth: "2026-11", toMonth: "2027-02" })).body).toEqual({ created: 0 });
    expect(await budgetActivity("business_finance.budgets_copied")).toHaveLength(1);

    // December: A has an open request, Kreatif and Mağaza drafts, so only B and İçerik get one. An agent may copy.
    const december = await copy(actors.reader, { fromMonth: "2026-11", toMonth: "2026-12" });
    expect(december.body).toEqual({ created: 2 });
    const byAgent = await db
      .select({ areaId: businessBudgets.areaId, amountCents: businessBudgets.amountCents })
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, company.a),
          eq(businessBudgets.month, "2026-12"),
          eq(businessBudgets.status, "draft"),
          eq(businessBudgets.draftedByAgentId, agent.reader),
          inArray(businessBudgets.areaId, [area.b, area.content]),
        ),
      );
    expect(Object.fromEntries(byAgent.map((row) => [row.areaId, row.amountCents]))).toEqual({ [area.b]: usd(2600), [area.content]: usd(1000) });

    const past = await copy(actors.owner, { fromMonth: "2026-09", toMonth: "2026-10" });
    expect([past.status, past.body.code]).toEqual([422, "budget_month_past"]);
    expect((await copy(actors.owner, { fromMonth: "2026-11", toMonth: "2026-11" })).status).toBe(400);
    for (const actor of [actors.member, actors.otherAgent]) {
      const refused = await copy(actor, { fromMonth: "2026-11", toMonth: "2027-03" });
      expect([refused.status, refused.body.code]).toEqual([403, "business_finance_forbidden"]);
    }
  });

  it("writes no amount, name or reason into any budget activity row and stops nothing", async () => {
    const rows = await db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.companyId, company.a),
          inArray(activityLog.action, ["business_finance.budget_set", "business_finance.budget_draft_saved", "business_finance.budgets_copied"]),
        ),
      );
    expect(new Set(rows.map((row) => row.action)).size).toBe(3);
    const allowed = new Set(["budgetId", "areaId", "roadmapItemId", "month", "previousBudgetId", "byAgent", "fromMonth", "toMonth", "created"]);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const month = /^\d{4}-\d{2}$/;
    for (const row of rows) {
      for (const [key, value] of Object.entries(row.details ?? {})) {
        expect(allowed.has(key), `${row.action}: ${key}`).toBe(true);
        // Only ids, months, a flag and a count: never an amount, a name or a reason (H11).
        const fine = value === null || typeof value === "boolean" || (key === "created" && Number.isInteger(value))
          || (typeof value === "string" && (uuid.test(value) || month.test(value)));
        expect(fine, `${row.action}: ${key}`).toBe(true);
      }
    }
    // H4: no budget write touched an agent, the agents stay idle.
    const agentStates = await db.select({ status: agents.status }).from(agents).where(eq(agents.companyId, company.a));
    expect(agentStates.every((row) => row.status === "idle")).toBe(true);
  });
});
