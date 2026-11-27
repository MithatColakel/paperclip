import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DecisionCenterItem, RoadmapItemDetail } from "@paperclipai/shared";
import { departmentsApi } from "../../../api/departments";
import { queryKeys } from "../../../lib/queryKeys";

/**
 * Pending decisions of the plan's tasks. The plan detail carries them; an
 * older server without them falls back to the decision center (all rooms)
 * filtered by the plan's tasks.
 */
export function usePlanDecisions(item: RoadmapItemDetail | undefined, companyId: string) {
  const fromPayload = item && Array.isArray(item.decisions) ? item.decisions : null;
  const fallback = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "all"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "all"),
    enabled: Boolean(item) && fromPayload === null && Boolean(companyId),
  });
  const decisions = useMemo<DecisionCenterItem[]>(() => {
    if (fromPayload) return fromPayload;
    const issueIds = new Set((item?.issues ?? []).map((issue) => issue.id));
    return (fallback.data?.items ?? []).filter((decision) => decision.issue && issueIds.has(decision.issue.id));
  }, [fromPayload, fallback.data, item?.issues]);
  return {
    decisions,
    isLoading: fromPayload === null && fallback.isLoading,
    isError: fromPayload === null && fallback.isError,
  };
}
