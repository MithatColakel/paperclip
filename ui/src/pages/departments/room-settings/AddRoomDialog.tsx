import { useEffect, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Department } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { roomSettingsApi } from "../../../api/roomSettings";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { ColorPicker } from "./RoomSettingsParts";
import { ROOM_DESCRIPTION_MAX, ROOM_NAME_MAX, errorText } from "./room-form";

/**
 * "Oda ekle": name, colour and an optional description. The server makes the
 * room's address from the name and puts it last; people, agents, products and
 * decision types are chosen in the room's editor right after.
 */
export function AddRoomDialog({
  open,
  onOpenChange,
  companyId,
  suggestedColor,
  firstRoom = false,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  suggestedColor: string;
  /** The company has no active room yet: this one switches on routing and the card rules, said plainly. */
  firstRoom?: boolean;
  onCreated: (room: Department) => void;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const nameId = useId();
  const descriptionId = useId();
  const colorLabelId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(suggestedColor);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setDescription("");
    setColor(suggestedColor);
    setError(null);
  }, [open, suggestedColor]);

  const create = useMutation({
    mutationFn: () =>
      roomSettingsApi.createRoom(companyId, {
        name: name.trim(),
        description: description.trim() || null,
        color,
      }),
    onSuccess: async (room) => {
      pushToast({ title: t("roomSettings.add.created", { room: room.name }), tone: "success" });
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
      onOpenChange(false);
      onCreated(room);
    },
    onError: (failure) => {
      const text = errorText(failure);
      setError(t(`roomSettings.errors.${text.key}`, text.values));
    },
  });

  const trimmed = name.trim();
  const nameProblem = trimmed.length > ROOM_NAME_MAX ? t("roomSettings.editor.problems.nameTooLong") : null;
  const descriptionProblem =
    description.trim().length > ROOM_DESCRIPTION_MAX ? t("roomSettings.editor.problems.descriptionTooLong") : null;
  const canCreate = trimmed.length > 0 && !nameProblem && !descriptionProblem && !create.isPending;

  return (
    <Dialog open={open} onOpenChange={(next) => !create.isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canCreate) create.mutate();
          }}
        >
          <DialogHeader className="text-left">
            <DialogTitle>{t("roomSettings.add.title")}</DialogTitle>
            <DialogDescription>{t("roomSettings.add.text")}</DialogDescription>
          </DialogHeader>
          {firstRoom ? (
            <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
              {t("roomSettings.add.firstRoomNote")}
            </p>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>{t("roomSettings.add.name")}</Label>
            <Input
              id={nameId}
              value={name}
              autoFocus
              maxLength={ROOM_NAME_MAX + 20}
              placeholder={t("roomSettings.add.namePlaceholder")}
              aria-invalid={nameProblem ? true : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {nameProblem ? <p className="text-xs text-destructive">{nameProblem}</p> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <span id={colorLabelId} className="text-sm font-medium text-foreground">
              {t("roomSettings.add.color")}
            </span>
            <ColorPicker value={color} onChange={setColor} labelId={colorLabelId} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={descriptionId}>{t("roomSettings.add.description")}</Label>
            <Textarea
              id={descriptionId}
              value={description}
              rows={2}
              aria-invalid={descriptionProblem ? true : undefined}
              onChange={(event) => setDescription(event.target.value)}
            />
            {descriptionProblem ? <p className="text-xs text-destructive">{descriptionProblem}</p> : null}
          </div>
          {error ? (
            <p id={errorId} role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="flex-row justify-between gap-2 sm:justify-between">
            <Button type="button" variant="outline" className="min-h-11 sm:min-h-10" disabled={create.isPending} onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="min-h-11 sm:min-h-10" disabled={!canCreate} aria-describedby={error ? errorId : undefined}>
              {create.isPending ? t("roomSettings.add.creating") : t("roomSettings.add.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
