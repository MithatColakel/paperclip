import { describe, expect, it } from "vitest";
import type { DecisionCenterItem, DepartmentSummary } from "@paperclipai/shared";
import enCore from "../../../i18n/fork/en/core.json";
import trCore from "../../../i18n/fork/tr/core.json";
import {
  NO_VALUE,
  OWNERS_VALUE,
  activeFilterCount,
  cardsOfTab,
  decisionDetailPath,
  decisionKey,
  decisionRoomKey,
  filterDecisions,
  isOverdue,
  ownerFinanceCardCount,
  parseDecisionListQuery,
  roomOptions,
  roomPowersFor,
  sortDecisions,
  todayCounts,
  typeOptions,
  visibleDecisions,
  writeDecisionListQuery,
} from "./decision-list-model";

const NOW = new Date("2026-11-27T12:00:00.000Z");

function item(id: string, overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: `route-${id}`,
    subjectKind: "interaction",
    subjectId: id,
    kind: "request_confirmation",
    status: "pending",
    issue: { id: `issue-${id}`, identifier: null, title: "Task" },
    title: null,
    summary: null,
    category: "technical",
    department: { id: "room-tech", key: "teknoloji", name: "Tech", color: null },
    card: null,
    urgency: "normal",
    deadlineAt: "2026-11-28T12:00:00.000Z",
    escalated: false,
    deciders: [],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-27T08:00:00.000Z",
    payload: {},
    ...overrides,
  };
}

const marketing = { id: "room-mkt", key: "pazarlama", name: "Marketing", color: null };

function room(key: string, overrides: Partial<DepartmentSummary> = {}): DepartmentSummary {
  return {
    id: `room-${key}`,
    companyId: "company-1",
    key,
    name: key.toUpperCase(),
    description: null,
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    leadAgent: null,
    members: [],
    agents: [],
    projects: [],
    categories: [],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
    ...overrides,
  };
}

describe("the list's address", () => {
  it("reads tab, filters and order, and drops values it does not know", () => {
    expect(parseDecisionListQuery(new URLSearchParams(""))).toEqual({
      tab: "mine",
      room: null,
      type: null,
      urgency: null,
      sort: "urgent",
    });
    expect(
      parseDecisionListQuery(new URLSearchParams("tab=all&room=pazarlama&type=pricing&urgency=overdue&sort=oldest")),
    ).toEqual({ tab: "all", room: "pazarlama", type: "pricing", urgency: "overdue", sort: "oldest" });
    // UI tour B5: "Verdiğim kararlar" is a tab of its own.
    expect(parseDecisionListQuery(new URLSearchParams("tab=history")).tab).toBe("history");
    expect(parseDecisionListQuery(new URLSearchParams("tab=archive&type=money&urgency=soon&sort=random"))).toEqual({
      tab: "mine",
      room: null,
      type: null,
      urgency: null,
      sort: "urgent",
    });
    expect(parseDecisionListQuery(new URLSearchParams(`type=${NO_VALUE}&room=${NO_VALUE}`))).toMatchObject({
      type: NO_VALUE,
      room: NO_VALUE,
    });
  });

  it("opens every room's cards when a room page links to the center", () => {
    expect(parseDecisionListQuery(new URLSearchParams("room=teknoloji")).tab).toBe("all");
    expect(parseDecisionListQuery(new URLSearchParams("room=teknoloji&tab=mine")).tab).toBe("mine");
  });

  it("writes only what differs from the defaults and keeps other parameters", () => {
    const start = new URLSearchParams("foo=1");
    expect(writeDecisionListQuery(start, { type: "design" }).toString()).toBe("foo=1&type=design");
    expect(writeDecisionListQuery(new URLSearchParams("type=design&sort=oldest"), { type: null, sort: "urgent" }).toString()).toBe("");
    // A room filter keeps the tab it was picked on, so reading it back gives the same tab.
    const mineRoom = writeDecisionListQuery(new URLSearchParams(""), { room: "pazarlama" });
    expect(parseDecisionListQuery(mineRoom)).toMatchObject({ tab: "mine", room: "pazarlama" });
    const allTab = writeDecisionListQuery(new URLSearchParams(""), { tab: "all" });
    expect(allTab.toString()).toBe("tab=all");
    expect(writeDecisionListQuery(allTab, { tab: "mine" }).toString()).toBe("");
  });

  it("counts the filters that are set", () => {
    expect(activeFilterCount({ room: null, type: null, urgency: null })).toBe(0);
    expect(activeFilterCount({ room: "teknoloji", type: NO_VALUE, urgency: "urgent" })).toBe(3);
  });
});

