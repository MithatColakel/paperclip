import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  LOW_TRUST_REVIEW_PRESET,
  type CompanyFlowWaits,
  type DepartmentFlowWaits,
  type DepartmentOpenWork,
  type DepartmentsResponse,
  type FlowWaitList,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { releaseWorkRoutes } from "../routes/release-work.js";
import { departmentService } from "../services/departments/index.js";
import { flowWaitsService } from "../services/departments/flow-waits.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres flow-wait tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("work that waits in a room's flow (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = {
    owner: `u-${randomUUID()}`,
    operator: `u-${randomUUID()}`,
    ownerB: `u-${randomUUID()}`,
  };
  const agentIds = {
    techLead: randomUUID(),
    builder: randomUUID(),
    marketingLead: randomUUID(),
    lowTrust: randomUUID(),
    otherCompany: randomUUID(),
  };
  const projectIds = { controlCenter: randomUUID(), loose: randomUUID() };
  const itemIds = {
    release: randomUUID(),
    looseRelease: randomUUID(),
    campaign: randomUUID(),
    archived: randomUUID(),
    released: randomUUID(),
    cancelledCampaign: randomUUID(),
  };
  const rooms: Record<string, string> = {};
  const taskIds: Record<string, string> = {};
  let sequence = 0;

  async function task(name: string, values: Partial<typeof issues.$inferInsert> = {}) {
    sequence += 1;
    const [row] = await db
      .insert(issues)
      .values({
        companyId,
        title: name,
        status: "todo",
        priority: "medium",
        identifier: `FW-${sequence}`,
        ...values,
      })
      .returning();
    taskIds[name] = row!.id;
    return row!;
  }

  async function link(issueName: string, roadmapItemId: string, kind: "release" | "campaign") {
    await db.insert(roadmapItemIssues).values({ companyId, roadmapItemId, issueId: taskIds[issueName]!, kind });
  }

  async function logged(issueName: string, action: string, details: Record<string, unknown>, createdAt: Date) {
    await db.insert(activityLog).values({
      companyId,
      actorType: "user",
      actorId: users.owner,
      action,
      entityType: "issue",
      entityId: taskIds[issueName]!,
      details,
      createdAt,
    });
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-flow-waits-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "Flow waits", issuePrefix: `F${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
      { id: otherCompanyId, name: "Other", issuePrefix: `O${otherCompanyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name, email: `${name}@example.test`, createdAt: now, updatedAt: now })),
    );
    await db.insert(companyMemberships).values([
      { companyId, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId, principalType: "user", principalId: users.operator, status: "active", membershipRole: "operator" },
      { companyId: otherCompanyId, principalType: "user", principalId: users.ownerB, status: "active", membershipRole: "owner" },
    ]);
    await db.insert(agents).values([
      { id: agentIds.techLead, companyId, name: "Uygulama Yöneticisi", role: "pm", status: "idle" },
      { id: agentIds.builder, companyId, name: "PanelEngineer", role: "engineer", status: "idle" },
      { id: agentIds.marketingLead, companyId, name: "Pazarlama Yöneticisi", role: "pm", status: "idle" },
      {
        id: agentIds.lowTrust,
        companyId,
        name: "İnceleme ajanı",
        role: "engineer",
        status: "idle",
        permissions: {
          trustPreset: LOW_TRUST_REVIEW_PRESET,
          authorizationPolicy: {
            trustBoundary: { mode: LOW_TRUST_REVIEW_PRESET, companyId, projectIds: [projectIds.controlCenter] },
          },
        },
      },
      { id: agentIds.otherCompany, companyId: otherCompanyId, name: "Other agent", role: "general", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: projectIds.controlCenter, companyId, name: "Control Center" },
      { id: projectIds.loose, companyId, name: "Odasız ürün" },
    ]);

    const depts = departmentService(db);
    const list = await depts.applyPreset(companyId, {
      preset: "app_company",
      people: [{ roomKey: "teknoloji", userId: users.owner, role: "decider" }],
      leads: [
        { roomKey: "teknoloji", agentId: agentIds.techLead },
        { roomKey: "pazarlama", agentId: agentIds.marketingLead },
      ],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    await depts.setProjects((await depts.getById(rooms.teknoloji!))!, [projectIds.controlCenter]);

    await db.insert(roadmapItems).values([
      // A release of the room's product.
      { id: itemIds.release, companyId, kind: "release", projectId: projectIds.controlCenter, departmentId: rooms.teknoloji, title: "Panel 2.0", status: "planned" },
      // A release of a product in no room: its tasks are no room's.
      { id: itemIds.looseRelease, companyId, kind: "release", projectId: projectIds.loose, title: "Odasız sürüm", status: "planned" },
      // A campaign of the creative room: the marketing room sees every campaign too.
      { id: itemIds.campaign, companyId, kind: "campaign", departmentId: rooms.kreatif, title: "Black Friday", status: "live" },
      { id: itemIds.archived, companyId, kind: "release", departmentId: rooms.teknoloji, title: "Eski sürüm", status: "planned", archivedAt: ago(DAY_MS) },
      // Finished items: the room page no longer lists them, so their tasks are neither room work nor build work.
      { id: itemIds.released, companyId, kind: "release", projectId: projectIds.controlCenter, departmentId: rooms.teknoloji, title: "Panel 1.9", status: "released" },
      { id: itemIds.cancelledCampaign, companyId, kind: "campaign", departmentId: rooms.pazarlama, title: "İptal kampanya", status: "cancelled" },
    ]);

    // Unassigned work of the technology room.
    await task("Panel F3 sayfası", { projectId: projectIds.controlCenter, createdAt: ago(4 * DAY_MS) });
    // Comments and other edits are not a change of hands.
    await logged("Panel F3 sayfası", "issue.comment_added", { commentId: randomUUID() }, ago(HOUR_MS));
    await logged("Panel F3 sayfası", "issue.updated", { changes: { title: { from: "F3", to: "Panel F3 sayfası" } } }, ago(2 * HOUR_MS));
    // A plugin's title edit: the plugin host logs the old assignee and status under _previous and the new values under patch.
    await logged(
      "Panel F3 sayfası",
      "issue.updated",
      {
        identifier: "FW-1",
        patch: { title: "Panel F3 sayfası (taslak)" },
        _previous: { status: "todo", assigneeAgentId: null, assigneeUserId: null },
      },
      ago(30 * 60 * 1000),
    );
    await task("Panel F4 sayfası", { projectId: projectIds.controlCenter, status: "backlog", createdAt: ago(3 * DAY_MS) });
    // The builder gave it back a day ago: the wait starts then.
    await logged(
      "Panel F4 sayfası",
      "issue.updated",
      { changes: { assigneeAgentId: { from: agentIds.builder, to: null } }, _previous: { assigneeAgentId: agentIds.builder } },
      ago(DAY_MS),
    );
    // A replayed reassignment that changed nothing does not restart the wait.
    await logged(
      "Panel F4 sayfası",
      "issue.reassigned",
      { source: "paperclip_runner_protocol", previousAssigneeAgentId: null, assigneeAgentId: null, changed: false },
      ago(2 * HOUR_MS),
    );
    await task("Sürüme bağlı odasız iş", { projectId: projectIds.loose, createdAt: ago(2 * DAY_MS) });
    await link("Sürüme bağlı odasız iş", itemIds.release, "release");
    // Handed on 30 hours ago (and later freed by a write that logged nothing): the hand-off is its last change of hands.
    await logged(
      "Sürüme bağlı odasız iş",
      "issue.reassigned",
      {
        previousAssigneeAgentId: null,
        previousAssigneeUserId: null,
        assigneeAgentId: agentIds.builder,
        assigneeUserId: null,
        changed: true,
        status: "todo",
      },
      ago(30 * HOUR_MS),
    );
    await task("Gizli panel işi", {
      projectId: projectIds.controlCenter,
      createdAt: ago(6 * HOUR_MS),
      visibility: "private",
      createdByUserId: users.owner,
    });
    await db.update(issues).set({ privacyRootIssueId: taskIds["Gizli panel işi"] }).where(eq(issues.id, taskIds["Gizli panel işi"]!));
    // Not waits: someone owns them, they are not open or not started, hidden, or in no room.
    await task("Ajanda olan iş", { projectId: projectIds.controlCenter, assigneeAgentId: agentIds.builder });
    await task("Kişide olan iş", { projectId: projectIds.controlCenter, assigneeUserId: users.owner });
    await task("Bekleyen iş", { projectId: projectIds.controlCenter, status: "blocked", createdAt: ago(5 * DAY_MS) });
    await task("Biten iş", { projectId: projectIds.controlCenter, status: "done", completedAt: ago(HOUR_MS) });
    await task("İptal iş", { projectId: projectIds.controlCenter, status: "cancelled" });
    await task("Süren iş", { projectId: projectIds.controlCenter, status: "in_progress" });
    await task("Gizlenen iş", { projectId: projectIds.controlCenter, hiddenAt: ago(HOUR_MS), createdAt: ago(9 * DAY_MS) });
    await task("Odasız sürüm işi", { projectId: projectIds.loose, createdAt: ago(8 * DAY_MS) });
    await link("Odasız sürüm işi", itemIds.looseRelease, "release");
    await task("Arşivli sürüm işi", { projectId: projectIds.loose, createdAt: ago(8 * DAY_MS) });
    await link("Arşivli sürüm işi", itemIds.archived, "release");
    // A campaign task with no owner: the creative room's and, as every campaign, the marketing room's.
    await task("Kampanya görseli", { projectId: projectIds.loose, createdAt: ago(30 * HOUR_MS) });
    await link("Kampanya görseli", itemIds.campaign, "campaign");
    // Also linked to a released release of the technology room: that makes it neither the room's nor its label.
    await link("Kampanya görseli", itemIds.released, "release");
    // Linked only to a cancelled campaign: no room's work, not even the marketing room's.
    await task("İptal kampanyanın görseli", { projectId: projectIds.loose, createdAt: ago(3 * DAY_MS) });
    await link("İptal kampanyanın görseli", itemIds.cancelledCampaign, "campaign");

    // Build work held by the technology room's coordinator.
    await task("Panel tablosu", { projectId: projectIds.controlCenter, assigneeAgentId: agentIds.techLead, createdAt: ago(3 * DAY_MS) });
    await link("Panel tablosu", itemIds.release, "release");
    await link("Panel tablosu", itemIds.campaign, "campaign");
    await task("Kampanya sayfası", { assigneeAgentId: agentIds.techLead, status: "backlog", createdAt: ago(2 * DAY_MS) });
    await link("Kampanya sayfası", itemIds.campaign, "campaign");
    // A comment and a priority change do not move it.
    await logged("Kampanya sayfası", "issue.comment_added", { commentId: randomUUID() }, ago(HOUR_MS));
    await logged("Kampanya sayfası", "issue.updated", { changes: { priority: { from: "low", to: "high" } } }, ago(HOUR_MS));
    // Moved two hours ago (backlog to todo): not a day yet.
    await task("Yeni taşınan iş", { assigneeAgentId: agentIds.techLead, createdAt: ago(5 * DAY_MS) });
    await link("Yeni taşınan iş", itemIds.release, "release");
    await logged(
      "Yeni taşınan iş",
      "issue.updated",
      { status: "todo", changes: { status: { from: "backlog", to: "todo" } }, _previous: { status: "backlog" } },
      ago(2 * HOUR_MS),
    );
    // Released by a run ten hours ago (the checkout ended): not a day yet.
    await task("Bırakılan iş", { assigneeAgentId: agentIds.techLead, createdAt: ago(30 * HOUR_MS) });
    await link("Bırakılan iş", itemIds.release, "release");
    await logged("Bırakılan iş", "issue.released", { status: "todo", _previous: { status: "in_progress" } }, ago(10 * HOUR_MS));
    await task("Sürümsüz koordinatör işi", { assigneeAgentId: agentIds.techLead, createdAt: ago(4 * DAY_MS) });
    await task("Yapanda duran iş", { assigneeAgentId: agentIds.builder, createdAt: ago(4 * DAY_MS) });
    await link("Yapanda duran iş", itemIds.release, "release");
    await task("Koordinatörde süren iş", { assigneeAgentId: agentIds.techLead, status: "in_progress", createdAt: ago(4 * DAY_MS) });
    await link("Koordinatörde süren iş", itemIds.release, "release");
    await task("Koordinatörde bekletilen iş", { assigneeAgentId: agentIds.techLead, status: "blocked", createdAt: ago(4 * DAY_MS) });
    await link("Koordinatörde bekletilen iş", itemIds.release, "release");
    // The marketing room's coordinator holds a campaign task.
    await task("Bildirim metni", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(2 * DAY_MS) });
    await link("Bildirim metni", itemIds.campaign, "campaign");
    // A plugin's title edit and a replayed reassignment that changed nothing do not move it.
    await logged(
      "Bildirim metni",
      "issue.updated",
      {
        identifier: "FW-x",
        patch: { title: "Bildirim metni v2" },
        _previous: { status: "todo", assigneeAgentId: agentIds.marketingLead, assigneeUserId: null },
      },
      ago(30 * 60 * 1000),
    );
    await logged(
      "Bildirim metni",
      "issue.reassigned",
      { previousAssigneeAgentId: agentIds.marketingLead, assigneeAgentId: agentIds.marketingLead, changed: false },
      ago(HOUR_MS),
    );
    // Linked only to a cancelled campaign: no longer build work.
    await task("İptal kampanya işi", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(3 * DAY_MS) });
    await link("İptal kampanya işi", itemIds.cancelledCampaign, "campaign");
    // Old tasks that reached the coordinator recently, each through a different logged path: none waits a day yet.
    await task("Kurtarmayla verilen iş", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(6 * DAY_MS) });
    await link("Kurtarmayla verilen iş", itemIds.campaign, "campaign");
    // Recovery assigns with no receipt: the row names the field it set.
    await logged(
      "Kurtarmayla verilen iş",
      "issue.updated",
      { identifier: "FW-y", assigneeAgentId: agentIds.marketingLead, source: "recovery.reconcile_unassigned_blocking_issue" },
      ago(5 * HOUR_MS),
    );
    await task("Eklentiyle verilen iş", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(5 * DAY_MS) });
    await link("Eklentiyle verilen iş", itemIds.campaign, "campaign");
    await logged(
      "Eklentiyle verilen iş",
      "issue.updated",
      {
        identifier: "FW-z",
        patch: { assigneeAgentId: agentIds.marketingLead },
        _previous: { status: "todo", assigneeAgentId: null, assigneeUserId: null },
      },
      ago(4 * HOUR_MS),
    );
    await task("Yeniden açılan iş", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(4 * DAY_MS) });
    await link("Yeniden açılan iş", itemIds.campaign, "campaign");
    // A deferred comment wake reopened it (heartbeat): status only, no receipt.
    await logged(
      "Yeniden açılan iş",
      "issue.updated",
      { status: "todo", reopened: true, reopenedFrom: "done", source: "deferred_comment_wake" },
      ago(3 * HOUR_MS),
    );
    await task("Devredilen iş", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(3 * DAY_MS) });
    await link("Devredilen iş", itemIds.campaign, "campaign");
    // A case hand-off gave it to the coordinator.
    await logged(
      "Devredilen iş",
      "issue.reassigned",
      {
        previousAssigneeAgentId: agentIds.builder,
        previousAssigneeUserId: null,
        assigneeAgentId: agentIds.marketingLead,
        assigneeUserId: null,
        changed: true,
        status: "todo",
      },
      ago(90 * 60 * 1000),
    );
    // A tree restore brought it back from a cancel hold; the restore logs one row, on the restored root.
    await task("Geri yüklenen iş", { assigneeAgentId: agentIds.marketingLead, createdAt: ago(4 * DAY_MS) });
    await link("Geri yüklenen iş", itemIds.campaign, "campaign");
    await logged(
      "Geri yüklenen iş",
      "issue.tree_restore_status_updated",
      { holdId: randomUUID(), restoredIssueIds: [taskIds["Geri yüklenen iş"]], restoredIssueCount: 1, releasedCancelHoldIds: [] },
      ago(HOUR_MS),
    );

    // Another company's unassigned task never shows.
    await db.insert(issues).values({
      companyId: otherCompanyId,
      title: "Başka şirketin işi",
      status: "todo",
      priority: "medium",
      identifier: "OTH-1",
      createdAt: ago(10 * DAY_MS),
    });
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
    // Same order as app.ts: the release-work router (release tags) runs before the departments routes.
    testApp.use("/api", releaseWorkRoutes(db));
    testApp.use("/api", departmentRoutes(db, { heartbeat: { wakeup } as never }));
    testApp.use(errorHandler);
    return testApp;
  }

  const board = (userId: string, membershipRole = "owner", company = companyId) => ({
    type: "board",
    source: "session",
    userId,
    companyIds: [company],
    memberships: [{ companyId: company, status: "active", membershipRole }],
    isInstanceAdmin: false,
  });
  const agent = (agentId: string, company = companyId, keyScope?: Record<string, unknown>) => ({
    type: "agent",
    source: "agent_key",
    companyId: company,
    agentId,
    runId: null,
    ...(keyScope ? { keyScope } : {}),
  });

  const names = (list: FlowWaitList) => list.top.map((entry) => entry.title);

  async function roomWaits(key: string): Promise<DepartmentFlowWaits> {
    const department = (await departmentService(db).getById(rooms[key]!))!;
    return flowWaitsService(db).room(department, { now });
  }

  it("lists a room's open tasks with no assignee, the longest wait first, from creation or the last change of hands", async () => {
    const waits = await roomWaits("teknoloji");
    expect(waits.departmentId).toBe(rooms.teknoloji);
    expect(waits.generatedAt).toBe(now.toISOString());
    expect(waits.unassigned.count).toBe(4);
    expect(names(waits.unassigned)).toEqual([
      "Panel F3 sayfası",
      "Sürüme bağlı odasız iş",
      "Panel F4 sayfası",
      "Gizli panel işi",
    ]);
    expect(waits.unassigned.oldestSince).toBe(ago(4 * DAY_MS).toISOString());
    const [f3, linked, f4] = waits.unassigned.top;
    // A comment, a title edit and a plugin's title edit do not restart the wait.
    expect(f3).toMatchObject({ status: "todo", since: ago(4 * DAY_MS).toISOString(), sinceBasis: "created", roadmapItem: null });
    // Handed on 30 hours ago: a hand-off is a change of hands.
    expect(linked).toMatchObject({
      since: ago(30 * HOUR_MS).toISOString(),
      sinceBasis: "assignee_changed",
      roadmapItem: { id: itemIds.release, kind: "release", title: "Panel 2.0" },
    });
    // Unassigned a day ago: the wait counts from then, not from its creation three days ago
    // (a later reassignment that changed nothing is not a change).
    expect(f4).toMatchObject({ status: "backlog", since: ago(DAY_MS).toISOString(), sinceBasis: "assignee_changed" });
    expect(f3!.identifier).toMatch(/^FW-\d+$/);
  });

  it("lists build work the room's coordinator has not moved for over a day", async () => {
    const waits = await roomWaits("teknoloji");
    expect(waits.coordinator.agent).toEqual({ id: agentIds.techLead, name: "Uygulama Yöneticisi" });
    expect(waits.coordinator.count).toBe(2);
    expect(names(waits.coordinator)).toEqual(["Panel tablosu", "Kampanya sayfası"]);
    expect(waits.coordinator.oldestSince).toBe(ago(3 * DAY_MS).toISOString());
    // Linked to a release and a campaign: the release is named.
    expect(waits.coordinator.top[0]!.roadmapItem).toEqual({ id: itemIds.release, kind: "release", title: "Panel 2.0" });
    // A comment and a priority change are not a move.
    expect(waits.coordinator.top[1]).toMatchObject({
      status: "backlog",
      since: ago(2 * DAY_MS).toISOString(),
      sinceBasis: "created",
      roadmapItem: { id: itemIds.campaign, kind: "campaign", title: "Black Friday" },
    });
  });

  it("starts a coordinator wait at the task's last logged move", async () => {
    // Moved and released tasks count from their move; once a day has passed they wait again.
    const later = new Date(now.getTime() + DAY_MS);
    const department = (await departmentService(db).getById(rooms.teknoloji!))!;
    const waits = await flowWaitsService(db).room(department, { now: later });
    expect(names(waits.coordinator)).toEqual(["Panel tablosu", "Kampanya sayfası", "Bırakılan iş", "Yeni taşınan iş"]);
    expect(waits.coordinator.top[2]).toMatchObject({ since: ago(10 * HOUR_MS).toISOString(), sinceBasis: "moved" });
    expect(waits.coordinator.top[3]).toMatchObject({ since: ago(2 * HOUR_MS).toISOString(), sinceBasis: "moved" });
  });

  it("gives the marketing room every open campaign, and a room without a lead an empty coordinator list", async () => {
    const marketing = await roomWaits("pazarlama");
    // The cancelled campaign's task is no room's; the released release does not name the task.
    expect(names(marketing.unassigned)).toEqual(["Kampanya görseli"]);
    expect(marketing.unassigned.top[0]!.roadmapItem).toEqual({ id: itemIds.campaign, kind: "campaign", title: "Black Friday" });
    // The task of the cancelled campaign is not build work, and the tasks that reached the coordinator
    // within the day (recovery, plugin, reopen, hand-off, tree restore) do not wait yet.
    expect(marketing.coordinator).toMatchObject({ agent: { id: agentIds.marketingLead }, count: 1 });
    expect(names(marketing.coordinator)).toEqual(["Bildirim metni"]);
    // A plugin's title edit and a reassignment that changed nothing are not a move.
    expect(marketing.coordinator.top[0]).toMatchObject({ since: ago(2 * DAY_MS).toISOString(), sinceBasis: "created" });

    const creative = await roomWaits("kreatif");
    expect(names(creative.unassigned)).toEqual(["Kampanya görseli"]);
    expect(creative.coordinator).toEqual({ count: 0, oldestSince: null, top: [], agent: null });

    const management = await roomWaits("yonetim");
    expect(management.unassigned).toEqual({ count: 0, oldestSince: null, top: [] });
  });

  it("starts a coordinator wait at a logged recovery assignment, plugin assignment, reopen, hand-off or tree restore", async () => {
    const later = new Date(now.getTime() + DAY_MS);
    const department = (await departmentService(db).getById(rooms.pazarlama!))!;
    const waits = await flowWaitsService(db).room(department, { now: later });
    // The tree-restored task waits too (six in all); the card names the five longest.
    expect(waits.coordinator.count).toBe(6);
    expect(names(waits.coordinator)).toEqual([
      "Bildirim metni",
      "Kurtarmayla verilen iş",
      "Eklentiyle verilen iş",
      "Yeniden açılan iş",
      "Devredilen iş",
    ]);
    expect(waits.coordinator.top.slice(1).map((entry) => [entry.since, entry.sinceBasis])).toEqual([
      [ago(5 * HOUR_MS).toISOString(), "moved"],
      [ago(4 * HOUR_MS).toISOString(), "moved"],
      [ago(3 * HOUR_MS).toISOString(), "moved"],
      [ago(90 * 60 * 1000).toISOString(), "moved"],
    ]);
    expect(JSON.stringify(waits)).not.toContain("İptal kampanya işi");
    // The card's "show all" names all six (a limit beyond the maximum is held to it).
    const all = await flowWaitsService(db).room(department, { now: later, limit: 500 });
    expect(all.coordinator.count).toBe(6);
    expect(names(all.coordinator)).toEqual([...names(waits.coordinator), "Geri yüklenen iş"]);
  });

  it("names as many tasks of each list as the room route's limit asks, and refuses a bad limit", async () => {
    const owner = app(board(users.owner));
    const two = await request(owner).get(`/api/departments/${rooms.teknoloji}/flow-waits`).query({ limit: "2" });
    expect(two.status, two.text).toBe(200);
    expect((two.body as DepartmentFlowWaits).unassigned.count).toBe(4);
    expect(names((two.body as DepartmentFlowWaits).unassigned)).toEqual(["Panel F3 sayfası", "Sürüme bağlı odasız iş"]);
    for (const bad of ["0", "51", "abc", "2.5", "-1"]) {
      const res = await request(owner).get(`/api/departments/${rooms.teknoloji}/flow-waits`).query({ limit: bad });
      expect(res.status, bad).toBe(400);
      expect(res.body, bad).toMatchObject({ code: "invalid_query" });
    }
  });

  it("counts each task once for the company and names every room that has one", async () => {
    const waits = await flowWaitsService(db).company(companyId, { now });
    expect(waits.companyId).toBe(companyId);
    expect(waits.unassigned.count).toBe(5);
    expect(waits.unassigned.oldestSince).toBe(ago(4 * DAY_MS).toISOString());
    expect(waits.unassigned.oldestTask).toMatchObject({ id: taskIds["Panel F3 sayfası"], title: "Panel F3 sayfası" });
    expect(waits.unassigned.rooms.map((entry) => [entry.room.key, entry.count, entry.oldestSince])).toEqual([
      ["teknoloji", 4, ago(4 * DAY_MS).toISOString()],
      // The same campaign task, longer waits first, then the rooms' order.
      ["pazarlama", 1, ago(30 * HOUR_MS).toISOString()],
      ["kreatif", 1, ago(30 * HOUR_MS).toISOString()],
    ]);
    expect(waits.unassigned.rooms[0]!.room).toMatchObject({ id: rooms.teknoloji, name: "Teknoloji" });

    expect(waits.coordinator.count).toBe(3);
    expect(waits.coordinator.oldestTask).toMatchObject({ title: "Panel tablosu" });
    expect(waits.coordinator.rooms.map((entry) => [entry.room.key, entry.count])).toEqual([
      ["teknoloji", 2],
      ["pazarlama", 1],
    ]);
    expect(JSON.stringify(waits)).not.toContain("Başka şirketin işi");

    // A company without rooms has no waits.
    const none = await flowWaitsService(db).company(otherCompanyId, { now });
    expect(none.unassigned).toEqual({ count: 0, oldestSince: null, oldestTask: null, rooms: [] });
    expect(none.coordinator).toEqual({ count: 0, oldestSince: null, oldestTask: null, rooms: [] });
  });

  it("neither counts nor names a private task for someone who may not read it", async () => {
    const asOwner = await request(app(board(users.owner))).get(`/api/departments/${rooms.teknoloji}/flow-waits`);
    expect(asOwner.status, asOwner.text).toBe(200);
    expect((asOwner.body as DepartmentFlowWaits).unassigned.count).toBe(4);
    expect(asOwner.text).toContain("Gizli panel işi");

    const asOperator = await request(app(board(users.operator, "operator"))).get(`/api/departments/${rooms.teknoloji}/flow-waits`);
    expect(asOperator.status, asOperator.text).toBe(200);
    expect((asOperator.body as DepartmentFlowWaits).unassigned.count).toBe(3);
    expect(asOperator.text).not.toContain("Gizli panel işi");

    const asAgent = await request(app(agent(agentIds.builder))).get(`/api/departments/${rooms.teknoloji}/flow-waits`);
    expect(asAgent.status, asAgent.text).toBe(200);
    expect((asAgent.body as DepartmentFlowWaits).unassigned.count).toBe(3);

    const companyAsOperator = await request(app(board(users.operator, "operator"))).get(`/api/companies/${companyId}/flow-waits`);
    expect(companyAsOperator.status, companyAsOperator.text).toBe(200);
    const body = companyAsOperator.body as CompanyFlowWaits;
    expect(body.unassigned.count).toBe(4);
    expect(body.unassigned.rooms.find((entry) => entry.room.key === "teknoloji")?.count).toBe(3);
    expect(companyAsOperator.text).not.toContain("Gizli panel işi");
    const companyAsOwner = await request(app(board(users.owner))).get(`/api/companies/${companyId}/flow-waits`);
    expect((companyAsOwner.body as CompanyFlowWaits).unassigned.count).toBe(5);
  });

  it("keeps rooms of other companies out and answers unknown ids like missing ones", async () => {
    const otherBoard = board(users.ownerB, "owner", otherCompanyId);
    expect((await request(app(otherBoard)).get(`/api/departments/${rooms.teknoloji}/flow-waits`)).status).toBe(404);
    expect((await request(app(otherBoard)).get(`/api/companies/${companyId}/flow-waits`)).status).toBe(403);
    expect(
      (await request(app(agent(agentIds.otherCompany, otherCompanyId))).get(`/api/departments/${rooms.teknoloji}/flow-waits`)).status,
    ).toBe(404);
    expect((await request(app(agent(agentIds.otherCompany, otherCompanyId))).get(`/api/companies/${companyId}/flow-waits`)).status).toBe(403);
    for (const id of ["not-a-uuid", randomUUID()]) {
      const missing = await request(app(board(users.owner))).get(`/api/departments/${id}/flow-waits`);
      expect(missing.status).toBe(404);
      expect(missing.body).toMatchObject({ code: "not_found" });
    }
    expect((await request(app(board(users.owner))).get(`/api/companies/not-a-uuid/flow-waits`)).status).toBe(404);
    expect((await request(app(null)).get(`/api/companies/${companyId}/flow-waits`)).status).toBe(401);
  });

  it("refuses keys scoped to one task", async () => {
    const scoped = agent(agentIds.builder, companyId, { kind: "task_bridge", projectId: projectIds.controlCenter });
    const roomRes = await request(app(scoped)).get(`/api/departments/${rooms.teknoloji}/flow-waits`);
    expect(roomRes.status).toBe(403);
    expect(roomRes.body).toMatchObject({ code: "scoped_key_denied" });
    expect((await request(app(scoped)).get(`/api/companies/${companyId}/flow-waits`)).status).toBe(403);
    const standard = agent(agentIds.builder, companyId, { kind: "standard" });
    expect((await request(app(standard)).get(`/api/companies/${companyId}/flow-waits`)).status).toBe(200);
  });

  it("keeps a low-trust agent out of room- and company-wide lists, as agent work does", async () => {
    const lowTrust = agent(agentIds.lowTrust, companyId, { kind: "standard" });
    for (const path of [`/api/departments/${rooms.teknoloji}/flow-waits`, `/api/companies/${companyId}/flow-waits`]) {
      const res = await request(app(lowTrust)).get(path);
      expect(res.status, path).toBe(403);
      expect(res.body).toMatchObject({ code: "flow_waits_access_denied" });
      expect(res.text).not.toContain("Panel F3 sayfası");
    }
  });

  it("keeps low-trust agents and scoped keys out of the other room-, release- and company-wide task reads", async () => {
    const lowTrust = agent(agentIds.lowTrust, companyId, { kind: "standard" });
    const skillTest = agent(agentIds.builder, companyId, { kind: "skill_test", issueId: taskIds["Panel F3 sayfası"] });
    const taskBridge = agent(agentIds.builder, companyId, { kind: "task_bridge", projectId: projectIds.controlCenter });
    const standard = agent(agentIds.builder, companyId, { kind: "standard" });
    const paths = [
      `/api/departments/${rooms.teknoloji}/open-work`,
      `/api/roadmap-items/${itemIds.release}`,
      `/api/companies/${companyId}/creative-items`,
      // The low-trust agent may read this product (its boundary), not the proposals of other products.
      `/api/projects/${projectIds.controlCenter}/design-screens`,
      `/api/companies/${companyId}/issue-release-tags?issueIds=${taskIds["Panel tablosu"]},${taskIds["Sürüme bağlı odasız iş"]}`,
    ];
    for (const path of paths) {
      const denied = await request(app(lowTrust)).get(path);
      expect(denied.status, `${path} ${denied.text}`).toBe(403);
      expect(denied.body, path).toMatchObject({ code: "task_list_access_denied" });
      // Neither the release's nor the room's task titles leak.
      expect(denied.text, path).not.toContain("Panel tablosu");
      expect(denied.text, path).not.toContain("Panel 2.0");

      for (const scoped of [skillTest, taskBridge]) {
        const refused = await request(app(scoped)).get(path);
        if (path.includes("/design-screens")) {
          // A scoped key may not read the product at all: it answers like a missing one, as GET /projects/:id.
          expect(refused.status, path).toBe(404);
        } else {
          expect(refused.status, `${path} ${refused.text}`).toBe(403);
          expect(refused.body, path).toMatchObject({ code: "scoped_key_denied" });
        }
        expect(refused.text, path).not.toContain("Panel tablosu");
      }

      const allowed = await request(app(standard)).get(path);
      expect(allowed.status, `${path} ${allowed.text}`).toBe(200);
    }

    // A standard agent still gets the data itself.
    const release = await request(app(standard)).get(`/api/roadmap-items/${itemIds.release}`);
    expect(release.text).toContain("Panel tablosu");
    const tags = await request(app(standard))
      .get(`/api/companies/${companyId}/issue-release-tags`)
      .query({ issueIds: taskIds["Panel tablosu"] });
    expect(tags.body.tags).toEqual([expect.objectContaining({ issueId: taskIds["Panel tablosu"] })]);
    const work = await request(app(standard)).get(`/api/departments/${rooms.teknoloji}/open-work`);
    expect((work.body as DepartmentOpenWork).total).toBeGreaterThan(0);
  });

  it("counts a room's tasks the same way in its open tasks, its open work and its waits", async () => {
    const departmentsAs = async (actor: Record<string, unknown>) => {
      const res = await request(app(actor)).get(`/api/companies/${companyId}/departments`);
      expect(res.status, res.text).toBe(200);
      return res.body as DepartmentsResponse;
    };
    const openTasks = async (key: string, actor: Record<string, unknown> = board(users.owner)) =>
      (await departmentsAs(actor)).departments.find((room) => room.key === key)!.stats.openTasks;
    const openWork = async (key: string, actor: Record<string, unknown> = board(users.owner)) => {
      const res = await request(app(actor)).get(`/api/departments/${rooms[key]}/open-work`);
      expect(res.status, res.text).toBe(200);
      return res.body as DepartmentOpenWork;
    };
    const unassigned = async (key: string) => {
      const res = await request(app(board(users.owner))).get(`/api/departments/${rooms[key]}/flow-waits`);
      expect(res.status, res.text).toBe(200);
      return (res.body as DepartmentFlowWaits).unassigned;
    };

    // "Kampanya görseli" is in no room's product and has no assignee: only its open campaign makes it the
    // marketing room's (every campaign) and the creative room's (the campaign's own room). Both rooms count
    // it in their open tasks and open work, as their waits list it.
    for (const key of ["pazarlama", "kreatif"]) {
      expect(names(await unassigned(key)), key).toContain("Kampanya görseli");
    }
    // Marketing: the campaign task, the technology coordinator's two campaign tasks, and the tasks of its
    // own coordinator (also the one whose campaign was cancelled: it is still the room agent's task).
    expect(await openTasks("pazarlama")).toBe(10);
    expect((await openWork("pazarlama")).total).toBe(10);
    // Creative: every open task of its campaign; it has no product and no agent.
    expect(await openTasks("kreatif")).toBe(9);
    expect((await openWork("kreatif")).total).toBe(9);
    // Technology: its product's tasks, its coordinator's tasks and the tasks of its open release, each once;
    // the private task counts only for someone who may read it, in the stats as in the open work.
    expect(await openTasks("teknoloji")).toBe(16);
    expect((await openWork("teknoloji")).total).toBe(16);
    const operator = board(users.operator, "operator");
    expect(await openTasks("teknoloji", operator)).toBe(15);
    expect((await openWork("teknoloji", operator)).total).toBe(15);
    const ownerTotals = (await departmentsAs(board(users.owner))).totals!;
    const operatorTotals = (await departmentsAs(operator)).totals!;
    expect(ownerTotals.openTasks - operatorTotals.openTasks).toBe(1);

    // A new campaign-only task counts in all three at once, and leads the open work as the most urgent.
    const before = {
      openTasks: await openTasks("pazarlama"),
      openWork: (await openWork("pazarlama")).total,
      waits: (await unassigned("pazarlama")).count,
    };
    await task("Kampanya afişi", { priority: "critical", createdAt: ago(HOUR_MS) });
    await link("Kampanya afişi", itemIds.campaign, "campaign");
    try {
      const work = await openWork("pazarlama");
      expect(work.total).toBe(before.openWork + 1);
      expect(work.byPriority.critical).toBe(1);
      expect(work.top[0]).toMatchObject({ title: "Kampanya afişi", priority: "critical" });
      expect(await openTasks("pazarlama")).toBe(before.openTasks + 1);
      expect((await unassigned("pazarlama")).count).toBe(before.waits + 1);
    } finally {
      await db.update(issues).set({ status: "cancelled" }).where(eq(issues.id, taskIds["Kampanya afişi"]!));
    }
    expect(await openTasks("pazarlama")).toBe(before.openTasks);
  });
});
