/**
 * Pure helpers for the Building page and the room pages (fork). Everything
 * here is computed from API data; nothing is invented.
 */
import {
  DEPARTMENT_OPEN_WORK_PRIORITIES,
  ROADMAP_TERMINAL_STATUSES,
  type DecisionCenterItem,
  type DepartmentOpenWork,
  type DepartmentMemberSummary,
  type DepartmentStandingRule,
  type DepartmentSummary,
  type RoadmapItemSummary,
} from "@paperclipai/shared";

// ---------------------------------------------------------------------------
// People and agents
// ---------------------------------------------------------------------------

/** Splits a room's people into deciders and team members (who comment but do not decide). */
export function membersByRole(department: Pick<DepartmentSummary, "members">): {
  deciders: DepartmentMemberSummary[];
  members: DepartmentMemberSummary[];
} {
  const deciders: DepartmentMemberSummary[] = [];
  const members: DepartmentMemberSummary[] = [];
  for (const member of department.members) {
    if (member.role === "decider") deciders.push(member);
    else if (member.role === "member") members.push(member);
  }
  return { deciders, members };
}

/** The first word of a person's name, or null when there is no usable name. */
export function firstNameOf(name: string | null | undefined): string | null {
  const trimmed = (name ?? "").trim();
  if (!trimmed || trimmed.includes("@")) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

/** A person's avatar letter: the first letter of the first name. */
export function personInitial(name: string | null | undefined): string {
  const first = firstNameOf(name);
  if (!first) return "?";
  return Array.from(first)[0]!.toLocaleUpperCase();
}

/**
 * A short agent code for its badge: the first letters of two words
 * ("Growth Analyst" → "GA"), else the first two capitals of one word
 * ("BackendEngineer" → "BE"), else its first two letters.
 */
export function agentCode(name: string | null | undefined): string {
  const words = (name ?? "").trim().split(/[\s_-]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length > 1) {
    return words
      .slice(0, 2)
      .map((word) => Array.from(word)[0]!)
      .join("")
      .toLocaleUpperCase();
  }
  const letters = Array.from(words[0]!);
  const capitals = letters.filter((letter) => /\p{Lu}/u.test(letter));
  const code = capitals.length >= 2 ? capitals.slice(0, 2) : letters.filter((letter) => /\p{L}|\p{N}/u.test(letter)).slice(0, 2);
  return (code.length > 0 ? code.join("") : "?").toLocaleUpperCase();
}

export type AgentDisplayStatus = "running" | "idle" | "paused" | "error" | "pending_approval" | "terminated";

/** Maps an agent's stored status (and whether it has a live run) to what the page shows. */
export function agentDisplayStatus(status: string | null | undefined, isRunning = false): AgentDisplayStatus {
  if (isRunning || status === "running") return "running";
  switch (status) {
    case "paused":
      return "paused";
    case "error":
      return "error";
    case "pending_approval":
      return "pending_approval";
    case "terminated":
      return "terminated";
    default:
      return "idle";
  }
}

/** The room's agents, with the room lead added when it is not one of them. */
export function roomAgentsWithLead(
  room: Pick<DepartmentSummary, "agents" | "leadAgent">,
): DepartmentSummary["agents"] {
  const lead = room.leadAgent;
  if (!lead || room.agents.some((agent) => agent.id === lead.id)) return room.agents;
  return [lead, ...room.agents];
}

// ---------------------------------------------------------------------------
// Fork (owner decision 2026-12-03): the agent tree of a room
// ---------------------------------------------------------------------------

type TreeAgent = DepartmentSummary["agents"][number];

/** One row of a room's agent tree: the agent, how deep it sits, and whether its manager is outside the room. */
export interface RoomAgentTreeRow {
  agent: TreeAgent;
  depth: number;
  /** Who it reports to (`reportsTo`), in or outside the room; null: nobody. */
  managerId: string | null;
  /** Its manager is an agent outside this room (the rule wants someone in the room, or another room's lead). */
  managerOutside: boolean;
  /** It reports to nobody although the room has a lead (the rule wants someone in the room). */
  managerMissing: boolean;
}

/**
 * A room's agents as a tree by `reportsTo`: the room lead first, then every agent under the agent of the room it
 * reports to; an agent whose manager is outside the room (or nobody) starts its own branch after the lead's.
 * Branches are ordered by name; a loop in the data cannot hide an agent (each agent shows once).
 */
export function roomAgentTree(
  room: Pick<DepartmentSummary, "agents" | "leadAgent" | "leadAgentId">,
  collator: Pick<Intl.Collator, "compare"> = new Intl.Collator("tr-TR"),
): RoomAgentTreeRow[] {
  const agents = roomAgentsWithLead(room);
  const leadId = room.leadAgentId ?? room.leadAgent?.id ?? null;
  const inRoom = new Set(agents.map((agent) => agent.id));
  const children = new Map<string, TreeAgent[]>();
  const roots: TreeAgent[] = [];
  for (const agent of agents) {
    const manager = agent.reportsTo ?? null;
    if (agent.id !== leadId && manager && inRoom.has(manager) && manager !== agent.id) {
      const list = children.get(manager) ?? [];
      list.push(agent);
      children.set(manager, list);
    } else {
      roots.push(agent);
    }
  }
  const byName = (a: TreeAgent, b: TreeAgent) => collator.compare(a.name, b.name);
  roots.sort((a, b) => (a.id === leadId ? -1 : b.id === leadId ? 1 : byName(a, b)));
  const rows: RoomAgentTreeRow[] = [];
  const seen = new Set<string>();
  const visit = (agent: TreeAgent, depth: number) => {
    if (seen.has(agent.id)) return;
    seen.add(agent.id);
    const managerId = agent.reportsTo ?? null;
    rows.push({
      agent,
      depth,
      managerId,
      managerOutside: agent.id !== leadId && Boolean(managerId && !inRoom.has(managerId)),
      managerMissing: agent.id !== leadId && !managerId && Boolean(leadId),
    });
    for (const child of [...(children.get(agent.id) ?? [])].sort(byName)) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  // Agents caught in a loop of the data (each reports to another of the loop) have no root: show them at the top level.
  for (const agent of agents) if (!seen.has(agent.id)) visit(agent, 0);
  return rows;
}

/** The agents of the room that report to `agentId`, directly or through others. */
export function roomDescendants(room: Pick<DepartmentSummary, "agents" | "leadAgent">, agentId: string): Set<string> {
  const agents = roomAgentsWithLead(room);
  const found = new Set<string>();
  let frontier = [agentId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const agent of agents) {
      if (agent.reportsTo && frontier.includes(agent.reportsTo) && !found.has(agent.id) && agent.id !== agentId) {
        found.add(agent.id);
        next.push(agent.id);
      }
    }
    frontier = next;
  }
  return found;
}

/** One choice of the "Kime bağlı" select: an agent (`id`) or nobody (`id` null). */
export interface ManagerChoice {
  id: string | null;
  name: string | null;
  /** The other room an option comes from (the room lead's choices are other rooms' leads). */
  roomName?: string;
}

/**
 * Who an agent of the room may report to, by the rule the server keeps: an agent reports to an agent of the
 * same room (except itself and the agents under it; to nobody only while the room has no lead); the room lead
 * reports to another active room's lead, or to nobody.
 */
export function managerChoices(
  room: Pick<DepartmentSummary, "id" | "agents" | "leadAgent" | "leadAgentId">,
  agentId: string,
  rooms: ReadonlyArray<Pick<DepartmentSummary, "id" | "name" | "leadAgentId" | "leadAgent">>,
): ManagerChoice[] {
  const leadId = room.leadAgentId ?? room.leadAgent?.id ?? null;
  if (agentId === leadId) {
    const others = rooms
      .filter((entry) => entry.id !== room.id && entry.leadAgentId && entry.leadAgentId !== agentId)
      .map((entry) => ({ id: entry.leadAgentId as string, name: entry.leadAgent?.name ?? null, roomName: entry.name }));
    return [{ id: null, name: null }, ...others];
  }
  const below = roomDescendants(room, agentId);
  const choices: ManagerChoice[] = roomAgentsWithLead(room)
    .filter((agent) => agent.id !== agentId && !below.has(agent.id))
    .map((agent) => ({ id: agent.id, name: agent.name }));
  return leadId ? choices : [{ id: null, name: null }, ...choices];
}

/**
 * The i18n key (under `rooms.agents.managerErrors.`) of a refused manager change, from the server's `code`
 * (the room rule), a loop the agent checks refuse, or the status.
 */
export function managerErrorKey(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  const body = (error as { body?: unknown } | null)?.body as { code?: unknown; error?: unknown } | null | undefined;
  const code = typeof body?.code === "string" ? body.code : null;
  if (
    code === "room_agent_manager_outside_room"
    || code === "room_agent_manager_required"
    || code === "room_lead_manager_not_lead"
    || code === "agent_not_in_room"
  ) {
    return code;
  }
  if (status === 403) return "forbidden";
  const message = typeof body?.error === "string" ? body.error : error instanceof Error ? error.message : "";
  if (status === 422 && /cycle|itself/i.test(message)) return "cycle";
  return "generic";
}

/** Agents that have a run in progress right now. */
export function runningAgentIds(runs: ReadonlyArray<{ agentId: string; status: string }>): Set<string> {
  return new Set(runs.filter((run) => run.status === "running").map((run) => run.agentId));
}

export function countAgentStatuses(statuses: Iterable<AgentDisplayStatus>): Record<AgentDisplayStatus, number> {
  const counts: Record<AgentDisplayStatus, number> = {
    running: 0,
    idle: 0,
    paused: 0,
    error: 0,
    pending_approval: 0,
    terminated: 0,
  };
  for (const status of statuses) counts[status] += 1;
  return counts;
}

// ---------------------------------------------------------------------------
// Calendar days (roadmap dates are plain `YYYY-MM-DD` days, never instants)
// ---------------------------------------------------------------------------

/** Parses `YYYY-MM-DD` as a local calendar day, so no time zone moves it. */
export function parseIsoDay(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** `YYYY-MM-DD` of a local day. */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Whole days from `today` to `date` (0 today, 1 tomorrow, negative in the past). */
export function daysFrom(today: Date, date: Date): number {
  return Math.round((startOfDay(date).getTime() - startOfDay(today).getTime()) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Roadmap (releases and campaigns)
// ---------------------------------------------------------------------------

export function isOpenRoadmapItem(item: Pick<RoadmapItemSummary, "status" | "archivedAt">): boolean {
  return !item.archivedAt && !ROADMAP_TERMINAL_STATUSES.includes(item.status);
}

/**
 * The item's display name: the server's one name for it (a release reads like
 * the label its tasks carry), else its title plus its label when the title
 * does not carry it.
 */
export function roadmapItemName(item: Pick<RoadmapItemSummary, "title" | "label" | "displayLabel">): string {
  if (item.displayLabel?.trim()) return item.displayLabel;
  const label = item.label?.trim();
  if (!label || item.title.includes(label)) return item.title;
  return `${item.title} ${label}`;
}

/** True when the room takes marketing decisions; that room also follows every campaign. */
export function handlesMarketing(room: Pick<DepartmentSummary, "categories">): boolean {
  return room.categories.includes("marketing");
}

/**
 * Releases and campaigns of a room: items assigned to the room, items of the
 * room's products that have no room yet, and (for the marketing room) every campaign.
 */
export function roadmapItemsForRoom(
  room: Pick<DepartmentSummary, "id" | "projects" | "categories">,
  items: readonly RoadmapItemSummary[],
): RoadmapItemSummary[] {
  const projectIds = new Set(room.projects.map((project) => project.id));
  const marketing = handlesMarketing(room);
  return items.filter((item) => {
    if (marketing && item.kind === "campaign") return true;
    const departmentId = item.department?.id ?? item.departmentId;
    if (departmentId) return departmentId === room.id;
    return Boolean(item.projectId && projectIds.has(item.projectId));
  });
}

/**
 * Open releases and campaigns of the room that its page does not already list
 * under the room's products (or, for the marketing room, under all campaigns):
 * items assigned to the room whose product is not in the room's product list,
 * or that have no product. Nearest next day first.
 */
export function roomItemsOutsideProducts(
  room: Pick<DepartmentSummary, "id" | "projects" | "categories">,
  items: readonly RoadmapItemSummary[],
): RoadmapItemSummary[] {
  const projectIds = new Set(room.projects.map((project) => project.id));
  const marketing = handlesMarketing(room);
  return sortOpenItemsByNextDate(
    roadmapItemsForRoom(room, items).filter(
      (item) => !(item.projectId && projectIds.has(item.projectId)) && !(marketing && item.kind === "campaign"),
    ),
  );
}

function compareRoadmapItems(a: RoadmapItemSummary, b: RoadmapItemSummary): number {
  const kindOrder = (item: RoadmapItemSummary) => (item.kind === "release" ? 0 : 1);
  return (
    kindOrder(a) - kindOrder(b)
    || a.sortOrder - b.sortOrder
    || a.createdAt.localeCompare(b.createdAt)
    || a.title.localeCompare(b.title)
  );
}

export interface Milestone {
  type: "start" | "target";
  date: Date;
}

/**
 * The day that matters next for an open item: a release's target day; a
 * campaign's start day until it goes live, then its end day; none while an
 * ended campaign is being measured.
 */
export function nextMilestone(
  item: Pick<RoadmapItemSummary, "kind" | "status" | "startDate" | "targetDate">,
): Milestone | null {
  const start = parseIsoDay(item.startDate);
  const target = parseIsoDay(item.targetDate);
  if (item.kind === "campaign") {
    if (item.status === "measuring") return null;
    if (item.status !== "live" && start) return { type: "start", date: start };
  }
  return target ? { type: "target", date: target } : null;
}

/** Open items, the nearest next day first (a missed one first of all), undated last. */
export function sortOpenItemsByNextDate(items: readonly RoadmapItemSummary[]): RoadmapItemSummary[] {
  return items
    .filter(isOpenRoadmapItem)
    .map((item) => ({ item, date: nextMilestone(item)?.date ?? null }))
    .sort((a, b) => {
      if (a.date && b.date) return a.date.getTime() - b.date.getTime() || compareRoadmapItems(a.item, b.item);
      if (a.date) return -1;
      if (b.date) return 1;
      return compareRoadmapItems(a.item, b.item);
    })
    .map(({ item }) => item);
}

export type RoomHighlight =
  | {
      kind: "item";
      item: RoadmapItemSummary;
      milestone: Milestone | null;
      when: "upcoming" | "overdue" | "undated";
    }
  | { kind: "openTasks"; count: number }
  | { kind: "none" };

/**
 * The one line a room card shows: the open release or campaign whose next day
 * comes first (a missed one first of all), else the number of open tasks.
 */
export function computeRoomHighlight(
  room: Pick<DepartmentSummary, "id" | "projects" | "categories" | "stats">,
  items: readonly RoadmapItemSummary[],
  today: Date,
): RoomHighlight {
  const [next] = sortOpenItemsByNextDate(roadmapItemsForRoom(room, items));
  if (next) {
    const milestone = nextMilestone(next);
    const when = !milestone
      ? "undated"
      : milestone.date.getTime() < startOfDay(today).getTime()
        ? "overdue"
        : "upcoming";
    return { kind: "item", item: next, milestone, when };
  }
  if (room.stats.openTasks > 0) return { kind: "openTasks", count: room.stats.openTasks };
  return { kind: "none" };
}

export interface WeekEvent {
  date: Date;
  dayKey: string;
  type: "start" | "target";
  item: RoadmapItemSummary;
}

/**
 * Open releases and campaigns that start or reach their target date in the
 * `days` days from today (today included), in date order.
 */
export function thisWeekEvents(items: readonly RoadmapItemSummary[], today: Date, days = 7): WeekEvent[] {
  const from = startOfDay(today).getTime();
  const until = addDays(startOfDay(today), days).getTime();
  const events: WeekEvent[] = [];
  for (const item of items) {
    if (!isOpenRoadmapItem(item)) continue;
    for (const type of ["start", "target"] as const) {
      const date = parseIsoDay(type === "start" ? item.startDate : item.targetDate);
      if (!date) continue;
      const time = date.getTime();
      if (time >= from && time < until) events.push({ date, dayKey: dayKey(date), type, item });
    }
  }
  return events.sort(
    (a, b) =>
      a.date.getTime() - b.date.getTime()
      || (a.type === b.type ? 0 : a.type === "start" ? -1 : 1)
      || a.item.title.localeCompare(b.item.title),
  );
}

export function groupEventsByDay(events: readonly WeekEvent[]): Array<{ dayKey: string; date: Date; events: WeekEvent[] }> {
  const groups: Array<{ dayKey: string; date: Date; events: WeekEvent[] }> = [];
  for (const event of events) {
    const last = groups[groups.length - 1];
    if (last && last.dayKey === event.dayKey) last.events.push(event);
    else groups.push({ dayKey: event.dayKey, date: event.date, events: [event] });
  }
  return groups;
}

/** Releases waiting to ship. */
export function releasesReady(items: readonly RoadmapItemSummary[]): RoadmapItemSummary[] {
  return items.filter((item) => item.kind === "release" && item.status === "ready" && !item.archivedAt);
}

// ---------------------------------------------------------------------------
// Decisions and room numbers
// ---------------------------------------------------------------------------

export function decisionsForRoom(items: readonly DecisionCenterItem[], roomKey: string): DecisionCenterItem[] {
  return items.filter((item) => item.department?.key === roomKey);
}

export function urgentDecisionCount(items: readonly DecisionCenterItem[]): number {
  return items.filter((item) => item.urgency === "urgent").length;
}

/** Decisions that arrived today (the viewer's local day), out of the ones still waiting. */
export function decisionsArrivedToday(items: readonly Pick<DecisionCenterItem, "createdAt">[], now: Date): number {
  const today = startOfDay(now).getTime();
  const tomorrow = addDays(startOfDay(now), 1).getTime();
  return items.filter((item) => {
    const time = new Date(item.createdAt).getTime();
    return Number.isFinite(time) && time >= today && time < tomorrow;
  }).length;
}

/**
 * How many decisions are past their answer-by time, and the earliest
 * answer-by time still ahead (null when none is ahead).
 */
export function deadlineSummary(
  items: readonly DecisionCenterItem[],
  now: Date,
): { overdue: number; next: string | null } {
  let overdue = 0;
  let next: { iso: string; time: number } | null = null;
  for (const item of items) {
    if (!item.deadlineAt) continue;
    const time = new Date(item.deadlineAt).getTime();
    if (Number.isNaN(time)) continue;
    if (time < now.getTime()) {
      overdue += 1;
      continue;
    }
    if (!next || time < next.time) next = { iso: item.deadlineAt, time };
  }
  return { overdue, next: next?.iso ?? null };
}

/** Urgent decisions first, then the ones due soonest, then the newest. */
export function sortDecisionsByUrgency(items: readonly DecisionCenterItem[]): DecisionCenterItem[] {
  const due = (item: DecisionCenterItem) => {
    const time = item.deadlineAt ? new Date(item.deadlineAt).getTime() : Number.NaN;
    return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
  };
  return [...items].sort(
    (a, b) =>
      (a.urgency === "urgent" ? 0 : 1) - (b.urgency === "urgent" ? 0 : 1)
      || due(a) - due(b)
      || b.createdAt.localeCompare(a.createdAt),
  );
}

/** People who sit in at least one room. */
export function distinctPeopleCount(departments: readonly Pick<DepartmentSummary, "members">[]): number {
  return new Set(departments.flatMap((department) => department.members.map((member) => member.userId))).size;
}

/** Agents that sit in at least one room (room leads included). */
export function distinctRoomAgentCount(departments: readonly Pick<DepartmentSummary, "agents" | "leadAgent">[]): number {
  return new Set(departments.flatMap((department) => roomAgentsWithLead(department).map((agent) => agent.id))).size;
}

export interface DecisionRoomCount {
  key: string | null;
  name: string | null;
  color: string | null;
  count: number;
}

/** My decisions per room, largest first; decisions with no room are grouped under `key: null`. */
export function decisionsByRoom(items: readonly DecisionCenterItem[]): DecisionRoomCount[] {
  const groups = new Map<string, DecisionRoomCount>();
  for (const item of items) {
    const key = item.department?.key ?? null;
    const mapKey = key ?? "";
    const existing = groups.get(mapKey);
    if (existing) existing.count += 1;
    else {
      groups.set(mapKey, {
        key,
        name: item.department?.name ?? null,
        color: item.department?.color ?? null,
        count: 1,
      });
    }
  }
  return Array.from(groups.values()).sort(
    (a, b) => b.count - a.count || (a.name ?? "").localeCompare(b.name ?? ""),
  );
}

/**
 * Tasks finished in the last 24 hours, per room, from the company totals that
 * count each task in one room only, so the parts never add up to more than
 * the total (room stats can count a task in two rooms). Rooms with none, and
 * an older server without the split, give an empty list.
 */
export function doneByRoom(
  departments: readonly DepartmentSummary[],
  byDepartment: Readonly<Record<string, number>> | null | undefined,
): Array<{ id: string; name: string; count: number }> {
  if (!byDepartment) return [];
  return departments
    .map((department) => ({ id: department.id, name: department.name, count: byDepartment[department.id] ?? 0 }))
    .filter((room) => room.count > 0)
    .sort((a, b) => b.count - a.count);
}

/** Running agents of a room (its lead included): from live runs when known, else the room's own count. */
export function roomRunningCount(
  room: Pick<DepartmentSummary, "agents" | "leadAgent" | "stats">,
  running: ReadonlySet<string> | null,
): number {
  if (!running) return room.stats.runningAgents;
  return roomAgentsWithLead(room).filter((agent) => running.has(agent.id)).length;
}

// ---------------------------------------------------------------------------
// Links and live runs
// ---------------------------------------------------------------------------

/** Link target of an agent page: the URL key when known, else the id (both resolve). */
export function agentHref(agent: { id: string }, urlKey?: string | null): string {
  return `/agents/${urlKey ?? agent.id}`;
}

/** Live runs, working ones first, the longest running first; finished runs are left out. */
export function orderLiveRuns<T extends { status: string; startedAt?: string | null; createdAt: string }>(
  runs: readonly T[],
): T[] {
  const started = (run: T) => new Date(run.startedAt ?? run.createdAt).getTime() || 0;
  return runs
    .filter((run) => run.status === "running" || run.status === "queued")
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "running" ? -1 : 1) || started(a) - started(b));
}

// ---------------------------------------------------------------------------
// Room page
// ---------------------------------------------------------------------------

// Fork (room info, owner 2026-11-30): "info" (Bilgiler) is every room's second tab, right after the overview.
export const ROOM_TABS = ["overview", "info", "decisions", "agents", "rules"] as const;
export type RoomTab = (typeof ROOM_TABS)[number];

export function parseRoomTab(value: string | null | undefined): RoomTab {
  return (ROOM_TABS as readonly string[]).includes(value ?? "") ? (value as RoomTab) : "overview";
}

/** The tabs every room shows before its own tabs: the overview, then the room's information. */
const LEADING_ROOM_TABS: readonly RoomTab[] = ["overview", "info"];

/**
 * The room page's tab row: the overview and the information first, so both sit in the same place in every room; then
 * the room's own tabs in the order given (Kreatif hattı, Para); then the rest of `ROOM_TABS` (decisions, agents, rules).
 */
export function roomPageTabs<T extends string>(ownTabs: readonly T[]): Array<RoomTab | T> {
  return [...LEADING_ROOM_TABS, ...ownTabs, ...ROOM_TABS.filter((tab) => !LEADING_ROOM_TABS.includes(tab))];
}

/** True when the room decides creative or design work (it gets the creative shortcut and the work queue). */
export function decidesCreativeWork(room: Pick<DepartmentSummary, "categories">): boolean {
  return room.categories.includes("creative") || room.categories.includes("design");
}

export type RoomShortcutKey = "creative" | "roadmap" | "decisionCenter";

/** Which shortcuts a room gets, from its data: creative work, products or campaigns. */
export function roomShortcutKeys(room: Pick<DepartmentSummary, "categories" | "projects">): RoomShortcutKey[] {
  const keys: RoomShortcutKey[] = [];
  if (decidesCreativeWork(room)) keys.push("creative");
  if (room.projects.length > 0 || handlesMarketing(room)) keys.push("roadmap");
  keys.push("decisionCenter");
  return keys;
}

/**
 * The room's rules split into switched on (agents follow them) and switched
 * off. `changes` holds the rules added or switched during this visit (keyed by
 * id, with their new `archivedAt`), so a rule moves at once instead of waiting
 * for the room list to refresh. Rules that are on stay oldest first, like the
 * server; rules that are off show the most recently switched off first.
 */
export function partitionRules(
  active: readonly DepartmentStandingRule[],
  archived: readonly DepartmentStandingRule[],
  changes: ReadonlyMap<string, DepartmentStandingRule>,
): { on: DepartmentStandingRule[]; off: DepartmentStandingRule[] } {
  const rules = new Map<string, DepartmentStandingRule>();
  for (const rule of active) rules.set(rule.id, { ...rule, archivedAt: null });
  for (const rule of archived) if (!rules.has(rule.id)) rules.set(rule.id, rule);
  for (const [id, rule] of changes) rules.set(id, rule);
  const on: DepartmentStandingRule[] = [];
  const off: DepartmentStandingRule[] = [];
  for (const rule of rules.values()) (rule.archivedAt ? off : on).push(rule);
  on.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  off.sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));
  return { on, off };
}

