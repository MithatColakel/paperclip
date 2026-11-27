/**
 * Fork (chat lane, plan §7.13, decision 28): the direct-chat entry points of
 * the fork pages (Building, the room header, a room's agent rows and the agent
 * page). Management asks the coordinator, a room lead or any agent and gets
 * the answer in Agent Chat; the turn starts at once on the server's chat lane.
 *
 * An entry point shows only when all three hold, and renders nothing while
 * any of them loads or fails (no layout shift, no thrown error):
 * - the company has rooms (`GET /companies/:id/departments` says `enabled`);
 * - Agent Chat is on (the instance's experimental flag);
 * - the viewer is the owner or an admin (a local trusted board counts as the
 *   owner), or decides in any room.
 * When only the flag is off, `chatOffHint` tells Building to explain it to
 * the owner or an admin (the flag is instance-wide, so they decide to turn it
 * on). The chat itself stays the existing Agent Chat (`/chats/<agentRef>`).
 */
import { useQuery } from "@tanstack/react-query";
import type { DepartmentSummary } from "@paperclipai/shared";
import { accessApi, type CurrentBoardAccess } from "../../../api/access";
import { departmentsApi } from "../../../api/departments";
import { instanceSettingsApi } from "../../../api/instanceSettings";
import { useCompany } from "../../../context/CompanyContext";
import { queryKeys } from "../../../lib/queryKeys";

export type ChatEntryAvailability = "ready" | "paused" | "pendingApproval" | "hidden";

/** What the entry points read of an agent. */
export interface ChatEntryAgent {
  id: string;
  role?: string | null;
  status: string;
}

type CoordinatorRoom = Pick<DepartmentSummary, "categories" | "leadAgent"> & { archivedAt?: string | null };

function isLive(agent: Pick<ChatEntryAgent, "status">): boolean {
  return agent.status !== "terminated";
}

/**
 * Whom "ask the coordinator" talks to:
 * 1. the lead agent of the active room that decides `strategy`, unless that agent is terminated;
 * 2. else the only agent with role `pm` that is not terminated;
 * 3. else nobody (two project managers are not guessed between).
 */
export function resolveCoordinatorAgent<A extends ChatEntryAgent>(
  rooms: readonly CoordinatorRoom[],
  agents: readonly A[],
): A | null {
  const strategyRoom = rooms.find((room) => !room.archivedAt && room.categories.includes("strategy"));
  const leadId = strategyRoom?.leadAgent?.id ?? null;
  const lead = leadId ? agents.find((agent) => agent.id === leadId) : undefined;
  if (lead && isLive(lead)) return lead;
  const managers = agents.filter((agent) => agent.role === "pm" && isLive(agent));
  return managers.length === 1 ? managers[0]! : null;
}

/** Whether an agent can be chatted with now; a terminated (or unknown) agent is not offered at all. */
export function chatEntryAvailability(agent: Pick<ChatEntryAgent, "status"> | null | undefined): ChatEntryAvailability {
  if (!agent || agent.status === "terminated") return "hidden";
  if (agent.status === "paused") return "paused";
  if (agent.status === "pending_approval") return "pendingApproval";
  return "ready";
}

export interface ChatViewerRoles {
  isOwnerOrAdmin: boolean;
  isDecider: boolean;
}

/** The viewer's roles from the board access snapshot RoomPage already reads (`GET /cli-auth/me`). */
export function chatViewerRoles(
  access: Pick<CurrentBoardAccess, "userId" | "source" | "isInstanceAdmin" | "memberships"> | null | undefined,
  companyId: string,
  rooms: readonly Pick<DepartmentSummary, "members">[],
): ChatViewerRoles {
  if (!access) return { isOwnerOrAdmin: false, isDecider: false };
  const membership = access.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  const isOwnerOrAdmin = access.source === "local_implicit"
    || access.isInstanceAdmin
    || membership?.membershipRole === "owner"
    || membership?.membershipRole === "admin";
  const isDecider = rooms.some((room) =>
    room.members.some((member) => member.role === "decider" && member.userId === access.userId),
  );
  return { isOwnerOrAdmin, isDecider };
}

/** The owner, an admin or a decider of any room may use the entry points. */
export function canUseChatEntry({ isOwnerOrAdmin, isDecider }: ChatViewerRoles): boolean {
  return isOwnerOrAdmin || isDecider;
}

export interface ChatEntryAccess {
  /** All three conditions hold; false while anything loads or fails. */
  visible: boolean;
  /** Rooms exist and the viewer is the owner or an admin, but Agent Chat is off. */
  chatOffHint: boolean;
  companyId: string | null;
  rooms: DepartmentSummary[];
}

/** The shared visibility rule of every entry point. */
export function useChatEntryAccess(): ChatEntryAccess {
  const { selectedCompanyId } = useCompany();
  const companyId = selectedCompanyId ?? "";
  // The instance's Agent Chat flag (the same query as useAgentChatEnabled). It counts as off only after a
  // successful read, so a failed read hides the entry points without the "Agent Chat is off" hint.
  const experimental = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const chatOn = experimental.data?.enableAgentChat === true;
  const chatOff = experimental.isSuccess && !chatOn;
  const departments = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const roomsOn = departments.data?.enabled === true;
  const access = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    // Also read while Agent Chat is off, so an owner or admin learns why the entry points are missing.
    enabled: roomsOn && (chatOn || chatOff),
    retry: false,
    staleTime: 30_000,
  });
  const rooms = departments.data?.departments ?? [];
  const roles = access.data ? chatViewerRoles(access.data, companyId, rooms) : null;
  const allowed = roles ? canUseChatEntry(roles) : false;
  return {
    visible: Boolean(selectedCompanyId) && roomsOn && chatOn && allowed,
    chatOffHint: Boolean(selectedCompanyId) && roomsOn && chatOff && roles?.isOwnerOrAdmin === true,
    companyId: selectedCompanyId ?? null,
    rooms,
  };
}
