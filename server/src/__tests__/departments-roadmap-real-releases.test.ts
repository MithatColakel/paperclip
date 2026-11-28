import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  issueRelations,
  issueWaitReasons,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  LOW_TRUST_REVIEW_PRESET,
  ROADMAP_ESTIMATE_MAX_DAYS,
  ROADMAP_RELEASE_TASKS_PER_ITEM,
  ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT,
  ROADMAP_WAITING_TASKS_PER_ITEM,
  type RoadmapItemDetail,
  type RoadmapItemSummary,
  type RoadmapResponse,
  type RoadmapUnassignedPage,
} from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueReadSqlCondition } from "../services/authorization.js";
import { departmentService } from "../services/departments/index.js";
import {
  calendarDay,
  estimateReleaseSchedule,
  estimateReleaseSchedules,
  knownTimeZone,
  roadmapService,
  type ReleaseScheduleInput,
} from "../services/departments/roadmap.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** YYYY-MM-DD of a time, UTC. */
const dayOf = (time: Date) => time.toISOString().slice(0, 10);
const plusDays = (day: string, days: number) => dayOf(new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS));

// ---------------------------------------------------------------------------
// The estimate itself (no database)
// ---------------------------------------------------------------------------

describe("estimateReleaseSchedule (roadmap B3)", () => {
  const today = "2026-11-27";
  const base: ReleaseScheduleInput = {
    status: "in_progress",
    startDate: null,
    targetDate: null,
    completedAt: null,
    createdAt: "2026-10-01T09:00:00.000Z",
    firstStartedAt: null,
    firstLinkedAt: null,
    firstDoneRecentlyAt: null,
    taskCount: 0,
    openTasks: 0,
    doneRecently: 0,
    productDoneRecently: 0,
    today,
  };

  it("keeps a release's own dates and estimates nothing", () => {
    expect(
      estimateReleaseSchedule({
        ...base,
        startDate: "2026-11-20",
        targetDate: "2026-12-04",
        firstStartedAt: "2026-11-01T10:00:00.000Z",
        taskCount: 4,
        openTasks: 4,
        doneRecently: 2,
      }),
    ).toEqual({
      startDate: "2026-11-20",
      startBasis: "stored",
      startEstimated: false,
      targetDate: "2026-12-04",
      targetBasis: "stored",
      targetEstimated: false,
      pace: null,
    });
  });

  it("starts an undated release on the day its first task started, else when its first task joined it", () => {
    const started = estimateReleaseSchedule({
      ...base,
      firstStartedAt: "2026-11-22T21:30:00.000Z",
      firstLinkedAt: "2026-11-10T08:00:00.000Z",
      taskCount: 2,
      openTasks: 2,
      doneRecently: 0,
      productDoneRecently: 0,
    });
    expect(started).toMatchObject({ startDate: "2026-11-22", startBasis: "first_task_started", startEstimated: true });
    // No pace at all: no target is made up.
    expect(started).toMatchObject({ targetDate: null, targetBasis: null, targetEstimated: false, pace: null });

    const linked = estimateReleaseSchedule({ ...base, firstLinkedAt: "2026-11-10T08:00:00.000Z", taskCount: 1, openTasks: 1 });
    expect(linked).toMatchObject({ startDate: "2026-11-10", startBasis: "first_task_linked", startEstimated: true });
  });

  it("never starts before the release was opened, however old its tasks are", () => {
    // Old backlog tasks moved into a release opened today: the bar starts today, not when the tasks were written.
    expect(
      estimateReleaseSchedule({
        ...base,
        status: "planned",
        createdAt: "2026-11-27T08:00:00.000Z",
        firstLinkedAt: "2026-11-26T23:00:00.000Z",
        taskCount: 30,
        openTasks: 30,
      }),
    ).toMatchObject({ startDate: "2026-11-27", startBasis: "first_task_linked", startEstimated: true });
  });

  it("counts days in the viewer's time zone", () => {
    expect(knownTimeZone("Europe/Istanbul")).toBe("Europe/Istanbul");
    expect(knownTimeZone("europe/istanbul")).toBe("Europe/Istanbul");
    expect(knownTimeZone("Not/A_Zone")).toBeNull();
    expect(knownTimeZone("")).toBeNull();
    expect(calendarDay("2026-11-22T21:30:00.000Z")).toBe("2026-11-22");
    expect(calendarDay("2026-11-22T21:30:00.000Z", "Europe/Istanbul")).toBe("2026-11-23");
    // 00:30 in Istanbul on 28 Nov is still 27 Nov in UTC: a release with no open task left ends on the viewer's today.
    const schedule = estimateReleaseSchedule({
      ...base,
      status: "ready",
      timeZone: "Europe/Istanbul",
      today: calendarDay("2026-11-27T21:30:00.000Z", "Europe/Istanbul"),
      firstStartedAt: "2026-11-22T21:30:00.000Z",
      taskCount: 3,
      openTasks: 0,
    });
    expect(schedule).toMatchObject({ startDate: "2026-11-23", targetDate: "2026-11-28", targetBasis: "no_open_tasks" });
  });

  it("estimates the target from the release's own pace, over the days since it started", () => {
    // Started 5 days ago (6 calendar days with today), 3 tasks finished: 0.5 a day, 4 open → 8 days.
    const schedule = estimateReleaseSchedule({
      ...base,
      firstStartedAt: "2026-11-22T09:00:00.000Z",
      taskCount: 7,
      openTasks: 4,
      doneRecently: 3,
      productDoneRecently: 20,
    });
    expect(schedule).toMatchObject({
      targetDate: "2026-12-05",
      targetBasis: "pace_release",
      targetEstimated: true,
      pace: { tasksPerDay: 0.5, windowDays: 6, openTasks: 4 },
    });
  });

  it("uses at most the last fourteen days of the release's pace", () => {
    const schedule = estimateReleaseSchedule({
      ...base,
      createdAt: "2026-08-01T09:00:00.000Z",
      firstLinkedAt: "2026-09-01T09:00:00.000Z",
      taskCount: 10,
      openTasks: 3,
      doneRecently: 7,
    });
    // 7 in 14 days = 0.5 a day → 3 open take 6 days.
    expect(schedule).toMatchObject({ targetDate: "2026-12-03", pace: { tasksPerDay: 0.5, windowDays: 14, openTasks: 3 } });
  });

  it("counts the pace from when the release's work began, so a task started again yesterday never shortens it", () => {
    // A task was started again yesterday (its start moved), but five tasks finished over the last eleven days.
    const schedule = estimateReleaseSchedule({
      ...base,
      firstLinkedAt: "2026-11-20T09:00:00.000Z",
      firstStartedAt: "2026-11-26T09:00:00.000Z",
      firstDoneRecentlyAt: "2026-11-17T15:00:00.000Z",
      taskCount: 8,
      openTasks: 3,
      doneRecently: 5,
    });
    // 17 Nov to 27 Nov is 11 days: 5 ÷ 11 a day, so 3 open take ceil(33 / 5) = 7 days.
    expect(schedule).toMatchObject({
      startDate: "2026-11-26",
      targetDate: "2026-12-04",
      targetBasis: "pace_release",
      pace: { tasksPerDay: 0.45, windowDays: 11, openTasks: 3, source: "release", queuedOpenTasks: 0 },
    });
  });

  it("falls back to the product's pace when the release finished nothing lately", () => {
    const schedule = estimateReleaseSchedule({
      ...base,
      firstLinkedAt: "2026-11-25T09:00:00.000Z",
      taskCount: 2,
      openTasks: 2,
      doneRecently: 0,
      productDoneRecently: 7,
    });
    // 7 in 14 days = 0.5 a day → 2 open take 4 days.
    expect(schedule).toMatchObject({
      targetDate: "2026-12-01",
      targetBasis: "pace_product",
      targetEstimated: true,
      pace: { tasksPerDay: 0.5, windowDays: 14, openTasks: 2, source: "product", queuedOpenTasks: 0 },
    });
  });

  it("shares the product's pace among its releases one after another, in version order", () => {
    const release = (version: string, openTasks: number, projectId = "product-a"): ReleaseScheduleInput => ({
      ...base,
      projectId,
      version,
      status: "planned",
      firstLinkedAt: "2026-11-25T09:00:00.000Z",
      taskCount: openTasks,
      openTasks,
      productDoneRecently: 7,
    });
    // 7 in 14 days = 0.5 a day: 9.9 (2 open) takes 4 days, then 9.10 (2 open) 4 more, then 10.0 (1 open) 2 more.
    const [late, first, last, other] = estimateReleaseSchedules([
      release("9.10", 2),
      release("9.9", 2),
      release("10.0", 1),
      release("1.0", 2, "product-b"),
    ]);
    expect(first).toMatchObject({ targetDate: "2026-12-01", pace: { queuedOpenTasks: 0 } });
    expect(late).toMatchObject({ targetDate: "2026-12-05", targetBasis: "pace_product", pace: { queuedOpenTasks: 2 } });
    expect(last).toMatchObject({ targetDate: "2026-12-07", pace: { queuedOpenTasks: 4 } });
    // Another product has its own pace.
    expect(other).toMatchObject({ targetDate: "2026-12-01", pace: { queuedOpenTasks: 0 } });
  });

  it("holds the estimate until the day a blocked task waits for", () => {
    const paced = { ...base, firstStartedAt: "2026-11-24T09:00:00.000Z", taskCount: 4, openTasks: 1, doneRecently: 3 };
    // 3 in 4 days: one open task takes 2 days (29 Nov), but a task waits until 1 Dec in Istanbul.
    expect(estimateReleaseSchedule(paced)).toMatchObject({ targetDate: "2026-11-29", targetBasis: "pace_release" });
    const waiting = estimateReleaseSchedule({
      ...paced,
      timeZone: "Europe/Istanbul",
      waitUntil: "2026-11-30T21:00:00.000Z",
    });
    expect(waiting).toMatchObject({
      targetDate: "2026-12-01",
      targetBasis: "wait_until",
      targetEstimated: true,
      pace: { openTasks: 1, source: "release" },
    });
    // With no pace, the day it waits for is still the earliest end; a day already past changes nothing.
    expect(
      estimateReleaseSchedule({
        ...base,
        firstLinkedAt: "2026-11-20T09:00:00.000Z",
        taskCount: 1,
        openTasks: 1,
        waitUntil: "2026-12-10T09:00:00.000Z",
      }),
    ).toMatchObject({ targetDate: "2026-12-10", targetBasis: "wait_until", pace: null });
    expect(estimateReleaseSchedule({ ...paced, waitUntil: "2026-11-20T09:00:00.000Z" })).toMatchObject({
      targetDate: "2026-11-29",
      targetBasis: "pace_release",
    });
    // A release's own target is never moved.
    expect(
      estimateReleaseSchedule({ ...paced, targetDate: "2026-11-28", waitUntil: "2026-12-10T09:00:00.000Z" }),
    ).toMatchObject({ targetDate: "2026-11-28", targetBasis: "stored" });
  });

  it("ends a release with no open task today, and leaves a release with no tasks undated", () => {
    expect(
      estimateReleaseSchedule({ ...base, status: "ready", firstStartedAt: "2026-11-20T09:00:00.000Z", taskCount: 3, openTasks: 0 }),
    ).toMatchObject({ targetDate: today, targetBasis: "no_open_tasks", targetEstimated: true, pace: null });
    expect(estimateReleaseSchedule({ ...base, status: "planned" })).toMatchObject({
      startDate: null,
      startBasis: null,
      targetDate: null,
      targetBasis: null,
    });
  });

  it("draws a released release with what happened, not estimates", () => {
    expect(
      estimateReleaseSchedule({
        ...base,
        status: "released",
        completedAt: "2026-11-27T17:17:00.000Z",
        firstStartedAt: "2026-11-17T08:00:00.000Z",
        taskCount: 23,
        openTasks: 0,
      }),
    ).toEqual({
      startDate: "2026-11-17",
      startBasis: "first_task_started",
      startEstimated: false,
      targetDate: "2026-11-27",
      targetBasis: "released",
      targetEstimated: false,
      pace: null,
    });
  });

  it("keeps a cancelled release to its own dates", () => {
    expect(
      estimateReleaseSchedule({
        ...base,
        status: "cancelled",
        completedAt: "2026-11-26T10:00:00.000Z",
        firstStartedAt: "2026-11-01T10:00:00.000Z",
        taskCount: 2,
        openTasks: 1,
        doneRecently: 1,
      }),
    ).toMatchObject({ startDate: null, targetDate: null, startEstimated: false, targetEstimated: false });
  });

  it("counts from the release's own start while it is ahead, and never runs past the limit", () => {
    const ahead = estimateReleaseSchedule({
      ...base,
      status: "planned",
      startDate: "2026-12-10",
      firstLinkedAt: "2026-11-20T09:00:00.000Z",
      taskCount: 2,
      openTasks: 2,
      productDoneRecently: 14,
    });
    // One a day from its own start on 10 Dec: two open tasks end on 12 Dec.
    expect(ahead).toMatchObject({ startDate: "2026-12-10", startBasis: "stored", targetDate: "2026-12-12" });

    const slow = estimateReleaseSchedule({
      ...base,
      firstLinkedAt: "2026-11-01T09:00:00.000Z",
      taskCount: 500,
      openTasks: 499,
      doneRecently: 1,
    });
    expect(slow.targetDate).toBe(plusDays(today, ROADMAP_ESTIMATE_MAX_DAYS));
  });

  it("never turns the span around: a start from tasks moves to meet the release's own target", () => {
    expect(
      estimateReleaseSchedule({
        ...base,
        targetDate: "2026-11-15",
        firstLinkedAt: "2026-11-20T09:00:00.000Z",
        taskCount: 1,
        openTasks: 1,
      }),
    ).toMatchObject({ startDate: "2026-11-15", startBasis: "first_task_linked", targetDate: "2026-11-15", targetBasis: "stored" });
  });
});

