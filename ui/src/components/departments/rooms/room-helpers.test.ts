import { describe, expect, it } from "vitest";
import {
  managerChoices,
  managerErrorKey,
  roomAgentTree,
  roomDescendants,
  agentCode,
  agentDisplayStatus,
  canManageRoomRules,
  computeRoomHighlight,
  countAgentStatuses,
  dayKey,
  daysFrom,
  decisionsArrivedToday,
  decisionsByRoom,
  decisionsForRoom,
  distinctPeopleCount,
  distinctRoomAgentCount,
  doneByRoom,
  firstNameOf,
  formatDay,
  formatElapsed,
  greetingPeriod,
  groupEventsByDay,
  isOpenWorkPriority,
  membersByRole,
  deadlineSummary,
  minutesSince,
  nextMilestone,
  openWorkBars,
  parseIsoDay,
  parseRoomTab,
  personInitial,
  releasesReady,
  roadmapItemName,
  roadmapItemsForRoom,
  roomAgentsWithLead,
  roomItemsOutsideProducts,
  roomPageTabs,
  roomRunningCount,
  roomShortcutKeys,
  runningAgentIds,
  sortDecisionsByUrgency,
  sortOpenItemsByNextDate,
  thisWeekEvents,
  urgentDecisionCount,
} from "./room-helpers";
import { makeDecision, makeItem, makeRoom } from "./test-fixtures";

const TODAY = new Date(2026, 10, 26, 9, 40);

