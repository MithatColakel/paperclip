import type { CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { Link } from "@/lib/router";
import { departmentsApi } from "../../../api/departments";
import { useForkTranslation } from "../../../i18n";
import { FOLLOW_UP_IDLE_TONE, HISTORY_DEFAULT_DAYS, HISTORY_REFETCH_MS, decisionHistoryKeys } from "./decision-history-model";

/**
 * Fork (UI tour B5): the Building's "Takipte" chip — how many tasks the person
 * approved in the last 30 days have not moved for more than a day — linking
 * to "Verdiğim kararlar". It shows only when there is at least one; it reads
 * the history tab's own query (same key), and a failed read shows nothing
 * here (the history tab says why).
 */
export function FollowUpChip({ companyId }: { companyId: string }) {
  const { t } = useForkTranslation();
  const historyQuery = useQuery({
    queryKey: decisionHistoryKeys.list(companyId, HISTORY_DEFAULT_DAYS),
    queryFn: () => departmentsApi.decisionHistory(companyId, HISTORY_DEFAULT_DAYS),
    enabled: Boolean(companyId),
    staleTime: 60_000,
    refetchInterval: HISTORY_REFETCH_MS,
  });
  const idle = historyQuery.data?.summary.idleOver24h ?? 0;
  if (idle <= 0) return null;
  return (
    <Link
      to="/decision-center?tab=history"
      className="status-chip status-chip-strong inline-flex min-h-11 items-center gap-2 self-start rounded-2xl border px-3 py-1.5 text-sm font-medium sm:min-h-9 sm:rounded-full"
      style={{ "--sc": `var(${FOLLOW_UP_IDLE_TONE})` } as CSSProperties}
    >
      <Clock aria-hidden="true" className="size-4 shrink-0" />
      {t("decisionCenter.followUp.chip", { count: idle })}
    </Link>
  );
}
