import { ChevronRight } from "lucide-react";
import type { RoadmapItemSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { formatDay, parseIsoDay, roadmapItemName } from "./room-helpers";

/** One release or campaign: name, status, target or end day, task progress; opens its page. */
export function RoadmapItemRow({
  item,
  showKind = false,
  showProject = false,
}: {
  item: RoadmapItemSummary;
  showKind?: boolean;
  showProject?: boolean;
}) {
  const { t, i18n } = useForkTranslation();
  const start = item.kind === "campaign" ? parseIsoDay(item.startDate) : null;
  const target = parseIsoDay(item.targetDate);
  const details = [
    showKind ? t(`rooms.kind.${item.kind}`) : null,
    showProject && item.project ? t("rooms.overview.product", { name: item.project.name }) : null,
    start ? t("rooms.overview.start", { date: formatDay(start, i18n.language) }) : null,
    target
      ? t(item.kind === "campaign" ? "rooms.overview.end" : "rooms.overview.target", {
          date: formatDay(target, i18n.language),
        })
      : null,
    item.issueCounts.total > 0
      ? t("rooms.overview.tasks", { done: item.issueCounts.done, total: item.issueCounts.total })
      : null,
    item.pendingDecisions > 0 ? t("rooms.overview.pendingDecisions", { count: item.pendingDecisions }) : null,
  ].filter(Boolean);

  return (
    <Link
      to={`/roadmap/${item.id}`}
      className="flex min-h-11 items-center gap-3 py-2 text-sm text-foreground transition-colors hover:bg-accent/50"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 font-medium wrap-anywhere">{roadmapItemName(item)}</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
            {t(`rooms.roadmapStatus.${item.status}`)}
          </span>
        </span>
        {details.length > 0 ? <span className="text-xs text-muted-foreground">{details.join(" · ")}</span> : null}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
