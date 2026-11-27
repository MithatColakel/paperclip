import { CalendarDays } from "lucide-react";
import type { RoadmapItemSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { RoomDot } from "../../../components/departments/rooms/RoomVisuals";
import {
  daysFrom,
  groupEventsByDay,
  localeFor,
  roadmapItemName,
  thisWeekEvents,
  type WeekEvent,
} from "../../../components/departments/rooms/room-helpers";

interface ThisWeekProps {
  items: RoadmapItemSummary[];
  now: Date;
}

/** "Bu hafta": releases and campaigns that start or reach their target day in the next 7 days. */
export function ThisWeek({ items, now }: ThisWeekProps) {
  const { t, i18n } = useForkTranslation();
  const groups = groupEventsByDay(thisWeekEvents(items, now));
  const dayFormat = new Intl.DateTimeFormat(localeFor(i18n.language), { weekday: "short", day: "numeric", month: "short" });

  const dayLabel = (date: Date) => {
    const offset = daysFrom(now, date);
    const formatted = dayFormat.format(date);
    if (offset === 0) return `${t("building.week.today")} · ${formatted}`;
    if (offset === 1) return `${t("building.week.tomorrow")} · ${formatted}`;
    return formatted;
  };
  const eventLabel = (event: WeekEvent) => {
    if (event.type === "start") return t("building.week.start");
    return event.item.kind === "campaign" ? t("building.week.end") : t("building.week.target");
  };

  return (
    <section aria-labelledby="building-week-title" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <h2 id="building-week-title" className="text-sm font-semibold text-foreground">
            {t("building.week.title")}
          </h2>
          <Link to="/roadmap" className="text-xs font-medium text-foreground underline-offset-4 hover:underline">
            {t("building.week.openRoadmap")}
          </Link>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{t("building.week.subtitle")}</p>
      </div>

      {groups.length === 0 ? (
        <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-3 text-sm text-muted-foreground">
          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
          <span>{t("building.week.empty")}</span>
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {groups.map((group) => (
            <li key={group.dayKey} className="flex flex-col gap-1.5">
              <h3 className="text-xs font-semibold text-foreground">{dayLabel(group.date)}</h3>
              <ul className="flex flex-col">
                {group.events.map((event) => (
                  <li
                    key={`${event.item.id}:${event.type}`}
                    className="border-t border-border first:border-t-0"
                  >
                    <Link
                      to={`/roadmap/${event.item.id}`}
                      className="flex min-h-11 items-start gap-2 py-2 text-sm hover:underline"
                    >
                      <RoomDot color={event.item.department?.color ?? null} className="mt-1.5" />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-medium text-foreground">{roadmapItemName(event.item)}</span>
                        <span className="text-xs text-muted-foreground">
                          {[
                            eventLabel(event),
                            t(`rooms.kind.${event.item.kind}`),
                            event.item.department?.name ?? event.item.project?.name ?? null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
