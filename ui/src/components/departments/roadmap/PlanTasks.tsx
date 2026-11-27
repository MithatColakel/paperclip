import { useId, useState } from "react";
import { ArrowRightLeft, Pencil, Plus, RotateCcw, Wrench, X } from "lucide-react";
import type { RoadmapItemDetail, RoadmapItemIssue } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { taskStatusVar, taskStatusVarDefault } from "../../../lib/status-colors";
import { PriorityIcon } from "../../PriorityIcon";
import { StatusGlyph } from "../../StatusGlyph";
import { AddPlanTaskDialog } from "./AddPlanTaskDialog";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import { PRIORITY_ORDER, sortPlanTasks } from "./roadmap-status";
import { FixTaskDialog, MoveTaskDialog, ReopenTaskDialog } from "./TaskActionDialogs";
import { canMoveTask, canReworkTask } from "./task-actions";
import { hueStyle } from "./roadmap-format";
import { useIssuePlanLink } from "./use-plan-mutations";

const SUMMARY_MAX = 400;
const KNOWN_TASK_STATUSES = ["backlog", "todo", "in_progress", "in_review", "done", "blocked", "cancelled"];

function TaskStatusChip({ status }: { status: string }) {
  const { t } = useForkTranslation();
  const known = KNOWN_TASK_STATUSES.includes(status);
  return (
    <span
      className={cn(
        "status-chip inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs",
        status === "cancelled" && "line-through",
      )}
      style={hueStyle(taskStatusVar[status] ?? taskStatusVarDefault)}
    >
      <StatusGlyph status={status} size="sm" />
      {known ? t(`roadmap.item.taskStatus.${status}`) : status.replace(/_/g, " ")}
    </span>
  );
}

function PriorityCell({ priority }: { priority: string | null }) {
  const { t } = useForkTranslation();
  if (priority === null || !(PRIORITY_ORDER as readonly string[]).includes(priority)) {
    return <span className="text-muted-foreground">{t("roadmap.item.priority.none")}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <PriorityIcon priority={priority} />
      {t(`roadmap.item.priority.${priority}`)}
    </span>
  );
}

