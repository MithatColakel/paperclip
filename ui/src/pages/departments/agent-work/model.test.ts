import { describe, expect, it } from "vitest";
import {
  ALL_ROOMS,
  filterByRoom,
  flowItemHref,
  flowItemKey,
  flowWaitFacts,
  groupByRoom,
  headerCounts,
  isChatLaneRun,
  isWorking,
  issueHref,
  NO_ROOM,
  oldestListedItem,
  queueLeaders,
  railFacts,
  runCounts,
  runHref,
  runSourceKey,
  stateCounts,
  summaryLine,
} from "./model";
import {
  CREATIVE_ROOM,
  MARKETING_ROOM,
  TECH_ROOM,
  chatLaneAgent,
  emptyFlowWaits,
  flowItem,
  makeAgent,
  sampleFlowWaits,
  sampleResponse,
} from "./testFixtures";
import { HOUR_MS } from "./time";

const NOW = Date.parse("2026-11-26T09:40:00Z");
const names = (agents: Array<{ name: string }>) => agents.map((agent) => agent.name);

// Fork (agent work UX §C1): every agent, always shown, in the owner's room order.
describe("groupByRoom", () => {
  it("groups every agent by room in the owner's order, the lead first, agents without a room last", () => {
    const yonetim = { id: "room-yonetim", key: "yonetim", name: "Yönetim ofisi", color: null, sortOrder: 0 };
    const extra = { id: "room-extra", key: "destek", name: "Destek", color: null, sortOrder: 5 };
    const agents = [
      makeAgent({ id: "a", name: "Zeynep", room: MARKETING_ROOM }),
      makeAgent({ id: "b", name: "Ahmet", room: null }),
      makeAgent({ id: "c", name: "Backend", room: TECH_ROOM }),
      makeAgent({ id: "d", name: "Head of Technology", room: TECH_ROOM, roomLead: true }),
      makeAgent({ id: "e", name: "Designer", room: CREATIVE_ROOM }),
      makeAgent({ id: "f", name: "Project Manager", room: yonetim }),
      makeAgent({ id: "g", name: "Destek ajanı", room: extra }),
    ];
    const groups = groupByRoom(agents);
    // Kreatif comes before Pazarlama though its sort order is later; another room follows the four.
    expect(groups.map((group) => group.room?.key ?? null)).toEqual(["yonetim", "teknoloji", "kreatif", "pazarlama", "destek", null]);
    expect(groups[1]!.agents.map((agent) => agent.name)).toEqual(["Head of Technology", "Backend"]);
    expect(groups.flatMap((group) => group.agents)).toHaveLength(agents.length);
  });

  it("keeps idle agents in their room with the rest, and counts the states", () => {
    const groups = groupByRoom(sampleResponse(NOW).agents);
    expect(groups.map((group) => [group.room?.key ?? null, names(group.agents)])).toEqual([
      ["teknoloji", ["AppReviewGuard", "BackendEngineer", "QA", "TabletEngineer"]],
      ["pazarlama", ["Metin Yazarı"]],
      [null, ["Deneme"]],
    ]);
    expect(stateCounts(sampleResponse(NOW).agents)).toEqual([
      { state: "running", count: 2 },
      { state: "queued", count: 1 },
      { state: "waiting", count: 1 },
      { state: "idle", count: 2 },
    ]);
    expect(stateCounts([])).toEqual([]);
  });
});

describe("filterByRoom", () => {
  const agents = sampleResponse(NOW).agents;
  it("keeps all agents, the agents of one room, or the agents without a room", () => {
    expect(filterByRoom(agents, ALL_ROOMS)).toHaveLength(agents.length);
    expect(names(filterByRoom(agents, "pazarlama"))).toEqual(["Metin Yazarı"]);
    expect(names(filterByRoom(agents, NO_ROOM))).toEqual(["Deneme"]);
    expect(filterByRoom(agents, "kreatif")).toEqual([]);
  });
});

describe("header counts and summary", () => {
  it("counts running runs, queued runs, working agents, decisions and limits", () => {
    expect(headerCounts(sampleResponse(NOW))).toEqual({
      runs: 3,
      queuedRuns: 1,
      workingAgents: 2,
      decisions: 1,
      limits: 1,
    });
  });

  it("counts a queued run apart from the running ones, also for a section of agents", () => {
    const agents = sampleResponse(NOW).agents;
    expect(runCounts(agents)).toEqual({ running: 3, queued: 1 });
    expect(runCounts(agents.filter((agent) => agent.name === "QA"))).toEqual({ running: 1, queued: 1 });
    expect(runCounts([])).toEqual({ running: 0, queued: 0 });
  });

  it("builds the header line from the counts, skipping zeros", () => {
    const t = (key: string, options?: Record<string, unknown>) => `${key.split(".").pop()}=${String(options?.count ?? "")}`;
    expect(summaryLine({ runs: 3, queuedRuns: 0, workingAgents: 2, decisions: 1, limits: 0 }, t)).toBe(
      "runs=3 · agents=2 · decisions=1",
    );
    expect(summaryLine({ runs: 0, queuedRuns: 0, workingAgents: 0, decisions: 0, limits: 2 }, t)).toBe(
      "noRuns= · limits=2",
    );
  });
});

