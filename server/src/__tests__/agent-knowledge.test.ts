import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agentKnowledgeEntries,
  agents,
  heartbeatRuns,
  authUsers,
  businessCampaigns,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  departmentAgents,
  departmentDecisionCategories,
  departmentMembers,
  departments,
  issueComments,
  issues,
} from "@paperclipai/db";
import { AGENT_KNOWLEDGE_BRIEF_LIMITS } from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { agentKnowledgeRoutes } from "../routes/agent-knowledge.js";
import { agentRunBriefFor, composeAgentRunBrief, deliverAgentRunBrief } from "../services/agent-integration-run-brief.js";
import {
  AGENT_KNOWLEDGE_BRIEF_INTRO,
  AGENT_KNOWLEDGE_BRIEF_TITLE,
  agentKnowledgeBriefFor,
  composeAgentKnowledgeBrief,
} from "../services/agent-knowledge-brief.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (agent knowledge, owner 2026-12-03): facts and advice saved for one agent reach every run of that agent in its
 * run brief ("## Hafızan"); people save them through the board routes, the agent through `/agents/me/knowledge`.
 */

type Actor = Record<string, unknown>;

const entry = (body: string, extra: Partial<{ subjectKind: string | null; subjectLabel: string | null; source: string; pinned: boolean }> = {}) => ({
  body,
  subjectKind: extra.subjectKind ?? null,
  subjectLabel: extra.subjectLabel ?? null,
  source: extra.source ?? "board",
  pinned: extra.pinned ?? false,
});

