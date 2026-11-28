import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Hammer } from "lucide-react";
import type { CreativeItemSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { creativeKeys } from "../../../api/creative";
import { designScreenKeys, designScreensApi } from "../../../api/designScreens";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { ToneChip } from "../creative/CreativeChips";
import { designErrorText } from "./design-model";
import { taskStatusLabel } from "../task-status";

const STATUS_TONE: Record<string, string> = {
  backlog: "--status-task-backlog",
  todo: "--status-task-todo",
  in_progress: "--status-task-in_progress",
  in_review: "--status-task-in_review",
  blocked: "--status-task-blocked",
  done: "--status-task-done",
  cancelled: "--status-task-cancelled",
};

const KNOWN_STATUSES = new Set(Object.keys(STATUS_TONE));

interface BuildTaskChipProps {
  piece: Pick<CreativeItemSummary, "id" | "kind" | "stage" | "buildIssue" | "buildIssueHidden">;
  /** The product's builder (from its roles), shown while nobody else holds the task. */
  builderName?: string | null;
  /** Owners, admins and the design's deciders may open a missing build task by hand. */
  canOpen: boolean;
  /** Called when the roles are what is missing (a builder). */
  onOpenRoles?: () => void;
}

/**
 * An approved design's build task: the task, who holds it and its status.
 * When the design is approved but no build task opened (no builder at the
 * time), a banner offers to open it.
 */
export function BuildTaskChip({ piece, builderName, canOpen, onOpenRoles }: BuildTaskChipProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const retry = useMutation({
    mutationFn: () => designScreensApi.retryBuildTask(piece.id),
    onSuccess: async () => {
      pushToast({ title: t("designs.build.opened"), tone: "success" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: designScreenKeys.all }),
        queryClient.invalidateQueries({ queryKey: creativeKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]);
    },
  });

  if (piece.kind !== "design") return null;
  const build = piece.buildIssue;
  if (build) {
    const status = KNOWN_STATUSES.has(build.status) ? build.status : "todo";
    const holder = build.assigneeAgentName ?? builderName ?? null;
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
        <Hammer aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <Link
          to={`/issues/${build.identifier ?? build.id}`}
          className="inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:underline md:min-h-0"
        >
          {t("designs.build.task", { task: build.identifier ?? build.title })}
        </Link>
        <ToneChip tone={STATUS_TONE[status]!}>{taskStatusLabel(status, t)}</ToneChip>
        {holder ? <span className="text-xs text-muted-foreground">{t("designs.build.holder", { name: holder })}</span> : null}
      </div>
    );
  }
  if (piece.buildIssueHidden) {
    // The build task is open, but the viewer may not read it: no link, and nothing to open again.
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
        <Hammer aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-medium text-foreground">{t("designs.build.hidden")}</span>
      </div>
    );
  }
  if (piece.stage !== "final" && piece.stage !== "live") return null;
  const failure = retry.isError ? designErrorText(retry.error) : null;
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm">
      <p className="text-foreground">{t("designs.build.banner")}</p>
      {canOpen ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 self-start"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
        >
          <Hammer aria-hidden="true" />
          {retry.isPending ? t("designs.build.opening") : t("designs.build.open")}
        </Button>
      ) : null}
      {failure ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
          {t(failure.key, failure.values)}
          {failure.rolesHint && onOpenRoles ? (
            <Button type="button" variant="link" className="h-auto p-0" onClick={onOpenRoles}>
              {t("designs.errors.rolesLink")}
            </Button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
