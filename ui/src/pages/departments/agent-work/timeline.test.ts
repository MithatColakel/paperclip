import { describe, expect, it } from "vitest";
import { HOUR_MS, MINUTE_MS } from "./time";
import {
  BAR_MIN_WIDTH,
  barBox,
  buildAxis,
  labelPlacements,
  layoutLane,
  nowScrollLeft,
  positionOn,
  runSpan,
  stackSpans,
  type BarBox,
} from "./timeline";

const at = (hours: number, minutes = 0) => Date.UTC(2026, 10, 26, hours, minutes);
const span = (start: number, end: number) => ({ id: `${start}-${end}`, start, end });
const rowsOf = (lane: ReturnType<typeof stackSpans<ReturnType<typeof span>>>) =>
  Object.fromEntries(lane.bars.map((bar) => [bar.item.id, bar.row]));

describe("stackSpans", () => {
  it("puts an agent's overlapping runs on separate rows so the lane grows downward", () => {
    const first = span(at(8, 55), at(9, 40));
    const second = span(at(9, 25), at(9, 40));
    const lane = stackSpans([first, second], (item) => item);
    expect(lane.rowCount).toBe(2);
    expect(rowsOf(lane)).toEqual({ [first.id]: 0, [second.id]: 1 });
  });

  it("keeps runs that follow each other on one row, even when one starts as the other ends", () => {
    const lane = stackSpans([span(at(7), at(8)), span(at(8), at(9)), span(at(9, 30), at(10))], (item) => item);
    expect(lane.rowCount).toBe(1);
    expect(lane.bars.every((bar) => bar.row === 0)).toBe(true);
  });

  it("reuses the first row that is free again", () => {
    const a = span(at(1), at(3));
    const b = span(at(2), at(5));
    const c = span(at(3), at(4));
    const d = span(at(3, 30), at(6));
    const lane = stackSpans([a, b, c, d], (item) => item);
    expect(rowsOf(lane)).toEqual({ [a.id]: 0, [b.id]: 1, [c.id]: 0, [d.id]: 2 });
    expect(lane.rowCount).toBe(3);
  });

  it("does not depend on the input order", () => {
    const items = [span(at(9, 25), at(9, 40)), span(at(7), at(9, 40)), span(at(9, 20), at(9, 40))];
    const forward = stackSpans(items, (item) => item);
    const backward = stackSpans([...items].reverse(), (item) => item);
    expect(rowsOf(forward)).toEqual(rowsOf(backward));
    expect(forward.bars.map((bar) => bar.item.id)).toEqual([items[1]!.id, items[2]!.id, items[0]!.id]);
    expect(forward.rowCount).toBe(3);
  });

  it("gives an empty lane one row and repairs a span that ends before it starts", () => {
    expect(stackSpans([], () => ({ start: 0, end: 0 }))).toEqual({ bars: [], rowCount: 1 });
    const lane = stackSpans([{ id: "x", start: at(5), end: at(4) }], (item) => item);
    expect(lane.bars[0]).toMatchObject({ start: at(5), end: at(5), row: 0 });
  });
});

describe("runSpan", () => {
  it("runs a bar still going up to now", () => {
    const now = at(9, 40);
    expect(runSpan({ startedAt: new Date(at(9, 5)).toISOString(), finishedAt: null }, now)).toEqual({ start: at(9, 5), end: now });
    expect(
      runSpan({ startedAt: new Date(at(7)).toISOString(), finishedAt: new Date(at(8)).toISOString() }, now),
    ).toEqual({ start: at(7), end: at(8) });
  });
});

