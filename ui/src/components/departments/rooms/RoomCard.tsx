import { ChevronRight, CircleAlert, CircleCheck, ListTodo, Megaphone, Rocket } from "lucide-react";
import type { DepartmentSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { AgentBadge, AgentChip, PeopleGroup, RoomDot } from "./RoomVisuals";
import {
  agentHref,
  formatDay,
  membersByRole,
  roadmapItemName,
  roomAgentsWithLead,
  type AgentDisplayStatus,
  type RoomHighlight,
} from "./room-helpers";

const MAX_AGENT_CHIPS = 6;

interface RoomCardProps {
  room: DepartmentSummary;
  /** Null until the roadmap has loaded (or when it could not be loaded). */
  highlight: RoomHighlight | null;
  /** True when the roadmap could not be loaded, so no highlight can be computed. */
  highlightFailed?: boolean;
  runningCount: number;
  statusOf: (agent: { id: string; status: string }) => AgentDisplayStatus;
  urlKeyOf: (agentId: string) => string | null;
}

/** Highlight text of a room card, from real roadmap data only. */
function useHighlightText() {
  const { t, i18n } = useForkTranslation();
  return (highlight: RoomHighlight): string => {
    if (highlight.kind === "none") return t("rooms.highlight.none");
    if (highlight.kind === "openTasks") return t("rooms.highlight.openTasks", { count: highlight.count });
    const { item, milestone, when } = highlight;
    const name = roadmapItemName(item);
    const status = t(`rooms.roadmapStatus.${item.status}`);
    if (!milestone || when === "undated") return t("rooms.highlight.undated", { name, status });
    const date = formatDay(milestone.date, i18n.language);
    const subject =
      item.kind === "release" ? "release" : milestone.type === "start" ? "campaignStart" : "campaign";
    return t(`rooms.highlight.${subject}${when === "overdue" ? "Overdue" : "Upcoming"}`, { name, status, date });
  };
}

function HighlightIcon({ highlight }: { highlight: RoomHighlight }) {
  const className = "size-4 shrink-0 text-muted-foreground";
  if (highlight.kind === "item") {
    return highlight.item.kind === "campaign" ? (
      <Megaphone aria-hidden="true" className={className} />
    ) : (
      <Rocket aria-hidden="true" className={className} />
    );
  }
  if (highlight.kind === "openTasks") return <ListTodo aria-hidden="true" className={className} />;
  return <CircleCheck aria-hidden="true" className={className} />;
}

/** One room on the Building page: people, agents, numbers and one line from its roadmap. */
export function RoomCard({ room, highlight, highlightFailed = false, runningCount, statusOf, urlKeyOf }: RoomCardProps) {
  const { t } = useForkTranslation();
  const highlightText = useHighlightText();
  const { deciders, members } = membersByRole(room);
  const roomHref = `/rooms/${room.key}`;
  // Same agents as the room page (the lead included), so every screen counts alike.
  const agents = roomAgentsWithLead(room);
  const shownAgents = agents.slice(0, MAX_AGENT_CHIPS);
  const hiddenAgents = agents.length - shownAgents.length;
  const highlightHref =
    highlight?.kind === "item" ? `/roadmap/${highlight.item.id}` : highlight?.kind === "openTasks" ? roomHref : null;
  const highlightClass =
    "flex min-h-11 items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm text-foreground";

  return (
    <article className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <header className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-base font-semibold leading-snug text-foreground">
          <Link to={roomHref} className="inline-flex max-w-full items-center gap-2 hover:underline">
            <RoomDot color={room.color} />
            <span className="truncate">{room.name}</span>
          </Link>
        </h3>
        <span className="shrink-0 text-xs text-muted-foreground">
          {t("rooms.card.agents", { count: agents.length })}
        </span>
      </header>

      <div className="flex flex-col gap-2">
        <PeopleGroup
          label={t("rooms.people.deciders")}
          people={deciders}
          emptyText={t("rooms.people.ownerDecides")}
        />
        <PeopleGroup label={t("rooms.people.members")} people={members} />
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("rooms.people.lead")}</span>
          {room.leadAgent ? (
            <Link
              to={agentHref(room.leadAgent, urlKeyOf(room.leadAgent.id))}
              className="inline-flex min-w-0 items-center gap-2 text-foreground hover:underline"
            >
              <AgentBadge name={room.leadAgent.name} />
              <span className="truncate">{room.leadAgent.name}</span>
            </Link>
          ) : (
            <span className="text-foreground">{t("rooms.people.noLead")}</span>
          )}
        </div>
      </div>

      {agents.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={t("rooms.people.agents")}>
          {shownAgents.map((agent) => (
            <li key={agent.id} className="max-w-full">
              <AgentChip agent={agent} status={statusOf(agent)} urlKey={urlKeyOf(agent.id)} />
            </li>
          ))}
          {hiddenAgents > 0 ? (
            <li>
              <Link
                to={`${roomHref}?tab=agents`}
                aria-label={t("rooms.card.moreAgentsLabel", { count: hiddenAgents })}
                className="inline-flex min-h-8 items-center rounded-full border border-border px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent"
              >
                {t("rooms.card.moreAgents", { count: hiddenAgents })}
              </Link>
            </li>
          ) : null}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("rooms.card.noAgents")}</p>
      )}

      <dl className="grid grid-cols-3 gap-2 border-t border-border pt-3">
        {(
          [
            ["running", runningCount],
            ["pending", room.stats.pendingDecisions],
            ["done", room.stats.doneToday],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="flex min-w-0 flex-col-reverse justify-end gap-0.5">
            <dt className="text-xs leading-snug text-muted-foreground">{t(`rooms.stats.${key}`)}</dt>
            <dd className="flex items-center gap-1.5 text-lg font-semibold leading-tight text-foreground">
              {key === "pending" && value > 0 ? (
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-(--status-task-icon-todo)" />
              ) : null}
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {!highlight ? (
        highlightFailed ? (
          <p className={cn(highlightClass, "text-muted-foreground")}>
            <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{t("rooms.highlight.error")}</span>
          </p>
        ) : (
          <p className={cn(highlightClass, "text-muted-foreground")}>{t("common.loading")}</p>
        )
      ) : highlightHref ? (
        <Link to={highlightHref} className={cn(highlightClass, "transition-colors hover:bg-accent")}>
          <HighlightIcon highlight={highlight} />
          <span className="min-w-0 flex-1 wrap-anywhere">{highlightText(highlight)}</span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      ) : (
        <p className={highlightClass}>
          <HighlightIcon highlight={highlight} />
          <span className="min-w-0 flex-1 wrap-anywhere">{highlightText(highlight)}</span>
        </p>
      )}
    </article>
  );
}
