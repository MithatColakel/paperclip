import {
  DECISION_CATEGORIES,
  DEPARTMENT_COLOR_PALETTE,
  type DecisionCategory,
  type DecisionCenterPerson,
  type DecisionRoutingRow,
  type DepartmentArchiveBlockers,
  type DepartmentMemberRole,
  type DepartmentSummary,
  type DepartmentsResponse,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import type { RoomDetailsPatch } from "../../../api/roomSettings";

/**
 * Settings › Odalar: the room editor's form logic, kept pure so it can be
 * tested without rendering. The server stays authoritative; these rules
 * mirror it so the page can say in advance what a change will do.
 */

export const ROOM_NAME_MAX = 80;
export const ROOM_DESCRIPTION_MAX = 1000;

export type PersonRole = DepartmentMemberRole | "none";

export interface RoomDraft {
  name: string;
  description: string;
  color: string | null;
  leadAgentId: string | null;
  /** userId → role; people not listed are not in the room. */
  members: Record<string, DepartmentMemberRole>;
  agentIds: string[];
  projectIds: string[];
  categories: DecisionCategory[];
  /** 0-based place among the active rooms. */
  position: number;
}

export function draftFromRoom(room: DepartmentSummary, position: number): RoomDraft {
  const members: Record<string, DepartmentMemberRole> = {};
  for (const member of room.members) members[member.userId] = member.role;
  const agentIds = room.agents.map((agent) => agent.id);
  // The lead works in its room even when older data left it off the list.
  if (room.leadAgentId && !agentIds.includes(room.leadAgentId)) agentIds.push(room.leadAgentId);
  return {
    name: room.name,
    description: room.description ?? "",
    color: room.color ?? null,
    leadAgentId: room.leadAgentId ?? null,
    members,
    agentIds,
    projectIds: room.projects.map((project) => project.id),
    categories: DECISION_CATEGORIES.filter((category) => room.categories.includes(category)),
    position,
  };
}

function normalizedDraft(draft: RoomDraft) {
  return {
    ...draft,
    name: draft.name.trim(),
    description: draft.description.trim(),
    members: Object.entries(draft.members).sort(([a], [b]) => a.localeCompare(b)),
    agentIds: [...draft.agentIds].sort(),
    projectIds: [...draft.projectIds].sort(),
    categories: [...draft.categories].sort(),
  };
}

/** The same room setup, whatever the order of lists and surrounding spaces. */
export function draftsEqual(a: RoomDraft, b: RoomDraft): boolean {
  return JSON.stringify(normalizedDraft(a)) === JSON.stringify(normalizedDraft(b));
}

export function setPersonRole(draft: RoomDraft, userId: string, role: PersonRole): RoomDraft {
  const members = { ...draft.members };
  if (role === "none") delete members[userId];
  else members[userId] = role;
  return { ...draft, members };
}

/** The lead also works in the room: choosing one adds it to the room's agents. */
export function setLead(draft: RoomDraft, agentId: string | null): RoomDraft {
  const agentIds = agentId && !draft.agentIds.includes(agentId) ? [...draft.agentIds, agentId] : draft.agentIds;
  return { ...draft, leadAgentId: agentId, agentIds };
}

/** The lead cannot be taken off the room's agents; choose another lead first. */
export function toggleAgent(draft: RoomDraft, agentId: string, checked: boolean): RoomDraft {
  if (!checked && agentId === draft.leadAgentId) return draft;
  const has = draft.agentIds.includes(agentId);
  if (checked === has) return draft;
  return { ...draft, agentIds: checked ? [...draft.agentIds, agentId] : draft.agentIds.filter((id) => id !== agentId) };
}

export function toggleProject(draft: RoomDraft, projectId: string, checked: boolean): RoomDraft {
  const has = draft.projectIds.includes(projectId);
  if (checked === has) return draft;
  return {
    ...draft,
    projectIds: checked ? [...draft.projectIds, projectId] : draft.projectIds.filter((id) => id !== projectId),
  };
}

export function toggleCategory(draft: RoomDraft, category: DecisionCategory, checked: boolean): RoomDraft {
  const has = draft.categories.includes(category);
  if (checked === has) return draft;
  const next = checked ? [...draft.categories, category] : draft.categories.filter((item) => item !== category);
  return { ...draft, categories: DECISION_CATEGORIES.filter((item) => next.includes(item)) };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((item) => set.has(item));
}

/** Moves `id` to `position` (0-based) in `ids`. */
export function placeAt(ids: readonly string[], id: string, position: number): string[] {
  const rest = ids.filter((item) => item !== id);
  const at = Math.max(0, Math.min(position, rest.length));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Moves `id` one place up (-1) or down (+1); the same list when it cannot move. */
export function moveBy(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const index = ids.indexOf(id);
  if (index < 0) return [...ids];
  return placeAt(ids, id, index + delta);
}

export interface RoomChanges {
  details: RoomDetailsPatch | null;
  members: Array<{ userId: string; role: DepartmentMemberRole }> | null;
  agentIds: string[] | null;
  projectIds: string[] | null;
  categories: DecisionCategory[] | null;
  /** Every active room in the new order, when the room's place changed. */
  order: string[] | null;
}

export function roomChanges(room: DepartmentSummary, draft: RoomDraft, roomIds: readonly string[]): RoomChanges {
  const base = draftFromRoom(room, Math.max(0, roomIds.indexOf(room.id)));
  const details: RoomDetailsPatch = {};
  const name = draft.name.trim();
  if (name !== room.name) details.name = name;
  const description = draft.description.trim();
  if (description !== (room.description ?? "")) details.description = description || null;
  if (draft.color !== (room.color ?? null)) details.color = draft.color;
  if (draft.leadAgentId !== (room.leadAgentId ?? null)) details.leadAgentId = draft.leadAgentId;

  const memberEntries = Object.entries(draft.members);
  const baseEntries = Object.entries(base.members);
  const membersChanged =
    memberEntries.length !== baseEntries.length
    || memberEntries.some(([userId, role]) => base.members[userId] !== role);

  const order = draft.position !== base.position ? placeAt(roomIds, room.id, draft.position) : null;
  let agentIds: string[] | null = sameSet(draft.agentIds, base.agentIds) ? null : [...draft.agentIds];
  // The PATCH that sets a new lead also puts it among the room's agents: when that is the only
  // difference, no agent list is sent (the server would change nothing and log nothing).
  if (agentIds && details.leadAgentId && sameSet(draft.agentIds, [...base.agentIds, details.leadAgentId])) agentIds = null;
  return {
    details: Object.keys(details).length > 0 ? details : null,
    members: membersChanged ? memberEntries.map(([userId, role]) => ({ userId, role })) : null,
    agentIds,
    projectIds: sameSet(draft.projectIds, base.projectIds) ? null : [...draft.projectIds],
    categories: sameSet(draft.categories, base.categories) ? null : [...draft.categories],
    order: order && order.join(",") !== roomIds.join(",") ? order : null,
  };
}

export function hasChanges(changes: RoomChanges): boolean {
  return Object.values(changes).some((value) => value !== null);
}

/**
 * Fork (owner decision 2026-12-03): who is editing a room. `admin`: a company owner or admin (every part);
 * `sorumlu`: the room's Responsible person (its name, description, colour, room lead, agents and products);
 * `none`: read-only.
 */
export type RoomEditAccess = "admin" | "sorumlu" | "none";

export function roomEditAccess(input: { canManage: boolean; manageableRoomIds?: readonly string[] | null; roomId: string }): RoomEditAccess {
  if (input.canManage) return "admin";
  return (input.manageableRoomIds ?? []).includes(input.roomId) ? "sorumlu" : "none";
}

/**
 * What a save may send for `access`: a Responsible person never sends people, decision types or the room's
 * place (the server refuses them with 403); read-only sends nothing.
 */
export function allowedRoomChanges(changes: RoomChanges, access: RoomEditAccess): RoomChanges {
  if (access === "admin") return changes;
  if (access === "none") {
    return { details: null, members: null, agentIds: null, projectIds: null, categories: null, order: null };
  }
  return { ...changes, members: null, categories: null, order: null };
}

/**
 * A Responsible person adds only agents and products that are in no other room (moving one between rooms is
 * for owners and admins): true when `currentRoom` is another room and the item is not in this room now.
 */
export function lockedForSorumlu(
  placement: { currentRoom: { id: string } | null; checked: boolean },
  roomId: string,
): boolean {
  return Boolean(placement.currentRoom && placement.currentRoom.id !== roomId && !placement.checked);
}

export type RoomSaveStep = "details" | "members" | "agents" | "projects" | "categories" | "order";

/** A save that stopped part way: `done` lists the steps the server took before `failure`. */
export class RoomSaveError extends Error {
  readonly failure: unknown;
  readonly done: RoomSaveStep[];
  constructor(failure: unknown, done: RoomSaveStep[]) {
    super(failure instanceof Error ? failure.message : "Room save failed");
    this.name = "RoomSaveError";
    this.failure = failure;
    this.done = done;
  }
}

export interface RoomSaveApi {
  updateRoom: (departmentId: string, patch: RoomDetailsPatch) => Promise<unknown>;
  setMembers: (departmentId: string, members: Array<{ userId: string; role: DepartmentMemberRole }>) => Promise<unknown>;
  setAgents: (departmentId: string, agentIds: string[]) => Promise<unknown>;
  setProjects: (departmentId: string, projectIds: string[]) => Promise<unknown>;
  setCategories: (departmentId: string, categories: DecisionCategory[]) => Promise<unknown>;
  reorder: (companyId: string, departmentIds: string[]) => Promise<unknown>;
}

/**
 * Sends only what changed, one call per part, in an order the server accepts:
 * the lead first (the server then puts it among the room's agents), then
 * people, agents, products, decision types and the room's place.
 */
export async function saveRoomChanges(
  input: { companyId: string; roomId: string; changes: RoomChanges },
  roomApi: RoomSaveApi,
): Promise<RoomSaveStep[]> {
  const { companyId, roomId, changes } = input;
  const done: RoomSaveStep[] = [];
  const steps: Array<[RoomSaveStep, (() => Promise<unknown>) | null]> = [
    ["details", changes.details ? () => roomApi.updateRoom(roomId, changes.details!) : null],
    ["members", changes.members ? () => roomApi.setMembers(roomId, changes.members!) : null],
    ["agents", changes.agentIds ? () => roomApi.setAgents(roomId, changes.agentIds!) : null],
    ["projects", changes.projectIds ? () => roomApi.setProjects(roomId, changes.projectIds!) : null],
    ["categories", changes.categories ? () => roomApi.setCategories(roomId, changes.categories!) : null],
    ["order", changes.order ? () => roomApi.reorder(companyId, changes.order!) : null],
  ];
  for (const [step, run] of steps) {
    if (!run) continue;
    try {
      await run();
    } catch (error) {
      throw new RoomSaveError(error, done);
    }
    done.push(step);
  }
  return done;
}

export type DraftProblem =
  | { field: "name"; key: "nameRequired" | "nameTooLong" }
  | { field: "description"; key: "descriptionTooLong" }
  | { field: "members"; key: "memberInactive" | "deciderCannotDecide"; names: string[] };

/**
 * What stops saving. `activeUserIds`: the company's active members (the user
 * directory); a person who left the company must be taken out of the room.
 * `cannotDecide`: people whose company role cannot decide (viewers); they may
 * be members, not deciders (the server refuses with `decider_cannot_decide`).
 */
export function validateDraft(
  draft: RoomDraft,
  input: { activeUserIds: ReadonlySet<string>; nameOf: (userId: string) => string; cannotDecide?: ReadonlySet<string> },
): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const name = draft.name.trim();
  if (!name) problems.push({ field: "name", key: "nameRequired" });
  else if (name.length > ROOM_NAME_MAX) problems.push({ field: "name", key: "nameTooLong" });
  if (draft.description.trim().length > ROOM_DESCRIPTION_MAX) problems.push({ field: "description", key: "descriptionTooLong" });
  const inactive = Object.keys(draft.members).filter((userId) => !input.activeUserIds.has(userId));
  if (inactive.length > 0) problems.push({ field: "members", key: "memberInactive", names: inactive.map(input.nameOf) });
  const viewers = Object.entries(draft.members)
    .filter(([userId, role]) => role === "decider" && input.activeUserIds.has(userId) && input.cannotDecide?.has(userId))
    .map(([userId]) => userId);
  if (viewers.length > 0) problems.push({ field: "members", key: "deciderCannotDecide", names: viewers.map(input.nameOf) });
  return problems;
}

export function deciderCount(draft: RoomDraft): number {
  return Object.values(draft.members).filter((role) => role === "decider").length;
}

/**
 * Deciders who can answer: still in the company and not viewers. A room with
 * none sends its decisions to the owners (the server's rule).
 */
export function answeringDeciderCount(
  draft: RoomDraft,
  input: { activeUserIds: ReadonlySet<string>; cannotDecide?: ReadonlySet<string> },
): number {
  return Object.entries(draft.members).filter(
    ([userId, role]) => role === "decider" && input.activeUserIds.has(userId) && !input.cannotDecide?.has(userId),
  ).length;
}

/** The i18n key (under `companyRoles.`) of a company role. */
export function companyRoleKey(role: string | null | undefined): "owner" | "admin" | "operator" | "viewer" | "member" | "other" {
  switch (role) {
    case "owner":
    case "admin":
    case "operator":
    case "viewer":
    case "member":
      return role;
    default:
      return "other";
  }
}

/**
 * Nobody new gets a decision left unanswered: the owners decide it already
 * (a room without deciders, or every owner is one of its deciders). The
 * escalation only adds owners who are not deciders yet.
 */
export function escalationAddsNobody(
  row: Pick<DecisionRoutingRow, "decidedBy" | "deciders">,
  owners: readonly DecisionCenterPerson[],
): boolean {
  // Fork (2026-12-03, one rule): a type no room holds goes to the owners too.
  if (row.decidedBy === "owners" || row.decidedBy === "unrouted") return true;
  if (row.decidedBy !== "room" || owners.length === 0) return false;
  const deciders = new Set(row.deciders.map((person) => person.userId));
  return owners.every((owner) => deciders.has(owner.userId));
}

type RoomRef = { id: string; name: string };

function roomRef(room: Pick<DepartmentSummary, "id" | "name">): RoomRef {
  return { id: room.id, name: room.name };
}

/**
 * What saving does to a decision type of this room:
 * - `kept`: it stays here; `takenIn`: it leaves `from` for this room;
 *   `claimed`: it had no room and this room decides it from now on;
 * - `released`: it leaves this room and then has no room;
 * - `elsewhere`: another room (`from`) keeps it; `free`: no room has it.
 */
export type CategoryHint =
  | { kind: "kept" }
  | { kind: "takenIn"; from: RoomRef }
  | { kind: "claimed" }
  | { kind: "released" }
  | { kind: "elsewhere"; from: RoomRef }
  | { kind: "free" };

export function categoryHint(
  category: DecisionCategory,
  draft: RoomDraft,
  roomId: string,
  list: Pick<DepartmentsResponse, "departments" | "categoryRoutes">,
): CategoryHint {
  const ownerId = list.categoryRoutes[category] ?? null;
  const owner = ownerId ? list.departments.find((room) => room.id === ownerId) ?? null : null;
  const checked = draft.categories.includes(category);
  if (checked) {
    if (owner?.id === roomId) return { kind: "kept" };
    if (owner) return { kind: "takenIn", from: roomRef(owner) };
    return { kind: "claimed" };
  }
  if (owner?.id === roomId) return { kind: "released" };
  if (owner) return { kind: "elsewhere", from: roomRef(owner) };
  return { kind: "free" };
}

/** Where an agent is now and what the draft does with it. */
export interface AgentPlacement {
  /** The active room it works in now (another room or this one), if any. */
  currentRoom: RoomRef | null;
  /** Another active room it leads: it cannot join or lead this room. */
  leadsOtherRoom: RoomRef | null;
  checked: boolean;
  isLead: boolean;
  /** Saving takes it out of `currentRoom`. */
  movesIn: boolean;
  /** Saving takes it out of this room. */
  leaves: boolean;
}

export function agentPlacement(
  agentId: string,
  draft: RoomDraft,
  room: Pick<DepartmentSummary, "id" | "agents" | "leadAgentId">,
  list: Pick<DepartmentsResponse, "departments">,
): AgentPlacement {
  const current = list.departments.find(
    (entry) => entry.agents.some((agent) => agent.id === agentId) || (entry.leadAgentId === agentId && entry.id === room.id),
  );
  const leads = list.departments.find((entry) => entry.id !== room.id && entry.leadAgentId === agentId) ?? null;
  const checked = draft.agentIds.includes(agentId);
  const inRoomNow = room.agents.some((agent) => agent.id === agentId) || room.leadAgentId === agentId;
  return {
    currentRoom: current ? roomRef(current) : null,
    leadsOtherRoom: leads ? roomRef(leads) : null,
    checked,
    isLead: draft.leadAgentId === agentId,
    movesIn: checked && !inRoomNow && Boolean(current && current.id !== room.id),
    leaves: !checked && inRoomNow,
  };
}

export interface ProjectPlacement {
  currentRoom: RoomRef | null;
  checked: boolean;
  movesIn: boolean;
  leaves: boolean;
}

export function projectPlacement(
  projectId: string,
  draft: RoomDraft,
  room: Pick<DepartmentSummary, "id" | "projects">,
  list: Pick<DepartmentsResponse, "departments">,
): ProjectPlacement {
  const current = list.departments.find((entry) => entry.projects.some((project) => project.id === projectId));
  const checked = draft.projectIds.includes(projectId);
  const inRoomNow = room.projects.some((project) => project.id === projectId);
  return {
    currentRoom: current ? roomRef(current) : null,
    checked,
    movesIn: checked && !inRoomNow && Boolean(current && current.id !== room.id),
    leaves: !checked && inRoomNow,
  };
}

/**
 * How the archive dialog answers, from the server's list of what the room
 * holds (`GET /departments/:id/archive-blockers`): decision types must go to
 * another room first (the owner chooses where); other work only warns and can
 * be archived anyway (it stays attached and comes back with the room).
 */
export type ArchivePlan =
  | { kind: "moveTypesFirst"; categories: DecisionCategory[] }
  | { kind: "warn"; blockers: DepartmentArchiveBlockers }
  | { kind: "ready" };

export function archivePlan(blockers: DepartmentArchiveBlockers): ArchivePlan {
  if (blockers.categories.length > 0) return { kind: "moveTypesFirst", categories: blockers.categories };
  const holds =
    blockers.agents.length > 0
    || blockers.projects.length > 0
    || blockers.roadmapItems.length > 0
    || blockers.openTasks > 0
    || blockers.pendingDecisions > 0;
  return holds ? { kind: "warn", blockers } : { kind: "ready" };
}

/** Blockers the server sent with a 409 `department_not_empty`, when the error carries them. */
export function blockersFromError(error: unknown): DepartmentArchiveBlockers | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const body = error.body as { code?: unknown; details?: { blockers?: unknown } } | null;
  if (body?.code !== "department_not_empty") return null;
  const blockers = body.details?.blockers as Partial<DepartmentArchiveBlockers> | undefined;
  if (!blockers || typeof blockers !== "object") return null;
  return {
    categories: Array.isArray(blockers.categories) ? blockers.categories : [],
    agents: Array.isArray(blockers.agents) ? blockers.agents : [],
    projects: Array.isArray(blockers.projects) ? blockers.projects : [],
    roadmapItems: Array.isArray(blockers.roadmapItems) ? blockers.roadmapItems : [],
    openTasks: typeof blockers.openTasks === "number" ? blockers.openTasks : 0,
    pendingDecisions: typeof blockers.pendingDecisions === "number" ? blockers.pendingDecisions : 0,
  };
}

