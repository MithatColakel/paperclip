import {
  DECISION_CATEGORIES,
  type DecisionCategory,
  type DecisionCenterItem,
  type DepartmentSummary,
} from "@paperclipai/shared";
// Fork (finance): finance cards that go to the company's owners form a group of their own (decision 6, phase 2).
import { financeCardForOwners } from "../finance/history-model";

/**
 * Karar merkezi list (fork, UI tour B3): tabs, filters and order, kept in the
 * address bar (`?tab=&room=&type=&urgency=&sort=`) so a room page can open the
 * center already filtered. Everything is filtered in the browser: the server
 * sends at most 500 questions and 200 approvals.
 */

/** "Bana gelenler", "Tüm odalar" and (UI tour B5) "Verdiğim kararlar" (`?tab=history`, with `days`). */
export const DECISION_LIST_TABS = ["mine", "all", "history"] as const;
export type DecisionListTab = (typeof DECISION_LIST_TABS)[number];

/** The tabs that list open cards (the history tab lists answered decisions instead). */
export function isCardTab(tab: DecisionListTab): tab is "mine" | "all" {
  return tab !== "history";
}

export const DECISION_URGENCY_FILTERS = ["urgent", "normal", "overdue"] as const;
export type DecisionUrgencyFilter = (typeof DECISION_URGENCY_FILTERS)[number];

export const DECISION_SORTS = ["urgent", "oldest"] as const;
export type DecisionSort = (typeof DECISION_SORTS)[number];

/** Filter value for cards no room got (`room=_none`) or that have no type (`type=_none`); room keys never start with "_". */
export const NO_VALUE = "_none";

/**
 * Fork (finance, decision 6 of the phase-2 integration): the room filter's value (`room=_owners`) for the finance cards
 * that go to the company's owners: budget, overrun and connection cards, and a stop card while no room decides
 * marketing. Their route names no room, so without this group they would read "Odaya yönlenmemiş"; they read
 * "Sahip kararları" in the list, the rail and the room filter.
 */
export const OWNERS_VALUE = "_owners";

/** The room filter's key of a card: its room, the owners' group for a finance card sent to the owners, else NO_VALUE. */
export function decisionRoomKey(item: DecisionCenterItem): string {
  if (item.department) return item.department.key;
  // Fork (finance, decision 6): the owners' finance cards are not "no room".
  return financeCardForOwners(item) ? OWNERS_VALUE : NO_VALUE;
}

/**
 * Fork (finance, decision 6): how many cards of the whole list are finance cards for the owners. The server counts them
 * in `counts.unrouted` (no room); the rail lists them as "Sahip kararları" and leaves the rest as "Odaya yönlenmemiş".
 */
export function ownerFinanceCardCount(items: readonly DecisionCenterItem[]): number {
  return items.filter((item) => decisionRoomKey(item) === OWNERS_VALUE).length;
}

export interface DecisionListQuery {
  tab: DecisionListTab;
  /** A room key, NO_VALUE, or null for every room. */
  room: string | null;
  type: DecisionCategory | typeof NO_VALUE | null;
  urgency: DecisionUrgencyFilter | null;
  sort: DecisionSort;
}

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/**
 * Reads the list's state from the address. A room filter without a tab opens
 * "Tüm odalar": a room page's link shows the room's cards, not only the
 * viewer's own.
 */
export function parseDecisionListQuery(params: URLSearchParams): DecisionListQuery {
  const rawRoom = params.get("room");
  const room = rawRoom && rawRoom.trim().length > 0 ? rawRoom.trim() : null;
  const tab = pick(params.get("tab"), DECISION_LIST_TABS) ?? (room ? "all" : "mine");
  return {
    tab,
    room,
    type: pick(params.get("type"), [...DECISION_CATEGORIES, NO_VALUE] as const),
    urgency: pick(params.get("urgency"), DECISION_URGENCY_FILTERS),
    sort: pick(params.get("sort"), DECISION_SORTS) ?? "urgent",
  };
}

/**
 * The address for a changed list state. Defaults are left out, other
 * parameters are kept, and the tab is written whenever a room is filtered, so
 * reading it back gives the same tab.
 */
