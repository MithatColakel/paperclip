import { useQuery } from "@tanstack/react-query";
import { departmentsApi } from "../api/departments";
import { queryKeys } from "../lib/queryKeys";

/**
 * Whether the company has rooms set up, and how many decisions wait for the
 * signed-in person. Drives the "Karar merkezi" navigation entry (fork).
 */
export function useDecisionCenterBadge(companyId: string | null) {
  const departments = useQuery({
    queryKey: queryKeys.departments.list(companyId ?? ""),
    queryFn: () => departmentsApi.list(companyId!),
    enabled: Boolean(companyId),
    staleTime: 60_000,
  });
  const enabled = departments.data?.enabled ?? false;
  const center = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId ?? "", "mine"),
    queryFn: () => departmentsApi.decisionCenter(companyId!, "mine"),
    enabled: Boolean(companyId) && enabled,
    refetchInterval: 60_000,
  });
  return {
    enabled,
    mine: center.data?.counts.mine ?? 0,
    departments: departments.data?.departments ?? [],
    pendingByRoom: center.data?.counts.byDepartment ?? {},
  };
}
