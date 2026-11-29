import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authUsers,
  businessAreas,
  businessBudgets,
  businessDecisionLinks,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  issueTreeHolds,
  issues,
  projects,
} from "@paperclipai/db";
import { normalizeCents, usdToCents, type BusinessBudgetRequestCreated } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { issueTreeControlRoutes } from "../routes/issue-tree-control.js";
import { financeError } from "../services/business-finance/access.js";
import {
  businessFinanceMoneyResponses,
  isBusinessMoneyKey,
  normalizeBusinessMoneyFields,
} from "../services/business-finance/response-money.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): two phase-1b follow-ups built in phase 2 (2026-11-29).
 *   - Money at the response edge: every money field (`cents`, `…Cents`, `…CentsPerDay`) of a finance response is the
 *     canonical cents string of the shared normalizer (`normalizeCents`, doc §3.1), also for amounts an older build
 *     stored in jsonb; a budget response and a budget request response are checked whole.
 *   - Decision A(2) completed: a subtree cancel (`POST /issues/:id/tree-holds`, mode `cancel`) whose tree holds an open
 *     finance card's host task is the owners' (403 `business_finance_card_owner_required` for anyone else, before the
 *     hold); other trees and other modes are untouched.
 * Synthetic companies, products, people and figures only.
 */

type Actor = Record<string, unknown>;

const CANONICAL_CENTS = /^-?\d+\.\d{7}$/;

/** Every money field of a JSON body, with its path. */
function moneyFields(value: unknown, path = "$"): Array<[string, unknown]> {
  if (Array.isArray(value)) return value.flatMap((item, index) => moneyFields(item, `${path}[${index}]`));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, field]) =>
    isBusinessMoneyKey(key) && (typeof field === "string" || typeof field === "number") ? [[`${path}.${key}`, field] as [string, unknown]] : moneyFields(field, `${path}.${key}`),
  );
}
function expectCanonicalMoney(body: unknown, label: string): number {
  const fields = moneyFields(body);
  for (const [path, value] of fields) {
    expect(typeof value, `${label} ${path}`).toBe("string");
    expect(value, `${label} ${path}`).toMatch(CANONICAL_CENTS);
    expect(normalizeCents(value as string), `${label} ${path}`).toBe(value);
  }
  return fields.length;
}

