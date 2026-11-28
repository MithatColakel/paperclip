import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DepartmentSummary } from "@paperclipai/shared";
import { accessApi } from "../../../api/access";
import { departmentsApi } from "../../../api/departments";
import { useForkShellActive } from "../../../lib/fork-home";
import { queryKeys } from "../../../lib/queryKeys";
import {
  effectiveMenuMode,
  forkMenuRole,
  isOwnerOrAdminRole,
  menuRoleOf,
  roomsOfPerson,
  type ForkMenuMode,
  type ForkMenuRole,
} from "./fork-nav-model";
import { useMenuModeChoice } from "./menu-mode-store";

export interface ForkShell {
  /** The fork shell is on here (inside `Layout`, switch on, streamlined shell). */
  active: boolean;
  companyId: string | null;
  /** Null while the access snapshot loads (or when it failed). */
  role: ForkMenuRole | null;
  /** The access snapshot could not be read: the menus then offer the owner's pages (see `menuRole`). */
  accessFailed: boolean;
  /** The role the menus are built for: `role`, or the owner's menu when the access read failed. */
  menuRole: ForkMenuRole | null;
  isOwnerOrAdmin: boolean;
  userId: string | null;
  /** The company's active rooms; null while the list loads or when it failed. */
  rooms: DepartmentSummary[] | null;
  /** Null until the room list answered; false when the company has no rooms. */
  hasRooms: boolean | null;
  /** The rooms the person decides in or is a member of. */
  myRooms: DepartmentSummary[];
  menuMode: ForkMenuMode;
  /** The person's own choice in the account menu; null: the role decides. */
  menuModeChoice: ForkMenuMode | null;
  setMenuMode: (mode: ForkMenuMode | null) => void;
  /** Decisions waiting for the person (the Karar merkezi count). */
  pendingMine: number;
  /** Waiting decisions per room, keyed by the room's key. */
  pendingByRoom: Record<string, number>;
}

/**
 * Fork (UI tour A2): everything the fork's menus need, from reads the app
 * already makes (same query keys, so nothing is fetched twice): the room list,
 * the board access snapshot and the viewer's decision counts. The decision
 * counts are read with or without rooms, as the Karar merkezi works without
 * them (decisions then go to the owners). Outside the fork shell nothing is
 * read and `active` is false.
 */
export function useForkShell(companyId: string | null | undefined, streamlined = true): ForkShell {
  const shellActive = useForkShellActive();
  const active = shellActive && streamlined;
  const id = companyId ?? "";
  const enabled = active && Boolean(companyId);
  const departments = useQuery({
    queryKey: queryKeys.departments.list(id),
    queryFn: () => departmentsApi.list(id),
    enabled,
    staleTime: 60_000,
  });
  const access = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
  const center = useQuery({
    queryKey: queryKeys.departments.decisionCenter(id, "mine"),
    queryFn: () => departmentsApi.decisionCenter(id, "mine"),
    enabled,
    refetchInterval: 60_000,
  });

  const rooms = useMemo(
    () => (departments.data ? departments.data.departments.filter((room) => !room.archivedAt) : null),
    [departments.data],
  );
  const role = forkMenuRole(access.data, companyId, rooms ?? []);
  const accessFailed = access.isError && !access.data;
  const menuRole = menuRoleOf(role, accessFailed);
  const userId = access.data?.userId ?? null;
  const [menuModeChoice, setMenuMode] = useMenuModeChoice(userId);
  const myRooms = useMemo(() => roomsOfPerson(rooms ?? [], userId), [rooms, userId]);

  return {
    active,
    companyId: companyId ?? null,
    role,
    accessFailed,
    menuRole,
    isOwnerOrAdmin: isOwnerOrAdminRole(role),
    userId,
    rooms,
    hasRooms: departments.data ? departments.data.enabled : null,
    myRooms,
    menuMode: effectiveMenuMode(menuRole, menuModeChoice),
    menuModeChoice,
    setMenuMode,
    pendingMine: center.data?.counts.mine ?? 0,
    pendingByRoom: center.data?.counts.byDepartment ?? {},
  };
}