describe("timeline axis", () => {
  const utcHour = (time: number) => Math.floor(time / HOUR_MS) * HOUR_MS;

  it("runs from the full hour before the window to the full hour after now", () => {
    const now = at(14, 24);
    const axis = buildAxis(now - 12 * HOUR_MS, now, utcHour);
    expect(axis.start).toBe(at(2));
    expect(axis.end).toBe(at(15));
    // Thirteen hours: a tick every two hours.
    expect(axis.ticks.map((tick) => tick.time)).toEqual([2, 4, 6, 8, 10, 12, 14].map((hour) => at(hour)));
    expect(axis.ticks[0]!.left).toBe(0);
  });

  // Fork (agent work UX §D): the planned next work stretches the axis past now.
  it("stretches to the full hour after the planned work, and never shrinks below now", () => {
    const now = at(14, 24);
    expect(buildAxis(now - 12 * HOUR_MS, now, utcHour, at(17, 10)).end).toBe(at(18));
    expect(buildAxis(now - 12 * HOUR_MS, now, utcHour, at(17)).end).toBe(at(17));
    // Planned work that ends before the next full hour, or no plan at all, keeps the usual end.
    expect(buildAxis(now - 12 * HOUR_MS, now, utcHour, at(14, 40)).end).toBe(at(15));
    expect(buildAxis(now - 12 * HOUR_MS, now, utcHour, null).end).toBe(at(15));
    // Sixteen hours: a tick every three hours.
    const long = buildAxis(now - 12 * HOUR_MS, now, utcHour, at(17, 10));
    expect(long.ticks.map((tick) => tick.time)).toEqual([2, 5, 8, 11, 14, 17].map((hour) => at(hour)));
  });

  it("ticks every hour on a short span and ends at now when now is a full hour", () => {
    const axis = buildAxis(at(6), at(10), utcHour);
    expect(axis.end).toBe(at(10));
    expect(axis.ticks.map((tick) => tick.left)).toEqual([0, 25, 50, 75, 100]);
  });

  it("places times as percentages inside the axis", () => {
    const axis = { start: at(6), end: at(12) };
    expect(positionOn(axis, at(9))).toBe(50);
    expect(positionOn(axis, at(3))).toBe(0);
    expect(positionOn(axis, at(13))).toBe(100);
  });

  it("keeps very short runs visible and inside the right edge", () => {
    const axis = { start: at(6), end: at(12) };
    const hourBar = barBox(axis, { start: at(7), end: at(8) });
    expect(hourBar.left).toBeCloseTo(100 / 6, 6);
    expect(hourBar.width).toBeCloseTo(100 / 6, 6);
    expect(barBox(axis, { start: at(9), end: at(9) + MINUTE_MS / 2 })).toEqual({ left: 50, width: BAR_MIN_WIDTH });
    expect(barBox(axis, { start: at(12), end: at(12) })).toEqual({ left: 100 - BAR_MIN_WIDTH, width: BAR_MIN_WIDTH });
    // A run that started before the axis is clipped at the left edge.
    const clipped = barBox(axis, { start: at(4), end: at(7) });
    expect(clipped.left).toBe(0);
    expect(clipped.width).toBeCloseTo(100 / 6, 6);
  });
});

describe("layoutLane", () => {
  // The page's usual axis: thirteen hours.
  const axis = { start: at(2), end: at(15) };
  const run = (id: string, start: number, end: number) => ({ id, start, end });
  const layout = (runs: Array<ReturnType<typeof run>>) => layoutLane(runs, (item) => item, axis);
  const rowOf = (lane: ReturnType<typeof layout>) => Object.fromEntries(lane.bars.map((bar) => [bar.item.id, bar.row]));
  const right = (box: BarBox) => box.left + box.width;

  /** No two bars of one row cover each other, as drawn. */
  function expectNoCover(lane: ReturnType<typeof layout>) {
    for (let row = 0; row < lane.rowCount; row += 1) {
      const boxes = lane.bars.filter((bar) => bar.row === row).map((bar) => bar.box);
      for (let index = 1; index < boxes.length; index += 1) {
        expect(right(boxes[index - 1]!)).toBeLessThanOrEqual(boxes[index]!.left + 1e-6);
      }
    }
  }

  it("puts two one-minute runs four minutes apart on separate rows: their bars are drawn wider than they ran", () => {
    const first = run("first", at(9), at(9, 1));
    const second = run("second", at(9, 4), at(9, 5));
    // Real times do not overlap, so stacking by time alone would leave both on one row.
    expect(stackSpans([first, second], (item) => item).rowCount).toBe(1);
    const lane = layout([first, second]);
    expect(rowOf(lane)).toEqual({ first: 0, second: 1 });
    expect(lane.rowCount).toBe(2);
    expect(lane.bars[0]!.box.width).toBe(BAR_MIN_WIDTH);
    // The real span is kept for the label and the colour.
    expect(lane.bars[0]!.span).toEqual({ start: at(9), end: at(9, 1) });
    expectNoCover(lane);
  });

  it("keeps a burst of short runs from covering each other, and reuses rows once the bars clear", () => {
    const burst = [0, 4, 8, 12, 30].map((minute, index) => run(`r${index}`, at(10, minute), at(10, minute + 1)));
    const lane = layout(burst);
    // One percent of thirteen hours is 7.8 minutes: each run clears the run two before it.
    expect(rowOf(lane)).toEqual({ r0: 0, r1: 1, r2: 0, r3: 1, r4: 0 });
    expectNoCover(lane);
  });

  it("keeps short runs on one row when their bars do not meet", () => {
    const lane = layout([run("a", at(9), at(9, 1)), run("b", at(9, 10), at(9, 11)), run("c", at(9, 20), at(9, 21))]);
    expect(lane.rowCount).toBe(1);
    expectNoCover(lane);
  });

  it("keeps back-to-back runs on one row: their bars only touch", () => {
    const lane = layout([run("a", at(7), at(8)), run("b", at(8), at(9)), run("c", at(9), at(11))]);
    expect(lane.rowCount).toBe(1);
    expectNoCover(lane);
  });

  it("separates short runs pushed together at the right edge", () => {
    // Both bars are kept inside the row, so they are drawn at the same place.
    const lane = layout([run("a", at(14, 58), at(14, 59)), run("b", at(14, 59), at(15))]);
    expect(lane.bars.map((bar) => bar.box.left)).toEqual([100 - BAR_MIN_WIDTH, 100 - BAR_MIN_WIDTH]);
    expect(lane.rowCount).toBe(2);
  });

  it("never lets bars of one row, or the labels beside them, cover each other", () => {
    // A fixed pseudo-random day of runs: many short ones, some long, some overlapping.
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const runs = Array.from({ length: 120 }, (_, index) => {
      const start = axis.start + random() * (axis.end - axis.start);
      const length = random() < 0.7 ? random() * 5 * MINUTE_MS : random() * 3 * HOUR_MS;
      return run(`r${index}`, start, Math.min(axis.end, start + length));
    });
    const lane = layout(runs);
    expectNoCover(lane);
    for (let row = 0; row < lane.rowCount; row += 1) {
      const boxes = lane.bars.filter((bar) => bar.row === row).map((bar) => bar.box);
      labelPlacements(boxes, { gap: 0.5 }).forEach((placement, index) => {
        const box = boxes[index]!;
        if (placement.side === "right") {
          const next = boxes[index + 1];
          expect(right(box) + 0.5 + placement.maxWidth).toBeLessThanOrEqual((next ? next.left : 100) + 1e-6);
        }
        if (placement.side === "left") {
          const previous = boxes[index - 1];
          expect(box.left - 0.5 - placement.maxWidth).toBeGreaterThanOrEqual((previous ? right(previous) : 0) - 1e-6);
        }
      });
    }
  });
});