describe("knowledge part of the run brief", () => {
  it("is empty without an entry", () => {
    expect(composeAgentKnowledgeBrief([])).toEqual({ text: null, total: 0, shown: 0 });
    expect(composeAgentKnowledgeBrief([entry("   \n ")])).toEqual({ text: null, total: 0, shown: 0 });
  });

  it("lists the entries in the given order with the campaign and the agent's own mark, after a fixed intro", () => {
    const brief = composeAgentKnowledgeBrief([
      entry("ABD'de teklifi 2 $'ın üstüne çıkarma.", { subjectKind: "business_campaign", subjectLabel: "ABD  genel\narama", pinned: true }),
      entry("Hafta sonu bütçesi düşük tutulur.\nPazartesi tekrar bakılır."),
      entry("Marka kelimeleri ayrı izlenir.", { source: "agent" }),
    ]);
    expect(brief).toEqual({
      total: 3,
      shown: 3,
      text: [
        AGENT_KNOWLEDGE_BRIEF_TITLE,
        "",
        AGENT_KNOWLEDGE_BRIEF_INTRO,
        "",
        "- [Kampanya: ABD genel arama] ABD'de teklifi 2 $'ın üstüne çıkarma.",
        "- Hafta sonu bütçesi düşük tutulur.",
        "  Pazartesi tekrar bakılır.",
        "- [kendi kaydın] Marka kelimeleri ayrı izlenir.",
      ].join("\n"),
    });
    // The intro keeps the fixed limits and tells the agent how to save new advice.
    expect(AGENT_KNOWLEDGE_BRIEF_INTRO).toContain("hiçbir yetki sınırını, oda kuralını ya da karar isteyen işi değiştirmez");
    expect(AGENT_KNOWLEDGE_BRIEF_INTRO).toContain("POST /api/agents/me/knowledge");
    // No clock, no ids: the same entries give the same text.
    expect(brief.text).not.toMatch(/20\d\d-\d\d-\d\d|[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("keeps whole entries within the caps and says how many are left out", () => {
    const many = Array.from({ length: AGENT_KNOWLEDGE_BRIEF_LIMITS.maxEntries + 5 }, (_, index) => entry(`Kayıt ${index + 1}.`));
    const capped = composeAgentKnowledgeBrief(many);
    expect(capped.shown).toBe(AGENT_KNOWLEDGE_BRIEF_LIMITS.maxEntries);
    expect(capped.text).toContain("Yer kalmadığı için 5 kayıt burada yok; hepsini GET /api/agents/me/knowledge yanıtında bulursun.");
    // A long entry that does not fit closes the list: a newer short one is never skipped for an older one.
    const long = "x".repeat(990);
    const byChars = composeAgentKnowledgeBrief([entry(long), entry(long), entry(long), entry(long), entry("kısa")], { maxEntries: 30, maxChars: 3000 });
    expect(byChars.shown).toBe(2);
    expect(byChars.text!.length).toBeLessThanOrEqual(3000);
    expect(byChars.text).not.toContain("- kısa");
  });

  it("comes after the room rules and before the chat rules in the run text", () => {
    expect(composeAgentRunBrief({ permissions: "P", roomRules: "R", knowledge: "K", chat: "C" })).toBe("P\n\nR\n\nK\n\nC");
    expect(composeAgentRunBrief({ permissions: null, roomRules: null, knowledge: "K" })).toBe("K");
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres agent knowledge tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("agent knowledge (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = {
    owner: `u-${randomUUID()}`,
    admin: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    marketing: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    viewer: `u-${randomUUID()}`,
  };
  const agent = { manager: randomUUID(), other: randomUUID(), b: randomUUID() };
  const campaign = { a: randomUUID(), b: randomUUID() };
  const runId = randomUUID();
  let chatIssueId = "";
  let chatCommentId = "";

  const board = (userId: string, membershipRole: string, companyId = company.a): Actor => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [companyId],
    memberships: [{ companyId, membershipRole, status: "active" }],
    isInstanceAdmin: false,
  });
  const actors = {
    owner: board(users.owner, "owner"),
    admin: board(users.admin, "admin"),
    decider: board(users.decider, "operator"),
    marketing: board(users.marketing, "operator"),
    member: board(users.member, "operator"),
    viewer: board(users.viewer, "viewer"),
    ownerB: board(`u-${randomUUID()}`, "owner", company.b),
    manager: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.manager, runId },
    managerScoped: { type: "agent", source: "agent_jwt", companyId: company.a, agentId: agent.manager, runId, keyScope: { kind: "task_bridge" } },
    managerNoRun: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.manager },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    server.use("/api", agentKnowledgeRoutes(db));
    server.use(errorHandler);
    return server;
  }

  beforeAll(async () => {
    const started = await startEmbeddedPostgresTestDatabase("paperclip-agent-knowledge-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: company.a, name: "Knowledge", issuePrefix: `K${company.a.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: company.b, name: "Other", issuePrefix: `L${company.b.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: `User ${key}`, email: `${key}-${id}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.admin, status: "active", membershipRole: "admin" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.marketing, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.viewer, status: "active", membershipRole: "viewer" },
    ]);
    const row = (id: string, companyId: string, name: string) => ({
      id, companyId, name, role: "engineer", status: "idle", adapterType: "process", adapterConfig: { command: "echo" },
    });
    await db.insert(agents).values([row(agent.manager, company.a, "Marketing Manager"), row(agent.other, company.a, "Backend"), row(agent.b, company.b, "Other")]);
    // The manager's run (activity rows of its writes name it).
    await db.insert(heartbeatRuns).values({ id: runId, companyId: company.a, agentId: agent.manager, status: "running" });
    // The manager works in Pazarlama (decider: users.decider); Finans' marketing deciders come from the room that
    // decides `marketing`: Büyüme, whose decider is users.marketing.
    const [pazarlama] = await db.insert(departments).values({ companyId: company.a, key: "pazarlama", name: "Pazarlama", sortOrder: 0 }).returning();
    const [buyume] = await db.insert(departments).values({ companyId: company.a, key: "buyume", name: "Büyüme", sortOrder: 1 }).returning();
    await db.insert(departmentAgents).values({ companyId: company.a, departmentId: pazarlama!.id, agentId: agent.manager });
    await db.insert(departmentMembers).values([
      { companyId: company.a, departmentId: pazarlama!.id, userId: users.decider, role: "decider" },
      { companyId: company.a, departmentId: buyume!.id, userId: users.marketing, role: "decider" },
    ]);
    await db.insert(departmentDecisionCategories).values({ companyId: company.a, departmentId: buyume!.id, category: "marketing" });
    await db.insert(businessFinanceSettings).values({ companyId: company.a, enabledAt: now });
    const [sourceA] = await db
      .insert(businessDataSources)
      .values({ companyId: company.a, key: "apple-ads-a", name: "Apple Ads", mode: "device_push", service: "apple_ads", connectionStatus: "connected" })
      .returning();
    const [sourceB] = await db
      .insert(businessDataSources)
      .values({ companyId: company.b, key: "apple-ads-b", name: "Apple Ads", mode: "device_push", service: "apple_ads", connectionStatus: "connected" })
      .returning();
    await db.insert(businessCampaigns).values([
      { id: campaign.a, companyId: company.a, sourceId: sourceA!.id, externalId: "100", name: "ABD genel arama", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
      { id: campaign.b, companyId: company.b, sourceId: sourceB!.id, externalId: "200", name: "Başka", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
    ]);
    const [chat] = await db.insert(issues).values({ companyId: company.a, title: "Kampanya sohbeti: ABD genel arama", status: "in_review" }).returning();
    chatIssueId = chat!.id;
    const [comment] = await db.insert(issueComments).values({ companyId: company.a, issueId: chat!.id, authorUserId: users.owner, body: "ABD'de teklif 2 $'ı geçmesin." }).returning();
    chatCommentId = comment!.id;
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await stopDb?.();
  });

  const base = `/api/agents/${agent.manager}/knowledge`;

  it("lets owners, admins and the agent's room deciders save, and Finance's marketing deciders only about a campaign", async () => {
    const general = { body: "Hafta sonu bütçesi düşük tutulur." };
    const aboutCampaign = { body: "ABD'de teklifi 2 $'ın üstüne çıkarma.", subjectKind: "business_campaign", subjectId: campaign.a, sourceIssueId: chatIssueId, sourceCommentId: chatCommentId };

    const byOwner = await request(app(actors.owner)).post(base).send({ ...general, pinned: true });
    expect(byOwner.status, JSON.stringify(byOwner.body)).toBe(201);
    expect(byOwner.body).toMatchObject({ agentId: agent.manager, body: general.body, source: "board", pinned: true, createdByUserId: users.owner, createdByUserName: "User owner" });
    expect((await request(app(actors.admin)).post(base).send({ body: "Admin notu." })).status).toBe(201);
    expect((await request(app(actors.decider)).post(base).send({ body: "Oda karar vericisinin notu." })).status).toBe(201);

    // Finance's marketing decider: about a campaign yes, general knowledge no.
    const marketingCampaign = await request(app(actors.marketing)).post(base).send(aboutCampaign);
    expect(marketingCampaign.status, JSON.stringify(marketingCampaign.body)).toBe(201);
    expect(marketingCampaign.body).toMatchObject({ subjectKind: "business_campaign", subjectId: campaign.a, subjectLabel: "ABD genel arama", sourceIssueId: chatIssueId, sourceCommentId: chatCommentId });
    expect((await request(app(actors.marketing)).post(base).send(general)).status).toBe(403);
    // Others never write; viewers are read-only; another company's owner does not reach the agent.
    expect((await request(app(actors.member)).post(base).send(general)).status).toBe(403);
    expect((await request(app(actors.viewer)).post(base).send(general)).status).toBe(403);
    expect((await request(app(actors.ownerB)).post(base).send(general)).status).toBe(403);
    // Rows of another company, a missing source and a bad body are refused.
    expect((await request(app(actors.owner)).post(base).send({ ...aboutCampaign, subjectId: campaign.b })).status).toBe(422);
    expect((await request(app(actors.owner)).post(base).send({ ...general, sourceIssueId: randomUUID() })).status).toBe(422);
    expect((await request(app(actors.owner)).post(base).send({ body: "x".repeat(1001) })).status).toBe(400);
    expect((await request(app(actors.owner)).post(base).send({ body: "a", subjectKind: "business_campaign" })).status).toBe(400);
    expect((await request(app(actors.owner)).post(`/api/agents/${agent.b}/knowledge`).send(general)).status).toBe(403);

    // Every save is logged in the agent's company.
    const logged = await db.select().from(activityLog).where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "agent.knowledge_created")));
    expect(logged).toHaveLength(4);
  });

  it("lists the entries for every member, pinned first, with whether the caller may write", async () => {
    const list = await request(app(actors.viewer)).get(base);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.canWrite).toBe(false);
    expect(list.body.entries[0]).toMatchObject({ body: "Hafta sonu bütçesi düşük tutulur.", pinned: true });
    expect(list.body.activeCount).toBe(4);
    expect(list.body.inBriefCount).toBe(4);
    expect((await request(app(actors.owner)).get(base)).body.canWrite).toBe(true);
    // A campaign's entries only.
    const byCampaign = await request(app(actors.marketing)).get(`${base}?subjectKind=business_campaign&subjectId=${campaign.a}`);
    expect(byCampaign.body.entries.map((row: { body: string }) => row.body)).toEqual(["ABD'de teklifi 2 $'ın üstüne çıkarma."]);
    expect(byCampaign.body.canWrite).toBe(true);
    expect((await request(app(actors.owner)).get(`${base}?subjectKind=business_campaign`)).status).toBe(400);
  });

  it("puts the active entries into every run of that agent only, and follows changes", async () => {
    const brief = await agentKnowledgeBriefFor(db, company.a, agent.manager);
    expect(brief.shown).toBe(4);
    expect(brief.text!.split("\n").filter((line) => line.startsWith("- "))[0]).toBe("- Hafta sonu bütçesi düşük tutulur.");
    expect(brief.text).toContain("- [Kampanya: ABD genel arama] ABD'de teklifi 2 $'ın üstüne çıkarma.");
    // Another agent of the company and the agent asked for under another company get nothing.
    expect(await agentKnowledgeBriefFor(db, company.a, agent.other)).toEqual({ text: null, total: 0, shown: 0 });
    expect(await agentKnowledgeBriefFor(db, company.b, agent.manager)).toEqual({ text: null, total: 0, shown: 0 });
    // The brief endpoint's text and a run's task context carry it.
    const runBrief = await agentRunBriefFor(db, company.a, agent.manager);
    expect(runBrief.text).toContain(AGENT_KNOWLEDGE_BRIEF_TITLE);
    const context: Record<string, unknown> = { paperclipTaskMarkdown: "Görev metni" };
    await deliverAgentRunBrief(db, { companyId: company.a, agentId: agent.manager, native: false }, { context, runtimeConfig: {} });
    expect(context.paperclipTaskMarkdown as string).toContain("ABD'de teklifi 2 $'ın üstüne çıkarma.");

    // An archived entry leaves the next run; brought back, it returns.
    const [admin] = await db.select().from(agentKnowledgeEntries).where(eq(agentKnowledgeEntries.body, "Admin notu."));
    const archived = await request(app(actors.owner)).patch(`/api/agent-knowledge/${admin!.id}`).send({ archived: true });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(archived.body.archivedAt).not.toBeNull();
    expect((await agentKnowledgeBriefFor(db, company.a, agent.manager)).text).not.toContain("Admin notu.");
    expect((await request(app(actors.owner)).patch(`/api/agent-knowledge/${admin!.id}`).send({ archived: false, body: "Admin notu, düzeltildi." })).status).toBe(200);
    expect((await agentKnowledgeBriefFor(db, company.a, agent.manager)).text).toContain("Admin notu, düzeltildi.");
    // A member who may not write cannot change one either.
    expect((await request(app(actors.member)).patch(`/api/agent-knowledge/${admin!.id}`).send({ pinned: true })).status).toBe(403);
    const actions = (await db.select({ action: activityLog.action }).from(activityLog).where(eq(activityLog.companyId, company.a))).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["agent.knowledge_archived", "agent.knowledge_restored"]));
  });

  it("lets the agent save and remove its own entries in a run, never a person's", async () => {
    const saved = await request(app(actors.manager)).post("/api/agents/me/knowledge").send({
      body: "Bu kampanyada marka kelimeleri ayrı izlenecek.", subjectKind: "business_campaign", subjectId: campaign.a, pinned: true,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    // The agent's entries are never pinned and name the run.
    expect(saved.body).toMatchObject({ source: "agent", pinned: false, createdByAgentId: agent.manager, createdByUserId: null });
    const [row] = await db.select().from(agentKnowledgeEntries).where(eq(agentKnowledgeEntries.id, saved.body.id));
    expect(row!.createdByRunId).toBe(runId);
    expect((await agentKnowledgeBriefFor(db, company.a, agent.manager)).text).toContain("- [Kampanya: ABD genel arama · kendi kaydın] Bu kampanyada marka kelimeleri ayrı izlenecek.");

    const mine = await request(app(actors.manager)).get("/api/agents/me/knowledge");
    expect(mine.status).toBe(200);
    expect(mine.body.canWrite).toBe(false);
    expect(mine.body.entries).toHaveLength(5);

    // A person's entry stays; its own goes.
    const personal = mine.body.entries.find((item: { source: string }) => item.source === "board");
    expect((await request(app(actors.manager)).patch(`/api/agents/me/knowledge/${personal.id}`).send({ archived: true })).status).toBe(409);
    const removed = await request(app(actors.manager)).patch(`/api/agents/me/knowledge/${saved.body.id}`).send({ archived: true });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(removed.body.archivedAt).not.toBeNull();
    // Only an archive, only with a run-bound standard key.
    expect((await request(app(actors.manager)).patch(`/api/agents/me/knowledge/${saved.body.id}`).send({ body: "x" })).status).toBe(400);
    expect((await request(app(actors.managerScoped)).post("/api/agents/me/knowledge").send({ body: "x" })).status).toBe(403);
    expect((await request(app(actors.managerNoRun)).post("/api/agents/me/knowledge").send({ body: "x" })).status).toBe(403);
    // People cannot use the agent's routes, and the agent cannot use the people's.
    expect((await request(app(actors.owner)).get("/api/agents/me/knowledge")).status).toBe(403);
    expect((await request(app(actors.manager)).post(base).send({ body: "x" })).status).toBe(403);
  });
});
