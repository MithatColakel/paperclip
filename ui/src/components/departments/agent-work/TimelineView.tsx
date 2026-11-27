import { useMemo } from "react";
import { Clock } from "lucide-react";
import type { AgentWorkAgent, AgentWorkTimelineRun } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { runHref, runSourceKey, timelineAgents } from "../../../pages/departments/agent-work/model";
import { laneSlotUse } from "../../../pages/departments/agent-work/slots";
import {
  formatClock,
  formatDay,
  formatDayTime,
  formatDuration,
  LONG_RUN_MS,
  type Translate,
} from "../../../pages/departments/agent-work/time";
import {
  buildAxis,
  labelPlacements,
  layoutLane,
  positionOn,
  runSpan,
  type LabelPlacement,
  type LaneBar,
} from "../../../pages/departments/agent-work/timeline";
import { AgentName } from "./AgentName";
import { toneStyle, type WorkTone } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";
import { LimitNote } from "./WaitNotes";

const FAILED_RUN_STATUSES = ["failed", "timed_out", "interrupted"];
/** Space (percent of the row) between a bar and a label beside it. */
const LABEL_GAP = 0.5;
/** The sticky agent column: narrower on phones so the time axis keeps room. */
const AGENT_COLUMN = "w-28 sm:w-44";

function barTone(bar: LaneBar<AgentWorkTimelineRun>): WorkTone | null {
  if (bar.item.finishedAt === null) return bar.span.end - bar.span.start >= LONG_RUN_MS ? "long" : "running";
  return FAILED_RUN_STATUSES.includes(bar.item.status) ? "failed" : null;
}

function runTask(run: AgentWorkTimelineRun, t: Translate): string {
  if (run.issue) return run.issue.identifier ? `${run.issue.identifier} · ${run.issue.title}` : run.issue.title;
  if (run.restricted) return t("agentWork.run.privateTask");
  return t(`agentWork.run.source.${runSourceKey(run.invocationSource)}`);
}

function TimelineBar({
  agentId,
  bar,
  placement,
  now,
}: {
  agentId: string;
  bar: LaneBar<AgentWorkTimelineRun>;
  placement: LabelPlacement;
  now: number;
}) {
  const { t, language } = useAgentWorkText();
  const run = bar.item;
  const { box, span } = bar;
  const tone = barTone(bar);
  const task = runTask(run, t);
  const from = formatDayTime(span.start, language, now);
  const elapsed = formatDuration(span.end - span.start, t);
  const label = run.finishedAt === null
    ? t("agentWork.timeline.barLabelRunning", { task, from, elapsed })
    : t("agentWork.timeline.barLabel", { task, from, to: formatClock(span.end, language), elapsed });
  const text = `${task} · ${elapsed}`;
  const href = runHref(agentId, run.id);
  const inside = placement.side === "inside";
  const outside = placement.side === "right" || placement.side === "left";
  return (
    <>
      <Link
        to={href}
        aria-label={label}
        title={label}
        data-row={bar.row}
        className={cn(
          "absolute top-1 flex h-6 items-center overflow-hidden whitespace-nowrap rounded-md border text-xs font-medium tabular-nums hover:z-10 focus-visible:z-10",
          // Padding only where the text sits inside: a narrow bar must be exactly as wide as its box
          // (the stacking and the labels beside it are laid out from that box).
          inside ? "px-1.5" : "px-0",
          tone ? "status-chip" : "border-border bg-muted text-muted-foreground",
        )}
        style={{ left: `${box.left}%`, width: `${box.width}%`, ...(tone ? toneStyle(tone) : {}) }}
      >
        {inside ? <span className="truncate">{text}</span> : null}
      </Link>
      {outside ? (
        // The bar link carries the full label for keyboards and screen readers; this copy is for the eye.
        <Link
          to={href}
          tabIndex={-1}
          aria-hidden="true"
          title={label}
          className={cn(
            "absolute top-1 flex h-6 items-center whitespace-nowrap text-xs underline-offset-4 hover:underline",
            tone ? "text-foreground" : "text-muted-foreground",
            placement.side === "left" ? "justify-end" : null,
          )}
          style={
            placement.side === "right"
              ? { left: `${box.left + box.width + LABEL_GAP}%`, maxWidth: `${placement.maxWidth}%` }
              : { right: `${100 - box.left + LABEL_GAP}%`, maxWidth: `${placement.maxWidth}%` }
          }
        >
          <span className="truncate">{text}</span>
        </Link>
      ) : null}
    </>
  );
}

