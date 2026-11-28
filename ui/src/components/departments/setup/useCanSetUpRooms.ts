import { useQuery } from "@tanstack/react-query";
import { accessApi } from "../../../api/access";
import { queryKeys } from "../../../lib/queryKeys";
import { forkMenuRole, isOwnerOrAdminRole } from "../nav/fork-nav-model";

/** Where "Odaları kur" opens: Settings › Odalar ve kararlar, with the setup on screen. */
export const ROOMS_SETUP_PATH = "/company/settings/rooms?setup=1";

/**
 * Whether the viewer is one of the company's owners or admins (the local
 * trusted board counts as the owner, an instance admin as an admin). Null while
 * the board access snapshot (`GET /cli-auth/me`) loads; a failed read counts as
 * no. It only decides what to offer; the server stays the judge.
 */
export function useViewerIsOwnerOrAdmin(companyId: string | null | undefined): boolean | null {
  const access = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    enabled: Boolean(companyId),
    retry: false,
    staleTime: 30_000,
  });
  if (!access.data) return access.isError ? false : null;
  return isOwnerOrAdminRole(forkMenuRole(access.data, companyId, []));
}

/** Owners and admins set up the rooms, as the room setup route allows. */
export const useCanSetUpRooms = useViewerIsOwnerOrAdmin;
