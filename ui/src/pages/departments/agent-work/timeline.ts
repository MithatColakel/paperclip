/**
 * Timeline geometry for "Bugünün çizelgesi" (fork). Pure functions: the axis,
 * where a bar sits on it, and the stacking that keeps one agent's bars from
 * covering each other (the lane grows downward instead).
 */
import { HOUR_MS } from "./time";

/**
 * A bar is drawn at least this wide (percent of the row), so a one-minute run
 * stays visible. A row is at least 432px wide (the timeline's 640px minimum
 * minus the agent column and margins), so this is at least 4px: never narrower
 * than a bar's 2px border, which would make the bar wider than its box.
 */
export const BAR_MIN_WIDTH = 1;
/** Drawn bars closer than this (percent) only touch: floating-point rounding, not overlap. */
const TOUCH_TOLERANCE = 1e-6;

export interface TimeSpan {
  start: number;
  end: number;
}

/** Where a bar is drawn on its row, in percent of the row. */
export interface BarBox {
  left: number;
  width: number;
}

export interface StackedBar<T> extends TimeSpan {
  item: T;
  /** Zero-based row inside the agent's lane. */
  row: number;
}

export interface StackedLane<T> {
  bars: StackedBar<T>[];
  /** Rows the lane needs; at least 1 so an empty lane still has height. */
  rowCount: number;
}

/**
 * Places each span in the first row where it does not overlap an earlier one
 * (a run may start the moment another ends), opening a new row when every row
 * is taken. Spans are placed by start time, so the result does not depend on
 * the input order.
 */
export function stackSpans<T>(items: readonly T[], spanOf: (item: T) => TimeSpan): StackedLane<T> {
  const sorted = items
    .map((item, index) => ({ item, index, ...normalizeSpan(spanOf(item)) }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);
  const rowEnds: number[] = [];
  const bars: StackedBar<T>[] = sorted.map(({ item, start, end }) => {
    let row = rowEnds.findIndex((rowEnd) => rowEnd <= start);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(end);
    } else {
      rowEnds[row] = end;
    }
    return { item, start, end, row };
  });
  return { bars, rowCount: Math.max(1, rowEnds.length) };
}

function normalizeSpan(span: TimeSpan): TimeSpan {
  const start = Number.isFinite(span.start) ? span.start : 0;
  const end = Number.isFinite(span.end) ? Math.max(start, span.end) : start;
  return { start, end };
}

/** A run's span on the timeline: a run still going reaches "now". */
export function runSpan(run: { startedAt: string; finishedAt: string | null }, now: number): TimeSpan {
  const start = Date.parse(run.startedAt);
  const finished = run.finishedAt ? Date.parse(run.finishedAt) : Number.NaN;
  return normalizeSpan({ start, end: Number.isFinite(finished) ? finished : now });
}

export interface TimelineTick {
  time: number;
  /** Percent from the left edge of the axis. */
  left: number;
}

export interface TimelineAxis {
  start: number;
  end: number;
  ticks: TimelineTick[];
}

/**
 * The axis from the full hour before the window start to the full hour after
 * now, with a tick every hour for short spans, else every 2 or 3 hours.
 * `hourStartOf` maps a time to the start of its local hour (injectable for tests).
 * Fork (agent work UX §D): `until` stretches the axis to the full hour after
 * a later time, for the planned next work right of the now line.
 */
export function buildAxis(
  windowStart: number,
  now: number,
  hourStartOf: (time: number) => number = localHourStart,
  until: number | null = null,
): TimelineAxis {
  const start = hourStartOf(windowStart);
  const fullHourAfter = (time: number) => {
    const hour = hourStartOf(time);
    return hour === time ? time : hour + HOUR_MS;
  };
  const end = Math.max(
    fullHourAfter(now),
    until !== null && Number.isFinite(until) && until > now ? fullHourAfter(until) : now,
    start + HOUR_MS,
  );
  const spanHours = Math.round((end - start) / HOUR_MS);
  const step = spanHours <= 6 ? 1 : spanHours <= 14 ? 2 : 3;
  const ticks: TimelineTick[] = [];
  for (let time = start; time <= end; time += step * HOUR_MS) {
    ticks.push({ time, left: positionOn({ start, end }, time) });
  }
  return { start, end, ticks };
}

export function localHourStart(time: number): number {
  const date = new Date(time);
  date.setMinutes(0, 0, 0);
  return date.getTime();
}

/** Percent position of a time on the axis, kept inside 0–100. */
export function positionOn(axis: Pick<TimelineAxis, "start" | "end">, time: number): number {
  const span = axis.end - axis.start;
  if (span <= 0) return 0;
  return Math.min(100, Math.max(0, ((time - axis.start) / span) * 100));
}

export type LabelSide = "inside" | "right" | "left" | "none";

export interface LabelPlacement {
  side: LabelSide;
  /** Percent of the row the label may use. */
  maxWidth: number;
}

