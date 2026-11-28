/**
 * Pure roadmap timeline model (fork): calendar-day math, the visible range,
 * lane grouping and the owner's lane rule ("plans in one lane never overlap").
 * Everything here works on whole calendar days so time zones never move a bar.
 */
import { ROADMAP_TERMINAL_STATUSES, type RoadmapItemKind, type RoadmapItemSummary } from "@paperclipai/shared";

export const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` (or an ISO timestamp) → whole days since 1970-01-01; null when it is not a real date. */
export function dayNumber(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return Math.round(time / DAY_MS);
}

/** Day number → `YYYY-MM-DD`. */
export function dayToIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The viewer's local calendar day of `date`, as a day number. */
export function localDayNumber(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

/** Monday on or before `day` (1970-01-01 was a Thursday). */
export function startOfWeek(day: number): number {
  const mondayIndex = (((day + 3) % 7) + 7) % 7;
  return day - mondayIndex;
}

/** An inclusive run of calendar days. */
export interface DaySpan {
  start: number;
  end: number;
}

/**
 * The days a plan covers. A plan with only one of its dates is a one-day plan
 * on that date; a plan with neither has no span (it goes to the undated list).
 */
export function itemSpan(startDate: string | null | undefined, targetDate: string | null | undefined): DaySpan | null {
  const start = dayNumber(startDate);
  const target = dayNumber(targetDate);
  if (start === null && target === null) return null;
  const from = start ?? target!;
  const to = target ?? start!;
  return from <= to ? { start: from, end: to } : { start: to, end: from };
}

export interface StackedEntry<T> {
  entry: T;
  /** 0-based row inside the lane. */
  row: number;
}

/**
 * The owner's lane rule. Plans are sorted by start (then end); each goes into
 * the first row whose last plan ended strictly before it starts, otherwise a
 * new row opens below. A plan ending on the day another starts counts as an
 * overlap, so two plans in one row never share a day.
 */
export function stackLane<T extends DaySpan>(entries: readonly T[]): { rowCount: number; placed: StackedEntry<T>[] } {
  const sorted = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.start - b.entry.start || a.entry.end - b.entry.end || a.index - b.index);
  const rowEnds: number[] = [];
  const placed = sorted.map(({ entry }) => {
    let row = rowEnds.findIndex((end) => end < entry.start);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(entry.end);
    } else {
      rowEnds[row] = entry.end;
    }
    return { entry, row };
  });
  return { rowCount: rowEnds.length, placed };
}

export interface TimelineRangeOptions {
  /** Default weeks shown before today. */
  weeksBefore: number;
  /** Default weeks shown after today. */
  weeksAfter: number;
  /** The range grows to fit plans, but never past these limits; plans beyond them are clipped. */
  maxWeeksBefore: number;
  maxWeeksAfter: number;
}

export const DEFAULT_RANGE_OPTIONS: TimelineRangeOptions = {
  weeksBefore: 2,
  weeksAfter: 10,
  maxWeeksBefore: 26,
  maxWeeksAfter: 52,
};

export interface TimelineRange {
  /** First visible day (a Monday). */
  start: number;
  /** First day after the range (a Monday). */
  end: number;
  days: number;
  today: number;
  /** The Monday of every visible week. */
  weeks: number[];
}

/**
 * About two weeks before today to about ten weeks after, snapped to whole
 * weeks, then widened to fit the given plans within the limits. A plan that
 * lies entirely beyond a limit is never drawn, so it never widens the range.
 */
export function timelineRange(
  spans: readonly DaySpan[],
  today: number,
  options: TimelineRangeOptions = DEFAULT_RANGE_OPTIONS,
): TimelineRange {
  const floor = startOfWeek(today - options.maxWeeksBefore * 7);
  const ceiling = startOfWeek(today + options.maxWeeksAfter * 7) + 7;
  let start = startOfWeek(today - options.weeksBefore * 7);
  let end = startOfWeek(today + options.weeksAfter * 7) + 7;
  for (const span of spans) {
    if (span.end < floor || span.start >= ceiling) continue;
    start = Math.min(start, Math.max(floor, startOfWeek(span.start)));
    end = Math.max(end, Math.min(ceiling, startOfWeek(span.end) + 7));
  }
  const weeks: number[] = [];
  for (let day = start; day < end; day += 7) weeks.push(day);
  return { start, end, days: end - start, today, weeks };
}

/** Released, finished, stopped and cancelled plans are over. */
export function isPlanOver(item: Pick<RoadmapItemSummary, "status">): boolean {
  return ROADMAP_TERMINAL_STATUSES.includes(item.status);
}

// ---------------------------------------------------------------------------
// Fork (roadmap B2–B3): the dates and the room a plan is shown with
// ---------------------------------------------------------------------------

/** The dates a plan is drawn with, and which of them are estimates ("tahmini"). */
export interface PlanDates {
  startDate: string | null;
  targetDate: string | null;
  startEstimated: boolean;
  targetEstimated: boolean;
}

/**
 * B3: the server's schedule (a release's own dates, else dates from its
 * tasks, estimates marked); the plan's own dates when the payload has none.
 */
export function planDates(item: Pick<RoadmapItemSummary, "startDate" | "targetDate" | "schedule">): PlanDates {
  const schedule = item.schedule;
  if (!schedule) {
    return { startDate: item.startDate, targetDate: item.targetDate, startEstimated: false, targetEstimated: false };
  }
  return {
    startDate: schedule.startDate,
    targetDate: schedule.targetDate,
    startEstimated: Boolean(schedule.startDate && schedule.startEstimated),
    targetEstimated: Boolean(schedule.targetDate && schedule.targetEstimated),
  };
}

/** The days a plan covers on the timeline (`itemSpan` of `planDates`). */
export function planSpan(item: Pick<RoadmapItemSummary, "startDate" | "targetDate" | "schedule">): DaySpan | null {
  const dates = planDates(item);
  return itemSpan(dates.startDate, dates.targetDate);
}

/** True when any date the plan is drawn with is an estimate. */
export function isEstimated(dates: PlanDates): boolean {
  return dates.startEstimated || dates.targetEstimated;
}

/** B2: the plan's room: its own, else (a release with none) its product's room as the server gives it. */
export function planRoomId(item: { departmentId: string | null; department?: { id: string } | null }): string | null {
  return item.department?.id ?? item.departmentId ?? null;
}

/**
 * The visible range for a set of plans. Only plans that are still running
 * widen it: plans that are over are history and never pull the timeline into
 * the past (or toward a cancelled date). They still show where they overlap
 * the range, cut at its edge, and are listed in the list view.
 *
 * Roadmap B3: only a plan's own dates widen it. An estimated date (a start
 * from old tasks, an end up to a year ahead) never does, so one guess cannot
 * squeeze every other bar; an estimated bar is cut at the range's edge.
 */
export function planTimelineRange(
  items: readonly RoadmapItemSummary[],
  today: number,
  options: TimelineRangeOptions = DEFAULT_RANGE_OPTIONS,
): TimelineRange {
  const spans: DaySpan[] = [];
  for (const item of items) {
    if (isPlanOver(item)) continue;
    const dates = planDates(item);
    const span = itemSpan(dates.startEstimated ? null : dates.startDate, dates.targetEstimated ? null : dates.targetDate);
    if (span) spans.push(span);
  }
  return timelineRange(spans, today, options);
}

export interface BarGeometry {
  leftPct: number;
  widthPct: number;
  /** The plan starts before the visible range. */
  clippedStart: boolean;
  /** The plan ends after the visible range. */
  clippedEnd: boolean;
}

/** Where a plan sits in the range, in percent of the track; null when it is entirely outside. */
export function barGeometry(span: DaySpan, range: TimelineRange): BarGeometry | null {
  const from = Math.max(span.start, range.start);
  const to = Math.min(span.end + 1, range.end);
  if (to <= from) return null;
  return {
    leftPct: ((from - range.start) / range.days) * 100,
    widthPct: ((to - from) / range.days) * 100,
    clippedStart: span.start < range.start,
    clippedEnd: span.end + 1 > range.end,
  };
}

/** The middle of today's column, in percent of the track; null when today is outside the range. */
export function dayCenterPercent(day: number, range: TimelineRange): number | null {
  if (day < range.start || day >= range.end) return null;
  return ((day - range.start + 0.5) / range.days) * 100;
}

/** The left edge of a day, in percent of the track. */
export function dayStartPercent(day: number, range: TimelineRange): number {
  return ((day - range.start) / range.days) * 100;
}

// ---------------------------------------------------------------------------
// Lanes
// ---------------------------------------------------------------------------

export type LaneKind = "product" | "room";

export interface RoadmapLane {
  key: string;
  /** `product`: the releases of one product. `room`: the campaigns of one room. */
  kind: LaneKind;
  /** Product or room name; null when the plans have no product (or no room). */
  name: string | null;
  projectId: string | null;
  /** The lane's room: the room of its plans (a product's releases belong to the product's room). */
  department: RoadmapItemSummary["department"];
  items: RoadmapItemSummary[];
}

function laneKindFor(kind: RoadmapItemKind): LaneKind {
  return kind === "release" ? "product" : "room";
}

/**
 * One lane per product for releases, then one lane per room for campaigns.
 * Products follow their room in the company's room order (roadmap B2), then
 * their name; campaign rooms follow the room order. Plans without a product
 * or room get their own lane at the end of their group.
 */
export function buildLanes(
  items: readonly RoadmapItemSummary[],
  roomOrder: ReadonlyArray<{ id: string; sortOrder?: number | null }> = [],
  collator: Intl.Collator = new Intl.Collator("tr"),
): RoadmapLane[] {
  const lanes = new Map<string, RoadmapLane>();
  for (const item of items) {
    const kind = laneKindFor(item.kind);
    const key =
      kind === "product" ? `product:${item.projectId ?? "none"}` : `room:${item.departmentId ?? "none"}`;
    let lane = lanes.get(key);
    if (!lane) {
      lane = {
        key,
        kind,
        name: kind === "product" ? item.project?.name ?? null : item.department?.name ?? null,
        projectId: kind === "product" ? item.projectId : null,
        department: item.department,
        items: [],
      };
      lanes.set(key, lane);
    }
    if (!lane.department && item.department) lane.department = item.department;
    if (!lane.name && kind === "product" && item.project?.name) lane.name = item.project.name;
    lane.items.push(item);
  }
  const roomRank = new Map(roomOrder.map((room, index) => [room.id, (room.sortOrder ?? 0) * 10_000 + index]));
  const rank = (lane: RoadmapLane) => {
    const id = lane.department?.id ?? null;
    if (!id) return Number.MAX_SAFE_INTEGER;
    return roomRank.get(id) ?? Number.MAX_SAFE_INTEGER - 1;
  };
  const noProduct = (lane: RoadmapLane) => (lane.projectId ? 0 : 1);
  return Array.from(lanes.values()).sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "product" ? -1 : 1;
    if (a.kind === "product") {
      return noProduct(a) - noProduct(b) || rank(a) - rank(b) || collator.compare(a.name ?? "", b.name ?? "");
    }
    return rank(a) - rank(b) || collator.compare(a.name ?? "", b.name ?? "");
  });
}

/** Plans of one room (`all` keeps every plan); a release with no room of its own goes with its product's room. */
export function filterByRoom<T extends { departmentId: string | null; department?: { id: string } | null }>(
  items: readonly T[],
  roomId: string,
): T[] {
  if (roomId === "all") return [...items];
  return items.filter((item) => planRoomId(item) === roomId);
}

export interface PlacedPlan {
  item: RoadmapItemSummary;
  span: DaySpan;
  row: number;
  geometry: BarGeometry;
  /** B3: which of the drawn dates are estimates. */
  dates: PlanDates;
}

export interface LaneLayout {
  lane: RoadmapLane;
  rowCount: number;
  placed: PlacedPlan[];
  /** Plans with dates that fall completely outside the visible range. */
  outOfRange: RoadmapItemSummary[];
  /** Plans with neither a start nor a target date, not even one from their tasks. */
  undated: RoadmapItemSummary[];
}

/** Places the dated plans of a lane into rows for the visible range (estimated dates included, B3). */
export function layoutLane(lane: RoadmapLane, range: TimelineRange): LaneLayout {
  const visible: Array<DaySpan & { item: RoadmapItemSummary; geometry: BarGeometry; dates: PlanDates }> = [];
  const outOfRange: RoadmapItemSummary[] = [];
  const undated: RoadmapItemSummary[] = [];
  for (const item of lane.items) {
    const dates = planDates(item);
    const span = itemSpan(dates.startDate, dates.targetDate);
    if (!span) {
      undated.push(item);
      continue;
    }
    const geometry = barGeometry(span, range);
    if (!geometry) {
      outOfRange.push(item);
      continue;
    }
    visible.push({ ...span, item, geometry, dates });
  }
  const { rowCount, placed } = stackLane(visible);
  return {
    lane,
    rowCount,
    placed: placed.map(({ entry, row }) => ({
      item: entry.item,
      span: { start: entry.start, end: entry.end },
      row,
      geometry: entry.geometry,
      dates: entry.dates,
    })),
    outOfRange,
    undated,
  };
}

// ---------------------------------------------------------------------------
// Side cards
// ---------------------------------------------------------------------------

export interface UpcomingEvent {
  day: number;
  kind: "start" | "target";
  item: RoadmapItemSummary;
}

/** Plans that start or reach their target date in the next `days` days (today included). */
export function upcomingEvents(
  items: readonly RoadmapItemSummary[],
  today: number,
  days = 7,
): UpcomingEvent[] {
  const last = today + days - 1;
  const events: UpcomingEvent[] = [];
  for (const item of items) {
    if (item.status === "cancelled") continue;
    const start = dayNumber(item.startDate);
    const target = dayNumber(item.targetDate);
    if (start !== null && start >= today && start <= last && start !== target) {
      events.push({ day: start, kind: "start", item });
    }
    if (target !== null && target >= today && target <= last) {
      events.push({ day: target, kind: "target", item });
    }
  }
  return events.sort(
    (a, b) => a.day - b.day || (a.kind === b.kind ? 0 : a.kind === "start" ? -1 : 1) || a.item.title.localeCompare(b.item.title),
  );
}

export interface DependencyPair {
  /** The plan that must come first. */
  before: RoadmapItemSummary;
  /** The plan that waits for it. */
  after: RoadmapItemSummary;
  /** The first plan's target date is later than the waiting plan's start. */
  conflict: boolean;
}

/** "B waits for A" pairs among the listed plans. */
export function dependencyPairs(items: readonly RoadmapItemSummary[]): DependencyPair[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const pairs: DependencyPair[] = [];
  for (const item of items) {
    if (!item.dependsOnItemId) continue;
    const before = byId.get(item.dependsOnItemId);
    if (!before) continue;
    const beforeEnd = dayNumber(before.targetDate) ?? dayNumber(before.startDate);
    const afterStart = dayNumber(item.startDate) ?? dayNumber(item.targetDate);
    pairs.push({
      before,
      after: item,
      conflict: beforeEnd !== null && afterStart !== null && beforeEnd > afterStart,
    });
  }
  return pairs;
}
