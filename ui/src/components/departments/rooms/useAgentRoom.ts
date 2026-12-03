import { useQuery } from "@tanstack/react-query";
import type { DepartmentsResponse } from "@paperclipai/shared";
import { departmentsApi } from "../../../api/departments";
import { queryKeys } from "../../../lib/queryKeys";

/** The active room an agent works in or leads, as the room list names it. */
export interface AgentRoomRef {
  id: string;
  key: string;
  name: string;
}

/** Pure: the room of `agentId` in a room list (null in a company without rooms, or for an agent of no room). */
export function agentRoomOf(list: DepartmentsResponse | null | undefined, agentId: string | null | undefined): AgentRoomRef | null {
  if (!agentId || !list?.enabled) return null;
  const room = list.departments.find(
    (entry) => entry.leadAgentId === agentId || entry.agents.some((agent) => agent.id === agentId),
  );
  return room ? { id: room.id, key: room.key, name: room.name } : null;
}

/**
 * Fork (owner decision 2026-12-03, the agent tree lives in the rooms): the room an agent is in, so its page can
 * send "who it reports to" to the room. Reads the same room list the room pages read.
 */
export function useAgentRoom(companyId: string | null | undefined, agentId: string | null | undefined): AgentRoomRef | null {
  const query = useQuery({
    queryKey: queryKeys.departments.list(companyId ?? ""),
    queryFn: () => departmentsApi.list(companyId!),
    enabled: Boolean(companyId && agentId),
    staleTime: 30_000,
    retry: false,
  });
  return agentRoomOf(query.data, agentId);
}