function LegendSwatch({ tone, dashed = false, label }: { tone: WorkTone | null; dashed?: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn(
          "h-2.5 w-4.5 rounded-sm border",
          tone ? "status-chip" : "border-border bg-muted",
          dashed ? "border-dashed" : null,
        )}
        style={tone ? toneStyle(tone) : undefined}
      />
      {label}
    </span>
  );
}

interface TimelineViewProps {
  agents: AgentWorkAgent[];
  /** Start of the server's timeline window (the last 12 hours). */
  windowStart: string;
  now: number;
}

/** "Bugünün çizelgesi": one lane per agent, one bar per run; overlapping runs stack downward. */
/**
 * The line under an agent's name: its normal slots in use (chat turns in its chat slots do not count, as on
 * the agents view), its chat slots when it has or uses any, and its room.
 */
function timelineLaneSub(agent: AgentWorkAgent, t: Translate): string {
  const lanes = laneSlotUse(agent);
  return [
    t("agentWork.timeline.laneSub", { used: lanes.normalUsed, max: agent.maxConcurrentRuns }),
    lanes.showChat ? t("agentWork.lane.meter", { used: lanes.chatUsed, total: lanes.chatTotal }) : null,
    agent.room?.name,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function TimelineView({ agents, windowStart, now }: TimelineViewProps) {
  const { t, language } = useAgentWorkText();
  const axis = useMemo(() => buildAxis(Date.parse(windowStart), now), [windowStart, now]);
  const lanes = useMemo(
    () =>
      timelineAgents(agents).map((agent) => ({
        agent,
        lane: layoutLane(agent.timelineRuns, (run) => runSpan(run, now), axis),
      })),
    [agents, now, axis],
  );
  const stackedNames = lanes.filter(({ lane }) => lane.bars.length > 0 && lane.rowCount > 1).map(({ agent }) => agent.name);
  const nowLeft = positionOn(axis, now);
  const nowLabel = t("agentWork.timeline.now", { time: formatClock(now, language) });

  return (
    <section aria-labelledby="agent-work-timeline" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agent-work-timeline" className="text-base font-semibold text-foreground">
          {t("agentWork.timeline.title")}{" "}
          <span className="text-sm font-medium text-muted-foreground">
            {new Date(axis.start).toDateString() === new Date(now).toDateString()
              ? t("agentWork.timeline.range", {
                day: formatDay(now, language),
                from: formatClock(axis.start, language),
                to: formatClock(axis.end, language),
              })
              : t("agentWork.timeline.rangeAcrossDays", {
                from: `${formatDay(axis.start, language)} ${formatClock(axis.start, language)}`,
                to: `${formatDay(axis.end, language)} ${formatClock(axis.end, language)}`,
              })}
          </span>
        </h2>
        <span className="text-xs text-muted-foreground">{t("agentWork.timeline.hint")}</span>
      </div>

      {lanes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t("agentWork.timeline.empty")}
        </p>
      ) : (
        // `isolate` keeps the sticky column's stacking inside this box, under the app's sticky top bar.
        <div className="isolate overflow-x-auto rounded-xl border border-border bg-card">
          <div className="min-w-160">
            <div className="flex">
              <div
                className={cn(
                  "sticky left-0 z-20 flex shrink-0 items-end border-r border-border bg-card px-3 pb-2 text-xs font-medium text-muted-foreground",
                  AGENT_COLUMN,
                )}
              >
                {t("agentWork.timeline.agentColumn")}
              </div>
              <div className="relative mx-4 h-12 min-w-0 flex-1" aria-hidden="true">
                <span
                  className="absolute top-1.5 -translate-x-full whitespace-nowrap rounded-full bg-destructive px-1.5 text-xs font-semibold text-destructive-foreground"
                  style={{ left: `${nowLeft}%` }}
                >
                  {nowLabel}
                </span>
                {axis.ticks.map((tick, index) => (
                  <span
                    key={tick.time}
                    className={cn(
                      "absolute bottom-2 whitespace-nowrap text-xs tabular-nums text-muted-foreground",
                      index === 0 ? null : index === axis.ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2",
                    )}
                    style={{ left: `${tick.left}%` }}
                  >
                    {formatClock(tick.time, language)}
                  </span>
                ))}
              </div>
            </div>
            <ul aria-label={t("agentWork.timeline.lanesLabel")}>
              {lanes.map(({ agent, lane }) => {
                const rows = lane.bars.length > 0 ? lane.rowCount : 0;
                return (
                  <li key={agent.id} className="flex border-t border-border" aria-label={agent.name} data-rows={rows}>
                    <div
                      className={cn(
                        "sticky left-0 z-20 flex shrink-0 flex-col gap-0.5 border-r border-border bg-card px-3 py-2",
                        AGENT_COLUMN,
                      )}
                    >
                      {/* On a phone the column is narrow: the name gets the room, not the avatar. */}
                      <AgentName
                        agent={agent}
                        size={20}
                        nameClassName="font-medium"
                        avatarClassName="hidden sm:inline-flex"
                      />
                      <span className="truncate text-xs text-muted-foreground">
                        {timelineLaneSub(agent, t)}
                      </span>
                    </div>
                    <div className="relative mx-4 min-w-0 flex-1 py-1">
                      {axis.ticks.map((tick) => (
                        <span
                          key={tick.time}
                          aria-hidden="true"
                          className="absolute inset-y-0 w-px bg-border"
                          style={{ left: `${tick.left}%` }}
                        />
                      ))}
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-destructive"
                        style={{ left: `${nowLeft}%` }}
                      />
                      {Array.from({ length: rows }, (_, row) => {
                        const rowBars = lane.bars.filter((bar) => bar.row === row);
                        // The same drawn boxes the lane was stacked by, so a label never covers a bar.
                        const placements = labelPlacements(
                          rowBars.map((bar) => bar.box),
                          { gap: LABEL_GAP },
                        );
                        return (
                          <div key={row} className="relative h-8">
                            {rowBars.map((bar, index) => (
                              <TimelineBar
                                key={bar.item.id}
                                agentId={agent.id}
                                bar={bar}
                                placement={placements[index]!}
                                now={now}
                              />
                            ))}
                          </div>
                        );
                      })}
                      {agent.limitWait ? (
                        <div className="relative flex h-8 items-center">
                          <LimitNote wait={agent.limitWait} now={now} className="relative w-full border-dashed" />
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <LegendSwatch tone="running" label={t("agentWork.timeline.legend.running")} />
        <LegendSwatch tone="long" label={t("agentWork.timeline.legend.long")} />
        <LegendSwatch tone={null} label={t("agentWork.timeline.legend.finished")} />
        <LegendSwatch tone="failed" label={t("agentWork.timeline.legend.failed")} />
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-0.5 bg-destructive" />
          {t("agentWork.timeline.legend.now")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="size-3" aria-hidden="true" />
          {t("agentWork.timeline.legend.limit")}
        </span>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t("agentWork.timeline.stackNote")}
        {stackedNames.length > 0 ? ` ${t("agentWork.timeline.stackedNow", { names: stackedNames.join(", ") })}` : ""}
      </p>
    </section>
  );
}
