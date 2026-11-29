import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authUsers,
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import type { BusinessFinanceSummary } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceSummaryRoutes } from "../routes/business-finance-summary.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase-2 integration, 2026-11-29): the stop cards of the summary's attention list (doc/business-finance.md
 * §4.1.4 `stop_card`, §10.4). Every open stop card is listed whatever month the summary shows, with its interaction; for
 * the current month, every losing ad campaign that still spends and may get a card (no open card, no "Durdur" answer, no
 * "Devam et" wait, stop cards on) is listed too; profitable, idle, stopped and waiting campaigns and other companies'
 * campaigns are not. Synthetic companies, products, people and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance stop attention tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

// 2026-11-28 12:00 in Istanbul: the last complete day is 27 Nov, so the current month is November.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const DAY_MS = 86_400_000;
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;

function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) out.push(new Date(at).toISOString().slice(0, 10));
  return out;
}

describeEmbeddedPostgres("finance stop cards in the attention list (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const project = { a: randomUUID(), b: randomUUID() };
  const area = { a: randomUUID(), b: randomUUID() };
  const source = { a: randomUUID(), b: randomUUID() };
  const campaign = {
    needed: randomUUID(), open: randomUUID(), waiting: randomUUID(), waited: randomUUID(), stopped: randomUUID(),
    profitable: randomUUID(), idle: randomUUID(), otherCompany: randomUUID(),
  };
  const interaction: Record<string, string> = {};
  const linkIds: Record<string, string> = {};

  const owner = (userId: string, companyId: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  });
  function app(actor: Actor, at: Date = NOW) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceSummaryRoutes(db, { now: () => at }));
    testApp.use(errorHandler);
    return testApp;
  }
  async function stopItems(query = "", actor: Actor = owner(users.owner, company.a), companyId = company.a, at: Date = NOW) {
    const res = await request(app(actor, at)).get(`/api/companies/${companyId}/business-finance/summary${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body as BusinessFinanceSummary).attention.filter((entry) => entry.kind === "stop_card");
  }

  /** 50 $ a day on `from`…`to`, and 60-day cohorts of 1–28 Sep returning `net60` $ a day (0,58 $ per 1 $ at 29 $). */
  function history(companyId: string, campaignId: string, areaId: string, projectId: string, net60: number, to = "2026-11-27") {
    return {
      spend: days("2026-09-01", to).map((day) => ({
        companyId, day, direction: "expense", category: "ad_spend", entryKind: "manual", areaId, projectId, businessCampaignId: campaignId,
        amountCents: cents(50), currency: "USD", fxRate: "1", usdCents: cents(50), dedupeKey: `test:${randomUUID()}`, writerKind: "user",
      })),
      cohorts: days("2026-09-01", "2026-09-28").map((installDay) => ({
        companyId, projectId, scope: "campaign", businessCampaignId: campaignId, installDay, ageDays: 60,
        grossCents: cents(net60 * 1.25), proceedsCents: cents(net60 * 1.1), netCents: cents(net60), measuredAt: NOW, dedupeKey: `cohort:${randomUUID()}`,
      })),
    };
  }
  /** A stop card of the campaign: its host task, its interaction and its link in the given state. */
  async function stopCard(key: keyof typeof campaign, state: string, interactionStatus: string, details: Record<string, unknown> = {}, outcomeAt: Date | null = null) {
    const [task] = await db.insert(issues).values({ companyId: company.a, title: "Durdurma kararı: Örnek uygulama A · Apple Ads", status: "todo" }).returning({ id: issues.id });
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({ companyId: company.a, issueId: task!.id, kind: "request_confirmation", status: interactionStatus, payload: { version: 1, prompt: "Durdurulsun mu?" } })
      .returning({ id: issueThreadInteractions.id });
    const id = randomUUID();
    await db.insert(businessDecisionLinks).values({
      id, companyId: company.a, kind: "campaign_stop", interactionId: row!.id, issueId: task!.id, businessCampaignId: campaign[key], areaId: area.a,
      month: "2026-11", state, openedByActorType: "user", openedById: users.owner, details, outcomeAt,
    });
    interaction[key] = row!.id;
    linkIds[key] = id;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-stop-attention-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `T${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values([
      { id: users.owner, name: "Sahip", email: "owner@example.test", createdAt: NOW, updatedAt: NOW },
      { id: users.ownerB, name: "Başka sahip", email: "owner-b@example.test", createdAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.b, name: "Başka ürün" },
    ]);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessDataSources).values([
      { id: source.a, companyId: company.a, key: "apple-ads-a", name: "Apple Ads · Örnek uygulama A", mode: "device_push", service: "apple_ads", projectId: project.a, connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt: NOW },
      { id: source.b, companyId: company.b, key: "apple-ads-b", name: "Apple Ads · Başka ürün", mode: "device_push", service: "apple_ads", projectId: project.b, connectionStatus: "connected", lastDataDay: "2026-11-27", connectedAt: NOW, lastSuccessAt: NOW },
    ]);
    await db.insert(businessAreas).values([
      { id: area.a, companyId: company.a, key: "apple-ads-a", name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: project.a, returnMeasure: "campaign", status: "active" },
      { id: area.b, companyId: company.b, key: "apple-ads-b", name: "Apple Ads · Başka ürün", channel: "apple_ads", projectId: project.b, returnMeasure: "campaign", status: "active" },
    ]);
    const names: Record<keyof typeof campaign, string> = {
      needed: "Örnek kampanya A", open: "Örnek kampanya C", waiting: "Örnek kampanya bekleyen", waited: "Örnek kampanya B",
      stopped: "Örnek kampanya durdurulan", profitable: "Örnek kampanya kârlı", idle: "Örnek kampanya eski", otherCompany: "Başka kampanya",
    };
    let external = 1500000100;
    await db.insert(businessCampaigns).values((Object.keys(campaign) as Array<keyof typeof campaign>).map((key) => {
      const other = key === "otherCompany";
      external += 1;
      return {
        id: campaign[key], companyId: other ? company.b : company.a, sourceId: other ? source.b : source.a, externalId: String(external),
        name: names[key], channel: "apple_ads", projectId: other ? project.b : project.a, areaId: other ? area.b : area.a,
        firstSeenDay: "2026-09-01", lastSeenDay: "2026-11-27",
      };
    }));
    const rows = [
      history(company.a, campaign.needed, area.a, project.a, 29),
      history(company.a, campaign.open, area.a, project.a, 29),
      history(company.a, campaign.waiting, area.a, project.a, 29),
      history(company.a, campaign.waited, area.a, project.a, 29),
      history(company.a, campaign.stopped, area.a, project.a, 29),
      history(company.a, campaign.profitable, area.a, project.a, 68),
      // Losing too, but its spend ended in October: it no longer runs.
      history(company.a, campaign.idle, area.a, project.a, 29, "2026-10-31"),
      history(company.b, campaign.otherCompany, area.b, project.b, 29),
    ];
    await db.insert(businessLedgerEntries).values(rows.flatMap((entry) => entry.spend));
    await db.insert(businessCohortReturns).values(rows.flatMap((entry) => entry.cohorts));
    // An open card; a "Devam et" answered yesterday (14-day wait); one answered 20 days ago (the wait is over); "Durdur".
    await stopCard("open", "open", "pending");
    const yesterday = new Date(NOW.getTime() - DAY_MS);
    await stopCard("waiting", "rejected", "rejected", { answer: "keep", reopenAfter: new Date(yesterday.getTime() + 14 * DAY_MS).toISOString() }, yesterday);
    const longAgo = new Date(NOW.getTime() - 20 * DAY_MS);
    await stopCard("waited", "rejected", "rejected", { answer: "keep", reopenAfter: new Date(longAgo.getTime() + 14 * DAY_MS).toISOString() }, longAgo);
    await stopCard("stopped", "approved", "accepted", { answer: "stop" }, longAgo);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("lists the open stop card first, then the losing campaigns that may get a card, with Getiri's numbers", async () => {
    const items = await stopItems("?month=2026-11");
    expect(items.map((entry) => entry.params?.campaignId)).toEqual([campaign.open, campaign.needed, campaign.waited]);
    const [open, needed, waited] = items;
    expect(open).toMatchObject({
      severity: "high",
      link: { path: `/finance/returns?campaign=${campaign.open}`, interactionId: interaction.open },
      params: {
        campaignName: "Örnek kampanya C", cardOpen: true, linkId: linkIds.open, interactionId: interaction.open, month: "2026-11",
        monthSpendCents: cents(1350), verdictRatio: "0.5800", verdictDays: 60, targetRatio: "1.0000",
      },
    });
    expect(needed).toMatchObject({
      title: "Örnek kampanya A reklamı zararda",
      link: { path: `/finance/returns?campaign=${campaign.needed}` },
      params: { cardOpen: false, linkId: null, interactionId: null, monthSpendCents: cents(1350), verdictRatio: "0.5800" },
    });
    expect(needed!.link).not.toHaveProperty("interactionId");
    // The "Devam et" of 20 days ago no longer holds the campaign back.
    expect(waited).toMatchObject({ params: { campaignName: "Örnek kampanya B", cardOpen: false } });
    // Stop cards follow the overruns and come before the late sources (§4.1.4 order).
    const res = await request(app(owner(users.owner, company.a))).get(`/api/companies/${company.a}/business-finance/summary?month=2026-11`);
    const kinds = (res.body as BusinessFinanceSummary).attention.map((entry) => entry.kind);
    expect(kinds.indexOf("stop_card")).toBe(kinds.findIndex((kind) => kind !== "source_error" && kind !== "budget_overrun"));
  });

  it("lists only the open card for a past month and while stop cards are switched off", async () => {
    expect((await stopItems("?month=2026-10")).map((entry) => entry.params?.campaignId)).toEqual([campaign.open]);
    await db.update(businessFinanceSettings).set({ stopCardSuggestionsEnabled: false }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      expect((await stopItems("?month=2026-11")).map((entry) => entry.params?.campaignId)).toEqual([campaign.open]);
    } finally {
      await db.update(businessFinanceSettings).set({ stopCardSuggestionsEnabled: true }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });

  it("drops a card that ended unanswered on read, so its campaign needs a new one; other companies see only their own", async () => {
    await db
      .update(issueThreadInteractions)
      .set({ status: "expired", result: { version: 1, outcome: "expired" }, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, interaction.open));
    const items = await stopItems("?month=2026-11");
    expect(items.map((entry) => [entry.params?.campaignId, entry.params?.cardOpen])).toEqual([
      [campaign.needed, false],
      [campaign.waited, false],
      [campaign.open, false],
    ]);
    const [link] = await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, linkIds.open));
    expect(link?.state).toBe("expired");
    const other = await stopItems("?month=2026-11", owner(users.ownerB, company.b), company.b);
    expect(other.map((entry) => entry.params?.campaignId)).toEqual([campaign.otherCompany]);
  });

  it("on the 1st of a month links the campaigns that need a card to the previous month's Getiri row (review #4)", async () => {
    // 1 December 12:00 in Istanbul: the summary shows December, while the last complete day (30 November) makes November
    // the month of every number, so each link names it; Getiri would otherwise open December, where no row is listed yet.
    const firstOfDecember = new Date("2026-12-01T09:00:00.000Z");
    const items = await stopItems("", owner(users.owner, company.a), company.a, firstOfDecember);
    expect(items.map((entry) => entry.params?.campaignId)).toEqual([campaign.needed, campaign.waited, campaign.open]);
    for (const entry of items) {
      expect(entry.params?.month).toBe("2026-11");
      expect(entry.link.path).toBe(`/finance/returns?month=2026-11&campaign=${String(entry.params?.campaignId)}`);
    }
  });
});
