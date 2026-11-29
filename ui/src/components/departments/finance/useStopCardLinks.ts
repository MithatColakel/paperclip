import { useQueries } from "@tanstack/react-query";
import { businessFinanceApi } from "../../../api/business-finance";
import { ApiError } from "../../../api/client";
import { queryKeys } from "../../../lib/queryKeys";
import { openBudgetCardLinks, openStopLinks, type StopLinkFigures } from "./money-tabs-model";

export interface StopCardLinks {
  /** The candidates that are open stop cards, with the figures frozen when each opened. */
  stops: Map<string, StopLinkFigures>;
  /** The candidates that are open budget request or overrun cards (a Paperclip campaign's own request included). */
  budgetCards: Set<string>;
  /** A read that failed for another reason than 404 or 403 (such a card may be a stop card); null otherwise. */
  error: unknown;
  /** Reads the failed links again. */
  retry: () => void;
}

/**
 * Fork (finance, phase-2 integration): reads the decision link (`GET /decision-links/:interactionId`) of each candidate
 * marketing card, under the money block's own query key so the Decision Center's block shares the cache, and keeps the
 * open stop cards. A stop card whose campaign has no returns row in the viewed month is found this way. 404 and 403 mean
 * the card is not a finance card the viewer may read. Given budget cards (the phone's Kararlar), it also keeps the open
 * budget request and overrun cards, so a Paperclip campaign's own request, which `GET /budgets` never lists, is found.
 */
export function useStopCardLinks(companyId: string, candidates: readonly string[]): StopCardLinks {
  const reads = useQueries({
    queries: candidates.map((interactionId) => ({
      queryKey: queryKeys.businessFinance.decisionLink(companyId, interactionId),
      queryFn: () => businessFinanceApi.decisionLink(companyId, interactionId),
      enabled: Boolean(companyId),
      retry: false,
      staleTime: 30_000,
    })),
  });
  const failed = reads.find(
    (read) => read.isError && !(read.error instanceof ApiError && (read.error.status === 404 || read.error.status === 403)),
  );
  const blocks = candidates.map((interactionId, index) => ({ interactionId, block: reads[index]?.data }));
  return {
    stops: openStopLinks(blocks),
    budgetCards: openBudgetCardLinks(blocks),
    error: failed ? failed.error : null,
    retry: () => {
      for (const read of reads) if (read.isError) void read.refetch();
    },
  };
}
