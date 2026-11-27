import { useEffect, useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { IssueWaitKind, IssueWaitReasonInput, IssueWaitReasonView } from "@paperclipai/shared";
import { ISSUE_WAIT_NOTE_MAX } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { releaseWorkApi, releaseWorkKeys } from "../../../api/releaseWork";
import { useOptionalToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { dateInputToIso, isoToDateInput, releaseWorkErrorText } from "./release-tag-format";

/** The waits a person states here; a wait on another task is a blocker instead. */
const DIALOG_WAIT_KINDS: IssueWaitKind[] = ["person", "device", "date", "other"];

export type WaitReasonDialogMode = "hold" | "edit";

interface WaitReasonDialogProps {
  issueId: string;
  companyId: string;
  mode: WaitReasonDialogMode;
  /** The stored wait, when editing one. */
  current: IssueWaitReasonView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * "Beklet" / "Neyi bekliyor?": puts a task on hold with what it waits for
 * (`PATCH /issues/:id` with `waitReason`), or changes or removes the stored
 * wait of a blocked task. Cancel left, the action right (AGENTS.md §9).
 */
export function WaitReasonDialog({ issueId, companyId, mode, current, open, onOpenChange }: WaitReasonDialogProps) {
  const { t } = useForkTranslation();
  const toast = useOptionalToastActions();
  const queryClient = useQueryClient();
  const formId = useId();
  const [kind, setKind] = useState<IssueWaitKind>("person");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(current && current.kind !== "task" ? current.kind : "person");
    setNote(current?.note ?? "");
    setDate(isoToDateInput(current?.untilAt));
    setProblem(null);
  }, [open, current]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: releaseWorkKeys.all }),
      queryClient.invalidateQueries({ queryKey: ["issues", "detail"] }),
      queryClient.invalidateQueries({ queryKey: ["issues", companyId] }),
    ]);
  };

  const save = useMutation({
    mutationFn: async (input: IssueWaitReasonInput): Promise<void> => {
      if (mode === "hold") await releaseWorkApi.blockWithReason(issueId, input);
      else await releaseWorkApi.setWaitReason(issueId, input);
    },
    onSuccess: async () => {
      toast?.pushToast({ title: t(mode === "hold" ? "releases.dialog.savedHold" : "releases.dialog.savedEdit"), tone: "success" });
      onOpenChange(false);
      await refresh();
    },
    onError: (error) => setProblem(releaseWorkErrorText(error, t)),
  });

  const clear = useMutation({
    mutationFn: () => releaseWorkApi.clearWaitReason(issueId),
    onSuccess: async () => {
      toast?.pushToast({ title: t("releases.dialog.cleared"), tone: "success" });
      onOpenChange(false);
      await refresh();
    },
    onError: (error) => setProblem(releaseWorkErrorText(error, t)),
  });

  const busy = save.isPending || clear.isPending;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = note.trim();
    if (!trimmed) {
      setProblem(t("releases.dialog.noteRequired"));
      return;
    }
    const untilAt = date ? dateInputToIso(date) : null;
    if (kind === "date" && !untilAt) {
      setProblem(t("releases.dialog.dateRequired"));
      return;
    }
    setProblem(null);
    save.mutate({ kind, note: trimmed, untilAt: untilAt ?? null });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!busy ? onOpenChange(next) : undefined)}>
      <DialogContent className="sm:max-w-lg">
        <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader className="text-left">
            <DialogTitle>{t(mode === "hold" ? "releases.dialog.holdTitle" : "releases.dialog.editTitle")}</DialogTitle>
            <DialogDescription>{t("releases.dialog.intro")}</DialogDescription>
          </DialogHeader>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium text-foreground">{t("releases.dialog.kindLabel")}</legend>
            <div className="flex flex-wrap gap-2">
              {DIALOG_WAIT_KINDS.map((option) => (
                <Button
                  key={option}
                  type="button"
                  size="sm"
                  variant={kind === option ? "default" : "outline"}
                  aria-pressed={kind === option}
                  className="h-11 sm:h-9"
                  onClick={() => setKind(option)}
                  disabled={busy}
                >
                  {t(`releases.waitKind.${option}`)}
                </Button>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <Label htmlFor={`${formId}-note`}>{t("releases.dialog.noteLabel")}</Label>
            <Textarea
              id={`${formId}-note`}
              value={note}
              maxLength={ISSUE_WAIT_NOTE_MAX}
              placeholder={t("releases.dialog.notePlaceholder")}
              onChange={(event) => setNote(event.target.value)}
              disabled={busy}
              rows={3}
            />
          </div>

          {kind === "date" ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${formId}-date`}>{t("releases.dialog.dateLabel")}</Label>
              <Input
                id={`${formId}-date`}
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                disabled={busy}
              />
            </div>
          ) : null}

          {problem ? (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {problem}
            </p>
          ) : null}

          <DialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={() => onOpenChange(false)} disabled={busy}>
                {t("common.cancel")}
              </Button>
              {mode === "edit" && current ? (
                <Button
                  type="button"
                  variant="ghost"
                  className={cn("h-11 text-destructive sm:h-9")}
                  onClick={() => clear.mutate()}
                  disabled={busy}
                >
                  {t("releases.dialog.clear")}
                </Button>
              ) : null}
            </div>
            <Button type="submit" className="h-11 sm:h-9" disabled={busy}>
              {busy ? t("releases.dialog.saving") : t(mode === "hold" ? "releases.dialog.hold" : "releases.dialog.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