export function writeDecisionListQuery(current: URLSearchParams, patch: Partial<DecisionListQuery>): URLSearchParams {
  const next = { ...parseDecisionListQuery(current), ...patch };
  const params = new URLSearchParams(current);
  const set = (key: string, value: string | null) => {
    if (value === null) params.delete(key);
    else params.set(key, value);
  };
  set("room", next.room);
  set("tab", next.room !== null || next.tab !== "mine" ? next.tab : null);
  set("type", next.type);
  set("urgency", next.urgency);
  set("sort", next.sort === "urgent" ? null : next.sort);
  return params;
}

/** How many filters (room, type, urgency) are set. */
export function activeFilterCount(query: Pick<DecisionListQuery, "room" | "type" | "urgency">): number {
  return [query.room, query.type, query.urgency].filter((value) => value !== null).length;
}

export function isOverdue(item: Pick<DecisionCenterItem, "deadlineAt">, now: Date): boolean {
  if (!item.deadlineAt) return false;
  const deadline = Date.parse(item.deadlineAt);
  return Number.isFinite(deadline) && deadline < now.getTime();
}

/** The cards of one tab: "Bana gelenler" is the viewer's own; "Tüm odalar" is every card. */
export function cardsOfTab(items: readonly DecisionCenterItem[], tab: DecisionListTab): DecisionCenterItem[] {
  return tab === "mine" ? items.filter((item) => item.isMine) : [...items];
}

export function filterDecisions(
  items: readonly DecisionCenterItem[],
  query: Pick<DecisionListQuery, "room" | "type" | "urgency">,
  now: Date,
): DecisionCenterItem[] {
  return items.filter((item) => {
    if (query.room !== null) {
      // Fork (finance, decision 6): the owners' finance cards answer to OWNERS_VALUE, not NO_VALUE.
      const roomKey = decisionRoomKey(item);
      if (roomKey !== query.room) return false;
    }
    if (query.type !== null && (item.category ?? NO_VALUE) !== query.type) return false;
    if (query.urgency === "urgent" && item.urgency !== "urgent") return false;
    if (query.urgency === "normal" && item.urgency !== "normal") return false;
    if (query.urgency === "overdue" && !isOverdue(item, now)) return false;
    return true;
  });
}

function created(item: DecisionCenterItem): number {
  const value = Date.parse(item.createdAt);
  return Number.isFinite(value) ? value : 0;
}

