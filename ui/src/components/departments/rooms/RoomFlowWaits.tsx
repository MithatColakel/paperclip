import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Hourglass } from "lucide-react";
import { DEPARTMENT_FLOW_WAIT_MAX_LIMIT, type FlowWaitList } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { roomsApi, roomsKeys } from "../../../api/rooms";
import type { Translate } from "../../../pages/departments/agent-work/time";
import { useNow } from "../../../pages/departments/agent-work/useNow";
import { toneStyle } from "../agent-work/tone";
import { useAgentWorkText } from "../agent-work/useAgentWorkText";
import { SectionError } from "./SectionError";
import {
  coordinatorSummary,
  hasFlowWaits,
  unassignedSummary,
  unlistedCount,
  waitTaskDetails,
  waitTaskHref,
} from "./flow-waits";

/** Ages move on this beat between reads. */
const NOW_REFRESH_MS = 60_000;

function WaitList({
  id,
  title,
  summary,
  note,
  list,
  now,
  t,
  onShowAll,
  loadingAll,
}: {
  id: string;
  title: string;
  summary: string;
  note?: string | null;
  list: FlowWaitList;
  now: number;
  t: Translate;
  /** Names every task of the list (up to the server's limit); absent once they are all asked for. */
  onShowAll?: () => void;
  loadingAll?: boolean;
}) {
  const more = unlistedCount(list);
  return (
    <div className="flex flex-col gap-1.5 border-t border-border pt-3">
      <h3 id={id} className="text-sm font-semibold text-foreground">
        {title}
      </h3>
      <p className="text-sm text-foreground">{summary}</p>
      {note ? <p className="text-xs text-muted-foreground wrap-anywhere">{note}</p> : null}
      {list.top.length > 0 ? (
        <ul aria-labelledby={id} className="flex flex-col">
          {list.top.map((task) => (
            <li key={task.id} className="border-t border-border first:border-t-0">
              <Link
                to={waitTaskHref(task)}
                className="flex min-h-11 min-w-0 flex-col justify-center gap-0.5 py-1.5 text-sm text-foreground underline-offset-4 hover:underline"
              >
                <span className="flex min-w-0 items-baseline gap-2">
                  {task.identifier ? (
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{task.identifier}</span>
                  ) : null}
                  <span className="min-w-0 truncate">{task.title}</span>
                </span>
                <span className="min-w-0 text-xs text-muted-foreground wrap-anywhere">{waitTaskDetails(task, now, t)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {more > 0 && onShowAll ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto min-h-11 self-start px-0 text-xs"
          aria-describedby={id}
          disabled={loadingAll}
          onClick={onShowAll}
        >
          {loadingAll ? t("rooms.waits.loadingAll") : t("rooms.waits.showAll", { count: list.count })}
        </Button>
      ) : more > 0 ? (
        <p className="text-xs text-muted-foreground">{t("rooms.waits.more", { count: more })}</p>
      ) : null}
    </div>
  );
}

/**
 * "Bekleyen işler" (fork, plan §7.12): the room's tasks with no owner and the
 * build work its coordinator has held for over a day. Shown only when there is
 * one; an empty room stays quiet. A failed read says so.
 */
export function RoomFlowWaits({ departmentId }: { departmentId: string }) {
  const { t } = useAgentWorkText();
  const now = useNow(NOW_REFRESH_MS);
  // "Show all": the same lists with every task named (up to the server's limit), for this room only.
  const [showAllFor, setShowAllFor] = useState<string | null>(null);
  const showAll = showAllFor === departmentId;
  const limit = showAll ? DEPARTMENT_FLOW_WAIT_MAX_LIMIT : undefined;
  const query = useQuery({
    queryKey: roomsKeys.flowWaits(departmentId, limit),
    queryFn: () => (limit ? roomsApi.flowWaits(departmentId, limit) : roomsApi.flowWaits(departmentId)),
    // Keep this room's short lists on screen while the full ones load (never another room's).
    placeholderData: (previous) => (previous?.departmentId === departmentId ? previous : undefined),
  });
  const data = query.data;
  const loadingAll = showAll && query.isPlaceholderData;
  // The button stays (disabled) while the full lists load; then any rest beyond the limit is only counted.
  const expand = showAll && !loadingAll ? undefined : () => setShowAllFor(departmentId);

  if (query.isError && !data) {
    return <SectionError title={t("rooms.waits.loadError")} error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!data || !hasFlowWaits(data)) return null;

  return (
    <section
      aria-labelledby="room-waits-title"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="status-chip flex size-8 shrink-0 items-center justify-center rounded-lg border"
          style={toneStyle("waiting")}
        >
          <Hourglass className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="room-waits-title" className="text-base font-semibold text-foreground">
            {t("rooms.waits.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("rooms.waits.rule")}</p>
        </div>
      </div>
      {data.unassigned.count > 0 ? (
        <WaitList
          id="room-waits-unassigned"
          title={t("rooms.waits.unassignedTitle")}
          summary={unassignedSummary(data.unassigned, now, t)}
          list={data.unassigned}
          now={now}
          t={t}
          onShowAll={expand}
          loadingAll={loadingAll}
        />
      ) : null}
      {data.coordinator.count > 0 ? (
        <WaitList
          id="room-waits-coordinator"
          title={t("rooms.waits.coordinatorTitle")}
          summary={coordinatorSummary(data.coordinator, now, t)}
          note={data.coordinator.agent ? t("rooms.waits.coordinator", { name: data.coordinator.agent.name }) : null}
          list={data.coordinator}
          now={now}
          t={t}
          onShowAll={expand}
          loadingAll={loadingAll}
        />
      ) : null}
      <p className="text-xs text-muted-foreground">{t("rooms.waits.ageHint")}</p>
    </section>
  );
}
