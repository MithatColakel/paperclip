import { useQueryClient } from "@tanstack/react-query";
import type { DecisionCenterItem, RoadmapItemDetail } from "@paperclipai/shared";
import { roadmapKeys } from "../../../api/roadmap";
import { useForkTranslation } from "../../../i18n";
import { DecisionCenterCard } from "../DecisionCenterCard";
// Fork (UI tour B6): with rooms the plan's decisions are short rows that open the Karar merkezi.
import { useDecisionsOnlyInCenter } from "../../../lib/fork-decisions";
import { DecisionLinkList } from "../decisions/links/DecisionLinkRow";

/** The plan's pending decisions: short rows to the decision center, or its cards while the switch is off. */
export function PlanDecisions({
  item,
  decisions,
  isLoading,
  isError,
  roomless = false,
}: {
  item: RoadmapItemDetail;
  decisions: DecisionCenterItem[];
  isLoading: boolean;
  isError: boolean;
  /** The company has no rooms (UI tour A3): the cards name no room. */
  roomless?: boolean;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const onlyInCenter = useDecisionsOnlyInCenter(item.companyId);
  if (isLoading) return <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  if (isError) return <p className="text-sm font-medium text-destructive">{t("roadmap.item.decisions.loadError")}</p>;
  if (decisions.length === 0) {
    return (
      <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-5">
        <p className="text-sm font-semibold text-foreground">{t("roadmap.item.decisions.emptyTitle")}</p>
        <p className="text-sm text-muted-foreground">{t("roadmap.item.decisions.emptyText")}</p>
      </div>
    );
  }
  if (onlyInCenter) return <DecisionLinkList items={decisions} showRoom />;
  return (
    <div className="flex flex-col gap-4">
      {decisions.map((decision) => (
        <DecisionCenterCard
          key={`${decision.subjectKind}:${decision.subjectId}`}
          item={decision}
          roomless={roomless}
          onAnswered={() => {
            void queryClient.invalidateQueries({ queryKey: roadmapKeys.item(item.id) });
            void queryClient.invalidateQueries({ queryKey: roadmapKeys.all });
          }}
        />
      ))}
    </div>
  );
}
