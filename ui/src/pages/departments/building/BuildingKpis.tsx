import type {
  DecisionCenterResponse,
  DepartmentSummary,
  DepartmentsTotals,
  RoadmapItemSummary,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { useForkTranslation } from "../../../i18n";
import { formatDeadline } from "../../../components/departments/DecisionCenterCard";
import { StatTile } from "../../../components/departments/rooms/RoomVisuals";
import {
  countAgentStatuses,
  deadlineSummary,
  doneByRoom,
  roadmapItemName,
  urgentDecisionCount,
  type AgentDisplayStatus,
} from "../../../components/departments/rooms/room-helpers";

const SHOWN_RELEASES = 3;
const UNKNOWN = "—";

interface BuildingKpisProps {
  decisions: DecisionCenterResponse | undefined;
  decisionsLoading: boolean;
  /** The decision center could not be loaded and nothing is cached. */
  decisionsFailed: boolean;
  departments: DepartmentSummary[];
  /** Company-wide counts, each task once (rooms can share a task); missing from an older server. */
  totals: DepartmentsTotals | undefined;
  /** Display status of every company agent that is not shut down; null while unknown. */
  agentStatuses: AgentDisplayStatus[] | null;
  /** The agents list could not be loaded and nothing is cached. */
  agentsFailed: boolean;
  readyReleases: RoadmapItemSummary[] | null;
  /** The roadmap could not be loaded and nothing is cached. */
  releasesFailed: boolean;
  now: Date;
  /**
   * Fork (UI tour A1): the company has no rooms yet. The "done in 24 hours" tile is left out: the server
   * sends those counts (`totals`) only once rooms exist, and a missing count must not read as a failure.
   */
  roomless?: boolean;
}

/** The four numbers under the summary, all read from the API. A failed read shows "—", never a zero. */
export function BuildingKpis({
  decisions,
  decisionsLoading,
  decisionsFailed,
  departments,
  totals,
  agentStatuses,
  agentsFailed,
  readyReleases,
  releasesFailed,
  now,
  roomless = false,
}: BuildingKpisProps) {
  const { t, i18n } = useForkTranslation();
  const failedNote = t("building.sectionError");
  // The company's own count: a task two rooms share is one task here, unlike the sum of the rooms,
  // and the split by room counts each task in one room, so it never adds up to more.
  const done = totals ? totals.doneLast24h : UNKNOWN;
  const doneRooms = doneByRoom(departments, totals?.doneLast24hByDepartment);
  // Both numbers come from the same decision list (routed and unrouted alike).
  const othersWaiting = decisions ? Math.max(0, decisions.counts.all - decisions.counts.mine) : 0;

  let decisionValue: string | number = UNKNOWN;
  let decisionNote: string = t("common.loading");
  const myCount = decisions?.counts.mine ?? 0;
  if (decisionsFailed) {
    decisionNote = failedNote;
  } else if (decisions && !decisionsLoading) {
    const items = decisions.items;
    const urgent = urgentDecisionCount(items);
    const deadlines = deadlineSummary(items, now);
    decisionValue = myCount;
    decisionNote = [
      myCount === 0 ? t("building.kpi.noDecisions") : null,
      urgent > 0 ? t("building.kpi.urgent", { count: urgent }) : null,
      deadlines.overdue > 0 ? t("building.kpi.overdue", { count: deadlines.overdue }) : null,
      deadlines.next ? t("building.kpi.nearest", { time: formatDeadline(deadlines.next, i18n.language, now) }) : null,
      othersWaiting > 0 ? t("building.kpi.othersWaiting", { count: othersWaiting }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  let runningValue: string = UNKNOWN;
  let runningNote: string = agentsFailed ? failedNote : t("common.loading");
  if (!agentStatuses && agentsFailed && totals) {
    // Without the agent list only the company's own count is known.
    runningValue = String(totals.runningAgents);
  }
  if (agentStatuses) {
    const counts = countAgentStatuses(agentStatuses);
    const paused = counts.paused + counts.pending_approval;
    runningValue = t("building.kpi.runningValue", { running: counts.running, total: agentStatuses.length });
    runningNote =
      agentStatuses.length === 0
        ? t("building.kpi.noAgents")
        : [
            t("building.kpi.idle", { count: counts.idle }),
            paused > 0 ? t("building.kpi.paused", { count: paused }) : null,
            counts.error > 0 ? t("building.kpi.error", { count: counts.error }) : null,
          ]
            .filter(Boolean)
            .join(" · ");
  }

  return (
    <section
      aria-label={t("building.kpi.label")}
      className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2", roomless ? "xl:grid-cols-3" : "xl:grid-cols-4")}
    >
      <StatTile
        label={t("building.kpi.myDecisions")}
        value={decisionValue}
        tone={typeof decisionValue === "number" && decisionValue > 0 ? "attention" : "default"}
        note={decisionNote}
      />
      <StatTile label={t("building.kpi.running")} value={runningValue} note={runningNote} />
      {roomless ? null : (
        <StatTile
          label={t("building.kpi.done")}
          value={done}
          note={
            !totals
              ? failedNote
              : totals.doneLast24h === 0
                ? t("building.kpi.noneDone")
                : doneRooms.length > 0
                  ? t("building.kpi.byRoom", { rooms: doneRooms.map((room) => `${room.name} ${room.count}`).join(" · ") })
                  : undefined
          }
        />
      )}
      <StatTile
        label={t("building.kpi.ready")}
        value={readyReleases ? readyReleases.length : UNKNOWN}
        note={
          readyReleases
            ? readyReleases.length === 0
              ? t("building.kpi.noneReady")
              : undefined
            : releasesFailed
              ? failedNote
              : undefined
        }
      >
        {readyReleases && readyReleases.length > 0 ? (
          <ul className="flex flex-col gap-1 text-xs">
            {readyReleases.slice(0, SHOWN_RELEASES).map((item) => (
              <li key={item.id} className="min-w-0">
                <Link to={`/roadmap/${item.id}`} className="block truncate text-foreground underline-offset-4 hover:underline">
                  {roadmapItemName(item)}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </StatTile>
    </section>
  );
}
