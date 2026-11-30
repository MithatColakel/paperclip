import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, isNull } from "drizzle-orm";
import { agents, companies, createDb, departments } from "@paperclipai/db";
import { deliverAgentRunBrief } from "../services/agent-integration-run-brief.js";
import { CHAT_BRIEF_MEMBER_TEXT, CHAT_BRIEF_TEXT, CHAT_BRIEF_TITLE, chatBriefFor } from "../services/departments/chat-brief.js";
import {
  CHAT_LANE_COORDINATOR_DEFAULT_SLOTS,
  CHAT_LANE_DEFAULT_SLOTS,
  CHAT_LANE_MAX_SLOTS,
  chatLanePolicyResolver,
  chatLaneSlotsFor,
  chatLaneSupported,
  effectiveChatLanePolicy,
  isChatCoordinator,
} from "../services/departments/chat-lane.js";
import { departmentService } from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (chat lane, plan §7.13, decision 28): the fork policy that turns an
 * agent's chat lane on, and the chat part of the run brief (§7.12–§7.14).
 */

const slotsOf = (heartbeat: Record<string, unknown> | undefined, coordinator = false) =>
  chatLaneSlotsFor({ runtimeConfig: heartbeat === undefined ? {} : { heartbeat } }, coordinator);

describe("chat slots of an agent", () => {
  it("gives a coordinator one chat slot and any other agent none when the agent sets none", () => {
    expect(CHAT_LANE_COORDINATOR_DEFAULT_SLOTS).toBe(1);
    expect(CHAT_LANE_DEFAULT_SLOTS).toBe(0);
    expect(slotsOf(undefined, true)).toBe(1);
    expect(slotsOf({}, true)).toBe(1);
    expect(chatLaneSlotsFor({ runtimeConfig: null }, true)).toBe(1);
    expect(chatLaneSlotsFor({ runtimeConfig: { heartbeat: "on" } }, true)).toBe(1);
    expect(slotsOf(undefined)).toBe(0);
    expect(slotsOf({})).toBe(0);
    expect(chatLaneSlotsFor({ runtimeConfig: null }, false)).toBe(0);
  });

  it("takes the override 0, 1 or 2 for any agent, floors it and keeps it within 0–2", () => {
    expect(CHAT_LANE_MAX_SLOTS).toBe(2);
    for (const coordinator of [true, false]) {
      expect(slotsOf({ maxConcurrentChatRuns: 0 }, coordinator)).toBe(0);
      expect(slotsOf({ maxConcurrentChatRuns: 1 }, coordinator)).toBe(1);
      expect(slotsOf({ maxConcurrentChatRuns: 2 }, coordinator)).toBe(2);
      expect(slotsOf({ maxConcurrentChatRuns: 1.8 }, coordinator)).toBe(1);
      expect(slotsOf({ maxConcurrentChatRuns: 7 }, coordinator)).toBe(2);
      expect(slotsOf({ maxConcurrentChatRuns: -3 }, coordinator)).toBe(0);
    }
  });

  it("reads a value that is not a finite number as unset", () => {
    expect(slotsOf({ maxConcurrentChatRuns: "2" }, true)).toBe(1);
    expect(slotsOf({ maxConcurrentChatRuns: Number.NaN }, true)).toBe(1);
    expect(slotsOf({ maxConcurrentChatRuns: Number.POSITIVE_INFINITY }, true)).toBe(1);
    expect(slotsOf({ maxConcurrentChatRuns: null }, true)).toBe(1);
    expect(slotsOf({ maxConcurrentChatRuns: "2" })).toBe(0);
  });

  it("counts an agent with role pm and the lead of an active room as coordinators", () => {
    const leadAgentIds = new Set(["lead-1"]);
    expect(isChatCoordinator({ id: "pm-1", role: "pm" }, { leadAgentIds })).toBe(true);
    expect(isChatCoordinator({ id: "lead-1", role: "general" }, { leadAgentIds })).toBe(true);
    expect(isChatCoordinator({ id: "designer-1", role: "designer" }, { leadAgentIds })).toBe(false);
    expect(isChatCoordinator({ id: "engineer-1", role: null }, { leadAgentIds })).toBe(false);
  });

  it("gives no lane to a runner provider that holds one external turn", () => {
    expect(chatLaneSupported({ adapterType: "paperclip_runner", adapterConfig: { provider: "grok_bot" } })).toBe(false);
    expect(chatLaneSupported({ adapterType: "paperclip_runner", adapterConfig: { provider: "openai_dot" } })).toBe(false);
    expect(chatLaneSupported({ adapterType: "paperclip_runner", adapterConfig: { provider: "muse" } })).toBe(false);
    expect(chatLaneSupported({ adapterType: "paperclip_runner", adapterConfig: { provider: "codex" } })).toBe(true);
    expect(chatLaneSupported({ adapterType: "claude_local", adapterConfig: {} })).toBe(true);
  });
});