describe("filters and order", () => {
  const cards = [
    item("a", { urgency: "urgent", deadlineAt: "2026-11-27T14:00:00.000Z", createdAt: "2026-11-27T11:00:00.000Z" }),
    item("b", { department: marketing, category: "pricing", isMine: false, createdAt: "2026-11-20T08:00:00.000Z" }),
    item("c", { deadlineAt: "2026-11-27T10:00:00.000Z", createdAt: "2026-11-26T08:00:00.000Z" }),
    item("d", { department: null, category: null, deadlineAt: null, createdAt: "2026-11-25T08:00:00.000Z" }),
  ];

  it("splits the tabs by whose card it is", () => {
    expect(cardsOfTab(cards, "mine").map((card) => card.subjectId)).toEqual(["a", "c", "d"]);
    expect(cardsOfTab(cards, "all")).toHaveLength(4);
  });

  it("filters by room, type and urgency, including cards with no room or type", () => {
    const ids = (list: DecisionCenterItem[]) => list.map((card) => card.subjectId);
    expect(ids(filterDecisions(cards, { room: "pazarlama", type: null, urgency: null }, NOW))).toEqual(["b"]);
    expect(ids(filterDecisions(cards, { room: NO_VALUE, type: null, urgency: null }, NOW))).toEqual(["d"]);
    expect(ids(filterDecisions(cards, { room: null, type: NO_VALUE, urgency: null }, NOW))).toEqual(["d"]);
    expect(ids(filterDecisions(cards, { room: null, type: "technical", urgency: null }, NOW))).toEqual(["a", "c"]);
    expect(ids(filterDecisions(cards, { room: null, type: null, urgency: "urgent" }, NOW))).toEqual(["a"]);
    expect(ids(filterDecisions(cards, { room: null, type: null, urgency: "normal" }, NOW))).toEqual(["b", "c", "d"]);
    expect(ids(filterDecisions(cards, { room: null, type: null, urgency: "overdue" }, NOW))).toEqual(["c"]);
  });

  it("puts urgent cards first, then the nearest deadline, then the newest; or the oldest first", () => {
    expect(sortDecisions(cards, "urgent").map((card) => card.subjectId)).toEqual(["a", "c", "b", "d"]);
    expect(sortDecisions(cards, "oldest").map((card) => card.subjectId)).toEqual(["b", "d", "c", "a"]);
    // The input is left as it was.
    expect(cards.map((card) => card.subjectId)).toEqual(["a", "b", "c", "d"]);
  });

  it("shows one tab with its filters and order", () => {
    const query = parseDecisionListQuery(new URLSearchParams("sort=oldest"));
    expect(visibleDecisions(cards, query, NOW).map((card) => card.subjectId)).toEqual(["d", "c", "a"]);
  });

  it("counts what waits for the viewer today, whatever the tab", () => {
    expect(todayCounts(cards, NOW)).toEqual({ waiting: 3, urgent: 1, overdue: 1 });
    expect(isOverdue({ deadlineAt: null }, NOW)).toBe(false);
    expect(isOverdue({ deadlineAt: "not a date" }, NOW)).toBe(false);
  });
});

describe("filter choices and room powers", () => {
  const rooms = [
    room("teknoloji", { categories: ["technical"], standingRules: [{ id: "r1", body: "Kural", createdByUserId: null, createdAt: "" }] }),
    room("pazarlama", {
      categories: ["pricing", "marketing"],
      standingRules: [
        { id: "r2", body: "Açık", createdByUserId: null, createdAt: "" },
        { id: "r3", body: "Kapalı", createdByUserId: null, createdAt: "", archivedAt: "2026-11-20T00:00:00.000Z" },
      ],
    }),
    room("eski", { archivedAt: "2026-11-01T00:00:00.000Z" }),
  ];

  it("lists the open rooms, no room when a card has none, and a stale room from the address", () => {
    const cards = [item("a"), item("b", { department: null })];
    expect(roomOptions(rooms, cards, null)).toEqual([
      { value: "teknoloji", name: "TEKNOLOJI" },
      { value: "pazarlama", name: "PAZARLAMA" },
      { value: NO_VALUE, name: null },
    ]);
    expect(roomOptions(rooms, [item("a")], "silinmis").map((option) => option.value)).toEqual([
      "teknoloji",
      "pazarlama",
      "silinmis",
    ]);
  });

  it("lists the types the cards have in the category order, then no type", () => {
    const cards = [item("a", { category: "pricing" }), item("b", { category: "technical" }), item("c", { category: null })];
    expect(typeOptions(cards, null)).toEqual(["technical", "pricing", NO_VALUE]);
    expect(typeOptions([], "design")).toEqual(["design"]);
  });

  it("gives the filtered room's types and its rules that are on", () => {
    expect(roomPowersFor(rooms, "pazarlama")).toEqual({
      key: "pazarlama",
      name: "PAZARLAMA",
      categories: ["marketing", "pricing"],
      activeRules: 1,
    });
    expect(roomPowersFor(rooms, null)).toBeNull();
    expect(roomPowersFor(rooms, NO_VALUE)).toBeNull();
    expect(roomPowersFor(rooms, "yok")).toBeNull();
  });

  it("names a decision's page and its key", () => {
    expect(decisionDetailPath({ subjectKind: "approval", subjectId: "a1" })).toBe("/decision-center/approval/a1");
    expect(decisionKey({ subjectKind: "interaction", subjectId: "i1" })).toBe("interaction:i1");
  });
});

