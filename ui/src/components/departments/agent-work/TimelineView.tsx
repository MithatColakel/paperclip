import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { Clock } from "lucide-react";
import type { AgentWorkAgent, AgentWorkTimelineRun } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { groupByRoom, issueHref, runHref, runSourceKey } from "../../../pages/departments/agent-work/model";
import {
  planAgentWork,
  planReach,
  splitByAxisEnd,
  unlistedPlanCount,
  type AgentPlan,
  type PlannedWork,
} from "../../../pages/departments/agent-work/plan";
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
  localHourStart,
  nowScrollLeft,
  positionOn,
  runSpan,
  type LabelPlacement,
  type LaneBar,
  type TimeSpan,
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

/** A bar on an agent's lane: a run of the window, or (fork, UX §D) planned next work right of now. */
type LaneEntry =
  | { kind: "run"; id: string; run: AgentWorkTimelineRun }
  /** `order`: the work's place in the agent's next work (1 = first). */
  | { kind: "plan"; id: string; work: PlannedWork; order: number };
/** A planned bar at least this wide (percent) shows its order number when its text does not fit. */
const PLAN_ORDER_MIN_WIDTH = 2;
/**
 * While the now line is left of this (percent), the "now" pill and a lane note sit right of the line, beside the
 * planned work (and in view on a phone, where the timeline opens at the line); else they end at the line.
 */
const NOTE_AFTER_NOW_MAX = 80;

function entrySpan(entry: LaneEntry, now: number): TimeSpan {
  return entry.kind === "run" ? runSpan(entry.run, now) : { start: entry.work.start, end: entry.work.end };
}

function barTone(bar: LaneBar<LaneEntry>): WorkTone | null {
  if (bar.item.kind !== "run") return null;
  if (bar.item.run.finishedAt === null) return bar.span.end - bar.span.start >= LONG_RUN_MS ? "long" : "running";
  return FAILED_RUN_STATUSES.includes(bar.item.run.status) ? "failed" : null;
}

function runTask(run: AgentWorkTimelineRun, t: Translate): string {
  if (run.issue) return run.issue.identifier ? `${run.issue.identifier} · ${run.issue.title}` : run.issue.title;
  if (run.restricted) return t("agentWork.run.privateTask");
  return t(`agentWork.run.source.${runSourceKey(run.invocationSource)}`);
}

function plannedTask(work: PlannedWork, t: Translate): string {
  const { item } = work;
  if (item.issue) return item.issue.identifier ? `${item.issue.identifier} · ${item.issue.title}` : item.issue.title;
  if (item.restricted) return t("agentWork.run.privateTask");
  return item.kind === "run" ? t("agentWork.run.noTask") : t("agentWork.plan.queuedTask");
}

function plannedHref(agentId: string, work: PlannedWork): string | null {
  if (work.item.issue) return issueHref(work.item.issue);
  if (work.item.runId) return runHref(agentId, work.item.runId);
  return null;
}

/** The text of a bar: inside it when it is wide, else beside it, else only in its tooltip. */
function BarText({
  href,
  label,
  text,
  box,
  placement,
  emphasis,
}: {
  href: string | null;
  label: string;
  text: string;
  box: LaneBar<LaneEntry>["box"];
  placement: LabelPlacement;
  emphasis: boolean;
}) {
  if (placement.side !== "right" && placement.side !== "left") return null;
  const className = cn(
    "absolute top-1 flex h-6 items-center whitespace-nowrap text-xs underline-offset-4 hover:underline",
    emphasis ? "text-foreground" : "text-muted-foreground",
    placement.side === "left" ? "justify-end" : null,
  );
  const style =
    placement.side === "right"
      ? { left: `${box.left + box.width + LABEL_GAP}%`, maxWidth: `${placement.maxWidth}%` }
      : { right: `${100 - box.left + LABEL_GAP}%`, maxWidth: `${placement.maxWidth}%` };
  // The bar carries the full label for keyboards and screen readers; this copy is for the eye.
  return href ? (
    <Link to={href} tabIndex={-1} aria-hidden="true" title={label} className={className} style={style}>
      <span className="truncate">{text}</span>
    </Link>
  ) : (
    <span aria-hidden="true" title={label} className={className} style={style}>
      <span className="truncate">{text}</span>
    </span>
  );
}

