import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  departmentAgents,
  departmentStandingRules,
  departments,
} from "@paperclipai/db";
import { errorHandler } from "../middleware/error-handler.js";
import { agentIntegrationRoutes } from "../routes/agent-integrations.js";
import { composeAgentRunBrief, deliverAgentRunBrief } from "../services/agent-integration-run-brief.js";
import { agentIntegrationService } from "../services/agent-integrations.js";
import {
  ROOM_RULES_BRIEF_INTRO,
  ROOM_RULES_BRIEF_LIMITS,
  ROOM_RULES_BRIEF_TITLE,
  composeRoomRulesBrief,
  roomRulesBriefFor,
} from "../services/departments/room-rules-brief.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork: the active standing rules of an agent's rooms reach every run of the
 * agent as the second part of its run brief (plan §5.3, §7.6).
 */
const COMPANY = "9af4bf50-a10d-4ad1-a84d-d6db0045fb03";
const departmentsPath = (companyId: string) => `GET /api/companies/${companyId}/departments`;
/** The closing line of a cut list. */
const closing = (omitted: number) =>
  `Burada olmayan ${omitted} kuralı ${departmentsPath(COMPANY)} yanıtında, odanın standingRules alanında bulursun.`;

/** The rule texts the part lists, in order. */
function listed(text: string | null): string[] {
  return (text ?? "").split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
}

/** The room headings the part shows, in order. */
function headings(text: string | null): string[] {
  return (text ?? "").split("\n").filter((line) => line.startsWith("### ")).map((line) => line.slice(4));
}

/** One room's block: its heading line up to the next blank line. */
function roomBlock(text: string | null, name: string): string {
  const start = (text ?? "").indexOf(`### ${name}\n`);
  if (start < 0) return "";
  const end = (text ?? "").indexOf("\n\n", start);
  return (text ?? "").slice(start, end < 0 ? undefined : end);
}

