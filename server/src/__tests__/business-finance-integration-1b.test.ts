import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  issueThreadInteractions,
  projectAccessMembers,
  projects,
} from "@paperclipai/db";
import {
  businessRecurringKey,
  usdToCents,
  type BusinessAreasResponse,
  type BusinessBudgetRequestCreated,
  type BusinessBudgetsView,
  type BusinessCardOpenedResult,
  type BusinessEntriesResponse,
  type BusinessSourcesResponse,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { businessFinanceLedgerRoutes } from "../routes/business-finance-ledger.js";
import { openBudgetRequestCard } from "../services/business-finance/decision-cards.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the decisions of the phase-1b integration (2026-11-29) across the finance routers:
 *   2. every budget writer locks the area row, so an archive and a card cannot cross, and an approval never writes a
 *      budget for an archived area;
 *   3. one rule for the numbers in an agent's reason (any Unicode number character);
 *   4. the overrun card freezes the numbers Bütçe shows;
 *   5. one live area per channel and product;
 *   6. a viewer who is not an owner sees no name of a product they could not read;
 *   8. a replacement of an Adapty or Apple Ads row is not a manual entry (Kaynaklar's cards and Kayıtlar's filter).
 * Decision 1 is in business-finance-access.test.ts; decisions 7 and 9 in business-finance-summary.test.ts.
 * Synthetic companies, products, people and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance integration tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov (the current month is November), last complete day 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const usd = (amount: number) => usdToCents(amount);

describeEmbeddedPostgres("finance phase-1b integration decisions (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID() };
  const run = { reader: randomUUID() };
  const project = { open: randomUUID(), secret: randomUUID(), third: randomUUID(), b: randomUUID() };
  const area = {
    overrunA: randomUUID(),
    overrunRace: randomUUID(),
    requestRace: randomUUID(),
    hook: randomUUID(),
    secret: randomUUID(),
    third: randomUUID(),
  };
  const source = { adapty: randomUUID(), apple: randomUUID(), manualExpenses: randomUUID(), manualIncome: randomUUID() };
  const entry = {
    s1: randomUUID(), rs1: randomUUID(), s2: randomUUID(), rs2a: randomUUID(), rs2b: randomUUID(),
    a1: randomUUID(), ra1: randomUUID(), a0: randomUUID(), ra0: randomUUID(),
    m1: randomUUID(), m2: randomUUID(), r2: randomUUID(), e1: randomUUID(), e0: randomUUID(),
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
    ownerB: board(users.ownerB, company.b, "owner"),
    reader: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.reader, runId: run.reader },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceAreaRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceLedgerRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;
  const post = (actor: Actor, path: string, body: unknown, companyId = company.a) =>
    request(app(actor)).post(`${base(companyId)}${path}`).send(body as object);
  const get = (actor: Actor, path: string, companyId = company.a) => request(app(actor)).get(`${base(companyId)}${path}`);

  /** True once a session waits on a lock (a writer reached a row another transaction holds); false after the timeout. */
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

  /**
   * Runs `write` while an archive of the area is in flight: another transaction has set the row to archived and holds
   * it, uncommitted. Returns whether the write waited for that row and what it answered once the archive committed.
   */
  async function writeDuringArchive<T>(areaId: string, write: () => PromiseLike<T>): Promise<{ waited: boolean; result: T }> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held!: () => void;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    const archive = db.transaction(async (tx) => {
      await tx.update(businessAreas).set({ status: "archived", archivedAt: NOW, updatedAt: NOW }).where(eq(businessAreas.id, areaId));
      held();
      await gate;
    });
    await holding;
    const pending = Promise.resolve(write());
    const waited = await someoneWaitsOnALock();
    release();
    await archive;
    return { waited, result: await pending };
  }

  function spendRows(areaId: string, perDay: (day: number) => number, days: number[]) {
    return days.map((day) => ({
      companyId: company.a,
      day: `2026-11-${String(day).padStart(2, "0")}`,
      direction: "expense",
      category: "ad_spend",
      entryKind: "manual",
      areaId,
      amountCents: usd(perDay(day)),
      currency: "USD",
      fxRate: "1",
      usdCents: usd(perDay(day)),
      dedupeKey: `test:${randomUUID()}`,
      writerKind: "user",
    }));
  }
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

  /** A company-B ledger row; `voided` rows carry who voided them (the table's void check). */
  function rowB(fields: {
    id: string;
    day: string;
    category: string;
    dollars: number;
    entryKind: "source" | "manual" | "replacement";
    sourceId?: string | null;
    replaces?: string | null;
    voided?: boolean;
    vendor?: string;
    recurring?: boolean;
  }) {
    const income = ["customers_paid", "in_app_ads", "other_income"].includes(fields.category);
    const writerKind = fields.entryKind === "source" ? (income ? "pull" : "device") : "user";
    return {
      id: fields.id,
      companyId: company.b,
      day: fields.day,
      direction: income ? "income" : "expense",
      category: fields.category,
      entryKind: fields.entryKind,
      projectId: project.b,
      sourceId: fields.sourceId ?? null,
      amountCents: usd(fields.dollars),
      currency: "USD",
      fxRate: "1",
      usdCents: usd(fields.dollars),
      dedupeKey: `b:${fields.id}`,
      writerKind,
      enteredByUserId: writerKind === "user" ? users.ownerB : null,
      replacesEntryId: fields.replaces ?? null,
      vendor: fields.vendor ?? null,
      recurring: fields.recurring ?? false,
      recurringKey: fields.recurring && fields.vendor ? businessRecurringKey(fields.category as "servers", fields.vendor) : null,
      ...(fields.voided ? { voidedAt: NOW, voidedByUserId: users.ownerB, voidReason: "Yanlış satır" } : {}),
    };
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-integration-1b-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `I${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    const names: Record<string, string> = { owner: "Sahip", decider: "Karar veren", ownerB: "Başka sahip" };
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: names[key]!, email: `${key}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values({ id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" });
    await db.insert(heartbeatRuns).values({ id: run.reader, companyId: company.a, agentId: agent.reader, status: "running", contextSnapshot: {} });
    await db.insert(projects).values([
      { id: project.open, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.secret, companyId: company.a, name: "Gizli örnek ürün", visibility: "private" },
      { id: project.third, companyId: company.a, name: "Örnek uygulama C" },
      { id: project.b, companyId: company.b, name: "Örnek uygulama D" },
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
    const areaRow = (id: string, name: string, channel: string, projectId: string | null) => ({
      id,
      companyId: company.a,
      key: `alan-${id.slice(0, 8)}`,
      name,
      channel,
      projectId,
      returnMeasure: "campaign",
      status: "active",
    });
    await db.insert(businessAreas).values([
      areaRow(area.overrunA, "Apple Ads · Örnek uygulama A", "apple_ads", project.open),
      areaRow(area.overrunRace, "Google Ads · Örnek uygulama A", "google_ads", project.open),
      areaRow(area.requestRace, "Meta · Örnek uygulama A", "meta", project.open),
      areaRow(area.hook, "TikTok · Örnek uygulama A", "tiktok", project.open),
      areaRow(area.secret, "Apple Ads · gizli ürün", "apple_ads", project.secret),
      areaRow(area.third, "Apple Ads · Örnek uygulama C", "apple_ads", project.third),
    ]);
    const approved = (areaId: string, dollars: number) => ({
      companyId: company.a,
      areaId,
      month: "2026-11",
      amountCents: usd(dollars),
      status: "approved",
      decidedByUserId: users.owner,
      decidedAt: new Date("2026-10-25T09:00:00.000Z"),
    });
    await db.insert(businessBudgets).values([
      approved(area.overrunA, 4500),
      approved(area.overrunRace, 4500),
      approved(area.requestRace, 1000),
      approved(area.secret, 500),
    ]);
    // 160 $ a day on 1–20 Nov, then 140 $ (160 $ on the 27th): 4.200 $ of 4.500 $, forecast 4.628,57 $ → will exceed.
    const overrunDays = (areaId: string) => [
      ...spendRows(areaId, () => 160, range(1, 20)),
      ...spendRows(areaId, (day) => (day === 27 ? 160 : 140), range(21, 27)),
    ];
    await db.insert(businessLedgerEntries).values([...overrunDays(area.overrunA), ...overrunDays(area.overrunRace)]);

    // Company B (decision 8): an Adapty and an Apple Ads source, the two manual sources, and rows of every origin.
    await db.insert(businessDataSources).values([
      { id: source.adapty, companyId: company.b, key: "adapty-d", name: "Adapty · Örnek uygulama D", mode: "server_pull", service: "adapty", projectId: project.b, connectionStatus: "connected" },
      { id: source.apple, companyId: company.b, key: "apple-ads-d", name: "Apple Ads · Örnek uygulama D", mode: "device_push", service: "apple_ads", projectId: project.b, connectionStatus: "connected" },
      { id: source.manualExpenses, companyId: company.b, key: "manual-expenses", name: "Elle girilen giderler", mode: "manual", service: "manual_expenses", connectionStatus: "connected" },
      { id: source.manualIncome, companyId: company.b, key: "manual-income", name: "Elle girilen gelirler", mode: "manual", service: "manual_income", connectionStatus: "connected" },
    ]);
    await db.insert(businessLedgerEntries).values([
      // An Adapty row replaced once, another replaced twice (the chain's last row is the live one).
      rowB({ id: entry.s1, day: "2026-11-05", category: "customers_paid", dollars: 1000, entryKind: "source", sourceId: source.adapty, voided: true }),
      rowB({ id: entry.rs1, day: "2026-11-05", category: "customers_paid", dollars: 900, entryKind: "replacement", replaces: entry.s1 }),
      rowB({ id: entry.s2, day: "2026-11-06", category: "customers_paid", dollars: 500, entryKind: "source", sourceId: source.adapty, voided: true }),
      rowB({ id: entry.rs2a, day: "2026-11-06", category: "customers_paid", dollars: 450, entryKind: "replacement", replaces: entry.s2, voided: true }),
      rowB({ id: entry.rs2b, day: "2026-11-06", category: "customers_paid", dollars: 440, entryKind: "replacement", replaces: entry.rs2a }),
      // An Apple Ads row replaced this month, and one in October replaced with a recurring vendor.
      rowB({ id: entry.a1, day: "2026-11-07", category: "ad_spend", dollars: 200, entryKind: "source", sourceId: source.apple, voided: true }),
      rowB({ id: entry.ra1, day: "2026-11-07", category: "ad_spend", dollars: 210, entryKind: "replacement", replaces: entry.a1 }),
      rowB({ id: entry.a0, day: "2026-10-10", category: "ad_spend", dollars: 100, entryKind: "source", sourceId: source.apple, voided: true }),
      rowB({ id: entry.ra0, day: "2026-10-10", category: "ad_spend", dollars: 110, entryKind: "replacement", replaces: entry.a0, vendor: "Örnek reklam ağı", recurring: true }),
      // Rows a person typed: income, a replaced income row, an expense and October's recurring invoice.
      rowB({ id: entry.m1, day: "2026-11-08", category: "in_app_ads", dollars: 100, entryKind: "manual" }),
      rowB({ id: entry.m2, day: "2026-11-09", category: "other_income", dollars: 50, entryKind: "manual", voided: true }),
      rowB({ id: entry.r2, day: "2026-11-09", category: "other_income", dollars: 60, entryKind: "replacement", replaces: entry.m2 }),
      rowB({ id: entry.e1, day: "2026-11-10", category: "servers", dollars: 30, entryKind: "manual" }),
      rowB({ id: entry.e0, day: "2026-10-12", category: "servers", dollars: 25, entryKind: "manual", vendor: "Örnek sunucu", recurring: true }),
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  // ---------------------------------------------------------------------------
  // Decision 4: one loader for Bütçe and the overrun card (first, before any area changes)
  // ---------------------------------------------------------------------------

  it("freezes on the overrun card exactly the numbers Bütçe shows for the area", async () => {
    const before = await get(actors.owner, "/budgets");
    expect(before.status, JSON.stringify(before.body)).toBe(200);
    const shown = (before.body as BusinessBudgetsView).areas.find((entry) => entry.areaId === area.overrunA)!;
    expect(shown).toMatchObject({ paceStatus: "will_exceed", cardNeeded: true });
    const opened = await post(actors.owner, "/budget-overruns", { areaId: area.overrunA, month: "2026-11" });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const [link] = await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, (opened.body as BusinessCardOpenedResult).link.id));
    expect(link!.details).toMatchObject({
      planBudgetId: shown.plan!.budgetId,
      planCents: shown.plan!.amountCents,
      spentCents: shown.spentCents,
      spentPercent: shown.spentPercent,
      forecastCents: shown.forecastCents,
      fillDay: shown.fillDay,
      filled: shown.filled,
      paceCentsPerDay: shown.paceCentsPerDay,
      dataThroughDay: shown.dataThroughDay,
      missingDays: shown.missingDays,
      // §10.3: Bütçe's 128,57 $ over, rounded up to whole dollars.
      overByCents: usd(129),
    });
    expect(shown.overByCents).toBe("12857.1428571");
  });

  // ---------------------------------------------------------------------------
  // Decision 2: budget writers lock the area row
  // ---------------------------------------------------------------------------

  it("makes a budget request wait for an archive of its area and refuses it once the archive commits", async () => {
    const { waited, result } = await writeDuringArchive(area.requestRace, () =>
      post(actors.decider, "/budget-requests", { areaId: area.requestRace, month: "2026-12", amountCents: usd(1200), reason: "Aralıkta daha fazla deneme." }),
    );
    expect(waited).toBe(true);
    expect([result.status, result.body.code]).toEqual([409, "area_archived"]);
    expect(await db.select().from(businessBudgets).where(and(eq(businessBudgets.areaId, area.requestRace), eq(businessBudgets.month, "2026-12")))).toEqual([]);
    expect(await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.areaId, area.requestRace))).toEqual([]);
  });

  it("makes an overrun card wait for an archive of its area and refuses it once the archive commits", async () => {
    const { waited, result } = await writeDuringArchive(area.overrunRace, () =>
      post(actors.owner, "/budget-overruns", { areaId: area.overrunRace, month: "2026-11" }),
    );
    expect(waited).toBe(true);
    expect([result.status, result.body.code]).toEqual([409, "area_archived"]);
    expect(await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.areaId, area.overrunRace))).toEqual([]);
  });

  it("keeps an approval that meets an archived area as an answer only: no budget for the archived area", async () => {
    const opened = await post(actors.decider, "/budget-requests", { areaId: area.hook, month: "2026-12", amountCents: usd(800), reason: "Yeni kanal denemesi." });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const card = opened.body as BusinessBudgetRequestCreated;
    // The area is archived behind the card's back (the archive route refuses while the card is open).
    await db.update(businessAreas).set({ status: "archived", archivedAt: NOW }).where(eq(businessAreas.id, area.hook));
    await db
      .update(issueThreadInteractions)
      .set({ status: "accepted", result: { version: 1, outcome: "accepted" }, resolvedByUserId: users.owner, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, card.link.interactionId!));
    // The next read settles the card.
    expect((await get(actors.owner, "/budgets?month=2026-12")).status).toBe(200);
    const [link] = await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, card.link.id));
    expect(link!.state).toBe("approved");
    const [budget] = await db.select().from(businessBudgets).where(eq(businessBudgets.id, card.budget.id));
    expect(budget!.status).toBe("draft");
    expect(
      await db
        .select()
        .from(businessBudgets)
        .where(and(eq(businessBudgets.areaId, area.hook), eq(businessBudgets.status, "approved"))),
    ).toEqual([]);
    const [activity] = await db
      .select({ details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, card.link.id), eq(activityLog.action, "business_finance.budget_approved")));
    expect(activity!.details).toMatchObject({ outcome: "approved", applied: false });
  });

  // ---------------------------------------------------------------------------
  // Decision 3: one rule for the numbers in an agent's reason
  // ---------------------------------------------------------------------------

  it("refuses an agent's reason that holds any number character, not only a decimal digit", async () => {
    for (const reason of ["Son ½ ayın verisi eksik", "Ⅻ. ayın verisi eksik"]) {
      const res = await post(actors.reader, "/connection-requests", { service: "adapty", projectId: project.third, reason });
      expect([res.status, res.body.code], reason).toEqual([422, "reason_has_numbers"]);
    }
    // A budget request is a person's; an agent caller (the route refuses agents first) meets the same rule.
    await expect(
      openBudgetRequestCard(db, {
        companyId: company.a,
        actor: { actorType: "agent", userId: null, agentId: agent.reader, runId: run.reader, identityContextId: null, agentApiKeyId: null },
        body: { areaId: area.third, month: "2026-12", amountCents: usd(100), reason: "Tavan ½ artsın" },
        settings: null,
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 422, details: { code: "reason_has_numbers" } });
    expect(await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.requestedProjectId, project.third))).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // Decision 5: one live area per channel and product
  // ---------------------------------------------------------------------------

  it("refuses a second live area of the same channel and product, and an archived area frees the pair", async () => {
    const twin = await post(actors.owner, "/areas", { name: "Apple Ads · ikinci", channel: "apple_ads", projectId: project.open });
    expect([twin.status, twin.body.code]).toEqual([409, "area_channel_product_taken"]);
    expect(twin.body.details).toMatchObject({ areaId: area.overrunA });

    const first = await post(actors.owner, "/areas", { name: "Video üretimi", channel: "creative", projectId: null });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await post(actors.owner, "/areas", { name: "Görsel üretimi", channel: "creative", projectId: null });
    expect([second.status, second.body.code, second.body.details?.areaId]).toEqual([409, "area_channel_product_taken", first.body.id]);

    const moved = await request(app(actors.owner)).patch(`${base()}/areas/${area.third}`).send({ projectId: project.open });
    expect([moved.status, moved.body.code]).toEqual([409, "area_channel_product_taken"]);
    const renamed = await request(app(actors.owner)).patch(`${base()}/areas/${area.third}`).send({ name: "Apple Ads · C" });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);

    expect((await post(actors.owner, `/areas/${first.body.id}/archive`, {})).status).toBe(200);
    const again = await post(actors.owner, "/areas", { name: "Görsel üretimi", channel: "creative", projectId: null });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
  });

  // ---------------------------------------------------------------------------
  // Decision 6: no name of a product the viewer could not read
  // ---------------------------------------------------------------------------

  it("hides from non-owners the name of a private product they cannot read, on Bütçe and the area list", async () => {
    const namesOn = async (actor: Actor) => {
      const res = await get(actor, "/areas");
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const byId = new Map((res.body as BusinessAreasResponse).areas.map((entry) => [entry.id, entry.projectName]));
      return { secret: byId.get(area.secret), open: byId.get(area.overrunA) };
    };
    expect(await namesOn(actors.owner)).toEqual({ secret: "Gizli örnek ürün", open: "Örnek uygulama A" });
    expect(await namesOn(actors.decider)).toEqual({ secret: null, open: "Örnek uygulama A" });
    expect(await namesOn(actors.reader)).toEqual({ secret: null, open: "Örnek uygulama A" });

    const budgetName = async (actor: Actor) => {
      const res = await get(actor, "/budgets");
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const view = res.body as BusinessBudgetsView;
      return view.areas.find((entry) => entry.areaId === area.secret)?.projectName;
    };
    expect(await budgetName(actors.owner)).toBe("Gizli örnek ürün");
    expect(await budgetName(actors.decider)).toBeNull();
    expect(await budgetName(actors.reader)).toBeNull();

    // An access member of the private product reads its name.
    await db.insert(projectAccessMembers).values({ companyId: company.a, projectId: project.secret, subjectType: "user", subjectId: users.decider });
    expect(await namesOn(actors.decider)).toEqual({ secret: "Gizli örnek ürün", open: "Örnek uygulama A" });
    expect(await budgetName(actors.decider)).toBe("Gizli örnek ürün");
  });

  // ---------------------------------------------------------------------------
  // Decision 8: a replacement of a source's row is not a manual entry
  // ---------------------------------------------------------------------------

  it("counts on Kaynaklar's manual cards only rows a person typed, never a replacement of an Adapty or Apple Ads row", async () => {
    const res = await get(actors.ownerB, "/sources?month=2026-11", company.b);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cards = new Map((res.body as BusinessSourcesResponse).sources.map((view) => [view.id, view]));
    // In-app ads 100 $ and the replaced other income's 60 $; not Adapty's corrected 900 $ and 440 $.
    expect(cards.get(source.manualIncome)!.monthTotals).toEqual({ entryCount: 2, usdCents: usd(160) });
    // Servers 30 $; not Apple Ads' corrected 210 $.
    expect(cards.get(source.manualExpenses)!.monthTotals).toEqual({ entryCount: 1, usdCents: usd(30) });
    // October's recurring server invoice is reminded; the corrected Apple Ads row of October is no invoice.
    expect(cards.get(source.manualExpenses)!.reminders.map((reminder) => reminder.vendor)).toEqual(["Örnek sunucu"]);
  });

  it("lists on Kayıtlar a corrected source row under its source and keeps it out of the manual filters", async () => {
    const listed = async (sourceId: string) => {
      const res = await get(actors.ownerB, `/entries?month=2026-11&sourceId=${sourceId}`, company.b);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as BusinessEntriesResponse;
      return { ids: body.entries.map((view) => view.id).sort(), totals: body.totals };
    };
    const manualIncome = await listed(source.manualIncome);
    expect(manualIncome.ids).toEqual([entry.m1, entry.r2].sort());
    expect(manualIncome.totals).toMatchObject({ count: 2, incomeCents: usd(160) });
    const adapty = await listed(source.adapty);
    expect(adapty.ids).toEqual([entry.rs1, entry.rs2b].sort());
    // Adapty's own rows and the first replacement of the twice-replaced row are voided.
    expect(adapty.totals).toMatchObject({ count: 2, incomeCents: usd(1340), voidedCount: 3 });
    expect((await listed(source.manualExpenses)).ids).toEqual([entry.e1]);
    expect((await listed(source.apple)).ids).toEqual([entry.ra1]);
  });
});