describe("the one lane rule dispatch and the Agent work page share", () => {
  const agentWith = (adapterConfig: unknown, heartbeat?: Record<string, unknown>, role = "engineer", id = "agent-1") => ({
    id,
    role,
    adapterType: "paperclip_runner",
    adapterConfig,
    runtimeConfig: heartbeat ? { heartbeat } : {},
  });
  const rooms = { enabled: true, leadAgentIds: new Set(["lead-1"]) };
  const noRooms = { enabled: false, leadAgentIds: new Set(["lead-1"]) };

  it("is off without rooms and for a single-turn provider, else on with the agent's chat slots", () => {
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }, undefined, "pm"), noRooms)).toEqual({ enabled: false, chatSlots: 0 });
    expect(effectiveChatLanePolicy(agentWith({ provider: "muse" }, undefined, "pm"), rooms)).toEqual({ enabled: false, chatSlots: 0 });
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }, undefined, "pm"), rooms)).toEqual({ enabled: true, chatSlots: 1 });
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }, undefined, "general", "lead-1"), rooms)).toEqual({ enabled: true, chatSlots: 1 });
    // Any other agent: its person-started runs go first but use its normal slots.
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }), rooms)).toEqual({ enabled: true, chatSlots: 0 });
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }, { maxConcurrentChatRuns: 1 }), rooms)).toEqual({ enabled: true, chatSlots: 1 });
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }, { maxConcurrentChatRuns: 0 }, "pm"), rooms)).toEqual({ enabled: true, chatSlots: 0 });
    expect(effectiveChatLanePolicy(agentWith({ provider: "codex" }, { maxConcurrentChatRuns: 2 }), rooms)).toEqual({ enabled: true, chatSlots: 2 });
  });
});