describe("rail facts", () => {
  it("takes the real numbers: oldest decision, queue leaders, review, limits, done today", () => {
    const data = sampleResponse(NOW);
    const facts = railFacts(data);
    expect(facts.decisions).toEqual({
      count: 1,
      oldestSince: new Date(NOW - 4 * HOUR_MS).toISOString(),
      oldestTask: { id: "issue-3", identifier: "TST-3", title: "Ülke A alan adı" },
      deciders: ["Ayşe"],
    });
    expect(facts.queue).toEqual({
      count: 13,
      leaders: [
        { id: "agent-ios", name: "TabletEngineer", count: 6 },
        { id: "agent-backend", name: "BackendEngineer", count: 3 },
      ],
    });
    expect(facts.review).toMatchObject({ count: 1, oldestTask: { identifier: "TST-5" } });
    expect(facts.limits).toEqual({
      count: 1,
      agents: [{ id: "agent-guard", name: "AppReviewGuard", resumeAt: new Date(NOW + 10 * HOUR_MS).toISOString() }],
    });
    expect(facts.doneToday).toBe(2);
  });

  it("names a task next to the oldest age only when that task is the oldest one", () => {
    const since = (hours: number) => new Date(NOW - hours * HOUR_MS).toISOString();
    const readable = flowItem({
      issue: { id: "issue-3", identifier: "TST-3", title: "Ülke A alan adı" },
      since: since(4),
      deciders: [{ userId: "user-ayse", name: "Ayşe" }],
    });
    expect(oldestListedItem({ oldestSince: since(4), items: [readable] })).toBe(readable);
    // An older decision sits on a task this viewer cannot read: its age stays, the younger task is not named.
    expect(oldestListedItem({ oldestSince: since(9), items: [readable] })).toBeNull();
    expect(oldestListedItem({ oldestSince: null, items: [] })).toBeNull();

    const data = sampleResponse(NOW);
    data.flow.waitingDecision = { count: 2, oldestSince: since(9), items: [readable] };
    data.flow.inReview = { ...data.flow.inReview, oldestSince: since(8) };
    const facts = railFacts(data);
    expect(facts.decisions).toEqual({ count: 2, oldestSince: since(9), oldestTask: null, deciders: [] });
    expect(facts.review).toEqual({ count: 1, oldestSince: since(8), oldestTask: null });
  });

  it("lists at most three queue leaders, longest first", () => {
    const agents = [1, 5, 3, 5, 2].map((count, index) =>
      makeAgent({ id: `a${index}`, name: `Agent ${index}`, queued: { count, items: [] } }),
    );
    expect(queueLeaders(agents).map((leader) => [leader.name, leader.count])).toEqual([
      ["Agent 1", 5],
      ["Agent 3", 5],
      ["Agent 2", 3],
    ]);
  });
});

describe("links and labels", () => {
  it("links tasks by identifier, runs under their agent, and names how a run started", () => {
    expect(issueHref({ id: "issue-1", identifier: "TST-1", title: "x" })).toBe("/issues/TST-1");
    expect(issueHref({ id: "issue-1", identifier: null, title: "x" })).toBe("/issues/issue-1");
    expect(runHref("agent-1", "run-1")).toBe("/agents/agent-1/runs/run-1");
    expect(runSourceKey("timer")).toBe("timer");
    expect(runSourceKey("something_new")).toBe("other");
  });

  it("opens a flow chip's task, or the run itself for a run without a task", () => {
    const task = flowItem({ issue: { id: "issue-1", identifier: "TST-1", title: "x" }, assigneeAgentId: "agent-1" });
    const run = flowItem({ run: { id: "run-7", invocationSource: "timer" }, assigneeAgentId: "agent-1" });
    expect(flowItemHref(task)).toBe("/issues/TST-1");
    expect(flowItemHref(run)).toBe("/agents/agent-1/runs/run-7");
    expect(flowItemHref(flowItem({ run: { id: "run-7", invocationSource: "timer" } }))).toBeNull();
    expect(flowItemKey(task)).toBe("issue:issue-1");
    expect(flowItemKey(run)).toBe("run:run-7");
  });
});

// Fork (flow-waits): the rail's rows of the rooms' waits (plan §7.12).
describe("flowWaitFacts", () => {
  it("gives the company totals, the oldest task and a link to each room", () => {
    const facts = flowWaitFacts({ flowWaits: sampleFlowWaits(NOW) });
    expect(facts.unassigned).toEqual({
      count: 3,
      oldestSince: new Date(NOW - 4 * 24 * HOUR_MS).toISOString(),
      oldestTask: { id: "issue-31", identifier: "TST-31", title: "Panel F3 sayfası" },
      rooms: [
        { key: "teknoloji", name: "Teknoloji", count: 2, href: "/rooms/teknoloji" },
        { key: "pazarlama", name: "Pazarlama", count: 1, href: "/rooms/pazarlama" },
      ],
    });
    expect(facts.coordinator).toMatchObject({ count: 1, oldestTask: { identifier: "TST-32" }, rooms: [{ key: "teknoloji" }] });
  });

  it("stays quiet when nothing waits or the server sent no waits", () => {
    expect(flowWaitFacts({ flowWaits: emptyFlowWaits(NOW) })).toEqual({ unassigned: null, coordinator: null });
    expect(flowWaitFacts({})).toEqual({ unassigned: null, coordinator: null });
  });
});

// Fork (chat lane, plan §7.13).
describe("chat-lane runs", () => {
  it("tells a run a person waits for from normal work", () => {
    expect(isChatLaneRun({ lane: "chat" })).toBe(true);
    expect(isChatLaneRun({ lane: "normal" })).toBe(false);
    expect(isChatLaneRun({})).toBe(false);
  });

  it("counts chat turns like any run in the header, queued ones as waiting", () => {
    const pm = chatLaneAgent(NOW);
    expect(pm.activeRuns.filter(isChatLaneRun).map((run) => run.id)).toEqual(["run-pm-2", "run-pm-3"]);
    expect(runCounts([pm])).toEqual({ running: 2, queued: 1 });
    expect(isWorking(pm)).toBe(true);
  });
});