describe("people and agents", () => {
  it("splits a room's people into deciders and team members", () => {
    const room = makeRoom({
      members: [
        { userId: "u1", name: "Berfu", role: "decider" },
        { userId: "u2", name: "Salih", role: "member" },
        { userId: "u3", name: "Kero", role: "decider" },
      ],
    });
    const { deciders, members } = membersByRole(room);
    expect(deciders.map((person) => person.name)).toEqual(["Berfu", "Kero"]);
    expect(members.map((person) => person.name)).toEqual(["Salih"]);
  });

  it("reads a first name and an avatar letter", () => {
    expect(firstNameOf("Mithat Çolakel")).toBe("Mithat");
    expect(firstNameOf("  Berfu  ")).toBe("Berfu");
    expect(firstNameOf("")).toBeNull();
    expect(firstNameOf(null)).toBeNull();
    expect(firstNameOf("someone@example.test")).toBeNull();
    expect(personInitial("berfu")).toBe("B");
    expect(personInitial(null)).toBe("?");
  });

  it("builds short agent codes", () => {
    expect(agentCode("Growth Analyst")).toBe("GA");
    expect(agentCode("BackendEngineer")).toBe("BE");
    expect(agentCode("QA")).toBe("QA");
    expect(agentCode("Deneme2")).toBe("DE");
    expect(agentCode("node-ops")).toBe("NO");
    expect(agentCode("  ")).toBe("?");
  });

  it("maps stored agent states to what the page shows", () => {
    expect(agentDisplayStatus("idle", true)).toBe("running");
    expect(agentDisplayStatus("running")).toBe("running");
    expect(agentDisplayStatus("active")).toBe("idle");
    expect(agentDisplayStatus("idle")).toBe("idle");
    expect(agentDisplayStatus("paused")).toBe("paused");
    expect(agentDisplayStatus("error")).toBe("error");
    expect(agentDisplayStatus("pending_approval")).toBe("pending_approval");
    expect(agentDisplayStatus("terminated")).toBe("terminated");
    expect(agentDisplayStatus(undefined)).toBe("idle");
    expect(countAgentStatuses(["running", "idle", "idle", "error"])).toMatchObject({ running: 1, idle: 2, error: 1, paused: 0 });
  });

  it("finds agents with a run in progress, ignoring queued runs", () => {
    const ids = runningAgentIds([
      { agentId: "a1", status: "running" },
      { agentId: "a2", status: "queued" },
      { agentId: "a1", status: "running" },
    ]);
    expect([...ids]).toEqual(["a1"]);
  });

  it("counts a room's running agents from live runs, else from the room's own number", () => {
    const room = makeRoom({
      agents: [
        { id: "a1", name: "A", title: null, status: "idle" },
        { id: "a2", name: "B", title: null, status: "running" },
      ],
      stats: { runningAgents: 1, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
    });
    expect(roomRunningCount(room, new Set(["a1", "x"]))).toBe(1);
    expect(roomRunningCount(room, new Set())).toBe(0);
    expect(roomRunningCount(room, null)).toBe(1);
    const led = makeRoom({ ...room, leadAgent: { id: "lead", name: "Lead", title: null, status: "running" } });
    expect(roomRunningCount(led, new Set(["lead", "a1"]))).toBe(2);
  });

  it("adds the room lead to the agent list once", () => {
    const lead = { id: "lead", name: "Lead", title: null, status: "idle" };
    const other = { id: "a1", name: "A", title: null, status: "idle" };
    expect(roomAgentsWithLead(makeRoom({ leadAgent: lead, agents: [other] })).map((a) => a.id)).toEqual(["lead", "a1"]);
    expect(roomAgentsWithLead(makeRoom({ leadAgent: lead, agents: [other, lead] })).map((a) => a.id)).toEqual(["a1", "lead"]);
    expect(roomAgentsWithLead(makeRoom({ agents: [other] })).map((a) => a.id)).toEqual(["a1"]);
  });

  it("counts distinct people and agents across rooms", () => {
    const shared = { id: "a1", name: "A", title: null, status: "idle" };
    const rooms = [
      makeRoom({ id: "r1", members: [{ userId: "u1", name: "M", role: "decider" }], agents: [shared] }),
      makeRoom({
        id: "r2",
        members: [
          { userId: "u1", name: "M", role: "decider" },
          { userId: "u2", name: "B", role: "member" },
        ],
        agents: [shared, { id: "a2", name: "B", title: null, status: "idle" }],
      }),
    ];
    expect(distinctPeopleCount(rooms)).toBe(2);
    expect(distinctRoomAgentCount(rooms)).toBe(2);
    const withLead = [...rooms, makeRoom({ id: "r3", leadAgent: { id: "lead", name: "L", title: null, status: "idle" } })];
    expect(distinctRoomAgentCount(withLead)).toBe(3);
  });
});

describe("calendar days", () => {
  it("parses roadmap days as local days", () => {
    const day = parseIsoDay("2026-11-28");
    expect(day?.getFullYear()).toBe(2026);
    expect(day?.getMonth()).toBe(10);
    expect(day?.getDate()).toBe(28);
    expect(day?.getHours()).toBe(0);
    expect(parseIsoDay("28.11.2026")).toBeNull();
    expect(parseIsoDay(null)).toBeNull();
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(daysFrom(TODAY, new Date(2026, 10, 27, 23, 0))).toBe(1);
    expect(daysFrom(TODAY, new Date(2026, 10, 26, 0, 1))).toBe(0);
  });
});

describe("roadmap", () => {
  const techRoom = makeRoom({ id: "room-tech", projects: [{ id: "p-ios", name: "iOS" }] });
  const marketingRoom = makeRoom({ id: "room-mkt", key: "pazarlama", categories: ["marketing", "pricing"] });

  it("assigns items to rooms by room, then by product, and gives every campaign to the marketing room", () => {
    const items = [
      makeItem({ id: "own", departmentId: "room-tech" }),
      makeItem({ id: "by-project", projectId: "p-ios" }),
      makeItem({ id: "other-room", departmentId: "room-x", projectId: "p-ios" }),
      makeItem({ id: "campaign", kind: "campaign", status: "live", departmentId: "room-tech" }),
      makeItem({ id: "loose" }),
    ];
    expect(roadmapItemsForRoom(techRoom, items).map((item) => item.id)).toEqual(["own", "by-project", "campaign"]);
    expect(roadmapItemsForRoom(marketingRoom, items).map((item) => item.id)).toEqual(["campaign"]);
  });

  it("lists the room's own items that are not under its products, open ones only", () => {
    const items = [
      makeItem({ id: "own-other-product", departmentId: "room-tech", projectId: "p-demo", targetDate: "2026-12-05" }),
      makeItem({ id: "own-no-product", kind: "campaign", status: "idea", departmentId: "room-tech" }),
      makeItem({ id: "own-under-product", departmentId: "room-tech", projectId: "p-ios" }),
      makeItem({ id: "by-project", projectId: "p-ios" }),
      makeItem({ id: "other-room", departmentId: "room-x" }),
      makeItem({ id: "own-shipped", departmentId: "room-tech", status: "released" }),
      makeItem({ id: "own-soon", departmentId: "room-tech", targetDate: "2026-11-28" }),
    ];
    expect(roomItemsOutsideProducts(techRoom, items).map((item) => item.id)).toEqual([
      "own-soon",
      "own-other-product",
      "own-no-product",
    ]);
    // The marketing room already lists every campaign; only its other items are added.
    const marketingItems = [
      makeItem({ id: "campaign", kind: "campaign", status: "live", departmentId: "room-mkt" }),
      makeItem({ id: "release", departmentId: "room-mkt" }),
    ];
    expect(roomItemsOutsideProducts(marketingRoom, marketingItems).map((item) => item.id)).toEqual(["release"]);
  });

  it("names an item with its label only when the title does not carry it", () => {
    expect(roadmapItemName(makeItem({ title: "Securezone", label: "5.0.8 (3)" }))).toBe("Securezone 5.0.8 (3)");
    expect(roadmapItemName(makeItem({ title: "Securezone 5.0.8 (3)", label: "5.0.8 (3)" }))).toBe("Securezone 5.0.8 (3)");
    expect(roadmapItemName(makeItem({ title: "Black Friday", label: " " }))).toBe("Black Friday");
  });

  it("names a release like the label its tasks carry when the server sends that name", () => {
    expect(
      roadmapItemName(makeItem({ title: "Örnek mobil 2.4 (1)", label: "2.4 (1)", displayLabel: "Örnek mobil uygulama 2.4 (1)" })),
    ).toBe("Örnek mobil uygulama 2.4 (1)");
    expect(roadmapItemName(makeItem({ title: "Securezone", label: "5.0.9", displayLabel: " " }))).toBe("Securezone 5.0.9");
  });

  it("sorts open items by target day and leaves finished ones out", () => {
    const items = [
      makeItem({ id: "undated" }),
      makeItem({ id: "late", targetDate: "2026-12-10" }),
      makeItem({ id: "soon", targetDate: "2026-11-28" }),
      makeItem({ id: "shipped", targetDate: "2026-11-20", status: "released" }),
      makeItem({ id: "archived", targetDate: "2026-11-21", archivedAt: "2026-11-22T00:00:00.000Z" }),
    ];
    expect(sortOpenItemsByNextDate(items).map((item) => item.id)).toEqual(["soon", "late", "undated"]);
  });

  it("highlights the open item with the nearest target day, an overdue one first", () => {
    const items = [
      makeItem({ id: "upcoming", departmentId: "room-tech", targetDate: "2026-11-28", status: "ready" }),
      makeItem({ id: "overdue", projectId: "p-ios", targetDate: "2026-11-20", status: "testing" }),
      makeItem({ id: "foreign", departmentId: "room-x", targetDate: "2026-11-01" }),
    ];
    expect(computeRoomHighlight(techRoom, items, TODAY)).toMatchObject({ kind: "item", when: "overdue", item: { id: "overdue" } });
    expect(computeRoomHighlight(techRoom, items.slice(0, 1), TODAY)).toMatchObject({
      kind: "item",
      when: "upcoming",
      item: { id: "upcoming" },
    });
    expect(computeRoomHighlight(techRoom, [makeItem({ id: "plain", departmentId: "room-tech" })], TODAY)).toMatchObject({
      kind: "item",
      when: "undated",
    });
  });

  it("follows a campaign's start until it goes live, then its end, and not while it is measured", () => {
    const planned = makeItem({ kind: "campaign", status: "planned", startDate: "2026-12-01", targetDate: "2026-12-20" });
    const live = makeItem({ kind: "campaign", status: "live", startDate: "2026-11-20", targetDate: "2026-11-30" });
    const measuring = makeItem({ kind: "campaign", status: "measuring", targetDate: "2026-11-25" });
    const release = makeItem({ status: "testing", startDate: "2026-11-01", targetDate: "2026-11-28" });
    expect(nextMilestone(planned)).toMatchObject({ type: "start" });
    expect(dayKey(nextMilestone(planned)!.date)).toBe("2026-12-01");
    expect(dayKey(nextMilestone(live)!.date)).toBe("2026-11-30");
    expect(nextMilestone(live)?.type).toBe("target");
    expect(nextMilestone(measuring)).toBeNull();
    expect(nextMilestone(release)).toMatchObject({ type: "target" });
    expect(nextMilestone(makeItem({ kind: "campaign", status: "idea" }))).toBeNull();
  });

  it("gives the marketing room its live campaign rather than one being measured", () => {
    const marketing = makeRoom({ id: "room-mkt", categories: ["marketing"] });
    const items = [
      makeItem({ id: "measured", kind: "campaign", status: "measuring", targetDate: "2026-11-25" }),
      makeItem({ id: "live", kind: "campaign", status: "live", targetDate: "2026-11-30" }),
      makeItem({ id: "next", kind: "campaign", status: "preparing", startDate: "2026-12-01", targetDate: "2026-12-05" }),
    ];
    const highlight = computeRoomHighlight(marketing, items, TODAY);
    expect(highlight).toMatchObject({ kind: "item", item: { id: "live" }, when: "upcoming", milestone: { type: "target" } });
    expect(sortOpenItemsByNextDate(items).map((item) => item.id)).toEqual(["live", "next", "measured"]);
    const late = computeRoomHighlight(
      marketing,
      [makeItem({ id: "late", kind: "campaign", status: "planned", startDate: "2026-11-20" })],
      TODAY,
    );
    expect(late).toMatchObject({ kind: "item", when: "overdue", milestone: { type: "start" } });
  });

  it("falls back to open tasks, then to nothing, when the room has no open item", () => {
    const busy = makeRoom({ stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 5 } });
    expect(computeRoomHighlight(busy, [makeItem({ status: "released", departmentId: "room-tech" })], TODAY)).toEqual({
      kind: "openTasks",
      count: 5,
    });
    expect(computeRoomHighlight(makeRoom(), [], TODAY)).toEqual({ kind: "none" });
  });

  it("lists this week's starts and target days in date order, today included and day 7 left out", () => {
    const items = [
      makeItem({ id: "a", title: "A", startDate: "2026-11-26", targetDate: "2026-12-03" }),
      makeItem({ id: "b", title: "B", targetDate: "2026-12-02" }),
      makeItem({ id: "shipped", title: "Shipped", targetDate: "2026-11-27", status: "released" }),
      makeItem({ id: "archived", title: "Archived", targetDate: "2026-11-27", archivedAt: "2026-11-25T00:00:00.000Z" }),
      makeItem({ id: "e", title: "E", startDate: "2026-11-25", targetDate: "2026-11-27" }),
      makeItem({ id: "f", title: "F", kind: "campaign", status: "planned", startDate: "2026-11-30", targetDate: "2026-11-30" }),
    ];
    const events = thisWeekEvents(items, TODAY);
    expect(events.map((event) => `${event.dayKey} ${event.item.id} ${event.type}`)).toEqual([
      "2026-11-26 a start",
      "2026-11-27 e target",
      "2026-11-30 f start",
      "2026-11-30 f target",
      "2026-12-02 b target",
    ]);
    const groups = groupEventsByDay(events);
    expect(groups.map((group) => [group.dayKey, group.events.length])).toEqual([
      ["2026-11-26", 1],
      ["2026-11-27", 1],
      ["2026-11-30", 2],
      ["2026-12-02", 1],
    ]);
  });

  it("counts releases ready to ship", () => {
    const items = [
      makeItem({ id: "ready", status: "ready" }),
      makeItem({ id: "archived", status: "ready", archivedAt: "2026-11-25T00:00:00.000Z" }),
      makeItem({ id: "testing", status: "testing" }),
      makeItem({ id: "campaign", kind: "campaign", status: "live" }),
    ];
    expect(releasesReady(items).map((item) => item.id)).toEqual(["ready"]);
  });
});