function deadline(item: DecisionCenterItem): number {
  const value = item.deadlineAt ? Date.parse(item.deadlineAt) : Number.NaN;
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

/**
 * "Önce acil": urgent cards first, then the nearest deadline, then the newest
 * (the server's order). "Önce eski": the longest-waiting card first.
 */
export function sortDecisions(items: readonly DecisionCenterItem[], sort: DecisionSort): DecisionCenterItem[] {
  const sorted = [...items];
  if (sort === "oldest") {
    sorted.sort((a, b) => created(a) - created(b) || a.subjectId.localeCompare(b.subjectId));
    return sorted;
  }
  sorted.sort((a, b) => {
    if (a.urgency !== b.urgency) return a.urgency === "urgent" ? -1 : 1;
    const ad = deadline(a);
    const bd = deadline(b);
    // A card without a deadline comes after every card with one.
    if (ad !== bd) return ad < bd ? -1 : 1;
    return created(b) - created(a) || a.subjectId.localeCompare(b.subjectId);
  });
  return sorted;
}

/** The cards one tab shows with its filters and order. */
export function visibleDecisions(items: readonly DecisionCenterItem[], query: DecisionListQuery, now: Date): DecisionCenterItem[] {
  return sortDecisions(filterDecisions(cardsOfTab(items, query.tab), query, now), query.sort);
}

export interface DecisionTodayCounts {
  /** Cards waiting for the viewer. */
  waiting: number;
  urgent: number;
  overdue: number;
}

/** "Bugün": what waits for the viewer (their own cards), whatever the tab or filters. */
export function todayCounts(items: readonly DecisionCenterItem[], now: Date): DecisionTodayCounts {
  const mine = items.filter((item) => item.isMine);
  return {
    waiting: mine.length,
    urgent: mine.filter((item) => item.urgency === "urgent").length,
    overdue: mine.filter((item) => isOverdue(item, now)).length,
  };
}

export interface DecisionRoomOption {
  value: string;
  /** A room's name; null for NO_VALUE ("Odaya yönlenmemiş") and, fork (finance), OWNERS_VALUE ("Sahip kararları"). */
  name: string | null;
}

/**
 * The room filter's choices: the company's open rooms in their order, then
 * the owners' finance cards (fork, finance decision 6), then "no room" when a
 * card has none, and a room the address names that is no longer listed (so a
 * stale link still shows what is filtered).
 */
export function roomOptions(
  departments: readonly Pick<DepartmentSummary, "key" | "name" | "archivedAt">[],
  items: readonly DecisionCenterItem[],
  selected: string | null,
): DecisionRoomOption[] {
  const options: DecisionRoomOption[] = departments
    .filter((department) => !department.archivedAt)
    .map((department) => ({ value: department.key, name: department.name }));
  const known = new Set(options.map((option) => option.value));
  for (const item of items) {
    if (item.department && !known.has(item.department.key)) {
      known.add(item.department.key);
      options.push({ value: item.department.key, name: item.department.name });
    }
  }
  // Fork (finance, decision 6): finance cards that go to the owners are a choice of their own, not "no room".
  if (items.some((item) => decisionRoomKey(item) === OWNERS_VALUE) || selected === OWNERS_VALUE) {
    options.push({ value: OWNERS_VALUE, name: null });
    known.add(OWNERS_VALUE);
  }
  if (items.some((item) => decisionRoomKey(item) === NO_VALUE) || selected === NO_VALUE) {
    options.push({ value: NO_VALUE, name: null });
    known.add(NO_VALUE);
  }
  if (selected !== null && !known.has(selected)) options.push({ value: selected, name: selected });
  return options;
}

/** The type filter's choices: the types the cards have, in the fixed category order, then "no type". */
export function typeOptions(
  items: readonly DecisionCenterItem[],
  selected: DecisionListQuery["type"],
): Array<DecisionCategory | typeof NO_VALUE> {
  const present = new Set<string>(items.map((item) => item.category ?? NO_VALUE));
  if (selected !== null) present.add(selected);
  const options: Array<DecisionCategory | typeof NO_VALUE> = DECISION_CATEGORIES.filter((category) => present.has(category));
  if (present.has(NO_VALUE)) options.push(NO_VALUE);
  return options;
}

export interface RoomPowers {
  key: string;
  name: string;
  /** The types routed to the room. */
  categories: DecisionCategory[];
  /** Standing rules the room's agents follow now. */
  activeRules: number;
}

/** The filtered room's powers ("Teknoloji yetkileri"); null when no single room is filtered. */
export function roomPowersFor(
  departments: readonly Pick<DepartmentSummary, "key" | "name" | "categories" | "standingRules" | "archivedAt">[],
  room: string | null,
): RoomPowers | null {
  // Fork (finance, decision 6): the owners' group is not a room and has no powers to show.
  if (room === null || room === NO_VALUE || room === OWNERS_VALUE) return null;
  const department = departments.find((entry) => entry.key === room);
  if (!department) return null;
  return {
    key: department.key,
    name: department.name,
    categories: DECISION_CATEGORIES.filter((category) => department.categories.includes(category)),
    activeRules: department.standingRules.filter((rule) => !rule.archivedAt).length,
  };
}

/** The detail page of one decision (B4). */
export function decisionDetailPath(item: Pick<DecisionCenterItem, "subjectKind" | "subjectId">): string {
  return `/decision-center/${item.subjectKind}/${encodeURIComponent(item.subjectId)}`;
}

/** A card's stable key in lists and keyboard focus. */
export function decisionKey(item: Pick<DecisionCenterItem, "subjectKind" | "subjectId">): string {
  return `${item.subjectKind}:${item.subjectId}`;
}
