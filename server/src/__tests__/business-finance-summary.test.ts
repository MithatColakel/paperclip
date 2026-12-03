import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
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
  businessMonthCloses,
  companies,
  companyMemberships,
  costEvents,
  createDb,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import {
  businessRecurringKey,
  formatMoneyCents,
  sumCents,
  usdToCents,
  type BusinessFinanceCompaniesSummary,
  type BusinessFinanceSummary,
  type BusinessLedgerCategory,
  type BusinessPnlRow,
} from "@paperclipai/shared";
import {
  AREA_A,
  AREA_B,
  AREA_CONTENT,
  AREA_CREATIVE,
  AREA_STORE,
  EXPIRED,
  GAINED,
  PRODUCT_A,
  PRODUCT_B,
  SAMPLE_ROWS,
  SNAPSHOTS,
} from "@paperclipai/shared/business-finance/test-fixtures";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceSummaryRoutes } from "../routes/business-finance-summary.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the company summary (doc/business-finance.md §6.3.4) and the owner's all-companies summary
 * (§6.3.7). The sample month of §12.5 is built in the database (the shared fixture's rows, measures and ids,
 * "Örnek uygulama A/B"), and the routes answer its figures: income 26.110 $, expenses 14.910 $ (48 · 33 · 11 · 8 %),
 * profit 11.200 $, margin 43 %, products A 13.220 $ / B 5.740 $ / shared −7.760 $, subscribers 3.180 → 3.400. AI cost
 * is read from cost_events inside the finance month window, the comparison uses October's same days, budget overruns
 * come from the budgets service's month loader, and the all-companies read lists only owned live companies, each
 * checked on its own, and writes nothing.
 */

type Actor = Record<string, unknown>;

// The decision-card service settles ended cards before the company summary reads (§10.6); its own tests cover the
// settling, this file checks that the summary asks for it (and that the all-companies read does not).
const settleMock = vi.hoisted(() => vi.fn(async (_executor: unknown, _companyId: string, _now: Date) => 0));
vi.mock("../services/business-finance/decision-cards.js", () => ({ settleBusinessDecisionLinks: settleMock }));

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance summary tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today is 28 Nov, the last complete day (asOfDay) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const NBSP = " ";
const usd = (amount: number | string) => usdToCents(amount);
const ZERO = usd(0);
const ADAPTY_CATEGORIES = new Set<BusinessLedgerCategory>(["customers_paid", "store_tax", "refunds", "store_commission"]);

