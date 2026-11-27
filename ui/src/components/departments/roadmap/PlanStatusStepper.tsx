import { useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import type { RoadmapItemDetail, RoadmapItemStatus } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { ConfirmActionDialog } from "./ConfirmActionDialog";
import {
  STATUS_FILL_TEXT,
  canCancel,
  needsConfirmation,
  nextStatuses,
  planPlatform,
  reopenStatus,
  stepStates,
} from "./roadmap-status";
import { hueStyle } from "./roadmap-format";
import { usePlanUpdate } from "./use-plan-mutations";

const DONE_HUE = hueStyle("--status-task-icon-done");
/** How long the "Undo" toast stays after a stage change. */
const UNDO_TTL_MS = 10_000;

/**
 * The plan's stages in the shared order with the current one highlighted,
 * the main next move, and cancel (after a confirmation). Every stage change
 * can be undone from its toast, and a plan that is over can be reopened.
 */
export function PlanStatusStepper({ item }: { item: RoadmapItemDetail }) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const update = usePlanUpdate(item.id);
  const [confirming, setConfirming] = useState<RoadmapItemStatus | null>(null);
  const platform = planPlatform(item);
  const steps = stepStates(item.kind, item.status, platform);
  const moves = nextStatuses(item.kind, item.status, platform);
  const reopenTo = reopenStatus(item.kind, item.status, platform);

  const move = (status: RoadmapItemStatus, undoTo: RoadmapItemStatus | null) => {
    update.mutate(
      { status },
      {
        onSuccess: () =>
          pushToast({
            title: t("roadmap.item.statusChanged", { status: t(`roadmap.status.${status}`) }),
            tone: "success",
            ...(undoTo && undoTo !== status
              ? {
                  ttlMs: UNDO_TTL_MS,
                  action: { label: t("roadmap.item.undo"), onClick: () => move(undoTo, null) },
                }
              : {}),
          }),
        onError: (error) => {
          const message = error instanceof Error ? error.message : String(error);
          pushToast({ title: t("roadmap.item.statusError", { message }), tone: "error" });
        },
      },
    );
  };
  const request = (status: RoadmapItemStatus) =>
    needsConfirmation(status) ? setConfirming(status) : move(status, item.status);
  const actionLabel = (status: RoadmapItemStatus) =>
    item.kind === "campaign" && item.status === "measuring" && status === "live"
      ? t("roadmap.item.actions.continueLive")
      : t(`roadmap.item.actions.${status}`);

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      {item.status === "cancelled" ? (
        <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
          {t("roadmap.item.cancelledBanner")}
        </p>
      ) : null}
      <ol
        aria-label={t(`roadmap.item.stepsLabel.${item.kind}`)}
        className={cn(
          "flex flex-col gap-3 sm:grid sm:grid-cols-3",
          steps.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-6",
        )}
      >
        {steps.map((step, index) => {
          const done = step.state === "done";
          const current = step.state === "current";
          return (
            <li
              key={step.status}
              aria-current={current ? "step" : undefined}
              className="flex items-center gap-2 sm:flex-col sm:items-stretch"
            >
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border",
                    done && cn("status-fill border-transparent", STATUS_FILL_TEXT),
                    current && "border-foreground bg-foreground",
                    !done && !current && "border-border bg-background",
                  )}
                  style={done ? DONE_HUE : undefined}
                >
                  {done ? <Check className="size-3.5" /> : null}
                  {current ? <span className="size-2 rounded-full bg-background" /> : null}
                </span>
                {index < steps.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className={cn("hidden h-0.5 flex-1 rounded-full lg:block", done ? "status-fill" : "bg-border")}
                    style={done ? DONE_HUE : undefined}
                  />
                ) : null}
              </div>
              <span
                className={cn(
                  "text-sm",
                  current ? "font-semibold text-foreground" : done ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {t(`roadmap.status.${step.status}`)}
                {current ? <span className="font-normal text-muted-foreground">{` · ${t("roadmap.item.now")}`}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {moves.length > 0 || canCancel(item.status) || reopenTo ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {moves.map((status, index) => (
            <Button
              key={status}
              type="button"
              variant={index === 0 ? "default" : "outline"}
              className="h-11 sm:h-10"
              disabled={update.isPending}
              onClick={() => request(status)}
            >
              {actionLabel(status)}
            </Button>
          ))}
          {reopenTo ? (
            <>
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:h-10"
                disabled={update.isPending}
                onClick={() => move(reopenTo, item.status)}
              >
                <RotateCcw aria-hidden="true" />
                {t("roadmap.item.reopen")}
              </Button>
              <span className="text-xs text-muted-foreground">
                {t("roadmap.item.reopenHint", { status: t(`roadmap.status.${reopenTo}`) })}
              </span>
            </>
          ) : null}
          {canCancel(item.status) ? (
            <Button
              type="button"
              variant="ghost"
              className="h-11 text-destructive hover:text-destructive sm:ml-auto sm:h-10"
              disabled={update.isPending}
              onClick={() => setConfirming("cancelled")}
            >
              {t("roadmap.item.cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmActionDialog
        open={confirming !== null}
        onOpenChange={(open) => (!open ? setConfirming(null) : undefined)}
        title={confirming === "stopped" ? t("roadmap.item.confirm.stopTitle") : t("roadmap.item.confirm.cancelTitle")}
        text={confirming === "stopped" ? t("roadmap.item.confirm.stopText") : t("roadmap.item.confirm.cancelText")}
        confirmLabel={
          confirming === "stopped" ? t("roadmap.item.confirm.stopAction") : t("roadmap.item.confirm.cancelAction")
        }
        onConfirm={() => {
          if (confirming) move(confirming, item.status);
          setConfirming(null);
        }}
      />
    </section>
  );
}
