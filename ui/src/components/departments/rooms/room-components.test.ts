import { describe, expect, it } from "vitest";
import type { DepartmentStandingRule } from "@paperclipai/shared";
import type { LiveRunForIssue } from "../../../api/heartbeats";
import { orderLiveRuns, partitionRules, roomShortcutKeys } from "./room-helpers";
import { makeRoom } from "./test-fixtures";

function rule(id: string, createdAt: string): DepartmentStandingRule {
  return { id, body: `Rule ${id}`, createdByUserId: null, createdAt, archivedAt: null };
}

function run(id: string, status: string, startedAt: string | null, createdAt = "2026-11-26T08:00:00.000Z") {
  return {
    id,
    status,
    startedAt,
    createdAt,
    finishedAt: null,
    agentId: `agent-${id}`,
    agentName: `Agent ${id}`,
    adapterType: "process",
    invocationSource: "on_demand",
    triggerDetail: null,
  } as LiveRunForIssue;
}

describe("standing rules on screen", () => {
  const first = rule("r1", "2026-11-01T00:00:00.000Z");
  const second = rule("r2", "2026-11-02T00:00:00.000Z");
  const third = rule("r3", "2026-11-03T00:00:00.000Z");
  const off = (entry: DepartmentStandingRule, archivedAt: string): DepartmentStandingRule => ({ ...entry, archivedAt });
  const ids = (rules: DepartmentStandingRule[]) => rules.map((entry) => entry.id);

  it("keeps rules that are on in the order they were made, and the last switched off first", () => {
    const { on, off: offRules } = partitionRules(
      [second, first],
      [off(third, "2026-11-10T00:00:00.000Z"), off(rule("r4", "2026-10-01T00:00:00.000Z"), "2026-11-20T00:00:00.000Z")],
      new Map(),
    );
    expect(ids(on)).toEqual(["r1", "r2"]);
    expect(ids(offRules)).toEqual(["r4", "r3"]);
  });

  it("moves a rule switched during this visit before the room list refreshes", () => {
    // r2 was just switched off and r3 back on; the server list still says the opposite.
    const changes = new Map([
      ["r2", off(second, "2026-11-26T10:00:00.000Z")],
      ["r3", { ...third, archivedAt: null }],
    ]);
    const before = partitionRules([first, second], [off(third, "2026-11-10T00:00:00.000Z")], changes);
    expect(ids(before.on)).toEqual(["r1", "r3"]);
    expect(ids(before.off)).toEqual(["r2"]);
    // After the refresh the server agrees; each rule is shown once.
    const after = partitionRules([first, third], [off(second, "2026-11-26T10:00:00.000Z")], changes);
    expect(ids(after.on)).toEqual(["r1", "r3"]);
    expect(ids(after.off)).toEqual(["r2"]);
  });

  it("shows a new rule at once, switched on", () => {
    const fresh = rule("r5", "2026-11-26T11:00:00.000Z");
    expect(ids(partitionRules([first], [], new Map([["r5", fresh]])).on)).toEqual(["r1", "r5"]);
  });
});

describe("live runs", () => {
  it("lists working runs first, the longest running first, and drops finished ones", () => {
    const ordered = orderLiveRuns([
      run("queued", "queued", null, "2026-11-26T07:00:00.000Z"),
      run("late", "running", "2026-11-26T09:20:00.000Z"),
      run("early", "running", "2026-11-26T08:55:00.000Z"),
      run("done", "succeeded", "2026-11-26T06:00:00.000Z"),
    ]);
    expect(ordered.map((item) => item.id)).toEqual(["early", "late", "queued"]);
  });
});

describe("room shortcuts", () => {
  it("offers the production line, the roadmap and the decision center from the room's data", () => {
    expect(roomShortcutKeys(makeRoom({ categories: ["design", "creative"] }))).toEqual(["creative", "decisionCenter"]);
    expect(roomShortcutKeys(makeRoom({ categories: ["technical"], projects: [{ id: "p", name: "iOS" }] }))).toEqual([
      "roadmap",
      "decisionCenter",
    ]);
    expect(roomShortcutKeys(makeRoom({ categories: ["marketing", "pricing"] }))).toEqual(["roadmap", "decisionCenter"]);
    expect(roomShortcutKeys(makeRoom({ categories: ["budget"] }))).toEqual(["decisionCenter"]);
  });
});
