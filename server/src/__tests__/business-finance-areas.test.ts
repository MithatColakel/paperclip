import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companyMemberships,
  createDb,
  departments,
  projects,
} from "@paperclipai/db";
import type { BusinessArea, BusinessAreasResponse, BusinessAreaTemplateResult } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceAreaRoutes } from "../routes/business-finance-areas.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): marketing areas (doc/business-finance.md §6.3.1, §5.2, §12.1). Owners, marketing deciders and
 * authorized agents read them (non-owners only while the module is on); only owners write. The template adds the default
 * areas once; keys never change and are never reused after an archive; links must be the company's; a channel must fit
 * the area's rows and campaigns; archive waits for open budget cards; only an unused draft is deleted; activity rows
 * carry ids, keys and field names only.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance area tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul: the current finance month is November 2026.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const TEMPLATE_KEYS = [
  "apple-ads-ornek-uygulama-a",
  "apple-ads-ornek-uygulama-b",
  "kreatif-uretim",
  "magaza-sayfasi-calismasi",
  "icerik-ve-influencer",
];

describeEmbeddedPostgres("finance areas (routes + postgres)", () => {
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
  const project = {
    a1: randomUUID(),
    a2: randomUUID(),
    archived: randomUUID(),
    personal: randomUUID(),
    secret: randomUUID(),
    // Added by the re-apply test.
    c: randomUUID(),
    b: randomUUID(),
  };
  const room = { marketing: "", b: "", archived: randomUUID() };
  const sourceId = randomUUID();
  const areaOfB = randomUUID();
  const ids: Record<string, string> = {};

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
    admin: board(users.admin, [{ companyId: company.a, membershipRole: "admin" }], { isInstanceAdmin: true }),
    stranger: board(users.stranger, [], { isInstanceAdmin: true }),
    ownerB: board(users.ownerB, [{ companyId: company.b, membershipRole: "owner" }]),
    localBoard: { type: "board", source: "local_implicit", userId: "local-board", isInstanceAdmin: true },
    reader: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.reader, runId: randomUUID() },
    readerScoped: {
      type: "agent",
      source: "agent_key",
      companyId: company.a,
      agentId: agent.reader,
      keyScope: { kind: "task_bridge", projectId: project.a1 },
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
    testApp.use("/api", businessFinanceAreaRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance/areas`;
  const list = (actor: Actor, query = "") => request(app(actor)).get(`${base()}${query}`);
  const create = (actor: Actor, body: unknown) => request(app(actor)).post(base()).send(body as object);
  const patch = (actor: Actor, areaId: string, body: unknown) => request(app(actor)).patch(`${base()}/${areaId}`).send(body as object);
  const archive = (actor: Actor, areaId: string, body: unknown = {}) =>
    request(app(actor)).post(`${base()}/${areaId}/archive`).send(body as object);
  const remove = (actor: Actor, areaId: string) => request(app(actor)).delete(`${base()}/${areaId}`);
  const applyTemplate = (actor: Actor, body: unknown = { template: "app_company" }) =>
    request(app(actor)).post(`${base()}/apply-template`).send(body as object);

  async function areaActivity(companyId = company.a) {
    return db
      .select({
        action: activityLog.action,
        actorId: activityLog.actorId,
        entityType: activityLog.entityType,
        entityId: activityLog.entityId,
        details: activityLog.details,
      })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), like(activityLog.action, "business_finance.area%")));
  }
  async function activityOf(action: string) {
    return (await areaActivity()).filter((row) => row.action === action);
  }
  async function areaCount(companyId = company.a) {
    return (await db.select({ id: businessAreas.id }).from(businessAreas).where(eq(businessAreas.companyId, companyId))).length;
  }
  let dedupe = 0;
  function ledgerRow(areaId: string, category: string, extra: Partial<typeof businessLedgerEntries.$inferInsert> = {}) {
    dedupe += 1;
    return {
      companyId: company.a,
      day: "2026-11-20",
      direction: "expense",
      category,
      entryKind: "manual",
      areaId,
      projectId: null,
      amountCents: "1500.0000000",
      currency: "USD",
      fxRate: "1",
      usdCents: "1500.0000000",
      dedupeKey: `test:${dedupe}`,
      writerKind: "user",
      ...extra,
    } satisfies typeof businessLedgerEntries.$inferInsert;
  }
  function campaign(areaId: string, externalId: string) {
    return {
      companyId: company.a,
      sourceId,
      kind: "ad_campaign",
      externalId,
      name: "Körfez ülkeleri",
      channel: "apple_ads",
      projectId: project.a1,
      areaId,
      firstSeenDay: "2026-11-01",
      lastSeenDay: "2026-11-27",
    } satisfies typeof businessCampaigns.$inferInsert;
  }
  const who = (actor: Actor) => String(actor.userId ?? actor.agentId);
  function expectCode(res: request.Response, status: number, code: string | undefined, label = "") {
    expect(res.status, `${label} ${JSON.stringify(res.body)}`).toBe(status);
    expect(res.headers["cache-control"], label).toBe("no-store");
    if (code) expect(res.body.code, label).toBe(code);
    else if (status === 400) expect(res.body.error, label).toBe("Validation error");
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-areas-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    const prefix = (id: string) => `A${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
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
    await db.insert(projects).values([
      { id: project.a1, companyId: company.a, name: "Örnek uygulama A" },
      { id: project.a2, companyId: company.a, name: "Örnek uygulama B" },
      { id: project.archived, companyId: company.a, name: "Eski uygulama", archivedAt: now },
      // A personal parking project and a confidential one: no product of the template.
      {
        id: project.personal,
        companyId: company.a,
        name: "My private tasks",
        visibility: "private",
        personalOwnerUserId: users.owner,
        privacyOwnerUserId: users.owner,
      },
      { id: project.secret, companyId: company.a, name: "Gizli uygulama", visibility: "private", privacyOwnerUserId: users.owner },
      { id: project.b, companyId: company.b, name: "Başka uygulama" },
    ]);
    // The marketing room's decider (app_company preset: "pazarlama" decides `marketing`); company B has rooms too.
    await departmentService(db).applyPreset(company.a, {
      preset: "app_company",
      people: [{ roomKey: "pazarlama", userId: users.decider, role: "decider" }],
      leads: [],
    });
    await departmentService(db).applyPreset(company.b, { preset: "app_company", people: [], leads: [] });
    const roomOf = async (companyId: string, key: string) =>
      (await db.select({ id: departments.id }).from(departments).where(and(eq(departments.companyId, companyId), eq(departments.key, key))))[0]!.id;
    room.marketing = await roomOf(company.a, "pazarlama");
    room.b = await roomOf(company.b, "pazarlama");
    await db.insert(departments).values({ id: room.archived, companyId: company.a, key: "eski-oda", name: "Eski oda", archivedAt: now });
    await db.insert(businessFinanceSettings).values({
      companyId: company.a,
      enabledAt: now,
      enabledByUserId: users.owner,
      agentReaderIds: [agent.reader],
    });
    await db.insert(businessDataSources).values({
      id: sourceId,
      companyId: company.a,
      key: "apple-ads-ornek-uygulama-a",
      name: "Apple Ads · Örnek uygulama A",
      mode: "device_push",
      service: "apple_ads",
      projectId: project.a1,
      connectionStatus: "connected",
      connectedAt: now,
    });
    await db.insert(businessAreas).values({
      id: areaOfB,
      companyId: company.b,
      key: "apple-ads-baska-uygulama",
      name: "Apple Ads · Başka uygulama",
      channel: "apple_ads",
      projectId: project.b,
      returnMeasure: "campaign",
    });
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("lets owners, marketing deciders and authorized agents read the areas, and nobody else", async () => {
    for (const actor of [actors.owner, actors.localBoard, actors.decider, actors.reader] as Actor[]) {
      const res = await list(actor);
      expectCode(res, 200, undefined, who(actor));
      expect(res.body).toEqual({ areas: [] });
    }
    for (const actor of [actors.member, actors.viewer, actors.admin, actors.otherAgent, actors.readerScoped] as Actor[]) {
      expectCode(await list(actor), 403, "business_finance_forbidden", who(actor));
    }
    // Another company's owner and agent, and an instance admin who is no member, never reach the company.
    for (const actor of [actors.ownerB, actors.agentB, actors.stranger] as Actor[]) {
      expectCode(await list(actor), 403, undefined, who(actor));
    }
    expectCode(await request(app(actors.owner)).get("/api/companies/not-a-company/business-finance/areas"), 404, "not_found");
    expectCode(await request(app(actors.localBoard)).get(base(randomUUID())), 404, "not_found");
    expectCode(await list(actors.owner, "?includeArchived=yes"), 400, "invalid_query");
    expectCode(await list(actors.owner, "?includeArchived="), 200, undefined);
  });

  it("applies the app_company template once, as drafts, for the live open products", async () => {
    const res = await applyTemplate(actors.owner);
    expectCode(res, 200, undefined);
    const body = res.body as BusinessAreaTemplateResult;
    expect(body.skipped).toEqual([]);
    expect(body.created.map((area) => [area.key, area.name, area.channel, area.projectId, area.returnMeasure, area.sortOrder])).toEqual([
      ["apple-ads-ornek-uygulama-a", "Apple Ads · Örnek uygulama A", "apple_ads", project.a1, "campaign", 0],
      ["apple-ads-ornek-uygulama-b", "Apple Ads · Örnek uygulama B", "apple_ads", project.a2, "campaign", 1],
      ["kreatif-uretim", "Kreatif üretim", "creative", null, "not_measured", 2],
      ["magaza-sayfasi-calismasi", "Mağaza sayfası çalışması", "store_page", null, "total_method", 3],
      ["icerik-ve-influencer", "İçerik ve influencer", "content", null, "total_method", 4],
    ]);
    for (const area of body.created) {
      expect(area).toMatchObject({ status: "draft", departmentId: null, returnTargetRatio: null, archivedAt: null, currentPlan: null });
    }
    expect(body.created.map((area) => area.projectName)).toEqual(["Örnek uygulama A", "Örnek uygulama B", null, null, null]);
    [ids.appleA, ids.appleB, ids.creative, ids.storePage, ids.content] = body.created.map((area) => area.id);
    expect(await activityOf("business_finance.areas_template_applied")).toEqual([
      { action: "business_finance.areas_template_applied", actorId: users.owner, entityType: "business_area", entityId: company.a, details: { created: 5 } },
    ]);

    // Applying it again creates nothing and writes nothing.
    const again = await applyTemplate(actors.owner);
    expectCode(again, 200, undefined);
    expect(again.body).toEqual({ created: [], skipped: TEMPLATE_KEYS });
    expect(await activityOf("business_finance.areas_template_applied")).toHaveLength(1);

    // Every reader sees them in the template's order.
    for (const actor of [actors.owner, actors.decider, actors.reader]) {
      const read = await list(actor);
      expectCode(read, 200, undefined);
      expect((read.body as BusinessAreasResponse).areas.map((area) => area.key)).toEqual(TEMPLATE_KEYS);
    }

    // Owner only, strict body; the role answers before the body.
    expectCode(await applyTemplate(actors.decider, {}), 403, "business_finance_owner_required");
    expectCode(await applyTemplate(actors.reader, {}), 403, "business_finance_agent_forbidden");
    expectCode(await applyTemplate(actors.viewer), 403, undefined, "viewer");
    expectCode(await request(app(actors.ownerB)).post(`${base()}/apply-template`).send({ template: "app_company" }), 403, undefined, "owner of B");
    for (const bad of [{}, { template: "game_company" }, { template: "app_company", extra: true }]) {
      expectCode(await applyTemplate(actors.owner, bad), 400, undefined, JSON.stringify(bad));
    }
    expect(await areaCount()).toBe(5);
  });

  it("adds a draft area with its defaults, a cleaned name and the first free key", async () => {
    const meta = await create(actors.owner, { name: "Meta · Örnek uygulama A", channel: "meta", projectId: project.a1 });
    expectCode(meta, 201, undefined);
    expect(meta.body).toEqual({
      id: expect.any(String),
      key: "meta-ornek-uygulama-a",
      name: "Meta · Örnek uygulama A",
      channel: "meta",
      projectId: project.a1,
      projectName: "Örnek uygulama A",
      departmentId: null,
      returnMeasure: "campaign",
      returnTargetRatio: null,
      status: "draft",
      sortOrder: 5,
      archivedAt: null,
      currentPlan: null,
    } satisfies BusinessArea);
    ids.meta = meta.body.id;

    // A name whose slug is a key already gets the next free key; a typed name is kept on one line. (Product A: the
    // template's shared creative area holds the creative channel without a product, decision 5.)
    const creative = await create(actors.owner, { name: " Kreatif\nüretim ", channel: "creative", projectId: project.a1 });
    expectCode(creative, 201, undefined);
    expect(creative.body).toMatchObject({ key: "kreatif-uretim-2", name: "Kreatif üretim", returnMeasure: "not_measured", sortOrder: 6 });
    ids.creative2 = creative.body.id;

    // A typed key, a room, an own target, a measure and an order (the implicit local board is an owner too).
    const typed = await create(actors.localBoard, {
      name: "TikTok · Örnek uygulama B",
      channel: "tiktok",
      projectId: project.a2,
      key: "tiktok-b",
      departmentId: room.marketing,
      returnMeasure: "total_method",
      returnTargetRatio: "1.2",
      sortOrder: 50,
    });
    expectCode(typed, 201, undefined);
    expect(typed.body).toMatchObject({
      key: "tiktok-b",
      departmentId: room.marketing,
      returnMeasure: "total_method",
      returnTargetRatio: "1.2000",
      sortOrder: 50,
      status: "draft",
    });
    ids.tiktok = typed.body.id;

    const rows = await activityOf("business_finance.area_created");
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.entityId === ids.meta)).toEqual({
      action: "business_finance.area_created",
      actorId: users.owner,
      entityType: "business_area",
      entityId: ids.meta,
      details: { areaId: ids.meta, key: "meta-ornek-uygulama-a", channel: "meta", projectId: project.a1 },
    });
    expect(rows.find((row) => row.entityId === ids.tiktok)?.actorId).toBe("local-board");
  });

  it("answers the create codes in order and writes nothing for a refused request", async () => {
    const before = await areaCount();
    const cases: Array<[Record<string, unknown>, number, string | undefined]> = [
      [{ name: "X", channel: "meta", projectId: null, key: "tiktok-b" }, 409, "area_key_taken"],
      [{ name: "X", channel: "meta", projectId: randomUUID() }, 404, "not_found"],
      [{ name: "X", channel: "meta", projectId: project.b }, 422, "link_not_in_company"],
      [{ name: "X", channel: "meta", projectId: null, departmentId: randomUUID() }, 404, "not_found"],
      [{ name: "X", channel: "meta", projectId: null, departmentId: room.b }, 422, "link_not_in_company"],
      [{ name: "X", channel: "meta", projectId: null, departmentId: room.archived }, 404, "not_found"],
      // Rows before conflicts before links (§5.3): an unknown room answers 404 even with a taken key.
      [{ name: "X", channel: "meta", projectId: null, key: "tiktok-b", departmentId: randomUUID() }, 404, "not_found"],
      [{ name: "X", channel: "meta", projectId: project.b, key: "tiktok-b" }, 409, "area_key_taken"],
      // Decision 5: the template's live creative area holds the creative channel without a product; a taken key answers
      // first, and the pair's 409 comes before a link's 422.
      [{ name: "X", channel: "creative", projectId: null }, 409, "area_channel_product_taken"],
      [{ name: "X", channel: "creative", projectId: null, key: "tiktok-b" }, 409, "area_key_taken"],
      [{ name: "X", channel: "creative", projectId: null, departmentId: room.b }, 409, "area_channel_product_taken"],
      // Only invisible characters: nothing is left after cleaning.
      [{ name: "​‮", channel: "meta", projectId: null }, 400, undefined],
      [{ name: "X", channel: "radio", projectId: null }, 400, undefined],
      [{ name: "x".repeat(81), channel: "meta", projectId: null }, 400, undefined],
      [{ name: "X", channel: "meta", projectId: null, key: "Büyük harf" }, 400, undefined],
      [{ name: "X", channel: "meta" }, 400, undefined],
      [{ name: "X", channel: "meta", projectId: null, status: "active" }, 400, undefined],
      [{ name: "X", channel: "meta", projectId: null, returnTargetRatio: "0" }, 400, undefined],
    ];
    for (const [body, status, code] of cases) {
      expectCode(await create(actors.owner, body), status, code, JSON.stringify(body));
    }
    const taken = await create(actors.owner, { name: "X", channel: "meta", projectId: null, key: "tiktok-b" });
    expect(taken.body.details).toMatchObject({ code: "area_key_taken", field: "key" });
    const foreign = await create(actors.owner, { name: "X", channel: "meta", projectId: null, departmentId: room.b });
    expect(foreign.body.details).toMatchObject({ code: "link_not_in_company", field: "departmentId" });
    const twin = await create(actors.owner, { name: "X", channel: "creative", projectId: null });
    expect(twin.body.details).toMatchObject({ code: "area_channel_product_taken", areaId: ids.creative });

    // Only owners write, and the role answers before the body.
    for (const [actor, code] of [
      [actors.decider, "business_finance_owner_required"],
      [actors.member, "business_finance_owner_required"],
      [actors.admin, "business_finance_owner_required"],
      [actors.reader, "business_finance_agent_forbidden"],
      [actors.otherAgent, "business_finance_agent_forbidden"],
    ] as const) {
      expectCode(await create(actor, {}), 403, code, code);
    }
    for (const actor of [actors.viewer, actors.ownerB, actors.agentB]) {
      expectCode(await create(actor, { name: "X", channel: "meta", projectId: null }), 403, undefined);
    }
    expect(await areaCount()).toBe(before);
    expect(await activityOf("business_finance.area_created")).toHaveLength(3);
  });

  it("changes an area but never its key, and names the changed fields only", async () => {
    const updated = () => activityOf("business_finance.area_updated");
    // Phase 2 (2026-11-29): Meta's spend joins an area of its exact product, so a Meta area cannot become shared by
    // both products ("İki ürün"); the refusal comes after the other checks and changes nothing.
    const shared = await patch(actors.owner, ids.meta, { name: "Meta · deneme", projectId: null });
    expectCode(shared, 422, "area_product_required");
    expect(shared.body.details).toEqual({ code: "area_product_required", field: "projectId" });
    expect(await updated()).toHaveLength(0);

    const res = await patch(actors.owner, ids.meta, {
      name: "Meta · deneme",
      projectId: project.a1,
      departmentId: room.marketing,
      returnTargetRatio: "1.25",
      sortOrder: 7,
    });
    expectCode(res, 200, undefined);
    expect(res.body).toMatchObject({
      id: ids.meta,
      key: "meta-ornek-uygulama-a",
      name: "Meta · deneme",
      projectId: project.a1,
      projectName: "Örnek uygulama A",
      departmentId: room.marketing,
      returnTargetRatio: "1.2500",
      sortOrder: 7,
      status: "draft",
    });
    expect((await updated()).at(-1)).toEqual({
      action: "business_finance.area_updated",
      actorId: users.owner,
      entityType: "business_area",
      entityId: ids.meta,
      details: { areaId: ids.meta, changed: ["name", "departmentId", "returnTargetRatio", "sortOrder"] },
    });

    // The same values again (the ratio written another way) change nothing and write nothing.
    const same = await patch(actors.owner, ids.meta, { name: " Meta ·  deneme ", projectId: project.a1, departmentId: room.marketing, returnTargetRatio: "1.2500", sortOrder: 7 });
    expectCode(same, 200, undefined);
    // An id written in upper case is the same link.
    const upper = await patch(actors.owner, ids.meta, { departmentId: room.marketing.toUpperCase() });
    expectCode(upper, 200, undefined);
    expect(upper.body.departmentId).toBe(room.marketing);
    expect(await updated()).toHaveLength(1);
    const cleared = await patch(actors.owner, ids.meta, { departmentId: null, returnTargetRatio: null });
    expect(cleared.body).toMatchObject({ departmentId: null, returnTargetRatio: null });
    expect((await updated()).at(-1)?.details).toEqual({ areaId: ids.meta, changed: ["departmentId", "returnTargetRatio"] });

    // A channel change moves a measure that was the old channel's default; a measure the owner chose stays.
    const moved = await patch(actors.owner, ids.creative2, { channel: "content" });
    expect(moved.body).toMatchObject({ channel: "content", returnMeasure: "total_method", key: "kreatif-uretim-2" });
    expect((await updated()).at(-1)?.details).toEqual({ areaId: ids.creative2, changed: ["channel", "returnMeasure"] });
    const kept = await patch(actors.owner, ids.tiktok, { channel: "meta" });
    expect(kept.body).toMatchObject({ channel: "meta", returnMeasure: "total_method" });
    expect((await updated()).at(-1)?.details).toEqual({ areaId: ids.tiktok, changed: ["channel"] });
    const chosen = await patch(actors.owner, ids.tiktok, { channel: "tiktok", returnMeasure: "campaign" });
    expect(chosen.body).toMatchObject({ channel: "tiktok", returnMeasure: "campaign" });

    // The key is immutable (not in the body schema); the name must keep something visible.
    for (const bad of [{ key: "yeni-anahtar" }, { name: "​" }, { status: "archived" }, { sortOrder: -1 }]) {
      expectCode(await patch(actors.owner, ids.meta, bad), 400, undefined, JSON.stringify(bad));
    }
    // Ids and links: 404 for a malformed, unknown or another company's area, product or room; 422 for another company's.
    expectCode(await patch(actors.owner, "not-an-area", { name: "Y" }), 404, "not_found");
    expectCode(await patch(actors.owner, randomUUID(), { name: "Y" }), 404, "not_found");
    expectCode(await patch(actors.owner, areaOfB, { name: "Y" }), 404, "not_found");
    expectCode(await request(app(actors.ownerB)).patch(`${base(company.b)}/${ids.meta}`).send({ name: "Y" }), 404, "not_found", "A's area by B's path");
    expectCode(await patch(actors.owner, ids.meta, { projectId: randomUUID() }), 404, "not_found");
    expectCode(await patch(actors.owner, ids.meta, { projectId: project.b }), 422, "link_not_in_company");
    expectCode(await patch(actors.owner, ids.meta, { departmentId: room.b }), 422, "link_not_in_company");
    expectCode(await patch(actors.owner, ids.meta, { departmentId: room.archived }), 404, "not_found");
    // Only owners.
    expectCode(await patch(actors.decider, ids.meta, { name: "Y" }), 403, "business_finance_owner_required");
    expectCode(await patch(actors.reader, ids.meta, { name: "Y" }), 403, "business_finance_agent_forbidden");
    expectCode(await patch(actors.viewer, ids.meta, { name: "Y" }), 403, undefined);
    expect((await db.select({ name: businessAreas.name }).from(businessAreas).where(eq(businessAreas.id, areaOfB)))[0]?.name).toBe(
      "Apple Ads · Başka uygulama",
    );
  });

  it("refuses a channel that the area's live ledger rows or mapped campaigns do not take", async () => {
    const updatesBefore = (await activityOf("business_finance.area_updated")).length;
    await db.insert(businessLedgerEntries).values(ledgerRow(ids.appleA, "ad_spend", { projectId: project.a1 }));
    const creative = await patch(actors.owner, ids.appleA, { channel: "creative" });
    expectCode(creative, 422, "area_channel_mismatch");
    expect(creative.body.details).toEqual({ code: "area_channel_mismatch", reason: "ledger_rows", categories: ["ad_spend"] });
    // Ad spend fits every ad channel.
    const google = await patch(actors.owner, ids.appleA, { channel: "google_ads" });
    expectCode(google, 200, undefined);
    expect(google.body).toMatchObject({ channel: "google_ads", returnMeasure: "campaign" });

    // A campaign mapped to the area keeps it on the campaign's channel. (TikTok: product A's Meta pair stays with the
    // Meta area, which keeps its product since phase 2.)
    await db.insert(businessCampaigns).values(campaign(ids.appleA, "1500000001"));
    const tiktok = await patch(actors.owner, ids.appleA, { channel: "tiktok" });
    expectCode(tiktok, 422, "area_channel_mismatch");
    expect(tiktok.body.details).toEqual({ code: "area_channel_mismatch", reason: "campaigns", channels: ["apple_ads"] });
    expectCode(await patch(actors.owner, ids.appleA, { channel: "apple_ads" }), 200, undefined);

    // A live row blocks; a voided one counts nowhere and never blocks. (The rows' rule answers before phase 2's product
    // rule; TikTok then needs a product, and product A's TikTok pair is free, decision 5.)
    const [row] = await db.insert(businessLedgerEntries).values(ledgerRow(ids.content, "content")).returning({ id: businessLedgerEntries.id });
    const blocked = await patch(actors.owner, ids.content, { channel: "tiktok" });
    expectCode(blocked, 422, "area_channel_mismatch");
    expect(blocked.body.details).toMatchObject({ reason: "ledger_rows", categories: ["content"] });
    await db
      .update(businessLedgerEntries)
      .set({ voidedAt: NOW, voidedByUserId: users.owner, voidReason: "yanlış alan" })
      .where(eq(businessLedgerEntries.id, row!.id));
    // Phase 2 (2026-11-29): a TikTok area shared by both products would never receive TikTok's spend.
    expectCode(await patch(actors.owner, ids.content, { channel: "tiktok" }), 422, "area_product_required");
    const freed = await patch(actors.owner, ids.content, { channel: "tiktok", projectId: project.a1 });
    expectCode(freed, 200, undefined);
    expect(freed.body).toMatchObject({ channel: "tiktok", projectId: project.a1, returnMeasure: "campaign" });
    expect((await activityOf("business_finance.area_updated")).at(-1)?.details).toEqual({
      areaId: ids.content,
      changed: ["channel", "projectId", "returnMeasure"],
    });
    // Only the three successful changes wrote activity.
    expect((await activityOf("business_finance.area_updated")).length).toBe(updatesBefore + 3);
  });

  it("shows every reader the plan in effect this month, carried over from an earlier month", async () => {
    await db.insert(businessBudgets).values([
      { companyId: company.a, areaId: ids.appleB, month: "2026-10", amountCents: "250000", status: "approved", decidedAt: new Date("2026-10-01T08:00:00Z") },
      { companyId: company.a, areaId: ids.appleB, month: "2026-11", amountCents: "300000", status: "draft" },
      { companyId: company.a, areaId: ids.appleB, month: "2026-11", amountCents: "310000", status: "rejected" },
      { companyId: company.a, areaId: ids.appleB, month: "2026-12", amountCents: "400000", status: "approved" },
    ]);
    const planOf = async (actor: Actor) =>
      ((await list(actor)).body as BusinessAreasResponse).areas.find((area) => area.id === ids.appleB)?.currentPlan;
    for (const actor of [actors.owner, actors.decider, actors.reader]) {
      expect(await planOf(actor)).toEqual({ amountCents: "250000.0000000", carriedOverFrom: "2026-10" });
    }
    await db.insert(businessBudgets).values({
      companyId: company.a,
      areaId: ids.appleB,
      month: "2026-11",
      amountCents: "280000",
      status: "approved",
      decidedAt: new Date("2026-11-02T08:00:00Z"),
    });
    expect(await planOf(actors.owner)).toEqual({ amountCents: "280000.0000000", carriedOverFrom: null });
    const others = ((await list(actors.owner)).body as BusinessAreasResponse).areas.filter((area) => area.id !== ids.appleB);
    expect(others.every((area) => area.currentPlan === null)).toBe(true);
  });

  it("archives an area once, and only while none of its budget cards is open", async () => {
    // A budget still `requested` blocks while its card's link is open, even a link that names only one of its budgets
    // (a card that ended is not settled yet keeps its open link).
    const [requested] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, areaId: ids.meta, month: "2026-12", amountCents: "100000", status: "requested" })
      .returning({ id: businessBudgets.id });
    const [byBudget] = await db
      .insert(businessDecisionLinks)
      .values({ companyId: company.a, kind: "budget_request", budgetId: requested!.id, month: "2026-12", state: "open", openedByActorType: "user", openedById: users.decider })
      .returning({ id: businessDecisionLinks.id });
    expectCode(await archive(actors.owner, ids.meta), 409, "area_has_open_request", "request card");
    await db.update(businessDecisionLinks).set({ state: "cancelled" }).where(eq(businessDecisionLinks.id, byBudget!.id));
    // An open overrun card of the area blocks too.
    const [overrun] = await db
      .insert(businessDecisionLinks)
      .values({ companyId: company.a, kind: "budget_overrun", areaId: ids.meta, month: "2026-11", state: "open", openedByActorType: "user", openedById: users.owner })
      .returning({ id: businessDecisionLinks.id });
    expectCode(await archive(actors.owner, ids.meta), 409, "area_has_open_request", "overrun card");
    await db.update(businessDecisionLinks).set({ state: "expired" }).where(eq(businessDecisionLinks.id, overrun!.id));
    expect(await activityOf("business_finance.area_archived")).toEqual([]);

    // Decision A of the phase-1b review (2026-11-29): the budget is still `requested` but no link of it is open (as after
    // its card's task was deleted at the database level). It is stale, so it no longer blocks the archive.
    expect((await db.select({ status: businessBudgets.status }).from(businessBudgets).where(eq(businessBudgets.id, requested!.id)))[0]?.status).toBe("requested");
    const res = await archive(actors.owner, ids.meta);
    expectCode(res, 200, undefined);
    expect(res.body).toMatchObject({ id: ids.meta, status: "archived", archivedAt: NOW.toISOString(), currentPlan: null });
    expect(await activityOf("business_finance.area_archived")).toEqual([
      { action: "business_finance.area_archived", actorId: users.owner, entityType: "business_area", entityId: ids.meta, details: { areaId: ids.meta } },
    ]);
    // Again: the same answer, nothing written.
    const again = await archive(actors.owner, ids.meta);
    expectCode(again, 200, undefined);
    expect(again.body.status).toBe("archived");
    expect(await activityOf("business_finance.area_archived")).toHaveLength(1);

    // An archived area takes no change, and its key is never reused.
    expectCode(await patch(actors.owner, ids.meta, { name: "Meta · yeniden" }), 409, "area_archived");
    expectCode(await create(actors.owner, { name: "X", channel: "meta", projectId: null, key: "meta-ornek-uygulama-a" }), 409, "area_key_taken");
    const renamed = await create(actors.owner, { name: "Meta · Örnek uygulama A", channel: "meta", projectId: project.a1 });
    expectCode(renamed, 201, undefined);
    expect(renamed.body.key).toBe("meta-ornek-uygulama-a-2");
    ids.meta2 = renamed.body.id;

    // Hidden by default, listed last when asked for.
    expect(((await list(actors.decider)).body as BusinessAreasResponse).areas.some((area) => area.id === ids.meta)).toBe(false);
    const withArchived = ((await list(actors.reader, "?includeArchived=true")).body as BusinessAreasResponse).areas;
    expect(withArchived.at(-1)).toMatchObject({ id: ids.meta, status: "archived", currentPlan: null });

    // Refusals.
    expectCode(await archive(actors.owner, "not-an-area"), 404, "not_found");
    expectCode(await archive(actors.owner, randomUUID()), 404, "not_found");
    expectCode(await archive(actors.owner, areaOfB), 404, "not_found");
    expectCode(await archive(actors.owner, ids.meta2, { reason: "eski" }), 400, undefined);
    expectCode(await archive(actors.decider, ids.meta2), 403, "business_finance_owner_required");
    expectCode(await archive(actors.reader, ids.meta2), 403, "business_finance_agent_forbidden");
    expect(((await db.select({ status: businessAreas.status }).from(businessAreas).where(eq(businessAreas.id, ids.meta2)))[0])?.status).toBe("draft");
  });

  it("deletes only a draft that nothing points at, with its budget drafts, and frees its key", async () => {
    const temp = await create(actors.owner, { name: "Silinecek alan", channel: "other", projectId: null, key: "silinecek" });
    expectCode(temp, 201, undefined);
    const tempId = temp.body.id as string;
    const [draft] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, areaId: tempId, month: "2026-12", amountCents: "5000", status: "draft" })
      .returning({ id: businessBudgets.id });
    const res = await remove(actors.owner, tempId);
    expect(res.status, JSON.stringify(res.body)).toBe(204);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.text).toBe("");
    expect(await db.select({ id: businessAreas.id }).from(businessAreas).where(eq(businessAreas.id, tempId))).toEqual([]);
    // Deleted, not left behind with a null area by the foreign key.
    expect(await db.select({ id: businessBudgets.id }).from(businessBudgets).where(eq(businessBudgets.id, draft!.id))).toEqual([]);
    expect(await activityOf("business_finance.area_deleted")).toEqual([
      { action: "business_finance.area_deleted", actorId: users.owner, entityType: "business_area", entityId: tempId, details: { areaId: tempId, key: "silinecek" } },
    ]);

    // The key is free again; the next draft is used step by step.
    const next = await create(actors.owner, { name: "Silinecek alan", channel: "other", projectId: null, key: "silinecek" });
    expectCode(next, 201, undefined);
    const nextId = next.body.id as string;
    const inUse = async (reason: string) => {
      const refused = await remove(actors.owner, nextId);
      expectCode(refused, 409, "area_in_use", reason);
      expect(refused.body.details).toEqual({ code: "area_in_use", reason });
    };
    await db.update(businessAreas).set({ status: "active" }).where(eq(businessAreas.id, nextId));
    await inUse("not_draft");
    await db.update(businessAreas).set({ status: "draft" }).where(eq(businessAreas.id, nextId));
    // A voided row still counts: it stays visible with its area.
    const [row] = await db
      .insert(businessLedgerEntries)
      .values(ledgerRow(nextId, "ad_spend", { voidedAt: NOW, voidedByUserId: users.owner, voidReason: "deneme" }))
      .returning({ id: businessLedgerEntries.id });
    await inUse("ledger_rows");
    await db.delete(businessLedgerEntries).where(eq(businessLedgerEntries.id, row!.id));
    const [rejected] = await db
      .insert(businessBudgets)
      .values({ companyId: company.a, areaId: nextId, month: "2026-12", amountCents: "6000", status: "rejected" })
      .returning({ id: businessBudgets.id });
    await inUse("budgets");
    await db.delete(businessBudgets).where(eq(businessBudgets.id, rejected!.id));
    const [link] = await db
      .insert(businessDecisionLinks)
      .values({ companyId: company.a, kind: "budget_overrun", areaId: nextId, month: "2026-11", state: "expired", openedByActorType: "agent", openedById: agent.reader })
      .returning({ id: businessDecisionLinks.id });
    await inUse("decision_links");
    await db.delete(businessDecisionLinks).where(eq(businessDecisionLinks.id, link!.id));
    const [mapped] = await db.insert(businessCampaigns).values(campaign(nextId, "1500000002")).returning({ id: businessCampaigns.id });
    await inUse("campaigns");
    await db.delete(businessCampaigns).where(eq(businessCampaigns.id, mapped!.id));
    // Archived areas and areas with spend stay.
    expectCode(await remove(actors.owner, ids.meta), 409, "area_in_use", "archived");
    expectCode(await remove(actors.owner, ids.appleA), 409, "area_in_use", "ledger rows");

    // Refusals before anything is read.
    expectCode(await remove(actors.decider, nextId), 403, "business_finance_owner_required");
    expectCode(await remove(actors.reader, nextId), 403, "business_finance_agent_forbidden");
    expectCode(await remove(actors.viewer, nextId), 403, undefined);
    expectCode(await remove(actors.owner, "not-an-area"), 404, "not_found");
    expectCode(await remove(actors.owner, randomUUID()), 404, "not_found");
    expectCode(await remove(actors.owner, areaOfB), 404, "not_found");
    expect(await areaCount(company.b)).toBe(1);

    expect((await remove(actors.owner, nextId)).status).toBe(204);
    expect(await activityOf("business_finance.area_deleted")).toHaveLength(2);
  });

  it("never re-adds a template area after a product rename, an archive or a channel change", async () => {
    await db.update(projects).set({ name: "Örnek uygulama A yeni" }).where(eq(projects.id, project.a1));
    expectCode(await archive(actors.owner, ids.creative), 200, undefined);
    await db.insert(projects).values({ id: project.c, companyId: company.a, name: "Örnek uygulama C" });
    const res = await applyTemplate(actors.owner);
    expectCode(res, 200, undefined);
    const body = res.body as BusinessAreaTemplateResult;
    // A's Apple Ads area lives on under its old key; Kreatif üretim stays archived; the shared areas keep their keys.
    expect(body.skipped).toEqual([
      "apple-ads-ornek-uygulama-a-yeni",
      "apple-ads-ornek-uygulama-b",
      "kreatif-uretim",
      "magaza-sayfasi-calismasi",
      "icerik-ve-influencer",
    ]);
    expect(body.created).toHaveLength(1);
    expect(body.created[0]).toMatchObject({
      key: "apple-ads-ornek-uygulama-c",
      name: "Apple Ads · Örnek uygulama C",
      channel: "apple_ads",
      projectId: project.c,
      projectName: "Örnek uygulama C",
      status: "draft",
    });
    const maxSort = Math.max(
      ...(await db.select({ sortOrder: businessAreas.sortOrder }).from(businessAreas).where(eq(businessAreas.companyId, company.a))).map(
        (row) => row.sortOrder,
      ),
    );
    expect(body.created[0]!.sortOrder).toBe(maxSort);
    expect((await activityOf("business_finance.areas_template_applied")).map((row) => row.details)).toEqual([{ created: 5 }, { created: 1 }]);
  });

  it("closes the list to non-owners while the module is off; owners keep every area route", async () => {
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, company.a));
    try {
      expectCode(await list(actors.decider), 409, "business_finance_disabled");
      expectCode(await list(actors.reader), 409, "business_finance_disabled");
      expectCode(await list(actors.owner), 200, undefined);
      const added = await create(actors.owner, { name: "Kapalıyken eklenen", channel: "other", projectId: null });
      expectCode(added, 201, undefined);
      expectCode(await patch(actors.owner, added.body.id, { sortOrder: 90 }), 200, undefined);
      expectCode(await applyTemplate(actors.owner), 200, undefined);
      expectCode(await archive(actors.owner, added.body.id), 200, undefined);
      // The role still answers first for everyone else.
      expectCode(await create(actors.decider, { name: "X", channel: "other", projectId: null }), 403, "business_finance_owner_required");
    } finally {
      await db.update(businessFinanceSettings).set({ enabledAt: NOW }).where(eq(businessFinanceSettings.companyId, company.a));
    }
  });

  it("keeps the sort orders it computes within the API's range", async () => {
    const top = await create(actors.owner, { name: "En sonda", channel: "other", projectId: null, sortOrder: 100_000 });
    expectCode(top, 201, undefined);
    // Another product: one live area per channel and product (decision 5).
    const next = await create(actors.owner, { name: "Sondan sonra", channel: "other", projectId: project.a1 });
    expectCode(next, 201, undefined);
    expect(next.body.sortOrder).toBe(100_000);
    // The value round-trips through PATCH, which takes at most 100,000.
    expectCode(await patch(actors.owner, next.body.id, { sortOrder: next.body.sortOrder }), 200, undefined);
  });

  it("never puts amounts, names or secrets into the area activity rows", async () => {
    const rows = await areaActivity();
    expect(new Set(rows.map((row) => row.action))).toEqual(
      new Set([
        "business_finance.area_created",
        "business_finance.area_updated",
        "business_finance.area_archived",
        "business_finance.area_deleted",
        "business_finance.areas_template_applied",
      ]),
    );
    const allowedKeys = new Set(["areaId", "key", "channel", "projectId", "changed", "created"]);
    for (const row of rows) {
      expect(row.entityType, row.action).toBe("business_area");
      for (const key of Object.keys(row.details ?? {})) expect(allowedKeys.has(key), `${row.action}: ${key}`).toBe(true);
      const text = JSON.stringify(row.details ?? {});
      expect(text, row.action).not.toMatch(/Örnek|Kreatif|Mağaza|İçerik|Meta ·|TikTok ·|Silinecek|Kapalıyken|\d{3,}\.\d|Cents/);
    }
    // Nothing of company A's work is logged in company B.
    expect(await areaActivity(company.b)).toEqual([]);
  });
});
