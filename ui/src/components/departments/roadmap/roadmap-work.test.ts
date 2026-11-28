import { describe, expect, it } from "vitest";
import type { IssueWaitSummary, RoadmapItemSummary, RoadmapUnassignedProduct, RoadmapUnassignedTask } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { estimateNoteKey, formatPace } from "./roadmap-format";
import {
  countByRoom,
  defaultLinkTarget,
  isEarlyRelease,
  linkTargets,
  mergeTaskPages,
  orderReleaseRows,
  releaseLinkRefusal,
  releaseName,
  releaseTaskCounts,
  taskStatusText,
  unassignedGroups,
  waitingTaskText,
} from "./roadmap-work";

const tech = { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null };
const ops = { id: "room-ops", key: "yonetim", name: "Yönetim", color: null };

function plan(overrides: Partial<RoadmapItemSummary> & { id: string }): RoadmapItemSummary {
  return {
    companyId: "company-1",
    kind: "release",
    projectId: "project-a",
    departmentId: tech.id,
    title: `Product A ${overrides.label ?? overrides.id}`,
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
    department: tech,
    issueCounts: { total: 0, done: 0, open: 0 },
    pendingDecisions: 0,
    performance: null,
    ...overrides,
  };
}

const estimatedEnd = (targetDate: string) => ({
  startDate: null,
  startBasis: null,
  startEstimated: false,
  targetDate,
  targetBasis: "pace_release" as const,
  targetEstimated: true,
  pace: { tasksPerDay: 1, windowDays: 14, openTasks: 3 },
});

