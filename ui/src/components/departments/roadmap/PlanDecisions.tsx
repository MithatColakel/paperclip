import { useQueryClient } from "@tanstack/react-query";
import type { DecisionCenterItem, RoadmapItemDetail } from "@paperclipai/shared";
import { roadmapKeys } from "../../../api/roadmap";
import { useForkTranslation } from "../../../i18n";
import { DecisionCenterCard } from "../DecisionCenterCard";

/** The plan's pending decisions, answered with the decision center card. */
export function PlanDecisions({
  item,
  decisions,
  isLoading,
  isError,
}: {
  item: RoadmapItemDetail;
  decisions: DecisionCenterItem[];
  isLoading: boolean;
  isError: boolean;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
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
  return (
    <div className="flex flex-col gap-4">
      {decisions.map((decision) => (
        <DecisionCenterCard
          key={`${decision.subjectKind}:${decision.subjectId}`}
          item={decision}
          onAnswered={() => {
            void queryClient.invalidateQueries({ queryKey: roadmapKeys.item(item.id) });
            void queryClient.invalidateQueries({ queryKey: roadmapKeys.all });
          }}
        />
      ))}
    </div>
  );
}
