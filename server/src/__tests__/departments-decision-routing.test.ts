import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  decisionRoutes,
  issueThreadInteractions,
  issues,
  projects,
} from "@paperclipai/db";
import { lintDecisionCard } from "@paperclipai/shared";
import {
  creativeService,
  decisionRoutingService,
  departmentService,
  performanceService,
  roadmapService,
  releasePlatformFor,
  summarizeMetrics,
} from "../services/departments/index.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const goodCard = {
  question: "Black Friday bildirimi gönderilemezse 1 kez daha deneyelim mi?",
  what: "Cuma 19:00'da SecureField'ı hiç almamış iPhone'lara bildirim gidiyor.",
  why: "Gönderim nadiren hata veriyor; hata olursa kimseye gitmez.",
  ifYes: "Hata olursa 45 dakika içinde bir kez daha denenir.",
  ifNo: "Hata olursa o gün bildirim gitmez.",
};

describe("lintDecisionCard", () => {
  it("lists every missing piece of a card", () => {
    const problems = lintDecisionCard({ kind: "request_confirmation", payload: {}, category: null, card: undefined });
    expect(problems.join(" ")).toContain("decisionCategory");
    expect(problems.join(" ")).toContain("decisionCard");
  });

  it("refuses task numbers, several questions and too many items", () => {
    const problems = lintDecisionCard({
      kind: "request_item_verdicts",
      payload: { items: [1, 2, 3, 4, 5, 6] },
      category: "technical",
      card: { ...goodCard, question: "VPN-931: kernel tonight? last 10 servers?" },
    });
    expect(problems.some((p) => p.includes("task identifier"))).toBe(true);
    expect(problems.some((p) => p.includes("more than one question"))).toBe(true);
    expect(problems.some((p) => p.includes("at most 5 items"))).toBe(true);
  });

  it("asks design and creative cards to show the thing decided", () => {
    const problems = lintDecisionCard({ kind: "request_confirmation", payload: {}, category: "design", card: goodCard });
    expect(problems.some((p) => p.includes("must show what is decided"))).toBe(true);
  });

  it("accepts a short card with its category", () => {
    expect(lintDecisionCard({ kind: "request_confirmation", payload: {}, category: "marketing", card: goodCard })).toEqual([]);
  });
});