describe("labelPlacements", () => {
  const sides = (boxes: Array<{ left: number; width: number }>) => labelPlacements(boxes).map((placement) => placement.side);

  it("writes inside a wide bar, else beside it where the row is free", () => {
    expect(sides([{ left: 10, width: 20 }])).toEqual(["inside"]);
    const [beside] = labelPlacements([{ left: 10, width: 2 }, { left: 50, width: 2 }]);
    expect(beside).toEqual({ side: "right", maxWidth: 50 - 12 - 1 });
  });

  it("puts the label of a run going now (at the right edge) before it", () => {
    const placements = labelPlacements([{ left: 95, width: 5 }]);
    expect(placements[0]).toEqual({ side: "left", maxWidth: 95 - 1 });
  });

  it("gives each free space to one label, latest bar first, and shows none without room", () => {
    // The run at the edge takes the space before it; the earlier bar uses the space before itself.
    expect(sides([{ left: 40, width: 2 }, { left: 97, width: 3 }])).toEqual(["left", "left"]);
    expect(sides([{ left: 3, width: 2 }, { left: 97, width: 3 }])).toEqual(["none", "left"]);
    expect(sides([{ left: 0, width: 3 }, { left: 3.5, width: 3 }, { left: 7, width: 3 }])).toEqual(["none", "none", "right"]);
  });

  // Fork (agent work UX §D): a planned bar's label never lands left of it, in the past.
  it("keeps a label off the space before its bar when the bar may not use it", () => {
    const boxes = [{ left: 40, width: 2 }, { left: 97, width: 3 }];
    expect(labelPlacements(boxes, { leftAllowed: (index) => index !== 1 }).map((placement) => placement.side)).toEqual([
      "right",
      "none",
    ]);
    // Space after the bar is still used.
    expect(labelPlacements([{ left: 60, width: 2 }], { leftAllowed: () => false })[0]).toEqual({ side: "right", maxWidth: 100 - 62 - 1 });
  });
});

describe("nowScrollLeft", () => {
  const phone = { boxWidth: 343, contentWidth: 640, stickyWidth: 112, axisLeft: 128, axisWidth: 496 };

  it("opens a wide timeline with the now line a third into the visible lanes", () => {
    // Now at 60 % of the axis: 128 + 297.6 = 425.6 px into the content; the lanes show 231 px right of the column.
    expect(nowScrollLeft({ ...phone, nowLeft: 60 })).toBe(Math.round(425.6 - 112 - 231 / 3));
    // Near the start nothing needs scrolling; near the end it stops at the right edge.
    expect(nowScrollLeft({ ...phone, nowLeft: 5 })).toBe(0);
    expect(nowScrollLeft({ ...phone, nowLeft: 100 })).toBe(640 - 343);
  });

  it("leaves a timeline that fits its box alone", () => {
    expect(nowScrollLeft({ ...phone, boxWidth: 1100, contentWidth: 1100, nowLeft: 60 })).toBeNull();
    expect(nowScrollLeft({ ...phone, boxWidth: 0, contentWidth: 0, nowLeft: 60 })).toBeNull();
    expect(nowScrollLeft({ ...phone, nowLeft: Number.NaN })).toBeNull();
  });
});
