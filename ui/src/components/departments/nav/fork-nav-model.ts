import type { DepartmentSummary } from "@paperclipai/shared";
import type { CurrentBoardAccess } from "../../../api/access";
import { chatViewerRoles } from "../chat/chat-entry";

/**
 * Fork (UI tour A2, UX list A): the rules of the fork's left menu, kept free of
 * React so every role and company shape can be tested.
 */

/**
 * "Gelen kutusu" stays in the menu for now: whether it leaves is an open
 * question for the owner. `false` removes the row (and its phone tab).
 */
export const FORK_NAV_SHOW_INBOX: boolean = true;

/** Who is looking at the menu, as the menu sees it. */
export type ForkMenuRole = "owner" | "admin" | "decider" | "member";

/** Owners and admins get the full menu; everyone else the simple one, unless they chose otherwise. */
export type ForkMenuMode = "simple" | "full";

type RoomPeople = Pick<DepartmentSummary, "members">;

/**
 * The viewer's role from the board access snapshot (`GET /cli-auth/me`) and the
 * rooms: the local trusted board counts as the owner, an instance admin as an
 * admin, a person who decides in any room as a decider (the chat lane's rule,
 * `chatViewerRoles`, with the owner told apart). Null while unknown.
 */
export function forkMenuRole(
  access: Pick<CurrentBoardAccess, "userId" | "source" | "isInstanceAdmin" | "memberships"> | null | undefined,
  companyId: string | null | undefined,
  rooms: readonly RoomPeople[],
): ForkMenuRole | null {
  if (!access || !companyId) return null;
  if (access.source === "local_implicit") return "owner";
  const membership = access.memberships?.find((entry) => entry.companyId === companyId && entry.status === "active");
  if (membership?.membershipRole === "owner") return "owner";
  const { isOwnerOrAdmin, isDecider } = chatViewerRoles(access, companyId, rooms);
  if (isOwnerOrAdmin) return "admin";
  return isDecider ? "decider" : "member";
}

export function isOwnerOrAdminRole(role: ForkMenuRole | null): boolean {
  return role === "owner" || role === "admin";
}

/**
 * The role the menu is built for. When the access read failed, the menu is the
 * owner's (as Paperclip's menu offered every page to everyone): the menu only
 * decides what to offer, and the server still decides what opens.
 */
export function menuRoleOf(role: ForkMenuRole | null, accessFailed: boolean): ForkMenuRole | null {
  return role ?? (accessFailed ? "owner" : null);
}

export function defaultMenuMode(role: ForkMenuRole | null): ForkMenuMode {
  return isOwnerOrAdminRole(role) ? "full" : "simple";
}

/** The person's own choice wins; without one the role decides. */
export function effectiveMenuMode(role: ForkMenuRole | null, choice: ForkMenuMode | null): ForkMenuMode {
  return choice ?? defaultMenuMode(role);
}

/** The rooms the person works in (as a decider or a member), in the company's room order. */
export function roomsOfPerson<R extends RoomPeople>(rooms: readonly R[], userId: string | null | undefined): R[] {
  if (!userId) return [];
  return rooms.filter((room) => room.members.some((member) => member.userId === userId));
}

/** Rows of the menu's first group, in order. Fork (finance): "finance" follows "roadmap" (doc/business-finance.md §11.2). */
export type ForkMenuRow =
  | "decisionCenter"
  /** Fork (Talepler, 2026-12-04): the people's request board, in both menus right under Karar merkezi. */
  | "requests"
  | "building"
  | "roadmap"
  | "finance"
  | "agentWork"
  | "inbox"
  | "creative"
  | "routines"
  | "chat"
  | "plugins";

export type ForkMenuRooms<R> =
  /** Each room with its pending decisions. */
  | { kind: "list"; rooms: R[] }
  /** No rooms yet: owners and admins get "Odaları kur". */
  | { kind: "setup" }
  /** No rooms yet: everyone else reads that they are not set up. */
  | { kind: "notSetUp" }
  /** Nothing to show (still loading, or the person works in no room). */
  | { kind: "none" };

export interface ForkMenuInput<R extends RoomPeople> {
  role: ForkMenuRole | null;
  mode: ForkMenuMode;
  /** The company's rooms; null while the list loads or when it failed. */
  rooms: readonly R[] | null;
  /** False once the list says the company has no rooms. */
  hasRooms: boolean | null;
  userId: string | null;
  /** The instance's Agent Chat flag. */
  agentChatEnabled: boolean;
  /**
   * The "Gelen kutusu" row (the switch above). With upstream's Combined Inbox + Task List flag the
   * menu draws it as "Görevler", where that flag puts the inbox and its count.
   */
  showInbox: boolean;
  /**
   * Fork (finance): the "Finans" row, right after "Yol haritası" in both menus. The caller decides it from
   * `GET /business-finance/access` (`financeMenuTarget`): the module is on and the person is an owner or a marketing
   * decider with a page to open. Unknown access means no row, so nothing appears and then disappears.
   */
  showFinance?: boolean;
}

export interface ForkMenuPlan<R> {
  rows: ForkMenuRow[];
  rooms: ForkMenuRooms<R>;
  /** The collapsed "Daha fazla" group with Paperclip's other pages: owners and admins only. */
  more: boolean;
}

