import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  businessCampaigns,
  businessDataSources,
  businessFinanceSettings,
  companies,
  companyMemberships,
  createDb,
  departmentDecisionCategories,
  departmentMembers,
  departments,
  issues,
} from "@paperclipai/db";
import type { BusinessCampaignChatView } from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { businessFinanceCampaignChatRoutes } from "../routes/business-finance-campaign-chat.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { resolveFinanceViewer } from "../services/business-finance/access.js";
import { resolveBusinessCampaignAgent } from "../services/business-finance/campaign-agent.js";
import {
  businessCampaignChatContextMarkdown,
  businessCampaignChatTopic,
  businessCampaignIdOfTopic,
} from "../services/business-finance/campaign-chat.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { issueService } from "../services/issues.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance campaign chat, owner 2026-12-03): the campaign panel's chat with the campaign agent. One Agent Chat
 * conversation per person and campaign (topic `business_campaign:<id>`) beside the person's general chat with the same
 * agent; the agent in effect is the one chosen in Ayarlar, else the lead of the room that decides marketing, and it
 * reads Finance as an authorized agent; each chat turn names its campaign.
 */

type Actor = Record<string, unknown>;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres campaign chat tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describe("campaign chat topics", () => {
  it("round-trips a campaign id and refuses anything else", () => {
    const id = randomUUID();
    expect(businessCampaignChatTopic(id.toUpperCase())).toBe(`business_campaign:${id}`);
    expect(businessCampaignIdOfTopic(businessCampaignChatTopic(id))).toBe(id);
    expect(businessCampaignIdOfTopic(null)).toBeNull();
    expect(businessCampaignIdOfTopic("business_campaign:not-an-id")).toBeNull();
    expect(businessCampaignIdOfTopic(`other:${id}`)).toBeNull();
  });
});

