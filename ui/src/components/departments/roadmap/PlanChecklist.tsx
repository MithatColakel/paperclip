import { useId } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import type { RoadmapItemDetail } from "@paperclipai/shared";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { releasesApi } from "../../../api/releases";
import { roadmapKeys } from "../../../api/roadmap";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { useReleaseErrorMessage, useReleaseNotes } from "./use-release-notes";
import { STORE_PAGE_STEP_KEY } from "./release-notes-model";
import { checklistOwnerRole, checklistProgress, toggleChecklist } from "./roadmap-status";
import { hueStyle, useChecklistStepText, useRoadmapDates } from "./roadmap-format";
import { useRoadmapRefresh } from "./use-plan-mutations";

/** "Yenilikler: 2/3 dil onaylı" under the store-page step, linking to the release-notes tab. */
function StoreNotesState({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const notes = useReleaseNotes(item.id, true);
  if (!notes.data) return null;
  const { approved, total } = notes.data.storeApproval;
  const text =
    total === 0
      ? t("roadmap.item.checklist.storeNotesNone")
      : t("roadmap.item.checklist.storeNotes", { approved, total });
  return (
    <Link
      to="?tab=release-notes"
      className={cn(
        "inline-flex items-center gap-1.5 self-start text-xs font-medium underline-offset-4 hover:underline",
        total > 0 && approved === total ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <FileText aria-hidden="true" className="size-3.5" />
      {text}
    </Link>
  );
}

/** The release or campaign checklist; ticking a step saves that one step at once. */
export function PlanChecklist({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const stepText = useChecklistStepText();
  const queryClient = useQueryClient();
  const refresh = useRoadmapRefresh();
  const errorMessage = useReleaseErrorMessage();
  const { pushToast } = useToastActions();
  const baseId = useId();
  const key = roadmapKeys.item(item.id);

  const save = useMutation({
    mutationFn: ({ stepKey, done }: { stepKey: string; done: boolean }) =>
      releasesApi.setChecklistStep(item.id, stepKey, { done }),
    onMutate: async ({ stepKey, done }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<RoadmapItemDetail>(key);
      queryClient.setQueryData<RoadmapItemDetail>(key, (current) =>
        current ? { ...current, checklist: toggleChecklist(current.checklist, stepKey, done) } : current,
      );
      return { previous };
    },
    onSuccess: (updated) => {
      // The server's list holds every step as saved, other people's ticks included.
      queryClient.setQueryData<RoadmapItemDetail>(key, (current) =>
        current ? { ...current, checklist: updated.checklist, updatedAt: updated.updatedAt } : current,
      );
    },
    onError: (error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      pushToast({ title: t("roadmap.item.checklist.saveError", { message: errorMessage(error) }), tone: "error" });
    },
    onSettled: () => refresh(),
  });

  const { done, total } = checklistProgress(item.checklist);
  if (total === 0) {
    return (
      <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
        {t("roadmap.item.checklist.empty")}
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{t("roadmap.item.tabs.checklist")}</h2>
        <span className="text-xs text-muted-foreground">{t("roadmap.item.checklist.progress", { done, total })}</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={t("roadmap.item.tabs.checklist")}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
      >
        <div
          className="status-fill h-full rounded-full"
          style={{ ...hueStyle("--status-task-icon-done"), width: `${(done / total) * 100}%` }}
        />
      </div>
      <ul className="flex flex-col">
        {item.checklist.map((entry) => {
          const id = `${baseId}-${entry.key}`;
          const role = checklistOwnerRole(entry.owner);
          const owner = role ? t(`roadmap.owners.${role}`) : entry.owner;
          const saving = save.isPending && save.variables?.stepKey === entry.key;
          return (
            <li
              key={entry.key}
              className="flex flex-col gap-1.5 border-t border-border py-3 first:border-t-0 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Checkbox
                  id={id}
                  className="mt-0.5 size-5"
                  checked={entry.done}
                  disabled={saving}
                  onCheckedChange={(value) => save.mutate({ stepKey: entry.key, done: value === true })}
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <label
                    htmlFor={id}
                    className={cn("cursor-pointer text-sm text-foreground", entry.done && "text-muted-foreground line-through")}
                  >
                    {stepText(entry.label)}
                  </label>
                  {entry.note ? <span className="text-xs text-muted-foreground">{entry.note}</span> : null}
                  {item.kind === "release" && entry.key === STORE_PAGE_STEP_KEY ? <StoreNotesState item={item} /> : null}
                </div>
              </div>
              <span className="pl-8 text-xs text-muted-foreground sm:w-40 sm:pl-0">
                {owner ? `${t("roadmap.item.checklist.owner")}: ${owner}` : null}
              </span>
              <span className="pl-8 text-xs text-muted-foreground sm:w-36 sm:pl-0">
                {entry.done
                  ? entry.doneAt
                    ? t("roadmap.item.checklist.doneAt", { date: dates.dateTime(entry.doneAt) })
                    : t("roadmap.status.finished")
                  : t("roadmap.item.checklist.open")}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