// ---------------------------------------------------------------------------
// The roadmap list (routes + postgres)
// ---------------------------------------------------------------------------

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres roadmap tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

describeEmbeddedPostgres("the roadmap shows real releases (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const wakeup = vi.fn(async () => null);

  const now = new Date();
  const today = dayOf(now);
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const companyId = randomUUID();
  const otherCompanyId = randomUUID();
  const users = { owner: `u-${randomUUID()}`, operator: `u-${randomUUID()}`, ownerB: `u-${randomUUID()}` };
  const agentIds = { builder: randomUUID(), lowTrust: randomUUID(), otherCompany: randomUUID() };
  const projectIds = { app: randomUUID(), panel: randomUUID(), loose: randomUUID(), big: randomUUID(), foreign: randomUUID() };
  const itemIds = {
    roomless: randomUUID(),
    own: randomUUID(),
    looseRelease: randomUUID(),
    running: randomUUID(),
    productPace: randomUUID(),
    allDone: randomUUID(),
    released: randomUUID(),
    cancelled: randomUUID(),
    empty: randomUUID(),
    archived: randomUUID(),
    campaign: randomUUID(),
    // Review fixes.
    linkedToday: randomUUID(),
    panelNext: randomUUID(),
    big: randomUUID(),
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
        identifier: `RR-${sequence}`,
        projectId: projectIds.app,
        ...values,
      })
      .returning();
    taskIds[name] = row!.id;
    if (values.visibility === "private") {
      await db.update(issues).set({ privacyRootIssueId: row!.id }).where(eq(issues.id, row!.id));
    }
    return row!;
  }

  async function link(issueName: string, roadmapItemId: string, kind: "release" | "campaign" = "release") {
    await db.insert(roadmapItemIssues).values({ companyId, roadmapItemId, issueId: taskIds[issueName]!, kind });
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-departments-roadmap-real-");
    db = createDb(tempDb.connectionString);
    await db.insert(companies).values([
      { id: companyId, name: "Roadmap", issuePrefix: `R${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` },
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
      { id: agentIds.builder, companyId, name: "Builder", role: "engineer", status: "idle" },
      {
        id: agentIds.lowTrust,
        companyId,
        name: "Reviewer",
        role: "engineer",
        status: "idle",
        permissions: {
          trustPreset: LOW_TRUST_REVIEW_PRESET,
          authorizationPolicy: { trustBoundary: { mode: LOW_TRUST_REVIEW_PRESET, companyId, projectIds: [projectIds.app] } },
        },
      },
      { id: agentIds.otherCompany, companyId: otherCompanyId, name: "Other agent", role: "general", status: "idle" },
    ]);
    await db.insert(projects).values([
      { id: projectIds.app, companyId, name: "App One" },
      { id: projectIds.panel, companyId, name: "Side Panel" },
      { id: projectIds.loose, companyId, name: "Loose Product" },
      { id: projectIds.big, companyId, name: "Big Backlog" },
      { id: projectIds.foreign, companyId: otherCompanyId, name: "Other company's product" },
    ]);

    const depts = departmentService(db);
    const list = await depts.applyPreset(companyId, {
      preset: "app_company",
      people: [{ roomKey: "teknoloji", userId: users.owner, role: "decider" }],
      leads: [],
    });
    for (const room of list.departments) rooms[room.key] = room.id;
    // App One and Side Panel belong to the technology room; Loose Product to no room.
    await depts.setProjects((await depts.getById(rooms.teknoloji!))!, [projectIds.app, projectIds.panel]);

    await db.insert(roadmapItems).values([
      // B2: opened before its product had a room, so it has none of its own.
      { id: itemIds.roomless, companyId, kind: "release", projectId: projectIds.panel, title: "Side Panel 1.0", label: "1.0", status: "planned", startDate: today, targetDate: plusDays(today, 10) },
      { id: itemIds.own, companyId, kind: "release", projectId: projectIds.panel, departmentId: rooms.yonetim, title: "Side Panel 1.1", label: "1.1", status: "planned", startDate: today, targetDate: plusDays(today, 20) },
      { id: itemIds.looseRelease, companyId, kind: "release", projectId: projectIds.loose, title: "Loose 1.0", label: "1.0", status: "planned", startDate: today, targetDate: plusDays(today, 5) },
      // B3: undated releases.
      { id: itemIds.running, companyId, kind: "release", projectId: projectIds.app, title: "App One 2.0", label: "2.0", status: "in_progress" },
      { id: itemIds.productPace, companyId, kind: "release", projectId: projectIds.app, title: "App One 2.1", label: "2.1", status: "planned" },
      { id: itemIds.allDone, companyId, kind: "release", projectId: projectIds.app, title: "App One 1.9", label: "1.9", status: "ready" },
      { id: itemIds.released, companyId, kind: "release", projectId: projectIds.app, title: "App One 1.8", label: "1.8", status: "released", completedAt: ago(DAY_MS) },
      { id: itemIds.cancelled, companyId, kind: "release", projectId: projectIds.app, title: "App One 1.7", label: "1.7", status: "cancelled", completedAt: ago(2 * DAY_MS) },
      { id: itemIds.empty, companyId, kind: "release", projectId: projectIds.app, title: "App One 3.0", label: "3.0", status: "planned" },
      { id: itemIds.archived, companyId, kind: "release", projectId: projectIds.app, title: "App One 0.9", label: "0.9", status: "planned", archivedAt: ago(DAY_MS) },
      { id: itemIds.campaign, companyId, kind: "campaign", title: "Spring push", status: "idea" },
      // Review fixes: a release opened today with old tasks, a release with a dated wait, a big release.
      { id: itemIds.linkedToday, companyId, kind: "release", projectId: projectIds.loose, title: "Loose 2.0", label: "2.0", status: "planned" },
      { id: itemIds.panelNext, companyId, kind: "release", projectId: projectIds.panel, title: "Side Panel 2.0", label: "2.0", status: "in_progress" },
      { id: itemIds.big, companyId, kind: "release", projectId: projectIds.big, title: "Big Backlog 1.0", label: "1.0", status: "planned", startDate: today, targetDate: plusDays(today, 30) },
    ]);

    // App One 2.0: started 5 days ago; one task done two days ago, two open (one waits).
    await task("Login screen", { status: "done", startedAt: ago(5 * DAY_MS), completedAt: ago(2 * DAY_MS), createdAt: ago(6 * DAY_MS) });
    await link("Login screen", itemIds.running);
    await task("Settings screen", { createdAt: ago(8 * DAY_MS), assigneeAgentId: agentIds.builder });
    await link("Settings screen", itemIds.running);
    await task("Store screenshots", {
      status: "blocked",
      createdAt: ago(4 * DAY_MS),
      blockedTransitionAt: ago(3 * DAY_MS),
      assigneeAgentId: agentIds.builder,
    });
    await link("Store screenshots", itemIds.running);
    await db.insert(issueWaitReasons).values({
      companyId,
      issueId: taskIds["Store screenshots"]!,
      kind: "device",
      note: "Waits for the test phone",
    });
    // A private task of the owner, started ten days ago and waiting for an open task.
    await task("Private pricing check", {
      status: "blocked",
      visibility: "private",
      createdByUserId: users.owner,
      startedAt: ago(10 * DAY_MS),
      createdAt: ago(11 * DAY_MS),
      blockedTransitionAt: ago(DAY_MS),
    });
    await link("Private pricing check", itemIds.running);
    await db.insert(issueRelations).values({
      companyId,
      issueId: taskIds["Settings screen"]!,
      relatedIssueId: taskIds["Private pricing check"]!,
      type: "blocks",
    });
    // A hidden task never counts.
    await task("Hidden release task", { hiddenAt: ago(HOUR_MS), startedAt: ago(30 * DAY_MS), createdAt: ago(30 * DAY_MS) });
    await link("Hidden release task", itemIds.running);

    // App One 2.1: nothing finished in it; the product finished three tasks lately (one of them private).
    await task("Onboarding copy", { createdAt: ago(3 * DAY_MS) });
    await link("Onboarding copy", itemIds.productPace);
    await task("Paywall copy", { createdAt: ago(2 * DAY_MS) });
    await link("Paywall copy", itemIds.productPace);
    await task("Finished loose fix", { status: "done", completedAt: ago(3 * DAY_MS), createdAt: ago(4 * DAY_MS) });
    await task("Finished private fix", {
      status: "done",
      visibility: "private",
      createdByUserId: users.owner,
      completedAt: ago(DAY_MS),
      createdAt: ago(4 * DAY_MS),
    });
    await task("Finished long ago", { status: "done", completedAt: ago(40 * DAY_MS), createdAt: ago(50 * DAY_MS) });

    // App One 1.9: all its work is done.
    await task("Ready work", { status: "done", startedAt: ago(25 * DAY_MS), completedAt: ago(20 * DAY_MS), createdAt: ago(26 * DAY_MS) });
    await link("Ready work", itemIds.allDone);

    // App One 1.8: released yesterday; its first task started nine days ago.
    await task("Shipped work", { status: "done", startedAt: ago(9 * DAY_MS), completedAt: ago(2 * DAY_MS), createdAt: ago(12 * DAY_MS) });
    await link("Shipped work", itemIds.released);
    await task("Cancelled release work", { startedAt: ago(4 * DAY_MS), createdAt: ago(4 * DAY_MS) });
    await link("Cancelled release work", itemIds.cancelled);
    await task("Archived release work", { createdAt: ago(4 * DAY_MS) });
    await link("Archived release work", itemIds.archived);

    // B5: open App One tasks in no release.
    await task("Low polish", { priority: "low", createdAt: ago(9 * DAY_MS) });
    await task("High crash fix", { priority: "high", createdAt: ago(DAY_MS) });
    await task("Critical outage", { priority: "critical", createdAt: ago(2 * DAY_MS) });
    await task("Older medium task", { priority: "medium", createdAt: ago(7 * DAY_MS) });
    await task("Private open idea", { priority: "critical", visibility: "private", createdByUserId: users.owner, createdAt: ago(DAY_MS) });
    await task("Hidden open task", { hiddenAt: ago(HOUR_MS) });
    await task("Closed task", { status: "cancelled" });
    // In a campaign only: still not in a release.
    await task("Campaign visual", { priority: "medium", createdAt: ago(8 * DAY_MS) });
    await link("Campaign visual", itemIds.campaign, "campaign");
    await task("Panel table", { projectId: projectIds.panel, createdAt: ago(DAY_MS) });

    // Loose 2.0, opened today: a backlog task written 60 days ago joins it today; a cancelled task started long ago never counts.
    await task("Old backlog idea", { projectId: projectIds.loose, createdAt: ago(60 * DAY_MS) });
    await link("Old backlog idea", itemIds.linkedToday);
    await task("Dropped old work", { projectId: projectIds.loose, status: "cancelled", startedAt: ago(90 * DAY_MS), createdAt: ago(100 * DAY_MS) });
    await link("Dropped old work", itemIds.linkedToday);

    // Side Panel 2.0: a task finished ten days ago without being started, a task started again yesterday,
    // and a task that waits for a date thirty days ahead.
    await task("Panel export", { projectId: projectIds.panel, status: "done", completedAt: ago(10 * DAY_MS), createdAt: ago(12 * DAY_MS) });
    await link("Panel export", itemIds.panelNext);
    await task("Panel filters", { projectId: projectIds.panel, status: "in_progress", startedAt: ago(DAY_MS), createdAt: ago(12 * DAY_MS) });
    await link("Panel filters", itemIds.panelNext);
    await task("Panel vendor wait", {
      projectId: projectIds.panel,
      status: "blocked",
      createdAt: ago(5 * DAY_MS),
      blockedTransitionAt: ago(DAY_MS),
    });
    await link("Panel vendor wait", itemIds.panelNext);
    await db.insert(issueWaitReasons).values({
      companyId,
      issueId: taskIds["Panel vendor wait"]!,
      kind: "date",
      note: "Waits for the vendor",
      untilAt: new Date(now.getTime() + 30 * DAY_MS),
    });

    // Big Backlog 1.0: eleven waiting tasks, two done, one dropped.
    for (let index = 1; index <= 11; index += 1) {
      await task(`Blocked step ${index}`, {
        projectId: projectIds.big,
        status: "blocked",
        priority: "medium",
        createdAt: ago(30 * DAY_MS),
        blockedTransitionAt: ago((20 - index) * HOUR_MS),
      });
      await link(`Blocked step ${index}`, itemIds.big);
    }
    for (const name of ["Done step 1", "Done step 2"]) {
      await task(name, { projectId: projectIds.big, status: "done", priority: "critical", completedAt: ago(40 * DAY_MS), createdAt: ago(50 * DAY_MS) });
      await link(name, itemIds.big);
    }
    await task("Dropped step", { projectId: projectIds.big, status: "cancelled", priority: "critical" });
    await link("Dropped step", itemIds.big);
    // Thirty open Big Backlog tasks in no release (oldest first), a private one of the owner and a hidden one.
    for (let index = 1; index <= 30; index += 1) {
      await task(`Backlog item ${String(index).padStart(2, "0")}`, {
        projectId: projectIds.big,
        priority: "low",
        createdAt: ago((100 - index) * HOUR_MS),
      });
    }
    await task("Private backlog item", {
      projectId: projectIds.big,
      priority: "low",
      visibility: "private",
      createdByUserId: users.owner,
      createdAt: ago(200 * HOUR_MS),
    });
    await task("Hidden backlog item", { projectId: projectIds.big, priority: "low", hiddenAt: ago(HOUR_MS), createdAt: ago(300 * HOUR_MS) });

    // Another company's task never shows.
    await db.insert(issues).values({
      companyId: otherCompanyId,
      title: "Other company's task",
      status: "todo",
      priority: "critical",
      identifier: "OTH-1",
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

  /** The roadmap page's read: the list with the tasks named (`include=tasks`). */
  async function listAs(actor: Record<string, unknown>, query = "?include=tasks"): Promise<RoadmapResponse> {
    const res = await request(app(actor)).get(`/api/companies/${companyId}/roadmap${query}`);
    expect(res.status, res.text).toBe(200);
    return res.body as RoadmapResponse;
  }

  /** The service with a fixed "now" and the actor's privacy filter. */
  async function serviceListAs(actor: Record<string, unknown>): Promise<RoadmapResponse> {
    const readCondition = await issueReadSqlCondition(db, actor as never);
    return roadmapService(db).list(companyId, {}, { readCondition, nameTasks: true, now });
  }

  const itemOf = (body: RoadmapResponse, id: string): RoadmapItemSummary => {
    const item = body.items.find((entry) => entry.id === id);
    expect(item, id).toBeTruthy();
    return item!;
  };

  it("gives a release with no room of its own its product's room (B2)", async () => {
    const body = await listAs(board(users.operator, "operator"));
    expect(itemOf(body, itemIds.roomless)).toMatchObject({
      departmentId: null,
      department: { id: rooms.teknoloji, key: "teknoloji" },
      departmentSource: "product",
    });
    // A release's own room stays, even when its product is in another room.
    expect(itemOf(body, itemIds.own)).toMatchObject({ departmentId: rooms.yonetim, department: { id: rooms.yonetim }, departmentSource: "own" });
    // A product in no room gives no room.
    expect(itemOf(body, itemIds.looseRelease)).toMatchObject({ department: null, departmentSource: null });
    // A campaign never borrows a room.
    expect(itemOf(body, itemIds.campaign)).toMatchObject({ department: null, departmentSource: null });

    // The release page shows the same room.
    const detail = await request(app(board(users.operator, "operator"))).get(`/api/roadmap-items/${itemIds.roomless}`);
    expect(detail.status, detail.text).toBe(200);
    expect((detail.body as RoadmapItemDetail).department).toMatchObject({ id: rooms.teknoloji });
  });

  it("dates undated releases from their tasks and estimates the rest from the pace (B3)", async () => {
    const body = await serviceListAs(board(users.operator, "operator"));
    // Started 5 days ago (6 days with today); 1 of its readable tasks finished, 2 open → 1/6 a day → 12 days.
    expect(itemOf(body, itemIds.running).schedule).toEqual({
      startDate: dayOf(ago(5 * DAY_MS)),
      startBasis: "first_task_started",
      startEstimated: true,
      targetDate: plusDays(today, 12),
      targetBasis: "pace_release",
      targetEstimated: true,
      pace: { tasksPerDay: 0.17, windowDays: 6, openTasks: 2, source: "release", queuedOpenTasks: 0 },
    });
    // Nothing finished in it: the product's pace (3 readable tasks finished in 14 days, in any release
    // or none) → 2 open take 28/3, so 10 days.
    // Its tasks were written days ago but joined it today: it starts today.
    expect(itemOf(body, itemIds.productPace).schedule).toMatchObject({
      startDate: today,
      startBasis: "first_task_linked",
      startEstimated: true,
      targetDate: plusDays(today, 10),
      targetBasis: "pace_product",
      pace: { tasksPerDay: 0.21, windowDays: 14, openTasks: 2 },
    });
    expect(itemOf(body, itemIds.allDone).schedule).toMatchObject({ targetDate: today, targetBasis: "no_open_tasks", targetEstimated: true });
    expect(itemOf(body, itemIds.released).schedule).toEqual({
      startDate: dayOf(ago(9 * DAY_MS)),
      startBasis: "first_task_started",
      startEstimated: false,
      targetDate: dayOf(ago(DAY_MS)),
      targetBasis: "released",
      targetEstimated: false,
      pace: null,
    });
    expect(itemOf(body, itemIds.cancelled).schedule).toMatchObject({ startDate: null, targetDate: null });
    expect(itemOf(body, itemIds.empty).schedule).toMatchObject({ startDate: null, targetDate: null });
    // A release with both dates and a campaign keep their own dates.
    expect(itemOf(body, itemIds.roomless).schedule).toMatchObject({
      startDate: today,
      startBasis: "stored",
      targetDate: plusDays(today, 10),
      targetBasis: "stored",
      startEstimated: false,
      targetEstimated: false,
    });
    expect(itemOf(body, itemIds.campaign).schedule).toMatchObject({ startDate: null, targetDate: null, startBasis: null });
  });

  it("reads a private task into the estimates only for someone who may read it", async () => {
    // The owner created the private task: it started ten days ago and is open; the private fix counts for the product.
    const asOwner = await serviceListAs(board(users.owner));
    expect(itemOf(asOwner, itemIds.running).schedule).toMatchObject({
      startDate: dayOf(ago(10 * DAY_MS)),
      // 1 finished in 11 days, 3 open → 33 days.
      targetDate: plusDays(today, 33),
      pace: { windowDays: 11, openTasks: 3 },
    });
    expect(itemOf(asOwner, itemIds.productPace).schedule).toMatchObject({ pace: { tasksPerDay: 0.29 } });
  });

  it("names each release's blocked tasks and what they wait for, never a private one (B4)", async () => {
    const asOperator = await listAs(board(users.operator, "operator"));
    const waiting = itemOf(asOperator, itemIds.running).waiting!;
    expect(waiting.total).toBe(1);
    expect(waiting.tasks).toEqual([
      {
        id: taskIds["Store screenshots"],
        identifier: expect.stringMatching(/^RR-\d+$/),
        title: "Store screenshots",
        assigneeAgentName: "Builder",
        wait: expect.objectContaining({
          reason: expect.objectContaining({ kind: "device", note: "Waits for the test phone" }),
          blockers: [],
          hiddenBlockerCount: 0,
        }),
        blockerHolders: {},
      },
    ]);
    expect(JSON.stringify(asOperator)).not.toContain("Private pricing check");
    // Releases with nothing blocked still say so; campaigns carry no list.
    expect(itemOf(asOperator, itemIds.productPace).waiting).toEqual({ total: 0, tasks: [] });
    expect(itemOf(asOperator, itemIds.campaign).waiting).toBeUndefined();

    const asOwner = await listAs(board(users.owner));
    const ownerWaiting = itemOf(asOwner, itemIds.running).waiting!;
    expect(ownerWaiting.total).toBe(2);
    // The longest wait first: blocked three days ago, then one day ago.
    expect(ownerWaiting.tasks.map((entry) => entry.title)).toEqual(["Store screenshots", "Private pricing check"]);
    expect(ownerWaiting.tasks[1]!.wait).toMatchObject({
      reason: null,
      blockers: [expect.objectContaining({ title: "Settings screen", status: "todo" })],
    });
    // Who holds the task it waits for, as "Ajanların işleri" names it.
    expect(ownerWaiting.tasks[1]!.blockerHolders).toEqual({
      [taskIds["Settings screen"]!]: { kind: "agent", id: agentIds.builder, name: "Builder" },
    });
  });

  it("lists open tasks with no release per product, highest priority first, never a private or hidden one (B5)", async () => {
    const asOperator = await listAs(board(users.operator, "operator"));
    const products = asOperator.unassignedTasks!;
    expect(products.map((product) => product.projectName)).toEqual(["App One", "Big Backlog", "Side Panel"]);
    const appOne = products[0]!;
    expect(appOne).toMatchObject({ projectId: projectIds.app, department: { id: rooms.teknoloji, key: "teknoloji" } });
    expect(appOne.tasks.map((entry) => entry.title)).toEqual([
      "Critical outage",
      "High crash fix",
      "Campaign visual",
      "Older medium task",
      "Low polish",
    ]);
    expect(appOne.total).toBe(5);
    expect(appOne.tasks[0]).toMatchObject({ status: "todo", priority: "critical", identifier: expect.stringMatching(/^RR-\d+$/) });
    const text = JSON.stringify(asOperator.unassignedTasks);
    for (const hidden of ["Private open idea", "Hidden open task", "Closed task", "Archived release work", "Other company's task"]) {
      expect(text, hidden).not.toContain(hidden);
    }
    // The counts keep counting every task, as before.
    expect(asOperator.unassignedOpenTasks.find((entry) => entry.projectId === projectIds.app)?.count).toBe(6);

    const asOwner = await listAs(board(users.owner));
    const ownerApp = asOwner.unassignedTasks!.find((product) => product.projectId === projectIds.app)!;
    expect(ownerApp.total).toBe(6);
    expect(ownerApp.tasks.map((entry) => entry.title).slice(0, 2)).toEqual(["Critical outage", "Private open idea"]);
  });

  it("names tasks only when the caller asks for them", async () => {
    // Other screens (the move dialog, the creative pickers) read the plain list: rooms and dates, no names.
    const plain = await listAs(board(users.owner), "");
    expect(plain.unassignedTasks).toBeUndefined();
    expect(plain.items.every((item) => item.waiting === undefined)).toBe(true);
    expect(itemOf(plain, itemIds.roomless).departmentSource).toBe("product");
    expect(itemOf(plain, itemIds.running).schedule?.targetBasis).toBe("pace_release");
    expect(JSON.stringify(plain)).not.toContain("Critical outage");
  });

  it("gives an agent its own privacy view, and low-trust agents and scoped keys the counts only", async () => {
    const asAgent = await listAs(agent(agentIds.builder, companyId, { kind: "standard" }));
    expect(asAgent.unassignedTasks?.find((product) => product.projectId === projectIds.app)?.total).toBe(5);
    expect(itemOf(asAgent, itemIds.running).waiting?.total).toBe(1);

    for (const actor of [
      agent(agentIds.lowTrust, companyId, { kind: "standard" }),
      agent(agentIds.builder, companyId, { kind: "task_bridge", projectId: projectIds.app }),
    ]) {
      const body = await listAs(actor);
      expect(body.unassignedTasks).toBeUndefined();
      expect(body.items.every((item) => item.waiting === undefined)).toBe(true);
      expect(JSON.stringify(body)).not.toContain("Store screenshots");
      expect(JSON.stringify(body)).not.toContain("Critical outage");
      // Rooms, dates and counts still come.
      expect(itemOf(body, itemIds.roomless).department).toMatchObject({ id: rooms.teknoloji });
      expect(body.unassignedOpenTasks.length).toBeGreaterThan(0);
    }
  });

  it("starts a release on the day its first task joined it, never from an old or cancelled task (B3)", async () => {
    const body = await serviceListAs(board(users.operator, "operator"));
    // The task was written 60 days ago and joined today; the cancelled task started 90 days ago never counts.
    expect(itemOf(body, itemIds.linkedToday).schedule).toMatchObject({
      startDate: today,
      startBasis: "first_task_linked",
      startEstimated: true,
      // Nothing of the product was finished lately: no end is made up.
      targetDate: null,
      targetBasis: null,
    });
    // The row counts the cancelled task, but not as open.
    expect(itemOf(body, itemIds.linkedToday).issueCounts).toEqual({ total: 2, done: 0, open: 1 });
  });

  it("dates a release from its work, not a start that moved, and holds it for a dated wait (B3)", async () => {
    const body = await serviceListAs(board(users.operator, "operator"));
    // A task finished ten days ago without being started: the release's work began then (not yesterday, when
    // another task was started again). 1 finished in 11 days and 2 open: 22 days; but a task waits 30 days.
    expect(itemOf(body, itemIds.panelNext).schedule).toEqual({
      startDate: dayOf(ago(10 * DAY_MS)),
      startBasis: "first_task_started",
      startEstimated: true,
      targetDate: plusDays(today, 30),
      targetBasis: "wait_until",
      targetEstimated: true,
      pace: { tasksPerDay: 0.09, windowDays: 11, openTasks: 2, source: "release", queuedOpenTasks: 0 },
    });
  });

  it("counts on a row only the tasks its viewer may read, never hidden ones (B4)", async () => {
    // App One 2.0 has a done task, two open ones, a private one of the owner and a hidden one.
    expect(itemOf(await listAs(board(users.operator, "operator")), itemIds.running).issueCounts).toEqual({ total: 3, done: 1, open: 2 });
    expect(itemOf(await listAs(board(users.owner)), itemIds.running).issueCounts).toEqual({ total: 4, done: 1, open: 3 });
  });

  it("names a release's tasks, open ones first, and caps the named tasks and waits at ten (B4)", async () => {
    const body = await listAs(board(users.operator, "operator"));
    const big = itemOf(body, itemIds.big);
    // Eleven waiting and two done tasks; the dropped one is no task of the release.
    expect(big.taskList!.total).toBe(13);
    expect(big.taskList!.tasks).toHaveLength(ROADMAP_RELEASE_TASKS_PER_ITEM);
    expect(big.taskList!.tasks.every((entry) => entry.status === "blocked")).toBe(true);
    expect(big.taskList!.tasks[0]).toMatchObject({ title: expect.stringMatching(/^Blocked step/), priority: "medium", assigneeAgentName: null });
    expect(JSON.stringify(big.taskList)).not.toContain("Dropped step");
    expect(big.waiting!.total).toBe(11);
    expect(big.waiting!.tasks).toHaveLength(ROADMAP_WAITING_TASKS_PER_ITEM);
    // The longest wait first.
    expect(big.waiting!.tasks[0]!.title).toBe("Blocked step 1");
    // A short release names all its tasks, open first, then done ones; private and hidden ones never.
    const running = itemOf(body, itemIds.running).taskList!;
    expect(running.total).toBe(3);
    expect(running.tasks.map((entry) => entry.title)).toEqual(["Settings screen", "Store screenshots", "Login screen"]);
    expect(running.tasks[0]).toMatchObject({ status: "todo", assigneeAgentName: "Builder" });
    expect(JSON.stringify(body.items.map((item) => item.taskList))).not.toContain("Private pricing check");
    expect(JSON.stringify(body.items.map((item) => item.taskList))).not.toContain("Hidden release task");
    // Campaigns carry no list; the plain list names none.
    expect(itemOf(body, itemIds.campaign).taskList).toBeUndefined();
    expect((await listAs(board(users.owner), "")).items.every((item) => item.taskList === undefined)).toBe(true);
  });

  it("pages through a product's open tasks with no release (B5)", async () => {
    const operator = board(users.operator, "operator");
    const listed = (await listAs(operator)).unassignedTasks!.find((product) => product.projectId === projectIds.big)!;
    expect(listed.total).toBe(30);
    expect(listed.tasks).toHaveLength(ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT);
    expect(listed.tasks[0]!.title).toBe("Backlog item 01");

    const pageAt = async (actor: Record<string, unknown>, offset: number) => {
      const res = await request(app(actor)).get(
        `/api/companies/${companyId}/roadmap/unassigned?projectId=${projectIds.big}&offset=${offset}`,
      );
      expect(res.status, res.text).toBe(200);
      return res.body as RoadmapUnassignedPage;
    };
    const next = await pageAt(operator, ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT);
    expect(next).toMatchObject({ companyId, projectId: projectIds.big, total: 30, offset: ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT });
    expect(next.tasks.map((entry) => entry.title)).toEqual([
      "Backlog item 26",
      "Backlog item 27",
      "Backlog item 28",
      "Backlog item 29",
      "Backlog item 30",
    ]);
    // The pages follow each other: together they hold every task once.
    const all = new Set([...listed.tasks, ...next.tasks].map((entry) => entry.id));
    expect(all.size).toBe(30);
    expect((await pageAt(operator, 0)).tasks.map((entry) => entry.id)).toEqual(listed.tasks.map((entry) => entry.id));
    expect((await pageAt(operator, 30)).tasks).toEqual([]);
    for (const hidden of ["Private backlog item", "Hidden backlog item", "Blocked step", "Other company's task"]) {
      expect(JSON.stringify(next), hidden).not.toContain(hidden);
    }
    // The owner may read the private task: it is the oldest, so it comes first.
    const asOwner = await pageAt(board(users.owner), 0);
    expect(asOwner.total).toBe(31);
    expect(asOwner.tasks[0]!.title).toBe("Private backlog item");
    // A product with nothing outside a release has an empty page.
    const loose = await request(app(operator)).get(`/api/companies/${companyId}/roadmap/unassigned?projectId=${projectIds.loose}`);
    expect(loose.status, loose.text).toBe(200);
    expect(loose.body).toMatchObject({ total: 0, offset: 0, tasks: [] });
  });

  it("refuses the page outside the wide-list boundary, for bad input and for a project that is not a product (B5)", async () => {
    const path = (query: string) => `/api/companies/${companyId}/roadmap/unassigned${query}`;
    const operator = app(board(users.operator, "operator"));
    for (const [query, code] of [
      ["", "invalid_query"],
      ["?projectId=not-a-uuid", "invalid_id"],
      [`?projectId=${projectIds.big}&offset=-1`, "invalid_query"],
      [`?projectId=${projectIds.big}&offset=ten`, "invalid_query"],
      [`?projectId=${projectIds.big}&offset=10000`, "invalid_query"],
    ] as const) {
      const res = await request(operator).get(path(query));
      expect(res.status, query).toBe(400);
      expect(res.body.code, query).toBe(code);
    }
    // Another company's product and a project id nobody has look the same.
    for (const projectId of [projectIds.foreign, randomUUID()]) {
      const res = await request(operator).get(path(`?projectId=${projectId}`));
      expect(res.status).toBe(404);
      expect(res.text).not.toContain("Other company's product");
    }
    const lowTrust = await request(app(agent(agentIds.lowTrust, companyId, { kind: "standard" }))).get(path(`?projectId=${projectIds.app}`));
    expect(lowTrust.status).toBe(403);
    expect(lowTrust.body.code).toBe("task_list_access_denied");
    const bridge = await request(app(agent(agentIds.builder, companyId, { kind: "task_bridge", projectId: projectIds.app }))).get(
      path(`?projectId=${projectIds.app}`),
    );
    expect(bridge.status).toBe(403);
    expect(bridge.body.code).toBe("scoped_key_denied");
    expect((await request(app(board(users.ownerB, "owner", otherCompanyId))).get(path(`?projectId=${projectIds.big}`))).status).toBe(403);
    expect((await request(app(null)).get(path(`?projectId=${projectIds.big}`))).status).toBe(401);
    // A standard agent of the company reads its own privacy view.
    const asAgent = await request(app(agent(agentIds.builder, companyId, { kind: "standard" }))).get(path(`?projectId=${projectIds.big}`));
    expect(asAgent.status, asAgent.text).toBe(200);
    expect(asAgent.body.total).toBe(30);
  });

  it("counts the days in the viewer's time zone when the page names one (B3)", async () => {
    const res = await request(app(board(users.operator, "operator"))).get(
      `/api/companies/${companyId}/roadmap?include=tasks&tz=Europe%2FIstanbul`,
    );
    expect(res.status, res.text).toBe(200);
    const istanbulToday = calendarDay(new Date(), "Europe/Istanbul");
    expect(itemOf(res.body as RoadmapResponse, itemIds.allDone).schedule).toMatchObject({ targetDate: istanbulToday, targetBasis: "no_open_tasks" });
    const bad = await request(app(board(users.operator, "operator"))).get(`/api/companies/${companyId}/roadmap?tz=Not%2FA_Zone`);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("invalid_query");
  });

  it("keeps other companies out", async () => {
    const otherBoard = await request(app(board(users.ownerB, "owner", otherCompanyId))).get(`/api/companies/${companyId}/roadmap`);
    expect(otherBoard.status).toBe(403);
    expect(otherBoard.text).not.toContain("Critical outage");
    const otherAgent = await request(app(agent(agentIds.otherCompany, otherCompanyId))).get(`/api/companies/${companyId}/roadmap`);
    expect(otherAgent.status).toBe(403);
    expect((await request(app(null)).get(`/api/companies/${companyId}/roadmap`)).status).toBe(401);
    expect((await request(app(board(users.owner))).get(`/api/companies/not-a-uuid/roadmap`)).status).toBe(404);
  });
});
