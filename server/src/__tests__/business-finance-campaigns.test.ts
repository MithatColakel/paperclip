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
  businessCampaigns,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMonthCloses,
  companies,
  companyMemberships,
  createDb,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import {
  normalizeCents,
  usdToCents,
  type BusinessBudgetsView,
  type BusinessCampaignListItem,
  type BusinessCampaignsResponse,
  type BusinessFinanceSummary,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCampaignRoutes } from "../routes/business-finance-campaigns.js";
import { businessFinanceSummaryRoutes } from "../routes/business-finance-summary.js";
import { loadBusinessUnmappedAdSpend } from "../services/business-finance/campaigns.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance), phase 2: ad campaign mapping (doc/business-finance.md §2.3.4, §6.4, §6.6.6, §4.1.4, §5.2, §12.1).
 *   - `GET /campaigns` lists the company's ad campaigns (never an Adapty screen, never another company's) with their
 *     mapping, the area their spend lands in by the batch writer's rule and this month's spend; owners and marketing
 *     deciders only, deciders while Finance is on.
 *   - `PATCH /campaigns/:id` maps a campaign to a live area of its own channel and product (409 `area_archived`, 422
 *     `area_channel_mismatch`, `campaign_not_in_area`, `link_not_in_company`), links a Paperclip campaign, sets the
 *     "Dikkat" mark, and (the owner only) the attribution key; the campaign's live spend rows move with it, closed
 *     months, voided rows and rows a person typed stay; activity carries ids, field names and a count only.
 *   - The month's ad spend without an area reaches the summary's attention list (`unmapped_spend`) with Bütçe's amount.
 *   - An area of a source-backed ad channel needs a product (422 `area_product_required`).
 * Synthetic companies, products, people, campaigns and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance campaign tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov (the current month is November), last complete day 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const usd = (amount: number) => usdToCents(amount);
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;
const CANONICAL_CENTS = /^-?\d+\.\d{7}$/;

