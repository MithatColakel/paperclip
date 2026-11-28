import { useForkTranslation } from "../../../i18n";
import { planSpan, type LaneLayout } from "./roadmap-model";
import { RoadmapPlanRow } from "./RoadmapPlanRow";
import { LaneTitle } from "./RoadmapTimeline";

/**
 * Every plan as a row, grouped by lane: its status, room (All view), dates
 * with estimates marked, the timeline row it takes, its tasks, and for a
 * release its flow and what waits (roadmap B2–B4).
 */
export function RoadmapListView({ layouts, showRoom }: { layouts: LaneLayout[]; showRoom: boolean }) {
  const { t } = useForkTranslation();
  return (
    <section aria-label={t("roadmap.views.list")} className="flex flex-col gap-4">
      {layouts.map((layout) => {
        const rowById = new Map(layout.placed.map((placed) => [placed.item.id, placed.row]));
        const rows = layout.lane.items
          .map((item) => ({ item, span: planSpan(item) }))
          .sort((a, b) => {
            if (!a.span || !b.span) return a.span ? -1 : b.span ? 1 : 0;
            return a.span.start - b.span.start || a.span.end - b.span.end;
          });
        return (
          <section
            key={layout.lane.key}
            aria-label={layout.lane.name ?? undefined}
            className="flex flex-col gap-1 rounded-xl border border-border bg-card px-4 pt-3 pb-1"
            data-testid="roadmap-list-lane"
          >
            <LaneTitle layout={layout} />
            <ul className="flex flex-col">
              {rows.map(({ item }) => {
                const row = rowById.get(item.id);
                return (
                  <RoadmapPlanRow
                    key={item.id}
                    item={item}
                    showRoom={showRoom}
                    shortName={layout.lane.kind === "product"}
                    rowLabel={row === undefined ? null : t("roadmap.rowNumber", { row: row + 1 })}
                  />
                );
              })}
            </ul>
          </section>
        );
      })}
    </section>
  );
}
