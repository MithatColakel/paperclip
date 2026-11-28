import { describe, expect, it } from "vitest";
import type { RoadmapItemSummary } from "@paperclipai/shared";
import {
  barGeometry,
  buildLanes,
  dayCenterPercent,
  dayNumber,
  dayToIso,
  dependencyPairs,
  filterByRoom,
  isEstimated,
  isPlanOver,
  itemSpan,
  layoutLane,
  localDayNumber,
  planDates,
  planRoomId,
  planSpan,
  planTimelineRange,
  stackLane,
  startOfWeek,
  timelineRange,
  upcomingEvents,
} from "./roadmap-model";

const d = (iso: string) => dayNumber(iso)!;
const span = (start: string, end: string) => ({ start: d(start), end: d(end) });

function plan(overrides: Partial<RoadmapItemSummary> & { id: string }): RoadmapItemSummary {
  return {
    companyId: "company-1",
    kind: "release",
    projectId: "project-a",
    departmentId: "room-tech",
    title: `Plan ${overrides.id}`,
    label: null,
    status: "planned",
    startDate: null,
    targetDate: null,
    completedAt: null,
    summary: null,
    notes: null,
    checklist: [],
    metadata: {},
    dependsOnItemId: null,
    sortOrder: 0,
    createdByUserId: null,
    createdByAgentId: null,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    project: { id: "project-a", name: "Product A" },
    department: { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null },
    issueCounts: { total: 0, done: 0, open: 0 },
    pendingDecisions: 0,
    performance: null,
    ...overrides,
  };
}

describe("calendar days", () => {
  it("parses real dates and rejects impossible ones", () => {
    expect(dayToIso(d("2026-11-26"))).toBe("2026-11-26");
    expect(dayNumber("2026-11-26T22:30:00.000Z")).toBe(d("2026-11-26"));
    expect(dayNumber("2026-02-30")).toBeNull();
    expect(dayNumber("26.11.2026")).toBeNull();
    expect(dayNumber(null)).toBeNull();
    expect(d("2026-12-01") - d("2026-11-30")).toBe(1);
  });

  it("finds the Monday of any day's week", () => {
    expect(dayToIso(startOfWeek(d("2026-11-26")))).toBe("2026-11-23"); // Thursday
    expect(dayToIso(startOfWeek(d("2026-11-23")))).toBe("2026-11-23"); // Monday itself
    expect(dayToIso(startOfWeek(d("2026-11-29")))).toBe("2026-11-23"); // Sunday
    expect(dayToIso(startOfWeek(d("2027-01-01")))).toBe("2026-12-28"); // across the year
    expect(dayToIso(startOfWeek(d("1969-12-31")))).toBe("1969-12-29"); // before day 0
  });

  it("uses the viewer's local calendar day for today", () => {
    expect(dayToIso(localDayNumber(new Date(2026, 10, 26, 23, 59)))).toBe("2026-11-26");
    expect(dayToIso(localDayNumber(new Date(2026, 10, 27, 0, 1)))).toBe("2026-11-27");
  });

  it("turns start and target dates into a span", () => {
    expect(itemSpan("2026-11-20", "2026-11-28")).toEqual(span("2026-11-20", "2026-11-28"));
    expect(itemSpan(null, "2026-11-28")).toEqual(span("2026-11-28", "2026-11-28"));
    expect(itemSpan("2026-11-20", null)).toEqual(span("2026-11-20", "2026-11-20"));
    expect(itemSpan("2026-11-28", "2026-11-20")).toEqual(span("2026-11-20", "2026-11-28"));
    expect(itemSpan(null, null)).toBeNull();
    expect(itemSpan("soon", "")).toBeNull();
  });
});

