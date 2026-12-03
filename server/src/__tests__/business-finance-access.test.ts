import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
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
  issues,
  projects,
} from "@paperclipai/db";
import { LOW_TRUST_REVIEW_PRESET, type BusinessFinanceAccess } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { businessFinanceBudgetRoutes } from "../routes/business-finance-budgets.js";
import { businessFinanceCardRoutes } from "../routes/business-finance-cards.js";
import { businessFinanceLongTermRoutes } from "../routes/business-finance-long-term.js";
import {
  requireAgentRun,
  requireBudgetReader,
  requireBudgetWriter,
  requireDraftWriter,
  requireEnabledFor,
  requireOwner,
  requireWithinReadBoundary,
  type FinanceViewer,
} from "../services/business-finance/access.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): who may see and change the Finans module (doc/business-finance.md §5). The roles are
 * resolved in order (owner, marketing decider, authorized agent, none), a company admin is an owner (owner
 * 2026-12-03) while an instance admin outside the company is not, scoped agent keys are refused, viewers cannot write,
 * and another company's ids answer 403/404.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance access tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: today is 28 Nov, the last complete day (asOfDay) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
// Fork (finance, phase 2): Getiri ships (`BUSINESS_FINANCE_FEATURES.returns`), so owners and deciders get its tab.
// Fork (finance, phase 3): Nakit ships (`BUSINESS_FINANCE_FEATURES.cash`); its tab is the owners' only.
const OWNER_TABS = ["overview", "budget", "returns", "cash", "entries", "sources", "settings"];

describe("finance access helpers (pure)", () => {
  const owner: FinanceViewer = { role: "owner", userId: "u-owner" };
  const decider: FinanceViewer = { role: "marketing_decider", userId: "u-decider" };
  const reader: FinanceViewer = { role: "agent_reader", agentId: randomUUID(), runId: null };
  const otherAgent: FinanceViewer = { role: "none", actorType: "agent" };
  const member: FinanceViewer = { role: "none", actorType: "board" };
  const codeOf = (fn: () => unknown) => {
    try {
      fn();
      return null;
    } catch (error) {
      return { status: (error as { status?: number }).status, code: ((error as { details?: { code?: string } }).details ?? {}).code };
    }
  };

  it("lets each helper through exactly the roles of the §5.1 table", () => {
    expect(codeOf(() => requireOwner(owner))).toBeNull();
    expect(codeOf(() => requireOwner(decider))).toEqual({ status: 403, code: "business_finance_owner_required" });
    expect(codeOf(() => requireOwner(reader))).toEqual({ status: 403, code: "business_finance_agent_forbidden" });
    expect(codeOf(() => requireOwner(otherAgent))).toEqual({ status: 403, code: "business_finance_agent_forbidden" });
    expect(codeOf(() => requireOwner(member))).toEqual({ status: 403, code: "business_finance_owner_required" });

    for (const viewer of [owner, decider, reader]) {
      expect(codeOf(() => requireBudgetReader(viewer))).toBeNull();
      expect(codeOf(() => requireDraftWriter(viewer))).toBeNull();
    }
    for (const viewer of [otherAgent, member]) {
      expect(codeOf(() => requireBudgetReader(viewer))).toEqual({ status: 403, code: "business_finance_forbidden" });
      expect(codeOf(() => requireDraftWriter(viewer))).toEqual({ status: 403, code: "business_finance_forbidden" });
    }
    expect(codeOf(() => requireBudgetWriter(owner))).toBeNull();
    expect(codeOf(() => requireBudgetWriter(decider))).toBeNull();
    expect(codeOf(() => requireBudgetWriter(reader))).toEqual({ status: 403, code: "business_finance_agent_forbidden" });
    expect(codeOf(() => requireBudgetWriter(member))).toEqual({ status: 403, code: "business_finance_forbidden" });
  });

  it("keeps non-owners out while the module is off and asks agents for a run", () => {
    const off = { enabledAt: null };
    const on = { enabledAt: NOW };
    expect(codeOf(() => requireEnabledFor(owner, off))).toBeNull();
    expect(codeOf(() => requireEnabledFor(owner, null))).toBeNull();
    expect(codeOf(() => requireEnabledFor(decider, off))).toEqual({ status: 409, code: "business_finance_disabled" });
    expect(codeOf(() => requireEnabledFor(reader, null))).toEqual({ status: 409, code: "business_finance_disabled" });
    expect(codeOf(() => requireEnabledFor(decider, on))).toBeNull();

    const req = (actor: Actor) => ({ actor }) as never;
    expect(requireAgentRun(req({ type: "agent", agentId: "a1", runId: "r1" }))).toEqual({ agentId: "a1", runId: "r1" });
    expect(codeOf(() => requireAgentRun(req({ type: "agent", agentId: "a1" })))).toEqual({ status: 401, code: "agent_run_required" });
    expect(codeOf(() => requireAgentRun(req({ type: "board", userId: "u" })))).toEqual({ status: 401, code: "agent_run_required" });
  });

  // Review 1b #9: an agent outside the company-wide read boundary is role `none` and is refused even where agents of
  // role `none` may ask (a source's bound device agent).
  it("refuses an agent outside the company-wide read boundary, and only that one", () => {
    const lowTrust: FinanceViewer = { role: "none", actorType: "agent", outsideReadBoundary: true };
    expect(codeOf(() => requireWithinReadBoundary(lowTrust))).toEqual({ status: 403, code: "business_finance_forbidden" });
    expect(codeOf(() => requireBudgetReader(lowTrust))).toEqual({ status: 403, code: "business_finance_forbidden" });
    for (const viewer of [owner, decider, reader, otherAgent, member]) expect(codeOf(() => requireWithinReadBoundary(viewer))).toBeNull();
  });
});