describeEmbeddedPostgres("finance campaign mapping (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, viewer: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), other: randomUUID() };
  const source = { appleA: randomUUID(), appleB: randomUUID(), adaptyA: randomUUID(), appleOther: randomUUID() };
  const area = { a: randomUUID(), archived: randomUUID(), metaA: randomUUID(), creative: randomUUID(), oldB: randomUUID(), other: randomUUID() };
  const campaign = { c1: randomUUID(), c2: randomUUID(), c3: randomUUID(), c4: randomUUID(), screen: randomUUID(), other: randomUUID() };
  const item = { campaign: randomUUID(), release: randomUUID(), archived: randomUUID(), other: randomUUID() };
  const row = {
    r1: randomUUID(), r2: randomUUID(), r3: randomUUID(), r4: randomUUID(), r5: randomUUID(), r6: randomUUID(), r7: randomUUID(),
    r8: randomUUID(), r9: randomUUID(), r10: randomUUID(), r11: randomUUID(), r12: randomUUID(), r13: randomUUID(), rB: randomUUID(),
  };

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
    reader: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.reader },
    otherAgent: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.other },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    // The order of app.ts: the main finance router first, the phase-2 router after the phase-1b ones.
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceAreaRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceSummaryRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceCampaignRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;

  async function list(actor: Actor, query = "", companyId = company.a) {
    return request(app(actor)).get(`${base(companyId)}/campaigns${query}`);
  }
  async function listed(actor: Actor = actors.owner, query = ""): Promise<BusinessCampaignListItem[]> {
    const res = await list(actor, query);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body as BusinessCampaignsResponse).campaigns;
  }
  async function patch(actor: Actor, campaignId: string, body: unknown, companyId = company.a) {
    return request(app(actor)).patch(`${base(companyId)}/campaigns/${campaignId}`).send(body as object);
  }
  function expectCode(res: request.Response, status: number, code: string | undefined, label = "") {
    expect(res.status, `${label} ${JSON.stringify(res.body)}`).toBe(status);
    expect(res.headers["cache-control"], label).toBe("no-store");
    if (code) expect(res.body.code, label).toBe(code);
    else if (status === 400) expect(res.body.error, label).toBe("Validation error");
  }
  async function campaignRow(id: string) {
    return (await db.select().from(businessCampaigns).where(eq(businessCampaigns.id, id)))[0]!;
  }
  async function areasOf(ids: string[]): Promise<Record<string, string | null>> {
    const rows = await db
      .select({ id: businessLedgerEntries.id, areaId: businessLedgerEntries.areaId })
      .from(businessLedgerEntries)
      .where(inArray(businessLedgerEntries.id, ids));
    return Object.fromEntries(rows.map((entry) => [entry.id, entry.areaId]));
  }
  async function mappedActivity() {
    return db
      .select({ actorId: activityLog.actorId, entityType: activityLog.entityType, entityId: activityLog.entityId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "business_finance.campaign_mapped")))
      .orderBy(activityLog.createdAt);
  }
  async function summary(query = ""): Promise<BusinessFinanceSummary> {
    const res = await request(app(actors.owner)).get(`${base()}/summary${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessFinanceSummary;
  }
  async function budgets(query = ""): Promise<BusinessBudgetsView> {
    const res = await request(app(actors.owner)).get(`${base()}/budgets${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessBudgetsView;
  }

  /** An ad-spend row as the batch writer (or, with `entryKind: "manual"`, a person) stores it. */
  function spend(fields: {
    id: string;
    day: string;
    dollars: number;
    sourceId: string | null;
    projectId: string;
    campaignId: string | null;
    areaId: string | null;
    companyId?: string;
    entryKind?: "source" | "replacement" | "manual";
    voided?: boolean;
    replacesEntryId?: string;
  }) {
    const entryKind = fields.entryKind ?? "source";
    return {
      id: fields.id,
      companyId: fields.companyId ?? company.a,
      day: fields.day,
      direction: "expense",
      category: "ad_spend",
      entryKind,
      areaId: fields.areaId,
      projectId: fields.projectId,
      businessCampaignId: fields.campaignId,
      sourceId: fields.sourceId,
      amountCents: usd(fields.dollars),
      currency: "USD",
      fxRate: "1",
      usdCents: usd(fields.dollars),
      dedupeKey: entryKind === "source" ? `src:${fields.sourceId}:l:${randomUUID()}` : `manual:${randomUUID()}`,
      writerKind: entryKind === "source" ? "device" : "user",
      enteredByUserId: entryKind === "source" ? null : users.owner,
      replacesEntryId: fields.replacesEntryId ?? null,
      ...(fields.voided ? { voidedAt: NOW, voidedByUserId: users.owner, voidReason: "Yanlış satır" } : {}),
    };
  }
  const deviceSource = (id: string, companyId: string, projectId: string, key: string) => ({
    id,
    companyId,
    key,
    name: `Apple Ads · ${key}`,
    mode: "device_push",
    service: "apple_ads",
    projectId,
    connectionStatus: "connected",
    lastDataDay: "2026-11-27",
    connectedAt: NOW,
    lastSuccessAt: NOW,
  });
  const areaRow = (id: string, companyId: string, key: string, channel: string, projectId: string | null, status = "active") => ({
    id,
    companyId,
    key,
    name: `Alan ${key}`,
    channel,
    projectId,
    returnMeasure: channel === "creative" ? "not_measured" : "campaign",
    status,
    ...(status === "archived" ? { archivedAt: NOW } : {}),
  });
  const adCampaign = (id: string, sourceId: string, externalId: string, name: string, projectId: string, extra: Record<string, unknown> = {}) => ({
    id,
    companyId: company.a,
    sourceId,
    kind: "ad_campaign",
    externalId,
    name,
    channel: "apple_ads",
    projectId,
    countries: ["DE", "TR"],
    firstSeenDay: "2026-10-01",
    lastSeenDay: "2026-11-27",
    ...extra,
  });

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-campaigns-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `C${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values(
      (Object.keys(users) as Array<keyof typeof users>).map((key) => ({
        id: users[key],
        name: `Kişi ${key}`,
        email: `${key}@example.test`,
        createdAt: NOW,
        updatedAt: NOW,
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
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.other, companyId: company.b, name: "Başka uygulama" },
    ]);
    // The marketing room's decider maps campaigns; owners always may.
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessDataSources).values([
      deviceSource(source.appleA, company.a, project.a, "apple-ads-a"),
      deviceSource(source.appleB, company.a, project.b, "apple-ads-b"),
      deviceSource(source.appleOther, company.b, project.other, "apple-ads-baska"),
      {
        id: source.adaptyA,
        companyId: company.a,
        key: "adapty-a",
        name: "Adapty · a",
        mode: "server_pull",
        service: "adapty",
        projectId: project.a,
        connectionStatus: "connected",
        lastDataDay: "2026-11-27",
        connectedAt: NOW,
        lastSuccessAt: NOW,
      },
    ]);
    await db.insert(businessAreas).values([
      areaRow(area.a, company.a, "apple-ads-a", "apple_ads", project.a),
      areaRow(area.archived, company.a, "eski-apple-ads-a", "apple_ads", project.a, "archived"),
      areaRow(area.metaA, company.a, "meta-a", "meta", project.a),
      areaRow(area.creative, company.a, "kreatif", "creative", null),
      areaRow(area.oldB, company.a, "eski-apple-ads-b", "apple_ads", project.b, "archived"),
      areaRow(area.other, company.b, "apple-ads-baska", "apple_ads", project.other),
    ]);
    await db.insert(businessCampaigns).values([
      adCampaign(campaign.c1, source.appleA, "1500000101", "Örnek kampanya bir", project.a),
      adCampaign(campaign.c2, source.appleA, "1500000102", "Örnek kampanya iki", project.a, { areaId: area.archived }),
      adCampaign(campaign.c3, source.appleB, "1500000103", "Örnek kampanya üç", project.b),
      adCampaign(campaign.c4, source.appleB, "1500000104", "Örnek kampanya dört", project.b, { countries: [] }),
      {
        id: campaign.screen,
        companyId: company.a,
        sourceId: source.adaptyA,
        kind: "adapty_screen",
        externalId: "placement-ornek",
        screenFilter: "placement_id",
        name: "Örnek ekran",
        channel: "adapty",
        projectId: project.a,
      },
      { ...adCampaign(campaign.other, source.appleOther, "1500000901", "Başka kampanya", project.other), companyId: company.b },
    ]);
    await db.insert(roadmapItems).values([
      { id: item.campaign, companyId: company.a, kind: "campaign", title: "Örnek kampanya dönemi", status: "active" },
      { id: item.release, companyId: company.a, kind: "release", title: "Örnek 2.0", status: "in_progress" },
      { id: item.archived, companyId: company.a, kind: "campaign", title: "Eski kampanya dönemi", status: "active", archivedAt: NOW },
      { id: item.other, companyId: company.b, kind: "campaign", title: "Başka kampanya dönemi", status: "active" },
    ]);
    await db.insert(businessMonthCloses).values({ companyId: company.a, month: "2026-10", state: "closed", closedAt: NOW, closedByUserId: users.owner });
    await db.insert(businessLedgerEntries).values([
      // c1 (product A): in its default area, a closed month's row, a voided row and its replacement, one row the default
      // rule counts while it still has no area, and a row a person typed with the campaign on it.
      spend({ id: row.r1, day: nov(3), dollars: 100, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c1, areaId: area.a }),
      spend({ id: row.r2, day: nov(4), dollars: 150, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c1, areaId: area.a }),
      spend({ id: row.r3, day: "2026-10-20", dollars: 300, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c1, areaId: area.archived }),
      spend({ id: row.r4, day: nov(5), dollars: 999, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c1, areaId: area.archived, voided: true }),
      spend({ id: row.r5, day: nov(10), dollars: 25, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c1, areaId: area.a, entryKind: "replacement", replacesEntryId: row.r4 }),
      spend({ id: row.r6, day: nov(11), dollars: 70, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c1, areaId: null }),
      spend({ id: row.r13, day: nov(12), dollars: 80, sourceId: null, projectId: project.a, campaignId: campaign.c1, areaId: area.archived, entryKind: "manual" }),
      // c2 is mapped to the archived area: one row there, one without an area. Phase-2 integration (2026-11-29): a
      // mapping to an archived area takes no spend, so product A's live area counts that row by decision B's default.
      spend({ id: row.r7, day: nov(6), dollars: 60, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c2, areaId: area.archived }),
      spend({ id: row.r8, day: nov(7), dollars: 40, sourceId: source.appleA, projectId: project.a, campaignId: campaign.c2, areaId: null }),
      // Product B has no live Apple Ads area: c3's rows and a row without a campaign have no area.
      spend({ id: row.r9, day: nov(8), dollars: 200, sourceId: source.appleB, projectId: project.b, campaignId: campaign.c3, areaId: null }),
      spend({ id: row.r10, day: nov(28), dollars: 999, sourceId: source.appleB, projectId: project.b, campaignId: campaign.c3, areaId: null }),
      spend({ id: row.r11, day: nov(9), dollars: 30, sourceId: source.appleB, projectId: project.b, campaignId: null, areaId: null }),
      spend({ id: row.r12, day: "2026-10-15", dollars: 50, sourceId: source.appleB, projectId: project.b, campaignId: campaign.c3, areaId: null }),
      // Another company's spend never counts here.
      spend({ id: row.rB, companyId: company.b, day: nov(3), dollars: 500, sourceId: source.appleOther, projectId: project.other, campaignId: campaign.other, areaId: null }),
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("lists the company's ad campaigns with their mapping, the area their spend lands in and this month's spend", async () => {
    const res = await list(actors.owner);
    expectCode(res, 200, undefined);
    const campaigns = (res.body as BusinessCampaignsResponse).campaigns;
    // The biggest spender of November (1–27) first; never the Adapty screen, never company B's campaign.
    expect(campaigns.map((entry) => entry.id)).toEqual([campaign.c1, campaign.c3, campaign.c2, campaign.c4]);
    expect(campaigns[0]).toEqual({
      id: campaign.c1,
      kind: "ad_campaign",
      externalId: "1500000101",
      name: "Örnek kampanya bir",
      channel: "apple_ads",
      projectId: project.a,
      areaId: null,
      // Not mapped: its spend lands in the single live Apple Ads area of product A (§6.6.6).
      resolvedAreaId: area.a,
      roadmapItemId: null,
      brandSearch: false,
      attributionKey: null,
      countries: ["DE", "TR"],
      firstSeenDay: "2026-10-01",
      lastSeenDay: "2026-11-27",
      // 100 + 150 + the replacement's 25 + 70 without an area + the typed 80 (voided, October and 28 Nov left out).
      monthSpendCents: usd(425),
    } satisfies BusinessCampaignListItem);
    const byId = new Map(campaigns.map((entry) => [entry.id, entry]));
    // Mapped to an archived area: its new spend lands in product A's live area, as the batch writer writes it (phase-2
    // integration, 2026-11-29; it used to resolve to the archived area).
    expect(byId.get(campaign.c2)).toMatchObject({ areaId: area.archived, resolvedAreaId: area.a, monthSpendCents: usd(100) });
    expect(byId.get(campaign.c3)).toMatchObject({ areaId: null, resolvedAreaId: null, monthSpendCents: usd(200) });
    expect(byId.get(campaign.c4)).toMatchObject({ areaId: null, resolvedAreaId: null, monthSpendCents: normalizeCents("0"), countries: [] });
    for (const entry of campaigns) expect(entry.monthSpendCents).toMatch(CANONICAL_CENTS);

    // Marketing deciders read the same list.
    expect((await listed(actors.decider)).map((entry) => entry.id)).toEqual(campaigns.map((entry) => entry.id));
    // Filters: the campaigns whose spend lands in no area; one source's campaigns; empty values are absent.
    expect((await listed(actors.owner, "?unmapped=true")).map((entry) => entry.id)).toEqual([campaign.c3, campaign.c4]);
    expect((await listed(actors.owner, `?sourceId=${source.appleB}`)).map((entry) => entry.id)).toEqual([campaign.c3, campaign.c4]);
    expect((await listed(actors.owner, `?sourceId=${source.appleB.toUpperCase()}&unmapped=`)).map((entry) => entry.id)).toEqual([campaign.c3, campaign.c4]);
    expect(await listed(actors.owner, `?sourceId=${source.appleOther}`)).toEqual([]);
    expect((await listed(actors.owner, "?sourceId=&unmapped=")).length).toBe(4);
    for (const bad of ["?sourceId=not-a-uuid", "?unmapped=yes", `?sourceId=${source.appleA}&sourceId=${source.appleB}`]) {
      const refused = await list(actors.owner, bad);
      expectCode(refused, 400, "invalid_query", bad);
      expect(refused.body.details.issues.length, bad).toBeGreaterThan(0);
    }
  });

  it("opens the campaigns to owners and marketing deciders only, deciders while Finance is on", async () => {
    for (const [actor, code] of [
      [actors.reader, "business_finance_agent_forbidden"],
      [actors.otherAgent, "business_finance_agent_forbidden"],
      [actors.member, "business_finance_forbidden"],
      [actors.viewer, "business_finance_forbidden"],
    ] as const) {
      expectCode(await list(actor), 403, code, `list ${code}`);
    }
    for (const [actor, code] of [
      [actors.reader, "business_finance_agent_forbidden"],
      [actors.otherAgent, "business_finance_agent_forbidden"],
      [actors.member, "business_finance_forbidden"],
    ] as const) {
      expectCode(await patch(actor, campaign.c4, { brandSearch: true }), 403, code, `patch ${code}`);
    }
    // A viewer never writes (company access), and another company's owner never reads company A.
    expectCode(await patch(actors.viewer, campaign.c4, { brandSearch: true }), 403, undefined, "viewer patch");
    expectCode(await list(actors.ownerB), 403, undefined, "owner of B on A");
    expectCode(await patch(actors.ownerB, campaign.c4, { brandSearch: true }), 403, undefined, "owner of B patches A");
    // Company boundary: B's own path does not reach A's campaign, and A's path does not reach B's campaign.
    expectCode(await patch(actors.ownerB, campaign.c4, { brandSearch: true }, company.b), 404, "not_found", "A's campaign by B's path");
    expectCode(await patch(actors.owner, campaign.other, { brandSearch: true }), 404, "not_found", "B's campaign by A's path");
    expect((await listed(actors.owner)).some((entry) => entry.id === campaign.other)).toBe(false);
    // Malformed ids answer 404 before any read; an Adapty screen is no ad campaign.
    expectCode(await patch(actors.owner, "not-a-uuid", { brandSearch: true }), 404, "not_found", "malformed id");
    expectCode(await request(app(actors.owner)).get("/api/companies/not-a-company/business-finance/campaigns"), 404, "not_found", "malformed company");
    expectCode(await patch(actors.owner, campaign.screen, { brandSearch: true }), 404, "not_found", "screen");
    expect((await campaignRow(campaign.c4)).brandSearch).toBe(false);

    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      expectCode(await list(actors.decider), 409, "business_finance_disabled", "decider while off");
      expectCode(await patch(actors.decider, campaign.c4, { brandSearch: true }), 409, "business_finance_disabled", "decider patch while off");
      // The role still answers first for everyone else; owners keep the routes while the module is off.
      expectCode(await list(actors.member), 403, "business_finance_forbidden", "member while off");
      expectCode(await list(actors.owner), 200, undefined, "owner while off");
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    expect(await mappedActivity()).toEqual([]);
  });

  it("reports the month's ad spend without an area to the attention list, with Bütçe's amount", async () => {
    // November 1–27: c3's row and product B's row without a campaign; the rows without an area of c1 and of c2 are
    // counted by product A's area (decision B; c2's mapping is archived, so it counts as none since the phase-2
    // integration, 2026-11-29: c2's 40 $ were "Alana bağlı değil" before).
    expect((await budgets()).unmapped).toEqual({ spentCents: usd(200 + 30) });
    expect(await loadBusinessUnmappedAdSpend(db, { companyId: company.a, from: nov(1), to: nov(27) })).toEqual({
      spentCents: usd(230),
      campaignCount: 1,
    });
    const november = await summary();
    const unmapped = november.attention.filter((entry) => entry.kind === "unmapped_spend");
    expect(unmapped).toEqual([
      expect.objectContaining({
        severity: "normal",
        // Phase-2 integration: the link opens the mapping list on Getiri (it opened Bütçe before).
        link: { path: "/finance/returns?mapping=1" },
        params: { month: "2026-11", spentCents: usd(230), campaignCount: 1 },
      }),
    ]);
    // October (a past, closed month): c3's October row only; the link opens Getiri's mapping list on October.
    const october = await summary("?month=2026-10");
    expect(october.attention.filter((entry) => entry.kind === "unmapped_spend")).toEqual([
      expect.objectContaining({ link: { path: "/finance/returns?month=2026-10&mapping=1" }, params: { month: "2026-10", spentCents: usd(50), campaignCount: 1 } }),
    ]);
    // A month without such spend lists nothing. Company B's row stays out of A's amount (230 above); in B, B's own live
    // area of that channel and product counts it (decision B), so B has nothing without an area either.
    expect(await loadBusinessUnmappedAdSpend(db, { companyId: company.a, from: "2026-09-01", to: "2026-09-30" })).toBeNull();
    expect(await loadBusinessUnmappedAdSpend(db, { companyId: company.b, from: nov(1), to: nov(27) })).toBeNull();
    await db.update(businessAreas).set({ status: "archived", archivedAt: NOW }).where(eq(businessAreas.id, area.other));
    try {
      expect(await loadBusinessUnmappedAdSpend(db, { companyId: company.b, from: nov(1), to: nov(27) })).toEqual({ spentCents: usd(500), campaignCount: 1 });
    } finally {
      await db.update(businessAreas).set({ status: "active", archivedAt: null }).where(eq(businessAreas.id, area.other));
    }
  });

  it("maps a campaign to an area of its own channel and product and moves its live spend rows with it", async () => {
    // c2: from the archived area to product A's live area; both rows move (the one without an area too).
    const moved = await patch(actors.owner, campaign.c2, { areaId: area.a.toUpperCase() });
    expectCode(moved, 200, undefined);
    expect(moved.body).toMatchObject({ id: campaign.c2, areaId: area.a, resolvedAreaId: area.a, monthSpendCents: usd(100) });
    expect(await areasOf([row.r7, row.r8])).toEqual({ [row.r7]: area.a, [row.r8]: area.a });
    expect(await campaignRow(campaign.c2)).toMatchObject({ areaId: area.a, mappedByUserId: users.owner, mappedAt: NOW });
    // The attention list follows: only c3 and the row without a campaign are left without an area.
    expect((await summary()).attention.find((entry) => entry.kind === "unmapped_spend")?.params).toEqual({
      month: "2026-11",
      spentCents: usd(230),
      campaignCount: 1,
    });
    expect((await budgets()).unmapped).toEqual({ spentCents: usd(230) });

    // c1 pinned to its default area: the row the default rule counted joins it; a closed month's row, a voided row and
    // the row a person typed stay where they are.
    const pinned = await patch(actors.owner, campaign.c1, { areaId: area.a });
    expectCode(pinned, 200, undefined);
    expect(await areasOf([row.r1, row.r2, row.r3, row.r4, row.r5, row.r6, row.r13])).toEqual({
      [row.r1]: area.a,
      [row.r2]: area.a,
      [row.r3]: area.archived,
      [row.r4]: area.archived,
      [row.r5]: area.a,
      [row.r6]: area.a,
      [row.r13]: area.archived,
    });
    // The same mapping again changes nothing and writes nothing; a row that strayed is brought back and logged alone.
    expectCode(await patch(actors.owner, campaign.c1, { areaId: area.a }), 200, undefined);
    await db.update(businessLedgerEntries).set({ areaId: area.metaA }).where(eq(businessLedgerEntries.id, row.r1));
    expectCode(await patch(actors.owner, campaign.c1, { areaId: area.a }), 200, undefined);
    expect((await areasOf([row.r1]))[row.r1]).toBe(area.a);
    // Back to the default (null): product A's live area still takes its rows.
    const unpinned = await patch(actors.owner, campaign.c1, { areaId: null });
    expect(unpinned.body).toMatchObject({ areaId: null, resolvedAreaId: area.a });
    expect((await areasOf([row.r1, row.r6]))).toEqual({ [row.r1]: area.a, [row.r6]: area.a });

    // c3, mapped (by an older build) to product B's archived area: back to the default, which product B lacks, so its
    // November row has no area again; its October row (a closed month) stays.
    await db.update(businessCampaigns).set({ areaId: area.oldB }).where(eq(businessCampaigns.id, campaign.c3));
    await db.update(businessLedgerEntries).set({ areaId: area.oldB }).where(inArray(businessLedgerEntries.id, [row.r9, row.r12]));
    const unmapped = await patch(actors.decider, campaign.c3, { areaId: null });
    expectCode(unmapped, 200, undefined);
    expect(unmapped.body).toMatchObject({ areaId: null, resolvedAreaId: null });
    expect(await areasOf([row.r9, row.r10, row.r12])).toEqual({ [row.r9]: null, [row.r10]: null, [row.r12]: area.oldB });

    expect(await mappedActivity()).toEqual([
      { actorId: users.owner, entityType: "business_campaign", entityId: campaign.c2, details: { campaignId: campaign.c2, changed: ["areaId"], movedEntries: 2 } },
      { actorId: users.owner, entityType: "business_campaign", entityId: campaign.c1, details: { campaignId: campaign.c1, changed: ["areaId"], movedEntries: 1 } },
      { actorId: users.owner, entityType: "business_campaign", entityId: campaign.c1, details: { campaignId: campaign.c1, changed: [], movedEntries: 1 } },
      { actorId: users.owner, entityType: "business_campaign", entityId: campaign.c1, details: { campaignId: campaign.c1, changed: ["areaId"] } },
      { actorId: users.decider, entityType: "business_campaign", entityId: campaign.c3, details: { campaignId: campaign.c3, changed: ["areaId"], movedEntries: 1 } },
    ]);
  });

  it("refuses an area of another channel, product or company, an archived area and a roadmap item that is no campaign", async () => {
    const before = await campaignRow(campaign.c4);
    const activityBefore = (await mappedActivity()).length;
    const cases: Array<[string, Record<string, unknown>, number, string | undefined]> = [
      ["unknown area", { areaId: randomUUID() }, 404, "not_found"],
      ["unknown roadmap item", { roadmapItemId: randomUUID() }, 404, "not_found"],
      ["a release", { roadmapItemId: item.release }, 404, "not_found"],
      ["an archived campaign item", { roadmapItemId: item.archived }, 404, "not_found"],
      ["another channel", { areaId: area.metaA }, 422, "area_channel_mismatch"],
      ["another product", { areaId: area.a }, 422, "campaign_not_in_area"],
      ["an archived area", { areaId: area.oldB }, 409, "area_archived"],
      ["another company's area", { areaId: area.other }, 422, "link_not_in_company"],
      ["another company's item", { roadmapItemId: item.other }, 422, "link_not_in_company"],
      // 404 before 409 before 422 (§5.3).
      ["404 first", { areaId: randomUUID(), roadmapItemId: item.other }, 404, "not_found"],
      ["409 before 422", { areaId: area.oldB, roadmapItemId: item.other }, 409, "area_archived"],
      ["roadmap 404 before an area 422", { areaId: area.other, roadmapItemId: item.release }, 404, "not_found"],
      // The strict body (400 Validation error).
      ["unknown field", { areaId: null, extra: true }, 400, undefined],
      ["malformed area id", { areaId: "nope" }, 400, undefined],
      ["mark as text", { brandSearch: "yes" }, 400, undefined],
      ["empty attribution key", { attributionKey: "  " }, 400, undefined],
    ];
    for (const [label, body, status, code] of cases) expectCode(await patch(actors.owner, campaign.c4, body), status, code, label);
    const channel = await patch(actors.owner, campaign.c4, { areaId: area.metaA });
    expect(channel.body.details).toEqual({ code: "area_channel_mismatch", field: "areaId", reason: "channel", channel: "apple_ads", areaChannel: "meta" });
    const product = await patch(actors.owner, campaign.c4, { areaId: area.a });
    expect(product.body.details).toEqual({ code: "campaign_not_in_area", field: "areaId", reason: "product" });
    const foreign = await patch(actors.owner, campaign.c4, { roadmapItemId: item.other });
    expect(foreign.body.details).toEqual({ code: "link_not_in_company", field: "roadmapItemId" });
    // Nothing changed and nothing was logged.
    expect(await campaignRow(campaign.c4)).toEqual(before);
    expect((await mappedActivity()).length).toBe(activityBefore);

    // A live Paperclip campaign links, and null unlinks.
    const linked = await patch(actors.decider, campaign.c4, { roadmapItemId: item.campaign });
    expectCode(linked, 200, undefined);
    expect(linked.body).toMatchObject({ roadmapItemId: item.campaign, areaId: null });
    expect((await patch(actors.owner, campaign.c4, { roadmapItemId: null })).body).toMatchObject({ roadmapItemId: null });
    expect((await mappedActivity()).slice(activityBefore).map((entry) => entry.details)).toEqual([
      { campaignId: campaign.c4, changed: ["roadmapItemId"] },
      { campaignId: campaign.c4, changed: ["roadmapItemId"] },
    ]);
  });

  it("sets the Dikkat mark for owners and marketing deciders; only an owner changes the attribution key", async () => {
    const activityBefore = (await mappedActivity()).length;
    const marked = await patch(actors.decider, campaign.c4, { brandSearch: true });
    expectCode(marked, 200, undefined);
    expect(marked.body).toMatchObject({ brandSearch: true });
    expect(await campaignRow(campaign.c4)).toMatchObject({ brandSearch: true, mappedByUserId: users.decider });
    // A marketing decider never changes the attribution key, not even with another field.
    expectCode(await patch(actors.decider, campaign.c4, { attributionKey: "1500000999" }), 403, "business_finance_owner_required");
    expectCode(await patch(actors.decider, campaign.c4, { brandSearch: false, attributionKey: "1500000999" }), 403, "business_finance_owner_required");
    expect(await campaignRow(campaign.c4)).toMatchObject({ brandSearch: true, attributionKey: null });

    const keyed = await patch(actors.owner, campaign.c4, { attributionKey: " 1500000999 " });
    expectCode(keyed, 200, undefined);
    expect(keyed.body).toMatchObject({ attributionKey: "1500000999", brandSearch: true });
    // The same values again, and an empty body, change nothing and write nothing.
    expectCode(await patch(actors.owner, campaign.c4, { attributionKey: "1500000999", brandSearch: true }), 200, undefined);
    expectCode(await patch(actors.owner, campaign.c4, {}), 200, undefined);
    expect((await patch(actors.owner, campaign.c4, { attributionKey: null, brandSearch: false })).body).toMatchObject({ attributionKey: null, brandSearch: false });
    const logged = (await mappedActivity()).slice(activityBefore);
    expect(logged.map((entry) => [entry.actorId, entry.details])).toEqual([
      [users.decider, { campaignId: campaign.c4, changed: ["brandSearch"] }],
      [users.owner, { campaignId: campaign.c4, changed: ["attributionKey"] }],
      [users.owner, { campaignId: campaign.c4, changed: ["brandSearch", "attributionKey"] }],
    ]);
  });

  it("never puts amounts, names or keys into the campaign activity rows", async () => {
    const rows = await mappedActivity();
    expect(rows.length).toBeGreaterThan(0);
    for (const entry of rows) {
      const details = entry.details as Record<string, unknown>;
      expect(Object.keys(details).every((key) => ["campaignId", "changed", "movedEntries"].includes(key)), JSON.stringify(details)).toBe(true);
      const text = JSON.stringify(details);
      for (const secret of ["Örnek kampanya", "1500000", "Alan ", ".0000000", "Örnek uygulama"]) expect(text).not.toContain(secret);
    }
  });

  it("refuses an area of a source-backed ad channel without a product", async () => {
    const create = (body: Record<string, unknown>) => request(app(actors.owner)).post(`${base()}/areas`).send(body);
    for (const channel of ["apple_ads", "meta", "google_ads", "tiktok"]) {
      const refused = await create({ name: `Ortak ${channel}`, channel, projectId: null });
      expectCode(refused, 422, "area_product_required", channel);
      expect(refused.body.details).toEqual({ code: "area_product_required", field: "projectId" });
    }
    // Other refusals answer first: a taken key (409), an unknown room (404).
    expectCode(await create({ name: "Ortak", channel: "apple_ads", projectId: null, key: "apple-ads-a" }), 409, "area_key_taken");
    expectCode(await create({ name: "Ortak", channel: "meta", projectId: null, departmentId: randomUUID() }), 404, "not_found");
    // "Diğer" and the non-ad channels may still be shared by both products.
    expectCode(await create({ name: "Diğer reklam · ortak", channel: "other", projectId: null }), 201, undefined, "other");
    expectCode(await create({ name: "İçerik · ortak", channel: "content", projectId: null }), 201, undefined, "content");
    // A shared area moved onto such a channel needs a product too; with one it moves.
    const patchArea = (body: Record<string, unknown>) => request(app(actors.owner)).patch(`${base()}/areas/${area.creative}`).send(body);
    expectCode(await patchArea({ channel: "google_ads" }), 422, "area_product_required");
    const movedArea = await patchArea({ channel: "google_ads", projectId: project.a });
    expectCode(movedArea, 200, undefined);
    expect(movedArea.body).toMatchObject({ channel: "google_ads", projectId: project.a });
    // An older shared area of such a channel keeps working for its other fields.
    await db.update(businessAreas).set({ channel: "tiktok", projectId: null }).where(eq(businessAreas.id, area.creative));
    expectCode(await patchArea({ name: "Eski ortak TikTok alanı" }), 200, undefined);
    expectCode(await patchArea({ projectId: null, sortOrder: 3 }), 200, undefined);
  });
});