describe("chat rules text", () => {
  it("is the fixed Turkish part under its own heading, in a coordinator's and a member's version", () => {
    expect(CHAT_BRIEF_TITLE).toBe("## Sohbet kuralları");
    for (const text of [CHAT_BRIEF_TEXT, CHAT_BRIEF_MEMBER_TEXT]) {
      expect(text.split("\n")[0]).toBe(CHAT_BRIEF_TITLE);
      expect(text.split("\n").at(-1)).toBe("Ayrıntı: paperclip becerisi, references/agent-chat.md.");
      for (const route of [
        "GET /api/companies/{companyId}/issues",
        "GET /api/companies/{companyId}/departments",
        "GET /api/companies/{companyId}/roadmap",
        "GET /api/companies/{companyId}/flow-waits",
      ]) {
        expect(text).toContain(route);
      }
      expect(text).toContain("Sor (Ask) modunda hiçbir şey değiştirme; yalnız oku ve cevapla.");
    }
    for (const route of [
      "PUT /api/issues/{issueId}/roadmap-item",
      "POST /api/design-screens/{screenId}/comments",
      "GET /api/projects/{projectId}/design-screens",
      "POST /api/companies/{companyId}/creative-items",
      "POST /api/companies/{companyId}/roadmap-items",
    ]) {
      expect(CHAT_BRIEF_TEXT).toContain(route);
      // Only a coordinator opens tasks, pieces, releases or screen proposals from a chat.
      expect(CHAT_BRIEF_MEMBER_TEXT).not.toContain(route);
    }
    expect(CHAT_BRIEF_TEXT).toContain("Kişi açıkça bir iş isterse görevi bu turda aç; ayrıca onay kartı açma.");
    expect(CHAT_BRIEF_TEXT).toContain("Koordinatör (PM ya da oda yöneticisi) yapım işini kendinde tutmaz; sonucu yayından önce onaylar.");
    // The piece is registered for the designer's task, not made by the coordinator.
    expect(CHAT_BRIEF_TEXT).toContain(
      "Ekranı olmayan bir tasarım ya da kreatif iş için ürünün tasarımcısına görev aç; sonra o görevi POST /api/companies/{companyId}/creative-items ile (issueId: o görev, kind: design ya da creative) tasarım ya da kreatif iş olarak kaydet.",
    );
    expect(CHAT_BRIEF_MEMBER_TEXT).toContain("Bu sohbette görev açma, görev atama ve ekran sohbetine yazma.");
    expect(CHAT_BRIEF_MEMBER_TEXT).not.toContain("görevi bu turda aç");
    // Answer first (owner, 2026-11-30): read only what the answer needs; a question starts no work; unasked work is proposed.
    for (const text of [CHAT_BRIEF_TEXT, CHAT_BRIEF_MEMBER_TEXT]) {
      expect(text).toContain("gerekirse yalnız cevap için gereken bilgiyi Paperclip'ten oku");
      expect(text).toContain("Bir soruyu cevaplamak için görev açma, dosya değiştirme ya da iş başlatma.");
    }
    expect(CHAT_BRIEF_TEXT).toContain(
      "Kişi bir iş istemedi ama sen bir işin gerektiğini düşünüyorsan başlatma: iki üç satırlık planı yaz ve onay kartı aç; kişi tek tuşla onaylarsa görevi aç.",
    );
    expect(CHAT_BRIEF_MEMBER_TEXT).not.toContain("onay kartı aç; kişi tek tuşla onaylarsa");
  });

  it("carries no clock, id or name, so every chat turn reads the same text", () => {
    for (const text of [CHAT_BRIEF_TEXT, CHAT_BRIEF_MEMBER_TEXT]) {
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
      expect(text).not.toMatch(/\b20\d\d-\d\d-\d\d\b/);
      expect(text).not.toMatch(/\d{1,2}:\d\d/);
      expect(text).not.toContain("{{");
    }
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("chat lane policy and the chat part of the run brief", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;
  const withRooms = randomUUID();
  const withoutRooms = randomUUID();
  const ids = {
    pm: randomUUID(),
    designer: randomUUID(),
    none: randomUUID(),
    two: randomUUID(),
    tooMany: randomUUID(),
    grok: randomUUID(),
    plain: randomUUID(),
    backend: randomUUID(),
    lead: randomUUID(),
  };
  const rows = new Map<string, typeof agents.$inferSelect>();

  beforeAll(async () => {
    const started = await startEmbeddedPostgresTestDatabase("paperclip-departments-chat-lane-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    await db.insert(companies).values([
      { id: withRooms, name: "With rooms", issuePrefix: `C${withRooms.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: withoutRooms, name: "Without rooms", issuePrefix: `N${withoutRooms.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    const inserted = await db.insert(agents).values([
      { id: ids.pm, companyId: withRooms, name: "Project Manager", role: "pm", status: "idle", adapterType: "process" },
      {
        id: ids.designer,
        companyId: withRooms,
        name: "SecurezoneDesigner",
        role: "designer",
        status: "idle",
        adapterType: "claude_local",
        runtimeConfig: { heartbeat: { maxConcurrentRuns: 1, maxConcurrentChatRuns: 1 } },
      },
      { id: ids.none, companyId: withRooms, name: "SecurezoneiOS", role: "engineer", status: "idle", adapterType: "process", runtimeConfig: { heartbeat: { maxConcurrentChatRuns: 0 } } },
      { id: ids.two, companyId: withRooms, name: "PanelEngineer", role: "engineer", status: "idle", adapterType: "process", runtimeConfig: { heartbeat: { maxConcurrentChatRuns: 2 } } },
      { id: ids.tooMany, companyId: withRooms, name: "QA", role: "qa", status: "idle", adapterType: "process", runtimeConfig: { heartbeat: { maxConcurrentChatRuns: 9 } } },
      { id: ids.grok, companyId: withRooms, name: "Grok", role: "general", status: "idle", adapterType: "paperclip_runner", adapterConfig: { provider: "grok_bot" } },
      { id: ids.plain, companyId: withoutRooms, name: "Planner", role: "pm", status: "idle", adapterType: "process" },
      { id: ids.backend, companyId: withRooms, name: "BackendEngineer", role: "engineer", status: "idle", adapterType: "process", runtimeConfig: { heartbeat: { maxConcurrentRuns: 2 } } },
      { id: ids.lead, companyId: withRooms, name: "Uygulama Yöneticisi", role: "general", status: "idle", adapterType: "process" },
    ]).returning();
    for (const row of inserted) rows.set(row.id, row);
    await departmentService(db).applyPreset(withRooms, {
      preset: "app_company",
      leads: [{ roomKey: "teknoloji", agentId: ids.lead }],
    });
  }, 60_000);

  afterAll(async () => {
    await stopDb?.();
  });

  const agent = (id: string) => rows.get(id)!;

  it("turns the lane on in a company with rooms, with the agent's chat slots", async () => {
    const resolve = chatLanePolicyResolver(db);
    // Coordinators (role pm, or a room's lead) get one chat slot by default.
    expect(await resolve(agent(ids.pm))).toEqual({ enabled: true, chatSlots: 1 });
    expect(await resolve(agent(ids.lead))).toEqual({ enabled: true, chatSlots: 1 });
    // Any other agent gets none by default: a person's run goes first but stays within its limit.
    expect(await resolve(agent(ids.backend))).toEqual({ enabled: true, chatSlots: 0 });
    // An operator's override gives one (the designer here) or takes it away (0).
    expect(await resolve(agent(ids.designer))).toEqual({ enabled: true, chatSlots: 1 });
    // Override 0: the person's turn goes first but uses the agent's normal slots.
    expect(await resolve(agent(ids.none))).toEqual({ enabled: true, chatSlots: 0 });
    expect(await resolve(agent(ids.two))).toEqual({ enabled: true, chatSlots: 2 });
    expect(await resolve(agent(ids.tooMany))).toEqual({ enabled: true, chatSlots: 2 });
  });

  it("keeps the lane off without rooms and for a single-turn runner provider", async () => {
    const resolve = chatLanePolicyResolver(db);
    expect(await resolve(agent(ids.plain))).toEqual({ enabled: false, chatSlots: 0 });
    expect(await resolve(agent(ids.grok))).toEqual({ enabled: false, chatSlots: 0 });
  });

  it("keeps the lane off on a read error and never throws", async () => {
    const broken = {
      select: () => {
        throw new Error("database is down");
      },
    } as unknown as typeof db;
    const resolve = chatLanePolicyResolver(broken);
    await expect(resolve(agent(ids.pm))).resolves.toEqual({ enabled: false, chatSlots: 0 });
    // A failed read is not kept: the next pass asks again (and fails the same way here).
    await expect(resolve(agent(ids.pm))).resolves.toEqual({ enabled: false, chatSlots: 0 });
  });

  it("reads whether the company has rooms once per company until the cache expires", async () => {
    let reads = 0;
    const counting = new Proxy(db, {
      get(target, property) {
        if (property === "select") reads += 1;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const cached = chatLanePolicyResolver(counting, { ttlMs: 60_000 });
    expect(await cached(agent(ids.pm))).toEqual({ enabled: true, chatSlots: 1 });
    expect(await cached(agent(ids.two))).toEqual({ enabled: true, chatSlots: 2 });
    expect(reads).toBe(1);

    const archivedAt = new Date();
    await db.update(departments).set({ archivedAt }).where(eq(departments.companyId, withRooms));
    try {
      // Within the cache time the answer stays; a fresh read sees the rooms are gone.
      expect(await cached(agent(ids.pm))).toEqual({ enabled: true, chatSlots: 1 });
      expect(reads).toBe(1);
      expect(await chatLanePolicyResolver(db, { ttlMs: 0 })(agent(ids.pm))).toEqual({ enabled: false, chatSlots: 0 });
      const uncached = chatLanePolicyResolver(counting, { ttlMs: 0 });
      await uncached(agent(ids.pm));
      await uncached(agent(ids.pm));
      expect(reads).toBe(3);
    } finally {
      await db.update(departments).set({ archivedAt: null }).where(eq(departments.companyId, withRooms));
    }
    expect(await db.select().from(departments).where(isNull(departments.archivedAt))).not.toHaveLength(0);
  });

  it("gives the chat part only to chat turns, only in a company with rooms, always the same text", async () => {
    // Coordinators open tasks from a chat; every other agent answers and points to the coordinator.
    expect(await chatBriefFor(db, withRooms, ids.pm)).toBe(CHAT_BRIEF_TEXT);
    expect(await chatBriefFor(db, withRooms, ids.lead)).toBe(CHAT_BRIEF_TEXT);
    expect(await chatBriefFor(db, withRooms, ids.backend)).toBe(CHAT_BRIEF_MEMBER_TEXT);
    expect(await chatBriefFor(db, withRooms, ids.designer)).toBe(CHAT_BRIEF_MEMBER_TEXT);
    // An agent of another company, or no agent at all, is no coordinator here.
    expect(await chatBriefFor(db, withRooms, ids.plain)).toBe(CHAT_BRIEF_MEMBER_TEXT);
    expect(await chatBriefFor(db, withRooms, "not-an-agent")).toBe(CHAT_BRIEF_MEMBER_TEXT);
    expect(await chatBriefFor(db, withoutRooms, ids.plain)).toBeNull();
    expect(await chatBriefFor(db, "not-a-company", ids.pm)).toBeNull();

    const chatTurn = { paperclipTaskMarkdown: "Sohbet" } as Record<string, unknown>;
    const delivered = await deliverAgentRunBrief(db, { companyId: withRooms, agentId: ids.pm, native: false, conversation: true }, { context: chatTurn, runtimeConfig: {} });
    expect(delivered.carrier).toBe("task_context");
    const instructions = delivered.runtimeConfig.paperclipConnectionInstructions as { text: string; digest: string };
    expect(instructions.text.endsWith(CHAT_BRIEF_TEXT)).toBe(true);
    expect(chatTurn.paperclipTaskMarkdown).toBe(`Sohbet\n\n${instructions.text}`);

    // The same chat turn again: the same text and digest.
    const again = await deliverAgentRunBrief(db, { companyId: withRooms, agentId: ids.pm, native: false, conversation: true }, { context: { paperclipTaskMarkdown: "Sohbet" }, runtimeConfig: {} });
    expect(again.runtimeConfig.paperclipConnectionInstructions).toEqual(instructions);

    // A normal run of the same agent: no chat part.
    const normal = { paperclipTaskMarkdown: "Görev" } as Record<string, unknown>;
    const normalRun = await deliverAgentRunBrief(db, { companyId: withRooms, agentId: ids.pm, native: false, conversation: false }, { context: normal, runtimeConfig: {} });
    expect(JSON.stringify(normalRun.runtimeConfig)).not.toContain(CHAT_BRIEF_TITLE);
    expect(String(normal.paperclipTaskMarkdown)).not.toContain(CHAT_BRIEF_TITLE);
    const unspecified = await deliverAgentRunBrief(db, { companyId: withRooms, agentId: ids.pm, native: false }, { context: {}, runtimeConfig: {} });
    expect(JSON.stringify(unspecified.runtimeConfig)).not.toContain(CHAT_BRIEF_TITLE);

    // Another agent's chat turn gets the member rules.
    const memberTurn = { paperclipTaskMarkdown: "Sohbet" } as Record<string, unknown>;
    const member = await deliverAgentRunBrief(db, { companyId: withRooms, agentId: ids.backend, native: false, conversation: true }, { context: memberTurn, runtimeConfig: {} });
    expect((member.runtimeConfig.paperclipConnectionInstructions as { text: string }).text.endsWith(CHAT_BRIEF_MEMBER_TEXT)).toBe(true);

    // A chat turn in a company without rooms gets nothing from this part (and here no brief at all).
    const plain = { paperclipTaskMarkdown: "Sohbet" } as Record<string, unknown>;
    const plainTurn = await deliverAgentRunBrief(db, { companyId: withoutRooms, agentId: ids.plain, native: false, conversation: true }, { context: plain, runtimeConfig: {} });
    expect(plainTurn.carrier).toBe("none");
    expect(plain.paperclipTaskMarkdown).toBe("Sohbet");

    // The native runner carries it in the run's connection instructions.
    const native = await deliverAgentRunBrief(db, { companyId: withRooms, agentId: ids.pm, native: true, conversation: true }, { context: {}, runtimeConfig: {} });
    expect(native.carrier).toBe("runtime_context");
    expect((native.runtimeConfig.paperclipConnectionInstructions as { text: string }).text).toContain(CHAT_BRIEF_TITLE);
  });
});
