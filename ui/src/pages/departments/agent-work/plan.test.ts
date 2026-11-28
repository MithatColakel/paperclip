import { describe, expect, it } from "vitest";
import type { AgentWorkPlanItem } from "@paperclipai/shared";
import { PLAN_HORIZON_MS, planAgentWork, planReach, splitByAxisEnd, unlistedPlanCount } from "./plan";
import { activeRun, makeAgent } from "./testFixtures";
import { HOUR_MS, MINUTE_MS } from "./time";

const NOW = Date.parse("2026-11-27T20:30:00Z");
const iso = (time: number) => new Date(time).toISOString();

const runItem = (position: number): AgentWorkPlanItem => ({
  kind: "run",
  runId: `run-${position}`,
  issue: { id: `issue-${position}`, identifier: `TST-${position}`, title: "İş" },
  restricted: false,
  queuePosition: position,
  lane: "normal",
  priority: null,
});
const taskItem = (id: string, priority: string): AgentWorkPlanItem => ({
  kind: "task",
  runId: null,
  issue: { id, identifier: id.toUpperCase(), title: "İş" },
  restricted: false,
  queuePosition: null,
  lane: "normal",
  priority,
});

describe("planAgentWork (§D)", () => {
  it("lays the next work out on the agent's places, one estimated run each", () => {
    const pm = makeAgent({
      id: "pm",
      name: "PM",
      status: "running",
      maxConcurrentRuns: 2,
      estimate: { runMs: 14 * MINUTE_MS, basis: "agent", sampleCount: 159 },
      activeRuns: [
        // Started 10 minutes ago: frees its place in about 4 minutes.
        activeRun({ id: "a", status: "running", createdAt: iso(NOW - 10 * MINUTE_MS), startedAt: iso(NOW - 10 * MINUTE_MS) }),
        // Has run longer than an estimated run: its place counts as free now.
        activeRun({ id: "b", status: "running", createdAt: iso(NOW - HOUR_MS), startedAt: iso(NOW - HOUR_MS) }),
      ],
      plan: [runItem(1), runItem(2), taskItem("tst-9", "high")],
    });
    const plan = planAgentWork(pm, NOW);
    expect(plan.state).toBe("planned");
    expect(plan.items.map((work) => [work.item.issue?.identifier, (work.start - NOW) / MINUTE_MS, (work.end - NOW) / MINUTE_MS])).toEqual([
      ["TST-1", 0, 14],
      ["TST-2", 4, 18],
      ["TST-9", 14, 28],
    ]);
  });

  it("waits for a run over the limit to end before a place frees", () => {
    const agent = makeAgent({
      id: "x",
      name: "X",
      maxConcurrentRuns: 1,
      estimate: { runMs: 30 * MINUTE_MS, basis: "agent", sampleCount: 2 },
      activeRuns: [
        activeRun({ id: "a", status: "running", createdAt: iso(NOW), startedAt: iso(NOW - 10 * MINUTE_MS) }),
        activeRun({ id: "b", status: "running", createdAt: iso(NOW), startedAt: iso(NOW - 20 * MINUTE_MS) }),
      ],
      plan: [runItem(1)],
    });
    // Two runs on one place: the place frees when the later of the two ends (in 20 minutes).
    expect((planAgentWork(agent, NOW).items[0]!.start - NOW) / MINUTE_MS).toBe(20);
  });

  it("keeps a chat turn in its chat slot off the normal places", () => {
    const agent = makeAgent({
      id: "x",
      name: "X",
      maxConcurrentRuns: 1,
      chatLaneSlots: 1,
      estimate: { runMs: 20 * MINUTE_MS, basis: "agent", sampleCount: 2 },
      activeRuns: [activeRun({ id: "chat", status: "running", lane: "chat", createdAt: iso(NOW), startedAt: iso(NOW - MINUTE_MS) })],
      plan: [runItem(1)],
    });
    expect(planAgentWork(agent, NOW).items[0]!.start).toBe(NOW);
  });

  it("starts a queued chat turn on a free chat slot, so the normal work keeps its places", () => {
    const coordinator = makeAgent({
      id: "x",
      name: "X",
      maxConcurrentRuns: 1,
      chatLaneSlots: 1,
      estimate: { runMs: 20 * MINUTE_MS, basis: "agent", sampleCount: 2 },
      // Its one normal place is busy for 15 more minutes.
      activeRuns: [activeRun({ id: "a", status: "running", createdAt: iso(NOW), startedAt: iso(NOW - 5 * MINUTE_MS) })],
      plan: [{ ...runItem(1), lane: "chat" }, runItem(2), runItem(3)],
    });
    const plan = planAgentWork(coordinator, NOW);
    expect(plan.items.map((work) => [work.item.queuePosition, (work.start - NOW) / MINUTE_MS])).toEqual([
      [1, 0],
      [2, 15],
      [3, 35],
    ]);
    // Without a chat slot the chat turn waits for the normal place like any run.
    const noSlot = planAgentWork({ ...coordinator, chatLaneSlots: 0 }, NOW);
    expect(noSlot.items.map((work) => (work.start - NOW) / MINUTE_MS)).toEqual([15, 35, 55]);
    // A chat slot that frees later than the normal place is not waited for.
    const busyChat = planAgentWork(
      {
        ...coordinator,
        activeRuns: [
          activeRun({ id: "a", status: "running", createdAt: iso(NOW), startedAt: iso(NOW - 18 * MINUTE_MS) }),
          activeRun({ id: "c", status: "running", lane: "chat", createdAt: iso(NOW), startedAt: iso(NOW - MINUTE_MS) }),
        ],
        plan: [{ ...runItem(1), lane: "chat" }],
      },
      NOW,
    );
    expect((busyChat.items[0]!.start - NOW) / MINUTE_MS).toBe(2);
  });

  it("lays out every queued run beyond ten, and counts the work the server did not list", () => {
    const busy = makeAgent({
      id: "pm",
      name: "PM",
      status: "running",
      maxConcurrentRuns: 2,
      estimate: { runMs: 14 * MINUTE_MS, basis: "agent", sampleCount: 40 },
      plan: [
        ...Array.from({ length: 17 }, (_, index) => runItem(index + 1)),
        ...Array.from({ length: 10 }, (_, index) => taskItem(`tst-${index + 50}`, "medium")),
      ],
      // 17 queued runs and 29 open tasks: 19 tasks are counted, not listed.
      planTotal: 46,
    });
    const plan = planAgentWork(busy, NOW);
    expect(plan.items).toHaveLength(27);
    // Two places, 14 minutes each: the 17th run starts after 8 rounds, the last listed task after 13.
    expect((plan.items[16]!.start - NOW) / MINUTE_MS).toBe(8 * 14);
    expect((plan.items[26]!.start - NOW) / MINUTE_MS).toBe(13 * 14);
    expect(unlistedPlanCount(busy, plan)).toBe(19);
    // A paused agent gets no plan, so nothing is counted as later either.
    expect(unlistedPlanCount(busy, planAgentWork({ ...busy, status: "paused" }, NOW))).toBe(0);
    expect(unlistedPlanCount({ ...busy, planTotal: 27 }, plan)).toBe(0);
  });

  it("starts nothing before a usage limit opens, and guesses no time without one", () => {
    const opens = NOW + 2 * HOUR_MS;
    const limited = makeAgent({
      id: "x",
      name: "X",
      limitWait: { kind: "ai_account", reason: "usage_limit", since: iso(NOW - HOUR_MS), resumeAt: iso(opens) },
      plan: [runItem(1)],
    });
    expect(planAgentWork(limited, NOW).items[0]!.start).toBe(opens);
    const unknown = { ...limited, limitWait: { ...limited.limitWait!, resumeAt: null } };
    expect(planAgentWork(unknown, NOW)).toEqual({ state: "limit_unknown", items: [] });
  });

  it("plans nothing for a paused agent or an agent with nothing to do", () => {
    expect(planAgentWork(makeAgent({ id: "x", name: "X", status: "paused", plan: [runItem(1)] }), NOW)).toEqual({
      state: "not_runnable",
      items: [],
    });
    expect(planAgentWork(makeAgent({ id: "x", name: "X" }), NOW)).toEqual({ state: "empty", items: [] });
  });

  it("reaches as far as the latest planned end, within the horizon, and splits what starts later", () => {
    const plans = [
      { state: "planned" as const, items: [{ item: runItem(1), start: NOW, end: NOW + HOUR_MS }] },
      { state: "planned" as const, items: [{ item: runItem(2), start: NOW + 9 * HOUR_MS, end: NOW + 10 * HOUR_MS }] },
    ];
    expect(planReach(plans, NOW)).toBe(NOW + PLAN_HORIZON_MS);
    expect(planReach([{ state: "empty", items: [] }], NOW)).toBeNull();
    const items = [...plans[0]!.items, ...plans[1]!.items];
    expect(splitByAxisEnd(items, NOW + 7 * HOUR_MS)).toEqual({ shown: [items[0]], later: 1 });
  });
});