function TimelineBar({
  agentId,
  bar,
  placement,
  now,
}: {
  agentId: string;
  bar: LaneBar<LaneEntry> & { item: { kind: "run" } };
  placement: LabelPlacement;
  now: number;
}) {
  const { t, language } = useAgentWorkText();
  const { run } = bar.item;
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
      <BarText href={href} label={label} text={text} box={box} placement={placement} emphasis={tone !== null} />
    </>
  );
}

/** Fork (agent work UX §D): one planned next work: dashed, and labelled an estimate. */
function PlanBar({
  agentId,
  bar,
  placement,
  now,
}: {
  agentId: string;
  bar: LaneBar<LaneEntry> & { item: { kind: "plan" } };
  placement: LabelPlacement;
  now: number;
}) {
  const { t, language } = useAgentWorkText();
  const { work, order } = bar.item;
  const { box } = bar;
  const task = plannedTask(work, t);
  const duration = formatDuration(work.end - work.start, t);
  const label = t("agentWork.plan.barLabel", {
    task,
    from: formatDayTime(work.start, language, now),
    to: formatClock(work.end, language),
    duration,
  });
  const href = plannedHref(agentId, work);
  const inside = placement.side === "inside";
  const className = cn(
    "absolute top-1 flex h-6 items-center overflow-hidden whitespace-nowrap rounded-md border border-dashed border-muted-foreground/60 bg-background text-xs text-muted-foreground hover:z-10 focus-visible:z-10",
    inside ? "px-1.5" : "justify-center px-0",
  );
  const style = { left: `${box.left}%`, width: `${box.width}%` };
  // A narrow bar shows its order (1, 2, 3…), so the next work still reads in order; the label says the rest.
  const content = inside ? (
    <span className="truncate">{task}</span>
  ) : box.width >= PLAN_ORDER_MIN_WIDTH ? (
    <span className="tabular-nums" aria-hidden="true">{order}</span>
  ) : null;
  return (
    <>
      {href ? (
        <Link to={href} aria-label={label} title={label} data-plan-row={bar.row} className={className} style={style}>
          {content}
        </Link>
      ) : (
        <span role="img" aria-label={label} title={label} data-plan-row={bar.row} className={className} style={style}>
          {content}
        </span>
      )}
      <BarText href={href} label={label} text={task} box={box} placement={placement} emphasis={false} />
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
          tone ? "status-chip" : dashed ? "border-muted-foreground/60 bg-background" : "border-border bg-muted",
          dashed ? "border-dashed" : null,
        )}
        style={tone ? toneStyle(tone) : undefined}
      />
      {label}
    </span>
  );
}

/**
 * The line under an agent's name: its normal slots in use (chat turns in its chat slots do not count, as on
 * the agents view), its chat slots when it has or uses any, and (fork, UX §D) the estimated length of its
 * next runs when it has planned work.
 */
