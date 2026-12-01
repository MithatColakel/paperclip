import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMonthCloses,
  companies,
  companyMemberships,
  costEvents,
  createDb,
  projects,
} from "@paperclipai/db";
import { usdToCents, type BusinessCashView, type BusinessFinanceSettings, type BusinessLedgerCategory } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceCashRoutes } from "../routes/business-finance-cash.js";
import { departmentService } from "../services/departments/index.js";
import { updateFinanceSettings } from "../services/business-finance/settings.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 3): the cash view and the typed bank balance (doc/business-finance.md §6.5, §13.3 item 27). The
 * draft's December (FinansKasa) is built in the database with made-up figures: 18.400 $ in the bank on 1 December,
 * October (closed) brought 22.480 $ of subscription income and 1.020 $ of in-app ads, November's servers 4.960 $, AI cost
 * 1.640 $ (from cost_events) and tools 1.160 $ repeat, and the five areas' 9.100 $ of November budgets carry over, or the
 * pending December budgets (12.300 $) under the proposal → 25.040 $ / 21.840 $ at month end. Routes: owner-only, 409
 * `cash_balance_missing`, 400 `invalid_query`, the company boundary, the balance's days and its activity row (no amount),
 * and the cash settings of `PUT /settings`.
 */

type Actor = Record<string, unknown>;

// The decision-card service settles ended cards before the read (§10.6); its own tests cover the settling, this file
// checks that the cash view asks for it after the refusals that need no read.
const settleMock = vi.hoisted(() => vi.fn(async (_executor: unknown, _companyId: string, _now: Date) => 0));
vi.mock("../services/business-finance/decision-cards.js", () => ({ settleBusinessDecisionLinks: settleMock }));

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance cash tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-12-01 12:00 in Istanbul: today is 1 December (the current month), asOfDay 30 November.
const NOW = new Date("2026-12-01T09:00:00.000Z");
const usd = (amount: number | string) => usdToCents(amount);
const SUBSCRIPTION = new Set<BusinessLedgerCategory>(["customers_paid", "store_tax", "refunds", "store_commission"]);
const INCOME = new Set<BusinessLedgerCategory>([...SUBSCRIPTION, "in_app_ads", "other_income"]);