/** The parts of the signed-in board's access snapshot that decide rule editing. */
export interface RuleEditorAccess {
  userId: string;
  source: string;
  isInstanceAdmin: boolean;
  memberships?: Array<{ companyId: string; membershipRole: string | null; status: string }>;
}

/**
 * Mirrors the server: company owners and admins (and the local board or an
 * instance admin) or a decider of the room may change its standing rules.
 * Returns null while the access snapshot is unknown; the server stays authoritative.
 */
export function canManageRoomRules(
  access: RuleEditorAccess | null | undefined,
  companyId: string,
  room: Pick<DepartmentSummary, "members">,
): boolean | null {
  if (!access) return null;
  if (access.source === "local_implicit" || access.isInstanceAdmin) return true;
  const membership = access.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  if (membership?.membershipRole === "owner" || membership?.membershipRole === "admin") return true;
  return room.members.some((member) => member.role === "decider" && member.userId === access.userId);
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

export function localeFor(language: string): string {
  return language === "tr" ? "tr-TR" : "en-US";
}

/** "26 Kas" / "Nov 26". */
export function formatDay(date: Date, language: string): string {
  return new Intl.DateTimeFormat(localeFor(language), { day: "numeric", month: "short" }).format(date);
}

/** A short duration such as "28 dk." / "2 sa. 40 dk." / "3 gün". */
export function formatElapsed(minutes: number, language: string): string {
  const locale = localeFor(language);
  const unit = (value: number, name: "minute" | "hour" | "day") =>
    new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "short" }).format(value);
  const whole = Math.max(1, Math.floor(minutes));
  if (whole < 60) return unit(whole, "minute");
  const hours = Math.floor(whole / 60);
  if (hours < 24) {
    const rest = whole % 60;
    return rest > 0 ? `${unit(hours, "hour")} ${unit(rest, "minute")}` : unit(hours, "hour");
  }
  return unit(Math.floor(hours / 24), "day");
}