describe("room rules part of the run brief", () => {
  it("is empty without rooms or without a rule that is on", () => {
    expect(composeRoomRulesBrief(COMPANY, [])).toEqual({ text: null, total: 0, shown: 0 });
    expect(composeRoomRulesBrief(COMPANY, [
      { name: "Teknoloji", rules: [] },
      { name: "Boş", rules: [{ body: "  \n  " }] },
    ])).toEqual({ text: null, total: 0, shown: 0 });
    expect(composeAgentRunBrief({ permissions: null, roomRules: null })).toBeNull();
  });

  it("groups the rules by room, oldest first and newest last, under a plain Turkish heading", () => {
    const rooms = [
      { name: "Yönetim ofisi", rules: [{ body: "Premium kullanıcıya teklif yok." }] },
      {
        name: "  Teknoloji \n",
        rules: [
          { body: "Sunucu güncellemeleri izinli saat penceresinde yapılır.\n\nBir okuma hatasından sonra bir kez tekrar denenir." },
          { body: "  QA'den geçmiş Control Center panel dilimleri canlıya çıkar.  " },
        ],
      },
    ];
    const brief = composeRoomRulesBrief(COMPANY, rooms);
    expect(brief).toEqual({
      total: 3,
      shown: 3,
      text: [
        "## Odanın kalıcı kuralları",
        "",
        ROOM_RULES_BRIEF_INTRO,
        "",
        "### Yönetim ofisi",
        "- Premium kullanıcıya teklif yok.",
        "",
        "### Teknoloji",
        "- Sunucu güncellemeleri izinli saat penceresinde yapılır.",
        "  Bir okuma hatasından sonra bir kez tekrar denenir.",
        "- QA'den geçmiş Control Center panel dilimleri canlıya çıkar.",
      ].join("\n"),
    });
    expect(ROOM_RULES_BRIEF_TITLE).toBe("## Odanın kalıcı kuralları");
    // Plain words in the "sen" register: follow the rules, act on what they allow, ask on a conflict.
    expect(ROOM_RULES_BRIEF_INTRO).toContain("Her işte bu kurallara uy");
    expect(ROOM_RULES_BRIEF_INTRO).toContain("sıkı olana uy");
    // The limits no rule lifts (plan §5.3 "Değişmeyen sınırlar", §7.6) always need a decision.
    expect(ROOM_RULES_BRIEF_INTRO).toContain("Kurallar şu sınırları değiştirmez; bunlarda kural ne derse desin önce karar iste:");
    for (const limit of [
      "para harcamak",
      "canlı sistemde veri ya da kaynak silmek",
      "ölçek büyütmek",
      "gizliliği etkileyen işler",
      "yeni erişim açmak",
      "App Review'a gönderim ve mağazada yayın",
    ]) {
      expect(ROOM_RULES_BRIEF_INTRO).toContain(limit);
    }
    // Nothing is cut, so nothing points elsewhere; the same rules always give the same text.
    expect(brief.text).not.toContain("GET /api");
    expect(composeRoomRulesBrief(COMPANY, rooms)).toEqual(brief);
  });

  it("joins the permission summary and the room rules into one run text, each left out when empty", () => {
    expect(composeAgentRunBrief({ permissions: "## Yetkilerin\n\n- A", roomRules: "## Odanın kalıcı kuralları\n\n- B" }))
      .toBe("## Yetkilerin\n\n- A\n\n## Odanın kalıcı kuralları\n\n- B");
    expect(composeAgentRunBrief({ permissions: "## Yetkilerin\n\n- A", roomRules: null })).toBe("## Yetkilerin\n\n- A");
    expect(composeAgentRunBrief({ permissions: "  ", roomRules: "## Odanın kalıcı kuralları\n\n- B" }))
      .toBe("## Odanın kalıcı kuralları\n\n- B");
  });

  it("shows at most 30 rules: the newest, then says how many older ones are left out and where they are", () => {
    const rules = Array.from({ length: 35 }, (_, index) => ({ body: `Kural ${index + 1}.` }));
    const brief = composeRoomRulesBrief(COMPANY, [{ name: "Teknoloji", rules }]);
    expect(ROOM_RULES_BRIEF_LIMITS.rules).toBe(30);
    expect(brief.total).toBe(35);
    expect(brief.shown).toBe(30);
    expect(listed(brief.text)).toEqual(rules.slice(5).map((rule) => rule.body));
    // The room says how many of its older rules are left out; the closing line says where they are.
    expect(brief.text!.endsWith(
      `- Kural 35.\nYer kalmadığı için bu odanın 5 eski kuralı burada yok.\n\n${closing(5)}`,
    )).toBe(true);
  });

  it("stays within about 4000 characters with whole rules, keeping the newest", () => {
    const rules = Array.from({ length: 10 }, (_, index) => ({ body: `${index + 1}. ${"uzun bir kural metni ".repeat(30).trim()}` }));
    const brief = composeRoomRulesBrief(COMPANY, [{ name: "Teknoloji", rules }]);
    expect(ROOM_RULES_BRIEF_LIMITS.chars).toBe(4000);
    expect(brief.text!.length).toBeLessThanOrEqual(4000);
    expect(brief.shown).toBeGreaterThan(0);
    expect(brief.shown).toBeLessThan(10);
    expect(listed(brief.text)).toEqual(rules.slice(10 - brief.shown).map((rule) => rule.body));
    expect(brief.text).toContain(`Yer kalmadığı için bu odanın ${10 - brief.shown} eski kuralı burada yok.`);
    expect(brief.text).toContain(closing(10 - brief.shown));
  });

  it("keeps every room's heading when long rules fill the space, and calls a room's only rule not 'eski'", () => {
    // Two rooms, each with one rule as long as the API allows: only one fits next to the other.
    const long = (word: string) => ({ body: `${word} ${"kural metni ".repeat(200)}`.trim().slice(0, 2000) });
    const brief = composeRoomRulesBrief(COMPANY, [
      { name: "Teknoloji", rules: [long("Teknoloji")] },
      { name: "Pazarlama ve büyüme", rules: [long("Pazarlama")] },
    ]);
    expect(brief).toMatchObject({ total: 2, shown: 1 });
    expect(brief.text!.length).toBeLessThanOrEqual(ROOM_RULES_BRIEF_LIMITS.chars);
    expect(headings(brief.text)).toEqual(["Teknoloji", "Pazarlama ve büyüme"]);
    expect(listed(brief.text)).toHaveLength(1);
    expect(listed(brief.text)[0]!.startsWith("Teknoloji ")).toBe(true);
    // The room whose only (and newest) rule is out still tells the agent its rules apply.
    expect(roomBlock(brief.text, "Pazarlama ve büyüme")).toBe(
      "### Pazarlama ve büyüme\nYer kalmadığı için bu odanın 1 kuralı burada yok.",
    );
    expect(brief.text).not.toContain("eski kural");
    expect(brief.text!.endsWith(closing(1))).toBe(true);

    // Room A: two short rules and a long newest one; room B: one long rule. B keeps its heading.
    const mixed = composeRoomRulesBrief(COMPANY, [
      { name: "Teknoloji", rules: [{ body: "Kısa kural 1." }, { body: "Kısa kural 2." }, long("Teknoloji")] },
      { name: "Pazarlama ve büyüme", rules: [long("Pazarlama")] },
    ]);
    expect(mixed).toMatchObject({ total: 4, shown: 3 });
    expect(mixed.text!.length).toBeLessThanOrEqual(ROOM_RULES_BRIEF_LIMITS.chars);
    expect(headings(mixed.text)).toEqual(["Teknoloji", "Pazarlama ve büyüme"]);
    expect(listed(mixed.text).slice(0, 2)).toEqual(["Kısa kural 1.", "Kısa kural 2."]);
    expect(roomBlock(mixed.text, "Teknoloji")).not.toContain("Yer kalmadığı");
    expect(roomBlock(mixed.text, "Pazarlama ve büyüme")).toBe(
      "### Pazarlama ve büyüme\nYer kalmadığı için bu odanın 1 kuralı burada yok.",
    );
    expect(mixed.text!.endsWith(closing(1))).toBe(true);
  });

  it("names left-out rooms by count only when even the room headings do not fit", () => {
    const rooms = Array.from({ length: 40 }, (_, index) => ({
      name: `${String(index + 1).padStart(2, "0")} ${"Uzun oda adı ".repeat(10)}`.slice(0, 80),
      rules: [{ body: `Oda ${index + 1} kuralı.` }],
    }));
    const brief = composeRoomRulesBrief(COMPANY, rooms);
    expect(brief.text!.length).toBeLessThanOrEqual(ROOM_RULES_BRIEF_LIMITS.chars);
    const shownRooms = headings(brief.text);
    expect(shownRooms.length).toBeGreaterThan(0);
    expect(shownRooms.length).toBeLessThan(40);
    // The first rooms in room order are listed; the rest are counted in the closing line.
    expect(shownRooms).toEqual(rooms.slice(0, shownRooms.length).map((room) => room.name.trim()));
    expect(brief.total).toBe(40);
    expect(brief.text).toContain(`Yer kalmadığı için ${40 - shownRooms.length} odanın kuralları burada hiç yok.`);
    expect(brief.text!.endsWith(closing(40 - brief.shown))).toBe(true);
  });

  it("lets every room show its newest rules when the list is cut", () => {
    const teknoloji = Array.from({ length: 40 }, (_, index) => ({ body: `Teknoloji kuralı ${index + 1}.` }));
    const brief = composeRoomRulesBrief(COMPANY, [
      { name: "Teknoloji", rules: teknoloji },
      { name: "Yönetim ofisi", rules: [{ body: "Yönetim kuralı 1." }, { body: "Yönetim kuralı 2." }] },
    ]);
    expect(brief).toMatchObject({ total: 42, shown: 30 });
    expect(listed(brief.text)).toEqual([
      ...teknoloji.slice(12).map((rule) => rule.body),
      "Yönetim kuralı 1.",
      "Yönetim kuralı 2.",
    ]);
    expect(roomBlock(brief.text, "Teknoloji").endsWith("Yer kalmadığı için bu odanın 12 eski kuralı burada yok.")).toBe(true);
    expect(roomBlock(brief.text, "Yönetim ofisi")).not.toContain("Yer kalmadığı");
    expect(brief.text!.endsWith(closing(12))).toBe(true);
  });

  it("cuts a stored rule or room name longer than the API allows, and still says rules exist when none fits", () => {
    const long = composeRoomRulesBrief(COMPANY, [{ name: `Teknoloji ${"x".repeat(200)}`, rules: [{ body: "a".repeat(2500) }] }]);
    const [item] = listed(long.text);
    expect(item!.length).toBe(ROOM_RULES_BRIEF_LIMITS.ruleChars);
    expect(item!.endsWith("…")).toBe(true);
    const [name] = headings(long.text);
    expect(name!.length).toBe(80);
    expect(name!.endsWith("…")).toBe(true);

    const none = composeRoomRulesBrief(
      COMPANY,
      [{ name: "Teknoloji", rules: [{ body: "Bir kural." }, { body: "İkinci kural." }] }],
      { rules: 30, chars: 100, ruleChars: 2000 },
    );
    expect(none).toMatchObject({ total: 2, shown: 0 });
    expect(listed(none.text)).toEqual([]);
    expect(none.text).toContain(`Yer kalmadığı için 1 odanın kuralları burada hiç yok. ${closing(2)}`);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("room rules in every run of the room's agents", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const secretsTmpDir = path.join(os.tmpdir(), `paperclip-room-rules-brief-${randomUUID()}`);

  const companyA = randomUUID();
  const companyB = randomUUID();
  const companyC = randomUUID();
  const owner = `u-${randomUUID()}`;
  const ids = {
    engineer: randomUUID(),
    coordinator: randomUUID(),
    outsider: randomUUID(),
    otherCompanyAgent: randomUUID(),
    noRoomsAgent: randomUUID(),
  };
  const rule = {
    server: "Sunucu güncellemeleri izinli saat penceresinde yapılır.",
    off: "Kapatılan kural: her işte önce sor.",
    backend: "QA'den geçmiş küçük backend düzeltmeleri canlıya çıkar.",
    push: "Yerel saatle gece yarısından sonra bildirim gönderilmez.",
    premium: "Premium kullanıcıya teklif yok.",
    onboarding: "Onboarding ekranlarına dokunulmaz.",
    archivedRoom: "Arşivlenmiş odanın kuralı.",
    otherCompany: "Başka şirketin kuralı.",
  };
  let serverRuleId = "";
  let teknolojiId = "";

  function app() {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      req.actor = {
        type: "board",
        source: "session",
        userId: owner,
        companyIds: [companyA, companyC],
        memberships: [
          { companyId: companyA, membershipRole: "owner", status: "active" },
          { companyId: companyC, membershipRole: "owner", status: "active" },
        ],
        isInstanceAdmin: false,
      };
      next();
    });
    server.use("/api", agentIntegrationRoutes(db));
    server.use(errorHandler);
    return server;
  }

  async function seedRoom(input: {
    companyId: string;
    key: string;
    name: string;
    sortOrder: number;
    leadAgentId?: string;
    agentIds?: string[];
    archived?: boolean;
    rules: Array<{ body: string; at: string; off?: boolean }>;
  }) {
    const [room] = await db.insert(departments).values({
      companyId: input.companyId,
      key: input.key,
      name: input.name,
      sortOrder: input.sortOrder,
      leadAgentId: input.leadAgentId ?? null,
      archivedAt: input.archived ? new Date("2026-11-10T09:00:00Z") : null,
    }).returning();
    for (const agentId of input.agentIds ?? []) {
      await db.insert(departmentAgents).values({ companyId: input.companyId, departmentId: room!.id, agentId });
    }
    const ruleIds: string[] = [];
    for (const item of input.rules) {
      const at = new Date(item.at);
      const [row] = await db.insert(departmentStandingRules).values({
        companyId: input.companyId,
        departmentId: room!.id,
        body: item.body,
        createdByUserId: owner,
        createdAt: at,
        archivedAt: item.off ? at : null,
      }).returning();
      ruleIds.push(row!.id);
    }
    return { room: room!, ruleIds };
  }

  beforeAll(async () => {
    mkdirSync(secretsTmpDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(secretsTmpDir, "master.key");
    const started = await startEmbeddedPostgresTestDatabase("paperclip-room-rules-brief-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyA, name: "Rooms", issuePrefix: `R${companyA.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyB, name: "Other rooms", issuePrefix: `S${companyB.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyC, name: "No rooms", issuePrefix: `T${companyC.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values({ id: owner, name: "Owner", email: "owner@example.test", createdAt: now, updatedAt: now });
    await db.insert(companyMemberships).values([
      { companyId: companyA, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
      { companyId: companyC, principalType: "user", principalId: owner, status: "active", membershipRole: "owner" },
    ]);
    const agent = (id: string, companyId: string, name: string) => ({
      id, companyId, name, role: "engineer", status: "idle", adapterType: "process", adapterConfig: { command: "echo" },
    });
    await db.insert(agents).values([
      agent(ids.engineer, companyA, "BackendEngineer"),
      agent(ids.coordinator, companyA, "Genel Koordinatör"),
      agent(ids.outsider, companyA, "Outsider"),
      agent(ids.otherCompanyAgent, companyB, "Other company agent"),
      agent(ids.noRoomsAgent, companyC, "No rooms agent"),
    ]);
    // The coordinator leads Yönetim ofisi without being listed among its agents.
    await seedRoom({
      companyId: companyA, key: "yonetim", name: "Yönetim ofisi", sortOrder: 0, leadAgentId: ids.coordinator,
      rules: [{ body: rule.premium, at: "2026-11-01T09:00:00Z" }, { body: rule.onboarding, at: "2026-11-02T09:00:00Z" }],
    });
    // The engineer works in Teknoloji (one rule switched off) and leads Pazarlama.
    const teknoloji = await seedRoom({
      companyId: companyA, key: "teknoloji", name: "Teknoloji", sortOrder: 1, agentIds: [ids.engineer],
      rules: [
        { body: rule.backend, at: "2026-11-05T09:00:00Z" },
        { body: rule.off, at: "2026-11-04T09:00:00Z", off: true },
        { body: rule.server, at: "2026-11-03T09:00:00Z" },
      ],
    });
    teknolojiId = teknoloji.room.id;
    serverRuleId = teknoloji.ruleIds[2]!;
    await seedRoom({
      companyId: companyA, key: "pazarlama", name: "Pazarlama ve büyüme", sortOrder: 2, leadAgentId: ids.engineer,
      rules: [{ body: rule.push, at: "2026-11-06T09:00:00Z" }],
    });
    // An archived room the engineer still leads, and another company's room naming the engineer as lead.
    await seedRoom({
      companyId: companyA, key: "eski", name: "Eski oda", sortOrder: 3, leadAgentId: ids.engineer, archived: true,
      rules: [{ body: rule.archivedRoom, at: "2026-11-07T09:00:00Z" }],
    });
    await seedRoom({
      companyId: companyB, key: "teknoloji", name: "Başka şirket", sortOrder: 0, leadAgentId: ids.engineer,
      agentIds: [ids.otherCompanyAgent],
      rules: [{ body: rule.otherCompany, at: "2026-11-08T09:00:00Z" }],
    });
  }, 60_000);

  afterAll(async () => {
    await stopDb?.();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(secretsTmpDir, { recursive: true, force: true });
  });

  it("lists the active rules of the rooms the agent works in and leads, in room order, and nothing else", async () => {
    const engineer = await roomRulesBriefFor(db, companyA, ids.engineer);
    expect(engineer).toEqual({
      total: 3,
      shown: 3,
      text: [
        ROOM_RULES_BRIEF_TITLE,
        "",
        ROOM_RULES_BRIEF_INTRO,
        "",
        "### Teknoloji",
        `- ${rule.server}`,
        `- ${rule.backend}`,
        "",
        "### Pazarlama ve büyüme",
        `- ${rule.push}`,
      ].join("\n"),
    });
    // Switched-off rules, archived rooms, other rooms and other companies stay out; no people, ids or dates.
    for (const left of [rule.off, rule.archivedRoom, rule.otherCompany, rule.premium, owner, companyB, "2026"]) {
      expect(engineer.text).not.toContain(left);
    }
    // A room lead gets its room's rules even when it is not listed among the room's agents.
    expect(listed((await roomRulesBriefFor(db, companyA, ids.coordinator)).text)).toEqual([rule.premium, rule.onboarding]);
    // An agent outside every room, an agent asked for under another company, and a company without rooms get nothing.
    expect(await roomRulesBriefFor(db, companyA, ids.outsider)).toEqual({ text: null, total: 0, shown: 0 });
    expect(await roomRulesBriefFor(db, companyB, ids.engineer)).toEqual({ text: null, total: 0, shown: 0 });
    expect(await roomRulesBriefFor(db, companyC, ids.noRoomsAgent)).toEqual({ text: null, total: 0, shown: 0 });
    expect(await roomRulesBriefFor(db, companyA, "not-a-uuid")).toEqual({ text: null, total: 0, shown: 0 });
    // The same rules give the same text.
    expect(await roomRulesBriefFor(db, companyA, ids.engineer)).toEqual(engineer);
  });

  it("shows on the brief endpoint exactly the text the agent's runs get", async () => {
    const rules = (await roomRulesBriefFor(db, companyA, ids.engineer)).text!;
    // Rules alone while the agent holds no permission; the field names stay the same.
    const rulesOnly = await request(app()).get(`/api/agents/${ids.engineer}/integrations/brief`);
    expect(rulesOnly.status, rulesOnly.text).toBe(200);
    expect(Object.keys(rulesOnly.body).sort()).toEqual(["agentId", "agentName", "companyId", "systems", "text"]);
    expect(rulesOnly.body).toEqual({ companyId: companyA, agentId: ids.engineer, agentName: "BackendEngineer", text: rules, systems: 0 });

    // With a permission: the summary first, then the rules.
    await agentIntegrationService(db).grant({ companyId: companyA, agentId: ids.engineer, key: "adapty", values: {}, actorUserId: owner });
    const permissions = (await agentIntegrationService(db).briefFor(companyA, ids.engineer)).text!;
    const both = await request(app()).get(`/api/agents/${ids.engineer}/integrations/brief`);
    expect(both.status, both.text).toBe(200);
    expect(both.body.systems).toBe(1);
    expect(both.body.text).toBe(`${permissions}\n\n${rules}`);
    expect(both.body.text.indexOf("## Yetkilerin")).toBe(0);

    // A timer run of the agent gets the same text as its task context.
    const context: Record<string, unknown> = { paperclipWake: { connectionInstructions: null } };
    const delivered = await deliverAgentRunBrief(db, { companyId: companyA, agentId: ids.engineer, native: false }, { context, runtimeConfig: {} });
    expect(delivered.carrier).toBe("task_context");
    expect(context.paperclipTaskMarkdown).toBe(both.body.text);
    expect(context.paperclipTaskMarkdownCompact).toBe(both.body.text);
    expect(context.paperclipWake).toEqual({ connectionInstructions: null });

    // An agent of a company without rooms keeps the permission summary alone, as before.
    await agentIntegrationService(db).grant({ companyId: companyC, agentId: ids.noRoomsAgent, key: "adapty", values: {}, actorUserId: owner });
    const noRooms = await request(app()).get(`/api/agents/${ids.noRoomsAgent}/integrations/brief`);
    expect(noRooms.status, noRooms.text).toBe(200);
    expect(noRooms.body.text).toBe((await agentIntegrationService(db).briefFor(companyC, ids.noRoomsAgent)).text);
    expect(noRooms.body.text).not.toContain(ROOM_RULES_BRIEF_TITLE);
    // An agent without permissions and rooms: nothing.
    const outsider = await request(app()).get(`/api/agents/${ids.outsider}/integrations/brief`);
    expect(outsider.body).toMatchObject({ text: null, systems: 0 });
    // Another company's agent is not found.
    expect((await request(app()).get(`/api/agents/${ids.otherCompanyAgent}/integrations/brief`)).status).toBe(404);
  });

  it("follows the room's switches: a rule switched off leaves the next run, a new rule comes last", async () => {
    const before = (await roomRulesBriefFor(db, companyA, ids.engineer)).text!;
    await db.update(departmentStandingRules).set({ archivedAt: new Date() }).where(eq(departmentStandingRules.id, serverRuleId));
    const off = await roomRulesBriefFor(db, companyA, ids.engineer);
    expect(listed(off.text)).toEqual([rule.backend, rule.push]);

    await db.insert(departmentStandingRules).values({
      companyId: companyA, departmentId: teknolojiId, body: "Runner bakımı izin istemez.", createdAt: new Date("2026-11-09T09:00:00Z"),
    });
    await db.update(departmentStandingRules).set({ archivedAt: null }).where(eq(departmentStandingRules.id, serverRuleId));
    const back = await roomRulesBriefFor(db, companyA, ids.engineer);
    expect(listed(back.text)).toEqual([rule.server, rule.backend, "Runner bakımı izin istemez.", rule.push]);
    expect(back.text).not.toBe(before);

    const context: Record<string, unknown> = {};
    await deliverAgentRunBrief(db, { companyId: companyA, agentId: ids.engineer, native: false }, { context, runtimeConfig: {} });
    expect(context.paperclipTaskMarkdown as string).toContain(back.text!);
  });
});
