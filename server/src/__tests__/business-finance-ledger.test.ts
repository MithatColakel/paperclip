import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  assets,
  authUsers,
  businessAreas,
  businessBudgets,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMonthCloses,
  companies,
  costEvents,
  createDb,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import type {
  BusinessEntriesResponse,
  BusinessEntryVoidResult,
  BusinessLedgerEntryDetail,
  BusinessLedgerEntryView,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceLedgerRoutes, type BusinessFinanceLedgerRoutesOptions } from "../routes/business-finance-ledger.js";
import { decodeEntriesCursor, encodeEntriesCursor } from "../services/business-finance/ledger.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the ledger routes of phase 1b (doc/business-finance.md §6.3.2): the owner-only access rule, Kayıtlar's
 * list (order, paging across the virtual AI-cost rows read from cost_events in the finance time zone's days, filters,
 * totals), the CSV export and its activity row, one entry's history, chain and links, the manual entry rules, voids
 * with replacements and the company boundary. Exchange rates and the recompute are in business-finance-fx-rates.test.ts.
 */

type Actor = Record<string, unknown>;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance ledger tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov, the last complete day (asOfDay) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");

describe("entries cursor (pure)", () => {
  it("round-trips ledger and virtual cursors and refuses anything else with invalid_query", () => {
    const ledger = { kind: "ledger" as const, day: "2026-11-27", createdAt: "2026-11-27T05:10:00.123456Z", id: randomUUID() };
    expect(decodeEntriesCursor(encodeEntriesCursor(ledger))).toEqual(ledger);
    expect(decodeEntriesCursor(encodeEntriesCursor({ kind: "virtual", day: "2026-11-26" }))).toEqual({ kind: "virtual", day: "2026-11-26" });
    const bad = [
      "!!",
      Buffer.from("2026-11-27|x|y").toString("base64url"),
      Buffer.from("2026-13-01|v|").toString("base64url"),
      Buffer.from(`2026-11-27|2026-11-27T05:10:00Z|${randomUUID()}`).toString("base64url"),
      Buffer.from("2026-11-27|v|extra").toString("base64url"),
    ];
    for (const value of bad) {
      expect(() => decodeEntriesCursor(value), value).toThrowError(expect.objectContaining({ status: 400, details: expect.objectContaining({ code: "invalid_query" }) }));
    }
  });
});

