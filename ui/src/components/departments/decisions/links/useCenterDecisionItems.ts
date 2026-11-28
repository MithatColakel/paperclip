import { useQuery } from "@tanstack/react-query";
import { departmentsApi } from "../../../../api/departments";
import { useForkQueryClient } from "../../../../lib/fork-decisions";
import { queryKeys } from "../../../../lib/queryKeys";

/**
 * The cache key of the decision center's open cards: the whole list ("all"
 * rooms), shared with the center page, the room page and the release page; or,
 * with `issueId`, one task's open questions only (the task page's notice).
 * Both start with `["departments", …]`, so answering a card (which refreshes
 * `["departments"]`) refreshes them too.
 */
export function centerDecisionItemsKey(companyId: string, issueId?: string | null) {
  const all = queryKeys.departments.decisionCenter(companyId, "all");
  return issueId ? ([...all, "issue", issueId] as const) : all;
}

/**
 * The decision center's open cards. Safe outside a QueryClientProvider: it
 * then never fetches.
 *
 * `issueId` (final review): a task page asks only for its own task's questions
 * (`GET …/decision-center?view=all&issueId=`), not for the company's whole list
 * of up to 500 questions and 200 approvals with their pictures and names.
 * Without it the hook reads the whole list under the center page's key.
 *
 * `retryOnMount: false`: when the list failed, a task card falls back to its
 * own buttons, which mounts Paperclip's card and its observer of this list. A
 * retry on that mount would put the cards back into "loading", unmount that
 * card again and repeat the failed read without end. Focus and reconnect still
 * read it again.
 *
 * `staleTime`: the cards of one task (the thread row, the composer takeover and
 * the card inside it) mount one after another; each would read the list again.
 * A question newer than the list is read for anyway (useRoutedDecisionNotice),
 * and an answered question is no longer a candidate, so 30 seconds is safe.
 */
export function useCenterDecisionItems(companyId: string | null | undefined, enabled: boolean, issueId?: string | null) {
  const { client, live } = useForkQueryClient();
  return useQuery(
    {
      queryKey: centerDecisionItemsKey(companyId ?? "", issueId),
      queryFn: () =>
        issueId
          ? departmentsApi.decisionCenter(companyId ?? "", "all", { issueId })
          : departmentsApi.decisionCenter(companyId ?? "", "all"),
      enabled: live && enabled && Boolean(companyId),
      retryOnMount: false,
      staleTime: 30_000,
    },
    client,
  );
}
