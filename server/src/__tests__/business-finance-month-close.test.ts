import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, asc, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMonthCloses,
  companies,
  createDb,
  projects,
} from "@paperclipai/db";
import type { BusinessMonthClose } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceLedgerRoutes } from "../routes/business-finance-ledger.js";
import { businessFinanceMonthCloseRoutes } from "../routes/business-finance-month-close.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase 3): the month close routes (doc/business-finance.md §6.5, §2.3.13): the owner-only rule and the
 * company boundary, the checklist (sources with their owed days, recurring invoices with "Girildi say", store payout
 * reports, in-app ad income), estimated against final, the summary, the close and its codes (`month_not_past`,
 * `previous_month_open`, `month_not_ready` with the missing items, `month_closed`), the close adjustment from a store
 * report, the rows turned final, the locked month for manual entries and voids, the reopen (`next_month_closed`) and a
 * second close that recomputes the adjustment. Synthetic company, products and amounts only.
 */

type Actor = Record<string, unknown>;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;

const support = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = support.supported ? describe : describe.skip;
if (!support.supported) {
  console.warn(`Skipping embedded Postgres month close tests on this host: ${support.reason ?? "unsupported environment"}`);
}

// 3 Dec 2026 12:00 in Istanbul: November is past, December is the current month, the last complete day is 2 Dec.
const NOW = new Date("2026-12-03T09:00:00.000Z");
const usd = (dollars: number) => `${dollars * 100}.0000000`;

