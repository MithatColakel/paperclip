import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  approvals,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  creativeItems,
  creativeVersions,
  decisionRoutes,
  departmentStandingRules,
  heartbeatRuns,
  issueApprovals,
  issueComments,
  issueThreadInteractions,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  DECISION_DELEGATION_EXCLUDED_CATEGORIES,
  DECISION_DELEGATION_EXCLUDED_TOPIC_WORDS,
  DECISION_DELEGATION_STREAK,
  LOW_TRUST_REVIEW_PRESET,
  decisionClosedWithoutAnswer,
  decisionDelegationExcluded,
  decisionDelegationTexts,
  isDecisionDelegationStreak,
  type DecisionDetail,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { REDACTED_EVENT_VALUE } from "../redaction.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueReadSqlCondition } from "../services/authorization.js";
import { decisionViewerAccess } from "../services/departments/decision-routing.js";
import {
  answerOfResult,
  assigneeBeforeChangeOf,
  assigneeChangeOf,
  decisionRoutingService,
  departmentService,
  noteOfResult,
} from "../services/departments/index.js";
import { createRunSecretRedactionRegistry } from "../services/run-secret-redaction.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

describe("decision delegation rules (B7)", () => {
  it("never offers money, privacy or access decisions to a room", () => {
    expect([...DECISION_DELEGATION_EXCLUDED_CATEGORIES].sort()).toEqual(
      ["access_security", "budget", "legal_privacy", "pricing"],
    );
    for (const category of DECISION_DELEGATION_EXCLUDED_CATEGORIES) {
      expect(decisionDelegationExcluded({ category, texts: ["Yeni sütun eklensin mi?"] }), category).toBe(true);
    }
    expect(decisionDelegationExcluded({ category: "technical", texts: ["Yeni sütun eklensin mi?"] })).toBe(false);
    expect(decisionDelegationExcluded({ category: "marketing", texts: [null, "Kış bildirimi Cuma gitsin mi?"] })).toBe(false);
    // No type: nothing to leave to a room.
    expect(decisionDelegationExcluded({ category: null, texts: [] })).toBe(true);
  });

  it("never offers store submission, release or device test decisions, in either language and case", () => {
    const excluded = [
      "Uygulama mağazaya gönderilsin mi?",
      "Send the build to App Review?",
      "Sürüm 2.4 yayına çıksın mı?",
      "Panel düzeltmesi canlıya çıksın mı?",
      "Ready to release the panel?",
      "CİHAZ TESTİ geçti mi?",
      "Did the DEVICE TEST pass?",
      "TestFlight build hazır mı?",
    ];
    for (const text of excluded) {
      expect(decisionDelegationExcluded({ category: "technical", texts: [text] }), text).toBe(true);
    }
    // The task title counts as much as the question.
    expect(decisionDelegationExcluded({ category: "technical", texts: ["Yeni sütun?", "Mağaza görselleri"] })).toBe(true);
  });

  it("reads deploys to production as a release, and reads the card's proposal and outcomes too", () => {
    for (const word of ["deploy", "production", "prod'a"]) expect(DECISION_DELEGATION_EXCLUDED_TOPIC_WORDS).toContain(word);
    for (const text of ["Deploy the panel fix tonight?", "Düzeltme production'a çıksın mı?", "Panel PROD'A çıksın mı?"]) {
      expect(decisionDelegationExcluded({ category: "technical", texts: [text] }), text).toBe(true);
    }
    const card = { question: "Bunu yapalım mı?", what: "Build App Store'a gönderilir.", ifYes: "Bu hafta.", ifNo: "Bekler." };
    const texts = decisionDelegationTexts({ question: "Bunu yapalım mı?", taskTitle: "Panel", card });
    expect(texts).toEqual(["Bunu yapalım mı?", "Bunu yapalım mı?", "Panel", card.what, card.ifYes, card.ifNo]);
    expect(decisionDelegationExcluded({ category: "technical", texts })).toBe(true);
    expect(decisionDelegationExcluded({ category: "technical", texts: decisionDelegationTexts({ question: "Bunu yapalım mı?" }) })).toBe(false);
  });

  it("tells endings with no answer from answers", () => {
    expect(decisionClosedWithoutAnswer("cancelled")).toBe(true);
    expect(decisionClosedWithoutAnswer("expired")).toBe(true);
    for (const outcome of ["approved", "rejected", "changes_requested", "answered", null] as const) {
      expect(decisionClosedWithoutAnswer(outcome), String(outcome)).toBe(false);
    }
  });

  it("reads what was chosen on question and item-list cards, and every kind of note", () => {
    const questions = [
      { id: "q1", prompt: "Hangi renk?", options: [{ id: "a", label: "Mavi" }, { id: "b", label: "Yeşil" }] },
      { id: "q2", prompt: "Ne zaman?", options: [{ id: "c", label: "Bugün" }] },
    ];
    expect(
      answerOfResult("ask_user_questions", questions, {
        answers: [{ questionId: "q1", optionIds: ["b"] }, { questionId: "q2", optionIds: [], otherText: "Cuma" }],
      }),
    ).toEqual({
      choices: [
        { question: "Hangi renk?", labels: ["Yeşil"], otherText: null },
        { question: "Ne zaman?", labels: [], otherText: "Cuma" },
      ],
    });
    expect(
      answerOfResult("request_item_verdicts", [{ id: "i1", label: "Giriş" }], {
        items: [{ id: "i1", verdict: "reject", reason: "Koyu." }, { id: "i9", verdict: "maybe" }],
      }),
    ).toEqual({ verdicts: [{ label: "Giriş", verdict: "reject", reason: "Koyu." }] });
    expect(answerOfResult("request_confirmation", null, { outcome: "accepted" })).toBeNull();
    expect(noteOfResult({ reason: "Önce testte dene." })).toBe("Önce testte dene.");
    expect(noteOfResult({ rejectionReason: "Önce plan yaz." })).toBe("Önce plan yaz.");
    expect(noteOfResult({ cancellationReason: "Gerek kalmadı." })).toBe("Gerek kalmadı.");
    expect(noteOfResult({ summaryMarkdown: "Yeşil seçildi." })).toBe("Yeşil seçildi.");
    expect(noteOfResult({ outcome: "accepted" })).toBeNull();
  });

  it("needs five approvals in a row among the newest answers", () => {
    const approved = Array.from({ length: DECISION_DELEGATION_STREAK }, () => "approved" as const);
    expect(isDecisionDelegationStreak(approved)).toBe(true);
    expect(isDecisionDelegationStreak(approved.slice(1))).toBe(false);
    expect(isDecisionDelegationStreak(["approved", "approved", "changes_requested", "approved", "approved"])).toBe(false);
    // Only the newest five count.
    expect(isDecisionDelegationStreak([...approved, "rejected"])).toBe(true);
  });

  it("reads an assignee change from the issue update's receipt", () => {
    expect(assigneeChangeOf({ changes: { assigneeAgentId: { from: null, to: "agent-1" } } })).toEqual({
      agentId: "agent-1",
      userId: null,
    });
    expect(assigneeChangeOf({ assigneeUserId: "user-1", _previous: { assigneeUserId: null } })).toEqual({
      agentId: null,
      userId: "user-1",
    });
    // A plugin's patch with the old value next to it.
    expect(assigneeChangeOf({ patch: { assigneeAgentId: "agent-2" }, _previous: { assigneeAgentId: "agent-1" } })).toEqual({
      agentId: "agent-2",
      userId: null,
    });
    expect(assigneeChangeOf({ changes: { title: { from: "a", to: "b" } } })).toBeUndefined();
    expect(assigneeChangeOf({ changes: { assigneeAgentId: { from: "agent-1", to: "agent-1" } } })).toBeUndefined();
    // Who had the task before the change (the task was opened with them when this is its first change).
    expect(assigneeBeforeChangeOf({ changes: { assigneeAgentId: { from: "agent-1", to: "agent-2" } } })).toEqual({
      agentId: "agent-1",
      userId: null,
    });
    expect(assigneeBeforeChangeOf({ assigneeUserId: "user-2", _previous: { assigneeUserId: "user-1" } })).toEqual({
      agentId: null,
      userId: "user-1",
    });
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres decision detail tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("one decision with its context (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agentIds = { lead: randomUUID(), builder: randomUUID(), lowTrust: randomUUID(), otherCompany: randomUUID() };
  const projectId = randomUUID();
  const releaseId = randomUUID();
  const taskIds: Record<string, string> = {};
  const subjects: Record<string, string> = {};
  const rooms: Record<string, string> = {};
  let sequence = 0;
  let pieceId = "";
  const versionIds: Record<string, string> = {};
  const SECRET = "detail-secret-canary-7f3a91";

  const card = (question: string) => ({
    question,
    what: "Panel tablosuna bir sütun eklenir.",
    why: "Destek ekibi kullanıcının ülkesini görmek istiyor.",
    ifYes: "Sütun bu hafta eklenir.",
    ifNo: "Tablo böyle kalır.",
    technicalDetails: "Tablo: users; sütun: country.",
  });

  async function task(name: string, values: Partial<typeof issues.$inferInsert> = {}) {
    sequence += 1;
    const [row] = await db
      .insert(issues)
      .values({ companyId, title: name, status: "todo", priority: "medium", identifier: `TD-${sequence}`, ...values })
      .returning();
    taskIds[name] = row!.id;
    return row!;
  }

  async function question(
    name: string,
    input: {
      issue: string;
      company?: string;
      kind?: string;
      payload?: Record<string, unknown>;
      status?: string;
      result?: Record<string, unknown> | null;
      resolvedBy?: string | null;
      resolvedAt?: Date | null;
      createdAt: Date;
      route?: {
        question: string;
        room?: string;
        category?: string;
        outcome?: string | null;
        escalatedAt?: Date;
        deadlineAt?: Date;
        deciders?: string[];
        card?: Record<string, unknown>;
      };
    },
  ) {
    const company = input.company ?? companyId;
    const [row] = await db
      .insert(issueThreadInteractions)
      .values({
        companyId: company,
        issueId: taskIds[input.issue]!,
        kind: input.kind ?? "request_confirmation",
        status: input.status ?? "pending",
        requestedResolverPolicy: "human_only",
        effectiveResolverPolicy: "human_only",
        payload: (input.payload ?? { version: 1, prompt: input.route?.question ?? name }) as never,
        result: (input.result ?? null) as never,
        createdByAgentId: company === companyId ? agentIds.builder : agentIds.otherCompany,
        resolvedByUserId: input.resolvedBy ?? null,
        resolvedAt: input.resolvedAt ?? null,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      })
      .returning({ id: issueThreadInteractions.id });
    subjects[name] = row!.id;
    if (input.route) {
      await db.insert(decisionRoutes).values({
        companyId: company,
        subjectKind: "interaction",
        subjectId: row!.id,
        issueId: taskIds[input.issue]!,
        departmentId: rooms[input.route.room ?? "teknoloji"] ?? null,
        category: input.route.category ?? "technical",
        card: { ...card(input.route.question), ...input.route.card },
        deadlineAt: input.route.deadlineAt ?? new Date(now.getTime() + DAY_MS),
        deciderUserIds: input.route.deciders ?? [users.member],
        escalationLevel: input.route.escalatedAt ? 1 : 0,
        escalatedAt: input.route.escalatedAt ?? null,
        outcome: input.route.outcome ?? null,
        createdAt: input.createdAt,
        updatedAt: input.resolvedAt ?? input.createdAt,
      });
    }
    return row!.id;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-decision-detail-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "Detail test", issuePrefix: `T${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: otherCompanyId, name: "Other", issuePrefix: `O${otherCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: otherCompanyId, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agentIds.lead, companyId, name: "Teknoloji Yöneticisi", role: "pm", status: "idle" },
      { id: agentIds.builder, companyId, name: "Panel Ajanı", role: "engineer", status: "idle" },
      {
        id: agentIds.lowTrust,
        companyId,
        name: "İnceleme ajanı",
        role: "engineer",
        status: "idle",
        permissions: {
          trustPreset: LOW_TRUST_REVIEW_PRESET,
          authorizationPolicy: { trustBoundary: { mode: LOW_TRUST_REVIEW_PRESET, companyId, projectIds: [projectId] } },
        },
      },
      { id: agentIds.otherCompany, companyId: otherCompanyId, name: "Other agent", role: "general", status: "idle" },
    ]);
    await db.insert(projects).values({ id: projectId, companyId, name: "Panel" });

    const depts = departmentService(db);
    const list = await depts.applyPreset(companyId, {
      preset: "app_company",
      people: [
        { roomKey: "teknoloji", userId: users.member, role: "decider" },
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
      ],
      leads: [{ roomKey: "teknoloji", agentId: agentIds.lead }],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    await depts.setAgents((await depts.getById(rooms.teknoloji!))!, [agentIds.lead, agentIds.builder]);

    const parent = await task("Panel yenileme", { projectId, createdAt: ago(10 * DAY_MS) });
    await task("Panel düzeltmesi", {
      projectId,
      parentId: parent.id,
      assigneeAgentId: agentIds.builder,
      createdByUserId: users.owner,
      createdAt: ago(4 * DAY_MS),
    });
    await task("Gizli iş", { projectId, visibility: "private", createdByUserId: users.owner, createdAt: ago(4 * DAY_MS) });
    await db.update(issues).set({ privacyRootIssueId: taskIds["Gizli iş"] }).where(eq(issues.id, taskIds["Gizli iş"]!));
    for (let index = 1; index <= 5; index += 1) await task(`Eski iş ${index}`, { projectId, createdAt: ago(5 * DAY_MS) });
    sequence += 1;
    const [otherTask] = await db
      .insert(issues)
      .values({ companyId: otherCompanyId, title: "Başka şirket işi", status: "todo", priority: "medium", identifier: "OT-1" })
      .returning();
    taskIds["Başka şirket işi"] = otherTask!.id;

    await db.insert(roadmapItems).values({
      id: releaseId,
      companyId,
      kind: "release",
      projectId,
      departmentId: rooms.teknoloji,
      title: "Panel 2.0",
      label: "Panel 2.0",
      status: "in_progress",
    });
    await db.insert(roadmapItemIssues).values({
      companyId,
      roadmapItemId: releaseId,
      issueId: taskIds["Panel düzeltmesi"]!,
      kind: "release",
      summary: "Tabloya ülke sütunu",
    });
    const [piece] = await db
      .insert(creativeItems)
      .values({ companyId, issueId: taskIds["Panel düzeltmesi"]!, kind: "creative", stage: "draft" })
      .returning({ id: creativeItems.id });
    pieceId = piece!.id;

    // Assigned to the builder three days ago.
    await db.insert(activityLog).values({
      companyId,
      actorType: "user",
      actorId: users.owner,
      action: "issue.updated",
      entityType: "issue",
      entityId: taskIds["Panel düzeltmesi"]!,
      details: {
        assigneeAgentId: agentIds.builder,
        changes: { assigneeAgentId: { from: null, to: agentIds.builder } },
        _previous: { assigneeAgentId: null },
      },
      createdAt: ago(3 * DAY_MS),
    });
    // A title edit is not an assignment.
    await db.insert(activityLog).values({
      companyId,
      actorType: "user",
      actorId: users.owner,
      action: "issue.updated",
      entityType: "issue",
      entityId: taskIds["Panel düzeltmesi"]!,
      details: { changes: { title: { from: "Panel", to: "Panel düzeltmesi" } } },
      createdAt: ago(2 * DAY_MS),
    });

    // An earlier decision on the same task: "change it" with a note, two days ago.
    await question("earlier", {
      issue: "Panel düzeltmesi",
      status: "rejected",
      result: { version: 1, outcome: "rejected", reason: "Önce testte dene." },
      resolvedBy: users.member,
      resolvedAt: ago(2 * DAY_MS - HOUR_MS),
      createdAt: ago(2 * DAY_MS),
      route: { question: "Panel düzeltmesi bu akşam yapılsın mı?", outcome: "changes_requested" },
    });
    // The member's five newest answers of this room and type: all approvals, a day ago.
    for (let index = 1; index <= 5; index += 1) {
      await question(`approved-${index}`, {
        issue: `Eski iş ${index}`,
        status: "accepted",
        result: { version: 1, outcome: "accepted" },
        resolvedBy: users.member,
        resolvedAt: ago(DAY_MS - index * MINUTE_MS),
        createdAt: ago(DAY_MS + index * HOUR_MS),
        route: { question: `Eski iş ${index} için küçük düzeltme yapılsın mı?`, outcome: "approved" },
      });
    }
    // The newest similar decision is on a private task the member may not read.
    await question("private-answered", {
      issue: "Gizli iş",
      status: "accepted",
      result: { version: 1, outcome: "accepted" },
      resolvedBy: users.owner,
      resolvedAt: ago(2 * HOUR_MS),
      createdAt: ago(3 * HOUR_MS),
      route: { question: "Gizli düzeltme yapılsın mı?", outcome: "approved", deciders: [users.member, users.owner] },
    });
    await question("private-open", {
      issue: "Gizli iş",
      createdAt: ago(2 * HOUR_MS),
      route: { question: "Gizli tablo değişsin mi?" },
    });
    // A board approval about the same task, five hours ago.
    const [approval] = await db
      .insert(approvals)
      .values({
        companyId,
        type: "request_board_approval",
        status: "pending",
        payload: { title: "Panel için yeni sunucu alınsın mı?", summary: "Panel yavaşladı." },
        requestedByAgentId: agentIds.builder,
        createdAt: ago(5 * HOUR_MS),
        updatedAt: ago(5 * HOUR_MS),
      })
      .returning();
    subjects.approval = approval!.id;
    await db.insert(issueApprovals).values({ companyId, issueId: taskIds["Panel düzeltmesi"]!, approvalId: approval!.id });
    await db.insert(decisionRoutes).values({
      companyId,
      subjectKind: "approval",
      subjectId: approval!.id,
      issueId: taskIds["Panel düzeltmesi"]!,
      departmentId: rooms.teknoloji,
      category: "technical",
      card: card("Panel için yeni sunucu alınsın mı?"),
      deciderUserIds: [users.member],
      createdAt: ago(5 * HOUR_MS),
      updatedAt: ago(5 * HOUR_MS),
    });
    // The open decision: asked an hour ago, escalated half an hour ago.
    await question("open", {
      issue: "Panel düzeltmesi",
      createdAt: ago(HOUR_MS),
      route: {
        question: "Panel tablosuna yeni sütun eklensin mi?",
        escalatedAt: ago(30 * MINUTE_MS),
        deciders: [users.member, users.owner],
      },
    });
    // The piece's versions: v2 is the one the open question asks about.
    const versionRows = await db
      .insert(creativeVersions)
      .values([
        { companyId, creativeItemId: pieceId, versionNumber: 1, stage: "draft" },
        { companyId, creativeItemId: pieceId, versionNumber: 2, stage: "draft", decisionInteractionId: subjects.open },
      ])
      .returning({ id: creativeVersions.id, versionNumber: creativeVersions.versionNumber });
    for (const row of versionRows) versionIds[`v${row.versionNumber}`] = row.id;
    // A question about a store submission in the same room and type.
    await question("store", {
      issue: "Eski iş 1",
      createdAt: ago(20 * MINUTE_MS),
      route: { question: "Uygulama mağazaya gönderilsin mi?" },
    });
    // Another company's question.
    await question("other-company", {
      issue: "Başka şirket işi",
      company: otherCompanyId,
      createdAt: ago(HOUR_MS),
    });

    // People's comments on the task, an agent's message and a deleted comment.
    for (let index = 1; index <= 6; index += 1) {
      await db.insert(issueComments).values({
        companyId,
        issueId: taskIds["Panel düzeltmesi"]!,
        authorUserId: users.member,
        authorType: "user",
        body: `Yorum ${index}`,
        createdAt: ago((10 - index) * HOUR_MS),
      });
    }
    await db.insert(issueComments).values([
      {
        companyId,
        issueId: taskIds["Panel düzeltmesi"]!,
        authorAgentId: agentIds.builder,
        authorType: "agent",
        body: "Ajanın çalışma çıktısı",
        createdAt: ago(MINUTE_MS),
      },
      {
        companyId,
        issueId: taskIds["Panel düzeltmesi"]!,
        authorUserId: users.member,
        authorType: "user",
        body: "Silinen yorum",
        deletedAt: ago(MINUTE_MS),
        createdAt: ago(2 * MINUTE_MS),
      },
    ]);
    await db.insert(departmentStandingRules).values([
      {
        companyId,
        departmentId: rooms.teknoloji!,
        body: "Gece 02:00'den önce sunucu güncellenmez.",
        createdByUserId: users.owner,
        createdAt: ago(20 * DAY_MS),
      },
      {
        companyId,
        departmentId: rooms.teknoloji!,
        body: "Kapatılmış kural",
        createdByUserId: users.owner,
        archivedAt: ago(DAY_MS),
        createdAt: ago(30 * DAY_MS),
      },
    ]);

    // Approvals and private tasks (Teknoloji, strategy): A1 is linked to a readable task and to the private
    // one, so a member who may not read the private task may not read A1 either; A2 asked for changes.
    await task("Strateji işi", { projectId, createdAt: ago(6 * HOUR_MS) });
    const approvalRow = async (name: string, values: Partial<typeof approvals.$inferInsert>, links: string[], routeAt: Date) => {
      const [row] = await db
        .insert(approvals)
        .values({ companyId, type: "request_board_approval", requestedByAgentId: agentIds.builder, ...values } as never)
        .returning();
      subjects[name] = row!.id;
      await db.insert(issueApprovals).values(links.map((issue) => ({ companyId, issueId: taskIds[issue]!, approvalId: row!.id })));
      await db.insert(decisionRoutes).values({
        companyId,
        subjectKind: "approval",
        subjectId: row!.id,
        issueId: taskIds[links[0]!]!,
        departmentId: rooms.teknoloji,
        category: "strategy",
        card: card(String((values.payload as Record<string, unknown>).title)),
        deciderUserIds: [users.member],
        createdAt: routeAt,
        updatedAt: routeAt,
      });
    };
    await approvalRow(
      "mixed-approval",
      {
        status: "approved",
        payload: { title: "Karma onay yapılsın mı?" },
        decidedByUserId: users.owner,
        decidedAt: ago(3 * HOUR_MS),
        createdAt: ago(4 * HOUR_MS),
      },
      ["Strateji işi", "Gizli iş"],
      ago(4 * HOUR_MS),
    );
    await approvalRow(
      "revised-approval",
      {
        status: "revision_requested",
        payload: { title: "Sunucu planı onaylansın mı?" },
        decisionNote: "Fiyatı yeniden hesapla.",
        decidedByUserId: users.member,
        decidedAt: ago(HOUR_MS),
        createdAt: ago(2 * HOUR_MS),
      },
      ["Strateji işi"],
      ago(2 * HOUR_MS),
    );
    await question("strategy-open", {
      issue: "Strateji işi",
      createdAt: ago(30 * MINUTE_MS),
      route: { question: "Strateji sunumu bu hafta yapılsın mı?", category: "strategy" },
    });

    // Cards whose answer is more than yes or no, a card that closed, a late card; on a task opened already assigned.
    await task("Seçim işi", { projectId, assigneeUserId: users.member, createdByUserId: users.owner, createdAt: ago(2 * DAY_MS) });
    await question("choice", {
      issue: "Seçim işi",
      kind: "ask_user_questions",
      payload: {
        version: 1,
        title: "Buton rengi ne olsun?",
        questions: [
          { id: "q1", prompt: "Hangi renk?", selectionMode: "single", options: [{ id: "a", label: "Mavi" }, { id: "b", label: "Yeşil" }] },
        ],
      },
      status: "answered",
      result: { version: 1, answers: [{ questionId: "q1", optionIds: ["b"] }] },
      resolvedBy: users.member,
      resolvedAt: ago(DAY_MS),
      createdAt: ago(DAY_MS + HOUR_MS),
    });
    await question("verdicts", {
      issue: "Seçim işi",
      kind: "request_item_verdicts",
      payload: {
        version: 1,
        prompt: "Ekranlar uygun mu?",
        items: [{ id: "i1", label: "Giriş ekranı" }, { id: "i2", label: "Ödeme ekranı" }],
      },
      status: "answered",
      result: {
        version: 1,
        outcome: "resolved",
        complete: true,
        items: [
          { id: "i1", verdict: "approve", resolvedAt: ago(DAY_MS).toISOString() },
          { id: "i2", verdict: "reject", reason: "Renk koyu.", resolvedAt: ago(DAY_MS).toISOString() },
        ],
      },
      resolvedBy: users.member,
      resolvedAt: ago(DAY_MS),
      createdAt: ago(DAY_MS + HOUR_MS),
    });
    await question("suggested", {
      issue: "Seçim işi",
      kind: "suggest_tasks",
      payload: { version: 1, tasks: [{ clientKey: "t1", title: "Plan yaz" }] },
      status: "rejected",
      result: { version: 1, rejectionReason: "Önce plan yaz." },
      resolvedBy: users.member,
      resolvedAt: ago(DAY_MS),
      createdAt: ago(DAY_MS + HOUR_MS),
    });
    await question("closed", {
      issue: "Seçim işi",
      status: "expired",
      result: { version: 1, outcome: "superseded_by_newer_request", reason: "Yeni revizyon geldi." },
      resolvedBy: users.owner,
      resolvedAt: ago(20 * HOUR_MS),
      createdAt: ago(22 * HOUR_MS),
      route: { question: "Eski revizyon onaylansın mı?", category: "design" },
    });
    await question("late", {
      issue: "Seçim işi",
      createdAt: ago(30 * HOUR_MS),
      route: { question: "Geç kalan soru cevaplansın mı?", category: "design", deadlineAt: ago(6 * HOUR_MS) },
    });

    // A run secret on its own task: it must not reach the detail (card, comments).
    await task("Sırlı iş", { projectId, createdAt: ago(DAY_MS) });
    await question("secret", {
      issue: "Sırlı iş",
      createdAt: ago(HOUR_MS),
      route: {
        question: "Anahtar yenilensin mi?",
        category: "design",
        card: { technicalDetails: `Eski anahtar: ${SECRET}` },
      },
    });
    await db.insert(issueComments).values({
      companyId,
      issueId: taskIds["Sırlı iş"]!,
      authorUserId: users.member,
      authorType: "user",
      body: `Bunu sil: ${SECRET}`,
      createdAt: ago(30 * MINUTE_MS),
    });
    const runId = randomUUID();
    await db.insert(heartbeatRuns).values({
      id: runId,
      companyId,
      agentId: agentIds.builder,
      invocationSource: "on_demand",
      status: "succeeded",
      contextSnapshot: { issueId: taskIds["Sırlı iş"] },
    });
    await createRunSecretRedactionRegistry(db).register(companyId, runId, SECRET);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  function app(actor: Record<string, unknown> | null) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor ?? { type: "none", source: "none" };
      next();
    });
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use(errorHandler);
    return testApp;
  }

  const board = (userId: string, membershipRole = "operator", company = companyId) => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company],
    memberships: [{ companyId: company, status: "active", membershipRole }],
    isInstanceAdmin: false,
  });
  const agent = (agentId: string, keyScope?: Record<string, unknown>) => ({
    type: "agent",
    source: "agent_key",
    companyId,
    agentId,
    runId: null,
    ...(keyScope ? { keyScope } : {}),
  });
  const path = (kind: string, id: string, company = companyId) =>
    `/api/companies/${company}/decision-center/items/${kind}/${id}`;

  async function read(actor: Record<string, unknown>, kind: string, id: string): Promise<DecisionDetail> {
    const res = await request(app(actor)).get(path(kind, id));
    expect(res.status, res.text).toBe(200);
    return res.body as DecisionDetail;
  }

  it("shows a board member an open decision with its card, origin, timeline, rules and people's comments", async () => {
    const detail = await read(board(users.member), "interaction", subjects.open!);
    expect(detail.subject).toEqual({ kind: "interaction", id: subjects.open, type: "request_confirmation", status: "pending" });
    expect(detail.question).toBe("Panel tablosuna yeni sütun eklensin mi?");
    expect(detail.room).toMatchObject({ id: rooms.teknoloji, key: "teknoloji" });
    expect(detail.category).toBe("technical");
    expect(detail.outcome).toBeNull();
    // The Decision Center's own item, while it is open.
    expect(detail.item).toMatchObject({ subjectKind: "interaction", subjectId: subjects.open, isMine: true });
    expect(detail.item?.card?.question).toBe("Panel tablosuna yeni sütun eklensin mi?");
    expect(detail.card?.technicalDetails).toBe("Tablo: users; sütun: country.");

    expect(detail.origin.task).toMatchObject({
      id: taskIds["Panel düzeltmesi"],
      title: "Panel düzeltmesi",
      status: "todo",
      project: { id: projectId, name: "Panel" },
    });
    expect(detail.origin.task?.identifier).toMatch(/^TD-\d+$/);
    expect(detail.origin.parentTask).toMatchObject({ id: taskIds["Panel yenileme"], title: "Panel yenileme" });
    expect(detail.origin.roadmapItems).toEqual([
      { id: releaseId, kind: "release", title: "Panel 2.0", label: "Panel 2.0", status: "in_progress" },
    ]);
    // The piece, with the version this question asks about.
    expect(detail.origin.creative).toMatchObject({
      kind: "creative",
      stage: "draft",
      designScreen: null,
      decidedVersion: { id: versionIds.v2, versionNumber: 2 },
    });
    expect(detail.addressee).toBeNull();
    expect(detail.origin.preparedBy).toEqual({ id: agentIds.builder, name: "Panel Ajanı" });
    expect(detail.origin.preparedByRoom).toMatchObject({ key: "teknoloji" });
    expect(detail.origin.roomLead).toEqual({ id: agentIds.lead, name: "Teknoloji Yöneticisi" });

    // Oldest first: the task, its assignment, the earlier decisions, the card, the escalation.
    expect(detail.timeline.map((entry) => entry.kind)).toEqual([
      "task_created",
      "task_assigned",
      "earlier_decision",
      "earlier_decision",
      "card_opened",
      "escalated",
    ]);
    const [created, assigned, earlier, earlierApproval, opened] = detail.timeline;
    expect(created!.actor).toEqual({ kind: "user", id: users.owner, name: "owner" });
    expect(assigned!.assignee).toEqual({ kind: "agent", id: agentIds.builder, name: "Panel Ajanı" });
    expect(assigned!.actor).toEqual({ kind: "user", id: users.owner, name: "owner" });
    expect(earlier!.decision).toEqual({
      subjectKind: "interaction",
      subjectId: subjects.earlier,
      question: "Panel düzeltmesi bu akşam yapılsın mı?",
      outcome: "changes_requested",
      note: "Önce testte dene.",
      answer: null,
    });
    expect(earlierApproval!.decision).toMatchObject({ subjectKind: "approval", subjectId: subjects.approval, outcome: null });
    expect(opened!.actor).toEqual({ kind: "agent", id: agentIds.builder, name: "Panel Ajanı" });

    // Active rules only, text only.
    expect(detail.standingRules.map((rule) => rule.body)).toEqual(["Gece 02:00'den önce sunucu güncellenmez."]);
    // The five newest human comments, newest first; no agent message, no deleted comment.
    expect(detail.comments.map((comment) => comment.body)).toEqual(["Yorum 6", "Yorum 5", "Yorum 4", "Yorum 3", "Yorum 2"]);
    expect(detail.comments[0]).toMatchObject({ authorName: "member" });
    expect(JSON.stringify(detail)).not.toContain("Ajanın çalışma çıktısı");

    expect(detail.technicalDetails).toMatchObject({
      subjectKind: "interaction",
      subjectId: subjects.open,
      type: "request_confirmation",
      escalationLevel: 1,
      cardDetails: "Tablo: users; sütun: country.",
    });
    expect(detail.technicalDetails.routeId).toBeTruthy();
    expect(detail.technicalDetails.deciders.map((person) => person.name).sort()).toEqual(["member", "owner"]);
  });

  it("shows an answered decision with how it ended, who answered and the note", async () => {
    const detail = await read(board(users.member), "interaction", subjects.earlier!);
    expect(detail.item).toBeNull();
    expect(detail.card?.question).toBe("Panel düzeltmesi bu akşam yapılsın mı?");
    expect(detail.outcome).toEqual({
      outcome: "changes_requested",
      answeredBy: { kind: "user", id: users.member, name: "member" },
      answeredAt: ago(2 * DAY_MS - HOUR_MS).toISOString(),
      note: "Önce testte dene.",
      answer: null,
    });
    const answered = detail.timeline.at(-1)!;
    expect(answered).toMatchObject({ kind: "answered", outcome: "changes_requested", actor: { id: users.member } });
    // Decisions asked later on the same task are not "earlier" ones.
    expect(detail.timeline.some((entry) => entry.kind === "earlier_decision")).toBe(false);
    // It asked about no version of the piece.
    expect(detail.origin.creative?.decidedVersion).toBeNull();
  });

  it("shows a routed board approval with its task", async () => {
    const detail = await read(board(users.member), "approval", subjects.approval!);
    expect(detail.subject).toMatchObject({ kind: "approval", type: "request_board_approval", status: "pending" });
    expect(detail.question).toBe("Panel için yeni sunucu alınsın mı?");
    expect(detail.item).toMatchObject({ subjectKind: "approval", subjectId: subjects.approval });
    expect(detail.origin.task?.id).toBe(taskIds["Panel düzeltmesi"]);
    expect(detail.origin.preparedBy?.name).toBe("Panel Ajanı");
  });

  it("builds an open approval's item for that one approval, the same as the Decision Center's", async () => {
    for (const actor of [board(users.member), board(users.owner, "owner")]) {
      const detail = await read(actor, "approval", subjects.approval!);
      const center = await decisionRoutingService(db).center(companyId, actor.userId, "all", {
        readCondition: await issueReadSqlCondition(db, actor as never),
        viewer: decisionViewerAccess(actor as never, companyId),
      });
      const centerItem = center.items.find((entry) => entry.subjectKind === "approval" && entry.subjectId === subjects.approval);
      expect(centerItem, actor.userId).toBeTruthy();
      expect(detail.item, actor.userId).toEqual(JSON.parse(JSON.stringify(centerItem)));
    }
    // The owner answers it as the owner (the member decides it).
    expect((await read(board(users.owner, "owner"), "approval", subjects.approval!)).item).toMatchObject({
      viewerCanAnswer: true,
      answeringAsOwner: true,
      isMine: false,
    });
  });

  it("keeps approvals linked to a private task away from a member who may not read it", async () => {
    const member = board(users.member);
    const owner = board(users.owner, "owner");
    const hidden = await request(app(member)).get(path("approval", subjects["mixed-approval"]!));
    expect(hidden.status).toBe(404);
    expect(hidden.text).not.toContain("Karma onay");
    expect((await read(owner, "approval", subjects["mixed-approval"]!)).outcome).toMatchObject({ outcome: "approved" });

    // Earlier and similar decisions of a question on the readable task leave that approval out for the member.
    const earlierOf = (detail: DecisionDetail) =>
      detail.timeline.filter((entry) => entry.kind === "earlier_decision").map((entry) => entry.decision!.subjectId);
    const forMember = await read(member, "interaction", subjects["strategy-open"]!);
    expect(earlierOf(forMember)).toEqual([subjects["revised-approval"]]);
    expect(forMember.similar.map((entry) => entry.subjectId)).toEqual([subjects["revised-approval"]]);
    expect(JSON.stringify(forMember)).not.toContain("Karma onay");
    const forOwner = await read(owner, "interaction", subjects["strategy-open"]!);
    expect(earlierOf(forOwner).sort()).toEqual([subjects["mixed-approval"], subjects["revised-approval"]].sort());
    expect(forOwner.similar.map((entry) => entry.subjectId)).toEqual([subjects["revised-approval"], subjects["mixed-approval"]]);
  });

  it("shows an approval that asked for changes, with who asked and the note", async () => {
    const detail = await read(board(users.member), "approval", subjects["revised-approval"]!);
    expect(detail.subject).toMatchObject({ kind: "approval", status: "revision_requested" });
    expect(detail.item).toBeNull();
    expect(detail.outcome).toEqual({
      outcome: "changes_requested",
      answeredBy: { kind: "user", id: users.member, name: "member" },
      answeredAt: ago(HOUR_MS).toISOString(),
      note: "Fiyatı yeniden hesapla.",
      answer: null,
    });
    expect(detail.timeline.at(-1)).toMatchObject({ kind: "answered", outcome: "changes_requested" });
  });

  it("shows what was chosen on question and item-list cards, and a rejected suggestion's note", async () => {
    const member = board(users.member);
    const choice = await read(member, "interaction", subjects.choice!);
    expect(choice.question).toBe("Buton rengi ne olsun?");
    expect(choice.outcome).toMatchObject({
      outcome: "answered",
      answer: { choices: [{ question: "Hangi renk?", labels: ["Yeşil"], otherText: null }] },
    });
    const verdicts = await read(member, "interaction", subjects.verdicts!);
    expect(verdicts.outcome?.answer).toEqual({
      verdicts: [
        { label: "Giriş ekranı", verdict: "approve", reason: null },
        { label: "Ödeme ekranı", verdict: "reject", reason: "Renk koyu." },
      ],
    });
    const suggested = await read(member, "interaction", subjects.suggested!);
    expect(suggested.outcome).toMatchObject({ outcome: "rejected", note: "Önce plan yaz.", answer: null });
  });

  it("names a card that closed without an answer as closed, with who closed it", async () => {
    const detail = await read(board(users.member), "interaction", subjects.closed!);
    expect(detail.outcome).toMatchObject({ outcome: "cancelled", answeredBy: { id: users.owner }, note: "Yeni revizyon geldi." });
    expect(detail.timeline.at(-1)).toMatchObject({ kind: "closed", outcome: "cancelled", actor: { id: users.owner } });
    expect(detail.timeline.some((entry) => entry.kind === "answered")).toBe(false);
  });

  it("shows the time to answer running out, and who the task was given to when it was opened", async () => {
    const late = await read(board(users.member), "interaction", subjects.late!);
    expect(late.timeline.map((entry) => entry.kind)).toEqual(["task_created", "task_assigned", "card_opened", "deadline_passed"]);
    expect(late.timeline[1]).toMatchObject({
      at: late.timeline[0]!.at,
      actor: { id: users.owner },
      assignee: { kind: "user", id: users.member, name: "member" },
    });
    expect(late.timeline[3]!.at).toBe(ago(6 * HOUR_MS).toISOString());
    // A decision answered before its time ran out has no such step.
    const earlier = await read(board(users.member), "interaction", subjects.earlier!);
    expect(earlier.timeline.some((entry) => entry.kind === "deadline_passed")).toBe(false);
  });

  it("takes the task's run secrets out of the card, its technical part and the comments", async () => {
    const detail = await read(board(users.member), "interaction", subjects.secret!);
    expect(JSON.stringify(detail)).not.toContain(SECRET);
    expect(detail.card?.technicalDetails).toBe(`Eski anahtar: ${REDACTED_EVENT_VALUE}`);
    expect(detail.technicalDetails.cardDetails).toBe(`Eski anahtar: ${REDACTED_EVENT_VALUE}`);
    expect(detail.comments.map((comment) => comment.body)).toEqual([`Bunu sil: ${REDACTED_EVENT_VALUE}`]);
  });

  it("answers 404 for another company's decision, a malformed path and a missing one", async () => {
    const member = board(users.member);
    const other = await request(app(member)).get(path("interaction", subjects["other-company"]!));
    expect(other.status).toBe(404);
    expect(other.body).toMatchObject({ code: "not_found" });
    expect(other.text).not.toContain("Başka şirket işi");
    for (const target of [path("decision", subjects.open!), path("interaction", "not-a-uuid"), path("approval", randomUUID())]) {
      const res = await request(app(member)).get(target);
      expect(res.status, target).toBe(404);
    }
    // The question exists, but under an approval path it is no approval.
    expect((await request(app(member)).get(path("approval", subjects.open!))).status).toBe(404);
    // A person of another company may not ask this company at all.
    expect((await request(app(board(users.ownerB, "owner", otherCompanyId))).get(path("interaction", subjects.open!))).status).toBe(403);
    expect((await request(app(null)).get(path("interaction", subjects.open!))).status).toBe(401);
  });

  it("answers 404 for a question on a private task the member may not read, as for a missing one", async () => {
    const hidden = await request(app(board(users.member))).get(path("interaction", subjects["private-open"]!));
    expect(hidden.status).toBe(404);
    expect(hidden.body).toMatchObject({ code: "not_found" });
    expect(hidden.text).not.toContain("Gizli");
    // The task's creator reads it.
    const shown = await read(board(users.owner, "owner"), "interaction", subjects["private-open"]!);
    expect(shown.origin.task?.title).toBe("Gizli iş");
  });

  it("keeps low-trust agents and scoped keys out, and lets a standard agent read without a suggestion", async () => {
    const lowTrust = await request(app(agent(agentIds.lowTrust, { kind: "standard" }))).get(path("interaction", subjects.open!));
    expect(lowTrust.status).toBe(403);
    expect(lowTrust.body).toMatchObject({ code: "task_list_access_denied" });
    expect(lowTrust.text).not.toContain("Panel düzeltmesi");
    for (const scope of [
      { kind: "task_bridge", projectId },
      { kind: "skill_test", issueId: taskIds["Panel düzeltmesi"] },
    ]) {
      const scoped = await request(app(agent(agentIds.builder, scope))).get(path("interaction", subjects.open!));
      expect(scoped.status, scope.kind).toBe(403);
      expect(scoped.body).toMatchObject({ code: "scoped_key_denied" });
    }
    const standard = await read(agent(agentIds.builder, { kind: "standard" }), "interaction", subjects.open!);
    expect(standard.delegationHint).toBeNull();
    expect(standard.item?.isMine).toBe(false);
  });

  it("lists similar answered decisions of the room and type, leaving out tasks the viewer may not read", async () => {
    const member = await read(board(users.member), "interaction", subjects.open!);
    expect(member.similar.map((entry) => entry.subjectId)).toEqual([
      subjects["approved-1"],
      subjects["approved-2"],
      subjects["approved-3"],
    ]);
    expect(member.similar[0]).toMatchObject({
      outcome: "approved",
      answeredByName: "member",
      question: "Eski iş 1 için küçük düzeltme yapılsın mı?",
      issue: { id: taskIds["Eski iş 1"], title: "Eski iş 1" },
    });
    expect(JSON.stringify(member)).not.toContain("Gizli");
    // The private task's creator sees its decision first.
    const owner = await read(board(users.owner, "owner"), "interaction", subjects.open!);
    expect(owner.similar.map((entry) => entry.subjectId)).toEqual([
      subjects["private-answered"],
      subjects["approved-1"],
      subjects["approved-2"],
    ]);
  });

  it("suggests leaving the type to the room after five approvals, never for a store question or once a rule is written", async () => {
    const member = await read(board(users.member), "interaction", subjects.open!);
    expect(member.delegationHint).toEqual({
      room: expect.objectContaining({ id: rooms.teknoloji, key: "teknoloji" }),
      category: "technical",
      approvedInARow: DECISION_DELEGATION_STREAK,
      // The run: the oldest and the newest of the member's five approvals.
      streakStartsAt: ago(DAY_MS - MINUTE_MS).toISOString(),
      streakEndsAt: ago(DAY_MS - 5 * MINUTE_MS).toISOString(),
    });
    // The owner answered only one decision of this room and type.
    expect((await read(board(users.owner, "owner"), "interaction", subjects.open!)).delegationHint).toBeNull();
    // A question about a store submission is never offered.
    expect((await read(board(users.member), "interaction", subjects.store!)).delegationHint).toBeNull();
    // Once the member wrote a rule for the room, the suggestion is gone.
    const [rule] = await db
      .insert(departmentStandingRules)
      .values({ companyId, departmentId: rooms.teknoloji!, body: "Teknik kararları oda verir.", createdByUserId: users.member })
      .returning();
    try {
      expect((await read(board(users.member), "interaction", subjects.open!)).delegationHint).toBeNull();
    } finally {
      await db.delete(departmentStandingRules).where(eq(departmentStandingRules.id, rule!.id));
    }
  });

  it("leaves decisions that can never go to a room out of the run, and never offers one whose card is about a store submission", async () => {
    // The member's newest answer: a device test they turned down. It says nothing about the room's other
    // technical decisions, so the five approvals before it still count.
    const id = await question("device-test", {
      issue: "Eski iş 2",
      status: "rejected",
      result: { version: 1, outcome: "rejected", reason: "Bir adım kırmızı." },
      resolvedBy: users.member,
      resolvedAt: ago(MINUTE_MS),
      createdAt: ago(10 * MINUTE_MS),
      route: { question: "Cihaz testinin bütün adımları geçti mi?", outcome: "rejected" },
    });
    try {
      expect((await read(board(users.member), "interaction", subjects.open!)).delegationHint).toMatchObject({
        approvedInARow: DECISION_DELEGATION_STREAK,
      });
    } finally {
      await db.delete(decisionRoutes).where(eq(decisionRoutes.subjectId, id));
      await db.delete(issueThreadInteractions).where(eq(issueThreadInteractions.id, id));
    }
    // A vague question whose card sends a build to the App Store stays with the owner.
    await question("card-store", {
      issue: "Eski iş 3",
      createdAt: ago(5 * MINUTE_MS),
      route: { question: "Bunu bu hafta yapalım mı?", card: { what: "Build App Store'a gönderilir." } },
    });
    expect((await read(board(users.member), "interaction", subjects["card-store"]!)).delegationHint).toBeNull();
  });

  it("never offers a budget decision to a room, even after five approvals in a row", async () => {
    const ids: string[] = [];
    for (let index = 1; index <= 5; index += 1) {
      await task(`Bütçe işi ${index}`, { projectId, createdAt: ago(3 * DAY_MS) });
      ids.push(
        await question(`budget-${index}`, {
          issue: `Bütçe işi ${index}`,
          status: "accepted",
          result: { version: 1, outcome: "accepted" },
          resolvedBy: users.owner,
          resolvedAt: ago(2 * DAY_MS - index * MINUTE_MS),
          createdAt: ago(2 * DAY_MS + index * HOUR_MS),
          route: { question: `Reklam payı ${index} artsın mı?`, room: "yonetim", category: "budget", outcome: "approved", deciders: [users.owner] },
        }),
      );
    }
    ids.push(
      await question("budget-open", {
        issue: "Bütçe işi 1",
        createdAt: ago(10 * MINUTE_MS),
        route: { question: "Reklam payı yeniden artsın mı?", room: "yonetim", category: "budget", deciders: [users.owner] },
      }),
    );
    const owner = board(users.owner, "owner");
    expect((await read(owner, "interaction", subjects["budget-open"]!)).delegationHint).toBeNull();
    // The same run in an ordinary type is offered: the type alone keeps the budget one out.
    await db.update(decisionRoutes).set({ category: "strategy" }).where(inArray(decisionRoutes.subjectId, ids));
    expect((await read(owner, "interaction", subjects["budget-open"]!)).delegationHint).toMatchObject({
      category: "strategy",
      room: { key: "yonetim" },
    });
  });
});