describe("decisions and room numbers", () => {
  const decisions = [
    makeDecision({ subjectId: "d1", createdAt: "2026-11-26T08:00:00.000Z" }),
    makeDecision({ subjectId: "d2", urgency: "urgent", deadlineAt: "2026-11-26T12:00:00.000Z" }),
    makeDecision({ subjectId: "d3", deadlineAt: "2026-11-26T10:00:00.000Z" }),
    makeDecision({
      subjectId: "d4",
      department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama", color: null },
    }),
    makeDecision({ subjectId: "d5", department: null, createdAt: "2026-11-26T09:00:00.000Z" }),
  ];

  it("filters a room's decisions by its key", () => {
    expect(decisionsForRoom(decisions, "pazarlama").map((item) => item.subjectId)).toEqual(["d4"]);
  });

  it("puts urgent decisions first, then the ones due soonest, then the newest", () => {
    expect(sortDecisionsByUrgency(decisions).map((item) => item.subjectId)).toEqual(["d2", "d3", "d5", "d1", "d4"]);
    expect(urgentDecisionCount(decisions)).toBe(1);
  });

  it("counts missed answer-by times apart and finds the next one still ahead", () => {
    const now = new Date("2026-11-26T11:00:00.000Z");
    // d3 (10:00) is already past; d2 (12:00) is the next one ahead.
    expect(deadlineSummary(decisions, now)).toEqual({ overdue: 1, next: "2026-11-26T12:00:00.000Z" });
    expect(deadlineSummary(decisions, new Date("2026-11-26T13:00:00.000Z"))).toEqual({ overdue: 2, next: null });
    expect(deadlineSummary(decisions, new Date("2026-11-26T09:00:00.000Z"))).toEqual({
      overdue: 0,
      next: "2026-11-26T10:00:00.000Z",
    });
    expect(deadlineSummary([makeDecision(), makeDecision({ deadlineAt: "not a date" })], now)).toEqual({
      overdue: 0,
      next: null,
    });
  });

  it("counts the decisions that arrived today, in the viewer's own day", () => {
    const now = new Date(2026, 10, 26, 9, 40);
    const at = (year: number, month: number, day: number, hour: number, minute: number) => ({
      createdAt: new Date(year, month, day, hour, minute).toISOString(),
    });
    expect(
      decisionsArrivedToday([at(2026, 10, 26, 0, 5), at(2026, 10, 26, 23, 59), at(2026, 10, 25, 23, 59), at(2026, 10, 27, 0, 0)], now),
    ).toBe(2);
    expect(decisionsArrivedToday([{ createdAt: "not a date" }], now)).toBe(0);
  });

  it("groups my decisions by room, the busiest room first", () => {
    expect(decisionsByRoom(decisions)).toEqual([
      { key: "teknoloji", name: "Teknoloji", color: null, count: 3 },
      { key: null, name: null, color: null, count: 1 },
      { key: "pazarlama", name: "Pazarlama", color: null, count: 1 },
    ]);
  });

  it("lists tasks done per room from the company's once-per-task split, the busiest first", () => {
    // Room stats count a shared task in both rooms; the split counts it once.
    const rooms = [
      makeRoom({ id: "r1", name: "Teknoloji", stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 8, openTasks: 0 } }),
      makeRoom({ id: "r2", name: "Yönetim", stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 1, openTasks: 0 } }),
      makeRoom({ id: "r3", name: "Kreatif", stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 2, openTasks: 0 } }),
    ];
    expect(doneByRoom(rooms, { r1: 7, r2: 0, r3: 2, archived: 4 })).toEqual([
      { id: "r1", name: "Teknoloji", count: 7 },
      { id: "r3", name: "Kreatif", count: 2 },
    ]);
    // An older server without the split shows no breakdown rather than one that adds up to more.
    expect(doneByRoom(rooms, undefined)).toEqual([]);
  });
});