function TaskRow({ item, task }: { item: RoadmapItemDetail; task: RoadmapItemIssue }) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const link = useIssuePlanLink();
  const fieldId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.summary ?? "");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [dialog, setDialog] = useState<"reopen" | "fix" | "move" | null>(null);
  const href = `/issues/${task.identifier ?? task.id}`;
  const inPlan = item.kind === "release" ? t("roadmap.item.tasks.inRelease") : t("roadmap.item.tasks.inCampaign");
  const fail = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    pushToast({ title: t("roadmap.item.tasks.saveError", { message }), tone: "error" });
  };

  const saveSummary = () => {
    const summary = draft.trim().slice(0, SUMMARY_MAX);
    link.mutate(
      { issueId: task.id, body: { kind: item.kind, roadmapItemId: item.id, summary: summary || null } },
      {
        onSuccess: () => {
          setEditing(false);
          pushToast({ title: t("roadmap.item.tasks.saved"), tone: "success" });
        },
        onError: fail,
      },
    );
  };

  const remove = () => {
    link.mutate(
      { issueId: task.id, body: { kind: item.kind, roadmapItemId: null } },
      {
        onSuccess: () => pushToast({ title: t("roadmap.item.tasks.removed"), body: task.title, tone: "success" }),
        onError: fail,
      },
    );
  };

  return (
    <tr className="border-t border-border align-top">
      <td className="whitespace-nowrap px-4 py-3">
        <Link to={href} className="font-mono text-xs text-muted-foreground underline-offset-4 hover:underline">
          {task.identifier ?? "—"}
        </Link>
      </td>
      <td className="px-4 py-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Link to={href} className="font-medium text-foreground underline-offset-4 hover:underline">
            {task.title}
          </Link>
          {editing ? (
            <div className="flex max-w-xl flex-col gap-2">
              <label htmlFor={fieldId} className="text-xs text-muted-foreground">
                {t("roadmap.item.tasks.summaryLabel")}
              </label>
              <Textarea
                id={fieldId}
                rows={2}
                value={draft}
                maxLength={SUMMARY_MAX}
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-11 sm:h-9"
                  onClick={() => {
                    setDraft(task.summary ?? "");
                    setEditing(false);
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button type="button" size="sm" className="h-11 sm:h-9" disabled={link.isPending} onClick={saveSummary}>
                  {t("roadmap.item.tasks.save")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-1">
              <p className="min-w-0 text-xs leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">{inPlan}</span>{" "}
                {task.summary ?? t("roadmap.item.tasks.noSummary")}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("roadmap.item.tasks.editSummary", { title: task.title })}
                onClick={() => {
                  setDraft(task.summary ?? "");
                  setEditing(true);
                }}
              >
                <Pencil />
              </Button>
            </div>
          )}
          {canReworkTask(task.status) || canMoveTask(item, task.status) ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {canReworkTask(task.status) ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-11 sm:h-8"
                    aria-label={t("roadmap.item.tasks.reopen.actionLabel", { title: task.title })}
                    onClick={() => setDialog("reopen")}
                  >
                    <RotateCcw aria-hidden="true" />
                    {t("roadmap.item.tasks.reopen.action")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-11 sm:h-8"
                    aria-label={t("roadmap.item.tasks.fix.actionLabel", { title: task.title })}
                    onClick={() => setDialog("fix")}
                  >
                    <Wrench aria-hidden="true" />
                    {t("roadmap.item.tasks.fix.action")}
                  </Button>
                </>
              ) : null}
              {canMoveTask(item, task.status) ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-11 sm:h-8"
                  aria-label={t("roadmap.item.tasks.move.actionLabel", { title: task.title })}
                  onClick={() => setDialog("move")}
                >
                  <ArrowRightLeft aria-hidden="true" />
                  {t("roadmap.item.tasks.move.action")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-3 text-sm">
        <PriorityCell priority={task.priority} />
      </td>
      <td className="px-4 py-3 text-sm text-foreground">
        {task.assigneeAgentName ?? <span className="text-muted-foreground">{t("roadmap.item.tasks.unassigned")}</span>}
      </td>
      <td className="px-4 py-3">
        <TaskStatusChip status={task.status} />
      </td>
      <td className="px-4 py-3 text-right">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("roadmap.item.tasks.removeLabel", { title: task.title })}
          title={t("roadmap.item.tasks.remove")}
          disabled={link.isPending}
          onClick={() => setConfirmRemove(true)}
        >
          <X />
        </Button>
        <ConfirmActionDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title={t("roadmap.item.tasks.removeTitle")}
          text={t("roadmap.item.tasks.removeText", { title: task.title })}
          confirmLabel={t("roadmap.item.tasks.remove")}
          onConfirm={remove}
        />
        <ReopenTaskDialog item={item} task={task} open={dialog === "reopen"} onOpenChange={(next) => setDialog(next ? "reopen" : null)} />
        <FixTaskDialog item={item} task={task} open={dialog === "fix"} onOpenChange={(next) => setDialog(next ? "fix" : null)} />
        <MoveTaskDialog item={item} task={task} open={dialog === "move"} onOpenChange={(next) => setDialog(next ? "move" : null)} />
      </td>
    </tr>
  );
}

/** The plan's tasks: priority first, each with what it does in this plan and what can be done with it. */
export function PlanTasks({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const [adding, setAdding] = useState(false);
  const tasks = sortPlanTasks(item.issues);
  // Private tasks the viewer may not read are left out by the server and only counted.
  const hiddenCount = item.hiddenIssueCount ?? 0;
  const hiddenNote = hiddenCount > 0 ? t("roadmap.item.tasks.hidden", { count: hiddenCount }) : null;
  const addButton = (
    <Button type="button" variant="outline" size="sm" className="h-11 self-start sm:h-9" onClick={() => setAdding(true)}>
      <Plus aria-hidden="true" />
      {t("roadmap.item.tasks.add.action")}
    </Button>
  );
  if (tasks.length === 0) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
        <p className="text-sm text-muted-foreground">{hiddenNote ?? t("roadmap.item.tasks.empty")}</p>
        {addButton}
        <AddPlanTaskDialog item={item} open={adding} onOpenChange={setAdding} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {item.kind === "release" ? t("roadmap.item.tasks.actionsHelp") : t("roadmap.item.tasks.actionsHelpCampaign")}
        </p>
        {addButton}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {/* `relative` keeps the screen-reader-only header label inside this scroll box on phones. */}
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-2xl text-left text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.item.tasks.id")}</th>
                <th scope="col" className="min-w-64 px-4 py-2.5 font-medium">
                  {item.kind === "release" ? t("roadmap.item.tasks.taskRelease") : t("roadmap.item.tasks.taskCampaign")}
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.item.tasks.priority")}</th>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.item.tasks.assignee")}</th>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("roadmap.item.tasks.status")}</th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  <span className="sr-only">{t("roadmap.item.tasks.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <TaskRow key={task.id} item={item} task={task} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
          {t("roadmap.item.tasks.sortNote")}
          {hiddenNote ? ` · ${hiddenNote}` : null}
        </p>
      </div>
      <AddPlanTaskDialog item={item} open={adding} onOpenChange={setAdding} />
    </div>
  );
}