function timelineLaneSub(agent: AgentWorkAgent, plan: AgentPlan, t: Translate): string {
  const lanes = laneSlotUse(agent);
  return [
    t("agentWork.timeline.laneSub", { used: lanes.normalUsed, max: agent.maxConcurrentRuns }),
    lanes.showChat ? t("agentWork.lane.meter", { used: lanes.chatUsed, total: lanes.chatTotal }) : null,
    plan.state === "planned" ? t("agentWork.plan.laneEstimate", { duration: formatDuration(agent.estimate.runMs, t) }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

interface TimelineViewProps {
  agents: AgentWorkAgent[];
  /** Start of the server's timeline window (the last 12 hours). */
  windowStart: string;
  now: number;
  /** The company has no rooms (UI tour A3): the lanes have no room header rows. */
  roomless?: boolean;
}

/**
 * "Bugünün çizelgesi": one lane per agent, in the room order of the agents view, one bar per run;
 * overlapping runs stack downward. Fork (UX §D): right of the now line, each agent's next work as
 * dashed bars: its runs in line, then its tasks to do by priority, each one estimated run long.
 */
export function TimelineView({ agents, windowStart, now, roomless = false }: TimelineViewProps) {
  const { t, language } = useAgentWorkText();
  const groups = useMemo(() => groupByRoom(agents), [agents]);
  const plans = useMemo(
    () => new Map(agents.map((agent) => [agent.id, planAgentWork(agent, now)])),
    [agents, now],
  );
  const reach = useMemo(() => planReach([...plans.values()], now), [plans, now]);
  const axis = useMemo(() => buildAxis(Date.parse(windowStart), now, localHourStart, reach), [windowStart, now, reach]);
  const lanes = useMemo(
    () =>
      new Map(
        agents.map((agent) => {
          const plan = plans.get(agent.id)!;
          const { shown, later } = splitByAxisEnd(plan.items, axis.end);
          const entries: LaneEntry[] = [
            ...agent.timelineRuns.map((run): LaneEntry => ({ kind: "run", id: run.id, run })),
            ...shown.map((work, index): LaneEntry => ({ kind: "plan", id: `plan-${index}`, work, order: index + 1 })),
          ];
          // Work after the axis, plus the next work the server counted but did not list (it comes last).
          const more = later + unlistedPlanCount(agent, plan);
          return [agent.id, { plan, more, lane: layoutLane(entries, (entry) => entrySpan(entry, now), axis) }] as const;
        }),
      ),
    [agents, plans, axis, now],
  );
  const stackedNames = groups
    .flatMap((group) => group.agents)
    .filter((agent) => {
      const lane = lanes.get(agent.id)!.lane;
      return lane.bars.some((bar) => bar.item.kind === "run") && lane.rowCount > 1;
    })
    .map((agent) => agent.name);
  const nowLeft = positionOn(axis, now);
  const nowLabel = t("agentWork.timeline.now", { time: formatClock(now, language) });
  const anyPlan = [...plans.values()].some((plan) => plan.state === "planned");
  // The "now" pill and a lane note sit right of the now line, or end at it when the line is near the right edge.
  const afterNow = nowLeft <= NOTE_AFTER_NOW_MAX;
  const noteStyle = afterNow
    ? { paddingLeft: `${nowLeft + LABEL_GAP}%` }
    : { paddingRight: `${100 - nowLeft + LABEL_GAP}%` };

  // Fork (agent work UX §D): on a phone the timeline is wider than its box; open it at the now line, so the
  // planned work right of it is in view. Once per axis, so a viewer's own scrolling is not undone each refresh.
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const axisRef = useRef<HTMLDivElement>(null);
  const nowLeftRef = useRef(nowLeft);
  nowLeftRef.current = nowLeft;
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const sticky = stickyRef.current;
    const axisBox = axisRef.current;
    if (!box || !sticky || !axisBox) return;
    const boxRect = box.getBoundingClientRect();
    const axisRect = axisBox.getBoundingClientRect();
    const left = nowScrollLeft({
      boxWidth: box.clientWidth,
      contentWidth: box.scrollWidth,
      stickyWidth: sticky.getBoundingClientRect().width,
      axisLeft: axisRect.left - boxRect.left - box.clientLeft + box.scrollLeft,
      axisWidth: axisRect.width,
      nowLeft: nowLeftRef.current,
    });
    if (left !== null) box.scrollLeft = left;
  }, [axis.start, axis.end]);

  return (
    <section aria-labelledby="agent-work-timeline" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agent-work-timeline" className="text-base font-semibold text-foreground">
          {t("agentWork.timeline.title")}{" "}
          <span className="text-sm font-medium text-muted-foreground">
            {new Date(axis.start).toDateString() === new Date(axis.end).toDateString()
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

      {agents.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t("agentWork.timeline.empty")}
        </p>
      ) : (
        // `isolate` keeps the sticky column's stacking inside this box, under the app's sticky top bar.
        <div ref={scrollRef} className="isolate overflow-x-auto rounded-xl border border-border bg-card">
          <div className="min-w-160">
            <div className="flex">
              <div
                ref={stickyRef}
                className={cn(
                  "sticky left-0 z-20 flex shrink-0 items-end border-r border-border bg-card px-3 pb-2 text-xs font-medium text-muted-foreground",
                  AGENT_COLUMN,
                )}
              >
                {t("agentWork.timeline.agentColumn")}
              </div>
              <div ref={axisRef} className="relative mx-4 h-12 min-w-0 flex-1" aria-hidden="true">
                <span
                  className={cn(
                    "absolute top-1.5 whitespace-nowrap rounded-full bg-destructive px-1.5 text-xs font-semibold text-destructive-foreground",
                    afterNow ? null : "-translate-x-full",
                  )}
                  style={{ left: `${nowLeft}%` }}
                  data-now-pill={afterNow ? "after" : "before"}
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
              {groups.map((group) => (
                <Fragment key={group.room?.id ?? "none"}>
                  {roomless ? null : (
                  <li className="border-t border-border bg-muted/40" data-room-header={group.room?.key ?? "none"}>
                    <span
                      className={cn(
                        "sticky left-0 flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-muted-foreground",
                        AGENT_COLUMN,
                      )}
                    >
                      {group.room ? (
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
                          style={group.room.color ? { backgroundColor: group.room.color } : undefined}
                        />
                      ) : null}
                      <span className="truncate">{group.room?.name ?? t("agentWork.rooms.none")}</span>
                    </span>
                  </li>
                  )}
                  {group.agents.map((agent) => {
                    const { plan, more, lane } = lanes.get(agent.id)!;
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
                          <span
                            className="truncate text-xs text-muted-foreground"
                            title={plan.state === "planned" ? t(`agentWork.plan.basis.${agent.estimate.basis}`) : undefined}
                          >
                            {timelineLaneSub(agent, plan, t)}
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
                            // The same drawn boxes the lane was stacked by, so a label never covers a bar. A planned
                            // bar's label never goes left of it, where it would read like a past run.
                            const placements = labelPlacements(
                              rowBars.map((bar) => bar.box),
                              { gap: LABEL_GAP, leftAllowed: (index) => rowBars[index]!.item.kind === "run" },
                            );
                            return (
                              <div key={row} className="relative h-8">
                                {rowBars.map((bar, index) =>
                                  bar.item.kind === "run" ? (
                                    <TimelineBar
                                      key={bar.item.id}
                                      agentId={agent.id}
                                      bar={bar as LaneBar<LaneEntry> & { item: { kind: "run" } }}
                                      placement={placements[index]!}
                                      now={now}
                                    />
                                  ) : (
                                    <PlanBar
                                      key={bar.item.id}
                                      agentId={agent.id}
                                      bar={bar as LaneBar<LaneEntry> & { item: { kind: "plan" } }}
                                      placement={placements[index]!}
                                      now={now}
                                    />
                                  ),
                                )}
                              </div>
                            );
                          })}
                          {more > 0 ? (
                            <p className="py-1 text-right text-xs text-muted-foreground" data-plan-more={more}>
                              {t("agentWork.plan.later", { count: more })}
                            </p>
                          ) : null}
                          {plan.state === "not_runnable" || plan.state === "limit_unknown" ? (
                            <p
                              className={cn("py-1 text-xs text-muted-foreground", afterNow ? null : "text-right")}
                              style={noteStyle}
                              data-plan-note={plan.state}
                            >
                              {t(plan.state === "not_runnable" ? "agentWork.plan.paused" : "agentWork.plan.limitUnknown")}
                            </p>
                          ) : null}
                          {agent.limitWait ? (
                            <div className="relative flex h-8 items-center">
                              <LimitNote wait={agent.limitWait} now={now} className="relative w-full border-dashed" />
                            </div>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </Fragment>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <LegendSwatch tone="running" label={t("agentWork.timeline.legend.running")} />
        <LegendSwatch tone="long" label={t("agentWork.timeline.legend.long")} />
        <LegendSwatch tone={null} label={t("agentWork.timeline.legend.finished")} />
        <LegendSwatch tone="failed" label={t("agentWork.timeline.legend.failed")} />
        <LegendSwatch tone={null} dashed label={t("agentWork.plan.legend")} />
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-0.5 bg-destructive" />
          {t("agentWork.timeline.legend.now")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Clock className="size-3" aria-hidden="true" />
          {t("agentWork.timeline.legend.limit")}
        </span>
      </div>
      {anyPlan ? <p className="text-sm leading-relaxed text-muted-foreground">{t("agentWork.plan.note")}</p> : null}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t("agentWork.timeline.stackNote")}
        {stackedNames.length > 0 ? ` ${t("agentWork.timeline.stackedNow", { names: stackedNames.join(", ") })}` : ""}
      </p>
    </section>
  );
}
