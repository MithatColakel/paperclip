import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import type { BusinessBudgetRequestCreated, BusinessBudgetView, BusinessCampaignMoney, BusinessDecisionMoneyBlock } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCampaignMoneyRoutes } from "../routes/business-finance-campaign-money.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { issueRoutes } from "../routes/issues.js";
import { settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import { departmentService } from "../services/departments/index.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance, phase-2 integration, 2026-11-29): a Paperclip campaign's own budget (doc/business-finance.md §2.3.3,
 * §4.9, §6.3.5, §6.4, §10.2, §10.6). The owner approves it directly (`PUT /budgets/campaigns/:roadmapItemId`); a marketing
 * decider asks the owners with a budget card (`POST /budget-requests` with `roadmapItemId`); the real answer routes and
 * settle-on-read settle the card like an area's (approve, "change it" with one draft per campaign, expiry, the stale
 * reset, an archived campaign), the campaign's target stays on its live rows, and the "Para" tab reads the result. Every
 * actor gets its code, the company boundary holds, and no activity row carries an amount or the campaign's name.
 * Synthetic companies, products, people and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance campaign budget tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

// 2026-11-28 12:00 in Istanbul: today is 28 Nov, the last complete day 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const NBSP = String.fromCharCode(0xa0);
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;

