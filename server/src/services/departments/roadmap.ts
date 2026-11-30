/**
 * Fork: releases and campaigns (the roadmap) and the tasks inside each one.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, notInArray, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  authUsers,
  departmentProjects,
  departments,
  issueThreadInteractions,
  issueWaitReasons,
  issues,
  labels,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  CAMPAIGN_CHECKLIST_TEMPLATE,
  RELEASE_CHECKLIST_TEMPLATES,
  releaseUsesStore,
  RELEASE_PLATFORMS,
  ROADMAP_DEFAULT_STATUS,
  ROADMAP_ESTIMATE_MAX_DAYS,
  ROADMAP_PACE_WINDOW_DAYS,
  ROADMAP_RELEASE_TASKS_PER_ITEM,
  ROADMAP_TERMINAL_STATUSES,
  ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT,
  ROADMAP_WAITING_TASKS_PER_ITEM,
  formatReleaseLabel,
  isRoadmapStatusForKind,
  normalizeChecklistOwner,
  type CreateRoadmapItem,
  type ReleasePlatform,
  type RoadmapChecklistItem,
  type RoadmapChecklistTemplateItem,
  type RoadmapItem,
  type RoadmapItemDetail,
  type RoadmapItemKind,
  type RoadmapItemStatus,
  type RoadmapItemSummary,
  type RoadmapReleaseTasks,
  type RoadmapResponse,
  type RoadmapSchedule,
  type RoadmapStartBasis,
  type RoadmapTaskHolder,
  type RoadmapUnassignedPage,
  type RoadmapUnassignedProduct,
  type RoadmapUnassignedTask,
  type RoadmapWaitingTasks,
  type UpdateRoadmapItem,
} from "@paperclipai/shared";
import { notFound, unprocessable } from "../../errors.js";
import { performanceService } from "./performance.js";
// Fork (release-work): each release is mirrored into an issue label that follows its tasks.
import { currentReleaseActor, releaseActorFromRefs, releaseLabelsService, type ReleaseActivityActor } from "./release-labels.js";
import { issueWaitService } from "./issue-waits.js";

type RoadmapRow = typeof roadmapItems.$inferSelect;

const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];
const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDateString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function readChecklist(value: unknown): RoadmapChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      key: String(entry.key ?? ""),
      label: String(entry.label ?? ""),
      done: entry.done === true,
      doneAt: typeof entry.doneAt === "string" ? entry.doneAt : null,
      // Fork (release-notes): owners are role keys; rows from before map their Turkish names.
      owner: normalizeChecklistOwner(typeof entry.owner === "string" ? entry.owner : null),
      note: typeof entry.note === "string" ? entry.note : null,
    }))
    .filter((entry) => entry.key && entry.label);
}

/** A new plan's checklist; owners are stored as role keys (the UI names them in the viewer's language). */
export function checklistFromTemplate(template: RoadmapChecklistTemplateItem[]): RoadmapChecklistItem[] {
  return template.map((item) => ({
    key: item.key,
    label: item.label,
    done: false,
    owner: item.owner ?? null,
  }));
}

/** The platform named in metadata, else a guess from the product name. */
/**
 * Fork (release-work), owner 2026-11-30: 422 `release_no_store_review` for `in_review` (App Review) on a release
 * that never passes a store (web, backend, server, panel); it goes from ready straight to released.
 */
export function assertReleaseStoreStatus(platform: ReleasePlatform, status: string): void {
  if (status === "in_review" && !releaseUsesStore(platform)) {
    throw unprocessable(`A ${platform} release never waits for a store review; it goes from ready to released`, {
      code: "release_no_store_review",
    });
  }
}

/**
 * Fork (release-work), 2026-11-30: the stored time of a release day filled in by hand (`releasedOn`). Noon UTC keeps
 * the calendar day for every time zone within eleven hours of UTC. 422 unless the release is (or becomes) released,
 * the day exists and it is not after today (UTC).
 */
export function releasedOnTime(day: string, status: string, now: Date = new Date()): Date {
  if (status !== "released") {
    throw unprocessable("A release day needs the status released", { code: "release_day_needs_released" });
  }
  const time = new Date(`${day}T12:00:00.000Z`);
  if (Number.isNaN(time.getTime()) || time.toISOString().slice(0, 10) !== day) {
    throw unprocessable("Unknown release day", { code: "release_day_invalid" });
  }
  if (day > now.toISOString().slice(0, 10)) {
    throw unprocessable("A release day cannot be in the future", { code: "release_day_in_future" });
  }
  return time;
}

export function releasePlatformFor(metadata: Record<string, unknown> | undefined, projectName: string | null): ReleasePlatform {
  const named = typeof metadata?.platform === "string" ? metadata.platform : null;
  if (named && (RELEASE_PLATFORMS as readonly string[]).includes(named)) return named as ReleasePlatform;
  const name = (projectName ?? "").toLowerCase();
  if (/mac/.test(name)) return "macos";
  if (/ios|iphone/.test(name)) return "ios";
  if (/android/.test(name)) return "android";
  if (/panel|control center|admin/.test(name)) return "panel";
  if (/server|node|platform|sunucu/.test(name)) return "server";
  if (/backend|api/.test(name)) return "backend";
  return "other";
}

/**
 * Fork (release-work): the one name of a release or campaign on every screen.
 * A release is named by the issue label that mirrors it ("Securezone iOS
 * 5.0.9", "(2)" added when another release holds that name), else by the name
 * that label gets; a campaign by its title, plus its label when the title does
 * not carry it.
 */
export function roadmapDisplayLabel(
  row: Pick<RoadmapRow, "kind" | "title" | "label" | "metadata">,
  productName: string | null,
  mirroredLabelName: string | null,
): string {
  if (row.kind === "release") {
    if (mirroredLabelName?.trim()) return mirroredLabelName;
    return formatReleaseLabel({
      productName,
      platform: releasePlatformFor((row.metadata ?? {}) as Record<string, unknown>, productName),
      version: row.label,
      title: row.title,
    });
  }
  const label = row.label?.trim();
  return !label || row.title.includes(label) ? row.title : `${row.title} ${label}`;
}

/** Names of the issue labels that mirror releases, by label id. */
export async function mirroredLabelNames(db: Db, labelIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = Array.from(new Set(labelIds.filter((id): id is string => Boolean(id))));
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: labels.id, name: labels.name }).from(labels).where(inArray(labels.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

export function toRoadmapItem(row: RoadmapRow): RoadmapItem {
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind as RoadmapItemKind,
    projectId: row.projectId ?? null,
    departmentId: row.departmentId ?? null,
    title: row.title,
    label: row.label ?? null,
    status: row.status as RoadmapItemStatus,
    startDate: toDateString(row.startDate),
    targetDate: toDateString(row.targetDate),
    completedAt: toIso(row.completedAt),
    summary: row.summary ?? null,
    notes: row.notes ?? null,
    checklist: readChecklist(row.checklist),
    metadata: (row.metadata as Record<string, unknown>) ?? {},
    dependsOnItemId: row.dependsOnItemId ?? null,
    sortOrder: row.sortOrder,
    createdByUserId: row.createdByUserId ?? null,
    createdByAgentId: row.createdByAgentId ?? null,
    archivedAt: toIso(row.archivedAt),
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
    issueLabelId: row.issueLabelId ?? null, // Fork (release-work)
  };
}

// ---------------------------------------------------------------------------
// Fork (roadmap B3): the dates a release is drawn with when it lacks its own
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

/** Day formats per time zone (only names the runtime knows are stored). */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

function dayFormat(timeZone: string): Intl.DateTimeFormat {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    dayFormats.set(timeZone, format);
  }
  return format;
}