describe("finance money fields at the response edge (pure)", () => {
  it("normalizes every money field, at any depth, and leaves everything else as it is", () => {
    const when = new Date("2026-11-28T09:00:00.000Z");
    const body = {
      amountCents: "300000",
      paceCentsPerDay: "10733.33333333333",
      planCents: null,
      spentCents: "-0.5",
      cents: " 12 ",
      lines: [{ label: "Örnek", cents: "0" }, { label: "Sayı", cents: 5 }],
      nested: { deeper: [{ monthSpendCents: "4500.00000000000000", ratio60: "1.2000" }] },
      ratio: "1.2923",
      spentPercent: "43",
      fxRate: "1.084200000000",
      usdPerUnit: "0.029",
      count: 12,
      unreadableCents: "yaklaşık 4.500",
      hugeCents: "9".repeat(40),
      when,
    };
    const normalized = normalizeBusinessMoneyFields(body);
    expect(normalized).toEqual({
      amountCents: "300000.0000000",
      paceCentsPerDay: "10733.3333333",
      planCents: null,
      spentCents: "-0.5000000",
      cents: "12.0000000",
      lines: [{ label: "Örnek", cents: "0.0000000" }, { label: "Sayı", cents: 5 }],
      nested: { deeper: [{ monthSpendCents: "4500.0000000", ratio60: "1.2000" }] },
      ratio: "1.2923",
      spentPercent: "43",
      fxRate: "1.084200000000",
      usdPerUnit: "0.029",
      count: 12,
      unreadableCents: "yaklaşık 4.500",
      hugeCents: "9".repeat(40),
      when,
    });
    // A copy: the body handed in is not changed; a canonical value comes out unchanged.
    expect(body.amountCents).toBe("300000");
    expect(normalizeBusinessMoneyFields({ usdCents: "2611000.0000000" })).toEqual({ usdCents: "2611000.0000000" });
    expect(normalizeBusinessMoneyFields([{ totalCents: "1" }, "plain", 3])).toEqual([{ totalCents: "1.0000000" }, "plain", 3]);
    for (const key of ["cents", "amountCents", "revenue60Cents", "paceCentsPerDay", "baselinePerDayCents"]) expect(isBusinessMoneyKey(key), key).toBe(true);
    for (const key of ["percent", "centsLabel", "spentPercent", "ratio", "fxRate", "usdPerUnit", "Cent"]) expect(isBusinessMoneyKey(key), key).toBe(false);
  });

  it("wraps res.json once per response, refusals included", async () => {
    const app = express();
    // Installed twice (a router-level install and the main router's, as in app.ts): normalized once, never twice.
    app.use(businessFinanceMoneyResponses);
    app.use(businessFinanceMoneyResponses);
    app.get("/ok", (_req, res) => {
      res.json({ amountCents: "300000", rows: [{ cents: "0" }], ratio: "1.0000" });
    });
    app.get("/refused", () => {
      throw financeError("budget_request_open", "Açık istek var", { amountCents: "45000" });
    });
    app.use(errorHandler);
    const ok = await request(app).get("/ok");
    expect(ok.body).toEqual({ amountCents: "300000.0000000", rows: [{ cents: "0.0000000" }], ratio: "1.0000" });
    const refused = await request(app).get("/refused");
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "budget_request_open", details: { code: "budget_request_open", amountCents: "45000.0000000" } });
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance follow-up tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today 28 Nov, the current month November.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const usd = (amount: number) => usdToCents(amount);

describeEmbeddedPostgres("finance follow-ups: money at the response edge, the subtree cancel guard (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}` };
  const project = { a: randomUUID() };
  const area = { a: randomUUID(), b: randomUUID() };
  const task = { parent: randomUUID(), plain: randomUUID() };
  const budget = { december: randomUUID() };
  const created: { request?: BusinessBudgetRequestCreated } = {};

  const board = (userId: string, membershipRole: string): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company.a],
    memberships: [{ companyId: company.a, membershipRole, status: "active" }],
    isInstanceAdmin: false,
  });
  const actors = { owner: board(users.owner, "owner"), member: board(users.member, "operator") };

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    // app.ts order: the main finance router (which installs the money edge on both roots) before the others.
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
    testApp.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
    testApp.use("/api", issueTreeControlRoutes(db));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = `/api/companies/${company.a}/business-finance`;
  const cancelTree = (actor: Actor, rootId: string) =>
    request(app(actor)).post(`/api/issues/${rootId}/tree-holds`).send({ mode: "cancel", reason: "Ağacı iptal et" });
  const issueOf = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0]!;
  const holdsOf = async (rootId: string) => db.select({ id: issueTreeHolds.id }).from(issueTreeHolds).where(eq(issueTreeHolds.rootIssueId, rootId));

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-followups-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values({ id: company.a, name: "Örnek şirket", issuePrefix: `G${company.a.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(authUsers).values([
      { id: users.owner, name: "Sahip", email: "owner@example.test", createdAt: NOW, updatedAt: NOW },
      { id: users.member, name: "Üye", email: "member@example.test", createdAt: NOW, updatedAt: NOW },
    ]);
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(projects).values({ id: project.a, companyId: company.a, name: "Örnek uygulama A" });
    await db.insert(businessFinanceSettings).values({ companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner });
    await db.insert(businessAreas).values([
      { id: area.a, companyId: company.a, key: "apple-ads-a", name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: project.a, returnMeasure: "campaign", status: "active" },
      { id: area.b, companyId: company.a, key: "kreatif", name: "Kreatif üretim", channel: "creative", projectId: null, returnMeasure: "not_measured", status: "active" },
    ]);
    // December's approved budget, as an older build stored it: its jsonb amounts are not in the canonical form.
    await db.insert(businessBudgets).values({
      id: budget.december,
      companyId: company.a,
      areaId: area.b,
      month: "2026-12",
      amountCents: usd(800),
      status: "approved",
      decidedByUserId: users.owner,
      decidedAt: NOW,
      evidence: {
        campaignIds: [],
        campaigns: [{ id: randomUUID(), name: "Örnek kampanya", monthSpendCents: "4500", ratio60: "1.2000", verdict: "early", brandSearch: false }],
        monthStatus: { planCents: "0", spentCents: "120000", forecastCents: "130000.5", fillDay: null },
      },
      expectedEffect: { increaseCents: "150000", revenue60Cents: "260000", ratioUsed: "1.7100", basis: [] },
    });
    await db.insert(issues).values([
      { id: task.parent, companyId: company.a, title: "Örnek üst görev", status: "todo" },
      { id: task.plain, companyId: company.a, title: "Örnek sıradan görev", status: "todo" },
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("sends a budget response with every money field in the canonical form, stored jsonb amounts included", async () => {
    // The same amount again changes nothing: the answer is the stored budget, read through the money edge.
    const res = await request(app(actors.owner)).put(`${base}/budgets/areas/${area.b}/months/2026-12`).send({ amountCents: "80000" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toMatchObject({
      id: budget.december,
      amountCents: "80000.0000000",
      evidence: {
        campaigns: [{ monthSpendCents: "4500.0000000", ratio60: "1.2000" }],
        monthStatus: { planCents: "0.0000000", spentCents: "120000.0000000", forecastCents: "130000.5000000", fillDay: null },
      },
      expectedEffect: { increaseCents: "150000.0000000", revenue60Cents: "260000.0000000", ratioUsed: "1.7100" },
    });
    expect(expectCanonicalMoney(res.body, "budget")).toBe(7);
    // The budgets view of December's month too.
    const view = await request(app(actors.owner)).get(`${base}/budgets?month=2026-12`);
    expect(view.status, JSON.stringify(view.body)).toBe(200);
    expect(expectCanonicalMoney(view.body, "budgets view")).toBeGreaterThan(5);
  });

  it("sends a budget request response with every money field in the canonical form", async () => {
    const res = await request(app(actors.owner))
      .post(`${base}/budget-requests`)
      .send({ areaId: area.a, month: "2026-12", amountCents: "60000", reason: "Kârlı kampanyalar tavana takılıyor." });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.body as BusinessBudgetRequestCreated;
    expect(body.budget).toMatchObject({ amountCents: "60000.0000000", status: "requested" });
    expect(expectCanonicalMoney(body, "request")).toBeGreaterThanOrEqual(4);
    created.request = body;
  });

  it("keeps a subtree cancel that would close an open card's host task for owners", async () => {
    const hostId = created.request!.issue.id;
    const linkId = created.request!.link.id;
    // The host task as the root, and as a child of another task.
    const asRoot = await cancelTree(actors.member, hostId);
    expect([asRoot.status, asRoot.body.code], JSON.stringify(asRoot.body)).toEqual([403, "business_finance_card_owner_required"]);
    expect(asRoot.body.details).toEqual({ code: "business_finance_card_owner_required", params: { linkId, kind: "budget_request", issueId: hostId } });
    await db.update(issues).set({ parentId: task.parent }).where(eq(issues.id, hostId));
    const asChild = await cancelTree(actors.member, task.parent);
    expect([asChild.status, asChild.body.code], JSON.stringify(asChild.body)).toEqual([403, "business_finance_card_owner_required"]);
    // Refused before the hold: nothing is held, cancelled or settled.
    expect(await holdsOf(hostId)).toEqual([]);
    expect(await holdsOf(task.parent)).toEqual([]);
    expect(await issueOf(hostId)).toMatchObject({ status: "todo" });
    expect(await issueOf(task.parent)).toMatchObject({ status: "todo" });
    expect((await db.select().from(businessDecisionLinks).where(eq(businessDecisionLinks.id, linkId)))[0]).toMatchObject({ state: "open" });

    // A tree without an open card is anyone's to cancel (one read, nothing found).
    const plain = await cancelTree(actors.member, task.plain);
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    expect(await issueOf(task.plain)).toMatchObject({ status: "cancelled" });

    // The owner may: the hold is created and the tree, the host task included, is cancelled.
    const owner = await cancelTree(actors.owner, task.parent);
    expect(owner.status, JSON.stringify(owner.body)).toBe(201);
    expect(await issueOf(hostId)).toMatchObject({ status: "cancelled" });
    expect(await issueOf(task.parent)).toMatchObject({ status: "cancelled" });
    expect((await holdsOf(task.parent)).length).toBe(1);
    // The card ended without an answer: the next finance read settles it, and its budget goes back to a draft (§10.6).
    const settled = await request(app(actors.owner)).get(`${base}/budgets?month=2026-12`);
    expect(settled.status, JSON.stringify(settled.body)).toBe(200);
    const [link] = await db
      .select({ state: businessDecisionLinks.state })
      .from(businessDecisionLinks)
      .where(and(eq(businessDecisionLinks.companyId, company.a), eq(businessDecisionLinks.id, linkId)));
    // Closing the task expired its card (`issue_closed`); either ending sends the request back to a draft.
    expect(["expired", "cancelled"]).toContain(link?.state);
    expect((await db.select({ status: businessBudgets.status }).from(businessBudgets).where(eq(businessBudgets.id, created.request!.budget.id)))[0]).toEqual({ status: "draft" });
  });
});