describeEmbeddedPostgres("finance campaign budgets (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { reader: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID() };
  const area = { creative: randomUUID() };
  const item = {
    campaign: randomUUID(), second: randomUUID(), third: randomUUID(), archived: randomUUID(), release: randomUUID(), otherCompany: randomUUID(),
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
    ownerB: board(users.ownerB, company.b, "owner"),
    reader: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.reader },
  } satisfies Record<string, Actor>;

  function withActor(actor: Actor, mount: (app: express.Express) => void) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    mount(testApp);
    testApp.use(errorHandler);
    return testApp;
  }
  const financeApp = (actor: Actor) =>
    withActor(actor, (app) => {
      app.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
      app.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
      app.use("/api", businessFinanceCampaignMoneyRoutes(db, { now: () => NOW }));
    });
  const answerApp = (actor: Actor) => withActor(actor, (app) => app.use("/api", issueRoutes(db, {} as any, {})));
  const base = (companyId: string = company.a) => `/api/companies/${companyId}/business-finance`;

  async function setBudget(actor: Actor, itemId: string, body: unknown, companyId: string = company.a) {
    const res = await request(financeApp(actor)).put(`${base(companyId)}/budgets/campaigns/${itemId}`).send(body as object);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res;
  }
  async function askBudget(actor: Actor, body: unknown, companyId: string = company.a) {
    const res = await request(financeApp(actor)).post(`${base(companyId)}/budget-requests`).send(body as object);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res;
  }
  async function asked(body: Record<string, unknown>): Promise<BusinessBudgetRequestCreated> {
    const res = await askBudget(actors.decider, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as BusinessBudgetRequestCreated;
  }
  async function saveDraft(actor: Actor, body: unknown) {
    const res = await request(financeApp(actor)).put(`${base()}/budget-drafts`).send(body as object);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessBudgetView;
  }
  async function money(actor: Actor, itemId: string): Promise<BusinessCampaignMoney> {
    const res = await request(financeApp(actor)).get(`${base()}/roadmap-items/${itemId}/money`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessCampaignMoney;
  }
  const accept = (card: BusinessBudgetRequestCreated, actor: Actor = actors.owner) =>
    request(answerApp(actor)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/accept`).send({});
  const reject = (card: BusinessBudgetRequestCreated, body: Record<string, unknown> = {}) =>
    request(answerApp(actors.owner)).post(`/api/issues/${card.issue.id}/interactions/${card.link.interactionId}/reject`).send(body);
  const budgetOf = async (id: string) => (await db.select().from(businessBudgets).where(eq(businessBudgets.id, id)))[0]!;
  const linkOf = async (id: string) => (await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, id)))[0]!;
  const issueOf = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0]!;
  const activity = async (action: string, entityId?: string) =>
    db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action), entityId ? eq(activityLog.entityId, entityId) : undefined));
  const approvedOf = async (itemId: string) =>
    db.select().from(businessBudgets).where(and(eq(businessBudgets.roadmapItemId, itemId), eq(businessBudgets.status, "approved")));

  const budgetIds: Record<string, string> = {};

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-campaign-budgets-");
    db = createDb(tempDb.connectionString);
    const prefix = (id: string) => `C${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    const names: Record<string, string> = { owner: "Sahip", decider: "Karar veren", member: "Üye", ownerB: "Başka sahip" };
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: names[key]!, email: `${key}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values({ id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" });
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.b, name: "Başka ürün" },
    ]);
    // The marketing room's decider asks; the owners decide (never the room that asks).
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.ownerB },
    ]);
    await db.insert(businessAreas).values({
      id: area.creative, companyId: company.a, key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null,
      returnMeasure: "not_measured", status: "active",
    });
    await db.insert(roadmapItems).values([
      { id: item.campaign, companyId: company.a, kind: "campaign", title: "Örnek kampanya", status: "live", projectId: project.a, startDate: "2026-11-20", targetDate: "2026-12-31" },
      { id: item.second, companyId: company.a, kind: "campaign", title: "İkinci örnek kampanya", status: "live", projectId: project.a, startDate: "2026-11-25" },
      { id: item.third, companyId: company.a, kind: "campaign", title: "Üçüncü örnek kampanya", status: "idea", projectId: project.a },
      { id: item.archived, companyId: company.a, kind: "campaign", title: "Eski kampanya", status: "finished", archivedAt: NOW },
      { id: item.release, companyId: company.a, kind: "release", title: "Örnek 2.0", status: "in_progress" },
      { id: item.otherCompany, companyId: company.b, kind: "campaign", title: "Başka kampanya", status: "live", projectId: project.b },
    ]);
    // 70 $ of video work booked on the campaign: what counts against its budget (no agent cost, no linked ad campaign).
    await db.insert(businessLedgerEntries).values({
      companyId: company.a, day: "2026-11-24", direction: "expense", category: "creative", entryKind: "manual", areaId: area.creative,
      projectId: project.a, roadmapItemId: item.campaign, amountCents: cents(70), currency: "USD", fxRate: "1", usdCents: cents(70),
      dedupeKey: `test:${randomUUID()}`, writerKind: "user", enteredByUserId: users.owner,
    });
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("lets the owner approve a campaign's own budget directly, supersede it, keep its target and change nothing on a repeat", async () => {
    // A draft written first gets the target the owner sends with the approval.
    const draft = await saveDraft(actors.owner, { roadmapItemId: item.campaign, amountCents: cents(500) });
    budgetIds.ownerDraft = draft.id;
    expect(draft).toMatchObject({ roadmapItemId: item.campaign, areaId: null, month: null, status: "draft", targetRatio: null });
    const draftUpdatedAt = (await budgetOf(draft.id)).updatedAt;

    const first = await setBudget(actors.owner, item.campaign, { amountCents: cents(600), targetRatio: "3.00", note: "İlk plan" });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const approved = first.body as BusinessBudgetView;
    expect(approved).toMatchObject({
      roadmapItemId: item.campaign,
      areaId: null,
      month: null,
      amountCents: cents(600),
      status: "approved",
      reason: "İlk plan",
      targetRatio: "3.0000",
      previousBudgetId: null,
      decidedByUserId: users.owner,
    });
    expect(await budgetOf(draft.id)).toMatchObject({ status: "draft", targetRatio: "3.0000", updatedAt: draftUpdatedAt });
    expect((await activity("business_finance.budget_set", approved.id)).map((row) => row.details)).toEqual([
      { budgetId: approved.id, roadmapItemId: item.campaign, previousBudgetId: null },
    ]);

    // The same amount, target and note again: the stored budget, no new row, no activity.
    const again = await setBudget(actors.owner, item.campaign, { amountCents: cents(600), targetRatio: "3.0000", note: "İlk plan" });
    expect(again.status).toBe(200);
    expect((again.body as BusinessBudgetView).id).toBe(approved.id);
    expect(await activity("business_finance.budget_set")).toHaveLength(1);

    // A new amount supersedes it and keeps the target that was not sent.
    const raised = await setBudget(actors.owner, item.campaign, { amountCents: cents(700) });
    expect(raised.status, JSON.stringify(raised.body)).toBe(200);
    const second = raised.body as BusinessBudgetView;
    budgetIds.approved = second.id;
    expect(second).toMatchObject({ amountCents: cents(700), status: "approved", reason: null, targetRatio: "3.0000", previousBudgetId: approved.id });
    expect(await budgetOf(approved.id)).toMatchObject({ status: "superseded" });
    expect((await approvedOf(item.campaign)).map((row) => row.id)).toEqual([second.id]);

    // The "Para" tab: the approved budget and its use, (manual + agent) ÷ budget = 70 ÷ 700.
    const tab = await money(actors.owner, item.campaign);
    expect(tab.budget).toMatchObject({ budgetId: second.id, amountCents: cents(700), status: "approved", targetRatio: "3.0000", decidedByName: "Sahip" });
    expect(tab.cost).toMatchObject({ manualCents: cents(70), agentCents: cents(0), budgetUsePercent: "10", budgetLeftCents: cents(630) });
  });

  it("refuses the direct approval to everyone but owners, and for items that are not live campaigns of the company", async () => {
    const body = { amountCents: cents(800) };
    for (const [actor, code] of [
      [actors.decider, "business_finance_owner_required"],
      [actors.member, "business_finance_owner_required"],
      [actors.reader, "business_finance_agent_forbidden"],
    ] as const) {
      const res = await setBudget(actor, item.campaign, body);
      expect([res.status, res.body.code], JSON.stringify(res.body)).toEqual([403, code]);
    }
    expect((await setBudget(actors.ownerB, item.campaign, body)).status).toBe(403);
    for (const itemId of [randomUUID(), item.archived, item.release, item.otherCompany]) {
      const res = await setBudget(actors.owner, itemId, body);
      expect([res.status, res.body.code], itemId).toEqual([404, "not_found"]);
    }
    expect((await request(financeApp(actors.owner)).put(`${base()}/budgets/campaigns/not-a-uuid`).send(body)).status).toBe(404);
    for (const bad of [{ amountCents: "-1" }, { amountCents: cents(800), targetRatio: "abc" }, { amountCents: cents(800), month: "2026-12" }, {}]) {
      expect((await setBudget(actors.owner, item.campaign, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    // Owners use it while the module is off (Kurulum); nothing was written by the refusals.
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const off = await setBudget(actors.owner, item.campaign, { amountCents: cents(700) });
      expect([off.status, (off.body as BusinessBudgetView).id]).toEqual([200, budgetIds.approved]);
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
    expect((await approvedOf(item.campaign)).map((row) => row.id)).toEqual([budgetIds.approved]);
    expect(await activity("business_finance.budget_set")).toHaveLength(2);
  });

  it("opens a campaign budget card for the owners with the campaign's money frozen, and its approval supersedes the budget", async () => {
    const created = await asked({
      roadmapItemId: item.campaign,
      amountCents: cents(900),
      reason: "Yılbaşı videoları için ek hazırlık.",
      expected: { newSubscribersPerMonth: 40 },
    });
    expect(created.budget).toMatchObject({
      roadmapItemId: item.campaign,
      areaId: null,
      month: null,
      amountCents: cents(900),
      status: "requested",
      previousBudgetId: budgetIds.approved,
      requestedByUserId: users.decider,
      targetRatio: "3.0000",
      expectedEffect: null,
      expected: { newSubscribersPerMonth: 40 },
    });
    expect(created.budget.evidence).toEqual({
      campaignIds: [],
      campaigns: [],
      monthStatus: { planCents: cents(700), spentCents: cents(70), forecastCents: cents(70), fillDay: null },
      campaign: {
        roadmapItemId: item.campaign,
        startDay: "2026-11-20",
        endDay: "2026-12-31",
        asOfDay: "2026-11-27",
        manualCents: cents(70),
        agentCents: cents(0),
        adCents: cents(0),
        totalCostCents: cents(70),
        budgetUsePercent: "10",
        revenueCents: cents(0),
        ratio: null,
        paybackDay: null,
        verdict: "early",
        targetRatio: "3.0000",
      },
    });
    const link = await linkOf(created.link.id);
    expect(link).toMatchObject({
      kind: "budget_request",
      state: "open",
      budgetId: created.budget.id,
      roadmapItemId: item.campaign,
      areaId: null,
      month: null,
      openedByActorType: "user",
      openedById: users.decider,
      details: { currentPlanCents: cents(700), currentPlanBudgetId: budgetIds.approved },
    });
    // The host task names the product only (its title reaches `issue.created`, which agents read: H11).
    const task = await issueOf(created.issue.id);
    expect(task).toMatchObject({ title: "Kampanya bütçesi isteği: Örnek uygulama A", projectId: project.a, assigneeAgentId: null, assigneeUserId: null, originId: link.id });
    expect(JSON.stringify((await activity("issue.created", task.id))[0]?.details)).not.toContain("Örnek kampanya");
    const [interaction] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, created.link.interactionId!));
    const question = `Örnek kampanya kampanya bütçesi 700${NBSP}$'dan 900${NBSP}$'a çıksın mı?`;
    expect(interaction).toMatchObject({ title: "Kampanya bütçesi isteği: Örnek kampanya", status: "pending" });
    expect(interaction!.payload).toMatchObject({ prompt: question, acceptLabel: "Onayla", rejectLabel: "Reddet" });
    const [route] = await db.select().from(decisionRoutes).where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, interaction!.id)));
    expect(route).toMatchObject({ category: "budget", departmentId: null, deciderUserIds: [users.owner] });
    expect(route!.card).toMatchObject({
      question,
      what: `Kampanyanın toplam bütçesi 900${NBSP}$ olur.`,
      why: "Yılbaşı videoları için ek hazırlık.",
      ifNo: `Kampanya bütçesi 700${NBSP}$ kalır.`,
    });
    expect(String(route!.card?.technicalDetails)).toContain(`bütçeye sayılan: elle girilen 70${NBSP}$, ajan maliyeti 0${NBSP}$ (bütçenin %10)`);
    expect((await activity("business_finance.budget_requested", created.budget.id)).map((row) => row.details)).toEqual([
      { budgetId: created.budget.id, linkId: link.id, areaId: null, roadmapItemId: item.campaign, month: null, campaignCount: 0 },
    ]);

    // The money block names the campaign and shows its frozen money; the "Para" tab lists the waiting card.
    const block = await request(financeApp(actors.owner)).get(`${base()}/decision-links/${created.link.interactionId}`);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect((block.body as BusinessDecisionMoneyBlock).budgetRequest).toMatchObject({
      areaName: "Örnek kampanya",
      month: null,
      currentPlanCents: cents(700),
      requestedCents: cents(900),
      increaseCents: cents(200),
      campaign: { roadmapItemId: item.campaign, title: "Örnek kampanya", manualCents: cents(70), budgetUsePercent: "10", verdict: "early" },
      campaigns: [],
      previousRequests: [],
      requesterName: "Karar veren",
    });
    expect((await money(actors.decider, item.campaign)).pendingDecisions).toEqual([{ linkId: link.id, kind: "budget_request", interactionId: created.link.interactionId }]);

    // One open request per campaign; the owner answers the card instead of approving over it; bodies stay strict.
    const twice = await askBudget(actors.decider, { roadmapItemId: item.campaign, amountCents: cents(950), reason: "Yine" });
    expect([twice.status, twice.body.code]).toEqual([409, "budget_request_open"]);
    const over = await setBudget(actors.owner, item.campaign, { amountCents: cents(800) });
    expect([over.status, over.body.code]).toEqual([409, "budget_request_open"]);
    expect((await askBudget(actors.decider, { roadmapItemId: item.second, amountCents: cents(10), reason: "Ek", campaignIds: [randomUUID()] })).status).toBe(400);
    expect((await askBudget(actors.decider, { roadmapItemId: item.second, month: "2026-12", amountCents: cents(10), reason: "Ek" })).status).toBe(400);

    // The marketing room never approves its own budget; the owner does.
    expect((await accept(created, actors.decider)).status).toBe(403);
    const answered = await accept(created);
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "approved", decidedByUserId: users.owner, previousBudgetId: budgetIds.approved, targetRatio: "3.0000" });
    expect(await budgetOf(budgetIds.approved)).toMatchObject({ status: "superseded" });
    expect((await approvedOf(item.campaign)).map((row) => row.id)).toEqual([created.budget.id]);
    expect(await linkOf(link.id)).toMatchObject({ state: "approved" });
    expect(await issueOf(task.id)).toMatchObject({ status: "done" });
    expect((await activity("business_finance.budget_approved", link.id))[0]!.details).toEqual({
      linkId: link.id, outcome: "approved", budgetId: created.budget.id, areaId: null, month: null, applied: true, roadmapItemId: item.campaign,
    });
    expect((await money(actors.owner, item.campaign)).budget).toMatchObject({ budgetId: created.budget.id, amountCents: cents(900), status: "approved" });
  });

  it("sends a campaign request back to a draft on 'change it', keeps one draft per campaign, and sends the draft again", async () => {
    const created = await asked({ roadmapItemId: item.campaign, amountCents: cents(1000), reason: "Şubat hazırlığı." });
    // An authorized agent rewrites the campaign's draft while the card waits (the owner's draft of the first test).
    const agentDraft = await saveDraft(actors.reader, { roadmapItemId: item.campaign, amountCents: cents(950), reason: "Ajan önerisi" });
    expect(agentDraft).toMatchObject({ id: budgetIds.ownerDraft, status: "draft", draftedByAgentId: agent.reader, targetRatio: "3.0000" });

    const changed = await reject(created, { reason: "Önce maliyet kırılımını görelim", decisionChangesRequested: true });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "draft", decisionNote: "Önce maliyet kırılımını görelim", decidedByUserId: null });
    expect(await budgetOf(budgetIds.ownerDraft)).toMatchObject({ status: "superseded" });
    expect(await linkOf(created.link.id)).toMatchObject({ state: "changes_requested" });
    expect((await activity("business_finance.budget_changes_requested", created.link.id))[0]!.details).toEqual({
      linkId: created.link.id, outcome: "changes_requested", budgetId: created.budget.id, areaId: null, month: null, applied: true,
      roadmapItemId: item.campaign, supersededDraftIds: [budgetIds.ownerDraft],
    });

    // A draft of another campaign is not this campaign's draft; the returned draft goes out again as the same row.
    const otherDraft = await saveDraft(actors.decider, { roadmapItemId: item.third, amountCents: cents(100) });
    expect(otherDraft).toMatchObject({ roadmapItemId: item.third, status: "draft", targetRatio: null });
    const wrong = await askBudget(actors.decider, { roadmapItemId: item.campaign, amountCents: cents(980), reason: "Küçültüldü.", fromDraftId: otherDraft.id });
    expect([wrong.status, wrong.body.code]).toEqual([404, "not_found"]);
    const again = await asked({ roadmapItemId: item.campaign, amountCents: cents(980), reason: "Küçültüldü.", fromDraftId: created.budget.id });
    expect(again.budget).toMatchObject({ id: created.budget.id, status: "requested", amountCents: cents(980), decisionNote: null, reason: "Küçültüldü." });
    expect(again.link.id).not.toBe(created.link.id);
    const rejected = await reject(again);
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "rejected", decidedByUserId: users.owner });
    // The approved budget of the previous test stays in force.
    expect((await approvedOf(item.campaign)).map((row) => row.amountCents)).toEqual([cents(900)]);
  });

  it("settles campaign cards that ended unanswered on read, resets a stale request, and keeps an archived campaign's approval as an answer only", async () => {
    // Expired: back to a draft, the card's task cancelled.
    const expired = await asked({ roadmapItemId: item.campaign, amountCents: cents(1100), reason: "Mart." });
    await db
      .update(issueThreadInteractions)
      .set({ status: "expired", result: { version: 1, outcome: "expired" }, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, expired.link.interactionId!));
    expect(await settleBusinessDecisionLinks(db, company.a, NOW)).toBe(1);
    expect(await budgetOf(expired.budget.id)).toMatchObject({ status: "draft" });
    expect(await linkOf(expired.link.id)).toMatchObject({ state: "expired" });
    expect(await issueOf(expired.issue.id)).toMatchObject({ status: "cancelled" });
    expect((await activity("business_finance.budget_request_closed", expired.link.id))[0]).toMatchObject({
      actorType: "system",
      actorId: "business-finance-decisions",
      details: { linkId: expired.link.id, outcome: "expired", budgetId: expired.budget.id, areaId: null, month: null, applied: true, roadmapItemId: item.campaign },
    });

    // Stale: the card's link is gone (deleted outside the guarded routes), so the read sends the request back to a draft
    // under the campaign lock, and the campaign's other draft (the expired request) makes room for it.
    const stale = await asked({ roadmapItemId: item.campaign, amountCents: cents(1200), reason: "Nisan." });
    await db.delete(businessDecisionLinks).where(eq(businessDecisionLinks.id, stale.link.id));
    await settleBusinessDecisionLinks(db, company.a, NOW);
    expect(await budgetOf(stale.budget.id)).toMatchObject({ status: "draft" });
    expect(await budgetOf(expired.budget.id)).toMatchObject({ status: "superseded" });
    expect((await activity("business_finance.budget_request_closed", stale.budget.id)).map((row) => [row.entityType, row.details])).toEqual([
      ["business_budget", { budgetId: stale.budget.id, areaId: null, month: null, outcome: "cancelled", stale: true, roadmapItemId: item.campaign, supersededDraftIds: [expired.budget.id] }],
    ]);
    // A second read changes nothing.
    await settleBusinessDecisionLinks(db, company.a, NOW);
    expect(await activity("business_finance.budget_request_closed", stale.budget.id)).toHaveLength(1);

    // The second campaign: an approved budget with a target; a decider's new draft (the campaign had none) takes the
    // target and becomes the request; the campaign is archived before the owner approves, so the answer is kept and
    // nothing is applied.
    expect((await setBudget(actors.owner, item.second, { amountCents: cents(300), targetRatio: "1.50" })).status).toBe(200);
    const draft = await saveDraft(actors.decider, { roadmapItemId: item.second, amountCents: cents(400) });
    expect(draft).toMatchObject({ roadmapItemId: item.second, status: "draft", draftedByUserId: users.decider, targetRatio: "1.5000" });
    expect(draft.createdAt).toBe(draft.updatedAt);
    const late = await asked({ roadmapItemId: item.second, amountCents: cents(400), reason: "Son hafta.", fromDraftId: draft.id });
    expect(late.budget).toMatchObject({ id: draft.id, status: "requested", targetRatio: "1.5000" });
    await db.update(roadmapItems).set({ archivedAt: NOW }).where(eq(roadmapItems.id, item.second));
    try {
      const answered = await accept(late);
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      expect(await linkOf(late.link.id)).toMatchObject({ state: "approved" });
      expect(await budgetOf(draft.id)).toMatchObject({ status: "draft" });
      expect((await approvedOf(item.second)).map((row) => row.amountCents)).toEqual([cents(300)]);
      expect((await activity("business_finance.budget_approved", late.link.id))[0]!.details).toMatchObject({ applied: false, roadmapItemId: item.second });
      // An archived campaign takes no new budget or request either.
      expect((await setBudget(actors.owner, item.second, { amountCents: cents(500) })).status).toBe(404);
      expect((await askBudget(actors.decider, { roadmapItemId: item.second, amountCents: cents(500), reason: "Yeniden." })).status).toBe(404);
    } finally {
      await db.update(roadmapItems).set({ archivedAt: null }).where(eq(roadmapItems.id, item.second));
    }
  });

  it("keeps the company boundary and writes no amount, note or campaign name into the budget activity rows", async () => {
    const crossRequest = await askBudget(actors.ownerB, { roadmapItemId: item.campaign, amountCents: cents(100), reason: "Başka." }, company.b);
    expect([crossRequest.status, crossRequest.body.code]).toEqual([404, "not_found"]);
    expect((await setBudget(actors.ownerB, item.campaign, { amountCents: cents(100) }, company.b)).status).toBe(404);
    expect((await askBudget(actors.ownerB, { roadmapItemId: item.otherCompany, amountCents: cents(100), reason: "Kendi." })).status).toBe(403);
    expect(await db.select().from(businessBudgets).where(eq(businessBudgets.companyId, company.b))).toEqual([]);

    const rows = await db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), like(activityLog.action, "business_finance.budget%")));
    expect(rows.length).toBeGreaterThanOrEqual(12);
    const allowed = new Set(["budgetId", "linkId", "areaId", "roadmapItemId", "month", "campaignCount", "previousBudgetId", "byAgent", "outcome", "applied", "stale", "supersededDraftIds"]);
    for (const row of rows) {
      const details = (row.details ?? {}) as Record<string, unknown>;
      for (const key of Object.keys(details)) expect(allowed.has(key), `${row.action}: ${key}`).toBe(true);
      expect(JSON.stringify(details)).not.toMatch(/Örnek|kampanya|hazırlık|\.0000000/);
    }
    // Every campaign budget row of the company stays on its own campaign.
    const campaignRows = await db.select({ roadmapItemId: businessBudgets.roadmapItemId }).from(businessBudgets).where(inArray(businessBudgets.roadmapItemId, [item.campaign, item.second]));
    expect(campaignRows.every((row) => row.roadmapItemId === item.campaign || row.roadmapItemId === item.second)).toBe(true);
  });
});