/**
 * The i18n key (under `roomSettings.errors.`) and values for a failed change,
 * from the server's stable `code`; a plain fallback when there is none.
 */
export function errorText(error: unknown): { key: string; values?: Record<string, string | number> } {
  if (!(error instanceof ApiError)) return { key: "generic" };
  const body = error.body as { code?: unknown; details?: { params?: Record<string, unknown> } } | null;
  const code = typeof body?.code === "string" ? body.code : null;
  const params = body?.details?.params ?? {};
  switch (code) {
    case "agent_leads_other_room":
      return {
        key: "agentLeadsOtherRoom",
        values: { agent: String(params.agentName ?? ""), room: String(params.departmentName ?? "") },
      };
    case "department_not_empty":
      return { key: "notEmpty" };
    case "department_archived":
      return { key: "archived" };
    case "room_order_stale":
      return { key: "orderStale" };
    case "room_order_invalid":
      return { key: "orderInvalid" };
    case "member_not_active":
      return { key: "memberInactive" };
    case "decider_cannot_decide":
      return {
        key: "deciderCannotDecide",
        values: { names: Array.isArray(params.names) ? params.names.map(String).join(", ") : "" },
      };
    case "agent_not_in_company":
    case "project_not_in_company":
      return { key: "notInCompany" };
    case "department_key_taken":
      return { key: "keyTaken" };
    // Fork (2026-12-03): a room's Responsible person changes only that room, and only what is in no other room.
    case "room_manage_forbidden":
      return { key: "roomManageForbidden" };
    case "room_agent_in_other_room":
      return { key: "agentInOtherRoom" };
    case "room_project_in_other_room":
      return { key: "projectInOtherRoom" };
    case "room_agent_manager_outside_room":
      return { key: "managerOutsideRoom" };
    case "room_agent_manager_required":
      return { key: "managerRequired" };
    case "room_lead_manager_not_lead":
      return { key: "leadManagerNotLead" };
    case "agent_not_in_room":
      return { key: "agentNotInRoom" };
    default:
      break;
  }
  if (error.status === 403) return { key: "forbidden" };
  if (error.status === 404) return { key: "notFound" };
  return { key: "generic" };
}

