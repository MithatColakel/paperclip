import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessDecisionLinks,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  heartbeatRuns,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import type { BusinessBudgetRequestCreated, BusinessBudgetsAreaView, BusinessBudgetsView, BusinessDecisionMoneyBlock } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { issueRoutes } from "../routes/issues.js";
import { BUSINESS_DECISION_ANSWER_GRACE_MS, settleBusinessDecisionLinks } from "../services/business-finance/decision-cards.js";
import {
  BUSINESS_DECISIONS_SYSTEM_ACTOR,
  BUSINESS_OVERRUN_BUDGET_REASON,
  onBusinessFinanceDecisionRecorded,
  settleDecisionLink,
} from "../services/business-finance/decision-hook.js";
import { decisionOutcomeService, type DecisionOutcomeActor } from "../services/departments/decision-outcome.js";
import { normalizeIssueExecutionPolicy } from "../services/issue-execution-policy.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the card fixes of the phase-1b review (2026-11-29).
 *   - Decision A: an open card's host task is never deleted (409 `business_finance_card_open`, every actor) and only the
 *     company's owners close or cancel it (403 `business_finance_card_owner_required`); a budget left `requested` with no
 *     open link (its task deleted at the database level) goes back to a draft on the next finance read.
 *   - #6: an agent draft's expected targets reach the card a person opens from it.
 *   - #14: a fresh "no" whose route outcome is not recorded yet is left to the answer hook, so a "change it" is never
 *     settled as a rejection by a concurrent read; the ending is read again under the link's lock.
 *   - #15: an approved overrun card's budget is not an earlier budget request.
 * Synthetic companies, products, people and figures only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance card review tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov (the current month is November), last complete day 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const cents = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;

