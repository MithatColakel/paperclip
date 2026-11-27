import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LayoutGrid } from "lucide-react";
import {
  DEFAULT_ORGANIZATION_PRESET,
  type ArchivedDepartmentSummary,
  type OrganizationSetupPreview,
} from "@paperclipai/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { roomSettingsApi, roomSettingsKeys } from "../../../api/roomSettings";
import { RoomDot } from "../../../components/departments/rooms/RoomVisuals";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { ArchivedRooms, RoutingTable, SectionCard } from "./RoomSettingsParts";
import { errorText } from "./room-form";

/** The rooms and decision types a preset would set up, as the preview reads them. */
function PresetRooms({ preview }: { preview: OrganizationSetupPreview }) {
  const { t } = useForkTranslation();
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {preview.rooms.map((room) => (
        <li key={room.key} className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <RoomDot color={room.color} />
            <span className="text-sm font-semibold text-foreground">{room.name}</span>
            {room.state !== "new" ? (
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-foreground">
                {t(`roomSettings.setup.state.${room.state}`)}
              </span>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">{room.description}</p>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{t("roomSettings.setup.typesLabel")}</span>
            <ul className="flex flex-wrap gap-1.5">
              {room.categories.map((category) => (
                <li key={category} className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                  {t(`categories.${category}`)}
                </li>
              ))}
            </ul>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Settings › Odalar for a company without rooms: what the preset sets up, who
 * would decide each type, and "Odaları kur" after a confirmation. Applying
 * twice is safe on the server; nothing is applied without the owner's click.
 */
export function SetupPanel({
  companyId,
  canManage,
  archivedRooms,
  restoringId,
  onRestore,
  onAddRoom,
}: {
  companyId: string;
  canManage: boolean;
  archivedRooms: readonly ArchivedDepartmentSummary[];
  restoringId: string | null;
  onRestore: (room: ArchivedDepartmentSummary) => void;
  onAddRoom: () => void;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const preset = DEFAULT_ORGANIZATION_PRESET;

  const previewQuery = useQuery({
    queryKey: roomSettingsKeys.setupPreview(companyId, preset),
    queryFn: () => roomSettingsApi.setupPreview(companyId, preset),
  });
  const apply = useMutation({
    mutationFn: () => roomSettingsApi.applyPreset(companyId, preset),
    onSuccess: async () => {
      setConfirmOpen(false);
      pushToast({ title: t("roomSettings.setup.applied"), tone: "success" });
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (error) => {
      setConfirmOpen(false);
      const text = errorText(error);
      pushToast({ title: t("roomSettings.setup.applyError"), body: t(`roomSettings.errors.${text.key}`, text.values), tone: "error" });
    },
  });

  const preview = previewQuery.data;
  const roomNames = preview?.rooms.map((room) => room.name).join(", ") ?? "";

  return (
    <div className="flex flex-col gap-6">
      <SectionCard title={t("roomSettings.setup.title")} description={t("roomSettings.setup.text")}>
        {previewQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : previewQuery.isError || !preview ? (
          <div role="alert" className="flex flex-col gap-2 text-sm">
            <p className="text-foreground">{t("roomSettings.setup.previewError")}</p>
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => void previewQuery.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
              <LayoutGrid aria-hidden="true" className="size-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">{t("roomSettings.setup.templateLabel")}</span>
              <span className="text-sm font-semibold text-foreground">{preview.name}</span>
            </div>
            <PresetRooms preview={preview} />
            {preview.categoryMoves.length > 0 ? (
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium text-foreground">{t("roomSettings.setup.movesTitle")}</span>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
                  {preview.categoryMoves.map((move) => (
                    <li key={move.category}>
                      {t("roomSettings.setup.move", {
                        type: t(`categories.${move.category}`),
                        from: move.from.name,
                        to: preview.rooms.find((room) => room.key === move.toKey)?.name ?? move.toKey,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-foreground">{t("roomSettings.setup.routingTitle")}</h3>
              <RoutingTable
                rows={preview.routing}
                owners={preview.owners}
                timing={preview.timing}
                caption={t("roomSettings.setup.routingTitle")}
              />
              <p className="text-xs text-muted-foreground">
                {t("roomSettings.timing.normal", { answer: preview.timing.normal.answerHours, owner: preview.timing.normal.ownerHours })}{" "}
                {t("roomSettings.timing.urgent", { answer: preview.timing.urgent.answerHours, owner: preview.timing.urgent.ownerHours })}
              </p>
            </div>
            <p className="text-sm text-muted-foreground">{t("roomSettings.setup.afterNote")}</p>
            {canManage ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-10" onClick={onAddRoom}>
                  {t("roomSettings.setup.addOne")}
                </Button>
                <Button type="button" className="min-h-11 sm:min-h-10" disabled={apply.isPending} onClick={() => setConfirmOpen(true)}>
                  {t("roomSettings.setup.apply")}
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("roomSettings.setup.managersOnly")}</p>
            )}
          </div>
        )}
      </SectionCard>

      <ArchivedRooms rooms={archivedRooms} canManage={canManage} busyId={restoringId} onRestore={onRestore} />

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !apply.isPending && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader className="text-left">
            <AlertDialogTitle>{t("roomSettings.setup.confirmTitle", { count: preview?.rooms.length ?? 0 })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("roomSettings.setup.confirmText", { rooms: roomNames, types: preview?.routing.length ?? 0 })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* The company has no active room: setting them up switches on routing and the card rules. */}
          <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
            {t("roomSettings.setup.firstRoomNote")}
          </p>
          <AlertDialogFooter className="flex-row justify-between sm:justify-between">
            <AlertDialogCancel className="h-11 sm:h-10" disabled={apply.isPending}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ className: "h-11 sm:h-10" })}
              disabled={apply.isPending}
              onClick={(event) => {
                event.preventDefault();
                apply.mutate();
              }}
            >
              {apply.isPending ? t("roomSettings.setup.applying") : t("roomSettings.setup.apply")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