/** The palette, plus a room's own colour when it was set outside it (through the API). */
export function colorChoices(current: string | null): Array<{ key: string; value: string }> {
  const palette: Array<{ key: string; value: string }> = DEPARTMENT_COLOR_PALETTE.map((entry) => ({ ...entry }));
  if (current && !palette.some((entry) => entry.value.toLowerCase() === current.toLowerCase())) {
    palette.push({ key: "current", value: current });
  }
  return palette;
}

/** The first palette colour no active room uses yet, for a new room. */
export function suggestColor(rooms: ReadonlyArray<{ color: string | null }>): string {
  const used = new Set(rooms.map((room) => room.color?.toLowerCase()).filter(Boolean));
  return (DEPARTMENT_COLOR_PALETTE.find((entry) => !used.has(entry.value.toLowerCase())) ?? DEPARTMENT_COLOR_PALETTE[0]).value;
}

/** Distinct agents across the rooms (a lead counts once). */
export function roomAgentCount(rooms: ReadonlyArray<Pick<DepartmentSummary, "agents" | "leadAgentId">>): number {
  const ids = new Set<string>();
  for (const room of rooms) {
    for (const agent of room.agents) ids.add(agent.id);
    if (room.leadAgentId) ids.add(room.leadAgentId);
  }
  return ids.size;
}