describeEmbeddedPostgres("finance card review fixes (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}` };
  const agent = { reader: randomUUID(), worker: randomUUID() };
  const run = { reader: randomUUID(), worker: randomUUID() };
  const project = { a: randomUUID(), b: randomUUID() };
  const area = { guard: randomUUID(), stale: randomUUID(), targets: randomUUID(), race: randomUUID(), history: randomUUID() };

  const board = (userId: string, membershipRole: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company.a],
    memberships: [{ companyId: company.a, membershipRole, status: "active" }],
    isInstanceAdmin: false,
  });
  const agentActor = (agentId: string, runId: string): Actor => ({ type: "agent", source: "agent_jwt", companyId: company.a, agentId, runId });
  const actors = {
    owner: board(users.owner, "owner"),
    member: board(users.member, "operator"),
    reader: agentActor(agent.reader, run.reader),
    worker: agentActor(agent.worker, run.worker),
  } satisfies Record<string, Actor>;
  const ownerOutcomeActor: DecisionOutcomeActor = { actorType: "user", actorId: users.owner };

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
    });
  const issuesApp = (actor: Actor) => withActor(actor, (app) => app.use("/api", issueRoutes(db, { deleteObject: async () => {} } as never, {})));
  const base = `/api/companies/${company.a}/business-finance`;

  const budgetOf = async (id: string) => (await db.select().from(businessBudgets).where(eq(businessBudgets.id, id)))[0]!;
  const linkOf = async (id: string) => (await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, id)))[0];
  const issueOf = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0];
  const routeOf = async (interactionId: string) =>
    (await db.select().from(decisionRoutes).where(and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, interactionId))))[0]!;
  const activity = async (action: string, entityId: string) =>
    db.select().from(activityLog).where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, action), eq(activityLog.entityId, entityId)));
  const areaOf = (view: BusinessBudgetsView, areaId: string): BusinessBudgetsAreaView => view.areas.find((entry) => entry.areaId === areaId)!;

  async function budgetsRead(query = ""): Promise<BusinessBudgetsView> {
    const res = await request(financeApp(actors.owner)).get(`${base}/budgets${query}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as BusinessBudgetsView;
  }
  async function openRequest(areaId: string, month: string, dollars: number, extra: Record<string, unknown> = {}): Promise<BusinessBudgetRequestCreated> {
    const res = await request(financeApp(actors.owner))
      .post(`${base}/budget-requests`)
      .send({ areaId, month, amountCents: cents(dollars), reason: "Deneme isteği.", ...extra });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as BusinessBudgetRequestCreated;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-card-review-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: company.a, name: "Örnek şirket", issuePrefix: `R${company.a.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(authUsers).values([
      { id: users.owner, name: "Sahip", email: "owner@example.test", createdAt: NOW, updatedAt: NOW },
      { id: users.member, name: "Üye", email: "member@example.test", createdAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.worker, companyId: company.a, name: "Örnek ajan", role: "engineer", status: "idle" },
    ]);
    await db.insert(heartbeatRuns).values([
      { id: run.reader, companyId: company.a, agentId: agent.reader, status: "running", contextSnapshot: {} },
      { id: run.worker, companyId: company.a, agentId: agent.worker, status: "running", contextSnapshot: {} },
    ]);
    await db.insert(projects).values([
      { id: project.a, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.b, companyId: company.a, name: "Örnek uygulama B" },
    ]);
    await db.insert(businessFinanceSettings).values({ companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner, agentReaderIds: [agent.reader] });
    const areaRow = (id: string, name: string, channel: string, projectId: string) => ({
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
      areaRow(area.guard, "Apple Ads · Örnek uygulama A", "apple_ads", project.a),
      areaRow(area.stale, "Meta · Örnek uygulama A", "meta", project.a),
      areaRow(area.targets, "Apple Ads · Örnek uygulama B", "apple_ads", project.b),
      areaRow(area.race, "Google Ads · Örnek uygulama B", "google_ads", project.b),
      areaRow(area.history, "TikTok · Örnek uygulama A", "tiktok", project.a),
    ]);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("keeps an open card's host task: nobody deletes it, and only owners close or cancel it", async () => {
    const created = await openRequest(area.guard, "2026-12", 800);
    const taskId = created.issue.id;
    for (const [name, actor] of Object.entries({ owner: actors.owner, member: actors.member, agent: actors.worker })) {
      const res = await request(issuesApp(actor)).delete(`/api/issues/${taskId}`);
      expect([res.status, res.body.code], `${name}: ${JSON.stringify(res.body)}`).toEqual([409, "business_finance_card_open"]);
    }
    for (const [name, actor, status] of [["member", actors.member, "cancelled"], ["member", actors.member, "done"], ["agent", actors.worker, "cancelled"]] as const) {
      const res = await request(issuesApp(actor)).patch(`/api/issues/${taskId}`).send({ status });
      expect([res.status, res.body.code], `${name} ${status}: ${JSON.stringify(res.body)}`).toEqual([403, "business_finance_card_owner_required"]);
    }
    expect(await issueOf(taskId)).toMatchObject({ status: "todo" });
    expect(await linkOf(created.link.id)).toMatchObject({ state: "open" });
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "requested" });

    // The owner may cancel it: the card ends without an answer, and the next finance read sends the request back to a draft.
    const cancelled = await request(issuesApp(actors.owner)).patch(`/api/issues/${taskId}`).send({ status: "cancelled" });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    await budgetsRead();
    expect(await linkOf(created.link.id)).toMatchObject({ state: "cancelled" });
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "draft" });
    // Once its card is settled the task is an ordinary closed task again.
    const removed = await request(issuesApp(actors.owner)).delete(`/api/issues/${taskId}`);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(await issueOf(taskId)).toBeUndefined();
  });

  it("refuses a review approval comment that would close an open card's task for anyone but an owner", async () => {
    const created = await openRequest(area.guard, "2027-01", 800);
    const taskId = created.issue.id;
    const reviewer = { type: "user" as const, userId: users.member, agentId: null };
    const policy = normalizeIssueExecutionPolicy({ stages: [{ id: randomUUID(), type: "review", participants: [reviewer] }] })!;
    await db
      .update(issues)
      .set({
        status: "in_review",
        executionPolicy: policy as never,
        executionState: {
          status: "pending",
          currentStageId: policy.stages[0]!.id,
          currentStageIndex: 0,
          currentStageType: "review",
          currentParticipant: reviewer,
          returnAssignee: null,
          reviewRequest: null,
          completedStageIds: [],
          lastDecisionId: null,
          lastDecisionOutcome: null,
        } as never,
      })
      .where(eq(issues.id, taskId));
    const res = await request(issuesApp(actors.member)).post(`/api/issues/${taskId}/comments`).send({ body: "## Review: APPROVED" });
    expect([res.status, res.body.code], JSON.stringify(res.body)).toEqual([403, "business_finance_card_owner_required"]);
    expect(await issueOf(taskId)).toMatchObject({ status: "in_review" });
    expect(await linkOf(created.link.id)).toMatchObject({ state: "open" });
    expect(await db.select({ id: issueComments.id }).from(issueComments).where(eq(issueComments.issueId, taskId))).toEqual([]);
  });

  it("sends a request whose card's task was deleted at the database level back to a draft on the next read", async () => {
    const created = await openRequest(area.stale, "2026-12", 900);
    // A draft written while the card waited; the returning request takes the area's one draft slot.
    const [waiting] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, areaId: area.stale, month: "2026-12", amountCents: cents(850), status: "draft", draftedByAgentId: agent.reader })
      .returning({ id: businessBudgets.id });
    await db.delete(issues).where(eq(issues.id, created.issue.id));
    expect(await linkOf(created.link.id)).toBeUndefined();
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "requested" });

    const view = await budgetsRead();
    expect(areaOf(view, area.stale).next).toMatchObject({ requested: null, draft: { budgetId: created.budget.id, status: "draft" } });
    expect(await budgetOf(waiting!.id)).toMatchObject({ status: "superseded" });
    const closed = await activity("business_finance.budget_request_closed", created.budget.id);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ actorType: "system", actorId: "business-finance-decisions", entityType: "business_budget" });
    expect(closed[0]!.details).toEqual({
      budgetId: created.budget.id,
      areaId: area.stale,
      month: "2026-12",
      outcome: "cancelled",
      stale: true,
      supersededDraftIds: [waiting!.id],
    });

    // A second read changes nothing, and the owner's direct approval of that month is no longer refused.
    await budgetsRead();
    expect(await activity("business_finance.budget_request_closed", created.budget.id)).toHaveLength(1);
    const put = await request(financeApp(actors.owner)).put(`${base}/budgets/areas/${area.stale}/months/2026-12`).send({ amountCents: cents(900) });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
  });

  it("keeps an agent draft's expected targets on the card a person opens from it; expected: {} drops them", async () => {
    const targets = { newSubscribersPerMonth: 250, ratio60Min: "1.20" };
    const draft = await request(financeApp(actors.reader))
      .put(`${base}/budget-drafts`)
      .send({ areaId: area.targets, month: "2026-12", amountCents: cents(6000), reason: "Yeni ülkeler deneniyor.", expected: targets });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect(areaOf(await budgetsRead(), area.targets).next.draft).toMatchObject({ budgetId: draft.body.id, expected: targets });

    // The person sends the card from the draft without naming targets: the agent's targets reach the card.
    const created = await openRequest(area.targets, "2026-12", 6000, { reason: "Taslak uygun.", fromDraftId: draft.body.id });
    expect(created.budget).toMatchObject({ id: draft.body.id, status: "requested", expected: targets });
    expect((await budgetOf(created.budget.id)).expected).toEqual(targets);
    const technicalDetails = (await routeOf(created.link.interactionId!)).card?.technicalDetails ?? "";
    expect(technicalDetails).toContain("Beklenen sonuç: ayda 250 yeni ücretli abone; 60 günde her 1 $ için en az");
    expect(technicalDetails).toContain("ajan taslağından: Büyüme analisti");
    const block = await request(financeApp(actors.owner)).get(`${base}/decision-links/${created.link.interactionId}`);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    expect((block.body as BusinessDecisionMoneyBlock).budgetRequest?.expected).toEqual(targets);

    // A request that names its own targets replaces the draft's; `expected: {}` drops them.
    const january = await request(financeApp(actors.owner))
      .put(`${base}/budget-drafts`)
      .send({ areaId: area.targets, month: "2027-01", amountCents: cents(6500), expected: targets });
    expect(january.status, JSON.stringify(january.body)).toBe(200);
    const dropped = await openRequest(area.targets, "2027-01", 6500, { fromDraftId: january.body.id, expected: {} });
    expect((await budgetOf(dropped.budget.id)).expected).toEqual({});
    const february = await request(financeApp(actors.owner))
      .put(`${base}/budget-drafts`)
      .send({ areaId: area.targets, month: "2027-02", amountCents: cents(6500), expected: targets });
    const replaced = await openRequest(area.targets, "2027-02", 6500, { fromDraftId: february.body.id, expected: { newSubscribersPerMonth: 300 } });
    expect((await budgetOf(replaced.budget.id)).expected).toEqual({ newSubscribersPerMonth: 300 });
  });

  it("leaves a fresh 'no' without a recorded outcome to the answer hook, so a 'change it' is never settled as a rejection", async () => {
    const created = await openRequest(area.race, "2026-12", 700);
    const interactionId = created.link.interactionId!;
    // The answer route's first step: the "no" is stored; the route's outcome is recorded a moment later, by its hook.
    await db
      .update(issueThreadInteractions)
      .set({ status: "rejected", result: { version: 1, outcome: "rejected", reason: "Kampanyaları netleştir" }, resolvedByUserId: users.owner, resolvedAt: NOW })
      .where(eq(issueThreadInteractions.id, interactionId));
    await settleBusinessDecisionLinks(db, company.a, NOW);
    await budgetsRead();
    expect(await linkOf(created.link.id)).toMatchObject({ state: "open" });
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "requested", decisionNote: null });

    // The hook records "change it" and settles the card: back to a draft carrying the decider's note.
    expect(await decisionOutcomeService(db).recordInteraction(await routeOf(interactionId), { changesRequested: true, actor: ownerOutcomeActor })).toBe(
      "changes_requested",
    );
    expect(await onBusinessFinanceDecisionRecorded(db, { interactionId, outcome: "changes_requested", actor: ownerOutcomeActor })).toMatchObject({
      state: "changes_requested",
      applied: true,
    });
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "draft", decisionNote: "Kampanyaları netleştir" });
    expect(await linkOf(created.link.id)).toMatchObject({ state: "changes_requested" });
    expect(await activity("business_finance.budget_rejected", created.link.id)).toEqual([]);

    // A "no" whose hook never ran is settled from the interaction alone once the grace period is over.
    const late = await openRequest(area.race, "2027-01", 700);
    await db
      .update(issueThreadInteractions)
      .set({
        status: "rejected",
        result: { version: 1, outcome: "rejected", reason: null },
        resolvedByUserId: users.owner,
        resolvedAt: new Date(NOW.getTime() - BUSINESS_DECISION_ANSWER_GRACE_MS - 1_000),
      })
      .where(eq(issueThreadInteractions.id, late.link.interactionId!));
    await settleBusinessDecisionLinks(db, company.a, NOW);
    expect(await linkOf(late.link.id)).toMatchObject({ state: "rejected" });
    expect(await budgetOf(late.budget.id)).toMatchObject({ status: "rejected", decidedByUserId: users.owner });
  });

  it("applies the ending read again under the link's lock", async () => {
    const created = await openRequest(area.race, "2027-02", 700);
    const link = (await linkOf(created.link.id))!;
    const options = { now: NOW, deciderUserId: users.owner, note: "Önce hedefleri yaz" };
    // Read again as still undecided (the hook decides it): the link stays open.
    expect(await settleDecisionLink(db, link, "rejected", BUSINESS_DECISIONS_SYSTEM_ACTOR, { ...options, refreshOutcome: async () => null })).toBeNull();
    expect(await linkOf(created.link.id)).toMatchObject({ state: "open" });
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "requested" });
    // Read again as "change it", recorded after the first read: that ending is the one applied.
    expect(
      await settleDecisionLink(db, link, "rejected", BUSINESS_DECISIONS_SYSTEM_ACTOR, { ...options, refreshOutcome: async () => "changes_requested" }),
    ).toMatchObject({ state: "changes_requested" });
    expect(await budgetOf(created.budget.id)).toMatchObject({ status: "draft", decisionNote: "Önce hedefleri yaz" });
  });

  it("lists only budget requests as an area's earlier requests, never an approved overrun card's budget", async () => {
    const at = (iso: string) => new Date(iso);
    const budget = { september: randomUUID(), october: randomUUID(), novemberPlan: randomUUID(), novemberOverrun: randomUUID() };
    const approvedRequest = (id: string, month: string, dollars: number, requestedAt: string, decidedAt: string, previousBudgetId: string | null) => ({
      id,
      companyId: company.a,
      areaId: area.history,
      month,
      amountCents: cents(dollars),
      status: "approved",
      reason: "Önceki istek.",
      previousBudgetId,
      requestedByUserId: users.owner,
      requestedAt: at(requestedAt),
      decidedByUserId: users.owner,
      decidedAt: at(decidedAt),
    });
    await db.insert(businessBudgets).values([
      approvedRequest(budget.september, "2026-09", 3000, "2026-08-25T09:00:00Z", "2026-08-26T09:00:00Z", null),
      approvedRequest(budget.october, "2026-10", 3500, "2026-09-25T09:00:00Z", "2026-09-26T09:00:00Z", budget.september),
      // November: the owner's direct approval, then an approved overrun card's budget (as the answer hook writes it).
      { id: budget.novemberPlan, companyId: company.a, areaId: area.history, month: "2026-11", amountCents: cents(4500), status: "superseded", decidedByUserId: users.owner, decidedAt: at("2026-10-30T09:00:00Z") },
      {
        id: budget.novemberOverrun,
        companyId: company.a,
        areaId: area.history,
        month: "2026-11",
        amountCents: cents(4640),
        status: "approved",
        reason: BUSINESS_OVERRUN_BUDGET_REASON,
        previousBudgetId: budget.novemberPlan,
        requestedByUserId: users.owner,
        requestedAt: at("2026-11-20T09:00:00Z"),
        decidedByUserId: users.owner,
        decidedAt: at("2026-11-21T09:00:00Z"),
      },
    ]);
    const settledLink = { companyId: company.a, areaId: area.history, state: "approved", openedByActorType: "user", openedById: users.owner };
    await db.insert(businessDecisionLinks).values([
      { ...settledLink, kind: "budget_request", budgetId: budget.september, month: "2026-09" },
      { ...settledLink, kind: "budget_request", budgetId: budget.october, month: "2026-10" },
      { ...settledLink, kind: "budget_overrun", month: "2026-11", details: { planBudgetId: budget.novemberPlan, planMonth: "2026-11" } },
    ]);

    const created = await openRequest(area.history, "2026-12", 5000);
    const technicalDetails = (await routeOf(created.link.interactionId!)).card?.technicalDetails ?? "";
    expect(technicalDetails).toContain("Bu alanın önceki istekleri:");
    expect(technicalDetails).toContain("- Ekim 2026:");
    expect(technicalDetails).toContain("- Eylül 2026:");
    expect(technicalDetails).not.toContain("- Kasım 2026:");
    const block = await request(financeApp(actors.owner)).get(`${base}/decision-links/${created.link.interactionId}`);
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    const previous = (block.body as BusinessDecisionMoneyBlock).budgetRequest?.previousRequests ?? [];
    expect(previous.map((row) => [row.month, row.toCents])).toEqual([
      ["2026-10", cents(3500)],
      ["2026-09", cents(3000)],
    ]);
  });
});
