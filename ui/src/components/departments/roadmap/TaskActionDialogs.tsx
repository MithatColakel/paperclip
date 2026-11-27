import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { RoadmapItemDetail, RoadmapItemIssue } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Link, useNavigate } from "@/lib/router";
import { issuesApi } from "../../../api/issues";
import { roadmapApi, roadmapKeys } from "../../../api/roadmap";
import { useToastActions } from "../../../context/ToastContext";
import { FORK_NAMESPACE, useForkTranslation } from "../../../i18n";
import { PLAN_SUMMARY_MAX, clip } from "./release-notes-model";
import { useRoadmapDates } from "./roadmap-format";
import { dayNumber } from "./roadmap-model";
import {
  FixLinkError,
  finishFix,
  fixTaskCreateBody,
  moveTargetName,
  moveTargets,
  pendingFix,
  rememberFixCreated,
  startFix,
  taskReference,
  type PendingFix,
} from "./task-actions";
import { useRoadmapRefresh } from "./use-plan-mutations";

const NOTE_MAX = 2000;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

type StoredText = (key: string, options?: Record<string, unknown>) => string;

/**
 * Text written into a task (title, description, comment) is Turkish, like
 * every stored text, whatever language the viewer reads the screen in.
 */
function useStoredText(): StoredText {
  const { i18n } = useForkTranslation();
  return useMemo(() => i18n.getFixedT("tr", FORK_NAMESPACE) as unknown as StoredText, [i18n]);
}

interface ActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  submitLabel: string;
  pending: boolean;
  disabled?: boolean;
  onSubmit: () => void;
  children: ReactNode;
}

/** A task action dialog: "Vazgeç" left, the action right, in one row (AGENTS.md §9). */
function ActionDialog({ open, onOpenChange, title, description, submitLabel, pending, disabled, onSubmit, children }: ActionDialogProps) {
  const { t } = useForkTranslation();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </div>
          {children}
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="h-11 sm:h-10" disabled={pending || disabled}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A required note with its label, help and error. */
function NoteField({
  id,
  label,
  hint,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        rows={4}
        value={value}
        maxLength={NOTE_MAX}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface TaskDialogProps {
  item: RoadmapItemDetail;
  task: RoadmapItemIssue;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Puts finished work back to "todo" with a note why; the assignee reads the note on the task. */
export function ReopenTaskDialog({ item, task, open, onOpenChange }: TaskDialogProps) {
  const { t } = useForkTranslation();
  const stored = useStoredText();
  const { pushToast } = useToastActions();
  const refresh = useRoadmapRefresh();
  const fieldId = useId();
  const [note, setNote] = useState("");
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNote("");
    setShowError(false);
  }, [open]);

  const reopen = useMutation({
    mutationFn: () =>
      issuesApi.update(task.id, {
        status: "todo",
        comment: stored("roadmap.item.tasks.reopen.comment", { plan: item.title, note: note.trim() }),
      }),
    onSuccess: async () => {
      onOpenChange(false);
      pushToast({ title: t("roadmap.item.tasks.reopen.done"), body: taskReference(task), tone: "success" });
      await refresh();
    },
    onError: (error) => pushToast({ title: t("roadmap.item.tasks.reopen.error", { message: errorText(error) }), tone: "error" }),
  });

  const missing = !note.trim();
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("roadmap.item.tasks.reopen.title")}
      description={t("roadmap.item.tasks.reopen.text", { task: taskReference(task) })}
      submitLabel={t("roadmap.item.tasks.reopen.submit")}
      pending={reopen.isPending}
      onSubmit={() => {
        setShowError(true);
        if (!missing) reopen.mutate();
      }}
    >
      <NoteField
        id={fieldId}
        label={t("roadmap.item.tasks.reopen.note")}
        hint={t("roadmap.item.tasks.reopen.noteHint")}
        value={note}
        onChange={setNote}
        error={showError && missing ? t("roadmap.item.tasks.reopen.noteRequired") : null}
      />
    </ActionDialog>
  );
}

function newIdempotencyKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `fix-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const fixTaskPath = (created: { id: string; identifier: string | null }) => `/issues/${created.identifier ?? created.id}`;

/**
 * Opens "Düzeltme: <title>" for the same assignee, in this plan, with the
 * note as its description and summary. The original task stays as it is.
 * Two calls (open the task, then link it): when the link fails, the dialog
 * says the task exists and offers only "Plana bağla"; no second task opens.
 */
export function FixTaskDialog({ item, task, open, onOpenChange }: TaskDialogProps) {
  const { t } = useForkTranslation();
  const stored = useStoredText();
  const { pushToast } = useToastActions();
  const navigate = useNavigate();
  const refresh = useRoadmapRefresh();
  const fieldId = useId();
  const [note, setNote] = useState("");
  const [showError, setShowError] = useState(false);
  // The fix already in progress for this task and plan (its key stays until the task is linked).
  const [pending, setPending] = useState<PendingFix | null>(null);
  const newTitle = stored("roadmap.item.tasks.fix.newTitle", { title: task.title });
  const created = pending?.created ?? null;

  useEffect(() => {
    if (!open) return;
    const resumed = pendingFix(item.id, task.id);
    setPending(resumed);
    setNote(resumed?.note ?? "");
    setShowError(false);
  }, [open, item.id, task.id]);

  const open_ = useMutation({
    mutationFn: async () => {
      const fix = startFix(item.id, task.id, note.trim(), newIdempotencyKey);
      let fixTask = fix.created;
      if (!fixTask) {
        const source = await issuesApi.get(task.id);
        const issue = await issuesApi.create(
          item.companyId,
          fixTaskCreateBody({
            source,
            title: newTitle,
            description: stored("roadmap.item.tasks.fix.description", {
              task: taskReference(task),
              plan: item.title,
              note: fix.note,
            }),
            idempotencyKey: fix.idempotencyKey,
          }),
        );
        fixTask = { id: issue.id, identifier: issue.identifier ?? null, title: issue.title };
        rememberFixCreated(item.id, task.id, fixTask);
      }
      try {
        await roadmapApi.setIssueItem(fixTask.id, {
          kind: item.kind,
          roadmapItemId: item.id,
          summary: clip(fix.note, PLAN_SUMMARY_MAX),
        });
      } catch (error) {
        throw new FixLinkError(fixTask, error);
      }
      finishFix(item.id, task.id);
      return fixTask;
    },
    onSuccess: async (fixTask) => {
      setPending(null);
      onOpenChange(false);
      pushToast({
        title: t("roadmap.item.tasks.fix.done", { task: fixTask.identifier ?? fixTask.title }),
        tone: "success",
        action: { label: t("roadmap.item.tasks.fix.openTask"), onClick: () => navigate(fixTaskPath(fixTask)) },
      });
      await refresh();
    },
    onError: (error) => {
      if (error instanceof FixLinkError) {
        // The task exists: the dialog switches to "link it to the plan" and says so.
        setPending(pendingFix(item.id, task.id));
        pushToast({
          title: t("roadmap.item.tasks.fix.linkFailed", { task: error.created.identifier ?? error.created.title }),
          body: errorText(error.linkError),
          tone: "error",
          action: { label: t("roadmap.item.tasks.fix.openTask"), onClick: () => navigate(fixTaskPath(error.created)) },
        });
        void refresh();
        return;
      }
      setPending(pendingFix(item.id, task.id));
      pushToast({ title: t("roadmap.item.tasks.fix.error", { message: errorText(error) }), tone: "error" });
    },
  });

  if (created) {
    const reference = created.identifier ? `${created.identifier} ${created.title}` : created.title;
    return (
      <ActionDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("roadmap.item.tasks.fix.linkPendingTitle")}
        description={t("roadmap.item.tasks.fix.linkPendingText", { task: reference })}
        submitLabel={t("roadmap.item.tasks.fix.linkRetry")}
        pending={open_.isPending}
        onSubmit={() => open_.mutate()}
      >
        <p className="text-sm">
          <Link
            to={fixTaskPath(created)}
            className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4 sm:min-h-6"
          >
            {t("roadmap.item.tasks.fix.openTask")}
          </Link>
        </p>
      </ActionDialog>
    );
  }

  const missing = !note.trim();
  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("roadmap.item.tasks.fix.title")}
      description={t("roadmap.item.tasks.fix.text")}
      submitLabel={t("roadmap.item.tasks.fix.submit")}
      pending={open_.isPending}
      onSubmit={() => {
        setShowError(true);
        if (!missing) open_.mutate();
      }}
    >
      <dl className="grid gap-1 rounded-lg border border-border bg-muted/40 p-3 text-sm">
        <dt className="text-xs text-muted-foreground">{t("roadmap.item.tasks.fix.preview")}</dt>
        <dd className="font-medium text-foreground">{clip(newTitle, 240)}</dd>
        <dd className="text-xs text-muted-foreground">
          {task.assigneeAgentName
            ? t("roadmap.item.tasks.fix.assignee", { name: task.assigneeAgentName })
            : t("roadmap.item.tasks.fix.sameAssignee")}
        </dd>
      </dl>
      <NoteField
        id={fieldId}
        label={t("roadmap.item.tasks.fix.note")}
        hint={t("roadmap.item.tasks.fix.noteHint")}
        value={note}
        onChange={setNote}
        error={showError && missing ? t("roadmap.item.tasks.fix.noteRequired") : null}
      />
    </ActionDialog>
  );
}

/** Moves open work to another open release of the same product; its summary goes with it. */
export function MoveTaskDialog({ item, task, open, onOpenChange }: TaskDialogProps) {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const { pushToast } = useToastActions();
  const refresh = useRoadmapRefresh();
  const fieldId = useId();
  const listQuery = useQuery({
    queryKey: roadmapKeys.list(item.companyId),
    queryFn: () => roadmapApi.list(item.companyId),
    enabled: open,
  });
  const targets = useMemo(() => moveTargets(listQuery.data?.items ?? [], item), [listQuery.data, item]);
  const [targetId, setTargetId] = useState("");

  useEffect(() => {
    if (!open) return;
    setTargetId((current) => (targets.some((target) => target.id === current) ? current : targets[0]?.id ?? ""));
  }, [open, targets]);

  const target = targets.find((candidate) => candidate.id === targetId) ?? null;
  const move = useMutation({
    mutationFn: () =>
      roadmapApi.setIssueItem(task.id, {
        kind: "release",
        roadmapItemId: targetId,
        ...(task.summary ? { summary: task.summary } : {}),
      }),
    onSuccess: async () => {
      onOpenChange(false);
      pushToast({
        title: t("roadmap.item.tasks.move.done", { plan: target ? moveTargetName(target) : "" }),
        body: taskReference(task),
        tone: "success",
      });
      await refresh();
    },
    onError: (error) => pushToast({ title: t("roadmap.item.tasks.move.error", { message: errorText(error) }), tone: "error" }),
  });

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("roadmap.item.tasks.move.title")}
      description={t("roadmap.item.tasks.move.text", { task: taskReference(task), plan: moveTargetName(item) })}
      submitLabel={t("roadmap.item.tasks.move.submit")}
      pending={move.isPending}
      disabled={!target}
      onSubmit={() => {
        if (target) move.mutate();
      }}
    >
      {listQuery.isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {listQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t("roadmap.item.tasks.move.loadError", { message: errorText(listQuery.error) })}
        </p>
      ) : null}
      {listQuery.isSuccess && targets.length === 0 ? (
        <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">{t("roadmap.item.tasks.move.none")}</p>
      ) : null}
      {targets.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={fieldId}>{t("roadmap.item.tasks.move.target")}</Label>
          <NativeSelect id={fieldId} value={targetId} onChange={(event) => setTargetId(event.target.value)}>
            {targets.map((candidate) => {
              const targetDay = dayNumber(candidate.targetDate);
              return (
                <option key={candidate.id} value={candidate.id}>
                  {moveTargetName(candidate)}
                  {targetDay !== null ? ` · ${dates.day(targetDay)}` : ""}
                </option>
              );
            })}
          </NativeSelect>
        </div>
      ) : null}
    </ActionDialog>
  );
}