/**
 * The menu for one person.
 * - Both menus put Talepler (the request board) right under Karar merkezi (fork, 2026-12-04).
 * - Full (owners and admins by default): Karar merkezi, Bina, Yol haritası, Ajanların
 *   işleri, Gelen kutusu, Kreatif hattı and Rutinler (owner, 2026-12-03: followed most often),
 *   Sohbet, the plugins' rows (Mac Fleet), every room, and
 *   "Daha fazla" for owners and admins.
 * - Simple (everyone else by default): Karar merkezi, Bina, Gelen kutusu, Yol haritası,
 *   their own rooms and Sohbet (plan §2.2: Bina is the home, and the marketing deciders'
 *   campaigns live on the roadmap). Admins get the full menu by default and pick "Sade"
 *   in the account menu.
 * - Sohbet follows the chat rule: Agent Chat on and the person is an owner, an admin
 *   or a decider.
 * - While the role is unknown only the rows both menus share are shown, so nothing
 *   appears and then disappears. A failed access read builds the owner's menu
 *   (`menuRoleOf`).
 */
export function forkMenuPlan<R extends RoomPeople>(input: ForkMenuInput<R>): ForkMenuPlan<R> {
  const { role } = input;
  const inbox: ForkMenuRow[] = input.showInbox ? ["inbox"] : [];
  if (role === null) {
    return { rows: ["decisionCenter", "requests", "building", ...inbox], rooms: { kind: "none" }, more: false };
  }
  const ownerOrAdmin = isOwnerOrAdminRole(role);
  const chat: ForkMenuRow[] = input.agentChatEnabled && (ownerOrAdmin || role === "decider") ? ["chat"] : [];
  const full = input.mode === "full";
  // Fork (finance): the "Finans" row after "Yol haritası" (doc/business-finance.md §11.2).
  const finance: ForkMenuRow[] = input.showFinance ? ["finance"] : [];
  const rows: ForkMenuRow[] = full
    ? ["decisionCenter", "requests", "building", "roadmap", ...finance, "agentWork", ...inbox, "creative", "routines", ...chat, "plugins"]
    : ["decisionCenter", "requests", "building", ...inbox, "roadmap", ...finance, ...chat];
  let rooms: ForkMenuRooms<R>;
  if (input.hasRooms === false) {
    rooms = ownerOrAdmin ? { kind: "setup" } : { kind: "notSetUp" };
  } else if (!input.rooms || input.hasRooms === null) {
    rooms = { kind: "none" };
  } else {
    const shown = full ? [...input.rooms] : roomsOfPerson(input.rooms, input.userId);
    rooms = shown.length > 0 ? { kind: "list", rooms: shown } : { kind: "none" };
  }
  return { rows, rooms, more: full && ownerOrAdmin };
}

/** How the "Gelen kutusu" count shows: red while a run failed (as upstream), light otherwise. */
export type InboxBadgeView = { tone: "danger"; count: number } | { tone: "light"; count: number } | null;

export function inboxBadgeView(badge: { inbox: number; failedRuns: number }): InboxBadgeView {
  if (badge.inbox <= 0) return null;
  return badge.failedRuns > 0 ? { tone: "danger", count: badge.inbox } : { tone: "light", count: badge.inbox };
}

/** Paperclip's pages that moved into "Daha fazla": the group opens by itself on one of them. */
const MORE_ROUTE_ROOTS = new Set([
  "issues",
  "tasks",
  "projects",
  "decisions",
  "status",
  "board-chat",
  "artifacts",
  "cases",
  "goals",
  "workspaces",
  "agents",
  "skills",
  "apps",
  "activity",
  "dashboard",
]);

/**
 * Fork (finance): the rows Finans puts under "Daha fazla" for this person (doc/business-finance.md §11.2). While the
 * module is on, Paperclip's costs page sits there as "Ajan maliyeti"; while it is off, its owners find "Finans'ı kur"
 * there and the "Finans" row itself is hidden. Unknown access means neither row.
 */
export interface MoreRouteFinanceRows {
  /** The `/costs` row ("Ajan maliyeti") is under "Daha fazla". */
  agentCosts?: boolean;
  /** The "Finans'ı kur" row (a `/finance/…` page) is under "Daha fazla". */
  financeSetup?: boolean;
}

/** True when the company-relative path is one of the pages under "Daha fazla". */
export function isMoreRoute(companyRelativePath: string, finance: MoreRouteFinanceRows = {}): boolean {
  const root = companyRelativePath.split(/[?#]/)[0]?.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
  // Fork (finance): these two pages open the group only while their row is in it (with the module on, Finans is a
  // row of the main group, and the costs page has no row in the fork menu while it is off).
  if (root === "costs") return finance.agentCosts === true;
  if (root === "finance") return finance.financeSetup === true;
  return MORE_ROUTE_ROOTS.has(root);
}

/**
 * A7: with the fork menu on, approvals are counted only in the Karar merkezi
 * badge; the "Gelen kutusu" badge leaves them out (they are still listed in
 * the inbox itself).
 */
const NO_APPROVALS: never[] = [];
export function inboxBadgeApprovals<A>(approvals: A[], forkShellActive: boolean): A[] {
  return forkShellActive ? (NO_APPROVALS as A[]) : approvals;
}