describeEmbeddedPostgres("finance campaign chat (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, decider: `u-${randomUUID()}`, member: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agent = { lead: randomUUID(), manager: randomUUID(), paused: randomUUID(), other: randomUUID(), b: randomUUID() };
  const campaign = { a: randomUUID(), screen: randomUUID(), b: randomUUID() };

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
    decider: board(users.decider, "operator"),
    member: board(users.member, "operator"),
    ownerB: board(users.ownerB, "owner", company.b),
    lead: { type: "agent", source: "agent_key", companyId: company.a, agentId: agent.lead },
  } satisfies Record<string, Actor>;

  function app(actor: Actor) {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    server.use("/api", businessFinanceCampaignChatRoutes(db));
    server.use("/api", businessFinanceRoutes(db));
    server.use(errorHandler);
    return server;
  }
  const chatPath = (campaignId: string, companyId = company.a) => `/api/companies/${companyId}/business-finance/campaigns/${campaignId}/chat`;
  async function chatAs(actor: Actor, method: "get" | "post", campaignId = campaign.a): Promise<BusinessCampaignChatView> {
    const res = await request(app(actor))[method](chatPath(campaignId));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    return res.body as BusinessCampaignChatView;
  }
  const setCampaignAgent = (agentId: string | null) =>
    db.update(businessFinanceSettings).set({ campaignAgentId: agentId }).where(eq(businessFinanceSettings.companyId, company.a));

  beforeAll(async () => {
    const started = await startEmbeddedPostgresTestDatabase("paperclip-campaign-chat-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    const now = new Date();
    await instanceSettingsService(db).updateExperimental({ enableAgentChat: true });
    await db.insert(companies).values([
      { id: company.a, name: "Chat", issuePrefix: `C${company.a.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: company.b, name: "Other", issuePrefix: `D${company.b.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([key, id]) => ({ id, name: `User ${key}`, email: `${key}-${id}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: company.b, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    const row = (id: string, companyId: string, name: string, status = "idle") => ({
      id, companyId, name, role: "engineer", status, adapterType: "process", adapterConfig: { command: "echo" },
    });
    await db.insert(agents).values([
      row(agent.lead, company.a, "Growth Analyst"),
      row(agent.manager, company.a, "Marketing Manager"),
      row(agent.paused, company.a, "Apple Ads Manager", "paused"),
      row(agent.other, company.a, "Backend"),
      row(agent.b, company.b, "Other"),
    ]);
    // Büyüme decides marketing; its lead is the Growth Analyst and its decider users.decider.
    const [room] = await db.insert(departments).values({ companyId: company.a, key: "buyume", name: "Pazarlama ve büyüme", sortOrder: 0, leadAgentId: agent.lead }).returning();
    await db.insert(departmentMembers).values({ companyId: company.a, departmentId: room!.id, userId: users.decider, role: "decider" });
    await db.insert(departmentDecisionCategories).values({ companyId: company.a, departmentId: room!.id, category: "marketing" });
    await db.insert(businessFinanceSettings).values([{ companyId: company.a, enabledAt: now }, { companyId: company.b, enabledAt: now }]);
    const [sourceA] = await db.insert(businessDataSources).values({ companyId: company.a, key: "apple-ads-a", name: "Apple Ads", mode: "device_push", service: "apple_ads", connectionStatus: "connected" }).returning();
    const [sourceB] = await db.insert(businessDataSources).values({ companyId: company.b, key: "apple-ads-b", name: "Apple Ads", mode: "device_push", service: "apple_ads", connectionStatus: "connected" }).returning();
    await db.insert(businessCampaigns).values([
      { id: campaign.a, companyId: company.a, sourceId: sourceA!.id, externalId: "1500000001", name: "ABD genel arama", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
      { id: campaign.screen, companyId: company.a, sourceId: sourceA!.id, kind: "adapty_screen", screenFilter: "placement_id", externalId: "bf", name: "Ekran", channel: "adapty" },
      { id: campaign.b, companyId: company.b, sourceId: sourceB!.id, externalId: "2", name: "Başka", channel: "apple_ads", firstSeenDay: "2026-11-01", lastSeenDay: "2026-11-27" },
    ]);
  }, 120_000);

  afterAll(async () => {
    await db?.$client.end();
    await stopDb?.();
  });

  it("finds the agent in effect: the one chosen in Ayarlar, else the marketing room's lead", async () => {
    expect(await resolveBusinessCampaignAgent(db, company.a, { campaignAgentId: null })).toEqual({
      id: agent.lead, name: "Growth Analyst", status: "idle", source: "marketing_room_lead", roomName: "Pazarlama ve büyüme",
    });
    expect(await resolveBusinessCampaignAgent(db, company.a, { campaignAgentId: agent.manager })).toMatchObject({ id: agent.manager, source: "setting", roomName: null });
    // An agent of another company never counts; the room's lead takes over.
    expect(await resolveBusinessCampaignAgent(db, company.a, { campaignAgentId: agent.b })).toMatchObject({ id: agent.lead });
    expect(await resolveBusinessCampaignAgent(db, company.b, { campaignAgentId: null })).toBeNull();
  });

  it("opens one conversation per person and campaign beside the general chat, and logs it", async () => {
    await setCampaignAgent(agent.manager);
    const before = await chatAs(actors.owner, "get");
    expect(before).toMatchObject({ campaignId: campaign.a, campaignName: "ABD genel arama", chatEnabled: true, issue: null, blocked: null });
    expect(before.agent).toMatchObject({ id: agent.manager, name: "Marketing Manager", source: "setting" });

    // The person's general chat with the same agent exists first and stays separate.
    const svc = issueService(db);
    const general = await svc.create(company.a, {
      title: "Chat with Marketing Manager", assigneeAgentId: agent.manager, conversationAgentId: agent.manager, conversationUserId: users.owner,
      conversationState: "waiting", status: "in_review", createdByUserId: users.owner,
    });
    const opened = await chatAs(actors.owner, "post");
    expect(opened.issue).toMatchObject({ title: "Kampanya sohbeti: ABD genel arama", status: "in_review", conversationState: "waiting" });
    expect(opened.issue!.id).not.toBe(general.id);
    const [stored] = await db.select().from(issues).where(eq(issues.id, opened.issue!.id));
    expect(stored).toMatchObject({
      conversationAgentId: agent.manager, conversationUserId: users.owner, conversationTopic: businessCampaignChatTopic(campaign.a),
      assigneeAgentId: agent.manager, originKind: "business_campaign_chat", originId: campaign.a,
    });
    // Opening again returns the same conversation; the general chat lookups never return the campaign's.
    expect((await chatAs(actors.owner, "post")).issue!.id).toBe(opened.issue!.id);
    expect((await chatAs(actors.owner, "get")).issue!.id).toBe(opened.issue!.id);
    expect((await svc.getConversation(company.a, agent.manager, users.owner))!.id).toBe(general.id);
    expect((await svc.listConversations(company.a, users.owner)).map((issue) => issue.id)).toEqual([general.id]);
    // Creating the general chat again still finds the general one.
    const again = await svc.create(company.a, {
      title: "Chat with Marketing Manager", assigneeAgentId: agent.manager, conversationAgentId: agent.manager, conversationUserId: users.owner,
      conversationState: "waiting", status: "in_review", createdByUserId: users.owner,
    });
    expect(again.id).toBe(general.id);
    // Another person (a marketing decider) gets their own conversation about the same campaign.
    const theirs = await chatAs(actors.decider, "post");
    expect(theirs.issue!.id).not.toBe(opened.issue!.id);
    const logged = await db.select().from(activityLog).where(and(eq(activityLog.companyId, company.a), eq(activityLog.action, "issue.conversation_opened")));
    expect(logged).toHaveLength(2);
  });

  it("says why the agent cannot answer: paused, no agent, Agent Chat off", async () => {
    await setCampaignAgent(agent.paused);
    const paused = await chatAs(actors.owner, "get");
    expect(paused.blocked).toBe("agent_paused");
    expect(paused.agent).toMatchObject({ id: agent.paused, status: "paused" });
    await setCampaignAgent(null);
    await db.update(departments).set({ leadAgentId: null }).where(eq(departments.companyId, company.a));
    expect(await chatAs(actors.owner, "post")).toMatchObject({ agent: null, issue: null, blocked: "no_agent" });
    await db.update(departments).set({ leadAgentId: agent.lead }).where(eq(departments.companyId, company.a));
    await instanceSettingsService(db).updateExperimental({ enableAgentChat: false });
    expect(await chatAs(actors.owner, "post")).toMatchObject({ chatEnabled: false, issue: null, blocked: "chat_disabled" });
    await instanceSettingsService(db).updateExperimental({ enableAgentChat: true });
  });

  it("opens to owners and marketing deciders only, and keeps the company boundary", async () => {
    for (const [actor, status] of [[actors.member, 403], [actors.lead, 403], [actors.ownerB, 403]] as const) {
      expect((await request(app(actor)).post(chatPath(campaign.a))).status, JSON.stringify(actor)).toBe(status);
    }
    for (const id of [campaign.b, campaign.screen, randomUUID()]) {
      const res = await request(app(actors.owner)).post(chatPath(id));
      expect(res.status, id).toBe(404);
      expect(res.body.code).toBe("not_found");
    }
    expect((await request(app(actors.owner)).get(chatPath("not-a-uuid"))).status).toBe(404);
  });

  it("lets the campaign agent read Finance as an authorized agent, and shows it in the settings", async () => {
    await setCampaignAgent(null);
    const fakeReq = (agentId: string) => ({ actor: { type: "agent", source: "agent_key", companyId: company.a, agentId } }) as any;
    const [settings] = await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, company.a));
    expect((await resolveFinanceViewer(db, fakeReq(agent.lead), company.a, settings!)).role).toBe("agent_reader");
    expect((await resolveFinanceViewer(db, fakeReq(agent.other), company.a, settings!)).role).toBe("none");
    // The owner picks the manager: it reads, the room's lead no longer does.
    const saved = await request(app(actors.owner)).put(`/api/companies/${company.a}/business-finance/settings`).send({ campaignAgentId: agent.manager });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({ campaignAgentId: agent.manager, campaignAgent: { id: agent.manager, source: "setting" } });
    const [after] = await db.select().from(businessFinanceSettings).where(eq(businessFinanceSettings.companyId, company.a));
    expect((await resolveFinanceViewer(db, fakeReq(agent.manager), company.a, after!)).role).toBe("agent_reader");
    expect((await resolveFinanceViewer(db, fakeReq(agent.lead), company.a, after!)).role).toBe("none");
    // Another company's agent is refused; null goes back to the room's lead.
    expect((await request(app(actors.owner)).put(`/api/companies/${company.a}/business-finance/settings`).send({ campaignAgentId: agent.b })).status).toBe(422);
    const cleared = await request(app(actors.owner)).put(`/api/companies/${company.a}/business-finance/settings`).send({ campaignAgentId: null });
    expect(cleared.body).toMatchObject({ campaignAgentId: null, campaignAgent: { id: agent.lead, source: "marketing_room_lead" } });
  });

  it("names the campaign, where its numbers are and how advice is saved, in each chat turn", async () => {
    const text = await businessCampaignChatContextMarkdown(db, { companyId: company.a, originKind: "business_campaign_chat", originId: campaign.a });
    expect(text.startsWith("## Bu sohbetin konusu: bir reklam kampanyası\n")).toBe(true);
    expect(text).toContain("«ABD genel arama» (Apple Ads, kanal kimliği 1500000001)");
    expect(text).toContain(`GET /api/companies/${company.a}/business-finance/returns/campaigns/${campaign.a}`);
    expect(text).toContain(`subjectId "${campaign.a}"`);
    // Plan 2026-12-04 Faz 4: the scorecard and the forecast view, with the rules for talking about them.
    expect(text).toContain("row.forecast: 1 yıllık tahmini ROAS");
    expect(text).toContain(`GET /api/companies/${company.a}/business-finance/returns/forecast`);
    expect(text).toContain("Güven düşükken «büyüt» deme.");
    expect(text.endsWith("\n\n")).toBe(true);
    // Any other conversation, another company's campaign or a missing one: nothing.
    expect(await businessCampaignChatContextMarkdown(db, { companyId: company.a, originKind: "manual", originId: campaign.a })).toBe("");
    expect(await businessCampaignChatContextMarkdown(db, { companyId: company.a, originKind: "business_campaign_chat", originId: campaign.b })).toBe("");
    expect(await businessCampaignChatContextMarkdown(db, { companyId: company.a, originKind: "business_campaign_chat", originId: null })).toBe("");
  });
});