describeEmbeddedPostgres("finance cash view (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID(), stranger: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, viewer: `u-${randomUUID()}`, otherOwner: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), stranger: randomUUID() };
  const product = { a: randomUUID(), b: randomUUID() };
  const adapty = randomUUID();
  const area = {
    appleA: randomUUID(),
    appleB: randomUUID(),
    creative: randomUUID(),
    store: randomUUID(),
    content: randomUUID(),
    newOther: randomUUID(), // a draft area: no approved budget yet, a request for December
    staleDraft: randomUUID(), // a draft area whose only budget is an October draft nobody requested
    archived: randomUUID(),
    stranger: randomUUID(),
  };

  const membership = (companyId: string, membershipRole: string) => ({ companyId, membershipRole, status: "active" });
  const board = (userId: string, list: Array<{ companyId: string; membershipRole: string; status: string }>, extra: Actor = {}): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: list.map((entry) => entry.companyId),
    memberships: list,
    isInstanceAdmin: false,
    ...extra,
  });
  const actors = {
    owner: board(users.owner, [membership(company.a, "owner"), membership(company.b, "owner")]),
    decider: board(users.decider, [membership(company.a, "operator")]),
    viewer: board(users.viewer, [membership(company.a, "viewer")]),
    otherOwner: board(users.otherOwner, [membership(company.stranger, "owner")]),
    localBoard: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    reader: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.reader, runId: randomUUID() },
    otherAgent: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.other },
    strangerAgent: { type: "agent", source: "agent_key", companyId: company.stranger, agentId: agent.stranger },
    nobody: { type: "none", source: "none" },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceCashRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }

  async function cashAs(actor: Actor, companyId = company.a, query = ""): Promise<BusinessCashView> {
    const res = await request(app(actor)).get(`/api/companies/${companyId}/business-finance/cash${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessCashView;
  }

  const putBalance = (actor: Actor, companyId: string, body: unknown) =>
    request(app(actor)).put(`/api/companies/${companyId}/business-finance/cash/balance`).send(body as object);

  async function activityRows(companyId: string, action: string) {
    return db.select().from(activityLog).where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, action)));
  }
  async function activityCount(): Promise<number> {
    const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(activityLog);
    return Number(row?.count ?? 0);
  }

  /** A ledger row: subscription income from the Adapty source, everything else typed by the owner. */
  function ledger(companyId: string, day: string, category: BusinessLedgerCategory, amount: number, extra: Record<string, unknown> = {}) {
    const fromAdapty = SUBSCRIPTION.has(category) && companyId === company.a;
    return {
      companyId,
      day,
      direction: INCOME.has(category) ? "income" : "expense",
      category,
      entryKind: fromAdapty ? "source" : "manual",
      sourceId: fromAdapty ? adapty : null,
      projectId: fromAdapty ? product.a : null,
      amountCents: usd(amount),
      currency: "USD",
      fxRate: "1",
      usdCents: usd(amount),
      dedupeKey: `test:${randomUUID()}`,
      writerKind: fromAdapty ? "pull" : "user",
      enteredByUserId: fromAdapty ? null : users.owner,
      ...extra,
    };
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-cash-");
    db = createDb(tempDb.connectionString);
    const now = new Date("2026-11-30T12:00:00.000Z");
    const prefix = (id: string) => `C${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
      { id: company.stranger, name: "Yabancı örnek şirket", issuePrefix: prefix(company.stranger) },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name: `${name} kişi`, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    const active = (companyId: string, principalId: string, membershipRole: string) =>
      ({ companyId, principalType: "user", principalId, status: "active", membershipRole });
    await db.insert(companyMemberships).values([
      active(company.a, users.owner, "owner"),
      active(company.b, users.owner, "owner"),
      active(company.a, users.decider, "operator"),
      active(company.a, users.viewer, "viewer"),
      active(company.stranger, users.otherOwner, "owner"),
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.stranger, companyId: company.stranger, name: "Yabancı ajan", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: product.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: product.b, companyId: company.a, name: "Örnek uygulama B" },
    ]);
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values([
      {
        companyId: company.a,
        enabledAt: now,
        enabledByUserId: users.owner,
        agentReaderIds: [agent.reader],
        cashBalanceCents: usd(18400),
        cashBalanceDay: "2026-12-01",
        cashBalanceEnteredByUserId: users.owner,
        // The draft's December pays October's in-app income on 21 December: two months, as before the owner's AdMob
        // decision of 2026-12-01 made one month the default.
        cashSettings: { inAppAdsPayoutMonthsLater: 2 },
      },
      // Someone else's company: a large balance and costs that must never reach company A's view.
      { companyId: company.stranger, enabledAt: now, enabledByUserId: users.otherOwner, cashBalanceCents: usd(999999), cashBalanceDay: "2026-12-01" },
    ]);
    await db.insert(businessDataSources).values({
      id: adapty, companyId: company.a, key: "adapty-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty",
      projectId: product.a, connectionStatus: "connected", connectedAt: now, lastSuccessAt: now, lastDataDay: "2026-11-30",
    });

    const areaRow = (id: string, companyId: string, key: string, channel: string, projectId: string | null, status = "active") =>
      ({ id, companyId, key, name: `Alan ${key}`, channel, projectId, returnMeasure: channel === "creative" ? "not_measured" : "campaign", status, archivedAt: status === "archived" ? now : null });
    await db.insert(businessAreas).values([
      areaRow(area.appleA, company.a, "apple-ads-a", "apple_ads", product.a),
      areaRow(area.appleB, company.a, "apple-ads-b", "apple_ads", product.b),
      areaRow(area.creative, company.a, "kreatif", "creative", null),
      areaRow(area.store, company.a, "magaza", "store_page", null),
      areaRow(area.content, company.a, "icerik", "content", null),
      areaRow(area.newOther, company.a, "diger-a", "other", product.a, "draft"),
      areaRow(area.staleDraft, company.a, "diger-b", "other", product.b, "draft"),
      areaRow(area.archived, company.a, "eski", "other", product.b, "archived"),
      areaRow(area.stranger, company.stranger, "yabanci", "creative", null),
    ]);
    // October (closed): net 22.480 $ (30.000 − 2.150 − 670 − 4.700) and 1.020 $ of in-app ads.
    // November (reopened, so estimated): net 24.980 $, in-app 1.130 $, servers 4.960 $, tools 1.160 $; ad spend,
    // salaries (switch off) and other expenses are not repeated; voided rows count nowhere.
    await db.insert(businessLedgerEntries).values([
      ledger(company.a, "2026-10-05", "customers_paid", 30000),
      ledger(company.a, "2026-10-05", "store_tax", -2150),
      ledger(company.a, "2026-10-05", "refunds", -670),
      ledger(company.a, "2026-10-05", "store_commission", -4700),
      ledger(company.a, "2026-10-31", "in_app_ads", 1020),
      ledger(company.a, "2026-10-12", "servers", 4000),
      ledger(company.a, "2026-11-10", "customers_paid", 33600),
      ledger(company.a, "2026-11-10", "store_tax", -2400),
      ledger(company.a, "2026-11-10", "refunds", -740),
      ledger(company.a, "2026-11-10", "store_commission", -5480),
      ledger(company.a, "2026-11-30", "in_app_ads", 1130),
      ledger(company.a, "2026-11-02", "servers", 2140),
      ledger(company.a, "2026-11-03", "servers", 2820),
      ledger(company.a, "2026-11-04", "tools", 900),
      ledger(company.a, "2026-11-04", "subscriptions", 260),
      ledger(company.a, "2026-11-20", "ad_spend", 6420, { areaId: area.appleA }),
      ledger(company.a, "2026-11-15", "salaries", 3000),
      ledger(company.a, "2026-11-16", "other_expense", 450),
      ledger(company.a, "2026-11-09", "servers", 999, { voidedAt: now, voidedByUserId: users.owner, voidReason: "Yanlış tutar" }),
      // Today's rows belong to a month that has not ended: they change nothing yet.
      ledger(company.a, "2026-12-01", "servers", 777),
      ledger(company.stranger, "2026-11-10", "servers", 88888),
      ledger(company.stranger, "2026-10-10", "customers_paid", 77777),
    ]);
    await db.insert(businessMonthCloses).values([
      { companyId: company.a, month: "2026-10", state: "closed", closedAt: now, closedByUserId: users.owner },
      { companyId: company.a, month: "2026-11", state: "open", closedAt: now, reopenedAt: now, reopenedByUserId: users.owner, reopenReason: "Fatura eksik" },
    ]);
    // AI and agent cost (H8), Istanbul = UTC+3: 400 $ at 00:30 on 1 Nov (31 Oct in UTC) and 1.240 $ on 15 Nov make
    // November's 1.640 $; 999 $ at 00:30 on 1 Dec belongs to December; another company's cost never counts.
    const cost = (companyId: string, agentId: string, occurredAt: string, cents: number) => ({
      companyId, agentId, provider: "anthropic", model: "örnek-model", costCents: cents, occurredAt: new Date(occurredAt),
    });
    await db.insert(costEvents).values([
      cost(company.a, agent.reader, "2026-10-31T21:30:00.000Z", 40000),
      cost(company.a, agent.other, "2026-11-15T10:00:00.000Z", 124000),
      cost(company.a, agent.reader, "2026-11-30T21:30:00.000Z", 99900),
      cost(company.stranger, agent.stranger, "2026-11-10T10:00:00.000Z", 500000),
    ]);

    const approvedBudget = (areaId: string, month: string, amount: number, companyId = company.a) =>
      ({ companyId, areaId, month, amountCents: usd(amount), status: "approved", decidedByUserId: users.owner, decidedAt: now });
    await db.insert(businessBudgets).values([
      // November's approved budgets (9.100 $) carry over into December and January.
      approvedBudget(area.appleA, "2026-11", 4500),
      approvedBudget(area.appleB, "2026-11", 2500),
      approvedBudget(area.creative, "2026-11", 800),
      approvedBudget(area.store, "2026-11", 300),
      approvedBudget(area.content, "2026-11", 1000),
      // An archived area plans nothing, and neither does another company.
      approvedBudget(area.archived, "2026-12", 700),
      approvedBudget(area.stranger, "2026-12", 5000, company.stranger),
      // The December proposal: A asks 6.000 $ (a draft of 5.500 $ loses to the request), B's draft 3.000 $, the new area
      // asks 1.200 $ → 12.300 $. A stale October draft and a rejected request propose nothing.
      { companyId: company.a, areaId: area.appleA, month: "2026-12", amountCents: usd(6000), status: "requested", requestedByUserId: users.decider, requestedAt: now },
      { companyId: company.a, areaId: area.appleA, month: "2026-12", amountCents: usd(5500), status: "draft", draftedByUserId: users.decider },
      { companyId: company.a, areaId: area.appleB, month: "2026-12", amountCents: usd(3000), status: "draft", draftedByAgentId: agent.reader },
      { companyId: company.a, areaId: area.newOther, month: "2026-12", amountCents: usd(1200), status: "requested", requestedByUserId: users.decider, requestedAt: now },
      { companyId: company.a, areaId: area.creative, month: "2026-10", amountCents: usd(5000), status: "draft", draftedByUserId: users.decider },
      { companyId: company.a, areaId: area.staleDraft, month: "2026-10", amountCents: usd(4000), status: "draft", draftedByUserId: users.decider },
      { companyId: company.a, areaId: area.store, month: "2026-12", amountCents: usd(9999), status: "rejected", requestedByUserId: users.decider, requestedAt: now, decidedByUserId: users.owner, decidedAt: now },
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  beforeEach(() => {
    settleMock.mockClear();
  });

  it("answers the draft's December: 25.040 $ at month end with the approved plans, 21.840 $ with the proposal", async () => {
    const before = await activityCount();
    const view = await cashAs(actors.owner);
    expect(view).toMatchObject({
      month: "2026-12",
      scenario: "approved",
      asOfDay: "2026-11-30",
      enteredBalance: { cents: usd(18400), day: "2026-12-01" },
      openingBalance: { cents: usd(18400), day: "2026-12-01" },
      inflowTotalCents: usd(23500),
      outflowTotalCents: usd(16860),
      monthEndBalanceCents: usd(25040),
      otherScenarioMonthEndCents: usd(21840),
      otherScenarioOutflowTotalCents: usd(20060),
      otherScenarioMarketingCents: usd(12300),
      projectionBasisMonth: "2026-11",
    });
    expect(view.inflows).toEqual([
      { kind: "subscription", label: "subscription", sourceMonth: "2026-10", cents: usd(22480), day: "2026-12-04", certainty: "final", projected: false },
      { kind: "in_app_ads", label: "in_app_ads", sourceMonth: "2026-10", cents: usd(1020), day: "2026-12-21", certainty: "final", projected: false },
    ]);
    expect(view.outflows).toEqual([
      { group: "marketing", cents: usd(9100), schedule: "daily", basisMonth: null },
      { group: "servers", cents: usd(4960), schedule: "day_1_and_15", basisMonth: "2026-11" },
      { group: "ai_agents", cents: usd(1640), schedule: "month_end", basisMonth: "2026-11" },
      { group: "tools", cents: usd(1160), schedule: "daily", basisMonth: "2026-11" },
    ]);
    expect(view.weeks).toEqual([
      { endDay: "2026-12-07", balanceCents: "3608322.5806452" },
      { endDay: "2026-12-14", balanceCents: "3376645.1612903" },
      { endDay: "2026-12-21", balanceCents: "2998967.7419355" },
      { endDay: "2026-12-31", balanceCents: usd(25040) },
    ]);
    expect(view.lowPoint).toEqual({ day: "2026-12-03", balanceCents: "1492709.6774194" });
    expect(view.payoutTable).toEqual([
      { month: "2026-10", subscriptionNetCents: usd(22480), inAppAdsCents: usd(1020), storePayoutDay: "2026-12-04", inAppAdsPayoutDay: "2026-12-21", certainty: "final", projected: false },
      { month: "2026-11", subscriptionNetCents: usd(24980), inAppAdsCents: usd(1130), storePayoutDay: "2027-01-03", inAppAdsPayoutDay: "2027-01-21", certainty: "estimated", projected: false },
      { month: "2026-12", subscriptionNetCents: usd(24980), inAppAdsCents: usd(1130), storePayoutDay: "2027-02-03", inAppAdsPayoutDay: "2027-02-21", certainty: "estimated", projected: true },
    ]);

    const proposal = await cashAs(actors.owner, company.a, "?scenario=proposal");
    expect(proposal).toMatchObject({
      scenario: "proposal",
      outflowTotalCents: usd(20060),
      monthEndBalanceCents: usd(21840),
      otherScenarioMonthEndCents: usd(25040),
      otherScenarioMarketingCents: usd(9100),
    });
    expect(proposal.outflows[0]).toEqual({ group: "marketing", cents: usd(12300), schedule: "daily", basisMonth: null });
    expect(proposal.lowPoint).toEqual({ day: "2026-12-03", balanceCents: "1461741.9354839" });
    // The reads settle ended cards first and write no activity row of their own.
    expect(settleMock).toHaveBeenCalledTimes(2);
    expect(settleMock).toHaveBeenCalledWith(expect.anything(), company.a, NOW);
    expect(await activityCount()).toBe(before);
  });

  it("projects later months from the balance, across the year end, with the proposal carried over", async () => {
    const january = await cashAs(actors.owner, company.a, "?month=2027-01");
    expect(january.openingBalance).toEqual({ cents: usd(25040), day: "2027-01-01" });
    expect(january.enteredBalance).toEqual({ cents: usd(18400), day: "2026-12-01" });
    expect(january.inflows.map((entry) => [entry.kind, entry.sourceMonth, entry.day, entry.cents, entry.certainty, entry.projected])).toEqual([
      ["subscription", "2026-11", "2027-01-03", usd(24980), "estimated", false],
      ["in_app_ads", "2026-11", "2027-01-21", usd(1130), "estimated", false],
    ]);
    // January repeats November's costs (December has not ended) and November's plans carry over.
    expect(january.outflows.map((entry) => [entry.group, entry.cents, entry.basisMonth])).toEqual([
      ["marketing", usd(9100), null],
      ["servers", usd(4960), "2026-11"],
      ["ai_agents", usd(1640), "2026-11"],
      ["tools", usd(1160), "2026-11"],
    ]);
    expect(january.monthEndBalanceCents).toBe(usd(34290));
    // Under the proposal December and January both spend 12.300 $: 21.840 $ + 26.110 $ − 20.060 $.
    expect(january.otherScenarioMonthEndCents).toBe(usd(27890));
    expect(january.payoutTable.map((row) => [row.month, row.projected])).toEqual([["2026-11", false], ["2026-12", true], ["2027-01", true]]);

    // The farthest month is the current month + 12; one more is refused.
    const last = await cashAs(actors.owner, company.a, "?month=2027-12");
    expect(last.month).toBe("2027-12");
    const beyond = await request(app(actors.owner)).get(`/api/companies/${company.a}/business-finance/cash?month=2028-01`);
    expect(beyond.status).toBe(400);
    expect(beyond.body).toMatchObject({ code: "invalid_query", details: { field: "month", max: "2027-12" } });
  });

  it("refuses a month without a balance to start from, and bad queries, before it settles anything", async () => {
    const missing = await request(app(actors.owner)).get(`/api/companies/${company.b}/business-finance/cash`);
    expect(missing.status).toBe(409);
    expect(missing.body.code).toBe("cash_balance_missing");
    expect(missing.headers["cache-control"]).toBe("no-store");
    // November ends before the balance's day (1 December): the projection cannot start there.
    const before = await request(app(actors.owner)).get(`/api/companies/${company.a}/business-finance/cash?month=2026-11`);
    expect(before.status).toBe(409);
    expect(before.body).toMatchObject({ code: "cash_balance_missing", details: { reason: "balance_after_month", balanceDay: "2026-12-01" } });
    for (const query of ["?month=2026-13", "?month=12-2026", "?scenario=maybe", "?month=2026-12&month=2027-01"]) {
      const res = await request(app(actors.owner)).get(`/api/companies/${company.a}/business-finance/cash${query}`);
      expect(res.status, query).toBe(400);
      expect(res.body.code, query).toBe("invalid_query");
    }
    expect(settleMock).not.toHaveBeenCalled();
  });

  it("is the owner's: other people and every agent are refused, and the company boundary holds", async () => {
    // The local board is an owner of every company it reaches.
    expect((await cashAs(actors.localBoard)).monthEndBalanceCents).toBe(usd(25040));
    // [actor, status, code of the read, code of the balance write]; a viewer's write is refused by company access first.
    const refusals: Array<[Actor, number, string | undefined, string | undefined]> = [
      [actors.decider, 403, "business_finance_owner_required", "business_finance_owner_required"],
      [actors.viewer, 403, "business_finance_owner_required", undefined],
      [actors.reader, 403, "business_finance_agent_forbidden", "business_finance_agent_forbidden"],
      [actors.otherAgent, 403, "business_finance_agent_forbidden", "business_finance_agent_forbidden"],
      [actors.otherOwner, 403, undefined, undefined],
      [actors.strangerAgent, 403, undefined, undefined],
      [actors.nobody, 401, undefined, undefined],
    ];
    for (const [actor, status, readCode, writeCode] of refusals) {
      const read = await request(app(actor)).get(`/api/companies/${company.a}/business-finance/cash`);
      const write = await putBalance(actor, company.a, { amountCents: usd(1), day: "2026-12-01" });
      for (const [res, code] of [[read, readCode], [write, writeCode]] as const) {
        expect(res.status, JSON.stringify(actor)).toBe(status);
        expect(res.body.code, JSON.stringify(actor)).toBe(code);
        expect(res.headers["cache-control"]).toBe("no-store");
      }
    }
    expect(settleMock).toHaveBeenCalledTimes(1);
    // The owner of A reaches no other company's cash, and a malformed or unknown company is 404.
    const stranger = await request(app(actors.owner)).get(`/api/companies/${company.stranger}/business-finance/cash`);
    expect(stranger.status).toBe(403);
    const malformed = await request(app(actors.owner)).get("/api/companies/not-a-company/business-finance/cash");
    expect(malformed.status).toBe(404);
    expect(malformed.body.code).toBe("not_found");
    const unknown = await request(app(actors.localBoard)).get(`/api/companies/${randomUUID()}/business-finance/cash`);
    expect(unknown.status).toBe(404);
    // The other company's own view reads only its own rows: its balance, its October income (not closed there), its own
    // plan and servers, none of A's.
    const own = await cashAs(actors.otherOwner, company.stranger);
    expect(own.enteredBalance).toEqual({ cents: usd(999999), day: "2026-12-01" });
    expect(own.inflows).toEqual([
      { kind: "subscription", label: "subscription", sourceMonth: "2026-10", cents: usd(77777), day: "2026-12-04", certainty: "estimated", projected: false },
    ]);
    expect(own.outflows.map((entry) => [entry.group, entry.cents])).toEqual([
      ["marketing", usd(5000)],
      ["servers", usd(88888)],
      ["ai_agents", usd(5000)],
    ]);
    // The balance was never written by a refused caller.
    const [row] = await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, company.a));
    expect(row?.cashBalanceCents).toBe(usd(18400));
  });

  it("stores the owner's balance and its day, logs the day only, and starts the projection there", async () => {
    // Finance was never switched on in B: the owner types a balance, which creates the settings row.
    const first = await putBalance(actors.owner, company.b, { amountCents: "2000000", day: "2026-11-20" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    const settings = first.body as BusinessFinanceSettings;
    expect(settings).toMatchObject({ companyId: company.b, enabledAt: null, cashBalanceCents: usd(20000), cashBalanceDay: "2026-11-20", cashBalanceEnteredByUserId: users.owner });
    const logged = await activityRows(company.b, "business_finance.cash_balance_set");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ actorType: "user", actorId: users.owner, entityType: "business_finance_settings", entityId: company.b });
    // H11: the day only, never the amount.
    expect(logged[0]!.details).toEqual({ day: "2026-11-20" });
    expect(JSON.stringify(logged[0]!.details)).not.toMatch(/2000000|20000/);

    // The same balance and day again writes nothing.
    expect((await putBalance(actors.owner, company.b, { amountCents: usd(20000), day: "2026-11-20" })).status).toBe(200);
    expect(await activityRows(company.b, "business_finance.cash_balance_set")).toHaveLength(1);

    // A balance typed in November opens December with the projection to its first day (B has no flows).
    const view = await cashAs(actors.owner, company.b);
    expect(view).toMatchObject({
      enteredBalance: { cents: usd(20000), day: "2026-11-20" },
      openingBalance: { cents: usd(20000), day: "2026-12-01" },
      inflows: [],
      outflows: [{ group: "marketing", cents: usd(0), schedule: "daily", basisMonth: null }],
      monthEndBalanceCents: usd(20000),
      lowPoint: { day: "2026-12-01", balanceCents: usd(20000) },
    });

    // An overdraft is a negative balance; today is the latest day.
    const negative = await putBalance(actors.owner, company.b, { amountCents: "-150000.5", day: "2026-12-01" });
    expect(negative.status).toBe(200);
    expect((negative.body as BusinessFinanceSettings).cashBalanceCents).toBe("-150000.5000000");
    expect(await activityRows(company.b, "business_finance.cash_balance_set")).toHaveLength(2);
    expect((await cashAs(actors.owner, company.b)).monthEndBalanceCents).toBe("-150000.5000000");
  });

  it("refuses a balance day outside today and 400 days back, and a body that is not strict", async () => {
    const future = await putBalance(actors.owner, company.a, { amountCents: usd(100), day: "2026-12-02" });
    expect(future.status).toBe(400);
    // Decision 6 of the phase-3 integration: every refusal of the cash routes carries a finance code.
    expect(future.body.code).toBe("cash_balance_day_out_of_range");
    expect(future.body.details).toEqual({ field: "day", min: "2025-10-27", max: "2026-12-01", code: "cash_balance_day_out_of_range" });
    const old = await putBalance(actors.owner, company.a, { amountCents: usd(100), day: "2025-10-26" });
    expect(old.status).toBe(400);
    expect(old.body).toMatchObject({ code: "cash_balance_day_out_of_range", details: { field: "day" } });
    for (const body of [
      { amountCents: usd(100), day: "2026-12-01", note: "x" },
      { amountCents: "12a", day: "2026-12-01" },
      { amountCents: usd(100), day: "2026-02-30" },
      { amountCents: usd(100) },
      {},
    ]) {
      const res = await putBalance(actors.owner, company.a, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code, JSON.stringify(body)).toBe("invalid_body");
      expect(Array.isArray(res.body.details?.issues), JSON.stringify(body)).toBe(true);
    }
    const [row] = await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, company.a));
    expect(row).toMatchObject({ cashBalanceCents: usd(18400), cashBalanceDay: "2026-12-01" });
    expect(await activityRows(company.a, "business_finance.cash_balance_set")).toHaveLength(0);
  });

  it("applies the cash settings saved with PUT /settings, and the defaults for a stored value out of range", async () => {
    await updateFinanceSettings(db, {
      companyId: company.a,
      userId: users.owner,
      body: { cashSettings: { storePayoutLagDays: 10, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 31 } },
      now: NOW,
    });
    try {
      const view = await cashAs(actors.owner);
      // November's income is paid in December now: on 10 December (30 Nov + 10 days) and on 31 December.
      expect(view.inflows.map((entry) => [entry.kind, entry.sourceMonth, entry.day, entry.cents, entry.certainty])).toEqual([
        ["subscription", "2026-11", "2026-12-10", usd(24980), "estimated"],
        ["in_app_ads", "2026-11", "2026-12-31", usd(1130), "estimated"],
      ]);
      expect(view.monthEndBalanceCents).toBe(usd(27650));
      expect(view.lowPoint).toEqual({ day: "2026-12-09", balanceCents: "1294129.0322581" });
      expect(view.payoutTable[0]).toMatchObject({ month: "2026-11", storePayoutDay: "2026-12-10", inAppAdsPayoutDay: "2026-12-31" });

      // A stored value the settings schema refuses reads as its default (34 days).
      await db
        .update(businessFinanceSettings)
        .set({ cashSettings: { storePayoutLagDays: 500, inAppAdsPayoutMonthsLater: 2 } as never })
        .where(eq(businessFinanceSettings.companyId, company.a));
      const fallback = await cashAs(actors.owner);
      expect(fallback.inflows.map((entry) => entry.day)).toEqual(["2026-12-04", "2026-12-21"]);
      expect(fallback.monthEndBalanceCents).toBe(usd(25040));
    } finally {
      await db.update(businessFinanceSettings).set({ cashSettings: { inAppAdsPayoutMonthsLater: 2 } }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });
});