describeEmbeddedPostgres("finance month close routes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), other: randomUUID() };
  const project = { a: randomUUID() };
  const source = { adapty: randomUUID(), apple: randomUUID(), payout: randomUUID() };
  const entry = { tools: randomUUID(), inApp: randomUUID(), octoberServers: randomUUID() };
  const RECURRING = "servers:ornek-sunucu";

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
  } satisfies Record<string, Actor>;

  function app(actor: Actor = actors.owner) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceMonthCloseRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceLedgerRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId: string = company.a) => `/api/companies/${companyId}/business-finance`;
  const view = async (month: string, actor: Actor = actors.owner): Promise<BusinessMonthClose> => {
    const res = await request(app(actor)).get(`${base()}/month-closes/${month}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessMonthClose;
  };
  const close = (month: string, body: unknown = {}) => request(app()).post(`${base()}/month-closes/${month}/close`).send(body as object);
  const reopen = (month: string, body: unknown) => request(app()).post(`${base()}/month-closes/${month}/reopen`).send(body as object);
  const dismiss = (month: string, key: string) => request(app()).post(`${base()}/month-closes/${month}/reminders/${encodeURIComponent(key)}/dismiss`).send({});
  const rowsOf = (from: string, to: string) => db
    .select()
    .from(businessLedgerEntries)
    .where(and(eq(businessLedgerEntries.companyId, company.a)))
    .then((rows) => rows.filter((row) => row.day >= from && row.day <= to));
  const activities = (action: string) => db
    .select({ entityType: activityLog.entityType, entityId: activityLog.entityId, actorId: activityLog.actorId, details: activityLog.details })
    .from(activityLog)
    .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action)))
    .orderBy(asc(activityLog.createdAt));
  function ledgerRow(input: Partial<LedgerInsert> & Pick<LedgerInsert, "day" | "direction" | "category" | "usdCents">): LedgerInsert {
    return { companyId: company.a, entryKind: "manual", amountCents: input.usdCents, currency: "USD", fxRate: "1", writerKind: "user", dedupeKey: `test:${randomUUID()}`, ...input };
  }
  const adaptyRow = (day: string, category: LedgerInsert["category"], dollars: number): LedgerInsert => ledgerRow({
    day, direction: "income", category, usdCents: usd(dollars), entryKind: "source", writerKind: "pull", sourceId: source.adapty, projectId: project.a,
    dedupeKey: `src:${source.adapty}:l:${day}:${category}:-:-:-`,
  });
  const storeReport = (lines: Array<{ category: string; amountCents: string }>) => ({ [source.payout]: { receivedAt: NOW.toISOString(), currency: "USD", lines } });

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-month-close-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const hourAgo = new Date(NOW.getTime() - 3_600_000);
    const prefix = (id: string) => `M${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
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
    ]);
    await db.insert(projects).values({ id: project.a, companyId: company.a, name: "Örnek uygulama A" });
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: now, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: now, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessDataSources).values([
      {
        id: source.adapty, companyId: company.a, key: "adapty-ornek-a", name: "Adapty · Örnek uygulama A", mode: "server_pull", service: "adapty",
        projectId: project.a, connectionStatus: "connected", connectedAt: hourAgo, lastSuccessAt: hourAgo, lastDataDay: "2026-12-02",
        backfillFrom: "2026-10-01", backfillCursor: "2026-10-01",
      },
      {
        id: source.apple, companyId: company.a, key: "apple-ads-ornek-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads",
        projectId: project.a, connectionStatus: "connected", connectedAt: hourAgo, lastSuccessAt: hourAgo, lastDataDay: "2026-11-28",
      },
      {
        id: source.payout, companyId: company.a, key: "magaza-ornek-a", name: "Mağaza ödeme raporu · Örnek uygulama A", mode: "device_push",
        service: "app_store_payouts", projectId: project.a, connectionStatus: "connected", connectedAt: hourAgo, lastSuccessAt: hourAgo,
      },
    ]);
    await db.insert(businessLedgerEntries).values([
      // October: one Adapty day and the recurring server invoice (typed as an estimate).
      adaptyRow("2026-10-10", "customers_paid", 10000),
      ledgerRow({
        id: entry.octoberServers, day: "2026-10-05", direction: "expense", category: "servers", usdCents: usd(2140), vendor: "Örnek sunucu",
        recurring: true, recurringKey: RECURRING, enteredByUserId: users.owner, dedupeKey: `manual:${entry.octoberServers}`,
      }),
      // November: the sample month's subscription lines, ad spend, a tool invoice and an in-app estimate.
      adaptyRow("2026-11-10", "customers_paid", 33600),
      adaptyRow("2026-11-10", "store_tax", -2400),
      adaptyRow("2026-11-10", "refunds", -740),
      adaptyRow("2026-11-10", "store_commission", -5480),
      ledgerRow({
        day: "2026-11-12", direction: "expense", category: "ad_spend", usdCents: usd(6420), entryKind: "source", writerKind: "device", sourceId: source.apple,
        projectId: project.a, dedupeKey: `src:${source.apple}:l:2026-11-12:ad_spend:1500000101:TR`,
      }),
      ledgerRow({ id: entry.tools, day: "2026-11-08", direction: "expense", category: "tools", usdCents: usd(1160), vendor: "Örnek araç", enteredByUserId: users.owner, dedupeKey: `manual:${entry.tools}` }),
      ledgerRow({ id: entry.inApp, day: "2026-11-30", direction: "income", category: "in_app_ads", usdCents: usd(1130), enteredByUserId: users.owner, dedupeKey: `manual:${entry.inApp}` }),
    ]);
    // October's store payout report, as the batch writer keeps it (§6.6.6 step 9).
    await db.insert(businessMonthCloses).values({ companyId: company.a, month: "2026-10", storeReports: storeReport([{ category: "customers_paid", amountCents: usd(10000) }]) });
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("is owner-only and company-scoped; a malformed month or key is refused before any read", async () => {
    const routes: Array<[string, string, Record<string, unknown> | undefined]> = [
      ["get", `${base()}/month-closes/2026-11`, undefined],
      ["post", `${base()}/month-closes/2026-11/close`, {}],
      ["post", `${base()}/month-closes/2026-11/reopen`, { reason: "Deneme" }],
      ["post", `${base()}/month-closes/2026-11/reminders/${RECURRING}/dismiss`, {}],
    ];
    for (const [method, path, body] of routes) {
      const call = (actor: Actor) => (method === "get" ? request(app(actor)).get(path) : request(app(actor)).post(path).send(body ?? {}));
      for (const [actor, status, code] of [
        [actors.reader, 403, "business_finance_agent_forbidden"],
        [actors.other, 403, "business_finance_agent_forbidden"],
        [actors.member, 403, "business_finance_owner_required"],
      ] as const) {
        const res = await call(actor);
        expect(res.status, `${method} ${path}`).toBe(status);
        expect(res.body.code).toBe(code);
        expect(res.headers["cache-control"]).toBe("no-store");
      }
      // Another company's owner never reaches this company (company access, 403).
      expect((await call(actors.ownerB)).status).toBe(403);
    }
    const malformed = await request(app()).get(`${base()}/month-closes/2026-13`);
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe("invalid_query");
    expect((await request(app()).get(`${base("not-a-uuid")}/month-closes/2026-11`)).status).toBe(404);
    const badKey = await request(app()).post(`${base()}/month-closes/2026-11/reminders/Not%20a%20key/dismiss`).send({});
    expect(badKey.status).toBe(404);
    expect(badKey.body.code).toBe("not_found");
    // The other company's own month is its own: no sources, nothing to check.
    const other = await request(app(actors.ownerB)).get(`${base(company.b)}/month-closes/2026-11`);
    expect(other.status).toBe(200);
    expect(other.body).toMatchObject({ month: "2026-11", state: "open", checklist: { sources: [], invoices: [], storeReports: [] } });
    // The local board is an owner; a body field the close does not take is a 400 after the role check.
    expect((await request(app(actors.localBoard)).get(`${base()}/month-closes/2026-11`)).status).toBe(200);
    const strict = await close("2026-11", { force: true });
    expect(strict.status).toBe(400);
    // Decision 6 of the phase-3 integration: every refusal of the month close routes carries a finance code.
    expect(strict.body).toMatchObject({ code: "invalid_body", details: { issues: expect.any(Array) } });
    const dismissBody = await request(app()).post(`${base()}/month-closes/2026-11/reminders/${RECURRING}/dismiss`).send({ force: true });
    expect(dismissBody.status).toBe(400);
    expect(dismissBody.body.code).toBe("invalid_body");
    expect(await activities("business_finance.month_closed")).toEqual([]);
  });

  it("checks November against its sources, invoices, store report and in-app income, and refuses to close it yet", async () => {
    const november = await view("2026-11");
    expect(november).toMatchObject({ month: "2026-11", state: "open", ready: false, closedAt: null, closeBlocker: "previous_month_open", reopenBlocker: null });
    expect(november.checklist.sources).toEqual([
      { sourceId: source.adapty, name: "Adapty · Örnek uygulama A", daysWithData: 30, daysInMonth: 30, complete: true },
      // Apple Ads owes November from its first day of data (12 Nov) and has reached 28 Nov.
      { sourceId: source.apple, name: "Apple Ads · Örnek uygulama A", daysWithData: 17, daysInMonth: 19, complete: false },
    ]);
    expect(november.checklist.invoices).toEqual([
      { recurringKey: RECURRING, vendor: "Örnek sunucu", category: "servers", entered: false, dismissed: false, usdCents: null },
    ]);
    expect(november.checklist.storeReports).toEqual([{ sourceId: source.payout, name: "Mağaza ödeme raporu · Örnek uygulama A", received: false, diffPercent: null }]);
    expect(november.checklist.inAppAds).toEqual({ final: false, estimatedCents: usd(1130), finalCents: null });
    // No line has its evidence yet: every final value is null.
    expect(november.diff.map((line) => [line.line, line.estimatedCents, line.finalCents])).toEqual([
      ["subscription_net", usd(24980), null],
      ["in_app_ads", usd(1130), null],
      ["ad_spend", usd(6420), null],
      ["other_expense_total", usd(1160), null],
      ["profit", usd(18530), null],
    ]);

    const previousOpen = await close("2026-11");
    expect(previousOpen.status).toBe(409);
    expect(previousOpen.body).toMatchObject({ code: "previous_month_open", details: { month: "2026-11", previousMonth: "2026-10" } });
    const current = await close("2026-12");
    expect(current.status).toBe(422);
    expect(current.body.code).toBe("month_not_past");
    expect((await view("2026-12")).closeBlocker).toBe("month_not_past");
  });

  it("closes October (its previous month holds no row) and turns its rows final", async () => {
    const october = await view("2026-10");
    expect(october).toMatchObject({ ready: true, closeBlocker: null });
    // Apple Ads has no October day to owe; the server invoice was entered in October.
    expect(october.checklist.sources.map((line) => line.sourceId)).toEqual([source.adapty]);
    expect(october.checklist.invoices).toEqual([{ recurringKey: RECURRING, vendor: "Örnek sunucu", category: "servers", entered: true, dismissed: false, usdCents: usd(2140) }]);
    expect(october.checklist.storeReports[0]).toMatchObject({ received: true });
    const res = await close("2026-10");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ month: "2026-10", state: "closed", ready: true, closedByName: "Sahip", closedAt: NOW.toISOString(), closeBlocker: null, reopenBlocker: null });
    expect(res.body.checklist).not.toHaveProperty("finalizedEntryIds");
    expect((await rowsOf("2026-10-01", "2026-10-31")).every((row) => row.certainty === "final")).toBe(true);
    // A second close is a state conflict.
    expect((await close("2026-10")).body.code).toBe("month_closed");
    expect((await activities("business_finance.month_closed")).map((row) => row.details)).toEqual([{ month: "2026-10", adjustments: 0 }]);
  });

  it("lists what is missing, then closes November once each check is done, with the store report's adjustment", async () => {
    expect((await view("2026-11")).closeBlocker).toBe("month_not_ready");
    const notReady = await close("2026-11");
    expect(notReady.status).toBe(409);
    expect(notReady.body).toMatchObject({
      code: "month_not_ready",
      details: { month: "2026-11", missing: { sources: [source.apple], invoices: [RECURRING], storeReports: [source.payout], inAppAds: true } },
    });

    // The device sends its last days, the owner counts the server invoice as entered ("Girildi say"), the store report
    // arrives and the in-app estimate is replaced by the final figure.
    await db.update(businessDataSources).set({ lastDataDay: "2026-11-30" }).where(eq(businessDataSources.id, source.apple));
    const dismissed = await dismiss("2026-11", RECURRING);
    expect(dismissed.status, JSON.stringify(dismissed.body)).toBe(200);
    expect(dismissed.body.checklist.invoices[0]).toMatchObject({ recurringKey: RECURRING, dismissed: true, entered: false });
    expect((await dismiss("2026-11", RECURRING)).status).toBe(200);
    expect((await activities("business_finance.reminder_dismissed")).map((row) => row.details)).toEqual([{ month: "2026-11", category: "servers" }]);
    expect((await dismiss("2026-12", "tools:ornek-arac")).status).toBe(404);
    await db.update(businessMonthCloses)
      .set({ storeReports: storeReport([
        { category: "customers_paid", amountCents: usd(33600) },
        { category: "store_tax", amountCents: usd(-2400) },
        { category: "refunds", amountCents: usd(-740) },
        { category: "store_commission", amountCents: usd(-5320) },
      ]) })
      .where(and(eq(businessMonthCloses.companyId, company.a), eq(businessMonthCloses.month, "2026-11")));
    const voided = await request(app()).post(`${base()}/entries/${entry.inApp}/void`).send({
      reason: "Reklam ağı ödemesi geldi",
      replacement: { day: "2026-11-30", direction: "income", category: "in_app_ads", amount: "1162.00", currency: "USD", certainty: "final" },
    });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);

    const ready = await view("2026-11");
    expect(ready).toMatchObject({ ready: true, closeBlocker: null });
    expect(ready.checklist.storeReports).toEqual([{ sourceId: source.payout, name: "Mağaza ödeme raporu · Örnek uygulama A", received: true, diffPercent: "0.6" }]);
    expect(ready.checklist.inAppAds).toEqual({ final: true, estimatedCents: usd(1130), finalCents: usd(1162) });
    expect(ready.diff).toEqual([
      { line: "subscription_net", estimatedCents: usd(24980), finalCents: usd(25140), diffCents: usd(160) },
      { line: "in_app_ads", estimatedCents: usd(1130), finalCents: usd(1162), diffCents: usd(32) },
      { line: "ad_spend", estimatedCents: usd(6420), finalCents: usd(6420), diffCents: usd(0) },
      { line: "other_expense_total", estimatedCents: usd(1160), finalCents: usd(1160), diffCents: usd(0) },
      { line: "profit", estimatedCents: usd(18530), finalCents: usd(18722), diffCents: usd(192) },
    ]);
    expect(ready.summary).toMatchObject({
      pnl: { incomeCents: usd(26302), expenseCents: usd(7580), profitCents: usd(18722), previousProfitCents: usd(7860) },
      marketing: { spentCents: usd(6420), areaCount: 0, areasOver: 0 },
      verdicts: { profitable: 0, borderline: 0, losing: 0, early: 0 },
    });

    const closed = await close("2026-11");
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(closed.body).toMatchObject({ state: "closed", ready: true, closedByName: "Sahip", diff: ready.diff, summary: ready.summary, reopenBlocker: null });
    expect(closed.body.checklist).toEqual(ready.checklist);
    // The stored close is what the month answers from now on.
    expect(await view("2026-11")).toEqual(closed.body);

    const november = await rowsOf("2026-11-01", "2026-11-30");
    expect(november.filter((row) => !row.voidedAt).every((row) => row.certainty === "final")).toBe(true);
    const adjustment = november.find((row) => row.entryKind === "close_adjustment")!;
    expect(adjustment).toMatchObject({
      day: "2026-11-30", category: "store_commission", direction: "income", projectId: project.a, areaId: null, sourceId: null, currency: "USD",
      amountCents: usd(160), usdCents: usd(160), certainty: "final", writerKind: "system", adjustsMonth: "2026-11", revision: 1,
      dedupeKey: `close:2026-11:store_commission:${project.a}:-`,
    });
    const [stored] = await db.select().from(businessMonthCloses).where(and(eq(businessMonthCloses.companyId, company.a), eq(businessMonthCloses.month, "2026-11")));
    // The rows a person typed that the close turned final are kept for a reopen, never sent.
    expect((stored!.checklist as { finalizedEntryIds?: string[] }).finalizedEntryIds).toEqual([entry.tools]);
    const rows = await activities("business_finance.month_closed");
    expect(rows.at(-1)).toMatchObject({ entityType: "business_month_close", entityId: stored!.id, actorId: users.owner, details: { month: "2026-11", adjustments: 1 } });
  });

  it("keeps a closed month locked: a correction needs adjustsMonth and lands in December, a void is refused", async () => {
    const plain = await request(app()).post(`${base()}/entries`).send({ day: "2026-11-20", direction: "expense", category: "servers", amount: "2100.00", currency: "USD", certainty: "final", vendor: "Örnek sunucu" });
    expect(plain.status).toBe(409);
    expect(plain.body.code).toBe("month_closed");
    const correction = await request(app()).post(`${base()}/entries`).send({
      day: "2026-11-20", direction: "expense", category: "servers", amount: "2100.00", currency: "USD", certainty: "estimated", vendor: "Örnek sunucu", adjustsMonth: "2026-11",
    });
    expect(correction.status, JSON.stringify(correction.body)).toBe(201);
    expect(correction.body).toMatchObject({ entryKind: "prior_period_adjustment", day: "2026-12-01", adjustsMonth: "2026-11" });
    const voided = await request(app()).post(`${base()}/entries/${entry.tools}/void`).send({ reason: "Yanlış girildi" });
    expect(voided.status).toBe(409);
    expect(voided.body.code).toBe("month_closed");
    const dismissClosed = await dismiss("2026-11", RECURRING);
    expect(dismissClosed.status).toBe(409);
    expect(dismissClosed.body.code).toBe("month_closed");
  });

  it("reopens only the newest closed month, turns its rows back to estimated and recomputes the adjustment on the next close", async () => {
    const blocked = await reopen("2026-10", { reason: "Düzeltme" });
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: "next_month_closed", details: { month: "2026-10", nextMonth: "2026-11" } });
    expect((await view("2026-10")).reopenBlocker).toBe("next_month_closed");
    const noReason = await reopen("2026-11", {});
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe("invalid_body");

    const reopened = await reopen("2026-11", { reason: "Mağaza raporu düzeldi" });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);
    expect(reopened.body).toMatchObject({ state: "open", closedAt: null, reopenedAt: NOW.toISOString(), closeBlocker: null });
    const november = await rowsOf("2026-11-01", "2026-11-30");
    const byId = new Map(november.map((row) => [row.id, row]));
    // Source rows and the tool invoice the close turned final are estimated again; the final in-app figure and the close
    // adjustment stay final.
    expect(november.filter((row) => row.entryKind === "source").every((row) => row.certainty === "estimated")).toBe(true);
    expect(byId.get(entry.tools)!.certainty).toBe("estimated");
    expect(november.find((row) => row.entryKind === "replacement")!.certainty).toBe("final");
    expect(november.find((row) => row.entryKind === "close_adjustment")!.certainty).toBe("final");
    expect((await activities("business_finance.month_reopened")).map((row) => row.details)).toEqual([{ month: "2026-11" }]);
    // Reopening an open month changes nothing.
    expect((await reopen("2026-11", { reason: "Tekrar" })).status).toBe(200);
    expect(await activities("business_finance.month_reopened")).toHaveLength(1);

    // A corrected store report: the next close updates the adjustment in place with a revision.
    await db.update(businessMonthCloses)
      .set({ storeReports: storeReport([
        { category: "customers_paid", amountCents: usd(33600) },
        { category: "store_tax", amountCents: usd(-2400) },
        { category: "refunds", amountCents: usd(-740) },
        { category: "store_commission", amountCents: usd(-5300) },
      ]) })
      .where(and(eq(businessMonthCloses.companyId, company.a), eq(businessMonthCloses.month, "2026-11")));
    expect((await view("2026-11")).diff[0]).toEqual({ line: "subscription_net", estimatedCents: usd(24980), finalCents: usd(25160), diffCents: usd(180) });
    const again = await close("2026-11");
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const [adjustment] = await db.select().from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.companyId, company.a), like(businessLedgerEntries.dedupeKey, "close:2026-11:%")));
    expect(adjustment).toMatchObject({ amountCents: usd(180), revision: 2, certainty: "final" });
    expect(adjustment!.revisionHistory).toEqual([{ at: NOW.toISOString(), amountCents: usd(160), usdCents: usd(160), batchKey: null }]);
    expect((await activities("business_finance.month_closed")).at(-1)!.details).toEqual({ month: "2026-11", adjustments: 1 });
  });

  it("counts a late store report's adjustment in the month it is booked in, but never meets that month's own store report with it", async () => {
    // Decision 4 of the phase-3 integration: November's late store report booked +$50 in December (the first open
    // month). December's own report meets December's own rows only. The read groups the month's rows with that rule as
    // a filtered sum: grouping by it answered 500 (a bound LIKE pattern in GROUP BY never matches the select's).
    await db.insert(businessLedgerEntries).values([
      adaptyRow("2026-12-01", "store_commission", -1000),
      ledgerRow({
        day: "2026-12-01", direction: "income", category: "store_commission", usdCents: usd(50), entryKind: "prior_period_adjustment",
        writerKind: "device", sourceId: source.payout, projectId: project.a, adjustsMonth: "2026-11", certainty: "estimated",
        dedupeKey: `ppa:close:2026-11:store_commission:${project.a}:-:r3`,
      }),
    ]);
    await db.insert(businessMonthCloses).values({ companyId: company.a, month: "2026-12", storeReports: storeReport([{ category: "store_commission", amountCents: usd(-1000) }]) });
    const december = await view("2026-12");
    expect(december.checklist.storeReports).toEqual([{ sourceId: source.payout, name: "Mağaza ödeme raporu · Örnek uygulama A", received: true, diffPercent: "0.0" }]);
    // The P&L keeps both rows: December's subscription net is its own −$1,000 and November's +$50.
    expect(december.diff[0]).toMatchObject({ line: "subscription_net", estimatedCents: usd(-950) });
    expect(december.closeBlocker).toBe("month_not_past");
  });

  it("writes activity rows without amounts, vendors or names (H11)", async () => {
    const rows = await db.select({ action: activityLog.action, details: activityLog.details }).from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), like(activityLog.action, "business_finance.%")));
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    for (const value of [usd(33600), usd(2140), usd(1162), usd(160), usd(180), "Örnek sunucu", "ornek-sunucu", "Örnek uygulama", "Sahip"]) {
      expect(text, value).not.toContain(value);
    }
  });
});