export function minutesSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  return Math.max(0, (now.getTime() - time) / 60_000);
}

export type GreetingPeriod = "morning" | "afternoon" | "evening";

export function greetingPeriod(date: Date): GreetingPeriod {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}

// ---------------------------------------------------------------------------
// Open work by priority
// ---------------------------------------------------------------------------

export type OpenWorkPriority = (typeof DEPARTMENT_OPEN_WORK_PRIORITIES)[number];

export function isOpenWorkPriority(value: string): value is OpenWorkPriority {
  return (DEPARTMENT_OPEN_WORK_PRIORITIES as readonly string[]).includes(value);
}

/** One bar per priority, highest first; each bar's length is relative to the largest count. */
export function openWorkBars(
  work: Pick<DepartmentOpenWork, "byPriority">,
): Array<{ priority: OpenWorkPriority; count: number; percent: number }> {
  const counts = DEPARTMENT_OPEN_WORK_PRIORITIES.map((priority) => Math.max(0, work.byPriority[priority] ?? 0));
  const max = Math.max(0, ...counts);
  return DEPARTMENT_OPEN_WORK_PRIORITIES.map((priority, index) => ({
    priority,
    count: counts[index]!,
    percent: max > 0 ? Math.round((counts[index]! / max) * 100) : 0,
  }));
}