describe("lane stacking (plans in one lane never overlap)", () => {
  const rowsOf = (entries: Array<{ id: string; start: number; end: number }>) => {
    const { rowCount, placed } = stackLane(entries);
    return { rowCount, rows: Object.fromEntries(placed.map(({ entry, row }) => [entry.id, row])) };
  };

  it("keeps plans that do not overlap in one row", () => {
    const result = rowsOf([
      { id: "a", ...span("2026-11-01", "2026-11-05") },
      { id: "b", ...span("2026-11-10", "2026-11-12") },
    ]);
    expect(result).toEqual({ rowCount: 1, rows: { a: 0, b: 0 } });
  });

  it("moves an overlapping plan to a new row", () => {
    const result = rowsOf([
      { id: "a", ...span("2026-11-01", "2026-11-10") },
      { id: "b", ...span("2026-11-05", "2026-11-12") },
    ]);
    expect(result).toEqual({ rowCount: 2, rows: { a: 0, b: 1 } });
  });

  it("counts a plan that starts on the day another ends as an overlap", () => {
    const result = rowsOf([
      { id: "a", ...span("2026-11-01", "2026-11-10") },
      { id: "b", ...span("2026-11-10", "2026-11-20") },
    ]);
    expect(result).toEqual({ rowCount: 2, rows: { a: 0, b: 1 } });
  });

  it("lets a plan follow the next day in the same row", () => {
    const result = rowsOf([
      { id: "a", ...span("2026-11-01", "2026-11-10") },
      { id: "b", ...span("2026-11-11", "2026-11-20") },
    ]);
    expect(result).toEqual({ rowCount: 1, rows: { a: 0, b: 0 } });
  });

  it("reuses the first row that has become free", () => {
    const result = rowsOf([
      { id: "a", ...span("2026-11-01", "2026-11-05") },
      { id: "b", ...span("2026-11-03", "2026-11-20") },
      { id: "c", ...span("2026-11-06", "2026-11-09") },
      { id: "d", ...span("2026-11-08", "2026-11-12") },
    ]);
    expect(result).toEqual({ rowCount: 3, rows: { a: 0, b: 1, c: 0, d: 2 } });
  });

  it("opens as many rows as plans that all overlap", () => {
    const entries = Array.from({ length: 6 }, (_, index) => ({
      id: `p${index}`,
      start: d("2026-11-01") + index,
      end: d("2026-12-01"),
    }));
    const result = rowsOf(entries);
    expect(result.rowCount).toBe(6);
    expect(Object.values(result.rows).sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("gives the same rows whatever order the plans arrive in", () => {
    const entries = [
      { id: "late", ...span("2026-11-20", "2026-11-25") },
      { id: "long", ...span("2026-11-02", "2026-11-30") },
      { id: "early", ...span("2026-11-01", "2026-11-03") },
      { id: "mid", ...span("2026-11-04", "2026-11-19") },
    ];
    const sorted = rowsOf([...entries].sort((a, b) => a.start - b.start));
    expect(rowsOf(entries)).toEqual(sorted);
    expect(sorted).toEqual({ rowCount: 2, rows: { early: 0, long: 1, mid: 0, late: 0 } });
  });

  it("sorts plans that start on the same day by their end", () => {
    const result = rowsOf([
      { id: "longer", ...span("2026-11-01", "2026-11-09") },
      { id: "shorter", ...span("2026-11-01", "2026-11-02") },
      { id: "after", ...span("2026-11-03", "2026-11-04") },
    ]);
    expect(result).toEqual({ rowCount: 2, rows: { shorter: 0, longer: 1, after: 0 } });
  });

  it("has no rows for an empty lane", () => {
    expect(stackLane([])).toEqual({ rowCount: 0, placed: [] });
  });

  it("never puts two plans that share a day in the same row", () => {
    const entries = Array.from({ length: 40 }, (_, index) => {
      const start = d("2026-11-01") + ((index * 7) % 23);
      return { id: `p${index}`, start, end: start + (index % 5) };
    });
    const { placed } = stackLane(entries);
    for (const a of placed) {
      for (const b of placed) {
        if (a === b || a.row !== b.row) continue;
        const shareDay = a.entry.start <= b.entry.end && b.entry.start <= a.entry.end;
        expect(shareDay).toBe(false);
      }
    }
  });
});

describe("visible range and positions", () => {
  const today = d("2026-11-26"); // Thursday

  it("shows about two weeks before and ten weeks after today, in whole weeks", () => {
    const range = timelineRange([], today);
    expect(dayToIso(range.start)).toBe("2026-11-09");
    expect(dayToIso(range.end)).toBe("2027-02-08");
    expect(range.days).toBe(91);
    expect(range.weeks).toHaveLength(13);
    expect(range.weeks.every((week) => startOfWeek(week) === week)).toBe(true);
  });

  it("widens to fit plans and snaps to week edges", () => {
    const range = timelineRange([span("2026-10-01", "2026-10-15"), span("2027-03-01", "2027-03-03")], today);
    expect(dayToIso(range.start)).toBe("2026-09-28");
    expect(dayToIso(range.end)).toBe("2027-03-08");
    expect(range.weeks[0]).toBe(range.start);
    expect(range.weeks[range.weeks.length - 1]).toBe(range.end - 7);
  });

  it("stops widening at the limits", () => {
    const range = timelineRange([span("2020-01-01", "2030-01-01")], today, {
      weeksBefore: 2,
      weeksAfter: 10,
      maxWeeksBefore: 4,
      maxWeeksAfter: 12,
    });
    expect(dayToIso(range.start)).toBe(dayToIso(startOfWeek(today - 28)));
    expect(dayToIso(range.end)).toBe(dayToIso(startOfWeek(today + 84) + 7));
  });

  it("is not widened by plans that lie entirely beyond the limits", () => {
    const plain = timelineRange([], today);
    // 1–14 March: more than 26 weeks before today, never drawn.
    expect(timelineRange([span("2026-03-01", "2026-03-14")], today)).toEqual(plain);
    // More than 52 weeks after today, never drawn either.
    expect(timelineRange([span("2028-01-03", "2028-02-01")], today)).toEqual(plain);
    // A plan that only reaches into the limits widens up to the limit, not to its own start.
    const reaching = timelineRange([span("2026-03-01", "2026-06-01")], today);
    expect(dayToIso(reaching.start)).toBe(dayToIso(startOfWeek(today - 26 * 7)));
    expect(reaching.end).toBe(plain.end);
  });

  it("is not widened by plans that are over", () => {
    const plain = timelineRange([], today);
    const items = [
      plan({ id: "old-release", status: "released", startDate: "2026-07-01", targetDate: "2026-07-14" }),
      plan({ id: "old-campaign", kind: "campaign", status: "finished", startDate: "2026-08-03", targetDate: "2026-08-20" }),
      plan({ id: "stopped", kind: "campaign", status: "stopped", startDate: "2026-09-01", targetDate: "2026-09-20" }),
      plan({ id: "cancelled-later", status: "cancelled", startDate: "2027-05-03", targetDate: "2027-05-20" }),
    ];
    expect(planTimelineRange(items, today)).toEqual(plain);

    // A running plan from the same weeks still widens the range so it can be seen.
    const running = planTimelineRange(
      [...items, plan({ id: "late", status: "testing", startDate: "2026-10-05", targetDate: "2026-11-30" })],
      today,
    );
    expect(dayToIso(running.start)).toBe("2026-10-05");
    expect(running.end).toBe(plain.end);
    expect(isPlanOver(items[0]!)).toBe(true);
    expect(isPlanOver({ status: "measuring" })).toBe(false);
  });

  it("places bars in percent of the range and marks clipped ends", () => {
    const range = timelineRange([], today);
    const inside = barGeometry(span("2026-11-09", "2026-11-15"), range)!;
    expect(inside.leftPct).toBeCloseTo(0);
    expect(inside.widthPct).toBeCloseTo((7 / 91) * 100);
    expect(inside.clippedStart || inside.clippedEnd).toBe(false);

    const early = barGeometry(span("2026-11-01", "2026-11-10"), range)!;
    expect(early.leftPct).toBe(0);
    expect(early.widthPct).toBeCloseTo((2 / 91) * 100);
    expect(early.clippedStart).toBe(true);

    const late = barGeometry(span("2027-02-01", "2027-03-01"), range)!;
    expect(late.leftPct + late.widthPct).toBeCloseTo(100);
    expect(late.clippedEnd).toBe(true);

    expect(barGeometry(span("2026-10-01", "2026-10-05"), range)).toBeNull();
  });

  it("puts the today line in the middle of today's column", () => {
    const range = timelineRange([], today);
    expect(dayCenterPercent(today, range)).toBeCloseTo(((today - range.start + 0.5) / 91) * 100);
    expect(dayCenterPercent(range.end, range)).toBeNull();
  });
});

describe("lanes", () => {
  const rooms = [
    { id: "room-tech", sortOrder: 1 },
    { id: "room-marketing", sortOrder: 2 },
    { id: "room-creative", sortOrder: 3 },
  ];
  const marketing = { id: "room-marketing", key: "pazarlama", name: "Pazarlama", color: null };
  const creative = { id: "room-creative", key: "kreatif", name: "Kreatif", color: null };

  const items = [
    plan({ id: "c1", kind: "campaign", projectId: null, project: null, departmentId: "room-creative", department: creative }),
    plan({ id: "r1", projectId: "project-b", project: { id: "project-b", name: "Zeta app" } }),
    plan({ id: "r2", projectId: "project-a", project: { id: "project-a", name: "Alpha app" } }),
    plan({ id: "c2", kind: "campaign", projectId: null, project: null, departmentId: "room-marketing", department: marketing }),
    plan({ id: "r3", projectId: null, project: null }),
    plan({ id: "c3", kind: "campaign", projectId: null, project: null, departmentId: null, department: null }),
    plan({ id: "r4", projectId: "project-a", project: { id: "project-a", name: "Alpha app" } }),
  ];

  it("makes one lane per product, then one per room in room order", () => {
    const lanes = buildLanes(items, rooms);
    expect(lanes.map((lane) => lane.key)).toEqual([
      "product:project-a",
      "product:project-b",
      "product:none",
      "room:room-marketing",
      "room:room-creative",
      "room:none",
    ]);
    expect(lanes[0]!.items.map((item) => item.id)).toEqual(["r2", "r4"]);
    expect(lanes[0]!.name).toBe("Alpha app");
    expect(lanes[3]!.name).toBe("Pazarlama");
    expect(lanes[5]!.name).toBeNull();
  });

  it("filters plans by room", () => {
    expect(filterByRoom(items, "room-marketing").map((item) => item.id)).toEqual(["c2"]);
    expect(filterByRoom(items, "all")).toHaveLength(items.length);
  });

  it("lays a lane out into rows and keeps undated and far-away plans aside", () => {
    const today = d("2026-11-26");
    const range = timelineRange([], today);
    const lane = buildLanes(
      [
        plan({ id: "a", startDate: "2026-11-12", targetDate: "2026-11-28" }),
        plan({ id: "b", startDate: "2026-11-25", targetDate: "2026-12-12" }),
        plan({ id: "c", startDate: "2026-12-13", targetDate: "2026-12-20" }),
        plan({ id: "undated" }),
        plan({ id: "old", startDate: "2026-01-01", targetDate: "2026-01-10" }),
      ],
      rooms,
    )[0]!;
    const layout = layoutLane(lane, range);
    expect(layout.rowCount).toBe(2);
    expect(Object.fromEntries(layout.placed.map((entry) => [entry.item.id, entry.row]))).toEqual({ a: 0, b: 1, c: 0 });
    expect(layout.undated.map((item) => item.id)).toEqual(["undated"]);
    expect(layout.outOfRange.map((item) => item.id)).toEqual(["old"]);
  });
});

describe("dates from tasks and estimates (roadmap B3)", () => {
  const schedule = (overrides: Partial<NonNullable<RoadmapItemSummary["schedule"]>> = {}) => ({
    startDate: null,
    startBasis: null,
    startEstimated: false,
    targetDate: null,
    targetBasis: null,
    targetEstimated: false,
    pace: null,
    ...overrides,
  });

  it("uses the server's schedule, and the plan's own dates when there is none", () => {
    expect(planDates(plan({ id: "old", startDate: "2026-11-12", targetDate: "2026-11-28" }))).toEqual({
      startDate: "2026-11-12",
      targetDate: "2026-11-28",
      startEstimated: false,
      targetEstimated: false,
    });
    const estimated = plan({
      id: "est",
      schedule: schedule({
        startDate: "2026-11-20",
        startBasis: "first_task_started",
        startEstimated: true,
        targetDate: "2026-12-04",
        targetBasis: "pace_release",
        targetEstimated: true,
      }),
    });
    expect(planDates(estimated)).toEqual({
      startDate: "2026-11-20",
      targetDate: "2026-12-04",
      startEstimated: true,
      targetEstimated: true,
    });
    expect(planSpan(estimated)).toEqual(span("2026-11-20", "2026-12-04"));
    expect(isEstimated(planDates(estimated))).toBe(true);
    // A missing date is never marked estimated.
    expect(planDates(plan({ id: "half", schedule: schedule({ startDate: "2026-11-20", startEstimated: true, targetEstimated: true }) })))
      .toMatchObject({ startEstimated: true, targetEstimated: false });
  });

  it("puts an undated release with an estimate on the timeline, cut at the edge, without widening the range", () => {
    const today = d("2026-11-26");
    const plain = planTimelineRange([], today);
    // An estimate a year ahead and a start from tasks months ago: the range stays the default one.
    const far = plan({
      id: "far",
      schedule: schedule({ startDate: "2026-07-01", startEstimated: true, targetDate: "2027-11-20", targetEstimated: true }),
    });
    const range = planTimelineRange([far], today);
    expect(range).toEqual(plain);
    const lane = buildLanes([far, plan({ id: "none" })])[0]!;
    const layout = layoutLane(lane, range);
    expect(layout.placed.map((entry) => entry.item.id)).toEqual(["far"]);
    expect(layout.placed[0]!.dates).toMatchObject({ startEstimated: true, targetEstimated: true });
    // Drawn across the whole range, cut at both edges.
    expect(layout.placed[0]!.geometry).toMatchObject({ leftPct: 0, widthPct: 100, clippedStart: true, clippedEnd: true });
    expect(layout.undated.map((item) => item.id)).toEqual(["none"]);
  });

  it("widens the range for a release's own dates, never for its estimated ones", () => {
    const today = d("2026-11-26");
    // Its own start is in March; its end is a guess for next November.
    const ownStart = plan({
      id: "own-start",
      schedule: schedule({ startDate: "2027-03-01", startBasis: "stored", targetDate: "2027-11-20", targetEstimated: true }),
    });
    const range = planTimelineRange([ownStart], today);
    expect(range.end).toBeGreaterThan(d("2027-03-01"));
    expect(range.end).toBeLessThan(d("2027-04-01"));
    expect(range.start).toBe(planTimelineRange([], today).start);
  });
});

describe("rooms of releases (roadmap B2)", () => {
  const ops = { id: "room-ops", key: "yonetim", name: "Yönetim", color: null };
  const tech = { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null };

  it("files a release with no room of its own under its product's room", () => {
    const roomless = plan({ id: "roomless", departmentId: null, department: tech, departmentSource: "product" });
    expect(planRoomId(roomless)).toBe("room-tech");
    expect(planRoomId(plan({ id: "none", departmentId: null, department: null }))).toBeNull();
    expect(filterByRoom([roomless], "room-tech").map((item) => item.id)).toEqual(["roomless"]);
  });

  it("orders product lanes by their room's place, then by name", () => {
    const lanes = buildLanes(
      [
        plan({ id: "a", projectId: "p-a", project: { id: "p-a", name: "Alpha" }, departmentId: tech.id, department: tech }),
        plan({ id: "z", projectId: "p-z", project: { id: "p-z", name: "Zeta" }, departmentId: ops.id, department: ops }),
        plan({ id: "loose", projectId: "p-l", project: { id: "p-l", name: "Beta" }, departmentId: null, department: null }),
      ],
      [
        { id: ops.id, sortOrder: 0 },
        { id: tech.id, sortOrder: 10 },
      ],
    );
    expect(lanes.map((lane) => lane.name)).toEqual(["Zeta", "Alpha", "Beta"]);
  });
});

describe("side cards", () => {
  const today = d("2026-11-26");

  it("lists starts and target dates of the next seven days in date order", () => {
    const events = upcomingEvents(
      [
        plan({ id: "a", title: "A", startDate: "2026-11-20", targetDate: "2026-11-28" }),
        plan({ id: "b", title: "B", startDate: "2026-11-27", targetDate: "2026-12-20" }),
        plan({ id: "c", title: "C", startDate: "2026-12-02", targetDate: "2026-12-02" }),
        plan({ id: "d", title: "D", startDate: "2026-12-03", targetDate: "2026-12-05" }),
        plan({ id: "e", title: "E", targetDate: "2026-11-26", status: "cancelled" }),
      ],
      today,
    );
    expect(events.map((event) => `${dayToIso(event.day)} ${event.kind} ${event.item.id}`)).toEqual([
      "2026-11-27 start b",
      "2026-11-28 target a",
      "2026-12-02 target c",
    ]);
  });

  it("pairs plans with what they wait for and flags late dependencies", () => {
    const pairs = dependencyPairs([
      plan({ id: "release", targetDate: "2026-11-28" }),
      plan({ id: "campaign", kind: "campaign", dependsOnItemId: "release", startDate: "2026-11-24" }),
      plan({ id: "next", dependsOnItemId: "release", startDate: "2026-12-01" }),
      plan({ id: "orphan", dependsOnItemId: "missing" }),
    ]);
    expect(pairs.map((pair) => [pair.before.id, pair.after.id, pair.conflict])).toEqual([
      ["release", "campaign", true],
      ["release", "next", false],
    ]);
  });
});