describe("room page", () => {
  it("reads the tab from the address and falls back to the overview", () => {
    expect(parseRoomTab("rules")).toBe("rules");
    expect(parseRoomTab("agents")).toBe("agents");
    // Fork (room info): every room has the information tab.
    expect(parseRoomTab("info")).toBe("info");
    expect(parseRoomTab("nope")).toBe("overview");
    expect(parseRoomTab(null)).toBe("overview");
  });

  // Fork (room info): the overview and the information lead the row in every room; a room's own tabs come next.
  it("puts the information right after the overview and the room's own tabs before the decisions", () => {
    expect(roomPageTabs([])).toEqual(["overview", "info", "decisions", "agents", "rules"]);
    expect(roomPageTabs(["creative", "money"])).toEqual(["overview", "info", "creative", "money", "decisions", "agents", "rules"]);
  });

  it("gives the creative shortcut to rooms that decide creative or design work", () => {
    expect(roomShortcutKeys(makeRoom({ categories: ["design"] }))).toEqual(["creative", "decisionCenter"]);
    expect(roomShortcutKeys(makeRoom({ categories: ["creative"] }))).toEqual(["creative", "decisionCenter"]);
    expect(roomShortcutKeys(makeRoom({ categories: ["technical"] }))).toEqual(["decisionCenter"]);
  });

  it("lets owners, admins, the local board and the room's deciders change rules", () => {
    const room = makeRoom({
      members: [
        { userId: "decider", name: "D", role: "decider" },
        { userId: "member", name: "M", role: "member" },
      ],
    });
    const access = (userId: string, role: string | null, source = "session") => ({
      userId,
      source,
      isInstanceAdmin: false,
      memberships: [{ companyId: "company-1", membershipRole: role, status: "active" }],
    });
    expect(canManageRoomRules(undefined, "company-1", room)).toBeNull();
    expect(canManageRoomRules(access("x", null, "local_implicit"), "company-1", room)).toBe(true);
    expect(canManageRoomRules({ ...access("x", "member"), isInstanceAdmin: true }, "company-1", room)).toBe(true);
    expect(canManageRoomRules(access("x", "owner"), "company-1", room)).toBe(true);
    expect(canManageRoomRules(access("x", "admin"), "company-1", room)).toBe(true);
    expect(canManageRoomRules(access("decider", "member"), "company-1", room)).toBe(true);
    expect(canManageRoomRules(access("member", "member"), "company-1", room)).toBe(false);
    expect(canManageRoomRules(access("x", "owner"), "company-2", room)).toBe(false);
  });
});