/**
 * The canonical name of an IANA time zone the server knows ("Europe/Istanbul"),
 * else null. The roadmap counts its days in the viewer's time zone (`?tz=`).
 */
export function knownTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The calendar day (YYYY-MM-DD) of a time in `timeZone` (a name from `knownTimeZone`); UTC without one. */
export function calendarDay(value: Date | string, timeZone?: string | null): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!timeZone) return date.toISOString().slice(0, 10);
  const parts = dayFormat(timeZone).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS);
}

/** What `estimateReleaseSchedules` reads of one release: its own fields and its tasks' numbers. */
export interface ReleaseScheduleInput {
  /** Its product: the releases of one product share the product's pace. */
  projectId?: string | null;
  /** Its version ("9.9"): a product's releases share its pace in version order. */
  version?: string;
  status: string;
  /** The release's own dates (YYYY-MM-DD). */
  startDate: string | null;
  targetDate: string | null;
  /** When it was released or cancelled (ISO). */
  completedAt: string | null;
  /** When the release was opened (ISO). */
  createdAt: string;
  /**
   * The first day work shows on its tasks that are not cancelled (ISO): the
   * earliest start, or finish when that is earlier (a task finished without
   * being started, or started again later, has a later start than its work).
   */
  firstStartedAt: string | null;
  /** When its first task that is not cancelled joined it (ISO). */
  firstLinkedAt: string | null;
  /** The earliest finish among `doneRecently` (ISO). */
  firstDoneRecentlyAt: string | null;
  /** Its tasks that are not cancelled. */
  taskCount: number;
  openTasks: number;
  /** Its tasks finished in the last `ROADMAP_PACE_WINDOW_DAYS` days. */
  doneRecently: number;
  /** Its product's tasks (in any release or none) finished in the last `ROADMAP_PACE_WINDOW_DAYS` days. */
  productDoneRecently: number;
  /** The latest date one of its blocked tasks waits until (ISO), from the tasks' stated waits. */
  waitUntil?: string | null;
  /** Today (YYYY-MM-DD) in `timeZone`. */
  today: string;
  /** The viewer's time zone the days are counted in (`knownTimeZone`); UTC when left out. */
  timeZone?: string | null;
}

/** The day an estimate counts from: today, or the release's own start while that is still ahead. */
function estimateFrom(schedule: RoadmapSchedule, today: string): string {
  return schedule.startBasis === "stored" && schedule.startDate && schedule.startDate > today ? schedule.startDate : today;
}

/** Sets an estimated target from a pace: open tasks ÷ (done ÷ window), rounded up, from `from`. Returns the target. */
function setPaceTarget(
  schedule: RoadmapSchedule,
  input: ReleaseScheduleInput,
  pace: { done: number; windowDays: number; source: "release" | "product"; from: string; queuedOpenTasks: number },
): string {
  // In whole numbers, so no rounding error adds a day.
  const days = Math.min(ROADMAP_ESTIMATE_MAX_DAYS, Math.max(1, Math.ceil((input.openTasks * pace.windowDays) / pace.done)));
  const limit = addDays(input.today, ROADMAP_ESTIMATE_MAX_DAYS);
  const target = addDays(pace.from, days);
  schedule.targetDate = target > limit ? limit : target;
  schedule.targetBasis = pace.source === "release" ? "pace_release" : "pace_product";
  schedule.targetEstimated = true;
  schedule.pace = {
    tasksPerDay: Math.round((pace.done / pace.windowDays) * 100) / 100,
    windowDays: pace.windowDays,
    openTasks: input.openTasks,
    source: pace.source,
    queuedOpenTasks: pace.queuedOpenTasks,
  };
  return schedule.targetDate;
}

/** "9.9" before "9.10"; then the older release first. */
function versionOrder(a: ReleaseScheduleInput, b: ReleaseScheduleInput): number {
  return (a.version ?? "").localeCompare(b.version ?? "", "en", { numeric: true }) || a.createdAt.localeCompare(b.createdAt);
}

/**
 * B3: the dates the roadmap draws releases with. A release's own dates always
 * win. Days are calendar days in the viewer's time zone (`timeZone`).
 *
 * - Start, when it has none: the day its first task started, else the day its
 *   first task joined the release (never before the release was opened).
 *   Cancelled tasks never count.
 * - Target, when it has none: a released release ends on the day it was
 *   released. An open release with no open task left ends today. Otherwise
 *   the target is estimated from the pace of finished tasks: open tasks ÷
 *   tasks finished per day, rounded up, counted from today, or from the
 *   release's own start while that is still ahead (at most
 *   `ROADMAP_ESTIMATE_MAX_DAYS` after today).
 *   - The release's own pace: its tasks finished in the last
 *     `ROADMAP_PACE_WINDOW_DAYS` days, divided by the days since its work
 *     began inside that window. Its work began on the earliest of: the day its
 *     first task joined it, its first task started, its first counted task was
 *     finished. So every finished task counted lies inside the window.
 *   - When it finished none, its product's pace: the product's tasks finished
 *     in the last `ROADMAP_PACE_WINDOW_DAYS` days ÷ that many days. The
 *     product's releases that use it share it one after another, in version
 *     order ("9.9" before "9.10"): each one is counted from the estimated end
 *     of the one before.
 *   - With no pace at all there is no estimate.
 *   - A blocked task that waits until a later day (its stated wait) holds the
 *     estimate until that day.
 *
 * A date taken from tasks or estimated for an open release is marked
 * estimated; a released release's dates are what happened. A cancelled
 * release keeps only its own dates.
 */
