import { useId, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { releaseRollout, type RoadmapItemSummary } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { RoomChip } from "../RoomChip";
import { releaseLocale } from "../releases/release-tag-format";
import { KindBadge, RoadmapStatusPill } from "./RoadmapStatusPill";
import { estimateNoteKey, hueStyle, planName, usePlanDatesText, useScheduleExplanation } from "./roadmap-format";
import { useRoadmapHref } from "./roadmap-links";
import { planDates } from "./roadmap-model";
import { STATUS_FILL_TEXT, planPlatform, releaseFlow } from "./roadmap-status";
import { releaseName, releaseTaskCounts, taskStatusText, waitingTaskText } from "./roadmap-work";

const DONE_HUE = hueStyle("--status-task-icon-done");

/**
 * Fork (roadmap B4): a release's way in the owner's six words (planlandı →
 * yapılıyor → test → inceleme → mağaza → yayında), the current step marked.
 * The current step also names the stored status when its words differ
 * ("İnceleme · şu an (Yayına hazır)"); the other steps name theirs to screen
 * readers and on hover.
 */
export function ReleaseFlowSteps({ item }: { item: Pick<RoadmapItemSummary, "kind" | "status" | "metadata"> }) {
  const { t } = useForkTranslation();
  const flow = releaseFlow(item.status, planPlatform(item));
  if (flow.cancelled) {
    return <p className="text-xs font-medium text-destructive">{t("roadmap.flow.cancelled")}</p>;
  }
  const current = flow.steps.find((entry) => entry.state === "current");
  return (
    <ol
      aria-label={current ? t("roadmap.flow.labelNow", { step: t(`roadmap.flow.steps.${current.step}`) }) : t("roadmap.flow.label")}
      className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-xs"
    >
      {flow.steps.map((entry, index) => {
        const done = entry.state === "done";
        const isCurrent = entry.state === "current";
        const label = t(`roadmap.flow.steps.${entry.step}`);
        const status = t(`roadmap.status.${entry.status}`);
        const sameWords = status.toLocaleLowerCase() === label.toLocaleLowerCase();
        return (
          <li
            key={entry.step}
            aria-current={isCurrent ? "step" : undefined}
            title={t("roadmap.flow.stepTitle", { step: label, status })}
            className="flex items-center gap-1"
            data-step={entry.step}
            data-state={entry.state}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded-full border",
                done && cn("status-fill border-transparent", STATUS_FILL_TEXT),
                isCurrent && "border-foreground bg-foreground",
                !done && !isCurrent && "border-border bg-background",
              )}
              style={done ? DONE_HUE : undefined}
            >
              {done ? <Check className="size-3" /> : null}
              {isCurrent ? <span className="size-1.5 rounded-full bg-background" /> : null}
            </span>
            <span className={cn(isCurrent ? "font-semibold text-foreground" : done ? "text-foreground" : "text-muted-foreground")}>
              {label}
              {isCurrent ? (
                <span className="font-normal text-muted-foreground">
                  {` · ${sameWords ? t("roadmap.flow.now") : t("roadmap.flow.nowStatus", { status })}`}
                </span>
              ) : !sameWords ? (
                <span className="sr-only">{` (${t("roadmap.flow.stepStatus", { status })})`}</span>
              ) : null}
            </span>
            {index < flow.steps.length - 1 ? (
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Fork (release-work), owner 2026-11-30: how far a release has rolled out over its fleet ("45/45 sunucuda"), from
 * `metadata.rollout`, which the agent that rolls it out keeps (NodeOps for VPN-Node). Nothing when none is stored.
 */
export function ReleaseRolloutLine({ item }: { item: Pick<RoadmapItemSummary, "kind" | "metadata"> }) {
  const { t } = useForkTranslation();
  const rollout = item.kind === "release" ? releaseRollout(item.metadata) : null;
  if (!rollout) return null;
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="release-rollout">
      <span className="sr-only">{`${t("roadmap.work.rolloutLabel")}: `}</span>
      <DoneBar done={rollout.done} total={rollout.total} />
      <span className={rollout.done === rollout.total ? "text-foreground" : undefined}>
        {t("roadmap.work.rollout", { done: rollout.done, total: rollout.total })}
      </span>
    </span>
  );
}

/** Done of all tasks as a thin bar (the share is data, so it is a percent width). */
function DoneBar({ done, total }: { done: number; total: number }) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <span aria-hidden="true" className="block h-1.5 w-24 overflow-hidden rounded-full bg-muted">
      <span className="status-fill block h-full rounded-full" style={{ ...DONE_HUE, width: `${percent}%` }} />
    </span>
  );
}

function TaskNumbers({ item }: { item: RoadmapItemSummary }) {
  const { t } = useForkTranslation();
  const counts = releaseTaskCounts(item);
  if (counts.total === 0) {
    return <span className="text-xs text-muted-foreground">{t("roadmap.work.noTasks")}</span>;
  }
  const parts = [t("roadmap.work.done", { count: counts.done }), t("roadmap.work.open", { count: counts.open })];
  if (counts.waiting !== null && counts.waiting > 0) parts.push(t("roadmap.work.waiting", { count: counts.waiting }));
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground">
      <DoneBar done={counts.done} total={counts.total} />
      <span>
        <span className="sr-only">{`${t("roadmap.work.tasks")}: `}</span>
        {parts.join(" · ")}
      </span>
    </span>
  );
}

function WaitingTasks({ item }: { item: RoadmapItemSummary }) {
  const { t, i18n } = useForkTranslation();
  const waiting = item.waiting;
  if (!waiting || waiting.total === 0) return null;
  const more = waiting.total - waiting.tasks.length;
  const locale = releaseLocale(i18n.language);
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-muted/50 px-3 py-2.5">
      <p className="text-xs font-medium text-foreground">{t("roadmap.work.waitingTitle")}</p>
      <ul className="flex flex-col gap-1.5">
        {waiting.tasks.map((task) => {
          const href = `/issues/${task.identifier ?? task.id}`;
          // Its stated wait, else the tasks it waits for with who holds them and their status.
          const what = waitingTaskText(task, t, locale);
          return (
            <li key={task.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              <Link to={href} className="font-mono text-xs text-muted-foreground underline-offset-4 hover:underline">
                {task.identifier ?? "—"}
              </Link>
              <Link to={href} className="min-w-0 text-foreground underline-offset-4 hover:underline">
                {task.title}
              </Link>
              <span className="text-xs text-muted-foreground">
                {t("releases.tag.waiting", { what })}
                {task.assigneeAgentName ? ` · ${task.assigneeAgentName}` : ""}
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 ? <p className="text-xs text-muted-foreground">{t("roadmap.work.moreWaiting", { count: more })}</p> : null}
    </div>
  );
}

/**
 * The tasks that ship with a release (B4), behind "İşler (N)": the first ones
 * with their status, and a link to the release page for the rest.
 */
function ReleaseTasks({ item }: { item: RoadmapItemSummary }) {
  const { t } = useForkTranslation();
  const roadmapHref = useRoadmapHref();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const list = item.taskList;
  if (!list || list.total === 0) return null;
  const more = list.total - list.tasks.length;
  return (
    <div className="flex flex-col gap-1.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-11 self-start px-2 sm:h-8"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight aria-hidden="true" className={cn("size-4 transition-transform", open && "rotate-90")} />
        {t("roadmap.work.taskList", { count: list.total })}
      </Button>
      <div id={listId}>
        {open ? (
          <div className="flex flex-col gap-1.5 px-2">
            <ul aria-label={t("roadmap.work.taskListLabel")} className="flex flex-col gap-1.5">
              {list.tasks.map((task) => {
                const href = `/issues/${task.identifier ?? task.id}`;
                return (
                  <li key={task.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                    <Link to={href} className="font-mono text-xs text-muted-foreground underline-offset-4 hover:underline">
                      {task.identifier ?? "—"}
                    </Link>
                    <Link to={href} className="min-w-0 text-foreground underline-offset-4 hover:underline">
                      {task.title}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {[taskStatusText(task.status, t), task.assigneeAgentName].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                );
              })}
            </ul>
            {more > 0 ? (
              <Link to={roadmapHref(item.id)} className="text-xs font-medium text-foreground underline-offset-4 hover:underline">
                {t("roadmap.work.moreTasks", { count: more })}
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface RoadmapPlanRowProps {
  item: RoadmapItemSummary;
  /** The All view names each plan's room (roadmap B2). */
  showRoom: boolean;
  /** Inside a product lane the bare version is enough; elsewhere the plan's one name. */
  shortName?: boolean;
  /** The list view says which timeline row the plan takes. */
  rowLabel?: string | null;
}

/**
 * One plan as a row: its name, status and room, its dates (estimates marked
 * and explained, B3) and its tasks; a release also shows its flow and what
 * waits (B4).
 */
export function RoadmapPlanRow({ item, showRoom, shortName = false, rowLabel = null }: RoadmapPlanRowProps) {
  const { t } = useForkTranslation();
  const roadmapHref = useRoadmapHref();
  const datesText = usePlanDatesText();
  const explain = useScheduleExplanation();
  const dates = planDates(item);
  const estimateKey = estimateNoteKey(dates);
  const how = explain(item);
  const name = shortName ? planName(item) : item.kind === "release" ? releaseName(item) : item.displayLabel ?? item.title;
  return (
    // `relative` keeps the screen-reader-only labels inside the row; without it they stretch the page.
    <li
      className="relative flex flex-col gap-2.5 border-t border-border py-3.5 first:border-t-0"
      data-testid="roadmap-plan-row"
      data-plan-id={item.id}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link to={roadmapHref(item.id)} className="text-sm font-semibold text-foreground underline-offset-4 hover:underline">
              {name}
            </Link>
            <RoadmapStatusPill status={item.status} />
            {item.kind === "campaign" ? <KindBadge kind="campaign" /> : null}
            {showRoom ? (
              item.department ? (
                <span
                  className="inline-flex items-center gap-1.5"
                  title={item.departmentSource === "product" ? t("roadmap.work.roomFromProduct") : undefined}
                >
                  <RoomChip name={item.department.name} color={item.department.color} />
                  {/* B2: a room borrowed from the product says so in words, also on phones. */}
                  {item.departmentSource === "product" ? (
                    <span className="text-xs text-muted-foreground">{t("roadmap.work.roomFromProductShort")}</span>
                  ) : null}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">{t("roadmap.work.noRoom")}</span>
              )
            ) : null}
          </div>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>
              <span className="sr-only">{`${t("roadmap.work.dates")}: `}</span>
              {datesText(dates)}
            </span>
            {estimateKey ? (
              <span className="rounded-full border border-dashed border-border px-1.5 text-foreground">{t(estimateKey)}</span>
            ) : null}
            {rowLabel ? <span>{rowLabel}</span> : null}
          </p>
          {how.length > 0 ? <p className="text-xs leading-relaxed text-muted-foreground">{how.join(" ")}</p> : null}
          <ReleaseRolloutLine item={item} />
        </div>
        <div className="shrink-0">
          <TaskNumbers item={item} />
        </div>
      </div>
      {item.kind === "release" ? <ReleaseFlowSteps item={item} /> : null}
      {item.kind === "release" ? <WaitingTasks item={item} /> : null}
      {item.kind === "release" ? <ReleaseTasks item={item} /> : null}
    </li>
  );
}
