import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import {
  dayCenterPercent,
  dayStartPercent,
  type LaneLayout,
  type PlacedPlan,
  type TimelineRange,
} from "./roadmap-model";
import {
  estimateNoteKey,
  planName,
  toneSurface,
  useLaneName,
  useRoadmapDates,
  useScheduleExplanation,
  useSpanText,
} from "./roadmap-format";
import { useRoadmapHref, useVersionHistoryHref } from "./roadmap-links";
import { statusTone } from "./roadmap-status";

/**
 * The narrowest a week column gets, in spacing units (16 × 0.25rem). Below it
 * the timeline scrolls sideways instead of squeezing: week labels never run
 * into each other and a two-week plan keeps room for its name.
 */
const WEEK_MIN_SPACING = 16;

/** Room-coloured dot (the room's stored colour is data, not a design value). */
export function RoomDot({ color }: { color: string | null | undefined }) {
  return (
    <span
      aria-hidden="true"
      className="size-2 shrink-0 rounded-full bg-muted-foreground"
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

export function LaneTitle({ layout }: { layout: LaneLayout }) {
  const { t } = useForkTranslation();
  const laneName = useLaneName();
  const versionHistoryHref = useVersionHistoryHref();
  const { lane } = layout;
  const name = laneName(lane);
  const meta = [
    lane.kind === "product" && lane.department ? lane.department.name : t(`roadmap.laneKind.${lane.kind}`),
    t("roadmap.lanePlans", { count: lane.items.length }),
    t("roadmap.laneRows", { count: layout.rowCount }),
  ].join(" · ");
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-2">
        <RoomDot color={lane.department?.color} />
        {lane.kind === "product" && lane.projectId ? (
          // Fork (release-notes): a product's name opens its version history.
          <Link
            to={versionHistoryHref(lane.projectId)}
            title={t("roadmap.laneVersions", { name })}
            className="truncate text-sm font-semibold text-foreground underline-offset-4 hover:underline"
          >
            {name}
          </Link>
        ) : (
          <span className="truncate text-sm font-semibold text-foreground">{name}</span>
        )}
      </span>
      <span className="text-xs text-muted-foreground">{meta}</span>
    </div>
  );
}

function PlanBar({ placed }: { placed: PlacedPlan }) {
  const { t } = useForkTranslation();
  const spanText = useSpanText();
  const roadmapHref = useRoadmapHref();
  const explain = useScheduleExplanation();
  const { item, geometry } = placed;
  const surface = toneSurface(statusTone(item.status));
  const status = t(`roadmap.status.${item.status}`);
  const name = planName(item);
  // Fork (roadmap B3): dates taken from tasks or estimated are marked "tahmini" and drawn with a dashed edge.
  const estimateKey = estimateNoteKey(placed.dates);
  const description = [
    t("roadmap.barLabel", { name, status, dates: spanText(placed.span) }),
    estimateKey ? t(estimateKey) : null,
    geometry.clippedStart ? t("roadmap.clippedStart") : null,
    geometry.clippedEnd ? t("roadmap.clippedEnd") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const how = estimateKey ? explain(item) : [];
  return (
    <Link
      to={roadmapHref(item.id)}
      title={how.length > 0 ? `${description}\n${how.join(" ")}` : description}
      aria-label={description}
      data-estimated={estimateKey ? "true" : undefined}
      className={cn(
        "absolute inset-y-1 flex min-w-0 items-center overflow-hidden rounded-md px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
        surface.className,
        // The status surface's own border colour; only its style changes.
        estimateKey && "border-dashed",
        geometry.clippedStart && "rounded-l-none",
        geometry.clippedEnd && "rounded-r-none",
        item.status === "cancelled" && "line-through",
      )}
      style={{ ...surface.style, left: `${geometry.leftPct}%`, width: `${geometry.widthPct}%` }}
    >
      <span className="truncate">
        {estimateKey ? `${name} · ${status} · ${t("roadmap.estimate.mark")}` : `${name} · ${status}`}
      </span>
    </Link>
  );
}

function LaneTrack({ layout, range, trackStyle }: { layout: LaneLayout; range: TimelineRange; trackStyle: CSSProperties }) {
  const rows = Array.from({ length: Math.max(1, layout.rowCount) }, (_, row) =>
    layout.placed.filter((placed) => placed.row === row),
  );
  const todayPct = dayCenterPercent(range.today, range);
  return (
    <div className="relative flex-1 py-1" style={trackStyle}>
      {range.weeks.slice(1).map((week) => (
        <span
          key={week}
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-px bg-border"
          style={{ left: `${dayStartPercent(week, range)}%` }}
        />
      ))}
      {rows.map((placedInRow, row) => (
        <div key={row} className="relative h-10" data-testid="roadmap-lane-row">
          {placedInRow.map((placed) => (
            <PlanBar key={placed.item.id} placed={placed} />
          ))}
        </div>
      ))}
      {todayPct !== null ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-destructive"
          style={{ left: `${todayPct}%` }}
        />
      ) : null}
    </div>
  );
}

interface RoadmapTimelineProps {
  layouts: LaneLayout[];
  range: TimelineRange;
}

/**
 * Lanes of plans on a week grid. Each lane grows one row at a time so plans
 * in the same row never overlap (see `stackLane`). Every week keeps a minimum
 * width, so a long range scrolls sideways; the view opens with today in sight.
 */
export function RoadmapTimeline({ layouts, range }: RoadmapTimelineProps) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const todayPct = dayCenterPercent(range.today, range);
  const weekCount = range.weeks.length;
  const scrollRef = useRef<HTMLElement>(null);
  const laneHeaderRef = useRef<HTMLDivElement>(null);
  const weeksRef = useRef<HTMLDivElement>(null);
  const trackStyle: CSSProperties = { minWidth: `calc(var(--spacing) * ${weekCount * WEEK_MIN_SPACING})` };

  // Open with today in view, about two weeks of the past to its left (like the
  // default range). Runs again only when the range itself changes.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const laneHeader = laneHeaderRef.current;
    const weeks = weeksRef.current;
    if (!box || !laneHeader || !weeks || todayPct === null) return;
    if (box.scrollWidth <= box.clientWidth) return;
    const laneWidth = laneHeader.offsetWidth;
    const trackWidth = weeks.offsetWidth;
    const visibleTrack = box.clientWidth - laneWidth;
    if (trackWidth <= 0 || visibleTrack <= 0) return;
    const lead = Math.min((trackWidth / weekCount) * 2, visibleTrack / 3);
    box.scrollLeft = Math.max(0, (trackWidth * todayPct) / 100 - lead);
  }, [todayPct, weekCount]);

  return (
    <section
      ref={scrollRef}
      aria-label={t("roadmap.views.timeline")}
      className="isolate overflow-x-auto rounded-xl border border-border bg-card"
    >
      <div className="w-max min-w-full">
        <div className="flex border-b border-border bg-muted">
          <div
            ref={laneHeaderRef}
            className="sticky left-0 z-20 flex w-36 shrink-0 items-end border-r border-border bg-muted px-3 pb-2 text-xs font-medium text-muted-foreground sm:w-56"
          >
            {t("roadmap.laneHeader")}
          </div>
          <div
            ref={weeksRef}
            className="relative h-14 flex-1 overflow-hidden"
            style={trackStyle}
            aria-hidden="true"
            data-testid="roadmap-weeks"
          >
            {range.weeks.map((week) => (
              <span
                key={week}
                className="absolute top-2 whitespace-nowrap border-l border-border pl-1.5 text-xs text-muted-foreground"
                style={{ left: `${dayStartPercent(week, range)}%` }}
              >
                {dates.short(week)}
              </span>
            ))}
            {todayPct !== null ? (
              <span
                className="absolute bottom-1.5 -translate-x-1/2 whitespace-nowrap text-xs font-semibold text-destructive"
                style={{ left: `${todayPct}%` }}
              >
                {t("roadmap.today", { date: dates.short(range.today) })}
              </span>
            ) : null}
          </div>
        </div>
        <div className="divide-y divide-border">
          {layouts.map((layout) => (
            <div key={layout.lane.key} className="flex" data-testid="roadmap-lane">
              <div className="sticky left-0 z-20 flex w-36 shrink-0 flex-col gap-1 border-r border-border bg-card px-3 py-2.5 sm:w-56">
                <LaneTitle layout={layout} />
                {layout.outOfRange.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {t("roadmap.outOfRange", { count: layout.outOfRange.length })}
                  </span>
                ) : null}
              </div>
              <LaneTrack layout={layout} range={range} trackStyle={trackStyle} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
