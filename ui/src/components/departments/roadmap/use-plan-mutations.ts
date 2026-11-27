import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { RoadmapItemDetail, SetIssueRoadmapItem, UpdateRoadmapItem } from "@paperclipai/shared";
import { roadmapApi, roadmapKeys } from "../../../api/roadmap";

/** Refreshes every roadmap screen and the room counters after a change. */
export function useRoadmapRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: roadmapKeys.all }),
      queryClient.invalidateQueries({ queryKey: ["departments"] }),
    ]);
}

/** PATCH a release or campaign; the open page shows the new values at once. */
export function usePlanUpdate(itemId: string) {
  const queryClient = useQueryClient();
  const refresh = useRoadmapRefresh();
  return useMutation({
    mutationFn: (patch: UpdateRoadmapItem) => roadmapApi.update(itemId, patch),
    onSuccess: async (updated) => {
      queryClient.setQueryData<RoadmapItemDetail>(roadmapKeys.item(itemId), (current) =>
        current ? { ...current, ...updated } : current,
      );
      await refresh();
    },
  });
}

/** PUT a task into (or out of) a release or campaign, with its "in this plan" summary. */
export function useIssuePlanLink() {
  const refresh = useRoadmapRefresh();
  return useMutation({
    mutationFn: ({ issueId, body }: { issueId: string; body: SetIssueRoadmapItem }) =>
      roadmapApi.setIssueItem(issueId, body),
    onSuccess: async () => {
      await refresh();
    },
  });
}
