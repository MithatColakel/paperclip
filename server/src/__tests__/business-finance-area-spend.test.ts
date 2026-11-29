import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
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
} from "@paperclipai/db";
import { usdToCents, type BusinessBudgetsAreaView, type BusinessBudgetsView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { lockBusinessSourceForIngest } from "../services/business-finance/ingest.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): decision B of the phase-1b review (2026-11-29). Ad spend written before its area existed (Finance on
 * before the template, a product's source connected before its area) joins the area when the area is created, by hand
 * or by the template, or moves onto its channel and product; the batch writer's lock keeps a running batch from slipping
 * rows past it. Bütçe also counts the unassigned rows of an area's unique live channel and product, so nothing is
 * undercounted, and leaves them out of "Alana bağlı değil". Voided rows, rows of a closed month, rows whose campaign is
 * mapped to an area of its own, other products' and other companies' rows never join. Synthetic names and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance area spend tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov, last complete day 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const usd = (amount: number) => usdToCents(amount);
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;

describeEmbeddedPostgres("finance ad spend that arrived before its area (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const project = { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID(), e: randomUUID(), other: randomUUID() };
  const source = {
    appleA: randomUUID(),
    appleB: randomUUID(),
    appleC: randomUUID(),
    appleD: randomUUID(),
    appleE: randomUUID(),
    appleOther: randomUUID(),
  };
  const campaign = { open: randomUUID(), mapped: randomUUID() };
  const archivedArea = randomUUID();
  // Phase-2 integration (2026-11-29): a mapping holds a campaign's rows only while its area is live, so the mapped
  // campaign of this fixture is mapped to a live area of its own (it was mapped to the archived area before).
  const mappedArea = randomUUID();
  const row = {
    voided: randomUUID(),
    closedMonth: randomUUID(),
    mappedCampaign: randomUUID(),
    archived: randomUUID(),
    productB: randomUUID(),
    companyB: randomUUID(),
  };
  const created: { a?: string; b?: string; d?: string } = {};

  const owner: Actor = {
    type: "board",
    source: "session",
    userId: users.owner,
    companyIds: [company.a],
    memberships: [{ companyId: company.a, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  };

  function app() {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = owner;
      next();
    });
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceAreaRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = `/api/companies/${company.a}/business-finance`;
  async function budgets(query = ""): Promise<BusinessBudgetsView> {
    const res = await request(app()).get(`${base}/budgets${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessBudgetsView;
  }
  const areaOf = (view: BusinessBudgetsView, areaId: string): BusinessBudgetsAreaView => {
    const found = view.areas.find((entry) => entry.areaId === areaId);
    if (!found) throw new Error(`area ${areaId} missing from the view`);
    return found;
  };
  async function areaOfRows(ids: string[]): Promise<Record<string, string | null>> {
    const rows = await db
      .select({ id: businessLedgerEntries.id, areaId: businessLedgerEntries.areaId })
      .from(businessLedgerEntries)
      .where(inArray(businessLedgerEntries.id, ids));
    return Object.fromEntries(rows.map((entry) => [entry.id, entry.areaId]));
  }
  async function rowsOfArea(areaId: string): Promise<number> {
    const [counted] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(businessLedgerEntries)
      .where(eq(businessLedgerEntries.areaId, areaId));
    return Number(counted?.count ?? 0);
  }
  async function activityDetails(action: string, entityId: string) {
    const rows = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action), eq(activityLog.entityId, entityId)));
    return rows.map((entry) => entry.details);
  }

  /** An Apple Ads device row as the batch writer stores it, without an area unless one is named. */
  function spend(fields: {
    id?: string;
    companyId?: string;
    day: string;
    dollars: number;
    sourceId: string;
    projectId: string;
    areaId?: string | null;
    campaignId?: string | null;
    voided?: boolean;
  }) {
    return {
      id: fields.id ?? randomUUID(),
      companyId: fields.companyId ?? company.a,
      day: fields.day,
      direction: "expense",
      category: "ad_spend",
      entryKind: "source",
      areaId: fields.areaId ?? null,
      projectId: fields.projectId,
      businessCampaignId: fields.campaignId ?? null,
      sourceId: fields.sourceId,
      amountCents: usd(fields.dollars),
      currency: "USD",
      fxRate: "1",
      usdCents: usd(fields.dollars),
      dedupeKey: `src:${fields.sourceId}:l:${randomUUID()}`,
      writerKind: "device",
      ...(fields.voided ? { voidedAt: NOW, voidedByUserId: users.owner, voidReason: "Yanlış satır" } : {}),
    };
  }
  const appleSource = (id: string, companyId: string, projectId: string, key: string) => ({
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

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-area-spend-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `S${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values([
      { id: users.owner, name: "Sahip", email: "sahip@example.test", createdAt: NOW, updatedAt: NOW },
      { id: users.ownerB, name: "Başka sahip", email: "baska@example.test", createdAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.c, companyId: company.a, name: "Örnek uygulama C" },
      { id: project.other, companyId: company.b, name: "Başka uygulama" },
    ]);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessDataSources).values([
      appleSource(source.appleA, company.a, project.a, "apple-ads-a"),
      appleSource(source.appleB, company.a, project.b, "apple-ads-b"),
      appleSource(source.appleC, company.a, project.c, "apple-ads-c"),
      appleSource(source.appleOther, company.b, project.other, "apple-ads-baska"),
    ]);
    // An archived Apple Ads area of product A keeps its row. A campaign mapped to a live area of its own keeps its rows away
    // from the new area (phase 2's mapping wins over the default area; a mapping to an archived area counts as none since
    // the phase-2 integration, business-finance-campaign-links.test.ts).
    await db.insert(businessAreas).values([
      {
        id: archivedArea,
        companyId: company.a,
        key: "eski-apple-ads-a",
        name: "Eski Apple Ads · A",
        channel: "apple_ads",
        projectId: project.a,
        returnMeasure: "campaign",
        status: "archived",
        archivedAt: NOW,
      },
      { id: mappedArea, companyId: company.a, key: "eslenmis-alan", name: "Eşlenmiş alan", channel: "other", projectId: null, returnMeasure: "campaign", status: "active" },
    ]);
    const seen = { firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27", channel: "apple_ads", projectId: project.a };
    await db.insert(businessCampaigns).values([
      { id: campaign.open, companyId: company.a, sourceId: source.appleA, externalId: "1500000011", name: "Açık kampanya", ...seen },
      { id: campaign.mapped, companyId: company.a, sourceId: source.appleA, externalId: "1500000012", name: "Eşlenmiş kampanya", areaId: mappedArea, ...seen },
    ]);
    await db.insert(businessMonthCloses).values({ companyId: company.a, month: "2026-10", state: "closed", closedAt: NOW, closedByUserId: users.owner });
    await db.insert(businessLedgerEntries).values([
      // 1–15 Nov, 100 $ a day without an area: 1.000 $ of the open campaign, 500 $ without a campaign.
      ...Array.from({ length: 15 }, (_, index) =>
        spend({ day: nov(index + 1), dollars: 100, sourceId: source.appleA, projectId: project.a, campaignId: index < 10 ? campaign.open : null })),
      spend({ id: row.voided, day: nov(5), dollars: 999, sourceId: source.appleA, projectId: project.a, voided: true }),
      spend({ id: row.closedMonth, day: "2026-10-20", dollars: 300, sourceId: source.appleA, projectId: project.a }),
      spend({ id: row.mappedCampaign, day: nov(10), dollars: 70, sourceId: source.appleA, projectId: project.a, campaignId: campaign.mapped }),
      spend({ id: row.archived, day: nov(9), dollars: 40, sourceId: source.appleA, projectId: project.a, areaId: archivedArea }),
      spend({ id: row.productB, day: nov(3), dollars: 200, sourceId: source.appleB, projectId: project.b }),
      spend({ day: nov(6), dollars: 25, sourceId: source.appleC, projectId: project.c }),
      spend({ day: nov(7), dollars: 25, sourceId: source.appleC, projectId: project.c }),
      spend({ id: row.companyB, companyId: company.b, day: nov(3), dollars: 500, sourceId: source.appleOther, projectId: project.other }),
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("attaches the product's earlier ad spend to a new area in the same transaction, and nothing else", async () => {
    const before = await budgets();
    expect(before.unmapped).toEqual({ spentCents: usd(1500 + 70 + 200 + 50) });

    const res = await request(app()).post(`${base}/areas`).send({ name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: project.a });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    created.a = res.body.id as string;
    expect(await rowsOfArea(created.a)).toBe(15);
    // Voided, a closed month's, a mapped campaign's, an archived area's, another product's and another company's rows stay.
    expect(await areaOfRows(Object.values(row))).toEqual({
      [row.voided]: null,
      [row.closedMonth]: null,
      [row.mappedCampaign]: null,
      [row.archived]: archivedArea,
      [row.productB]: null,
      [row.companyB]: null,
    });
    expect(await activityDetails("business_finance.area_created", created.a)).toEqual([
      { areaId: created.a, key: "apple-ads-ornek-uygulama-a", channel: "apple_ads", projectId: project.a, attachedEntries: 15 },
    ]);

    const view = await budgets();
    const a = areaOf(view, created.a);
    expect(a).toMatchObject({ status: "draft", spentCents: usd(1500), paceStatus: "no_budget" });
    expect(a.children).toEqual([
      // Phase-2 integration: the ad campaign child carries Getiri's verdict (no cohorts here: still "Erken").
      { kind: "ad_campaign", id: campaign.open, name: "Açık kampanya", brandSearch: false, spentCents: usd(1000), verdict: "early" },
      { kind: "entries", id: null, name: "Diğer kayıtlar", spentCents: usd(500) },
    ]);
    // The archived area is listed for the 40 $ it still holds this month.
    expect(areaOf(view, archivedArea).spentCents).toBe(usd(40));
    expect(view.unmapped).toEqual({ spentCents: usd(70 + 200 + 50) });
  });

  it("counts an unassigned row of the area's unique live channel and product on Bütçe, never twice", async () => {
    const late = spend({ day: nov(20), dollars: 30, sourceId: source.appleA, projectId: project.a });
    await db.insert(businessLedgerEntries).values(late);
    try {
      const view = await budgets();
      const a = areaOf(view, created.a!);
      expect(a.spentCents).toBe(usd(1530));
      expect(a.children.find((child) => child.kind === "entries")?.spentCents).toBe(usd(530));
      expect(view.unmapped).toEqual({ spentCents: usd(70 + 200 + 50) });
      expect(view.totals.spentCents).toBe(usd(1530 + 40));
      // The row itself is not changed by a read.
      expect(await areaOfRows([late.id])).toEqual({ [late.id]: null });
    } finally {
      await db.delete(businessLedgerEntries).where(eq(businessLedgerEntries.id, late.id));
    }
  });

  it("leaves a closed month's unassigned spend out of every area, on the write and the read side", async () => {
    const october = await budgets("?month=2026-10");
    expect(areaOf(october, created.a!).spentCents).toBe(usd(0));
    expect(october.unmapped).toEqual({ spentCents: usd(300) });
  });

  it("attaches the new pair's earlier spend when an area moves onto a channel and product", async () => {
    const res = await request(app()).post(`${base}/areas`).send({ name: "Meta · Örnek uygulama B", channel: "meta", projectId: project.b });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    created.b = res.body.id as string;
    // No source writes Meta rows here, so nothing joins the Meta area.
    expect(await activityDetails("business_finance.area_created", created.b)).toEqual([
      { areaId: created.b, key: "meta-ornek-uygulama-b", channel: "meta", projectId: project.b },
    ]);
    expect(await areaOfRows([row.productB])).toEqual({ [row.productB]: null });

    const renamed = await request(app()).patch(`${base}/areas/${created.b}`).send({ name: "Örnek uygulama B reklamları" });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    const moved = await request(app()).patch(`${base}/areas/${created.b}`).send({ channel: "apple_ads" });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await areaOfRows([row.productB])).toEqual({ [row.productB]: created.b });
    const updates = await activityDetails("business_finance.area_updated", created.b);
    expect(updates).toHaveLength(2);
    // A rename moves nothing; the move onto (Apple Ads, B) brings B's row.
    expect(updates).toEqual(expect.arrayContaining([
      { areaId: created.b, changed: ["name"] },
      { areaId: created.b, changed: ["channel"], attachedEntries: 1 },
    ]));
    const view = await budgets();
    expect(areaOf(view, created.b).spentCents).toBe(usd(200));
    expect(view.unmapped).toEqual({ spentCents: usd(70 + 50) });
  });

  it("waits for a batch that is writing the pair's rows and attaches them once it commits", async () => {
    await db.insert(projects).values({ id: project.d, companyId: company.a, name: "Örnek uygulama D" });
    await db.insert(businessDataSources).values(appleSource(source.appleD, company.a, project.d, "apple-ads-d"));
    const inFlight = spend({ day: nov(12), dollars: 30, sourceId: source.appleD, projectId: project.d });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held!: () => void;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    // A batch holds the source's write lock and has written a row without an area, uncommitted.
    const batch = db.transaction(async (tx) => {
      await lockBusinessSourceForIngest(tx, source.appleD);
      await tx.insert(businessLedgerEntries).values(inFlight);
      held();
      await gate;
    });
    await holding;
    const pending = Promise.resolve(
      request(app()).post(`${base}/areas`).send({ name: "Apple Ads · Örnek uygulama D", channel: "apple_ads", projectId: project.d }),
    );
    const waited = await someoneWaitsOnALock();
    release();
    await batch;
    const res = await pending;
    expect(waited).toBe(true);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    created.d = res.body.id as string;
    expect(await areaOfRows([inFlight.id])).toEqual({ [inFlight.id]: created.d });
    expect((await activityDetails("business_finance.area_created", created.d))[0]).toMatchObject({ attachedEntries: 1 });
  });

  it("attaches the earlier spend of each product the template creates an area for", async () => {
    const res = await request(app()).post(`${base}/areas/apply-template`).send({ template: "app_company" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const areas = res.body.created as Array<{ id: string; channel: string; projectId: string | null }>;
    // Products A, B and D already have a live Apple Ads area; C gets one, plus the three shared areas.
    expect(areas.map((entry) => [entry.channel, entry.projectId])).toEqual([
      ["apple_ads", project.c],
      ["creative", null],
      ["store_page", null],
      ["content", null],
    ]);
    const areaC = areas[0]!.id;
    expect(await rowsOfArea(areaC)).toBe(2);
    expect(await activityDetails("business_finance.areas_template_applied", company.a)).toEqual([{ created: 4, attachedEntries: 2 }]);
    const view = await budgets();
    expect(areaOf(view, areaC).spentCents).toBe(usd(50));
    expect(view.unmapped).toEqual({ spentCents: usd(70) });
  });

  it("counts a pair's unassigned spend only while one live area holds the pair", async () => {
    await db.insert(projects).values({ id: project.e, companyId: company.a, name: "Örnek uygulama E" });
    await db.insert(businessDataSources).values(appleSource(source.appleE, company.a, project.e, "apple-ads-e"));
    const twin = { first: randomUUID(), second: randomUUID() };
    // Two live areas of one pair (written past the one-live-area rule, decision 5): the default area is ambiguous.
    const twinArea = (id: string, key: string) => ({
      id, companyId: company.a, key, name: `Apple Ads · E ${key}`, channel: "apple_ads", projectId: project.e, returnMeasure: "campaign", status: "active",
    });
    await db.insert(businessAreas).values([twinArea(twin.first, "apple-ads-e-1"), twinArea(twin.second, "apple-ads-e-2")]);
    await db.insert(businessLedgerEntries).values(spend({ day: nov(14), dollars: 80, sourceId: source.appleE, projectId: project.e }));
    const ambiguous = await budgets();
    expect(areaOf(ambiguous, twin.first).spentCents).toBe(usd(0));
    expect(areaOf(ambiguous, twin.second).spentCents).toBe(usd(0));
    expect(ambiguous.unmapped).toEqual({ spentCents: usd(70 + 80) });

    const archived = await request(app()).post(`${base}/areas/${twin.second}/archive`).send({});
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    const unique = await budgets();
    expect(areaOf(unique, twin.first).spentCents).toBe(usd(80));
    expect(unique.unmapped).toEqual({ spentCents: usd(70) });
    // Another company's spend was never touched.
    expect(await areaOfRows([row.companyB])).toEqual({ [row.companyB]: null });
  });

  /** True once a session waits on a lock; false after the timeout. */
  async function someoneWaitsOnALock(timeoutMs = 5_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = (await db.execute(
        sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      )) as unknown as Array<{ waiting: number }>;
      if (Number(rows[0]?.waiting ?? 0) > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }
});