/**
 * Where each bar of one row shows its text: inside a wide bar, else in the
 * free space after it, else in the free space before it, else only in its
 * tooltip. Each free space holds one label. The latest bars choose first, so
 * a run going now (at the right edge) keeps its label. `boxes` are the row's
 * drawn bars from left to right; they never overlap (`layoutLane`).
 * Fork (agent work UX §D): `leftAllowed(index)` false keeps a bar's label off
 * the space before it: a planned bar's label would land left of the now line
 * and read like a past run.
 */
export function labelPlacements(
  boxes: ReadonlyArray<BarBox>,
  {
    insideMin = 12,
    outsideMin = 8,
    gap = 0.5,
    leftAllowed = () => true,
  }: { insideMin?: number; outsideMin?: number; gap?: number; leftAllowed?: (index: number) => boolean } = {},
): LabelPlacement[] {
  // Space g lies between bar g - 1 and bar g: space 0 before the first bar, space n after the last.
  const spaces = Array.from({ length: boxes.length + 1 }, (_, g) => {
    const start = g > 0 ? boxes[g - 1]!.left + boxes[g - 1]!.width : 0;
    const end = g < boxes.length ? boxes[g]!.left : 100;
    return end - start - 2 * gap;
  });
  const taken = new Set<number>();
  const placements: LabelPlacement[] = new Array(boxes.length);
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const box = boxes[index]!;
    if (box.width >= insideMin) {
      placements[index] = { side: "inside", maxWidth: box.width };
    } else if (!taken.has(index + 1) && spaces[index + 1]! >= outsideMin) {
      taken.add(index + 1);
      placements[index] = { side: "right", maxWidth: spaces[index + 1]! };
    } else if (leftAllowed(index) && !taken.has(index) && spaces[index]! >= outsideMin) {
      taken.add(index);
      placements[index] = { side: "left", maxWidth: spaces[index]! };
    } else {
      placements[index] = { side: "none", maxWidth: 0 };
    }
  }
  return placements;
}

/**
 * Fork (agent work UX §D): where to scroll a timeline that is wider than its
 * box (a phone) so the now line, and the planned work right of it, are in
 * view: the now line a third into the visible lane area (the sticky agent
 * column covers the box's left edge). Null when nothing overflows. All
 * values in pixels; `axisLeft` is the axis' left edge in the scrolled content.
 */
export function nowScrollLeft(input: {
  boxWidth: number;
  contentWidth: number;
  stickyWidth: number;
  axisLeft: number;
  axisWidth: number;
  /** The now line, percent of the axis. */
  nowLeft: number;
}): number | null {
  const { boxWidth, contentWidth, stickyWidth, axisLeft, axisWidth, nowLeft } = input;
  if (![boxWidth, contentWidth, stickyWidth, axisLeft, axisWidth, nowLeft].every(Number.isFinite)) return null;
  if (boxWidth <= 0 || contentWidth <= boxWidth) return null;
  const nowX = axisLeft + (nowLeft / 100) * axisWidth;
  const visibleLane = Math.max(0, boxWidth - stickyWidth);
  const target = nowX - stickyWidth - visibleLane / 3;
  return Math.round(Math.min(contentWidth - boxWidth, Math.max(0, target)));
}

/** Left offset and width (percent) of a bar; very short runs keep a visible sliver. */
export function barBox(
  axis: Pick<TimelineAxis, "start" | "end">,
  span: TimeSpan,
  minWidth = BAR_MIN_WIDTH,
): BarBox {
  const left = positionOn(axis, span.start);
  const right = positionOn(axis, span.end);
  const width = Math.min(100, Math.max(minWidth, right - left));
  return { left: Math.max(0, Math.min(left, 100 - width)), width };
}

export interface LaneBar<T> {
  item: T;
  /** The run's real start and end. */
  span: TimeSpan;
  /** Where the bar is drawn. */
  box: BarBox;
  /** Zero-based row inside the agent's lane. */
  row: number;
}

export interface LaneLayout<T> {
  /** Ordered by where they are drawn, left to right. */
  bars: LaneBar<T>[];
  /** Rows the lane needs; at least 1 so an empty lane still has height. */
  rowCount: number;
}

/**
 * One agent's lane: each run's bar as it is drawn (at least `minWidth` wide and
 * kept inside the row), stacked by those drawn boxes rather than by time. A
 * short run is drawn wider than it lasted, so two short runs a few minutes
 * apart would otherwise share a row and cover each other. Bars that only touch
 * (one run starts as the other ends) share a row.
 */
export function layoutLane<T>(
  items: readonly T[],
  spanOf: (item: T) => TimeSpan,
  axis: Pick<TimelineAxis, "start" | "end">,
  minWidth = BAR_MIN_WIDTH,
): LaneLayout<T> {
  const drawn = items.map((item) => {
    const span = normalizeSpan(spanOf(item));
    return { item, span, box: barBox(axis, span, minWidth) };
  });
  const lane = stackSpans(drawn, ({ box }) => ({ start: box.left, end: box.left + box.width - TOUCH_TOLERANCE }));
  return {
    bars: lane.bars.map(({ item, row }) => ({ item: item.item, span: item.span, box: item.box, row })),
    rowCount: lane.rowCount,
  };
}