describeEmbeddedPostgres("finance ledger routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID(), x: randomUUID() };
  const area = { apple: randomUUID(), creative: randomUUID(), archived: randomUUID(), b: randomUUID() };
  const roadmap = { a: randomUUID(), b: randomUUID() };
  const asset = { pdf: randomUUID(), text: randomUUID(), b: randomUUID() };
  const source = { adapty: randomUUID(), apple: randomUUID(), manualExpenses: randomUUID(), manualIncome: randomUUID(), costs: randomUUID(), b: randomUUID() };
  const entry = {
    ad: randomUUID(), paid: randomUUID(), refund: randomUUID(), servers: randomUUID(), inAppAds: randomUUID(),
    voided: randomUUID(), october: randomUUID(), june: randomUUID(), b: randomUUID(),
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
    member: board(users.member, company.a, "operator"),
    ownerB: board(users.ownerB, company.b, "owner"),
    localBoard: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    reader: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.reader, runId: randomUUID() },
    other: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.other },
    agentB: { type: "agent", source: "agent_key", companyId: company.b, agentId: agent.b },
  } satisfies Record<string, Actor>;

  function app(actor: Actor = actors.owner, options: BusinessFinanceLedgerRoutesOptions = {}) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceLedgerRoutes(db, { now: () => NOW, ...options }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;

  async function list(query = "", actor: Actor = actors.owner): Promise<BusinessEntriesResponse> {
    const res = await request(app(actor)).get(`${base()}/entries${query ? `?${query}` : ""}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessEntriesResponse;
  }
  const idsOf = (entries: Array<{ id: string }>) => entries.map((row) => row.id);
  async function activities(action: string) {
    return db
      .select({ entityType: activityLog.entityType, entityId: activityLog.entityId, actorType: activityLog.actorType, actorId: activityLog.actorId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action)))
      .orderBy(asc(activityLog.createdAt));
  }
  function ledgerRow(input: Partial<LedgerInsert> & Pick<LedgerInsert, "day" | "direction" | "category" | "usdCents">): LedgerInsert {
    return {
      companyId: company.a,
      entryKind: "manual",
      amountCents: input.usdCents,
      currency: "USD",
      fxRate: "1",
      writerKind: "user",
      dedupeKey: `test:${randomUUID()}`,
      ...input,
    };
  }
  async function post(body: Record<string, unknown>, actor: Actor = actors.owner) {
    return request(app(actor)).post(`${base()}/entries`).send(body);
  }
  const expense = (extra: Record<string, unknown> = {}) => ({
    day: "2026-11-20", direction: "expense", category: "servers", amount: "120.50", currency: "USD", certainty: "estimated", ...extra,
  });

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-ledger-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `L${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values([
      { id: users.owner, name: "Sahip", email: "sahip@example.test", createdAt: now, updatedAt: now },
      { id: users.member, name: "Üye", email: "uye@example.test", createdAt: now, updatedAt: now },
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.b, companyId: company.b, name: "Diğer şirketin ajanı", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.x, companyId: company.b, name: "Başka ürün" },
    ]);
    // The authorized agent is still refused: ledger routes are owner-only (§5.2).
    await db.insert(businessFinanceSettings).values({ companyId: company.a, enabledAt: now, enabledByUserId: users.owner, agentReaderIds: [agent.reader] });
    await db.insert(businessAreas).values([
      { id: area.apple, companyId: company.a, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: project.a, returnMeasure: "campaign", status: "active" },
      { id: area.creative, companyId: company.a, key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, returnMeasure: "not_measured", status: "active" },
      { id: area.archived, companyId: company.a, key: "icerik", name: "İçerik ve influencer", channel: "content", projectId: null, returnMeasure: "total_method", status: "archived", archivedAt: now },
      { id: area.b, companyId: company.b, key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, returnMeasure: "not_measured", status: "active" },
    ]);
    await db.insert(businessBudgets).values({ companyId: company.a, areaId: area.apple, month: "2026-11", amountCents: "450000.0000000", status: "approved", decidedAt: now });
    await db.insert(roadmapItems).values([
      { id: roadmap.a, companyId: company.a, kind: "campaign", title: "Black Friday 2026", status: "active" },
      { id: roadmap.b, companyId: company.b, kind: "campaign", title: "Başka kampanya", status: "active" },
    ]);
    await db.insert(assets).values([
      { id: asset.pdf, companyId: company.a, provider: "local_disk", objectKey: `a/${asset.pdf}`, contentType: "application/pdf", byteSize: 10, sha256: "0".repeat(64), originalFilename: "fatura-kasim.pdf" },
      { id: asset.text, companyId: company.a, provider: "local_disk", objectKey: `a/${asset.text}`, contentType: "text/plain", byteSize: 10, sha256: "1".repeat(64), originalFilename: "not.txt" },
      { id: asset.b, companyId: company.b, provider: "local_disk", objectKey: `b/${asset.b}`, contentType: "application/pdf", byteSize: 10, sha256: "2".repeat(64), originalFilename: "baska.pdf" },
    ]);
    await db.insert(businessDataSources).values([
      { id: source.adapty, companyId: company.a, key: "adapty-ornek-uygulama-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty", projectId: project.a, connectionStatus: "connected" },
      { id: source.apple, companyId: company.a, key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "connected" },
      { id: source.manualExpenses, companyId: company.a, key: "manual-expenses", name: "Sunucu, araç ve abonelik giderleri", mode: "manual", service: "manual_expenses", connectionStatus: "connected" },
      { id: source.manualIncome, companyId: company.a, key: "manual-income", name: "Uygulama içi reklam geliri", mode: "manual", service: "manual_income", connectionStatus: "connected" },
      { id: source.costs, companyId: company.a, key: "paperclip-costs", name: "Yapay zekâ ve ajan maliyeti", mode: "internal", service: "paperclip_costs", connectionStatus: "connected" },
      { id: source.b, companyId: company.b, key: "adapty-baska-urun", name: "Adapty · Başka ürün", mode: "server_pull", service: "adapty", projectId: project.x, connectionStatus: "connected" },
    ]);
    const at = (iso: string) => new Date(iso);
    await db.insert(businessLedgerEntries).values([
      ledgerRow({
        id: entry.paid, day: "2026-11-27", direction: "income", category: "customers_paid", usdCents: "21270.0000000", entryKind: "source", writerKind: "pull",
        sourceId: source.adapty, projectId: project.a, subscriptionKind: "new", acquisition: "ad", createdAt: at("2026-11-28T04:02:00.000Z"),
      }),
      ledgerRow({
        id: entry.ad, day: "2026-11-27", direction: "expense", category: "ad_spend", usdCents: "4410.0000000", entryKind: "source", writerKind: "device",
        sourceId: source.apple, projectId: project.a, areaId: area.apple, country: "US", revision: 2, createdAt: at("2026-11-28T05:10:00.000Z"),
        revisionHistory: [{ at: "2026-11-27T05:10:00.000Z", amountCents: "3690.0000000", usdCents: "3690.0000000", batchKey: "b-1" }],
      }),
      ledgerRow({
        id: entry.refund, day: "2026-11-26", direction: "income", category: "refunds", usdCents: "-2999.0000000", entryKind: "source", writerKind: "pull",
        sourceId: source.adapty, projectId: project.a, subscriptionKind: "renewal", acquisition: "organic", createdAt: at("2026-11-27T04:02:00.000Z"),
      }),
      ledgerRow({
        id: entry.servers, day: "2026-11-25", direction: "expense", category: "servers", usdCents: "41200.0000000", enteredByUserId: users.owner,
        vendor: "Örnek barındırma", note: "Kasım sunucu ücreti", recurring: true, recurringKey: "servers:ornek-barindirma", createdAt: at("2026-11-25T07:14:00.000Z"),
      }),
      ledgerRow({
        id: entry.inAppAds, day: "2026-11-24", direction: "income", category: "in_app_ads", usdCents: "4190.0000000", enteredByUserId: users.owner,
        projectId: project.a, certainty: "final", note: "=1+1", createdAt: at("2026-11-24T15:30:00.000Z"),
      }),
      ledgerRow({
        id: entry.voided, day: "2026-11-23", direction: "expense", category: "tools", usdCents: "2400.0000000", enteredByUserId: users.owner,
        certainty: "final", voidedAt: at("2026-11-24T08:00:00.000Z"), voidedByUserId: users.owner, voidReason: "iki kez girildi", createdAt: at("2026-11-23T08:05:00.000Z"),
      }),
      ledgerRow({ id: entry.october, day: "2026-10-30", direction: "expense", category: "servers", usdCents: "40000.0000000", enteredByUserId: users.owner, createdAt: at("2026-10-30T09:00:00.000Z") }),
      ledgerRow({ id: entry.june, day: "2026-06-10", direction: "expense", category: "tools", usdCents: "1000.0000000", enteredByUserId: users.owner, createdAt: at("2026-06-10T09:00:00.000Z") }),
      ledgerRow({ id: entry.b, companyId: company.b, day: "2026-11-27", direction: "income", category: "customers_paid", usdCents: "99900.0000000", entryKind: "source", writerKind: "pull", sourceId: source.b }),
    ]);
    // Paperclip's own cost, by instant: the finance day is the Istanbul day (UTC+3).
    const cost = (companyId: string, agentId: string, occurredAt: string, costCents: number) => ({ companyId, agentId, provider: "anthropic", model: "test-model", costCents, occurredAt: at(occurredAt) });
    await db.insert(costEvents).values([
      cost(company.a, agent.other, "2026-10-31T21:30:00.000Z", 100), // 1 Nov 00:30 in Istanbul
      cost(company.a, agent.other, "2026-10-31T20:59:00.000Z", 50), // 31 Oct 23:59 in Istanbul
      cost(company.a, agent.other, "2026-11-26T10:00:00.000Z", 5830),
      cost(company.a, agent.other, "2026-11-26T12:00:00.000Z", 170),
      cost(company.a, agent.other, "2026-11-28T08:00:00.000Z", 999), // today: not a complete day yet
      cost(company.b, agent.b, "2026-11-26T10:00:00.000Z", 777),
    ]);
    // June and July are closed (phase 3 closes months; no route does it yet).
    await db.insert(businessMonthCloses).values([
      { companyId: company.a, month: "2026-06", state: "closed", closedAt: now, closedByUserId: users.owner },
      { companyId: company.a, month: "2026-07", state: "closed", closedAt: now, closedByUserId: users.owner },
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("is owner-only: agents, other members and other companies are refused before any body or query is read", async () => {
    const routes: Array<[string, string, Record<string, unknown> | undefined]> = [
      ["get", `${base()}/entries?month=bad`, undefined],
      ["get", `${base()}/entries/${entry.servers}`, undefined],
      ["post", `${base()}/entries`, { nonsense: true }],
      ["post", `${base()}/entries/${entry.servers}/void`, { nonsense: true }],
      ["get", `${base()}/fx-rates`, undefined],
      ["put", `${base()}/fx-rates`, { nonsense: true }],
    ];
    const refusals: Array<[Actor, number, string | undefined]> = [
      [actors.reader, 403, "business_finance_agent_forbidden"],
      [actors.other, 403, "business_finance_agent_forbidden"],
      [actors.member, 403, "business_finance_owner_required"],
      [actors.ownerB, 403, undefined],
      [actors.agentB, 403, undefined],
    ];
    for (const [method, path, body] of routes) {
      for (const [actor, status, code] of refusals) {
        const call = (request(app(actor)) as any)[method](path);
        const res = body ? await call.send(body) : await call;
        expect(res.status, `${method} ${path} ${JSON.stringify(actor)}`).toBe(status);
        if (code) expect(res.body.code).toBe(code);
        expect(res.headers["cache-control"]).toBe("no-store");
      }
    }
    // Malformed ids answer 404 before any read; the local board is an owner; an unknown company is 404.
    expect((await request(app()).get(`${base()}/entries/agent-cost:2026-11-26`)).status).toBe(404);
    expect((await request(app()).post(`/api/companies/not-a-uuid/business-finance/entries`).send({})).body.code).toBe("not_found");
    expect((await request(app(actors.localBoard)).get(`${base()}/entries`)).status).toBe(200);
    expect((await request(app(actors.localBoard)).get(`${base(randomUUID())}/entries`)).status).toBe(404);
    expect(await activities("business_finance.entries_exported")).toEqual([]);
  });

  it("lists the month newest first with a day's AI-cost row before its ledger rows, and totals the whole filter", async () => {
    const body = await list();
    expect(body).toMatchObject({ month: "2026-11", from: "2026-11-01", to: "2026-11-30", nextCursor: null });
    expect(idsOf(body.entries)).toEqual([entry.ad, entry.paid, "agent-cost:2026-11-26", entry.refund, entry.servers, entry.inAppAds, "agent-cost:2026-11-01"]);
    expect(body.totals).toEqual({ count: 7, incomeCents: "22461.0000000", expenseCents: "51710.0000000", estimatedCount: 4, voidedCount: 1 });
    // H8: the AI rows are virtual, read from cost_events inside each finance day (not today, not another company's).
    const virtual = body.entries.find((row) => row.id === "agent-cost:2026-11-26")!;
    expect(virtual).toMatchObject({ virtual: true, category: null, pnlGroup: "ai_agents", usdCents: "6000.0000000", certainty: "final", source: { id: null, name: "Paperclip (otomatik)", mode: "internal" } });
    expect(body.entries.find((row) => row.id === "agent-cost:2026-11-01")!.usdCents).toBe("100.0000000");
    expect(await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.category, "ai_agents" as never))).toEqual([]);
    const ad = body.entries[0] as BusinessLedgerEntryView;
    expect(ad).toMatchObject({
      direction: "expense", category: "ad_spend", pnlGroup: "marketing", entryKind: "source", writerKind: "device", revision: 2,
      area: { id: area.apple, name: "Apple Ads · Örnek uygulama A" }, project: { id: project.a, name: "Örnek uygulama A" },
      source: { id: source.apple, name: "Apple Ads · Örnek uygulama A", mode: "device_push" }, country: "US",
      amountCents: "4410.0000000", currency: "USD", fxRate: "1", fxEstimated: false, usdCents: "4410.0000000",
      certainty: "estimated", effectiveCertainty: "estimated", enteredBy: null, voidedAt: null, replacedByEntryId: null,
    });
    const servers = body.entries.find((row) => row.id === entry.servers)!;
    expect(servers).toMatchObject({ source: null, vendor: "Örnek barındırma", recurring: true, enteredBy: { userId: users.owner, name: "Sahip" }, project: null });
    // Another company's rows never appear; a past month is whole, an earlier range includes 31 Oct's AI row.
    expect(idsOf(body.entries)).not.toContain(entry.b);
    const range = await list("from=2026-10-30&to=2026-11-02");
    expect(range).toMatchObject({ month: null, from: "2026-10-30", to: "2026-11-02" });
    expect(idsOf(range.entries)).toEqual(["agent-cost:2026-11-01", "agent-cost:2026-10-31", entry.october]);
    expect(range.entries[1]!.usdCents).toBe("50.0000000");
  });

  it("pages through ledger and AI-cost rows with the opaque cursor, without gaps or repeats", async () => {
    const all = idsOf((await list("includeVoided=true")).entries);
    expect(all).toEqual([entry.ad, entry.paid, "agent-cost:2026-11-26", entry.refund, entry.servers, entry.inAppAds, entry.voided, "agent-cost:2026-11-01"]);
    for (const limit of [1, 2, 3]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const body = await list(`includeVoided=true&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`);
        expect(body.entries.length).toBeLessThanOrEqual(limit);
        expect(body.totals.count).toBe(8);
        seen.push(...idsOf(body.entries));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      expect(seen, `limit ${limit}`).toEqual(all);
    }
  });

  it("filters by direction, product, category, area, source, certainty, voids and AI cost", async () => {
    const cases: Array<[string, string[]]> = [
      ["direction=income", [entry.paid, entry.refund, entry.inAppAds]],
      ["direction=expense", [entry.ad, "agent-cost:2026-11-26", entry.servers, "agent-cost:2026-11-01"]],
      ["projectId=shared", ["agent-cost:2026-11-26", entry.servers, "agent-cost:2026-11-01"]],
      [`projectId=${project.a}`, [entry.ad, entry.paid, entry.refund, entry.inAppAds]],
      ["category=refunds,customers_paid", [entry.paid, entry.refund]],
      [`areaId=${area.apple}`, [entry.ad]],
      [`sourceId=${source.adapty}`, [entry.paid, entry.refund]],
      [`sourceId=${source.manualExpenses}`, [entry.servers]],
      [`sourceId=${source.manualExpenses}&includeVoided=true`, [entry.servers, entry.voided]],
      [`sourceId=${source.manualIncome}`, [entry.inAppAds]],
      [`sourceId=${source.costs}`, ["agent-cost:2026-11-26", "agent-cost:2026-11-01"]],
      [`sourceId=${source.b}`, []],
      [`sourceId=${randomUUID()}`, []],
      ["estimatedOnly=true", [entry.ad, entry.paid, entry.refund, entry.servers]],
      ["includeAgentCost=false", [entry.ad, entry.paid, entry.refund, entry.servers, entry.inAppAds]],
      ["corrections=true", []],
    ];
    for (const [query, expected] of cases) expect(idsOf((await list(query)).entries), query).toEqual(expected);
    const income = await list("direction=income");
    expect(income.totals).toEqual({ count: 3, incomeCents: "22461.0000000", expenseCents: "0.0000000", estimatedCount: 2, voidedCount: 0 });
    expect((await list("projectId=shared")).totals).toMatchObject({ count: 3, expenseCents: "47300.0000000", voidedCount: 1 });
  });

  // Review 1b #16: the "N kayıt son bilinen kurla çevrildi" item opens exactly the rows it counts (`fx_estimated`), not
  // every row that is still estimated (every Adapty and Apple Ads row of the month is, until the month close).
  it("lists only the rows priced with a last-known rate for fxEstimatedOnly, never the AI-cost rows", async () => {
    const eur = (id: string, day: string, category: string, cents: string, usdCents: string, certainty: string) =>
      ledgerRow({
        id, day, direction: "expense", category, amountCents: cents, currency: "EUR", fxRate: "1.08", fxRateDay: "2026-11-18",
        fxEstimated: true, usdCents, certainty, enteredByUserId: users.owner, createdAt: new Date(`${day}T09:00:00.000Z`),
      });
    const fx = { tools: randomUUID(), invoice: randomUUID() };
    await db.insert(businessLedgerEntries).values([
      eur(fx.tools, "2026-11-20", "tools", "5000.0000000", "5400.0000000", "estimated"),
      // A final invoice priced with a last-known rate is still estimated until the day's rate is entered.
      eur(fx.invoice, "2026-11-21", "servers", "10000.0000000", "10800.0000000", "final"),
    ]);
    try {
      const only = await list("fxEstimatedOnly=true");
      expect(idsOf(only.entries)).toEqual([fx.invoice, fx.tools]);
      expect(only.totals).toEqual({ count: 2, incomeCents: "0.0000000", expenseCents: "16200.0000000", estimatedCount: 2, voidedCount: 0 });
      // The broader switch still lists every row that is not final yet, the source rows of the month among them.
      expect(idsOf((await list("estimatedOnly=true")).entries)).toEqual([entry.ad, entry.paid, entry.refund, entry.servers, fx.invoice, fx.tools]);
      const bad = await request(app()).get(`${base()}/entries?fxEstimatedOnly=1`);
      expect([bad.status, bad.body.code]).toEqual([400, "invalid_query"]);
    } finally {
      await db.delete(businessLedgerEntries).where(inArray(businessLedgerEntries.id, [fx.tools, fx.invoice]));
    }
  });

  it("answers 400 invalid_query for a malformed query", async () => {
    for (const query of ["month=2026-13", "from=2026-11-01", "from=2026-08-01&to=2026-11-30", "month=2026-11&from=2026-11-01&to=2026-11-02",
      "cursor=!!", "limit=0", "limit=101", "direction=both", "category=salary", "projectId=nope", "format=xlsx"]) {
      const res = await request(app()).get(`${base()}/entries?${query}`);
      expect(res.status, query).toBe(400);
      expect(res.body.code, query).toBe("invalid_query");
    }
  });

  it("exports the filter as CSV with fixed columns, neutralized formulas and an activity row without amounts", async () => {
    const res = await request(app()).get(`${base()}/entries?format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="finans-kayitlar-2026-11.csv"');
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-paperclip-truncated"]).toBeUndefined();
    expect(res.text.startsWith("﻿")).toBe(true);
    const lines = res.text.slice(1).split("\r\n");
    expect(lines.pop()).toBe("");
    expect(lines).toEqual([
      "day,direction,category,area,product,campaign,ad_campaign,country,kind,acquisition,source,amount,currency,rate,usd,certainty,vendor,note,voided",
      "2026-11-27,expense,ad_spend,Apple Ads · Örnek uygulama A,Örnek uygulama A,,,US,,,Apple Ads · Örnek uygulama A,44.10,USD,1,44.10,estimated,,,",
      "2026-11-27,income,customers_paid,,Örnek uygulama A,,,,new,ad,Adapty · Örnek uygulama A,212.70,USD,1,212.70,estimated,,,",
      "2026-11-26,expense,ai_agents,,,,,,,,Paperclip (otomatik),60.00,USD,1,60.00,final,,,",
      "2026-11-26,income,refunds,,Örnek uygulama A,,,,renewal,organic,Adapty · Örnek uygulama A,-29.99,USD,1,-29.99,estimated,,,",
      "2026-11-25,expense,servers,,,,,,,,Elle · Sahip,412.00,USD,1,412.00,estimated,Örnek barındırma,Kasım sunucu ücreti,",
      "2026-11-24,income,in_app_ads,,Örnek uygulama A,,,,,,Elle · Sahip,41.90,USD,1,41.90,final,,'=1+1,",
      "2026-11-01,expense,ai_agents,,,,,,,,Paperclip (otomatik),1.00,USD,1,1.00,final,,,",
    ]);
    const filtered = await request(app()).get(`${base()}/entries?format=csv&direction=income&category=refunds&includeVoided=true&limit=1`);
    expect(filtered.text.slice(1).split("\r\n").filter(Boolean)).toHaveLength(2);
    const truncated = await request(app(actors.owner, { csvRowLimit: 3 })).get(`${base()}/entries?format=csv&from=2026-11-20&to=2026-11-28`);
    expect(truncated.headers["x-paperclip-truncated"]).toBe("true");
    expect(truncated.headers["content-disposition"]).toBe('attachment; filename="finans-kayitlar-2026-11-20_2026-11-28.csv"');
    expect(truncated.text.slice(1).split("\r\n").filter(Boolean)).toHaveLength(4);
    const rows = await activities("business_finance.entries_exported");
    expect(rows).toEqual([
      { entityType: "business_ledger_entry", entityId: company.a, actorType: "user", actorId: users.owner, details: { month: "2026-11", rowCount: 7, truncated: false, filters: {} } },
      {
        entityType: "business_ledger_entry", entityId: company.a, actorType: "user", actorId: users.owner,
        details: { month: "2026-11", rowCount: 1, truncated: false, filters: { direction: "income", category: ["refunds"], includeVoided: true } },
      },
      { entityType: "business_ledger_entry", entityId: company.a, actorType: "user", actorId: users.owner, details: { month: null, rowCount: 3, truncated: true, filters: { from: "2026-11-20", to: "2026-11-28" } } },
    ]);
    // Exact details above; and no name or amount text (digits alone could appear inside a uuid).
    expect(JSON.stringify(rows)).not.toMatch(/Örnek|barındırma|Sahip|41\.90|212\.70/);
  });

  it("shows one entry with its history and links to the area budget and the P&L line", async () => {
    const res = await request(app()).get(`${base()}/entries/${entry.ad}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const detail = res.body as BusinessLedgerEntryDetail;
    expect(detail).toMatchObject({
      id: entry.ad,
      revision: 2,
      history: [{ at: "2026-11-27T05:10:00.000Z", amountCents: "3690.0000000", usdCents: "3690.0000000", batchKey: "b-1" }],
      replacementChain: [],
      links: {
        areaBudget: { month: "2026-11", planCents: "450000.0000000", spentCents: "4410.0000000" },
        pnlLine: { group: "marketing", label: "Reklam harcaması", monthCents: "4410.0000000" },
      },
    });
    const servers = (await request(app()).get(`${base()}/entries/${entry.servers}`)).body as BusinessLedgerEntryDetail;
    expect(servers.links).toEqual({ areaBudget: null, pnlLine: { group: "servers", label: "Sunucular", monthCents: "41200.0000000" } });
    expect(servers.history).toEqual([]);
    const refund = (await request(app()).get(`${base()}/entries/${entry.refund}`)).body as BusinessLedgerEntryDetail;
    expect(refund.links.pnlLine).toEqual({ group: "subscription", label: "İadeler", monthCents: "-2999.0000000" });
    // A voided row stays readable; another company's entry and an unknown id are 404.
    expect((await request(app()).get(`${base()}/entries/${entry.voided}`)).body).toMatchObject({ voidReason: "iki kez girildi", voidedAt: "2026-11-24T08:00:00.000Z" });
    for (const id of [entry.b, randomUUID()]) {
      const missing = await request(app()).get(`${base()}/entries/${id}`);
      expect(missing.status).toBe(404);
      expect(missing.body.code).toBe("not_found");
    }
  });

  it("creates a manual expense with its recurring key and an activity row without the amount or the vendor", async () => {
    const res = await post(expense({ certainty: "final", vendor: "Örnek bulut", note: "Aylık", recurring: true }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const view = res.body as BusinessLedgerEntryView;
    expect(view).toMatchObject({
      day: "2026-11-20", direction: "expense", category: "servers", pnlGroup: "servers", entryKind: "manual", writerKind: "user",
      amountCents: "12050.0000000", currency: "USD", fxRate: "1", fxEstimated: false, usdCents: "12050.0000000",
      certainty: "final", effectiveCertainty: "final", vendor: "Örnek bulut", note: "Aylık", recurring: true, revision: 1,
      area: null, project: null, source: null, attachment: null, enteredBy: { userId: users.owner, name: "Sahip" },
    });
    const [stored] = await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.id, view.id));
    expect(stored).toMatchObject({ recurringKey: "servers:ornek-bulut", dedupeKey: `manual:${view.id}`, sourceId: null, enteredByUserId: users.owner, fxRateDay: null });
    const rows = await activities("business_finance.entry_created");
    expect(rows).toEqual([
      { entityType: "business_ledger_entry", entityId: view.id, actorType: "user", actorId: users.owner, details: { entryId: view.id, direction: "expense", category: "servers", day: "2026-11-20", recurring: true } },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/bulut|Aylık|120\.5/);
  });

  it("books marketing spend on an allowed area, links a campaign and an invoice, and accepts switched-off categories", async () => {
    const ad = await post(expense({ category: "ad_spend", areaId: area.apple, amount: "15" }));
    expect(ad.status, JSON.stringify(ad.body)).toBe(201);
    expect(ad.body).toMatchObject({ area: { id: area.apple }, project: { id: project.a }, amountCents: "1500.0000000" });
    const shared = await post(expense({ category: "ad_spend", areaId: area.apple, projectId: null }));
    expect(shared.body.project).toBeNull();
    const creative = await post(expense({ category: "creative", areaId: area.creative, projectId: project.b, roadmapItemId: roadmap.a, attachmentAssetId: asset.pdf }));
    expect(creative.status, JSON.stringify(creative.body)).toBe(201);
    expect(creative.body).toMatchObject({
      area: { id: area.creative, name: "Kreatif üretim" }, project: { id: project.b, name: "Örnek uygulama B" },
      roadmapItem: { id: roadmap.a, title: "Black Friday 2026" }, attachment: { assetId: asset.pdf, filename: "fatura-kasim.pdf", contentType: "application/pdf" },
    });
    const salary = await post(expense({ category: "salaries", certainty: "final" }));
    expect(salary.status).toBe(201);
    const income = await post({ day: "2026-11-21", direction: "income", category: "other_income", amount: "10.00", currency: "usd", certainty: "estimated" });
    expect(income.status, JSON.stringify(income.body)).toBe(201);
    expect(income.body).toMatchObject({ currency: "USD", direction: "income", category: "other_income" });
  });

  it("refuses entries that break the category, area, link, vendor and amount rules", async () => {
    const cases: Array<[Record<string, unknown>, number, string | undefined]> = [
      [{ ...expense(), direction: "income", category: "customers_paid" }, 422, "category_not_manual"],
      [{ ...expense(), direction: "income" }, 400, undefined],
      [expense({ category: "creative" }), 422, "area_required"],
      [expense({ areaId: area.creative }), 422, "area_not_allowed"],
      [expense({ category: "creative", areaId: area.apple }), 422, "area_channel_mismatch"],
      [expense({ category: "ad_spend", areaId: area.creative }), 422, "area_channel_mismatch"],
      [expense({ category: "content", areaId: area.archived }), 409, "area_archived"],
      [expense({ category: "creative", areaId: area.b }), 422, "link_not_in_company"],
      [expense({ category: "creative", areaId: randomUUID() }), 404, "not_found"],
      [expense({ projectId: project.x }), 422, "link_not_in_company"],
      [expense({ projectId: randomUUID() }), 404, "not_found"],
      [expense({ roadmapItemId: roadmap.b }), 422, "link_not_in_company"],
      [expense({ attachmentAssetId: asset.b }), 422, "link_not_in_company"],
      [expense({ attachmentAssetId: asset.text }), 400, undefined],
      [expense({ recurring: true }), 422, "vendor_required"],
      [expense({ recurring: true, vendor: "   " }), 422, "vendor_required"],
      [expense({ amount: "0" }), 400, undefined],
      [expense({ amount: "12.345" }), 400, undefined],
      [expense({ amount: "-5" }), 400, undefined],
      [expense({ certainty: "kesin" }), 400, undefined],
      [expense({ sourceId: source.adapty }), 400, undefined],
    ];
    const before = await db.select({ id: businessLedgerEntries.id }).from(businessLedgerEntries);
    for (const [body, status, code] of cases) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(status);
      if (code) expect(res.body.code, JSON.stringify(body)).toBe(code);
    }
    expect(await db.select({ id: businessLedgerEntries.id }).from(businessLedgerEntries)).toHaveLength(before.length);
  });

  it("books a correction of a closed month in the first open month and refuses one without adjustsMonth", async () => {
    const closed = await post(expense({ day: "2026-06-15" }));
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe("month_closed");
    const adjusted = await post(expense({ day: "2026-06-15", adjustsMonth: "2026-06" }));
    expect(adjusted.status, JSON.stringify(adjusted.body)).toBe(201);
    expect(adjusted.body).toMatchObject({ day: "2026-08-01", entryKind: "prior_period_adjustment", adjustsMonth: "2026-06" });
    for (const body of [expense({ adjustsMonth: "2026-11" }), expense({ day: "2026-06-15", adjustsMonth: "2026-07" })]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("voids a row once and keeps it visible but out of the totals", async () => {
    const before = await list("direction=expense&includeAgentCost=false");
    const res = await request(app()).post(`${base()}/entries/${entry.servers}/void`).send({ reason: "Yanlış tutar" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as BusinessEntryVoidResult;
    expect(body.replacement).toBeNull();
    expect(body.voided).toMatchObject({ id: entry.servers, voidReason: "Yanlış tutar", voidedAt: NOW.toISOString() });
    const after = await list("direction=expense&includeAgentCost=false");
    expect(after.totals.voidedCount).toBe(before.totals.voidedCount + 1);
    expect(after.totals.expenseCents).not.toBe(before.totals.expenseCents);
    expect(idsOf((await list("includeVoided=true&direction=expense")).entries)).toContain(entry.servers);
    const again = await request(app()).post(`${base()}/entries/${entry.servers}/void`).send({ reason: "Tekrar" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("entry_already_voided");
    expect(await activities("business_finance.entry_voided")).toEqual([
      { entityType: "business_ledger_entry", entityId: entry.servers, actorType: "user", actorId: users.owner, details: { entryId: entry.servers, replacementId: null } },
    ]);
  });

  it("replaces a source row with the voided row's category and source-only fields, and follows the chain", async () => {
    const wrong = await request(app()).post(`${base()}/entries/${entry.paid}/void`).send({
      reason: "Yanlış rakam",
      replacement: { day: "2026-11-27", direction: "income", category: "store_tax", amount: "1.00", currency: "USD", certainty: "estimated" },
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe("category_not_manual");
    expect((await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.id, entry.paid)))[0]!.voidedAt).toBeNull();

    const res = await request(app()).post(`${base()}/entries/${entry.paid}/void`).send({
      reason: "Mağaza raporu farklı",
      replacement: { day: "2026-11-27", direction: "income", category: "customers_paid", amount: "200.00", currency: "USD", certainty: "final" },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const first = res.body as BusinessEntryVoidResult;
    expect(first.replacement).toMatchObject({
      entryKind: "replacement", category: "customers_paid", amountCents: "20000.0000000", certainty: "final", source: null,
      project: { id: project.a }, subscriptionKind: "new", acquisition: "ad", replacesEntryId: entry.paid, writerKind: "user",
    });
    expect(first.voided).toMatchObject({ id: entry.paid, replacedByEntryId: first.replacement!.id });

    const refund = await request(app()).post(`${base()}/entries/${entry.refund}/void`).send({
      reason: "İade tutarı düzeldi",
      replacement: { day: "2026-11-26", direction: "income", category: "refunds", amount: "19.99", currency: "USD", certainty: "estimated" },
    });
    expect(refund.status, JSON.stringify(refund.body)).toBe(200);
    expect(refund.body.replacement).toMatchObject({ amountCents: "-1999.0000000", usdCents: "-1999.0000000", subscriptionKind: "renewal" });

    const second = await request(app()).post(`${base()}/entries/${first.replacement!.id}/void`).send({
      reason: "Bir düzeltme daha",
      replacement: { day: "2026-11-27", direction: "income", category: "customers_paid", amount: "201.00", currency: "USD", certainty: "final" },
    });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    const middle = (await request(app()).get(`${base()}/entries/${first.replacement!.id}`)).body as BusinessLedgerEntryDetail;
    expect(idsOf(middle.replacementChain)).toEqual([entry.paid, first.replacement!.id, second.body.replacement.id]);
    expect(middle.links.pnlLine).toEqual({ group: "subscription", label: "Müşterilerin ödediği", monthCents: "20100.0000000" });
    expect(idsOf((await list("corrections=true")).entries)).toEqual([second.body.replacement.id, refund.body.replacement.id]);
    const voided = await activities("business_finance.entry_voided");
    expect(voided.map((row) => row.details)).toContainEqual({ entryId: entry.paid, replacementId: first.replacement!.id });
    expect(JSON.stringify(voided)).not.toMatch(/200\.00|Mağaza raporu/);
  });

  it("refuses voids in a closed month, of another company's row and of unknown or malformed ids", async () => {
    const closed = await request(app()).post(`${base()}/entries/${entry.june}/void`).send({ reason: "Kapalı ay" });
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe("month_closed");
    for (const id of [entry.b, randomUUID()]) {
      const res = await request(app()).post(`${base()}/entries/${id}/void`).send({ reason: "Başka şirket" });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("not_found");
    }
    expect((await request(app()).post(`${base()}/entries/not-a-uuid/void`).send({ reason: "x" })).status).toBe(404);
    expect((await request(app()).post(`${base()}/entries/${entry.october}/void`).send({ reason: "" })).status).toBe(400);
    expect((await db.select().from(businessLedgerEntries).where(eq(businessLedgerEntries.id, entry.b)))[0]!.voidedAt).toBeNull();
  });
});