export function estimateReleaseSchedules(inputs: readonly ReleaseScheduleInput[]): RoadmapSchedule[] {
  const window = ROADMAP_PACE_WINDOW_DAYS;
  const passes = inputs.map((input) => {
    const schedule: RoadmapSchedule = {
      startDate: input.startDate,
      startBasis: input.startDate ? "stored" : null,
      startEstimated: false,
      targetDate: input.targetDate,
      targetBasis: input.targetDate ? "stored" : null,
      targetEstimated: false,
      pace: null,
    };
    let usesProductPace = false;
    if (input.status === "cancelled") return { schedule, usesProductPace };
    const released = input.status === "released";
    const day = (iso: string) => calendarDay(iso, input.timeZone);
    // The day its first task joined it, never before the release itself was opened.
    const linkedAt = input.firstLinkedAt
      ? Date.parse(input.firstLinkedAt) < Date.parse(input.createdAt)
        ? input.createdAt
        : input.firstLinkedAt
      : null;

    if (!schedule.startDate) {
      const derived: { at: string; basis: RoadmapStartBasis } | null = input.firstStartedAt
        ? { at: input.firstStartedAt, basis: "first_task_started" }
        : linkedAt
          ? { at: linkedAt, basis: "first_task_linked" }
          : null;
      if (derived) {
        schedule.startDate = day(derived.at);
        schedule.startBasis = derived.basis;
        schedule.startEstimated = !released;
      }
    }

    if (!schedule.targetDate) {
      if (released) {
        if (input.completedAt) {
          schedule.targetDate = day(input.completedAt);
          schedule.targetBasis = "released";
        }
      } else if (input.taskCount > 0) {
        if (input.openTasks <= 0) {
          schedule.targetDate = input.today;
          schedule.targetBasis = "no_open_tasks";
          schedule.targetEstimated = true;
        } else if (input.doneRecently > 0) {
          const began = [linkedAt, input.firstStartedAt, input.firstDoneRecentlyAt]
            .filter((value): value is string => Boolean(value))
            .map(day)
            .sort()[0];
          const windowStart = addDays(input.today, -(window - 1));
          const from = began && began > windowStart ? began : windowStart;
          setPaceTarget(schedule, input, {
            done: input.doneRecently,
            windowDays: Math.min(window, Math.max(1, daysBetween(from, input.today) + 1)),
            source: "release",
            from: estimateFrom(schedule, input.today),
            queuedOpenTasks: 0,
          });
        } else if (input.productDoneRecently > 0) {
          usesProductPace = true;
        }
      }
    }
    return { schedule, usesProductPace };
  });

  // The product's pace is shared: its releases that use it finish one after another, in version order.
  const chains = new Map<string, number[]>();
  passes.forEach((pass, index) => {
    if (!pass.usesProductPace) return;
    const key = inputs[index]!.projectId ?? `release:${index}`;
    chains.set(key, [...(chains.get(key) ?? []), index]);
  });
  for (const indexes of chains.values()) {
    indexes.sort((a, b) => versionOrder(inputs[a]!, inputs[b]!));
    let chainEnd: string | null = null;
    let queuedOpenTasks = 0;
    for (const index of indexes) {
      const input = inputs[index]!;
      const schedule = passes[index]!.schedule;
      const own = estimateFrom(schedule, input.today);
      chainEnd = setPaceTarget(schedule, input, {
        done: input.productDoneRecently,
        windowDays: window,
        source: "product",
        from: chainEnd && chainEnd > own ? chainEnd : own,
        queuedOpenTasks,
      });
      queuedOpenTasks += input.openTasks;
    }
  }

  return passes.map(({ schedule }, index) => {
    const input = inputs[index]!;
    // A blocked task that waits until a later day holds the release at least until then.
    if (
      input.waitUntil &&
      input.openTasks > 0 &&
      input.status !== "cancelled" &&
      input.status !== "released" &&
      schedule.targetBasis !== "stored"
    ) {
      const waitDay = calendarDay(input.waitUntil, input.timeZone);
      const limit = addDays(input.today, ROADMAP_ESTIMATE_MAX_DAYS);
      if (waitDay > input.today && waitDay <= limit && (!schedule.targetDate || waitDay > schedule.targetDate)) {
        schedule.targetDate = waitDay;
        schedule.targetBasis = "wait_until";
        schedule.targetEstimated = true;
      }
    }
    // A derived date never turns the span around: it moves to meet the plan's own date.
    if (schedule.startDate && schedule.targetDate && schedule.startDate > schedule.targetDate) {
      if (schedule.startBasis !== "stored") schedule.startDate = schedule.targetDate;
      else if (schedule.targetBasis !== "stored") schedule.targetDate = schedule.startDate;
    }
    return schedule;
  });
}

/** `estimateReleaseSchedules` for one release (no other release of its product shares its pace). */
export function estimateReleaseSchedule(input: ReleaseScheduleInput): RoadmapSchedule {
  return estimateReleaseSchedules([input])[0]!;
}

/** A plan's own dates as a schedule (campaigns, and releases that have both dates). */
function storedSchedule(row: Pick<RoadmapRow, "startDate" | "targetDate">): RoadmapSchedule {
  const startDate = toDateString(row.startDate);
  const targetDate = toDateString(row.targetDate);
  return {
    startDate,
    startBasis: startDate ? "stored" : null,
    startEstimated: false,
    targetDate,
    targetBasis: targetDate ? "stored" : null,
    targetEstimated: false,
    pace: null,
  };
}

/** Highest priority first (the roadmap's task order). */
const PRIORITY_ORDER_SQL = sql`case ${issues.priority} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`;

/** Options of `roadmapService.list` beyond its filter. */
export interface RoadmapListOptions {
  /**
   * The caller's task privacy filter (`issueReadSqlCondition`): every task the
   * new reads count or name (estimates, waits, tasks with no release) passes it.
   */
  readCondition?: SQL<boolean>;
  /**
   * B4–B5: name tasks (a release's tasks and blocked tasks, open tasks with no
   * release). Only for callers who may read company-wide task lists; needs
   * `readCondition`.
   */
  nameTasks?: boolean;
  /** "Now" for estimates (tests). */
  now?: Date;
  /** B3: the viewer's time zone the estimates count their days in (`knownTimeZone`); UTC when left out. */
  timeZone?: string | null;
}

/** What the estimates and counts of a summary read: the caller's task privacy filter, "now" and the time zone. */
type EstimateOptions = Pick<RoadmapListOptions, "readCondition" | "now" | "timeZone">;

/** Pending board questions per task. */
export async function pendingQuestionsByIssue(db: Db, companyId: string, issueIds: string[]): Promise<Map<string, number>> {
  if (issueIds.length === 0) return new Map();
  const rows = await db
    .select({ issueId: issueThreadInteractions.issueId, count: sql<number>`count(*)::int` })
    .from(issueThreadInteractions)
    .where(
      and(
        eq(issueThreadInteractions.companyId, companyId),
        eq(issueThreadInteractions.status, "pending"),
        inArray(issueThreadInteractions.issueId, issueIds),
      ),
    )
    .groupBy(issueThreadInteractions.issueId);
  return new Map(rows.map((row) => [row.issueId, Number(row.count)]));
}

