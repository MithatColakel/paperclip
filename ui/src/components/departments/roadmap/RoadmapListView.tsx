import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { useRoadmapHref } from "./roadmap-links";
import { itemSpan, type LaneLayout } from "./roadmap-model";
import { RoadmapStatusPill } from "./RoadmapStatusPill";
import { planName, useSpanText } from "./roadmap-format";
import { LaneTitle } from "./RoadmapTimeline";

/** Every plan as a table row, grouped by lane, with the row it takes in the timeline. */
export function RoadmapListView({ layouts }: { layouts: LaneLayout[] }) {
  const { t } = useForkTranslation();
  const spanText = useSpanText();
  const roadmapHref = useRoadmapHref();
  return (
    <section aria-label={t("roadmap.views.list")} className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-2xl text-left text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.columns.plan")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.columns.kind")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.columns.status")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.columns.dates")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.columns.row")}</th>
          </tr>
        </thead>
        {layouts.map((layout) => {
          const rowById = new Map(layout.placed.map((placed) => [placed.item.id, placed.row]));
          const rows = layout.lane.items
            .map((item) => ({ item, span: itemSpan(item.startDate, item.targetDate) }))
            .sort((a, b) => {
              if (!a.span || !b.span) return a.span ? -1 : b.span ? 1 : 0;
              return a.span.start - b.span.start || a.span.end - b.span.end;
            });
          return (
            <tbody key={layout.lane.key} className="border-t border-border">
              <tr className="bg-muted/20">
                <th scope="rowgroup" colSpan={5} className="px-4 py-2 font-normal">
                  <LaneTitle layout={layout} />
                </th>
              </tr>
              {rows.map(({ item, span }) => {
                const row = rowById.get(item.id);
                return (
                  <tr key={item.id} className="border-t border-border">
                    <td className="px-4 py-2.5">
                      <Link
                        to={roadmapHref(item.id)}
                        className="font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        {planName(item)}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{t(`roadmap.kinds.${item.kind}`)}</td>
                    <td className="px-4 py-2.5">
                      <RoadmapStatusPill status={item.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{spanText(span)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                      {row === undefined ? "—" : t("roadmap.rowNumber", { row: row + 1 })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </section>
  );
}