describe("time", () => {
  it("formats short durations in both languages", () => {
    expect(formatElapsed(28, "tr")).toBe("28 dk.");
    expect(formatElapsed(28, "en")).toBe("28 min");
    expect(formatElapsed(0.2, "en")).toBe("1 min");
    expect(formatElapsed(160, "tr")).toBe("2 sa. 40 dk.");
    expect(formatElapsed(120, "en")).toBe("2 hr");
    expect(formatElapsed(3000, "en")).toBe("2 days");
  });

  it("measures minutes since a time and formats a day", () => {
    expect(minutesSince("2026-11-26T09:00:00.000Z", new Date("2026-11-26T09:30:00.000Z"))).toBe(30);
    expect(minutesSince(null, TODAY)).toBeNull();
    expect(minutesSince("not a date", TODAY)).toBeNull();
    expect(formatDay(new Date(2026, 10, 28), "tr")).toBe("28 Kas");
    expect(formatDay(new Date(2026, 10, 28), "en")).toBe("Nov 28");
  });

  it("picks the greeting for the time of day", () => {
    expect(greetingPeriod(new Date(2026, 10, 26, 9))).toBe("morning");
    expect(greetingPeriod(new Date(2026, 10, 26, 13))).toBe("afternoon");
    expect(greetingPeriod(new Date(2026, 10, 26, 20))).toBe("evening");
    expect(greetingPeriod(new Date(2026, 10, 26, 3))).toBe("evening");
  });
});