export function roadmapService(db: Db) {
  const performance = performanceService(db);

  async function getRow(id: string): Promise<RoadmapRow | null> {
    return db.select().from(roadmapItems).where(eq(roadmapItems.id, id)).then((rows) => rows[0] ?? null);
  }

  async function projectName(projectId: string | null | undefined): Promise<string | null> {
    if (!projectId) return null;
    return db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId))
      .then((rows) => rows[0]?.name ?? null);
  }

  async function assertCompanyRefs(
    companyId: string,
    input: { projectId?: string | null; departmentId?: string | null; dependsOnItemId?: string | null },
    selfId?: string,
  ) {
    if (input.projectId) {
      const row = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("The project must belong to this company");
    }
    if (input.departmentId) {
      const row = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.id, input.departmentId), eq(departments.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("The department must belong to this company");
    }
    if (input.dependsOnItemId) {
      if (input.dependsOnItemId === selfId) throw unprocessable("An item cannot depend on itself");
      const row = await getRow(input.dependsOnItemId);
      if (!row || row.companyId !== companyId) throw unprocessable("The item it depends on must belong to this company");
    }
  }

  /** Fork (roadmap B2): the live room that owns each product (a product is in at most one room). */
  async function productRooms(companyId: string, projectIds: string[]) {
    const ids = Array.from(new Set(projectIds));
    if (ids.length === 0) return new Map<string, { id: string; key: string; name: string; color: string | null }>();
    const rows = await db
      .select({
        projectId: departmentProjects.projectId,
        id: departments.id,
        key: departments.key,
        name: departments.name,
        color: departments.color,
      })
      .from(departmentProjects)
      .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
      .where(
        and(
          eq(departmentProjects.companyId, companyId),
          eq(departments.companyId, companyId),
          inArray(departmentProjects.projectId, ids),
          isNull(departments.archivedAt),
        ),
      );
    return new Map(
      rows.map((row) => [row.projectId, { id: row.id, key: row.key, name: row.name, color: row.color ?? null }]),
    );
  }

  /**
   * Fork (roadmap B3): the dates each release is drawn with (see
   * `estimateReleaseSchedules`). Only releases that lack a date read their
   * tasks, and only the tasks `readCondition` lets the caller read (hidden
   * tasks never count). A product's other open releases with no target of
   * their own are read too, so a release gets the same shared product pace on
   * the roadmap and on its own page.
   */
  async function releaseSchedules(
    companyId: string,
    rows: RoadmapRow[],
    options: EstimateOptions,
  ): Promise<Map<string, RoadmapSchedule>> {
    const schedules = new Map<string, RoadmapSchedule>();
    const lacking = rows.filter(
      (row) => row.kind === "release" && row.status !== "cancelled" && (!row.startDate || !row.targetDate),
    );
    if (lacking.length === 0) return schedules;
    const now = options.now ?? new Date();
    const since = new Date(now.getTime() - ROADMAP_PACE_WINDOW_DAYS * DAY_MS).toISOString();
    const lackingProjectIds = Array.from(
      new Set(lacking.map((row) => row.projectId).filter((id): id is string => Boolean(id))),
    );
    const lackingIds = new Set(lacking.map((row) => row.id));
    const siblings = lackingProjectIds.length
      ? await db
        .select()
        .from(roadmapItems)
        .where(
          and(
            eq(roadmapItems.companyId, companyId),
            eq(roadmapItems.kind, "release"),
            inArray(roadmapItems.projectId, lackingProjectIds),
            isNull(roadmapItems.archivedAt),
            isNull(roadmapItems.targetDate),
            notInArray(roadmapItems.status, ["released", "cancelled"]),
          ),
        )
      : [];
    const all = [...lacking, ...siblings.filter((row) => !lackingIds.has(row.id))];
    const allIds = all.map((row) => row.id);
    const notCancelled = sql`${issues.status} <> 'cancelled'`;
    const doneLately = sql`${issues.status} = 'done' and ${issues.completedAt} >= ${since}::timestamptz`;
    const [taskStats, productStats, waitRows] = await Promise.all([
      db
        .select({
          itemId: roadmapItemIssues.roadmapItemId,
          taskCount: sql<number>`count(*) filter (where ${notCancelled})::int`,
          openTasks: sql<number>`count(*) filter (where ${issues.status} not in ('done', 'cancelled'))::int`,
          doneRecently: sql<number>`count(*) filter (where ${doneLately})::int`,
          firstDoneRecentlyAt: sql<string | Date | null>`min(${issues.completedAt}) filter (where ${doneLately})`,
          // A task finished without being started, or started again later, shows its work by its finish.
          firstStartedAt: sql<string | Date | null>`min(least(${issues.startedAt}, ${issues.completedAt})) filter (where ${notCancelled})`,
          firstLinkedAt: sql<string | Date | null>`min(${roadmapItemIssues.createdAt}) filter (where ${notCancelled})`,
        })
        .from(roadmapItemIssues)
        .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
        .where(
          and(
            inArray(roadmapItemIssues.roadmapItemId, allIds),
            eq(roadmapItemIssues.kind, "release"),
            eq(issues.companyId, companyId),
            isNull(issues.hiddenAt),
            options.readCondition,
          ),
        )
        .groupBy(roadmapItemIssues.roadmapItemId),
      lackingProjectIds.length
        ? db
          .select({ projectId: issues.projectId, done: sql<number>`count(*)::int` })
          .from(issues)
          .where(
            and(
              eq(issues.companyId, companyId),
              inArray(issues.projectId, lackingProjectIds),
              eq(issues.status, "done"),
              sql`${issues.completedAt} >= ${since}::timestamptz`,
              isNull(issues.hiddenAt),
              options.readCondition,
            ),
          )
          .groupBy(issues.projectId)
        : Promise.resolve([] as Array<{ projectId: string | null; done: number }>),
      // The latest day a blocked task waits until; a stated wait from an earlier blocked spell does not count.
      db
        .select({
          itemId: roadmapItemIssues.roadmapItemId,
          untilAt: sql<string | Date | null>`max(${issueWaitReasons.untilAt})`,
        })
        .from(roadmapItemIssues)
        .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
        .innerJoin(
          issueWaitReasons,
          and(eq(issueWaitReasons.issueId, issues.id), eq(issueWaitReasons.companyId, companyId)),
        )
        .where(
          and(
            inArray(roadmapItemIssues.roadmapItemId, allIds),
            eq(roadmapItemIssues.kind, "release"),
            eq(issues.companyId, companyId),
            eq(issues.status, "blocked"),
            isNull(issues.hiddenAt),
            isNotNull(issueWaitReasons.untilAt),
            sql`(${issues.blockedTransitionAt} is null or ${issueWaitReasons.updatedAt} >= ${issues.blockedTransitionAt})`,
            options.readCondition,
          ),
        )
        .groupBy(roadmapItemIssues.roadmapItemId),
    ]);
    const statsByItem = new Map(taskStats.map((row) => [row.itemId, row]));
    const doneByProject = new Map(productStats.map((row) => [row.projectId, Number(row.done)]));
    const waitByItem = new Map(waitRows.map((row) => [row.itemId, toIso(row.untilAt)]));
    const today = calendarDay(now, options.timeZone);
    const results = estimateReleaseSchedules(
      all.map((row): ReleaseScheduleInput => {
        const stats = statsByItem.get(row.id);
        return {
          projectId: row.projectId ?? null,
          version: row.label?.trim() || row.title,
          status: row.status,
          startDate: toDateString(row.startDate),
          targetDate: toDateString(row.targetDate),
          completedAt: toIso(row.completedAt),
          createdAt: toIso(row.createdAt)!,
          firstStartedAt: toIso(stats?.firstStartedAt ?? null),
          firstLinkedAt: toIso(stats?.firstLinkedAt ?? null),
          firstDoneRecentlyAt: toIso(stats?.firstDoneRecentlyAt ?? null),
          taskCount: Number(stats?.taskCount ?? 0),
          openTasks: Number(stats?.openTasks ?? 0),
          doneRecently: Number(stats?.doneRecently ?? 0),
          productDoneRecently: row.projectId ? doneByProject.get(row.projectId) ?? 0 : 0,
          waitUntil: waitByItem.get(row.id) ?? null,
          today,
          timeZone: options.timeZone ?? null,
        };
      }),
    );
    all.forEach((row, index) => {
      if (lackingIds.has(row.id)) schedules.set(row.id, results[index]!);
    });
    return schedules;
  }

  async function summarize(
    companyId: string,
    rows: RoadmapRow[],
    // Fork (roadmap B3–B4): the caller's task privacy filter, the viewer's time zone and "now" for the estimates.
    options: EstimateOptions = {},
  ): Promise<RoadmapItemSummary[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const projectIds = Array.from(new Set(rows.map((row) => row.projectId).filter((id): id is string => Boolean(id))));
    const departmentIds = Array.from(new Set(rows.map((row) => row.departmentId).filter((id): id is string => Boolean(id))));
    const [projectRows, departmentRows, linkRows] = await Promise.all([
      projectIds.length
        ? db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, projectIds))
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      departmentIds.length
        ? db
          .select({ id: departments.id, key: departments.key, name: departments.name, color: departments.color })
          .from(departments)
          .where(inArray(departments.id, departmentIds))
        : Promise.resolve([] as Array<{ id: string; key: string; name: string; color: string | null }>),
      // Fork (roadmap B4): a row's numbers count the tasks its viewer may read, never hidden ones, so
      // "N bitti · N açık", "N bekliyor", the estimate and the release page agree.
      db
        .select({ itemId: roadmapItemIssues.roadmapItemId, issueId: issues.id, status: issues.status })
        .from(roadmapItemIssues)
        .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
        .where(and(inArray(roadmapItemIssues.roadmapItemId, ids), isNull(issues.hiddenAt), options.readCondition)),
    ]);
    const projectMap = new Map(projectRows.map((row) => [row.id, row]));
    const departmentMap = new Map(departmentRows.map((row) => [row.id, row]));
    const labelNames = await mirroredLabelNames(db, rows.map((row) => row.issueLabelId));
    const pending = await pendingQuestionsByIssue(db, companyId, linkRows.map((row) => row.issueId));
    const campaignIds = rows.filter((row) => row.kind === "campaign").map((row) => row.id);
    const performanceByItem = await performance.summaries("roadmap_item", campaignIds);
    // Fork (roadmap B2–B3): the room of a release with none of its own, and the dates the timeline draws.
    const [roomOfProduct, schedules] = await Promise.all([
      productRooms(
        companyId,
        rows
          .filter((row) => row.kind === "release" && !row.departmentId && row.projectId)
          .map((row) => row.projectId as string),
      ),
      releaseSchedules(companyId, rows, options),
    ]);
    return rows.map((row): RoadmapItemSummary => {
      const links = linkRows.filter((link) => link.itemId === row.id);
      const done = links.filter((link) => link.status === "done").length;
      const open = links.filter((link) => !CLOSED_ISSUE_STATUSES.includes(link.status)).length;
      const project = row.projectId ? projectMap.get(row.projectId) : undefined;
      const ownDepartment = row.departmentId ? departmentMap.get(row.departmentId) : undefined;
      // Fork (roadmap B2): a release with no room of its own belongs to its product's room.
      const productRoom =
        !row.departmentId && row.kind === "release" && row.projectId ? roomOfProduct.get(row.projectId) : undefined;
      const department = ownDepartment ?? productRoom;
      return {
        ...toRoadmapItem(row),
        displayLabel: roadmapDisplayLabel(row, project?.name ?? null, row.issueLabelId ? labelNames.get(row.issueLabelId) ?? null : null),
        project: project ? { id: project.id, name: project.name } : null,
        department: department
          ? { id: department.id, key: department.key, name: department.name, color: department.color ?? null }
          : null,
        departmentSource: ownDepartment ? "own" : productRoom ? "product" : null,
        issueCounts: { total: links.length, done, open },
        pendingDecisions: links.reduce((sum, link) => sum + (pending.get(link.issueId) ?? 0), 0),
        performance: row.kind === "campaign" ? performanceByItem.get(row.id) ?? null : null,
        schedule: schedules.get(row.id) ?? storedSchedule(row),
      };
    });
  }

  /**
   * Fork (roadmap B4): each release's blocked tasks the caller may read, the
   * longest waiting first, and what each waits for (the release-work wait:
   * its stated reason, the tasks that block it, a pending decision).
   */
  async function waitingTasks(
    companyId: string,
    rows: RoadmapRow[],
    readCondition: SQL<boolean>,
  ): Promise<Map<string, RoadmapWaitingTasks>> {
    const releaseIds = rows.filter((row) => row.kind === "release").map((row) => row.id);
    const result = new Map<string, RoadmapWaitingTasks>();
    if (releaseIds.length === 0) return result;
    const blocked = await db
      .select({
        itemId: roadmapItemIssues.roadmapItemId,
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        assigneeAgentName: agents.name,
      })
      .from(roadmapItemIssues)
      .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
      .leftJoin(agents, and(eq(agents.id, issues.assigneeAgentId), eq(agents.companyId, companyId)))
      .where(
        and(
          inArray(roadmapItemIssues.roadmapItemId, releaseIds),
          eq(roadmapItemIssues.kind, "release"),
          eq(issues.companyId, companyId),
          eq(issues.status, "blocked"),
          isNull(issues.hiddenAt),
          readCondition,
        ),
      )
      .orderBy(sql`${issues.blockedTransitionAt} asc nulls last`, asc(issues.createdAt), asc(issues.id));
    const byItem = new Map<string, typeof blocked>();
    for (const row of blocked) {
      const list = byItem.get(row.itemId) ?? [];
      list.push(row);
      byItem.set(row.itemId, list);
    }
    const named = Array.from(byItem.values()).flatMap((list) => list.slice(0, ROADMAP_WAITING_TASKS_PER_ITEM));
    const tags = named.length ? await issueWaitService(db).tags(companyId, named.map((row) => row.id), readCondition) : [];
    const waitById = new Map(tags.map((tag) => [tag.issueId, tag.wait]));
    // Who holds each task a waiting task waits for (the blockers the viewer may read), as "Ajanların işleri" names them.
    const holders = await taskHolders(
      companyId,
      tags.flatMap((tag) => tag.wait?.blockers.map((blocker) => blocker.id) ?? []),
      readCondition,
    );
    for (const [itemId, list] of byItem) {
      result.set(itemId, {
        total: list.length,
        tasks: list.slice(0, ROADMAP_WAITING_TASKS_PER_ITEM).map((row) => {
          const wait = waitById.get(row.id) ?? null;
          const blockerHolders: Record<string, RoadmapTaskHolder> = {};
          for (const blocker of wait?.blockers ?? []) {
            const holder = holders.get(blocker.id);
            if (holder) blockerHolders[blocker.id] = holder;
          }
          return {
            id: row.id,
            identifier: row.identifier ?? null,
            title: row.title,
            assigneeAgentName: row.assigneeAgentName ?? null,
            wait,
            blockerHolders,
          };
        }),
      });
    }
    return result;
  }

  /** Fork (roadmap B4): the assignee of each task the viewer may read: an agent of the company, else a person. */
  async function taskHolders(
    companyId: string,
    issueIds: string[],
    readCondition: SQL<boolean>,
  ): Promise<Map<string, RoadmapTaskHolder>> {
    const ids = Array.from(new Set(issueIds));
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        id: issues.id,
        agentId: agents.id,
        agentName: agents.name,
        userId: issues.assigneeUserId,
        userName: authUsers.name,
      })
      .from(issues)
      .leftJoin(agents, and(eq(agents.id, issues.assigneeAgentId), eq(agents.companyId, companyId)))
      .leftJoin(authUsers, eq(authUsers.id, issues.assigneeUserId))
      .where(and(eq(issues.companyId, companyId), inArray(issues.id, ids), readCondition));
    const result = new Map<string, RoadmapTaskHolder>();
    for (const row of rows) {
      if (row.agentId) result.set(row.id, { kind: "agent", id: row.agentId, name: row.agentName ?? null });
      else if (row.userId) result.set(row.id, { kind: "user", id: row.userId, name: row.userName ?? null });
    }
    return result;
  }

  /**
   * Fork (roadmap B4): the tasks of each release the caller may read (not
   * hidden, not cancelled), the first `ROADMAP_RELEASE_TASKS_PER_ITEM` named:
   * open ones first (highest priority, then the oldest), then done ones.
   */
  async function releaseTaskLists(
    companyId: string,
    rows: RoadmapRow[],
    readCondition: SQL<boolean>,
  ): Promise<Map<string, RoadmapReleaseTasks>> {
    const releaseIds = rows.filter((row) => row.kind === "release").map((row) => row.id);
    const result = new Map<string, RoadmapReleaseTasks>();
    if (releaseIds.length === 0) return result;
    const ranked = db
      .select({
        itemId: roadmapItemIssues.roadmapItemId,
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
        assigneeAgentName: sql<string | null>`${agents.name}`.as("assignee_agent_name"),
        position: sql<number>`row_number() over (partition by ${roadmapItemIssues.roadmapItemId} order by case when ${issues.status} = 'done' then 1 else 0 end, ${PRIORITY_ORDER_SQL}, ${issues.createdAt} asc, ${issues.id} asc)`.as("position"),
        total: sql<number>`count(*) over (partition by ${roadmapItemIssues.roadmapItemId})`.as("total"),
      })
      .from(roadmapItemIssues)
      .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
      .leftJoin(agents, and(eq(agents.id, issues.assigneeAgentId), eq(agents.companyId, companyId)))
      .where(
        and(
          inArray(roadmapItemIssues.roadmapItemId, releaseIds),
          eq(roadmapItemIssues.kind, "release"),
          eq(issues.companyId, companyId),
          isNull(issues.hiddenAt),
          ne(issues.status, "cancelled"),
          readCondition,
        ),
      )
      .as("ranked");
    const listed = await db
      .select()
      .from(ranked)
      .where(lte(ranked.position, ROADMAP_RELEASE_TASKS_PER_ITEM))
      .orderBy(asc(ranked.itemId), asc(ranked.position));
    for (const row of listed) {
      const entry = result.get(row.itemId) ?? { total: Number(row.total), tasks: [] };
      entry.tasks.push({
        id: row.id,
        identifier: row.identifier ?? null,
        title: row.title,
        status: row.status,
        priority: row.priority ?? null,
        assigneeAgentName: row.assigneeAgentName ?? null,
      });
      result.set(row.itemId, entry);
    }
    return result;
  }

  /**
   * Fork (roadmap B5): open tasks of each product with no release that the
   * caller may read, highest priority first, then the oldest. Hidden tasks
   * never show; a task in any release, also an archived one, is not listed
   * (as the counts in `unassignedOpenTasks`).
   */
  /** Fork (roadmap B5): open tasks with no release that the caller may read (hidden ones never). */
  function openWithoutRelease(companyId: string, readCondition: SQL<boolean>) {
    return and(
      eq(issues.companyId, companyId),
      notInArray(issues.status, CLOSED_ISSUE_STATUSES),
      isNull(issues.hiddenAt),
      isNull(roadmapItemIssues.id),
      readCondition,
    );
  }
  const releaseLink = and(eq(roadmapItemIssues.issueId, issues.id), eq(roadmapItemIssues.kind, "release"));

  /** Fork (roadmap B5): open tasks with no release, per product, that the caller may read. */
  async function unassignedTotals(companyId: string, productIds: string[], readCondition: SQL<boolean>) {
    if (productIds.length === 0) return new Map<string, number>();
    const totals = await db
      .select({ projectId: issues.projectId, count: sql<number>`count(*)::int` })
      .from(issues)
      .leftJoin(roadmapItemIssues, releaseLink)
      .where(and(openWithoutRelease(companyId, readCondition), inArray(issues.projectId, productIds)))
      .groupBy(issues.projectId);
    return new Map(
      totals
        .filter((row): row is { projectId: string; count: number } => Boolean(row.projectId) && Number(row.count) > 0)
        .map((row) => [row.projectId, Number(row.count)]),
    );
  }

  /**
   * Fork (roadmap B5): one page of a product's open tasks with no release that
   * the caller may read: the highest priority first, then the oldest (a stable
   * order, so the pages follow each other).
   */
  async function unassignedTaskPage(
    companyId: string,
    projectId: string,
    readCondition: SQL<boolean>,
    offset = 0,
  ): Promise<RoadmapUnassignedTask[]> {
    const rows = await db
      .select({
        id: issues.id,
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
        assigneeAgentName: agents.name,
        createdAt: issues.createdAt,
      })
      .from(issues)
      .leftJoin(roadmapItemIssues, releaseLink)
      .leftJoin(agents, and(eq(agents.id, issues.assigneeAgentId), eq(agents.companyId, companyId)))
      .where(and(openWithoutRelease(companyId, readCondition), eq(issues.projectId, projectId)))
      .orderBy(PRIORITY_ORDER_SQL, asc(issues.createdAt), asc(issues.id))
      .limit(ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT)
      .offset(offset);
    return rows.map((task) => ({
      id: task.id,
      identifier: task.identifier ?? null,
      title: task.title,
      status: task.status,
      priority: task.priority ?? null,
      assigneeAgentName: task.assigneeAgentName ?? null,
      createdAt: toIso(task.createdAt)!,
    }));
  }

  /**
   * Fork (roadmap B5): open tasks of each product with no release that the
   * caller may read, highest priority first, then the oldest: the first page
   * of each product (`unassignedPage` gives the next ones). Hidden tasks never
   * show; a task in any release, also an archived one, is not listed (as the
   * counts in `unassignedOpenTasks`).
   */
  async function unassignedTasks(
    companyId: string,
    productIds: string[],
    readCondition: SQL<boolean>,
  ): Promise<RoadmapUnassignedProduct[]> {
    const totals = await unassignedTotals(companyId, productIds, readCondition);
    if (totals.size === 0) return [];
    const ids = Array.from(totals.keys());
    const [names, rooms, taskLists] = await Promise.all([
      db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(eq(projects.companyId, companyId), inArray(projects.id, ids))),
      productRooms(companyId, ids),
      Promise.all(ids.map((projectId) => unassignedTaskPage(companyId, projectId, readCondition))),
    ]);
    const nameOf = new Map(names.map((row) => [row.id, row.name]));
    return ids
      .map((projectId, index) => ({
        projectId,
        projectName: nameOf.get(projectId) ?? "",
        department: rooms.get(projectId) ?? null,
        total: totals.get(projectId) ?? 0,
        tasks: taskLists[index] ?? [],
      }))
      .sort((a, b) => a.projectName.localeCompare(b.projectName, "tr"));
  }

  /**
   * Fork (release-notes): the company's products for "tasks not in a release":
   * live, shared (not personal) projects that ship releases or that a live
   * room owns.
   */
  async function productProjectIds(companyId: string, releaseProjectIds: string[], onlyProjectId?: string): Promise<string[]> {
    const roomProducts = await db
      .selectDistinct({ id: departmentProjects.projectId })
      .from(departmentProjects)
      .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
      .where(and(eq(departmentProjects.companyId, companyId), isNull(departments.archivedAt)));
    const candidates = Array.from(new Set([...releaseProjectIds, ...roomProducts.map((row) => row.id)])).filter(
      (id) => !onlyProjectId || id === onlyProjectId,
    );
    if (candidates.length === 0) return [];
    const live = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, companyId),
          inArray(projects.id, candidates),
          isNull(projects.archivedAt),
          isNull(projects.personalOwnerUserId),
        ),
      );
    return live.map((row) => row.id);
  }

  return {
    getRow,

    async list(
      companyId: string,
      filter: { kind?: RoadmapItemKind; projectId?: string; includeArchived?: boolean } = {},
      // Fork (roadmap B3–B5): task privacy for every task read, and whether tasks are named.
      options: RoadmapListOptions = {},
    ): Promise<RoadmapResponse> {
      const conditions = [eq(roadmapItems.companyId, companyId)];
      if (filter.kind) conditions.push(eq(roadmapItems.kind, filter.kind));
      if (filter.projectId) conditions.push(eq(roadmapItems.projectId, filter.projectId));
      if (!filter.includeArchived) conditions.push(isNull(roadmapItems.archivedAt));
      const rows = await db
        .select()
        .from(roadmapItems)
        .where(and(...conditions))
        .orderBy(asc(roadmapItems.targetDate), asc(roadmapItems.sortOrder), asc(roadmapItems.createdAt));
      const items = await summarize(companyId, rows, {
        readCondition: options.readCondition,
        now: options.now,
        timeZone: options.timeZone,
      });

      // Fork (release-notes): open tasks with no release, per product. Products
      // are the projects that ship releases and the projects the company's
      // rooms own, so a product with no release yet is counted too.
      const releaseProjectIds = Array.from(
        new Set(rows.filter((row) => row.kind === "release" && row.projectId).map((row) => row.projectId as string)),
      );
      const productIds = filter.kind === "campaign" ? [] : await productProjectIds(companyId, releaseProjectIds, filter.projectId);
      let unassignedOpenTasks: RoadmapResponse["unassignedOpenTasks"] = [];
      if (productIds.length > 0) {
        const counts = await db
          .select({ projectId: issues.projectId, projectName: projects.name, count: sql<number>`count(*)::int` })
          .from(issues)
          .leftJoin(projects, eq(projects.id, issues.projectId))
          .leftJoin(roadmapItemIssues, and(eq(roadmapItemIssues.issueId, issues.id), eq(roadmapItemIssues.kind, "release")))
          .where(
            and(
              eq(issues.companyId, companyId),
              inArray(issues.projectId, productIds),
              notInArray(issues.status, CLOSED_ISSUE_STATUSES),
              isNull(issues.hiddenAt),
              isNull(roadmapItemIssues.id),
            ),
          )
          .groupBy(issues.projectId, projects.name)
          .orderBy(asc(projects.name));
        unassignedOpenTasks = counts.map((row) => ({
          projectId: row.projectId ?? null,
          projectName: row.projectName ?? null,
          count: Number(row.count),
        }));
      }
      const response: RoadmapResponse = { companyId, items, unassignedOpenTasks };
      // Fork (roadmap B4–B5): named tasks only for readers of company-wide task lists, and only
      // the tasks their privacy filter lets them read.
      if (options.nameTasks && options.readCondition) {
        const [waiting, unassigned, taskLists] = await Promise.all([
          waitingTasks(companyId, rows, options.readCondition),
          unassignedTasks(companyId, productIds, options.readCondition),
          releaseTaskLists(companyId, rows, options.readCondition),
        ]);
        for (const item of items) {
          if (item.kind !== "release") continue;
          item.waiting = waiting.get(item.id) ?? { total: 0, tasks: [] };
          item.taskList = taskLists.get(item.id) ?? { total: 0, tasks: [] };
        }
        response.unassignedTasks = unassigned;
      }
      return response;
    },

    /**
     * Fork (roadmap B5): the next open tasks of one product with no release
     * that the caller may read, from `offset` on (the list names the first
     * page). Null when the project is not one of the company's products (a
     * live, shared project that ships releases or that a live room owns).
     */
    async unassignedPage(
      companyId: string,
      projectId: string,
      options: { offset: number; readCondition: SQL<boolean> },
    ): Promise<RoadmapUnassignedPage | null> {
      const shipsReleases = await db
        .select({ id: roadmapItems.id })
        .from(roadmapItems)
        .where(
          and(
            eq(roadmapItems.companyId, companyId),
            eq(roadmapItems.projectId, projectId),
            eq(roadmapItems.kind, "release"),
            isNull(roadmapItems.archivedAt),
          ),
        )
        .limit(1);
      const products = await productProjectIds(companyId, shipsReleases.length > 0 ? [projectId] : [], projectId);
      if (!products.includes(projectId)) return null;
      const [totals, tasks] = await Promise.all([
        unassignedTotals(companyId, [projectId], options.readCondition),
        unassignedTaskPage(companyId, projectId, options.readCondition, options.offset),
      ]);
      return { companyId, projectId, total: totals.get(projectId) ?? 0, offset: options.offset, tasks };
    },

    /**
     * A release or campaign with its tasks. `readCondition` is the caller's
     * task privacy filter (`issueReadSqlCondition`): tasks they may not read
     * are left out and only counted (`hiddenIssueCount`), so the route can keep
     * their decision cards out too. Hidden tasks are left out for everyone.
     */
    async detail(
      id: string,
      options: { readCondition?: SQL<boolean> } = {},
    ): Promise<Omit<RoadmapItemDetail, "decisions"> | null> {
      const row = await getRow(id);
      if (!row) return null;
      // Fork (roadmap B3): the estimates read only the tasks the caller may read, as the task list below.
      const [summary] = await summarize(row.companyId, [row], { readCondition: options.readCondition });
      const linkedVisible = and(eq(roadmapItemIssues.roadmapItemId, id), isNull(issues.hiddenAt));
      const issueRows = await db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          priority: issues.priority,
          summary: roadmapItemIssues.summary,
          assigneeAgentName: agents.name,
          updatedAt: issues.updatedAt,
        })
        .from(roadmapItemIssues)
        .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
        .leftJoin(agents, eq(agents.id, issues.assigneeAgentId))
        .where(and(linkedVisible, options.readCondition))
        .orderBy(desc(issues.updatedAt));
      const linkedCount = options.readCondition
        ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(roadmapItemIssues)
          .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
          .where(linkedVisible)
          .then((rows) => Number(rows[0]?.count ?? 0))
        : issueRows.length;
      // Highest priority first, then open before closed.
      issueRows.sort((a, b) => {
        const ap = PRIORITY_RANK[a.priority] ?? 9;
        const bp = PRIORITY_RANK[b.priority] ?? 9;
        if (ap !== bp) return ap - bp;
        const ac = CLOSED_ISSUE_STATUSES.includes(a.status) ? 1 : 0;
        const bc = CLOSED_ISSUE_STATUSES.includes(b.status) ? 1 : 0;
        return ac - bc;
      });
      const dependsOnRow = row.dependsOnItemId ? await getRow(row.dependsOnItemId) : null;
      const dependentRows = await db
        .select({ id: roadmapItems.id, title: roadmapItems.title, kind: roadmapItems.kind, status: roadmapItems.status })
        .from(roadmapItems)
        .where(and(eq(roadmapItems.dependsOnItemId, id), isNull(roadmapItems.archivedAt)));
      return {
        ...summary!,
        hiddenIssueCount: Math.max(0, linkedCount - issueRows.length),
        issues: issueRows.map((issue) => ({
          id: issue.id,
          identifier: issue.identifier ?? null,
          title: issue.title,
          status: issue.status,
          priority: issue.priority ?? null,
          summary: issue.summary ?? null,
          assigneeAgentName: issue.assigneeAgentName ?? null,
        })),
        dependsOn: dependsOnRow
          ? {
            id: dependsOnRow.id,
            title: dependsOnRow.title,
            kind: dependsOnRow.kind as RoadmapItemKind,
            status: dependsOnRow.status as RoadmapItemStatus,
          }
          : null,
        dependents: dependentRows.map((dependent) => ({
          id: dependent.id,
          title: dependent.title,
          kind: dependent.kind as RoadmapItemKind,
          status: dependent.status as RoadmapItemStatus,
        })),
      };
    },

    async create(
      companyId: string,
      input: CreateRoadmapItem,
      actor: { userId: string | null; agentId: string | null },
    ): Promise<RoadmapRow> {
      await assertCompanyRefs(companyId, input);
      const status = (input.status ?? ROADMAP_DEFAULT_STATUS[input.kind]) as RoadmapItemStatus;
      if (!isRoadmapStatusForKind(input.kind, status)) throw unprocessable(`Unknown status "${status}" for a ${input.kind}`);
      let departmentId = input.departmentId ?? null;
      if (!departmentId && input.projectId) {
        // A release of a product belongs to that product's department.
        const owner = await db
          .select({ departmentId: departments.id })
          .from(departmentProjects)
          .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
          .where(and(eq(departmentProjects.projectId, input.projectId), isNull(departments.archivedAt)))
          .then((rows) => rows[0] ?? null);
        departmentId = owner?.departmentId ?? null;
      }
      const metadata = { ...(input.metadata ?? {}) };
      let checklist = input.checklist;
      if (input.kind === "release") {
        // Fork (release-work), 2026-11-30: the platform is stored even when the caller brings its own checklist,
        // and a release that never passes a store has no store review.
        const platform = releasePlatformFor(metadata, await projectName(input.projectId));
        metadata.platform = platform;
        assertReleaseStoreStatus(platform, status);
        checklist ??= checklistFromTemplate(RELEASE_CHECKLIST_TEMPLATES[platform]);
      } else {
        checklist ??= checklistFromTemplate(CAMPAIGN_CHECKLIST_TEMPLATE);
      }
      const completedAt =
        input.releasedOn !== undefined
          ? releasedOnTime(input.releasedOn, status)
          : ROADMAP_TERMINAL_STATUSES.includes(status)
            ? new Date()
            : null;
      const [row] = await db
        .insert(roadmapItems)
        .values({
          companyId,
          kind: input.kind,
          projectId: input.projectId ?? null,
          departmentId,
          title: input.title,
          label: input.label ?? null,
          status,
          startDate: input.startDate ?? null,
          targetDate: input.targetDate ?? null,
          completedAt,
          summary: input.summary ?? null,
          notes: input.notes ?? null,
          checklist: checklist as Array<Record<string, unknown>>,
          metadata,
          dependsOnItemId: input.dependsOnItemId ?? null,
          sortOrder: input.sortOrder ?? 0,
          createdByUserId: actor.userId,
          createdByAgentId: actor.agentId,
        })
        .returning();
      // Fork (release-work): a new release gets its label ("Securezone iOS 5.0.9").
      const issueLabelId = await releaseLabelsService(db).afterReleaseSaved(row!, {
        syncTasks: false,
        actor: currentReleaseActor() ?? releaseActorFromRefs(actor),
      });
      return { ...row!, issueLabelId };
    },

    async update(row: RoadmapRow, input: UpdateRoadmapItem): Promise<RoadmapRow> {
      await assertCompanyRefs(row.companyId, input, row.id);
      const kind = row.kind as RoadmapItemKind;
      const patch: Partial<typeof roadmapItems.$inferInsert> = { updatedAt: new Date() };
      if (input.status !== undefined) {
        if (!isRoadmapStatusForKind(kind, input.status)) throw unprocessable(`Unknown status "${input.status}" for a ${kind}`);
        if (kind === "release") {
          // Fork (release-work), 2026-11-30: no store review for a release that never passes a store.
          const merged = { ...((row.metadata as Record<string, unknown> | null) ?? {}), ...(input.metadata ?? {}) };
          assertReleaseStoreStatus(releasePlatformFor(merged, await projectName(row.projectId)), input.status);
        }
        patch.status = input.status;
        const terminal = ROADMAP_TERMINAL_STATUSES.includes(input.status);
        if (terminal && !row.completedAt) patch.completedAt = new Date();
        if (!terminal) patch.completedAt = null;
      }
      if (input.title !== undefined) patch.title = input.title;
      if (input.projectId !== undefined) patch.projectId = input.projectId;
      if (input.departmentId !== undefined) patch.departmentId = input.departmentId;
      if (input.label !== undefined) patch.label = input.label;
      if (input.startDate !== undefined) patch.startDate = input.startDate;
      if (input.targetDate !== undefined) patch.targetDate = input.targetDate;
      if (input.summary !== undefined) patch.summary = input.summary;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.checklist !== undefined) patch.checklist = input.checklist as Array<Record<string, unknown>>;
      // Fork (release-work): metadata is merged, so a patch never drops the platform the
      // release label ("Securezone iOS 5.0.9") and the store note limits read.
      if (input.metadata !== undefined) {
        patch.metadata = { ...((row.metadata as Record<string, unknown> | null) ?? {}), ...input.metadata };
      }
      if (input.dependsOnItemId !== undefined) patch.dependsOnItemId = input.dependsOnItemId;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
      if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;
      // Fork (release-work), 2026-11-30: a release day filled in by hand replaces the day the status was set.
      if (input.releasedOn !== undefined) {
        if (kind !== "release") throw unprocessable("Only a release has a release day", { code: "release_day_needs_released" });
        patch.completedAt = releasedOnTime(input.releasedOn, input.status ?? row.status);
      }
      const [updated] = await db.update(roadmapItems).set(patch).where(eq(roadmapItems.id, row.id)).returning();
      // Fork (release-work): the release label follows a renamed release and relabels its tasks.
      const issueLabelId = await releaseLabelsService(db).afterReleaseSaved(updated!, { syncTasks: true });
      return { ...updated!, issueLabelId };
    },

    /**
     * Puts a task into a release or a campaign (one of each) with a short
     * summary of what it does there, or takes it out.
     */
    async setIssueItem(
      issue: { id: string; companyId: string },
      kind: RoadmapItemKind,
      itemId: string | null,
      summary?: string | null,
      // Fork (release-work): who links the task (else the request's actor, else the system).
      actor?: ReleaseActivityActor | null,
    ) {
      if (itemId) {
        const item = await getRow(itemId);
        if (!item || item.companyId !== issue.companyId) throw notFound("Roadmap item not found");
        if (item.kind !== kind) throw unprocessable(`That item is a ${item.kind}, not a ${kind}`);
        if (item.archivedAt) throw unprocessable("That item is archived");
      }
      // Fork (release-work): a blocked task and an unfinished task it waits for never
      // meet in one release (422 release_wait_is_not_blocked), from either side.
      if (kind === "release" && itemId) {
        await issueWaitService(db).checkReleaseLink({ issueId: issue.id, companyId: issue.companyId, roadmapItemId: itemId });
      }
      let previousItemId: string | null = null; // Fork (release-work)
      await db.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(roadmapItemIssues)
          .where(and(eq(roadmapItemIssues.issueId, issue.id), eq(roadmapItemIssues.kind, kind)))
          .then((rows) => rows[0] ?? null);
        previousItemId = existing?.roadmapItemId ?? null;
        if (existing && itemId && existing.roadmapItemId === itemId) {
          if (summary !== undefined) {
            await tx.update(roadmapItemIssues).set({ summary }).where(eq(roadmapItemIssues.id, existing.id));
          }
          return;
        }
        if (existing) await tx.delete(roadmapItemIssues).where(eq(roadmapItemIssues.id, existing.id));
        if (itemId) {
          await tx.insert(roadmapItemIssues).values({
            companyId: issue.companyId,
            roadmapItemId: itemId,
            issueId: issue.id,
            kind,
            summary: summary ?? existing?.summary ?? null,
          });
        }
      });
      // Fork (release-work): link adds the release label, a move swaps it (and is
      // recorded "5.0.8 → 5.0.9"), unlink removes it; a re-link repairs a lost label.
      if (kind === "release") {
        await releaseLabelsService(db).afterIssueRelinked({
          issueId: issue.id,
          companyId: issue.companyId,
          fromItemId: previousItemId,
          toItemId: itemId,
          actor,
        });
      }
    },

    async itemsOfIssue(issueId: string) {
      return db
        .select({
          kind: roadmapItemIssues.kind,
          id: roadmapItems.id,
          title: roadmapItems.title,
          label: roadmapItems.label,
          status: roadmapItems.status,
          summary: roadmapItemIssues.summary,
        })
        .from(roadmapItemIssues)
        .innerJoin(roadmapItems, eq(roadmapItems.id, roadmapItemIssues.roadmapItemId))
        .where(eq(roadmapItemIssues.issueId, issueId));
    },
  };
}
