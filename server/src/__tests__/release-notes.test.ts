import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  departments,
  issues,
  projects,
  roadmapItems,
} from "@paperclipai/db";
import { normalizeChecklistOwner, normalizeStoreLocale, releaseNoteLength } from "@paperclipai/shared";
import { errorHandler } from "../middleware/error-handler.js";
import { releaseRoutes } from "../routes/releases.js";
import { departmentService } from "../services/departments/departments.js";
import { withChecklistStep } from "../services/departments/release-checklist.js";
import { buildInternalReleaseNoteDraft, formatReleaseVersionLabel } from "../services/departments/release-notes.js";
import { roadmapService } from "../services/departments/roadmap.js";
import { sortReleased, sortUpcoming } from "../services/departments/version-history.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

describe("release note helpers", () => {
  it("reads a version label like the app's own version", () => {
    expect(formatReleaseVersionLabel({ projectName: "Securezone", platform: "ios", label: "5.0.9", title: "x" })).toBe(
      "Securezone iOS 5.0.9",
    );
    expect(formatReleaseVersionLabel({ projectName: "SecureField", platform: "macos", label: "7.7", title: "x" })).toBe(
      "SecureField macOS 7.7",
    );
    // The product name already names the platform; servers and panels need no platform word.
    expect(formatReleaseVersionLabel({ projectName: "Securezone iOS", platform: "ios", label: "5.0.9", title: "x" })).toBe(
      "Securezone iOS 5.0.9",
    );
    expect(formatReleaseVersionLabel({ projectName: "SecureField Mac", platform: "macos", label: "7.7", title: "x" })).toBe(
      "SecureField Mac 7.7",
    );
    expect(formatReleaseVersionLabel({ projectName: "VPN-Node", platform: "server", label: "3.1.8", title: "x" })).toBe(
      "VPN-Node 3.1.8",
    );
    // No version label: the version comes from the title (the shared release-work formatter).
    expect(
      formatReleaseVersionLabel({ projectName: "Örnek mobil", platform: "other", label: null, title: "Örnek mobil 2.4 (1)" }),
    ).toBe("Örnek mobil 2.4 (1)");
  });

  it("drafts what changed, for whom and the known risks from the tasks", () => {
    const draft = buildInternalReleaseNoteDraft({
      versionLabel: "Securezone iOS 5.0.9",
      productName: "Securezone iOS",
      releaseSummary: "Black Friday sürümü",
      tasks: [
        { identifier: "SZ-5", title: "Teklifler premium bilgisini beklesin", status: "done", priority: "medium", summary: null },
        { identifier: "SZ-1", title: "Restore", status: "done", priority: "critical", summary: "Arapça ekranlarda Restore düğmesi tam görünür" },
        { identifier: "SZ-2", title: "Black Friday ekranı", status: "in_review", priority: "high", summary: "x" },
        { identifier: "SZ-3", title: "Engelli ağlarda giriş", status: "blocked", priority: "low", summary: "y" },
        { identifier: "SZ-4", title: "Vazgeçilen iş", status: "cancelled", priority: "high", summary: "z" },
      ],
    });
    const lines = draft.body.split("\n");
    expect(lines[0]).toBe("Securezone iOS 5.0.9 · iç sürüm notu");
    expect(lines).toContain("- Securezone iOS kullanıcıları.");
    expect(lines).toContain("- Black Friday sürümü.");
    const changed = lines.indexOf("Ne değişti");
    const risks = lines.indexOf("Bilinen riskler");
    expect(changed).toBeGreaterThan(0);
    expect(risks).toBeGreaterThan(changed);
    // Critical first; a task without a summary is named by its title.
    expect(lines.slice(changed + 1, changed + 3)).toEqual([
      "- Arapça ekranlarda Restore düğmesi tam görünür. (SZ-1)",
      "- Teklifler premium bilgisini beklesin. (SZ-5)",
    ]);
    // Blocked work first, then the rest that is not done; cancelled work is left out.
    expect(lines.slice(risks + 1)).toEqual([
      "- SZ-3 Engelli ağlarda giriş: henüz bitmedi (bekliyor).",
      "- SZ-2 Black Friday ekranı: henüz bitmedi (incelemede).",
    ]);
    expect(draft.body).not.toContain("SZ-4");
    expect(draft).toMatchObject({ changeCount: 2, riskCount: 2 });

    const empty = buildInternalReleaseNoteDraft({ versionLabel: "X 1.0", productName: null, releaseSummary: null, tasks: [] });
    expect(empty.body).toContain("- Henüz biten iş yok.");
    expect(empty.body).toContain("- Bilinen risk yok: bağlı işlerin hepsi bitti.");
  });

  it("counts private tasks in the draft without their title, summary or identifier", () => {
    const draft = buildInternalReleaseNoteDraft({
      versionLabel: "Securezone iOS 5.0.9",
      productName: "Securezone iOS",
      releaseSummary: null,
      tasks: [
        { identifier: "SZ-1", title: "Açık iş", status: "done", priority: "high", summary: "Herkesin gördüğü değişiklik" },
        { identifier: "SZ-8", title: "Gizli ödeme işi", status: "done", priority: "high", summary: "Gizli özet", restricted: true },
        { identifier: "SZ-9", title: "Gizli hukuk işi", status: "blocked", priority: "high", summary: null, restricted: true },
        { identifier: "SZ-10", title: "Gizli sözleşme", status: "todo", priority: "low", summary: null, restricted: true },
      ],
    });
    expect(draft.body).toContain("- Herkesin gördüğü değişiklik. (SZ-1)");
    expect(draft.body).toContain("- 1 gizli iş (adı bu notta yazılmaz).");
    expect(draft.body).toContain("- 2 gizli iş henüz bitmedi (adları bu notta yazılmaz).");
    for (const hidden of ["SZ-8", "SZ-9", "SZ-10", "Gizli ödeme", "Gizli özet", "Gizli hukuk", "Gizli sözleşme"]) {
      expect(draft.body).not.toContain(hidden);
    }
    expect(draft).toMatchObject({ changeCount: 2, riskCount: 2 });

    // Only private work: no "nothing done yet" or "no risks" line that would contradict the counts.
    const onlyPrivate = buildInternalReleaseNoteDraft({
      versionLabel: "X 1.0",
      productName: null,
      releaseSummary: null,
      tasks: [{ identifier: "SZ-8", title: "Gizli", status: "done", priority: "low", summary: null, restricted: true }],
    });
    expect(onlyPrivate.body).not.toContain("Henüz biten iş yok.");
    expect(onlyPrivate.body).toContain("- 1 gizli iş (adı bu notta yazılmaz).");
    expect(onlyPrivate.body).toContain("- Bilinen risk yok: bağlı işlerin hepsi bitti.");
  });

  it("writes store languages in the one form the database accepts", () => {
    expect(normalizeStoreLocale("EN_us")).toBe("en-US");
    expect(normalizeStoreLocale("zh-hans")).toBe("zh-Hans");
    expect(normalizeStoreLocale(" TR ")).toBe("tr");
    expect(normalizeStoreLocale("es-419")).toBe("es-419");
    expect(normalizeStoreLocale("english!")).toBeNull();
    expect(normalizeStoreLocale("en-US-x")).toBeNull();
    expect(normalizeStoreLocale("")).toBeNull();
    expect(releaseNoteLength("😀ab")).toBe(3);
  });

  it("stores checklist owners as role keys and reads the old Turkish names", () => {
    expect(normalizeChecklistOwner("Karar verenler")).toBe("deciders");
    expect(normalizeChecklistOwner("ŞİRKET SAHİBİ")).toBe("company_owner");
    expect(normalizeChecklistOwner("agents")).toBe("agents");
    expect(normalizeChecklistOwner("Berfu")).toBe("Berfu");
    expect(normalizeChecklistOwner("  ")).toBeNull();

    const now = new Date("2026-11-26T10:00:00.000Z");
    const list = [
      { key: "qa", label: "QA", done: true, doneAt: "2026-11-20T08:00:00.000Z", owner: "Ajanlar" },
      { key: "device_test", label: "Cihaz", done: false, owner: "Karar verenler" },
    ];
    const ticked = withChecklistStep(list, "device_test", { done: true }, now)!;
    expect(ticked.step).toMatchObject({ done: true, doneAt: now.toISOString(), owner: "deciders" });
    expect(ticked.checklist[0]).toEqual({ ...list[0], owner: "agents" });
    // Ticking a step that is already done keeps the time it was done.
    expect(withChecklistStep(list, "qa", { done: true }, now)!.step.doneAt).toBe("2026-11-20T08:00:00.000Z");
    expect(withChecklistStep(list, "qa", { done: false, note: " geri alındı " }, now)!.step).toMatchObject({
      done: false,
      doneAt: null,
      note: "geri alındı",
      owner: "agents",
    });
    expect(withChecklistStep(list, "missing", { done: true }, now)).toBeNull();
  });

  it("orders released versions newest first and open ones soonest first", () => {
    const row = (id: string, completedAt: string | null, targetDate: string | null) => ({
      id,
      completedAt,
      targetDate,
      sortOrder: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(
      sortReleased([row("a", "2026-10-01T00:00:00Z", null), row("b", "2026-11-20T00:00:00Z", null), row("c", null, "2026-12-01")]).map(
        (entry) => entry.id,
      ),
    ).toEqual(["b", "a", "c"]);
    expect(
      sortUpcoming([row("later", null, "2026-12-20"), row("none", null, null), row("soon", null, "2026-12-01")]).map(
        (entry) => entry.id,
      ),
    ).toEqual(["soon", "later", "none"]);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("release notes, checklist steps and version history", () => {
  let db!: ReturnType<typeof createDb>;
  let stopDb: (() => Promise<void>) | null = null;

  const companyA = randomUUID();
  const companyB = randomUUID();
  const users = {
    owner: `u-${randomUUID()}`,
    decider: `u-${randomUUID()}`,
    member: `u-${randomUUID()}`,
    ownerB: `u-${randomUUID()}`,
  };
  const agentA = randomUUID();
  const agentB = randomUUID();
  const project = {
    ios: randomUUID(),
    android: randomUUID(),
    panel: randomUUID(),
    loose: randomUUID(),
    personal: randomUUID(),
    archived: randomUUID(),
    other: randomUUID(),
  };
  const actors: Record<string, Express.Request["actor"]> = {};
  const plans = {} as Record<"release" | "android" | "released507" | "released508" | "next" | "campaign", string>;
  let roomName = "";
  let roomId = "";

  function app() {
    const server = express();
    server.use(express.json());
    server.use((req, _res, next) => {
      req.actor = actors[String(req.header("x-actor"))] ?? { type: "none", source: "none" };
      next();
    });
    server.use("/api", releaseRoutes(db));
    server.use(errorHandler);
    return server;
  }

  const notesPath = (itemId: string) => `/api/roadmap-items/${itemId}/release-notes`;

  async function activity(itemId: string, action: string) {
    return db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityId, itemId), eq(activityLog.action, action)));
  }

  async function seedIssue(values: Partial<typeof issues.$inferInsert> & { title: string }) {
    const [row] = await db
      .insert(issues)
      .values({ companyId: companyA, status: "todo", priority: "medium", ...values })
      .returning();
    return row!;
  }

  beforeAll(async () => {
    const started = await startEmbeddedPostgresTestDatabase("paperclip-release-notes-");
    stopDb = started.cleanup;
    db = createDb(started.connectionString);
    const now = new Date();
    await db.insert(companies).values([
      { id: companyA, name: "VPN test", issuePrefix: `R${companyA.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: companyB, name: "Other company", issuePrefix: `S${companyB.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId: companyA, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: companyA, principalType: "user", principalId: users.decider, status: "active", membershipRole: "operator" },
      { companyId: companyA, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
      { companyId: companyB, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agentA, companyId: companyA, name: "Uygulama Yöneticisi", role: "pm", status: "idle" },
      { id: agentB, companyId: companyB, name: "Other agent", role: "pm", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: project.ios, companyId: companyA, name: "Securezone iOS" },
      { id: project.android, companyId: companyA, name: "Securezone Android" },
      { id: project.panel, companyId: companyA, name: "Control Center" },
      { id: project.loose, companyId: companyA, name: "İç işler" },
      { id: project.personal, companyId: companyA, name: "Kişisel", visibility: "private", personalOwnerUserId: users.member },
      { id: project.archived, companyId: companyA, name: "Eski ürün", archivedAt: now },
      { id: project.other, companyId: companyB, name: "Other product" },
    ]);

    const depts = departmentService(db);
    await depts.applyPreset(companyA, {
      preset: "app_company",
      people: [
        { roomKey: "yonetim", userId: users.owner, role: "decider" },
        { roomKey: "teknoloji", userId: users.decider, role: "decider" },
        { roomKey: "teknoloji", userId: users.member, role: "member" },
      ],
      leads: [],
    });
    const technology = (await depts.list(companyA)).departments.find((room) => room.key === "teknoloji")!;
    roomName = technology.name;
    roomId = technology.id;
    await depts.setProjects((await depts.getById(technology.id))!, [
      project.ios,
      project.android,
      project.panel,
      project.personal,
      project.archived,
    ]);

    const roadmap = roadmapService(db);
    const create = async (input: Parameters<typeof roadmap.create>[1]) =>
      (await roadmap.create(companyA, input, { userId: users.owner, agentId: null })).id;
    plans.release = await create({ kind: "release", title: "Securezone iOS 5.0.9", label: "5.0.9", projectId: project.ios, targetDate: "2026-12-12" });
    plans.next = await create({ kind: "release", title: "Securezone iOS 5.1.0", label: "5.1.0", projectId: project.ios, targetDate: "2027-01-20" });
    plans.released507 = await create({ kind: "release", title: "Securezone iOS 5.0.7", label: "5.0.7", projectId: project.ios, status: "released" });
    plans.released508 = await create({ kind: "release", title: "Securezone iOS 5.0.8", label: "5.0.8", projectId: project.ios, status: "released" });
    plans.android = await create({ kind: "release", title: "Securezone Android 2.1", label: "2.1", projectId: project.android, metadata: { platform: "android" } });
    plans.campaign = await create({ kind: "campaign", title: "Black Friday 2026" });
    await create({ kind: "release", title: "Securezone iOS 5.0.6", label: "5.0.6", projectId: project.ios, status: "cancelled" });
    await db.update(roadmapItems).set({ completedAt: new Date("2026-10-01T09:00:00.000Z") }).where(eq(roadmapItems.id, plans.released507));
    await db.update(roadmapItems).set({ completedAt: new Date("2026-11-20T09:00:00.000Z") }).where(eq(roadmapItems.id, plans.released508));

    const tasks = [
      { identifier: "SZ-1", title: "Restore düğmesi", status: "done", priority: "critical", summary: "Arapça ekranlarda Restore düğmesi tam görünür" },
      { identifier: "SZ-2", title: "Black Friday ekranı", status: "in_review", priority: "high", summary: "Açılışta Black Friday teklifi" },
      { identifier: "SZ-3", title: "Engelli ağlarda giriş", status: "blocked", priority: "medium", summary: "İlk giriş engelli ağda da çalışır" },
      { identifier: "SZ-4", title: "Vazgeçilen iş", status: "cancelled", priority: "high", summary: "Artık yok" },
      { identifier: "SZ-5", title: "Teklifler premium bilgisini beklesin", status: "done", priority: "medium", summary: null },
    ];
    for (const task of tasks) {
      const row = await seedIssue({ identifier: task.identifier, title: task.title, status: task.status, priority: task.priority, projectId: project.ios });
      await roadmap.setIssueItem({ id: row.id, companyId: companyA }, "release", plans.release, task.summary);
    }
    const shipped = await seedIssue({ identifier: "SZ-6", title: "5.0.8 işi", status: "done", projectId: project.ios });
    await roadmap.setIssueItem({ id: shipped.id, companyId: companyA }, "release", plans.released508, "Bildirimden açılışta reklam yok");
    // Open work outside a release: one in the iOS product, one in the panel (a room product with no release yet).
    await seedIssue({ identifier: "SZ-7", title: "Sürümsüz iOS işi", projectId: project.ios });
    await seedIssue({ identifier: "CC-1", title: "Panel işi", projectId: project.panel });
    await seedIssue({ identifier: "CC-2", title: "Biten panel işi", status: "done", projectId: project.panel });
    await seedIssue({ identifier: "CC-3", title: "Gizli panel işi", projectId: project.panel, hiddenAt: now });
    await seedIssue({ identifier: "IN-1", title: "Ürün olmayan proje işi", projectId: project.loose });
    await seedIssue({ identifier: "KS-1", title: "Kişisel iş", projectId: project.personal });
    await seedIssue({ identifier: "ES-1", title: "Arşivli ürün işi", projectId: project.archived });

    const board = (userId: string, companyId: string, membershipRole: string): Express.Request["actor"] => ({
      type: "board",
      source: "session",
      userId,
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole, status: "active" }],
      isInstanceAdmin: false,
    });
    actors.owner = board(users.owner, companyA, "owner");
    actors.decider = board(users.decider, companyA, "operator");
    actors.member = board(users.member, companyA, "operator");
    actors.ownerB = board(users.ownerB, companyB, "owner");
    actors.agentA = { type: "agent", agentId: agentA, companyId: companyA, source: "agent_key" };
    actors.agentB = { type: "agent", agentId: agentB, companyId: companyB, source: "agent_key" };
    // Restricted keys of the same agent: a task bridge bound to one product, a skill test bound to one task.
    actors.bridge = {
      type: "agent",
      agentId: agentA,
      companyId: companyA,
      source: "agent_key",
      keyId: randomUUID(),
      keyScope: { kind: "task_bridge", projectId: project.ios },
    };
    actors.skillTest = {
      type: "agent",
      agentId: agentA,
      companyId: companyA,
      source: "agent_jwt",
      keyScope: { kind: "skill_test", issueId: randomUUID() },
    };
  }, 60_000);

  afterAll(async () => {
    await stopDb?.();
  });

  it("shows who may approve and starts with no notes", async () => {
    const asDecider = await request(app()).get(notesPath(plans.release)).set("x-actor", "decider");
    expect(asDecider.status).toBe(200);
    expect(asDecider.body).toMatchObject({
      roadmapItemId: plans.release,
      versionLabel: "Securezone iOS 5.0.9",
      platform: "ios",
      internal: null,
      store: [],
      storeApproval: { approved: 0, total: 0 },
      storeBodyMax: 4000,
      canApprove: true,
    });
    expect(asDecider.body.approvers.room.name).toBe(roomName);
    expect(asDecider.body.approvers.deciders).toEqual([{ userId: users.decider, name: "decider" }]);
    expect(asDecider.body.approvers.owners).toEqual([{ userId: users.owner, name: "owner" }]);
    for (const [actor, canApprove] of [["owner", true], ["member", false], ["agentA", false]] as const) {
      const res = await request(app()).get(notesPath(plans.release)).set("x-actor", actor);
      expect(res.status).toBe(200);
      expect(res.body.canApprove).toBe(canApprove);
    }
    const campaign = await request(app()).get(notesPath(plans.campaign)).set("x-actor", "owner");
    expect(campaign.status).toBe(422);
    expect(campaign.body.code).toBe("release_note_not_release");
  });

  it("drafts the internal note from the tasks and asks before replacing an edited one", async () => {
    const generated = await request(app())
      .post(`${notesPath(plans.release)}/internal/generate`)
      .set("x-actor", "agentA")
      .send({});
    expect(generated.status).toBe(201);
    const note = generated.body.note;
    expect(note).toMatchObject({ kind: "internal", locale: "", status: "draft", updatedByName: "Uygulama Yöneticisi" });
    expect(note.generatedAt).not.toBeNull();
    expect(note.body).toContain("Securezone iOS 5.0.9 · iç sürüm notu");
    expect(note.body).toContain("- Arapça ekranlarda Restore düğmesi tam görünür. (SZ-1)");
    expect(note.body).toContain("- Teklifler premium bilgisini beklesin. (SZ-5)");
    expect(note.body.indexOf("SZ-3 Engelli")).toBeLessThan(note.body.indexOf("SZ-2 Black Friday"));
    expect(note.body).not.toContain("SZ-4");
    expect(generated.body.notes.internal.id).toBe(note.id);

    const edited = await request(app())
      .put(`${notesPath(plans.release)}/internal`)
      .set("x-actor", "member")
      .send({ body: "Elle yazılmış not", expectedUpdatedAt: note.updatedAt });
    expect(edited.status).toBe(200);
    expect(edited.body.note).toMatchObject({ body: "Elle yazılmış not", updatedByName: "member" });

    const stale = await request(app())
      .put(`${notesPath(plans.release)}/internal`)
      .set("x-actor", "owner")
      .send({ body: "Eski sürüme göre yazılmış", expectedUpdatedAt: note.updatedAt });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("release_note_changed");

    const refused = await request(app())
      .post(`${notesPath(plans.release)}/internal/generate`)
      .set("x-actor", "owner")
      .send({});
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("release_note_overwrite_required");

    // A replace confirmed against an older version than the one on the server is refused.
    const staleReplace = await request(app())
      .post(`${notesPath(plans.release)}/internal/generate`)
      .set("x-actor", "owner")
      .send({ overwrite: true, expectedUpdatedAt: note.updatedAt });
    expect(staleReplace.status).toBe(409);
    expect(staleReplace.body.code).toBe("release_note_changed");

    const replaced = await request(app())
      .post(`${notesPath(plans.release)}/internal/generate`)
      .set("x-actor", "owner")
      .send({ overwrite: true, expectedUpdatedAt: edited.body.note.updatedAt });
    expect(replaced.status).toBe(200);
    expect(replaced.body.note.body).toContain("Ne değişti");
    expect(replaced.body.note.updatedByName).toBe("owner");

    expect(await activity(plans.release, "roadmap_item.release_note_generated")).toHaveLength(2);
    const updates = await activity(plans.release, "roadmap_item.release_note_updated");
    expect(updates).toHaveLength(1);
    expect(updates[0]!.details).toMatchObject({ kind: "internal", created: false });
    expect(JSON.stringify(updates[0]!.details)).not.toContain("Elle yazılmış");
  });

  it("keeps one store text per language and holds each store's length limit", async () => {
    const created = await request(app())
      .put(`${notesPath(plans.release)}/store/en-us`)
      .set("x-actor", "agentA")
      .send({ body: "  The Restore button shows in full on Arabic screens.  " });
    expect(created.status).toBe(201);
    expect(created.body.note).toMatchObject({
      kind: "store",
      locale: "en-US",
      status: "draft",
      body: "The Restore button shows in full on Arabic screens.",
      maxLength: 4000,
    });

    const badLocale = await request(app()).put(`${notesPath(plans.release)}/store/english!`).set("x-actor", "agentA").send({ body: "x" });
    expect(badLocale.status).toBe(422);
    expect(badLocale.body.code).toBe("release_note_locale_invalid");

    const blank = await request(app()).put(`${notesPath(plans.release)}/store/tr`).set("x-actor", "agentA").send({ body: "   " });
    expect(blank.status).toBe(422);
    expect(blank.body.code).toBe("release_note_empty");

    const tooLong = await request(app()).put(`${notesPath(plans.release)}/store/tr`).set("x-actor", "agentA").send({ body: "a".repeat(4001) });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body).toMatchObject({ code: "release_note_too_long", details: { params: { max: 4000, length: 4001 } } });

    // Characters are counted as the store counts them: 4000 emoji fit.
    const emoji = await request(app()).put(`${notesPath(plans.release)}/store/tr`).set("x-actor", "agentA").send({ body: "🎉".repeat(4000) });
    expect(emoji.status).toBe(201);
    const turkish = await request(app())
      .put(`${notesPath(plans.release)}/store/tr`)
      .set("x-actor", "agentA")
      .send({ body: "Arapça ekranlarda Restore düğmesi artık tam görünüyor.", expectedUpdatedAt: emoji.body.note.updatedAt });
    expect(turkish.status).toBe(200);
    expect(turkish.body.notes.store.map((entry: { locale: string }) => entry.locale)).toEqual(["en-US", "tr"]);

    // Someone else wrote the language first.
    const race = await request(app())
      .put(`${notesPath(plans.release)}/store/tr`)
      .set("x-actor", "member")
      .send({ body: "Benim metnim", expectedUpdatedAt: null });
    expect(race.status).toBe(409);
    expect(race.body.code).toBe("release_note_changed");

    // Google Play accepts 500 characters.
    const play = await request(app()).put(`${notesPath(plans.android)}/store/tr`).set("x-actor", "agentA").send({ body: "a".repeat(501) });
    expect(play.status).toBe(422);
    expect(play.body.details.params.max).toBe(500);
    const playOk = await request(app()).put(`${notesPath(plans.android)}/store/tr`).set("x-actor", "agentA").send({ body: "a".repeat(500) });
    expect(playOk.status).toBe(201);
    expect(playOk.body.notes.storeBodyMax).toBe(500);

    const createdLog = await activity(plans.release, "roadmap_item.release_note_created");
    expect(createdLog.map((row) => (row.details as { locale: string }).locale).sort()).toEqual(["en-US", "tr"]);
  });

  it("lets only the room's deciders and the owners approve, and an edit takes the approval back", async () => {
    const before = (await request(app()).get(notesPath(plans.release)).set("x-actor", "decider")).body;
    const english = before.store.find((entry: { locale: string }) => entry.locale === "en-US");

    const byAgent = await request(app()).post(`${notesPath(plans.release)}/store/en-US/approve`).set("x-actor", "agentA").send({});
    expect(byAgent.status).toBe(403);
    expect(byAgent.body.code).toBe("release_note_approve_requires_person");

    const byMember = await request(app()).post(`${notesPath(plans.release)}/store/en-US/approve`).set("x-actor", "member").send({});
    expect(byMember.status).toBe(403);
    expect(byMember.body).toMatchObject({ code: "release_note_approve_forbidden", details: { params: { room: roomName } } });

    const stale = await request(app())
      .post(`${notesPath(plans.release)}/store/en-US/approve`)
      .set("x-actor", "decider")
      .send({ expectedUpdatedAt: "2020-01-01T00:00:00.000Z" });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("release_note_changed");

    const approved = await request(app())
      .post(`${notesPath(plans.release)}/store/en-US/approve`)
      .set("x-actor", "decider")
      .send({ expectedUpdatedAt: english.updatedAt });
    expect(approved.status).toBe(200);
    expect(approved.body.note).toMatchObject({ status: "approved", approvedByUserId: users.decider, approvedByName: "decider" });
    expect(approved.body.notes.storeApproval).toEqual({ approved: 1, total: 2 });

    const again = await request(app()).post(`${notesPath(plans.release)}/store/en-US/approve`).set("x-actor", "owner").send({});
    expect(again.status).toBe(200);
    expect(again.body.note.approvedByUserId).toBe(users.decider);
    expect(await activity(plans.release, "roadmap_item.release_note_approved")).toHaveLength(1);

    // The same text again is no change; a new text goes back to draft.
    const same = await request(app())
      .put(`${notesPath(plans.release)}/store/en-US`)
      .set("x-actor", "agentA")
      .send({ body: english.body });
    expect(same.body.note.status).toBe("approved");
    const changed = await request(app())
      .put(`${notesPath(plans.release)}/store/en-US`)
      .set("x-actor", "agentA")
      .send({ body: "Restore now shows in full on Arabic screens." });
    expect(changed.status).toBe(200);
    expect(changed.body.note).toMatchObject({ status: "draft", approvedAt: null, approvedByUserId: null });
    const updates = await activity(plans.release, "roadmap_item.release_note_updated");
    expect(updates.some((row) => (row.details as { approvalCleared?: boolean }).approvalCleared === true)).toBe(true);

    const byOwner = await request(app()).post(`${notesPath(plans.release)}/store/tr/approve`).set("x-actor", "owner").send({});
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.notes.storeApproval).toEqual({ approved: 1, total: 2 });
  });

  it("lets only a person remove a store text", async () => {
    const approvedByAgent = await request(app()).delete(`${notesPath(plans.release)}/store/tr`).set("x-actor", "agentA");
    expect(approvedByAgent.status).toBe(403);
    expect(approvedByAgent.body.code).toBe("release_note_remove_requires_person");

    // The two-step path is closed too: an agent's change turns the approved text into a draft, which it still cannot remove.
    const reworded = await request(app())
      .put(`${notesPath(plans.release)}/store/tr`)
      .set("x-actor", "agentA")
      .send({ body: "Restore düğmesi Arapça ekranlarda artık tam görünüyor." });
    expect(reworded.body.note.status).toBe("draft");
    const draftByAgent = await request(app()).delete(`${notesPath(plans.release)}/store/tr`).set("x-actor", "agentA");
    expect(draftByAgent.status).toBe(403);
    expect(draftByAgent.body.code).toBe("release_note_remove_requires_person");
    const approvedAgain = await request(app()).post(`${notesPath(plans.release)}/store/tr/approve`).set("x-actor", "owner");
    expect(approvedAgain.status).toBe(200);

    const draftByPerson = await request(app()).delete(`${notesPath(plans.release)}/store/en-US`).set("x-actor", "member");
    expect(draftByPerson.status).toBe(200);
    expect(draftByPerson.body.note).toBeNull();
    expect(draftByPerson.body.notes.store.map((entry: { locale: string }) => entry.locale)).toEqual(["tr"]);

    const approvedByPerson = await request(app()).delete(`${notesPath(plans.release)}/store/tr`).set("x-actor", "member");
    expect(approvedByPerson.status).toBe(200);
    const missing = await request(app()).delete(`${notesPath(plans.release)}/store/tr`).set("x-actor", "member");
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("release_note_not_found");
    const removed = await activity(plans.release, "roadmap_item.release_note_deleted");
    expect(removed.map((row) => (row.details as { previousStatus: string }).previousStatus).sort()).toEqual(["approved", "draft"]);
  });

  it("keeps company boundaries and answers 404 for ids that are not plans", async () => {
    const otherCompany = await request(app()).get(notesPath(plans.release)).set("x-actor", "ownerB");
    expect(otherCompany.status).toBe(404);
    const otherAgent = await request(app()).put(`${notesPath(plans.release)}/store/tr`).set("x-actor", "agentB").send({ body: "x" });
    expect(otherAgent.status).toBe(404);
    const malformed = await request(app()).get("/api/roadmap-items/not-a-uuid/release-notes").set("x-actor", "owner");
    expect(malformed.status).toBe(404);
    const unknown = await request(app()).get(notesPath(randomUUID())).set("x-actor", "owner");
    expect(unknown.status).toBe(404);
    const anonymous = await request(app()).get(notesPath(plans.release));
    expect(anonymous.status).toBe(404);
    // Malformed, unknown and other company's ids answer with the same body.
    for (const res of [otherCompany, otherAgent, malformed, unknown, anonymous]) {
      expect(res.body).toEqual({ error: "Plan bulunamadı", code: "not_found" });
    }
    const history = await request(app()).get(`/api/projects/${project.ios}/version-history`).set("x-actor", "ownerB");
    expect(history.status).toBe(404);
    const badProject = await request(app()).get("/api/projects/nope/version-history").set("x-actor", "owner");
    expect(badProject.status).toBe(404);
    const unknownProject = await request(app()).get(`/api/projects/${randomUUID()}/version-history`).set("x-actor", "owner");
    for (const res of [history, badProject, unknownProject]) {
      expect(res.body).toEqual({ error: "Ürün bulunamadı", code: "not_found" });
    }
  });

  it("keeps task-bridge and skill-test keys out of release notes, checklists and the version history", async () => {
    for (const actor of ["bridge", "skillTest"]) {
      const read = await request(app()).get(notesPath(plans.release)).set("x-actor", actor);
      expect(read.status).toBe(403);
      expect(read.body.code).toBe("release_note_access_denied");
      const write = await request(app()).put(`${notesPath(plans.release)}/store/fr-FR`).set("x-actor", actor).send({ body: "Texte" });
      expect(write.status).toBe(403);
      const draft = await request(app()).post(`${notesPath(plans.release)}/internal/generate`).set("x-actor", actor).send({ overwrite: true });
      expect(draft.status).toBe(403);
      const tick = await request(app()).patch(`/api/roadmap-items/${plans.release}/checklist/qa`).set("x-actor", actor).send({ done: true });
      expect(tick.status).toBe(403);
      // Like GET /projects/:id, a product outside the key's boundary is "not found".
      const history = await request(app()).get(`/api/projects/${project.ios}/version-history`).set("x-actor", actor);
      expect(history.status).toBe(404);
      expect(history.body.code).toBe("not_found");
    }
    const notes = await request(app()).get(notesPath(plans.release)).set("x-actor", "agentA");
    expect(notes.status).toBe(200);
    expect(notes.body.store.some((entry: { locale: string }) => entry.locale === "fr-FR")).toBe(false);
  });

  it("leaves private tasks' titles out of the shared internal note", async () => {
    const roadmap = roadmapService(db);
    const open = await seedIssue({ identifier: "SA-1", title: "Android açık iş", status: "done", projectId: project.android });
    const secret = await seedIssue({
      identifier: "SA-2",
      title: "Gizli ödeme anlaşması",
      status: "done",
      projectId: project.android,
      visibility: "private",
      createdByUserId: users.owner,
    });
    const secretRisk = await seedIssue({
      identifier: "SA-3",
      title: "Gizli hukuk işi",
      status: "blocked",
      projectId: project.android,
      visibility: "private",
      createdByUserId: users.owner,
    });
    await roadmap.setIssueItem({ id: open.id, companyId: companyA }, "release", plans.android, "Android herkese açık değişiklik");
    await roadmap.setIssueItem({ id: secret.id, companyId: companyA }, "release", plans.android, "Gizli özet");
    await roadmap.setIssueItem({ id: secretRisk.id, companyId: companyA }, "release", plans.android, null);

    // The owner can read the private tasks, but the note is for the whole company. No JSON body is needed.
    const res = await request(app()).post(`${notesPath(plans.android)}/internal/generate`).set("x-actor", "owner");
    expect(res.status).toBe(201);
    const body = res.body.note.body as string;
    expect(body).toContain("- Android herkese açık değişiklik. (SA-1)");
    expect(body).toContain("- 1 gizli iş (adı bu notta yazılmaz).");
    expect(body).toContain("- 1 gizli iş henüz bitmedi (adı bu notta yazılmaz).");
    for (const hidden of ["SA-2", "SA-3", "Gizli ödeme", "Gizli özet", "Gizli hukuk"]) expect(body).not.toContain(hidden);
  });

  it("ticks one checklist step at a time without losing another's tick", async () => {
    const [before] = await db.select().from(roadmapItems).where(eq(roadmapItems.id, plans.release));
    const owners = (before!.checklist as Array<{ key: string; owner: string }>).map((step) => step.owner);
    expect(new Set(owners)).toEqual(new Set(["agents", "deciders", "company_owner"]));

    const [qa, device] = await Promise.all([
      request(app()).patch(`/api/roadmap-items/${plans.release}/checklist/qa`).set("x-actor", "agentA").send({ done: true }),
      request(app()).patch(`/api/roadmap-items/${plans.release}/checklist/device_test`).set("x-actor", "decider").send({ done: true }),
    ]);
    expect(qa.status).toBe(200);
    expect(device.status).toBe(200);
    const [after] = await db.select().from(roadmapItems).where(eq(roadmapItems.id, plans.release));
    const steps = new Map((after!.checklist as Array<{ key: string; done: boolean; doneAt: string | null }>).map((step) => [step.key, step]));
    expect(steps.get("qa")).toMatchObject({ done: true });
    expect(steps.get("device_test")).toMatchObject({ done: true });
    expect(steps.get("qa")!.doneAt).not.toBeNull();

    const undone = await request(app())
      .patch(`/api/roadmap-items/${plans.release}/checklist/qa`)
      .set("x-actor", "member")
      .send({ done: false, note: "QA yeniden bakacak" });
    expect(undone.status).toBe(200);
    expect(undone.body.checklist.find((step: { key: string }) => step.key === "qa")).toMatchObject({
      done: false,
      doneAt: null,
      note: "QA yeniden bakacak",
    });

    const unknownStep = await request(app()).patch(`/api/roadmap-items/${plans.release}/checklist/nope`).set("x-actor", "member").send({ done: true });
    expect(unknownStep.status).toBe(404);
    expect(unknownStep.body.code).toBe("checklist_step_not_found");
    const otherCompany = await request(app()).patch(`/api/roadmap-items/${plans.release}/checklist/qa`).set("x-actor", "agentB").send({ done: true });
    expect(otherCompany.status).toBe(404);

    const logged = await activity(plans.release, "roadmap_item.checklist_step_set");
    expect(logged.map((row) => (row.details as { key: string }).key).sort()).toEqual(["device_test", "qa", "qa"]);

    // Old rows keep their Turkish owner names; reads give role keys.
    await db
      .update(roadmapItems)
      .set({ checklist: [{ key: "store_page", label: "Mağaza sayfası", done: false, owner: "Karar verenler" }] })
      .where(eq(roadmapItems.id, plans.next));
    const detail = await roadmapService(db).detail(plans.next);
    expect(detail?.checklist[0]?.owner).toBe("deciders");
  });

  it("lists a product's released versions newest first with their notes, then what comes next", async () => {
    await request(app()).post(`${notesPath(plans.released508)}/internal/generate`).set("x-actor", "agentA").send({});
    await request(app()).put(`${notesPath(plans.released508)}/store/tr`).set("x-actor", "agentA").send({ body: "Bildirimle açılışta reklam yok." });
    await request(app()).post(`${notesPath(plans.released508)}/store/tr/approve`).set("x-actor", "decider").send({});

    const res = await request(app()).get(`/api/projects/${project.ios}/version-history`).set("x-actor", "member");
    expect(res.status).toBe(200);
    expect(res.body.project).toMatchObject({ id: project.ios, name: "Securezone iOS", department: { name: roomName } });
    expect(res.body.released.map((entry: { versionLabel: string }) => entry.versionLabel)).toEqual([
      "Securezone iOS 5.0.8",
      "Securezone iOS 5.0.7",
    ]);
    expect(res.body.releasedTotal).toBe(2);
    const latest = res.body.released[0];
    expect(latest.releasedAt).toBe("2026-11-20T09:00:00.000Z");
    expect(latest.issueCount).toBe(1);
    expect(latest.internalNote.body).toContain("- Bildirimden açılışta reklam yok. (SZ-6)");
    expect(latest.storeNotes).toEqual([
      expect.objectContaining({ locale: "tr", body: "Bildirimle açılışta reklam yok.", status: "approved" }),
    ]);
    expect(res.body.released[1].internalNote).toBeNull();
    // Open releases, soonest first; the cancelled one is not "next".
    expect(res.body.upcoming.map((entry: { label: string }) => entry.label)).toEqual(["5.0.9", "5.1.0"]);
    expect(res.body.upcoming[0].issueCounts).toEqual({ total: 5, done: 2, open: 2 });
    expect(res.body.upcomingTotal).toBe(2);

    const agentView = await request(app()).get(`/api/projects/${project.ios}/version-history`).set("x-actor", "agentA");
    expect(agentView.status).toBe(200);
  });

  it("counts open tasks outside a release for every product, also one with no release yet", async () => {
    const roadmap = roadmapService(db);
    const list = await roadmap.list(companyA);
    const byProject = new Map(list.unassignedOpenTasks.map((entry) => [entry.projectId, entry.count]));
    // iOS: SZ-7. Panel: CC-1 (done and hidden tasks do not count). Not products: İç işler, personal, archived.
    expect(byProject.get(project.ios)).toBe(1);
    expect(byProject.get(project.panel)).toBe(1);
    expect(byProject.has(project.loose)).toBe(false);
    expect(byProject.has(project.personal)).toBe(false);
    expect(byProject.has(project.archived)).toBe(false);
    expect(list.unassignedOpenTasks.find((entry) => entry.projectId === project.panel)?.projectName).toBe("Control Center");

    const onlyPanel = await roadmap.list(companyA, { projectId: project.panel });
    expect(onlyPanel.unassignedOpenTasks).toEqual([{ projectId: project.panel, projectName: "Control Center", count: 1 }]);
    expect((await roadmap.list(companyA, { kind: "campaign" })).unassignedOpenTasks).toEqual([]);
  });

  // Last: it archives the room for a moment.
  it("gives an archived room's deciders no approval; the company owners still approve", async () => {
    const draft = await request(app()).put(`${notesPath(plans.next)}/store/de-DE`).set("x-actor", "agentA").send({ body: "Neu" });
    expect(draft.status).toBe(201);
    await db.update(departments).set({ archivedAt: new Date() }).where(eq(departments.id, roomId));
    try {
      const view = await request(app()).get(notesPath(plans.next)).set("x-actor", "decider");
      expect(view.status).toBe(200);
      expect(view.body).toMatchObject({ canApprove: false, approvers: { room: null, deciders: [] } });
      const refused = await request(app()).post(`${notesPath(plans.next)}/store/de-DE/approve`).set("x-actor", "decider");
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({ code: "release_note_approve_forbidden", details: { params: { room: null } } });
      const byOwner = await request(app()).post(`${notesPath(plans.next)}/store/de-DE/approve`).set("x-actor", "owner");
      expect(byOwner.status).toBe(200);
      expect(byOwner.body.note.status).toBe("approved");
    } finally {
      await db.update(departments).set({ archivedAt: null }).where(eq(departments.id, roomId));
    }
  });
});