describeEmbeddedPostgres("finance summary (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = {
    a: randomUUID(), // owned, Finance on, the sample month
    b: randomUUID(), // owned, Finance never switched on
    c: randomUUID(), // a member, not an owner
    archived: randomUUID(), // owned, archived
    stranger: randomUUID(), // someone else's
    local: randomUUID(), // the local board's own company
  };
  const users = {
    owner: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    viewer: `u-${randomUUID()}`,
    admin: `u-${randomUUID()}`,
    otherOwner: `u-${randomUUID()}`,
  };
  const agent = { reader: randomUUID(), other: randomUUID(), stranger: randomUUID() };
  const source = {
    adaptyA: randomUUID(),
    adaptyB: randomUUID(),
    appleA: randomUUID(),
    appleB: randomUUID(),
    manualExpenses: randomUUID(),
    manualIncome: randomUUID(),
    paperclipCosts: randomUUID(),
  };
  const overrunInteraction = randomUUID();
  const expiredInteraction = randomUUID();
  const recurringKey = businessRecurringKey("servers", "Örnek sunucu firması");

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
    owner: board(users.owner, [
      membership(company.a, "owner"),
      membership(company.b, "owner"),
      membership(company.c, "operator"),
      membership(company.archived, "owner"),
    ]),
    decider: board(users.decider, [membership(company.a, "operator")]),
    member: board(users.member, [membership(company.a, "operator")]),
    viewer: board(users.viewer, [membership(company.a, "viewer")]),
    admin: board(users.admin, [membership(company.a, "admin")], { isInstanceAdmin: true }),
    instanceAdmin: board(`u-${randomUUID()}`, [], { isInstanceAdmin: true }),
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
    testApp.use("/api", businessFinanceSummaryRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }

  async function summaryAs(actor: Actor, companyId = company.a, query = ""): Promise<BusinessFinanceSummary> {
    const res = await request(app(actor)).get(`/api/companies/${companyId}/business-finance/summary${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessFinanceSummary;
  }

  async function companiesAs(actor: Actor, query = ""): Promise<BusinessFinanceCompaniesSummary> {
    const res = await request(app(actor)).get(`/api/me/business-finance/summary${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessFinanceCompaniesSummary;
  }

  async function activityCount(): Promise<number> {
    const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(activityLog);
    return Number(row?.count ?? 0);
  }

  /** A shared-fixture row as the ledger stores it: Adapty and Apple rows from their sources, the rest typed by the owner. */
  function ledgerRow(row: BusinessPnlRow, index: number) {
    const fromAdapty = ADAPTY_CATEGORIES.has(row.category);
    const fromApple = row.category === "ad_spend";
    const productSource = (adapty: string, apple: string) => (row.projectId === PRODUCT_B ? adapty : apple);
    const sourceId = fromAdapty
      ? productSource(source.adaptyB, source.adaptyA)
      : fromApple
        ? productSource(source.appleB, source.appleA)
        : null;
    const base = {
      companyId: company.a,
      day: row.day,
      direction: row.direction,
      category: row.category,
      entryKind: sourceId ? "source" : "manual",
      areaId: row.areaId,
      projectId: row.projectId,
      subscriptionKind: row.subscriptionKind,
      acquisition: row.acquisition,
      sourceId,
      amountCents: String(row.usdCents),
      currency: "USD",
      fxRate: "1",
      usdCents: String(row.usdCents),
      certainty: row.effectiveCertainty,
      dedupeKey: `sample:${index}`,
      writerKind: fromAdapty ? "pull" : fromApple ? "device" : "user",
      enteredByUserId: sourceId ? null : users.owner,
    };
    // In-app ad income of product A was typed in euros with a last-known rate: final, yet shown as estimated (§3.5).
    if (row.category === "in_app_ads" && row.projectId === PRODUCT_A) {
      return { ...base, amountCents: "80000.0000000", currency: "EUR", fxRate: "0.95", fxRateDay: "2026-11-20", fxEstimated: true, certainty: "final" };
    }
    return base;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-summary-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `S${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
      { id: company.c, name: "Üye olunan örnek şirket", issuePrefix: prefix(company.c) },
      { id: company.archived, name: "Arşivlenmiş örnek şirket", issuePrefix: prefix(company.archived), status: "archived" },
      { id: company.stranger, name: "Yabancı örnek şirket", issuePrefix: prefix(company.stranger) },
      { id: company.local, name: "Yerel örnek şirket", issuePrefix: prefix(company.local) },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name: `${name} kişi`, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    const active = (companyId: string, principalId: string, membershipRole: string) =>
      ({ companyId, principalType: "user", principalId, status: "active", membershipRole });
    await db.insert(companyMemberships).values([
      active(company.a, users.owner, "owner"),
      active(company.b, users.owner, "owner"),
      active(company.c, users.owner, "operator"),
      active(company.archived, users.owner, "owner"),
      active(company.a, users.decider, "operator"),
      active(company.a, users.member, "operator"),
      active(company.a, users.viewer, "viewer"),
      active(company.a, users.admin, "admin"),
      active(company.stranger, users.otherOwner, "owner"),
      // local_trusted gives "local-board" an owner row in the companies it creates; here only in its own company.
      active(company.local, "local-board", "owner"),
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.stranger, companyId: company.stranger, name: "Yabancı ajan", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: PRODUCT_A, companyId: company.a, name: "Örnek uygulama A" },
      { id: PRODUCT_B, companyId: company.a, name: "Örnek uygulama B" },
    ]);
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: now, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.local, enabledAt: now, enabledByUserId: "local-board" },
    ]);

    // Sources: Adapty B in Hata, Apple Ads B late since its 25 Nov data (26 and 27 Nov missing), the others current.
    const recent = new Date(NOW.getTime() - 2 * 3_600_000);
    await db.insert(businessDataSources).values([
      { id: source.adaptyA, companyId: company.a, key: "adapty-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty", projectId: PRODUCT_A, connectionStatus: "connected", connectedAt: recent, lastSuccessAt: recent, lastDataDay: "2026-11-27" },
      { id: source.adaptyB, companyId: company.a, key: "adapty-b", name: "Adapty · Örnek uygulama B", mode: "server_pull", service: "adapty", projectId: PRODUCT_B, connectionStatus: "error", statusCode: "auth_rejected", connectedAt: recent, lastSuccessAt: recent, lastDataDay: "2026-11-27" },
      { id: source.appleA, companyId: company.a, key: "apple-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: PRODUCT_A, connectionStatus: "connected", connectedAt: recent, lastSuccessAt: recent, lastDataDay: "2026-11-27" },
      { id: source.appleB, companyId: company.a, key: "apple-b", name: "Apple Ads · Örnek uygulama B", mode: "device_push", service: "apple_ads", projectId: PRODUCT_B, connectionStatus: "connected", connectedAt: new Date("2026-11-01T05:00:00.000Z"), lastSuccessAt: new Date("2026-11-26T02:08:00.000Z"), lastDataDay: "2026-11-25" },
      { id: source.manualExpenses, companyId: company.a, key: "manual-expenses", name: "Sunucu, araç ve abonelik giderleri", mode: "manual", service: "manual_expenses", connectionStatus: "connected", connectedAt: recent },
      { id: source.manualIncome, companyId: company.a, key: "manual-income", name: "Uygulama içi reklam geliri", mode: "manual", service: "manual_income", connectionStatus: "connected", connectedAt: recent },
      { id: source.paperclipCosts, companyId: company.a, key: "paperclip-costs", name: "Yapay zekâ ve ajan maliyeti", mode: "internal", service: "paperclip_costs", connectionStatus: "connected", connectedAt: recent },
    ]);

    // Areas and November budgets (doc §4.3): 4.500 · 2.500 · 800 · 300 · 1.000.
    const areaRow = (id: string, key: string, name: string, channel: string, projectId: string | null, returnMeasure: string, sortOrder: number) =>
      ({ id, companyId: company.a, key, name, channel, projectId, returnMeasure, status: "active", sortOrder });
    await db.insert(businessAreas).values([
      areaRow(AREA_A, "apple-ads-a", "Apple Ads · Örnek uygulama A", "apple_ads", PRODUCT_A, "campaign", 1),
      areaRow(AREA_B, "apple-ads-b", "Apple Ads · Örnek uygulama B", "apple_ads", PRODUCT_B, "campaign", 2),
      areaRow(AREA_CREATIVE, "kreatif", "Kreatif üretim", "creative", null, "not_measured", 3),
      areaRow(AREA_STORE, "magaza-sayfasi", "Mağaza sayfası çalışması", "store_page", null, "total_method", 4),
      areaRow(AREA_CONTENT, "icerik", "İçerik ve influencer", "content", null, "total_method", 5),
    ]);
    await db.insert(businessBudgets).values(
      ([[AREA_A, 4500], [AREA_B, 2500], [AREA_CREATIVE, 800], [AREA_STORE, 300], [AREA_CONTENT, 1000]] as const).map(([areaId, amount]) => ({
        companyId: company.a,
        areaId,
        month: "2026-11",
        amountCents: usd(amount),
        status: "approved",
        decidedByUserId: users.owner,
        decidedAt: now,
      })),
    );

    // The sample month's ledger, then October: same-day rows for the comparison and a recurring invoice with no
    // November entry yet (a reminder from the 25th).
    await db.insert(businessLedgerEntries).values(SAMPLE_ROWS.map((row, index) => ledgerRow(row, index)));
    const octoberRow = (day: string, category: BusinessLedgerCategory, amount: number, extra: Record<string, unknown> = {}) => ({
      companyId: company.a,
      day,
      direction: category === "customers_paid" ? "income" : "expense",
      category,
      entryKind: category === "customers_paid" ? "source" : "manual",
      sourceId: category === "customers_paid" ? source.adaptyA : null,
      projectId: category === "customers_paid" ? PRODUCT_A : null,
      amountCents: usd(amount),
      currency: "USD",
      fxRate: "1",
      usdCents: usd(amount),
      dedupeKey: `october:${day}:${category}`,
      writerKind: category === "customers_paid" ? "pull" : "user",
      ...extra,
    });
    await db.insert(businessLedgerEntries).values([
      octoberRow("2026-10-10", "customers_paid", 23500),
      octoberRow("2026-10-12", "servers", 12280, { vendor: "Örnek sunucu firması", recurring: true, recurringKey, enteredByUserId: users.owner }),
      octoberRow("2026-10-29", "customers_paid", 5000),
      // A voided row counts nowhere.
      octoberRow("2026-11-09", "tools", 777, { voidedAt: now, voidedByUserId: users.owner, voidReason: "Yanlış tutar" }),
      // Fixed costs, stored while their switch is off (plan §11 item 1).
      octoberRow("2026-11-05", "fixed_other", 500),
      // Another company's money never reaches this company's summary.
      octoberRow("2026-11-12", "customers_paid", 99999, { companyId: company.stranger, sourceId: null, projectId: null, entryKind: "manual", writerKind: "user" }),
    ]);

    // Subscriber measures (Adapty): snapshots, new paid subscribers by acquisition and the expired chart.
    const measure = (metric: string, day: string, projectId: string | null, value: number, acquisition: string | null, key: string) => ({
      companyId: company.a,
      day,
      metric,
      unit: "count",
      value: String(value),
      projectId,
      acquisition,
      sourceId: projectId === PRODUCT_B ? source.adaptyB : source.adaptyA,
      dedupeKey: key,
    });
    await db.insert(businessMeasures).values([
      ...SNAPSHOTS.map((row, index) => measure("active_paid_subscribers", row.day, row.projectId, row.value, null, `snapshot:${index}`)),
      ...GAINED.map((row, index) => measure("new_paid_subscribers", row.day, row.projectId, row.value, row.acquisition, `gained:${index}`)),
      ...EXPIRED.map((row, index) => measure("expired_subscribers", row.day, row.projectId, row.value, null, `expired:${index}`)),
      // Another metric never enters the movement.
      measure("trials_started", "2026-11-12", PRODUCT_A, 900, null, "trials:1"),
    ]);

    // AI and agent cost (H8), Istanbul = UTC+3: 400 $ at 00:30 on 1 Nov (still 31 Oct in UTC) and 1.240 $ on 15 Nov
    // count in November; 999 $ at 00:30 on 28 Nov is after asOfDay; October has 1.640 $ in its first 27 days and 100 $
    // on 31 Oct at 23:30; another company's cost never counts.
    const cost = (companyId: string, agentId: string, occurredAt: string, cents: number) => ({
      companyId, agentId, provider: "anthropic", model: "örnek-model", costCents: cents, occurredAt: new Date(occurredAt),
    });
    await db.insert(costEvents).values([
      cost(company.a, agent.reader, "2026-10-31T21:30:00.000Z", 40000),
      cost(company.a, agent.other, "2026-11-15T10:00:00.000Z", 124000),
      cost(company.a, agent.reader, "2026-11-27T21:30:00.000Z", 99900),
      cost(company.a, agent.reader, "2026-10-15T10:00:00.000Z", 164000),
      cost(company.a, agent.reader, "2026-10-31T20:30:00.000Z", 10000),
      cost(company.stranger, agent.stranger, "2026-11-10T10:00:00.000Z", 500000),
    ]);

    // Cards: an open overrun card on area A (pending), and a budget request whose card expired unanswered.
    const hostA = randomUUID();
    const hostB = randomUUID();
    await db.insert(issues).values([
      { id: hostA, companyId: company.a, title: "Bütçe aşımı: Apple Ads · Örnek uygulama A", status: "todo", priority: "medium", identifier: `${prefix(company.a)}-1` },
      { id: hostB, companyId: company.a, title: "Bütçe isteği: Kreatif üretim", status: "todo", priority: "medium", identifier: `${prefix(company.a)}-2` },
    ]);
    const card = (id: string, issueId: string, status: string) => ({
      id, companyId: company.a, issueId, kind: "request_confirmation", status, title: "Kart", payload: { version: 1, prompt: "Onay?" } as never,
    });
    await db.insert(issueThreadInteractions).values([card(overrunInteraction, hostA, "pending"), card(expiredInteraction, hostB, "expired")]);
    await db.insert(businessDecisionLinks).values([
      { companyId: company.a, kind: "budget_overrun", interactionId: overrunInteraction, issueId: hostA, areaId: AREA_A, month: "2026-11", state: "open", openedByActorType: "user", openedById: users.owner },
      { companyId: company.a, kind: "budget_request", interactionId: expiredInteraction, issueId: hostB, areaId: AREA_CREATIVE, month: "2026-12", state: "open", openedByActorType: "user", openedById: users.decider },
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  beforeEach(() => {
    settleMock.mockClear();
  });

  it("answers the sample month: income 26.110 $, expenses 14.910 $, profit 11.200 $, margin 43 %", async () => {
    const summary = await summaryAs(actors.owner);
    expect(summary).toMatchObject({ month: "2026-11", asOfDay: "2026-11-27", partial: true, financeTimeZone: "Europe/Istanbul", certainty: "estimated" });
    expect(summary.pnl.income).toEqual({
      customersPaidCents: usd(33600),
      storeTaxCents: usd(-2400),
      refundsCents: usd(-740),
      storeCommissionCents: usd(-5480),
      subscriptionNetCents: usd(24980),
      subscriptionTotalCents: usd(24980),
      split: { newCents: usd(9240), renewalCents: usd(15740), unknownCents: ZERO, newPercent: "37", renewalPercent: "63" },
      inAppAdsCents: usd(1130),
      inAppAdsEstimated: true,
      otherIncomeCents: ZERO,
      totalCents: usd(26110),
    });
    expect(summary.pnl.expense.groups.map((group) => [group.group, group.cents, group.sharePercent])).toEqual([
      ["marketing", usd(7150), "48"],
      ["servers", usd(4960), "33"],
      ["ai_agents", usd(1640), "11"],
      ["tools", usd(1160), "8"],
      ["other_expense", ZERO, "0"],
    ]);
    expect(summary.pnl.expense.groups[0]!.lines).toEqual([
      { key: `ad_spend:${AREA_A}`, label: "Apple Ads · Örnek uygulama A", cents: usd(4180), areaId: AREA_A },
      { key: `ad_spend:${AREA_B}`, label: "Apple Ads · Örnek uygulama B", cents: usd(2240), areaId: AREA_B },
      { key: "creative", label: "Kreatif üretim", cents: usd(610) },
      { key: "store_page", label: "Mağaza sayfası çalışması", cents: usd(120) },
      { key: "content", label: "İçerik ve influencer", cents: ZERO },
    ]);
    expect(summary.pnl).toMatchObject({ profitCents: usd(11200), marginPercent: "43", basis: "net", grossWarning: false });
    expect(summary.pnl.expense.totalCents).toBe(usd(14910));
    expect(formatMoneyCents(summary.pnl.income.totalCents, { locale: "tr" })).toBe(`26.110${NBSP}$`);
    expect(formatMoneyCents(summary.pnl.profitCents, { locale: "tr" })).toBe(`11.200${NBSP}$`);

    expect(summary.products.map((product) => [product.name, product.incomeCents, product.directCents, product.contributionCents, product.sharePercent])).toEqual([
      ["Örnek uygulama A", usd(17900), usd(4680), usd(13220), "69"],
      ["Örnek uygulama B", usd(8210), usd(2470), usd(5740), "31"],
    ]);
    expect(summary.products[0]!.directLines.map((line) => [line.key, line.cents])).toEqual([["ad_spend", usd(4180)], ["creative", usd(380)], ["store_page", usd(120)]]);
    // "Ortak giderler" −7.760 $: Σ contributions + shared income − shared cost = profit (§4.1.1).
    expect(sumCents([...summary.products.map((product) => product.contributionCents), summary.shared.incomeCents, `-${summary.shared.costCents}`])).toBe(usd(11200));
    expect(summary.shared).toEqual({
      incomeCents: ZERO,
      costCents: usd(7760),
      lines: [
        { key: "servers", label: "Sunucular", cents: usd(4960) },
        { key: "ai_agents", label: "Yapay zekâ ve ajanlar", cents: usd(1640) },
        { key: "tools", label: "Araçlar", cents: usd(1160) },
      ],
    });

    expect(summary.subscribers).toMatchObject({
      start: 3180, end: 3400, gained: 1040, gainedByAcquisition: { ad: 446, organic: 594, unknown: 0 }, lost: 820, lostPercent: "26",
      returningAndOther: 0, net: 220, netPercent: "7",
    });
    expect(summary.subscribers!.perProduct.map((row) => [row.name, row.start, row.end, row.lost, row.returningAndOther])).toEqual([
      ["Örnek uygulama A", 2230, 2390, 570, 0],
      ["Örnek uygulama B", 950, 1010, 250, 0],
    ]);
    expect(summary.totalPicture).toEqual({
      ratio: "1.2923", adRatio: "0.6199", newIncomeCents: usd(9240), marketingSpendCents: usd(7150), adSpendCents: usd(6420),
    });
  });

  it("compares with October's same days and lists six months with October's whole month", async () => {
    const summary = await summaryAs(actors.owner);
    // October 1–27: income 23.500 $, expense 12.280 $ servers + 1.640 $ AI = 13.920 $, profit 9.580 $.
    expect(summary.comparison).toEqual({
      previousMonth: "2026-10", throughDay: 27, incomeChangePercent: "11", expenseChangePercent: "7", profitChangePercent: "17",
      previousProfitCents: usd(9580),
    });
    expect(summary.sixMonths.map((point) => point.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    // The whole of October: 23.500 + 5.000 income; servers 12.280 + 500 and AI 1.640 + 100 (31 Oct, 23:30 Istanbul).
    expect(summary.sixMonths[4]).toEqual({ month: "2026-10", incomeCents: usd(28500), expenseCents: usd(14520), profitCents: usd(13980), partial: false, throughDay: "2026-10-31" });
    expect(summary.sixMonths[5]).toEqual({ month: "2026-11", incomeCents: usd(26110), expenseCents: usd(14910), profitCents: usd(11200), partial: true, throughDay: "2026-11-27" });
    expect(summary.sixMonths[0]).toMatchObject({ incomeCents: ZERO, expenseCents: ZERO, profitCents: ZERO, partial: false });
  });

  it("shows each source's freshness and the attention list, budget overruns from the budgets service", async () => {
    const summary = await summaryAs(actors.owner);
    expect(summary.freshness.map((row) => [row.name, row.displayStatus, row.lastDataDay, row.missingDays])).toEqual([
      ["Adapty · Örnek uygulama A", "connected", "2026-11-27", 0],
      ["Adapty · Örnek uygulama B", "error", "2026-11-27", 0],
      ["Apple Ads · Örnek uygulama A", "connected", "2026-11-27", 0],
      ["Apple Ads · Örnek uygulama B", "late", "2026-11-25", 2],
      ["Sunucu, araç ve abonelik giderleri", "connected", null, 0],
      ["Uygulama içi reklam geliri", "connected", null, 0],
      ["Yapay zekâ ve ajan maliyeti", "connected", null, 0],
    ]);
    expect(summary.freshness[3]).toMatchObject({ sourceId: source.appleB, lastSuccessAt: "2026-11-26T02:08:00.000Z" });
    // Decision 7: each row names the source's way; a manual source lists the recurring invoices not entered this month.
    expect(summary.freshness.map((row) => [row.mode, row.reminders])).toEqual([
      ["server_pull", undefined],
      ["server_pull", undefined],
      ["device_push", undefined],
      ["device_push", undefined],
      ["manual", ["Örnek sunucu firması"]],
      ["manual", []],
      ["internal", undefined],
    ]);

    expect(summary.attention.map((entry) => [entry.kind, entry.severity])).toEqual([
      ["source_error", "high"],
      ["budget_overrun", "high"],
      ["budget_overrun", "high"],
      ["source_late", "normal"],
      ["missing_invoice", "normal"],
      ["fx_estimated", "normal"],
    ]);
    const [error, overrunA, overrunB, late, invoice, fx] = summary.attention;
    expect(error).toMatchObject({ title: "Adapty · Örnek uygulama B: veri gelmiyor", link: { path: "/finance/sources" } });
    // Area A: 4.640 $ forecast (binding), 140 $ over, fills on 30 Nov; its open overrun card is the link.
    expect(overrunA).toMatchObject({
      title: "Apple Ads · Örnek uygulama A bütçesi 30 Kas tarihinde dolacak",
      detail: `4.500${NBSP}$'ın 4.180${NBSP}$'ı harcandı; ay sonu tahmini 4.640${NBSP}$. Kart sende: 140${NBSP}$ ek ver ya da tavanı koru.`,
      link: { path: `/decision-center/interaction/${overrunInteraction}`, interactionId: overrunInteraction },
    });
    // Area B: its device delivered through 25 Nov, so the missing days are projected at its pace (2.656,67 $).
    expect(overrunB).toMatchObject({
      title: "Apple Ads · Örnek uygulama B bütçesi 29 Kas tarihinde dolacak",
      link: { path: "/finance/budget" },
      params: { areaId: AREA_B, forecastCents: "265666.6666667", cardNeeded: true, interactionId: null },
    });
    expect(late).toMatchObject({ title: "Apple Ads · Örnek uygulama B 2 gündür veri göndermedi", params: { sourceId: source.appleB, missingDays: 2 } });
    expect(invoice).toMatchObject({
      title: "Örnek sunucu firması faturası girilmedi",
      params: { recurringKey, category: "servers", lastEnteredDay: "2026-10-12" },
      // Decision 7: Kayıtlar opens "Gider gir" prefilled from this reminder.
      link: { path: `/finance/entries?new=expense&recurringKey=${encodeURIComponent(recurringKey)}` },
    });
    // Decision 7, narrowed by review 1b #16: Kayıtlar filtered to the rows priced with a last-known rate only.
    expect(fx).toMatchObject({ title: "1 kayıt son bilinen kurla çevrildi", link: { path: "/finance/entries?fxEstimated=1" } });
    // Decision 11: every item carries the params a screen words it from.
    expect(summary.attention.every((entry) => entry.params && Object.keys(entry.params).length > 0)).toBe(true);
  });

  it("settles ended cards before the read and writes nothing itself", async () => {
    const before = await activityCount();
    await summaryAs(actors.owner);
    expect(settleMock).toHaveBeenCalledTimes(1);
    expect(settleMock).toHaveBeenCalledWith(db, company.a, NOW);
    expect(await activityCount()).toBe(before);
  });

  it("answers a past month whole and a future month without data, keeping the months before it", async () => {
    // October is closed (phase 3 rows): its figures read "Kesin"; November stays "Tahmini" (H7).
    await db.insert(businessMonthCloses).values({ companyId: company.a, month: "2026-10", state: "closed", closedAt: NOW, closedByUserId: users.owner });
    const october = await summaryAs(actors.owner, company.a, "?month=2026-10");
    expect(october).toMatchObject({ month: "2026-10", partial: false, asOfDay: "2026-11-27", certainty: "final" });
    expect((await summaryAs(actors.owner)).certainty).toBe("estimated");
    expect(october.pnl).toMatchObject({ profitCents: usd(13980) });
    expect(october.pnl.income.totalCents).toBe(usd(28500));
    expect(october.pnl.expense.groups.find((group) => group.group === "ai_agents")!.cents).toBe(usd(1740));
    // September had nothing: no change percent, the previous profit is 0.
    expect(october.comparison).toEqual({
      previousMonth: "2026-09", throughDay: 30, incomeChangePercent: null, expenseChangePercent: null, profitChangePercent: null, previousProfitCents: ZERO,
    });
    // Budget items speak of the month in progress; the sources' state is current.
    expect(october.attention.map((entry) => entry.kind)).toEqual(["source_error", "source_late"]);
    // October's own snapshots are missing: "veri yok".
    expect(october.subscribers).toBeNull();

    const december = await summaryAs(actors.owner, company.a, "?month=2026-12");
    expect(december).toMatchObject({ month: "2026-12", partial: false, comparison: null, subscribers: null, products: [] });
    expect(december.pnl).toMatchObject({ profitCents: ZERO, marginPercent: null });
    expect(december.sixMonths.map((point) => [point.month, point.profitCents, point.partial])).toEqual([
      ["2026-07", ZERO, false],
      ["2026-08", ZERO, false],
      ["2026-09", ZERO, false],
      ["2026-10", usd(13980), false],
      ["2026-11", usd(11200), true],
      ["2026-12", ZERO, false],
    ]);
  });

  it("counts salaries and fixed costs only while their switches are on", async () => {
    const setSwitches = (includeSalaries: boolean, includeFixedCosts: boolean) =>
      db.update(businessFinanceSettings).set({ includeSalaries, includeFixedCosts }).where(eq(businessFinanceSettings.companyId, company.a));
    await setSwitches(true, false);
    try {
      const salaries = await summaryAs(actors.owner);
      expect(salaries.pnl.expense.totalCents).toBe(usd(17910));
      expect(salaries.pnl.expense.groups.map((group) => group.group)).toEqual(["marketing", "servers", "ai_agents", "tools", "salaries", "other_expense"]);
      expect(salaries.pnl.profitCents).toBe(usd(8200));
      expect(salaries.shared.costCents).toBe(usd(10760));
      await setSwitches(true, true);
      const both = await summaryAs(actors.owner);
      expect(both.pnl.expense.totalCents).toBe(usd(18410));
      expect(both.pnl.expense.groups.map((group) => group.group)).toContain("fixed_other");
      expect(both.pnl.profitCents).toBe(usd(7700));
      expect(both.sixMonths[5]!.profitCents).toBe(usd(7700));
    } finally {
      await setSwitches(false, false);
    }
    // Off again: the sample month's 14.910 $.
    expect((await summaryAs(actors.owner)).pnl.expense.totalCents).toBe(usd(14910));
  });

  it("is open to owners only, also while the module is off", async () => {
    // The local board is an owner of every company it reaches.
    expect((await summaryAs(actors.localBoard)).pnl.profitCents).toBe(usd(11200));
    // Owner 2026-12-03: a company admin reads it as an owner does.
    expect((await summaryAs(actors.admin)).pnl.profitCents).toBe(usd(11200));
    // Finance never switched on in B: the owner still reads it (empty).
    const off = await summaryAs(actors.owner, company.b);
    expect(off).toMatchObject({ freshness: [], attention: [], products: [], subscribers: null });
    expect(off.pnl.income.totalCents).toBe(ZERO);

    const refusals: Array<[Actor, number, string | undefined]> = [
      [actors.decider, 403, "business_finance_owner_required"],
      [actors.member, 403, "business_finance_owner_required"],
      [actors.viewer, 403, "business_finance_owner_required"],
      [actors.reader, 403, "business_finance_agent_forbidden"],
      [actors.otherAgent, 403, "business_finance_agent_forbidden"],
      [actors.instanceAdmin, 403, undefined],
      [actors.otherOwner, 403, undefined],
      [actors.strangerAgent, 403, undefined],
      [actors.nobody, 401, undefined],
    ];
    for (const [actor, status, code] of refusals) {
      const res = await request(app(actor)).get(`/api/companies/${company.a}/business-finance/summary`);
      expect(res.status, JSON.stringify(actor)).toBe(status);
      if (code) expect(res.body.code, JSON.stringify(actor)).toBe(code);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    const malformed = await request(app(actors.owner)).get("/api/companies/not-a-company/business-finance/summary");
    expect(malformed.status).toBe(404);
    expect(malformed.body.code).toBe("not_found");
    const unknown = await request(app(actors.localBoard)).get(`/api/companies/${randomUUID()}/business-finance/summary`);
    expect(unknown.status).toBe(404);
    const badMonth = await request(app(actors.owner)).get(`/api/companies/${company.a}/business-finance/summary?month=2026-13`);
    expect(badMonth.status).toBe(400);
    expect(badMonth.body.code).toBe("invalid_query");
    // Only the three reads that passed every check settled cards (the local board's, the admin's and the owner's of B).
    expect(settleMock).toHaveBeenCalledTimes(3);
  });

  it("lists every live company the person owns, each with its month, and writes nothing", async () => {
    const before = await activityCount();
    const summary = await companiesAs(actors.owner);
    expect(summary.month).toBe("2026-11");
    // B (Finance off) and A, by name; not the company where the person is only a member, the archived one or others.
    expect(summary.companies.map((row) => [row.name, row.enabled])).toEqual([
      ["Başka örnek şirket", false],
      ["Örnek şirket", true],
    ]);
    const [off, sample] = summary.companies;
    // Decision 9: `comparison` is on every row, null where Finance is off.
    expect(off).toEqual({ companyId: company.b, name: "Başka örnek şirket", issuePrefix: expect.any(String), enabled: false, comparison: null });
    expect(sample).toMatchObject({
      companyId: company.a,
      pnl: { incomeCents: usd(26110), expenseCents: usd(14910), profitCents: usd(11200), marginPercent: "43", partial: true, throughDay: "2026-11-27" },
      // The budget month's totals (doc §4.3): plan 9.100 $, spent 7.150 $, forecast 8.096,67 $.
      marketing: { spentCents: usd(7150), planCents: usd(9100), forecastCents: "809666.6666667" },
      // The open overrun card waits; the budget request whose card expired unanswered does not.
      waitingMoneyDecisions: 1,
      dataHealth: { lateSources: 1, errorSources: 1 },
    });
    expect(sample!.sixMonths!.map((point) => point.profitCents)).toEqual([ZERO, ZERO, ZERO, ZERO, usd(13980), usd(11200)]);
    // "Ekim 9.580 $ · +%17": October's same days, never its whole month (13.980 $), as GET /summary gives it.
    expect(sample!.comparison).toMatchObject({ previousMonth: "2026-10", throughDay: 27, profitChangePercent: "17", previousProfitCents: usd(9580) });
    expect(summary.totals).toEqual({
      incomeCents: usd(26110), expenseCents: usd(14910), profitCents: usd(11200), waitingMoneyDecisions: 1, companyCount: 2, enabledCount: 1,
    });
    expect(settleMock).not.toHaveBeenCalled();
    expect(await activityCount()).toBe(before);

    const october = await companiesAs(actors.owner, "?month=2026-10");
    expect(october.companies.find((row) => row.companyId === company.a)?.pnl).toMatchObject({ profitCents: usd(13980), partial: false, throughDay: "2026-10-31" });
  });

  it("reads each company with its own owner check and refuses nothing it should show", async () => {
    // The local board: only the live company where its own membership is an active owner.
    const local = await companiesAs(actors.localBoard);
    expect(local.companies.map((row) => [row.companyId, row.enabled])).toEqual([[company.local, true]]);
    expect(local.companies[0]).toMatchObject({ pnl: { incomeCents: ZERO, profitCents: ZERO }, waitingMoneyDecisions: 0, dataHealth: { lateSources: 0, errorSources: 0 } });
    // A membership that says "owner" for a company the person cannot reach (no company access) is left out by that
    // company's own check; the other company is still read.
    const narrowed = board(users.owner, [membership(company.a, "owner"), membership(company.stranger, "owner")]);
    (narrowed.companyIds as string[]).splice((narrowed.companyIds as string[]).indexOf(company.stranger), 1);
    expect((await companiesAs(narrowed)).companies.map((row) => row.companyId)).toEqual([company.a]);
    // Owner 2026-12-03: a company admin's companies are listed as an owner's are.
    expect((await companiesAs(actors.admin)).companies.map((row) => row.companyId)).toEqual([company.a]);
    // A person who owns nothing gets an empty list, not a refusal.
    const member = await companiesAs(actors.member);
    expect(member).toEqual({
      month: "2026-11",
      companies: [],
      totals: { incomeCents: ZERO, expenseCents: ZERO, profitCents: ZERO, waitingMoneyDecisions: 0, companyCount: 0, enabledCount: 0 },
    });
    // Agents and callers without a person are refused.
    for (const [actor, status, code] of [
      [actors.reader, 403, "business_finance_agent_forbidden"],
      [actors.otherAgent, 403, "business_finance_agent_forbidden"],
      [actors.nobody, 401, undefined],
    ] as const) {
      const res = await request(app(actor)).get("/api/me/business-finance/summary");
      expect(res.status).toBe(status);
      if (code) expect(res.body.code).toBe(code);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    const badMonth = await request(app(actors.owner)).get("/api/me/business-finance/summary?month=november");
    expect(badMonth.status).toBe(400);
    expect(badMonth.body.code).toBe("invalid_query");
  });

  // Decision C of the phase-1b review (2026-11-29): the 50-company cap comes after each company's owner check, so a
  // company the check refuses never shortens the list.
  it("reads the first 50 owned companies, by name, that pass their own owner check", async () => {
    const many = Array.from({ length: 51 }, (_, index) => ({ id: randomUUID(), name: `Örnek grup ${String(index + 1).padStart(2, "0")}` }));
    await db.insert(companies).values(
      many.map((entry) => ({ id: entry.id, name: entry.name, issuePrefix: `G${entry.id.replace(/-/g, "").slice(0, 6).toUpperCase()}` })),
    );
    const person = board(`u-${randomUUID()}`, many.map((entry) => membership(entry.id, "owner")));
    // The first company by name is outside the person's company access, so its own owner check refuses it.
    (person.companyIds as string[]).splice(0, 1);
    const summary = await companiesAs(person);
    expect(summary.companies.map((row) => row.companyId)).toEqual(many.slice(1).map((entry) => entry.id));
    expect(summary.totals).toMatchObject({ companyCount: 50, enabledCount: 0 });
  });

  // Phase-2 integration (2026-11-29): with returns on, the companies page reads each company's "Reklamın getirisi"
  // (`adReturn30`) and verdict counts, which the all-companies read now fills from Getiri's own loader.
  it("gives each company with Finance on its month's ad return at 30 days and its verdict counts", async () => {
    const own = { company: randomUUID(), product: randomUUID(), source: randomUUID(), campaign: randomUUID() };
    await db.insert(companies).values({ id: own.company, name: "Getiri örnek şirketi", issuePrefix: `R${own.company.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(projects).values({ id: own.product, companyId: own.company, name: "Örnek uygulama C" });
    await db.insert(businessFinanceSettings).values({ companyId: own.company, enabledAt: NOW, enabledByUserId: "synthetic-owner" });
    await db.insert(businessDataSources).values({
      id: own.source, companyId: own.company, key: "apple-ads-ornek-c", name: "Apple Ads · Örnek uygulama C", mode: "device_push",
      service: "apple_ads", projectId: own.product, connectionStatus: "connected",
    });
    await db.insert(businessCampaigns).values({
      id: own.campaign, companyId: own.company, sourceId: own.source, externalId: "1500000201", name: "Örnek kampanya C", channel: "apple_ads",
      projectId: own.product, firstSeenDay: "2026-10-01", lastSeenDay: "2026-11-27",
    });
    // 10 $ a day from 1 October; the October cohorts old enough for day 30 (1–28 Oct) bring 12 $ each: 1,20 $ per 1 $.
    const days = (from: string, to: string) => {
      const out: string[] = [];
      for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) out.push(new Date(at).toISOString().slice(0, 10));
      return out;
    };
    await db.insert(businessLedgerEntries).values(days("2026-10-01", "2026-11-27").map((day) => ({
      companyId: own.company, day, direction: "expense", category: "ad_spend", entryKind: "manual", projectId: own.product,
      businessCampaignId: own.campaign, amountCents: usd(10), currency: "USD", fxRate: "1", usdCents: usd(10), dedupeKey: `test:${randomUUID()}`, writerKind: "user",
    })));
    await db.insert(businessCohortReturns).values(days("2026-10-01", "2026-10-28").map((installDay) => ({
      companyId: own.company, projectId: own.product, scope: "campaign", businessCampaignId: own.campaign, installDay, ageDays: 30,
      grossCents: usd(15), proceedsCents: usd(13.2), netCents: usd(12), measuredAt: NOW, dedupeKey: `cohort:${randomUUID()}`,
    })));
    const summary = await companiesAs(board(`u-${randomUUID()}`, [membership(own.company, "owner")]));
    // Day 60 has no cohort yet, so the campaign is still "Erken" (owner 2026-11-28: the first verdict comes at day 60).
    expect(summary.companies).toEqual([
      expect.objectContaining({ companyId: own.company, enabled: true, adReturn30: "1.2000", verdictCounts: { profitable: 0, borderline: 0, losing: 0, early: 1 } }),
    ]);
  });
});
