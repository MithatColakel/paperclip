import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DepartmentArchiveBlockers, DepartmentSummary } from "@paperclipai/shared";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { roomSettingsApi, roomSettingsKeys } from "../../../api/roomSettings";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { archivePlan, blockersFromError, errorText } from "./room-form";

function BlockerList({ blockers }: { blockers: DepartmentArchiveBlockers }) {
  const { t } = useForkTranslation();
  const lines: string[] = [];
  if (blockers.agents.length > 0) {
    lines.push(t("roomSettings.archive.agentsLine", { count: blockers.agents.length, names: blockers.agents.map((agent) => agent.name).join(", ") }));
  }
  if (blockers.projects.length > 0) {
    lines.push(t("roomSettings.archive.projectsLine", { count: blockers.projects.length, names: blockers.projects.map((project) => project.name).join(", ") }));
  }
  if (blockers.roadmapItems.length > 0) {
    lines.push(t("roomSettings.archive.itemsLine", { count: blockers.roadmapItems.length, names: blockers.roadmapItems.map((item) => item.title).join(", ") }));
  }
  if (blockers.openTasks > 0) lines.push(t("roomSettings.archive.tasksLine", { count: blockers.openTasks }));
  if (blockers.pendingDecisions > 0) lines.push(t("roomSettings.archive.decisionsLine", { count: blockers.pendingDecisions }));
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-foreground">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * Archiving a room. The dialog first reads from the server what the room
 * still holds (`GET /departments/:id/archive-blockers`: open releases and
 * campaigns and the real counts too). Decision types must go to another room
 * first (the owner picks where in the editor); other work only warns, and
 * "Yine de arşivle" (force) is offered only once the server's list is shown.
 * A refusal that comes with a newer list replaces it.
 */
export function ArchiveRoomDialog({
  open,
  onOpenChange,
  companyId,
  room,
  onArchived,
  onGoToTypes,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  room: DepartmentSummary;
  onArchived: () => void;
  onGoToTypes: () => void;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [error, setError] = useState<string | null>(null);
  // "Karar türlerine git" closes the dialog; the focus goes to the types once it has closed.
  const goToTypes = useRef(false);
  const blockersKey = roomSettingsKeys.archiveBlockers(companyId, room.id);

  const blockersQuery = useQuery({
    queryKey: blockersKey,
    queryFn: () => roomSettingsApi.archiveBlockers(room.id),
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const plan = blockersQuery.data ? archivePlan(blockersQuery.data) : null;

  const archive = useMutation({
    mutationFn: (force: boolean) => roomSettingsApi.archiveRoom(room.id, force),
    onMutate: () => setError(null),
    onSuccess: async (result) => {
      pushToast({
        title: t("roomSettings.archive.archived", { room: room.name }),
        body:
          result.releasedCategories.length > 0
            ? t("roomSettings.archive.released", {
              types: result.releasedCategories.map((category) => t(`categories.${category}`)).join(", "),
            })
            : undefined,
        tone: "success",
      });
      onOpenChange(false);
      onArchived();
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (failure) => {
      // The room changed after the dialog read it: the server's newer list replaces it.
      const blockers = blockersFromError(failure);
      if (blockers) {
        queryClient.setQueryData(blockersKey, blockers);
        void queryClient.invalidateQueries({ queryKey: queryKeys.departments.list(companyId), exact: true });
        return;
      }
      const text = errorText(failure);
      setError(t(`roomSettings.errors.${text.key}`, text.values));
    },
  });

  const title =
    plan?.kind === "moveTypesFirst"
      ? t("roomSettings.archive.titleTypes")
      : plan?.kind === "warn"
        ? t("roomSettings.archive.titleWarn", { room: room.name })
        : t("roomSettings.archive.titleReady", { room: room.name });

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (archive.isPending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (!goToTypes.current) return;
          goToTypes.current = false;
          event.preventDefault();
          onGoToTypes();
        }}
      >
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {!plan
              ? blockersQuery.isError
                ? t("roomSettings.archive.loadError")
                : t("roomSettings.archive.checking")
              : plan.kind === "moveTypesFirst"
                ? t("roomSettings.archive.textTypes", {
                  types: plan.categories.map((category) => t(`categories.${category}`)).join(", "),
                })
                : plan.kind === "warn"
                  ? t("roomSettings.archive.textWarn")
                  : t("roomSettings.archive.textReady")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {plan?.kind === "warn" ? <BlockerList blockers={plan.blockers} /> : null}
        {!plan && blockersQuery.isError ? (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => void blockersQuery.refetch()}>
            {t("common.retry")}
          </Button>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter className="flex-row justify-between sm:justify-between">
          <AlertDialogCancel className="h-11 sm:h-10" disabled={archive.isPending}>
            {t("common.cancel")}
          </AlertDialogCancel>
          {plan?.kind === "moveTypesFirst" ? (
            <Button
              type="button"
              className="h-11 sm:h-10"
              onClick={() => {
                goToTypes.current = true;
                onOpenChange(false);
              }}
            >
              {t("roomSettings.archive.goToTypes")}
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              className="h-11 sm:h-10"
              disabled={!plan || archive.isPending || blockersQuery.isFetching}
              onClick={() => plan && archive.mutate(plan.kind === "warn")}
            >
              {plan?.kind === "warn" ? t("roomSettings.archive.force") : t("roomSettings.archive.confirm")}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