describeEmbeddedPostgres("finance access (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = {
    owner: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    viewer: `u-${randomUUID()}`,
    admin: `u-${randomUUID()}`,
    stranger: `u-${randomUUID()}`,
    ownerB: `u-${randomUUID()}`,
  };
  const agent = { reader: randomUUID(), other: randomUUID(), b: randomUUID() };
  const project = { a: randomUUID() };
  const area = randomUUID();

  const board = (userId: string, list: Array<{ companyId: string; membershipRole: string }>, extra: Actor = {}): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: list.map((entry) => entry.companyId),
    memberships: list.map((entry) => ({ ...entry, status: "active" })),
    isInstanceAdmin: false,
    ...extra,
  });
  const actors = {
    owner: board(users.owner, [{ companyId: company.a, membershipRole: "owner" }]),
    decider: board(users.decider, [{ companyId: company.a, membershipRole: "operator" }]),
    member: board(users.member, [{ companyId: company.a, membershipRole: "operator" }]),
    viewer: board(users.viewer, [{ companyId: company.a, membershipRole: "viewer" }]),
    // An admin of the company (also an instance admin): an owner of Finance since 2026-12-03.
    admin: board(users.admin, [{ companyId: company.a, membershipRole: "admin" }], { isInstanceAdmin: true }),
    // An instance admin who is not a member of the company at all.
    stranger: board(users.stranger, [], { isInstanceAdmin: true }),
    ownerB: board(users.ownerB, [{ companyId: company.b, membershipRole: "owner" }]),
    localBoard: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    reader: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.reader, runId: randomUUID() },
    readerScoped: {
      type: "agent",
      source: "agent_key",
      companyId: company.a,
      agentId: agent.reader,
      keyScope: { kind: "task_bridge", projectId: project.a },
    },
    otherAgent: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.other },
    agentB: { type: "agent", source: "agent_key", companyId: company.b, agentId: agent.b },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }

  async function accessAs(actor: Actor, companyId = company.a): Promise<BusinessFinanceAccess> {
    const res = await request(app(actor)).get(`/api/companies/${companyId}/business-finance/access`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessFinanceAccess;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-access-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `F${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name: `${name} kişi`, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.viewer, status: "active", membershipRole: "viewer" },
      { companyId: company.a, principalType: "user", principalId: users.admin, status: "active", membershipRole: "admin" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agent.reader, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.other, companyId: company.a, name: "Başka ajan", role: "engineer", status: "idle" },
      { id: agent.b, companyId: company.b, name: "Diğer şirketin ajanı", role: "engineer", status: "idle" },
    ]);
    await db.insert(projects).values({ id: project.a, companyId: company.a, name: "Örnek uygulama A" });
    // The marketing room's decider (app_company preset: "pazarlama" decides `marketing`).
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await db.insert(businessFinanceSettings).values({ companyId: company.a, enabledAt: now, enabledByUserId: users.owner, agentReaderIds: [agent.reader] });
    // One source in Hata, and one area that will exceed its budget this month (4.3: 140 $ spent of 100 $ by 27 Nov).
    await db.insert(businessDataSources).values({
      companyId: company.a,
      key: "adapty-ornek-uygulama-a",
      name: "Adapty · Örnek uygulama A",
      mode: "server_pull",
      service: "adapty",
      projectId: project.a,
      connectionStatus: "error",
      statusCode: "auth_rejected",
    });
    await db.insert(businessAreas).values({
      id: area,
      companyId: company.a,
      key: "apple-ads-ornek-uygulama-a",
      name: "Apple Ads · Örnek uygulama A",
      channel: "apple_ads",
      projectId: project.a,
      returnMeasure: "campaign",
      status: "active",
    });
    await db.insert(businessBudgets).values({ companyId: company.a, areaId: area, month: "2026-11", amountCents: "10000.0000000", status: "approved" });
    await db.insert(businessLedgerEntries).values(
      ["21", "22", "23", "24", "25", "26", "27"].map((day) => ({
        companyId: company.a,
        day: `2026-11-${day}`,
        direction: "expense",
        category: "ad_spend",
        entryKind: "manual",
        areaId: area,
        projectId: project.a,
        amountCents: "2000.0000000",
        currency: "USD",
        fxRate: "1",
        usdCents: "2000.0000000",
        dedupeKey: `test:${day}`,
        writerKind: "user",
      })),
    );
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("makes an active owner membership the owner, with every built tab and the counts", async () => {
    const access = await accessAs(actors.owner);
    expect(access.role).toBe("owner");
    expect(access.enabled).toBe(true);
    expect(access.tabs).toEqual(OWNER_TABS);
    expect(access.can).toEqual({
      setBudget: true,
      requestBudget: true,
      draftBudget: true,
      mapCampaigns: true,
      openOverrunCard: true,
      openStopCard: true,
    });
    expect(access.counts).toEqual({ areasOver: 1, sourcesNeedingAttention: 1, openStopCards: 0 });
    expect(access.features.returns).toBe(true);
    // Phase-2 integration (decision 8): the campaign "Para" tab ships with phase 2, so GET /access reports it on.
    // Fork (finance, phase 3): the month close, the cash view and beyond 60 days ship too.
    expect(access.features).toMatchObject({ returns: true, campaignMoney: true, monthClose: true, cash: true, longTerm: true });
  });

  it("treats the implicit local board as the owner", async () => {
    const access = await accessAs(actors.localBoard);
    expect(access.role).toBe("owner");
    expect(access.tabs).toEqual(OWNER_TABS);
  });

  it("finds marketing deciders through the room that decides marketing", async () => {
    const access = await accessAs(actors.decider);
    expect(access.role).toBe("marketing_decider");
    expect(access.tabs).toEqual(["budget", "returns"]);
    expect(access.can).toMatchObject({ setBudget: false, requestBudget: true, draftBudget: true, openOverrunCard: false });
    // Sources are owner-only: a decider's attention count leaves them out.
    expect(access.counts).toEqual({ areasOver: 1, sourcesNeedingAttention: 0, openStopCards: 0 });
    const write = await request(app(actors.decider)).put(`/api/companies/${company.a}/business-finance/settings`).send({});
    expect(write.status).toBe(403);
    expect(write.body.code).toBe("business_finance_owner_required");
  });

  it("lets an agent listed in agent_reader_ids read as an authorized agent, never as an owner", async () => {
    const access = await accessAs(actors.reader);
    expect(access.role).toBe("agent_reader");
    expect(access.tabs).toEqual([]);
    expect(access.counts).toBeNull();
    expect(access.can).toMatchObject({ draftBudget: true, openOverrunCard: true, setBudget: false, requestBudget: false });
    for (const [method, path] of [
      ["get", "settings"],
      ["get", "sources"],
      ["post", "enable"],
    ] as const) {
      const res = await request(app(actors.reader))[method](`/api/companies/${company.a}/business-finance/${path}`).send({});
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code, `${method} ${path}`).toBe("business_finance_agent_forbidden");
    }
  });

  it("refuses the authorized agent's scoped key and every other agent", async () => {
    expect((await accessAs(actors.readerScoped)).role).toBe("none");
    const other = await accessAs(actors.otherAgent);
    expect(other.role).toBe("none");
    expect(other.counts).toBeNull();
    expect(other.tabs).toEqual([]);
    const res = await request(app(actors.otherAgent)).get(`/api/companies/${company.a}/business-finance/settings`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("business_finance_agent_forbidden");
  });

  it("makes a company admin an owner, never an instance admin outside the company", async () => {
    // Owner 2026-12-03 ("Ayarlara adminler erişemiyor … Bu doğru değil"): an admin member manages Finance as an owner.
    const access = await accessAs(actors.admin);
    expect(access.role).toBe("owner");
    expect(access.tabs).toEqual(OWNER_TABS);
    const res = await request(app(actors.admin)).get(`/api/companies/${company.a}/business-finance/settings`);
    expect(res.status).toBe(200);
    // An admin of another company is no owner here.
    const otherAdmin = board(users.admin, [{ companyId: company.b, membershipRole: "admin" }]);
    const refused = await request(app(otherAdmin)).get(`/api/companies/${company.a}/business-finance/settings`);
    expect(refused.status).toBe(403);
    // An instance admin who is not a member does not reach the company at all.
    const stranger = await request(app(actors.stranger)).get(`/api/companies/${company.a}/business-finance/access`);
    expect(stranger.status).toBe(403);
    expect(stranger.headers["cache-control"]).toBe("no-store");
  });

  it("reads other members and viewers as role none and refuses a viewer's writes", async () => {
    expect((await accessAs(actors.member)).role).toBe("none");
    expect((await accessAs(actors.viewer)).role).toBe("none");
    const memberWrite = await request(app(actors.member)).post(`/api/companies/${company.a}/business-finance/disable`).send({});
    expect(memberWrite.status).toBe(403);
    expect(memberWrite.body.code).toBe("business_finance_owner_required");
    for (const [method, path] of [
      ["put", "settings"],
      ["post", "enable"],
      ["post", "sources"],
    ] as const) {
      const res = await request(app(actors.viewer))[method](`/api/companies/${company.a}/business-finance/${path}`).send({});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it("refuses another company's ids and answers 404 for malformed or unknown companies", async () => {
    const ownerOfA = await request(app(actors.owner)).get(`/api/companies/${company.b}/business-finance/access`);
    expect(ownerOfA.status).toBe(403);
    const agentOfB = await request(app(actors.agentB)).get(`/api/companies/${company.a}/business-finance/access`);
    expect(agentOfB.status).toBe(403);
    const writeIntoA = await request(app(actors.ownerB)).post(`/api/companies/${company.a}/business-finance/enable`).send({});
    expect(writeIntoA.status).toBe(403);
    const malformed = await request(app(actors.owner)).get(`/api/companies/not-a-company/business-finance/access`);
    expect(malformed.status).toBe(404);
    expect(malformed.body.code).toBe("not_found");
    const unknown = await request(app(actors.localBoard)).get(`/api/companies/${randomUUID()}/business-finance/settings`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe("not_found");
    // The owner of B reads its own company (module off there: owners keep their tabs to switch it on).
    const own = await accessAs(actors.ownerB, company.b);
    expect(own).toMatchObject({ role: "owner", enabled: false, tabs: OWNER_TABS });
  });

  it("closes the module to everyone but the owner while it is off", async () => {
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      const decider = await accessAs(actors.decider);
      expect(decider).toMatchObject({ role: "marketing_decider", enabled: false, tabs: [], counts: null });
      expect(Object.values(decider.can).every((value) => value === false)).toBe(true);
      const reader = await accessAs(actors.reader);
      expect(reader).toMatchObject({ role: "agent_reader", enabled: false, tabs: [] });
      expect(reader.can.draftBudget).toBe(false);
      const owner = await accessAs(actors.owner);
      expect(owner).toMatchObject({ role: "owner", enabled: false, tabs: OWNER_TABS });
      expect(owner.counts).not.toBeNull();
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });

  // Decision D2 of the phase 1a review: a device source a failed re-check stopped needs the owner.
  it("counts a stopped device source, never a read warning or a first setup", async () => {
    const device = (key: string, values: Partial<typeof businessDataSources.$inferInsert>) => ({
      companyId: company.a,
      key,
      name: `Apple Ads · ${key}`,
      mode: "device_push",
      service: "apple_ads",
      projectId: null,
      ...values,
    });
    const added = await db
      .insert(businessDataSources)
      .values([
        device("apple-ads-durdu-1", { connectionStatus: "setting_up", connectedAt: NOW, statusCode: "scope_too_broad" }),
        device("apple-ads-durdu-2", { connectionStatus: "setting_up", connectedAt: NOW, statusCode: "account_count" }),
        device("apple-ads-kuruluyor", { connectionStatus: "setting_up" }),
        device("apple-ads-uyari", { connectionStatus: "connected", connectedAt: NOW, lastSuccessAt: NOW, statusCode: "read_failed" }),
      ])
      .returning({ id: businessDataSources.id });
    try {
      // The source in Hata from the fixture, plus the two stopped ones.
      expect((await accessAs(actors.owner)).counts).toEqual({ areasOver: 1, sourcesNeedingAttention: 3, openStopCards: 0 });
      expect((await accessAs(actors.decider)).counts?.sourcesNeedingAttention).toBe(0);
    } finally {
      await db.update(businessDataSources).set({ archivedAt: NOW }).where(inArray(businessDataSources.id, added.map((row) => row.id)));
    }
    expect((await accessAs(actors.owner)).counts?.sourcesNeedingAttention).toBe(1);
  });

  // Decision 1 of the phase-1b integration (2026-11-29): GET /access settles ended cards before its counts, as
  // GET /budgets and GET /summary do; a viewer who gets no counts settles nothing.
  it("settles a card that ended unanswered before counting, and only for viewers who get counts", async () => {
    const [host] = await db.insert(issues).values({ companyId: company.a, title: "Durdurma kartı", status: "todo" }).returning({ id: issues.id });
    const [card] = await db
      .insert(issueThreadInteractions)
      .values({ companyId: company.a, issueId: host!.id, kind: "request_confirmation", status: "expired", payload: { version: 1, prompt: "Durdurulsun mu?" } })
      .returning({ id: issueThreadInteractions.id });
    const [link] = await db
      .insert(businessDecisionLinks)
      .values({ companyId: company.a, kind: "campaign_stop", interactionId: card!.id, issueId: host!.id, openedByActorType: "user", openedById: users.owner })
      .returning({ id: businessDecisionLinks.id });
    const linkState = async () =>
      (await db.select({ state: businessDecisionLinks.state }).from(businessDecisionLinks).where(eq(businessDecisionLinks.id, link!.id)))[0]?.state;

    // A member reads role none: no counts, so nothing is settled.
    expect((await accessAs(actors.member)).counts).toBeNull();
    expect(await linkState()).toBe("open");
    // The owner's counts come after the settling: the expired stop card is not open any more.
    expect((await accessAs(actors.owner)).counts).toMatchObject({ openStopCards: 0 });
    expect(await linkState()).toBe("expired");
    const settled = await db
      .select({ actorType: activityLog.actorType, actorId: activityLog.actorId })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, link!.id), eq(activityLog.action, "business_finance.stop_decided")));
    expect(settled).toEqual([{ actorType: "system", actorId: "business-finance-decisions" }]);
  });

  // Review 1b #9: upstream's company-wide read decision keeps low-trust runs out of company-wide data (the fork's
  // `assertWideTaskReader`); Finance budgets are such data, so a low-trust run of a listed agent reads as role `none`,
  // and neither it nor a source's bound device agent opens a card from a low-trust run.
  it("keeps low-trust runs out of finance, the listed agent's and the bound device agent's alike", async () => {
    const runs = { lowReader: randomUUID(), lowDevice: randomUUID(), device: randomUUID() };
    const lowTrust = {
      trustPreset: LOW_TRUST_REVIEW_PRESET,
      authorizationPolicy: { trustBoundary: { mode: LOW_TRUST_REVIEW_PRESET, companyId: company.a, projectIds: [project.a] } },
    };
    await db.insert(heartbeatRuns).values([
      { id: runs.lowReader, companyId: company.a, agentId: agent.reader, status: "running", contextSnapshot: { executionPolicy: lowTrust } },
      { id: runs.lowDevice, companyId: company.a, agentId: agent.other, status: "running", contextSnapshot: { executionPolicy: lowTrust } },
      { id: runs.device, companyId: company.a, agentId: agent.other, status: "running", contextSnapshot: {} },
    ]);
    // The unlisted agent is the bound device agent of product A's Apple Ads source.
    const [device] = await db
      .insert(businessDataSources)
      .values({
        companyId: company.a,
        key: "apple-ads-cihaz-a",
        name: "Apple Ads · Örnek uygulama A",
        mode: "device_push",
        service: "apple_ads",
        projectId: project.a,
        connectionStatus: "not_connected",
        deviceAgentId: agent.other,
      })
      .returning({ id: businessDataSources.id });
    const runActor = (agentId: string, runId: string): Actor => ({ type: "agent", source: "agent_jwt", companyId: company.a, agentId, runId });
    const financeApp = (actor: Actor) => {
      const testApp = express();
      testApp.use(express.json());
      testApp.use((req, _res, next) => {
        (req as any).actor = actor;
        next();
      });
      testApp.use("/api", businessFinanceAreaRoutes(db, { now: () => NOW }));
      testApp.use("/api", businessFinanceBudgetRoutes(db, { now: () => NOW }));
      testApp.use("/api", businessFinanceCardRoutes(db, { now: () => NOW }));
      testApp.use("/api", businessFinanceLongTermRoutes(db, { now: () => NOW }));
      testApp.use(errorHandler);
      return testApp;
    };
    const base = `/api/companies/${company.a}/business-finance`;
    try {
      const lowReader = runActor(agent.reader, runs.lowReader);
      const access = await accessAs(lowReader);
      expect(access).toMatchObject({ role: "none", tabs: [], counts: null });
      expect(access.can).toMatchObject({ draftBudget: false, openOverrunCard: false });
      const refused: Array<[string, PromiseLike<{ status: number; body: { code?: string } }>]> = [
        ["GET /budgets", request(financeApp(lowReader)).get(`${base}/budgets`)],
        ["GET /areas", request(financeApp(lowReader)).get(`${base}/areas`)],
        // Phase 3 (build3 open issue): 60 günden sonrası reads through the same boundary as Getiri.
        ["GET /returns/long-term", request(financeApp(lowReader)).get(`${base}/returns/long-term`)],
        ["PUT /budget-drafts", request(financeApp(lowReader)).put(`${base}/budget-drafts`).send({ areaId: area, month: "2026-12", amountCents: "10000" })],
        ["POST /budget-overruns", request(financeApp(lowReader)).post(`${base}/budget-overruns`).send({ areaId: area, month: "2026-11" })],
        ["POST /connection-requests", request(financeApp(lowReader)).post(`${base}/connection-requests`).send({ service: "adapty", projectId: project.a })],
        // The bound device agent: refused before the card code would let it through as the source's own agent.
        ["device POST /connection-requests", request(financeApp(runActor(agent.other, runs.lowDevice))).post(`${base}/connection-requests`).send({ service: "apple_ads", projectId: project.a })],
      ];
      for (const [label, pending] of refused) {
        const res = await pending;
        expect([res.status, res.body.code], label).toEqual([403, "business_finance_forbidden"]);
      }
      // The boundary refused them, not the listing or the binding: in standard runs both go through.
      expect((await accessAs(actors.reader)).role).toBe("agent_reader");
      const budgets = await request(financeApp(actors.reader)).get(`${base}/budgets`);
      expect(budgets.status, JSON.stringify(budgets.body)).toBe(200);
      const longTerm = await request(financeApp(actors.reader)).get(`${base}/returns/long-term`);
      expect(longTerm.status, JSON.stringify(longTerm.body)).toBe(200);
      const ask = await request(financeApp(runActor(agent.other, runs.device)))
        .post(`${base}/connection-requests`)
        .send({ service: "apple_ads", projectId: project.a });
      expect(ask.status, JSON.stringify(ask.body)).toBe(201);
    } finally {
      await db.update(businessDataSources).set({ archivedAt: NOW }).where(eq(businessDataSources.id, device!.id));
    }
  });
});