describe("open work by priority", () => {
  it("draws one bar per priority, highest first, relative to the largest count", () => {
    expect(openWorkBars({ byPriority: { critical: 1, high: 4, medium: 2, low: 0 } })).toEqual([
      { priority: "critical", count: 1, percent: 25 },
      { priority: "high", count: 4, percent: 100 },
      { priority: "medium", count: 2, percent: 50 },
      { priority: "low", count: 0, percent: 0 },
    ]);
    expect(openWorkBars({ byPriority: { critical: 0, high: 0, medium: 0, low: 0 } }).map((bar) => bar.percent)).toEqual([0, 0, 0, 0]);
  });

  it("knows the task priorities", () => {
    expect(isOpenWorkPriority("high")).toBe(true);
    expect(isOpenWorkPriority("urgent")).toBe(false);
  });
});

describe("a room's agent tree (owner decision 2026-12-03)", () => {
  const agent = (id: string, name: string, reportsTo: string | null) => ({ id, name, title: null, status: "idle", reportsTo });
  const tech = {
    id: "room-tech",
    leadAgentId: "hot",
    leadAgent: { id: "hot", name: "Head of Technology", title: null, status: "idle" },
    agents: [
      agent("hot", "Head of Technology", "pm"),
      agent("be", "BackendEngineer", "hot"),
      agent("nodeops", "NodeOps", "be"),
      agent("fe", "Frontend Engineer", "hot"),
      agent("ios", "SecurezoneiOS", "fe"),
      agent("stray", "Stray", "mm"),
      agent("lost", "Lost", null),
    ],
  };
  const rooms = [
    { id: "room-yonetim", name: "Yönetim", leadAgentId: "pm", leadAgent: { id: "pm", name: "Project Manager", title: null, status: "idle" } },
    { id: "room-tech", name: "Teknoloji", leadAgentId: "hot", leadAgent: tech.leadAgent },
    { id: "room-mkt", name: "Pazarlama", leadAgentId: "mm", leadAgent: { id: "mm", name: "Marketing Manager", title: null, status: "idle" } },
  ];
  const collator = new Intl.Collator("en-US");

  it("puts the lead on top and each agent under the agent it reports to", () => {
    const rows = roomAgentTree(tech, collator);
    expect(rows.map((row) => `${"-".repeat(row.depth)}${row.agent.name}`)).toEqual([
      "Head of Technology",
      "-BackendEngineer",
      "--NodeOps",
      "-Frontend Engineer",
      "--SecurezoneiOS",
      "Lost",
      "Stray",
    ]);
    const stray = rows.find((row) => row.agent.id === "stray")!;
    expect(stray.managerOutside).toBe(true);
    expect(rows.find((row) => row.agent.id === "lost")!.managerMissing).toBe(true);
    // The lead reports to another room's lead: that is the rule, not a flag.
    expect(rows[0]!.managerOutside).toBe(false);
  });

  it("shows every agent once even when the data has a loop", () => {
    const loop = { ...tech, agents: [agent("hot", "Head", null), agent("a", "A", "b"), agent("b", "B", "a")] };
    expect(roomAgentTree(loop, collator).map((row) => row.agent.id).sort()).toEqual(["a", "b", "hot"]);
  });

  it("offers an agent the room's agents except itself and those under it, and the lead other rooms' leads", () => {
    expect([...roomDescendants(tech, "be")]).toEqual(["nodeops"]);
    expect(managerChoices(tech, "be", rooms).map((choice) => choice.id)).toEqual(["hot", "fe", "ios", "stray", "lost"]);
    expect(managerChoices(tech, "hot", rooms)).toEqual([
      { id: null, name: null },
      { id: "pm", name: "Project Manager", roomName: "Yönetim" },
      { id: "mm", name: "Marketing Manager", roomName: "Pazarlama" },
    ]);
    // A room without a lead also offers "nobody".
    const leaderless = { ...tech, leadAgentId: null, leadAgent: null };
    expect(managerChoices(leaderless, "be", rooms)[0]).toEqual({ id: null, name: null });
  });

  it("names a refused manager by the server's code", () => {
    const refusal = (status: number, body: unknown) => Object.assign(new Error("x"), { status, body });
    expect(managerErrorKey(refusal(422, { code: "room_agent_manager_outside_room" }))).toBe("room_agent_manager_outside_room");
    expect(managerErrorKey(refusal(403, { error: "no" }))).toBe("forbidden");
    expect(managerErrorKey(refusal(422, { error: "Reporting relationship would create cycle" }))).toBe("cycle");
    expect(managerErrorKey(refusal(500, { error: "boom" }))).toBe("generic");
  });
});