describe("release platform and performance helpers", () => {
  it("guesses the platform from the product name unless one is named", () => {
    expect(releasePlatformFor({}, "Securezone iOS")).toBe("ios");
    expect(releasePlatformFor({}, "Securezone macOS")).toBe("macos");
    expect(releasePlatformFor({}, "VPN Platform")).toBe("server");
    expect(releasePlatformFor({}, "Control Center")).toBe("panel");
    expect(releasePlatformFor({ platform: "android" }, "Securezone iOS")).toBe("android");
  });

  it("judges the newest value of each metric against its target", () => {
    const base = {
      id: randomUUID(),
      companyId: randomUUID(),
      subjectKind: "roadmap_item",
      subjectId: randomUUID(),
      unit: null,
      source: null,
      periodStart: null,
      recordedByAgentId: null,
      recordedByUserId: null,
    };
    const summary = summarizeMetrics([
      { ...base, metricKey: "trial_to_paid", label: "Deneme → ücretli", value: 9, target: 12, betterWhen: "higher", periodEnd: "2026-11-25", createdAt: new Date("2026-11-25T10:00:00Z") },
      { ...base, metricKey: "trial_to_paid", label: "Deneme → ücretli", value: 13, target: 12, betterWhen: "higher", periodEnd: "2026-11-26", createdAt: new Date("2026-11-26T10:00:00Z") },
      { ...base, metricKey: "cpi", label: "Yükleme maliyeti", value: 1.4, target: 1.2, betterWhen: "lower", periodEnd: "2026-11-26", createdAt: new Date("2026-11-26T10:00:00Z") },
    ] as never);
    const byKey = new Map(summary.metrics.map((metric) => [metric.metricKey, metric]));
    expect(byKey.get("trial_to_paid")?.value).toBe(13);
    expect(byKey.get("trial_to_paid")?.onTarget).toBe(true);
    expect(byKey.get("cpi")?.onTarget).toBe(false);
    expect(summary.verdict).toBe("mixed");
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("departments, decision routing, roadmap and creative items", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  const companyId = randomUUID();
  const users = { mithat: `u-${randomUUID()}`, berfu: `u-${randomUUID()}`, kero: `u-${randomUUID()}`, salih: `u-${randomUUID()}` };
  const pmId = randomUUID();
  const marketingLeadId = randomUUID();
  const projectId = randomUUID();
  const issueId = randomUUID();

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({
      id: companyId,
      name: "VPN test",
      issuePrefix: `D${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.mithat, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.berfu, status: "active", membershipRole: "operator" },
      { companyId, principalType: "user", principalId: users.kero, status: "active", membershipRole: "admin" },
      { companyId, principalType: "user", principalId: users.salih, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values([
      { id: pmId, companyId, name: "Project Manager", role: "pm", status: "idle" },
      { id: marketingLeadId, companyId, name: "Pazarlama Yöneticisi", role: "pm", status: "running" },
    ]);
    await db.insert(projects).values({ id: projectId, companyId, name: "Securezone iOS" });
    await db.insert(issues).values({
      id: issueId,
      companyId,
      projectId,
      title: "Black Friday push",
      status: "todo",
      priority: "high",
      identifier: "VPN-1",
    });

    await departmentService(db).applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.mithat, role: "decider" },
        { roomKey: "teknoloji", userId: users.mithat, role: "decider" },
        { roomKey: "pazarlama", userId: users.berfu, role: "decider" },
        { roomKey: "pazarlama", userId: users.kero, role: "decider" },
        { roomKey: "kreatif", userId: users.berfu, role: "decider" },
        { roomKey: "kreatif", userId: users.kero, role: "decider" },
        { roomKey: "kreatif", userId: users.salih, role: "member" },
      ],
      leads: [{ roomKey: "pazarlama", agentId: marketingLeadId }],
    });
  }, 30_000);

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  it("builds the four rooms and routes each decision type to its people", async () => {
    const depts = departmentService(db);
    const list = await depts.list(companyId);
    expect(list.enabled).toBe(true);
    expect(list.departments.map((d) => d.key)).toEqual(["yonetim", "teknoloji", "pazarlama", "kreatif"]);
    const marketing = await depts.resolveRoutingTarget(companyId, { category: "pricing" });
    expect(marketing.department?.key).toBe("pazarlama");
    expect(new Set(marketing.deciderUserIds)).toEqual(new Set([users.berfu, users.kero]));
    const technical = await depts.resolveRoutingTarget(companyId, { category: "technical" });
    expect(technical.deciderUserIds).toEqual([users.mithat]);
    // Fork (2026-12-03, one rule): a question without a type goes to the owners, whoever asks it.
    const untyped = await depts.resolveRoutingTarget(companyId, {});
    expect(untyped.department).toBeNull();
    expect(untyped.source).toBe("owners");
    expect(untyped.deciderUserIds).toEqual([users.mithat]);
  });

  it("refuses an agent's long, unrouted card with every fix listed", async () => {
    await expect(decisionRoutingService(db).prepare({
      companyId,
      subjectKind: "interaction",
      kind: "request_confirmation",
      payload: {},
      issueId,
      issueProjectId: projectId,
      creatorAgentId: pmId,
      enforceCard: true,
    })).rejects.toMatchObject({ status: 422 });
  });

  it("lets only the room's deciders and the owner answer, and lists it for them", async () => {
    const routing = decisionRoutingService(db);
    const prepared = await routing.prepare({
      companyId,
      subjectKind: "interaction",
      kind: "request_confirmation",
      payload: { prompt: "?" },
      issueId,
      issueProjectId: projectId,
      creatorAgentId: marketingLeadId,
      category: "marketing",
      card: goodCard,
      enforceCard: true,
    });
    expect(prepared).not.toBeNull();
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId,
        issueId,
        kind: "request_confirmation",
        status: "pending",
        payload: { version: 1, prompt: "?" } as never,
        createdByAgentId: marketingLeadId,
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
      })
      .returning();
    await routing.record({ companyId, subjectKind: "interaction", subjectId: interaction!.id, issueId, prepared: prepared! });

    const berfuView = await routing.center(companyId, users.berfu, "mine");
    expect(berfuView.items).toHaveLength(1);
    expect(berfuView.items[0]!.card?.question).toBe(goodCard.question);
    expect(berfuView.items[0]!.department?.key).toBe("pazarlama");
    const mithatMine = await routing.center(companyId, users.mithat, "mine");
    expect(mithatMine.items).toHaveLength(0);
    const mithatAll = await routing.center(companyId, users.mithat, "all");
    expect(mithatAll.counts.byDepartment.pazarlama).toBe(1);

    const check = (actor: { type: "user"; userId: string } | { type: "agent"; agentId: string }) =>
      routing.checkResolution({ companyId, subjectKind: "interaction", subjectId: interaction!.id, actor });
    await expect(check({ type: "user", userId: users.kero })).resolves.toBeNull();
    await expect(check({ type: "user", userId: users.mithat })).resolves.toBeNull();
    await expect(check({ type: "user", userId: users.salih })).resolves.toMatchObject({ code: "decision_department_mismatch" });
    await expect(check({ type: "agent", agentId: pmId })).resolves.toMatchObject({ code: "decision_requires_person" });
  });

  it("adds the owners to questions nobody answered in time", async () => {
    const routing = decisionRoutingService(db);
    const [interaction] = await db
      .insert(issueThreadInteractions)
      .values({ companyId, issueId, kind: "request_confirmation", status: "pending", payload: { version: 1, prompt: "?" } as never })
      .returning();
    const prepared = await routing.prepare({
      companyId,
      subjectKind: "interaction",
      kind: "request_confirmation",
      payload: {},
      issueId,
      issueProjectId: projectId,
      creatorAgentId: null,
      category: "creative",
      enforceCard: false,
    });
    const route = await routing.record({ companyId, subjectKind: "interaction", subjectId: interaction!.id, issueId, prepared: prepared! });
    await db
      .update(decisionRoutes)
      .set({ createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000) })
      .where(eq(decisionRoutes.id, route!.id));
    const escalated = await routing.escalateOverdue();
    expect(escalated).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(decisionRoutes).where(eq(decisionRoutes.id, route!.id));
    expect(after!.escalationLevel).toBe(1);
    expect(after!.deciderUserIds).toContain(users.mithat);
  });

  it("keeps a release's tasks with priority and summary, and judges a campaign by its numbers", async () => {
    const roadmap = roadmapService(db);
    const depts = departmentService(db);
    const technology = (await depts.list(companyId)).departments.find((d) => d.key === "teknoloji")!;
    await depts.setProjects((await depts.getById(technology.id))!, [projectId]);
    const release = await roadmap.create(companyId, { kind: "release", title: "5.0.9", projectId }, { userId: users.mithat, agentId: null });
    expect((release.metadata as Record<string, unknown>).platform).toBe("ios");
    expect((release.checklist as Array<{ key: string }>).map((item) => item.key)).toContain("device_test");
    await roadmap.setIssueItem({ id: issueId, companyId }, "release", release.id, "Bildirime dokunarak açılışta reklam gösterilmez.");
    const detail = await roadmap.detail(release.id);
    expect(detail?.issues[0]).toMatchObject({ priority: "high", summary: "Bildirime dokunarak açılışta reklam gösterilmez." });
    expect(detail?.department?.key).toBe("teknoloji");

    const campaign = await roadmap.create(companyId, { kind: "campaign", title: "Black Friday 2026", status: "live" }, { userId: users.berfu, agentId: null });
    await performanceService(db).record(companyId, {
      subjectKind: "roadmap_item",
      subjectId: campaign.id,
      metrics: [{ metricKey: "trial_to_paid", label: "Deneme → ücretli", value: 8, target: 12 }],
    }, { userId: null, agentId: marketingLeadId });
    const list = await roadmap.list(companyId, { kind: "campaign" });
    expect(list.items[0]!.performance?.verdict).toBe("below_target");
    await expect(roadmap.update(campaign, { status: "released" })).rejects.toMatchObject({ status: 422 });
    const stopped = await roadmap.update(campaign, { status: "stopped" });
    expect(stopped.completedAt).not.toBeNull();
  });

  it("gives a creative piece its context, versions and comments", async () => {
    const roadmap = roadmapService(db);
    const creative = creativeService(db);
    const campaign = await roadmap.create(companyId, { kind: "campaign", title: "Ramazan 2027" }, { userId: users.berfu, agentId: null });
    const [task] = await db
      .insert(issues)
      .values({ companyId, projectId, title: "Ramazan videosu", status: "todo", identifier: "VPN-2" })
      .returning();
    const depts = await departmentService(db).list(companyId);
    const marketing = depts.departments.find((d) => d.key === "pazarlama")!;
    const item = await creative.create(companyId, {
      issueId: task!.id,
      sourceItemId: campaign.id,
      requestedByDepartmentId: marketing.id,
      brief: { goal: "Körfez'de deneme başlatmak", audience: "Suudi Arabistan, ücretsiz kullanıcılar" },
      format: "video 15 sn",
    });
    await creative.addVersion(item, { note: "İlk kesim", stage: "draft" }, { userId: null, agentId: marketingLeadId });
    await creative.addComment(item, { body: "Logo daha erken görünsün", mediaTimeSec: 3 }, { userId: users.kero, agentId: null });
    const detail = await creative.detail(item.id);
    expect(detail?.source).toMatchObject({ kind: "campaign", title: "Ramazan 2027" });
    expect(detail?.requestedByDepartment?.key).toBe("pazarlama");
    expect(detail?.versions).toHaveLength(1);
    expect(detail?.versions[0]).toMatchObject({ versionNumber: 1, verdict: "none" });
    expect(detail?.comments[0]).toMatchObject({ body: "Logo daha erken görünsün", mediaTimeSec: 3 });
    expect(new Set(detail?.deciders.map((d) => d.userId))).toEqual(new Set([users.berfu, users.kero]));
    expect(detail?.stage).toBe("draft");
  });
});