// Fork (finance, decision 6 of the phase-2 integration): finance cards that go to the company's owners.
describe("the owners' finance cards", () => {
  // A budget request (owners decide), a stop card while no room decides marketing, a connection request.
  const budget = item("budget", { department: null, category: "budget" });
  const stop = item("stop", { department: null, category: "marketing" });
  const connection = item("connection", { department: null, category: "access_security" });
  // Cards with no room that are not owners' finance cards: no route, another type, an approval.
  const unrouted = item("unrouted", { routeId: null, department: null, category: null });
  const unroutedBudget = item("unrouted-budget", { routeId: null, department: null, category: "budget" });
  const other = item("other", { department: null, category: "technical" });
  const approval = item("approval", { subjectKind: "approval", kind: "hire_agent", department: null, category: "budget" });
  // A finance category inside a room stays that room's card.
  const inRoom = item("in-room", { department: marketing, category: "marketing" });

  it("gives each card its room's key, the owners' group or no room", () => {
    expect([budget, stop, connection].map(decisionRoomKey)).toEqual([OWNERS_VALUE, OWNERS_VALUE, OWNERS_VALUE]);
    expect([unrouted, unroutedBudget, other, approval].map(decisionRoomKey)).toEqual([NO_VALUE, NO_VALUE, NO_VALUE, NO_VALUE]);
    expect(decisionRoomKey(inRoom)).toBe("pazarlama");
    expect(decisionRoomKey(item("tech"))).toBe("teknoloji");
  });

  it("filters the owners' group apart from the cards no room got", () => {
    const cards = [budget, unrouted, inRoom, stop, other];
    const ids = (list: DecisionCenterItem[]) => list.map((card) => card.subjectId);
    expect(ids(filterDecisions(cards, { room: OWNERS_VALUE, type: null, urgency: null }, NOW))).toEqual(["budget", "stop"]);
    expect(ids(filterDecisions(cards, { room: NO_VALUE, type: null, urgency: null }, NOW))).toEqual(["unrouted", "other"]);
    expect(ids(filterDecisions(cards, { room: "pazarlama", type: null, urgency: null }, NOW))).toEqual(["in-room"]);
    // The address keeps the group like a room key.
    expect(parseDecisionListQuery(new URLSearchParams(`room=${OWNERS_VALUE}`))).toMatchObject({ tab: "all", room: OWNERS_VALUE });
  });

  it("offers the owners' group after the rooms and before no room, only when it has cards or is picked", () => {
    const rooms = [room("teknoloji"), room("pazarlama")];
    expect(roomOptions(rooms, [item("a"), budget, unrouted], null)).toEqual([
      { value: "teknoloji", name: "TEKNOLOJI" },
      { value: "pazarlama", name: "PAZARLAMA" },
      { value: OWNERS_VALUE, name: null },
      { value: NO_VALUE, name: null },
    ]);
    // Only owners' finance cards: no "Odaya yönlenmemiş" choice.
    expect(roomOptions(rooms, [budget, connection], null).map((option) => option.value)).toEqual(["teknoloji", "pazarlama", OWNERS_VALUE]);
    expect(roomOptions(rooms, [item("a")], null).map((option) => option.value)).toEqual(["teknoloji", "pazarlama"]);
    expect(roomOptions(rooms, [item("a")], OWNERS_VALUE).map((option) => option.value)).toEqual(["teknoloji", "pazarlama", OWNERS_VALUE]);
    expect(roomPowersFor(rooms, OWNERS_VALUE)).toBeNull();
  });

  it("counts the owners' finance cards of the whole list", () => {
    expect(ownerFinanceCardCount([budget, stop, connection, unrouted, unroutedBudget, other, approval, inRoom])).toBe(3);
    expect(ownerFinanceCardCount([])).toBe(0);
  });
});

describe("decision center copy", () => {
  function flatten(value: unknown, prefix = ""): Record<string, string> {
    if (typeof value === "string") return { [prefix]: value };
    return Object.entries(value as Record<string, unknown>).reduce<Record<string, string>>(
      (all, [key, child]) => ({ ...all, ...flatten(child, prefix ? `${prefix}.${key}` : key) }),
      {},
    );
  }

  it("has the same keys and placeholders in Turkish and English", () => {
    const tr = flatten(trCore.decisionCenter);
    const en = flatten(enCore.decisionCenter);
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    const placeholders = (text: string) => [...text.matchAll(/{{(\w+)}}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(tr)) expect(placeholders(tr[key]!), key).toEqual(placeholders(en[key]!));
  });
});