describe("release rows (roadmap B4)", () => {
  it("lists running releases by their end (estimated ends count), then released newest first, then cancelled", () => {
    const rows = orderReleaseRows([
      plan({ id: "cancelled", label: "1.0", status: "cancelled" }),
      plan({ id: "old", label: "1.1", status: "released", completedAt: "2026-10-01T10:00:00.000Z" }),
      plan({ id: "undated", label: "3.0", status: "planned" }),
      plan({ id: "late", label: "2.2", status: "testing", targetDate: "2026-12-20" }),
      plan({ id: "soon", label: "2.1", status: "in_progress", schedule: estimatedEnd("2026-12-01") }),
      plan({ id: "new", label: "1.2", status: "released", completedAt: "2026-11-27T17:00:00.000Z" }),
      plan({ id: "campaign", kind: "campaign", title: "Sale", status: "live" }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["soon", "late", "undated", "new", "old", "cancelled"]);
  });

  it("orders undated releases by version (9.9 before 9.10)", () => {
    const rows = orderReleaseRows([
      plan({ id: "b", label: "9.10", displayLabel: "Product A 9.10" }),
      plan({ id: "a", label: "9.9", displayLabel: "Product A 9.9" }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("counts done and open tasks of all, and waiting only when the list names them", () => {
    expect(releaseTaskCounts(plan({ id: "a", issueCounts: { total: 25, done: 22, open: 3 } }))).toEqual({
      total: 25,
      done: 22,
      open: 3,
      waiting: null,
    });
    expect(
      releaseTaskCounts(plan({ id: "b", issueCounts: { total: 25, done: 22, open: 3 }, waiting: { total: 2, tasks: [] } })).waiting,
    ).toBe(2);
  });

  it("names a release by its one name", () => {
    expect(releaseName(plan({ id: "a", displayLabel: "Product A iOS 2.1", title: "2.1" }))).toBe("Product A iOS 2.1");
    expect(releaseName(plan({ id: "b", displayLabel: undefined, title: "Product A 2.1" }))).toBe("Product A 2.1");
  });
});

describe("rooms in the filter (roadmap B2)", () => {
  it("counts a release with no room of its own under its product's room", () => {
    const items = [
      plan({ id: "own", departmentId: tech.id }),
      plan({ id: "borrowed", departmentId: null, department: tech, departmentSource: "product" }),
      plan({ id: "none", departmentId: null, department: null }),
    ];
    expect(countByRoom(items, null)).toBe(3);
    expect(countByRoom(items, tech.id)).toBe(2);
    expect(countByRoom(items, ops.id)).toBe(0);
  });
});

describe("where a task with no release can go (roadmap B5)", () => {
  it("offers the product's running releases, soonest end first, undated ones last", () => {
    const targets = linkTargets(
      [
        plan({ id: "released", status: "released", targetDate: "2026-11-01" }),
        plan({ id: "archived", archivedAt: "2026-11-20T00:00:00.000Z" }),
        plan({ id: "other-product", projectId: "project-b", targetDate: "2026-11-30" }),
        plan({ id: "undated", label: "3.0", displayLabel: "Product A 3.0" }),
        plan({ id: "dated", targetDate: "2026-12-20" }),
        plan({ id: "estimated", schedule: estimatedEnd("2026-12-05") }),
        plan({ id: "campaign", kind: "campaign", title: "Sale" }),
      ],
      "project-a",
    );
    expect(targets.map((item) => item.id)).toEqual(["estimated", "dated", "undated"]);
  });

  it("puts releases being planned or built first and never chooses one close to going out", () => {
    const targets = linkTargets(
      [
        plan({ id: "ready", status: "ready", targetDate: "2026-11-29" }),
        plan({ id: "store", status: "in_review", targetDate: "2026-11-28" }),
        plan({ id: "testing", status: "testing", schedule: estimatedEnd("2026-12-02") }),
        plan({ id: "next", status: "planned", label: "2.2", displayLabel: "Product A 2.2" }),
        plan({ id: "building", status: "in_progress", schedule: estimatedEnd("2026-12-10") }),
      ],
      "project-a",
    );
    expect(targets.map((item) => item.id)).toEqual(["building", "next", "store", "ready", "testing"]);
    expect(defaultLinkTarget(targets)?.id).toBe("building");
    expect(targets.map(isEarlyRelease)).toEqual([true, true, false, false, false]);
    // Only releases close to going out: none is chosen; the viewer must pick one (or open a new release).
    expect(defaultLinkTarget(targets.filter((item) => !isEarlyRelease(item)))).toBeNull();
    expect(defaultLinkTarget([])).toBeNull();
  });

  it("names each task once across the list's page and the pages loaded after it", () => {
    const task = (id: string): RoadmapUnassignedTask => ({
      id,
      identifier: id.toUpperCase(),
      title: id,
      status: "todo",
      priority: "low",
      assigneeAgentName: null,
      createdAt: "2026-11-20T00:00:00.000Z",
    });
    // A task put into a release meanwhile shifted the pages: "c" comes again on the next page.
    expect(
      mergeTaskPages([task("a"), task("b"), task("c")], [{ tasks: [task("c"), task("d")] }, { tasks: [task("e")] }]).map(
        (entry) => entry.id,
      ),
    ).toEqual(["a", "b", "c", "d", "e"]);
    expect(mergeTaskPages([], [])).toEqual([]);
  });
});

describe("what a waiting task waits for (roadmap B4)", () => {
  const t = i18n.getFixedT("en", "fork") as unknown as (key: string, options?: Record<string, unknown>) => string;
  const blocker = (id: string, status = "in_progress") => ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status });
  const wait = (overrides: Partial<IssueWaitSummary> = {}): IssueWaitSummary => ({
    reason: null,
    blockers: [],
    hiddenBlockerCount: 0,
    pendingDecision: false,
    ...overrides,
  });

  it("names the tasks it waits for with who holds them and their status, as the agent work page does", () => {
    expect(
      waitingTaskText(
        {
          wait: wait({ blockers: [blocker("tes-53"), blocker("tes-54", "todo")] }),
          blockerHolders: { "tes-53": { kind: "agent", id: "agent-1", name: "Backend Engineer" } },
        },
        t,
        "en-US",
      ),
    ).toBe("TES-53 · Backend Engineer · In progress; TES-54 · nobody holds it · To do");
    // More than two: the rest are counted, hidden ones too.
    expect(
      waitingTaskText(
        { wait: wait({ blockers: [blocker("a"), blocker("b"), blocker("c")], hiddenBlockerCount: 1 }), blockerHolders: {} },
        t,
        "en-US",
      ),
    ).toBe("A · nobody holds it · In progress; B · nobody holds it · In progress +2");
  });

  it("keeps a stated wait, a decision and a missing reason in their own words", () => {
    expect(
      waitingTaskText(
        {
          wait: wait({
            reason: {
              kind: "device",
              note: "Waits for the test phone",
              untilAt: null,
              waitingOnUserId: null,
              waitingOnUserName: null,
              updatedAt: "2026-11-26T08:00:00.000Z",
            },
            blockers: [blocker("x")],
          }),
        },
        t,
        "en-US",
      ),
    ).toBe("Waits for the test phone");
    expect(waitingTaskText({ wait: wait({ pendingDecision: true }) }, t, "en-US")).toBe("a decision");
    expect(waitingTaskText({ wait: null }, t, "en-US")).toBe("no reason given");
  });

  it("writes a task's status in the fork's shared words", () => {
    expect(taskStatusText("in_progress", t)).toBe(t("taskStatus.in_progress"));
    expect(taskStatusText("todo", t)).toBe(t("taskStatus.todo"));
    // A status Paperclip may add later reads as "another status", as on the other fork pages.
    expect(taskStatusText("waiting_on_vendor", t)).toBe(t("taskStatus.other"));
  });
});

describe("a refused link (roadmap B5)", () => {
  const refusal = (params: Record<string, unknown>, code = "release_wait_is_not_blocked") =>
    new ApiError("Refused", 422, { error: "Refused", code, details: { code, params } });

  it("tells which side of the wait the task is on, from the server's params", () => {
    expect(releaseLinkRefusal(refusal({ link: true, waiting: ["TES-51"], hiddenCount: 1 }))).toEqual({
      kind: "waiting",
      tasks: ["TES-51"],
      hiddenCount: 1,
    });
    expect(releaseLinkRefusal(refusal({ link: true, blockers: ["TES-9", 4], hiddenCount: 0 }))).toEqual({
      kind: "blockers",
      tasks: ["TES-9"],
      hiddenCount: 0,
    });
  });

  it("leaves every other failure to the general text", () => {
    // The status-change path (not a link) and other codes.
    expect(releaseLinkRefusal(refusal({ blockers: ["TES-9"] }))).toBeNull();
    expect(releaseLinkRefusal(refusal({ link: true, waiting: ["TES-1"] }, "blocked_needs_wait"))).toBeNull();
    expect(releaseLinkRefusal(new ApiError("Nope", 500, { error: "Nope" }))).toBeNull();
    expect(releaseLinkRefusal(new Error("Network down"))).toBeNull();
  });
});

describe("products with tasks outside a release (roadmap B5)", () => {
  const product = (overrides: Partial<RoadmapUnassignedProduct> & { projectId: string; projectName: string }): RoadmapUnassignedProduct => ({
    department: null,
    total: 1,
    tasks: [],
    ...overrides,
  });
  const products = [
    product({ projectId: "loose", projectName: "Loose" }),
    product({ projectId: "zeta", projectName: "Zeta", department: tech }),
    product({ projectId: "alpha", projectName: "Alpha", department: tech }),
    product({ projectId: "office", projectName: "Office", department: ops }),
    product({ projectId: "empty", projectName: "Empty", department: tech, total: 0 }),
  ];

  it("follows the rooms' order, then the name; products in no room come last", () => {
    expect(unassignedGroups(products, [ops, tech], "all").map((entry) => entry.projectId)).toEqual([
      "office",
      "alpha",
      "zeta",
      "loose",
    ]);
  });

  it("keeps one room's products for the room filter", () => {
    expect(unassignedGroups(products, [ops, tech], tech.id).map((entry) => entry.projectId)).toEqual(["alpha", "zeta"]);
  });
});

describe("estimate texts (roadmap B3)", () => {
  it("names which dates are estimates", () => {
    const dates = { startDate: "2026-11-20", targetDate: "2026-12-01", startEstimated: false, targetEstimated: false };
    expect(estimateNoteKey(dates)).toBeNull();
    expect(estimateNoteKey({ ...dates, startEstimated: true })).toBe("roadmap.estimate.startNote");
    expect(estimateNoteKey({ ...dates, targetEstimated: true })).toBe("roadmap.estimate.targetNote");
    expect(estimateNoteKey({ ...dates, startEstimated: true, targetEstimated: true })).toBe("roadmap.estimate.bothNote");
  });

  it("writes the pace with one decimal, two for a very slow pace", () => {
    expect(formatPace(1.57, "tr-TR")).toBe("1,6");
    expect(formatPace(0.5, "en-US")).toBe("0.5");
    expect(formatPace(0.04, "tr-TR")).toBe("0,04");
  });
});
