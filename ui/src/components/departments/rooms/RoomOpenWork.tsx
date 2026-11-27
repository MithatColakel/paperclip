import { useQuery } from "@tanstack/react-query";
import { DEPARTMENT_OPEN_WORK_PRIORITIES } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { roomsApi, roomsKeys } from "../../../api/rooms";
import { useForkTranslation } from "../../../i18n";
import { PriorityIcon } from "../../PriorityIcon";
import { SectionError } from "./SectionError";
import { isOpenWorkPriority, openWorkBars } from "./room-helpers";

/** Status hue (an existing CSS variable) each priority's bar is drawn in. */
const PRIORITY_TONE: Record<(typeof DEPARTMENT_OPEN_WORK_PRIORITIES)[number], string> = {
  critical: "var(--status-task-blocked)",
  high: "var(--status-task-todo)",
  medium: "var(--status-task-in_progress)",
  low: "var(--status-task-backlog)",
};

/**
 * "Önceliğe göre açık işler": how many open tasks of the room wait at each
 * priority, and the first few of them.
 */
export function RoomOpenWork({ departmentId }: { departmentId: string }) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: roomsKeys.openWork(departmentId),
    queryFn: () => roomsApi.openWork(departmentId),
  });
  const data = query.data;

  return (
    <section
      aria-labelledby="room-open-work-title"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="room-open-work-title" className="text-sm font-semibold text-foreground">
          {t("rooms.openWork.title")}
        </h2>
        {data ? <span className="text-xs text-muted-foreground">{t("rooms.openWork.total", { count: data.total })}</span> : null}
      </div>
      {query.isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {query.isError && !data ? (
        <SectionError title={t("rooms.openWork.loadError")} error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {data && data.total === 0 ? <p className="text-sm text-muted-foreground">{t("rooms.openWork.empty")}</p> : null}
      {data && data.total > 0 ? (
        <>
          <ul className="flex flex-col gap-2" aria-label={t("rooms.openWork.label")}>
            {openWorkBars(data).map((bar) => {
              const label = t(`rooms.openWork.priority.${bar.priority}`);
              return (
                <li
                  key={bar.priority}
                  className="flex items-center gap-2 text-sm"
                  aria-label={t("rooms.openWork.countLabel", { priority: label, count: bar.count })}
                >
                  <span aria-hidden="true" className="w-16 shrink-0 text-muted-foreground">
                    {label}
                  </span>
                  <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${bar.percent}%`, backgroundColor: PRIORITY_TONE[bar.priority] }}
                    />
                  </span>
                  <span aria-hidden="true" className="w-8 shrink-0 text-right font-medium tabular-nums text-foreground">
                    {bar.count}
                  </span>
                </li>
              );
            })}
          </ul>
          {data.top.length > 0 ? (
            <div className="flex flex-col gap-1 border-t border-border pt-3">
              <h3 className="text-xs font-medium text-muted-foreground">{t("rooms.openWork.topTitle")}</h3>
              <ul className="flex flex-col">
                {data.top.map((task) => (
                  <li key={task.id}>
                    <Link
                      to={`/issues/${task.identifier ?? task.id}`}
                      className="flex min-h-9 items-center gap-2 text-sm text-foreground underline-offset-4 hover:underline"
                    >
                      <PriorityIcon priority={task.priority} />
                      {isOpenWorkPriority(task.priority) ? (
                        <span className="sr-only">{t(`rooms.openWork.priority.${task.priority}`)}</span>
                      ) : null}
                      {task.identifier ? (
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">{task.identifier}</span>
                      ) : null}
                      <span className="min-w-0 truncate">{task.title}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <Link to="/issues" className="self-start text-sm font-medium text-foreground underline-offset-4 hover:underline">
            {t("rooms.openWork.allTasks")}
          </Link>
        </>
      ) : null}
    </section>
  );
}
