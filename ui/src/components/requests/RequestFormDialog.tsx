import { useEffect, useId, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ISSUE_PRIORITIES, type IssuePriority, type RequestDetail } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { issuesApi } from "../../api/issues";
import { projectsApi } from "../../api/projects";
import { requestKeys, requestsApi } from "../../api/requests";
import { useToastActions } from "../../context/ToastContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";

interface RequestFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  /** Edit this request; without it the dialog enters a new one. */
  request?: RequestDetail | null;
  onSaved?: (request: RequestDetail) => void;
}

interface Draft {
  title: string;
  description: string;
  projectId: string;
  priority: IssuePriority;
  dueOn: string;
}

function draftOf(request: RequestDetail | null | undefined): Draft {
  return {
    title: request?.title ?? "",
    description: request?.description ?? "",
    projectId: request?.project?.id ?? "",
    priority: request?.priority ?? "medium",
    dueOn: request?.dueOn ?? "",
  };
}

/**
 * Enter a request, or edit one (fork, Talepler). A new request goes to the
 * board's request assistant at once; its files are uploaded to the request
 * task right after it is created.
 */
export function RequestFormDialog({ open, onOpenChange, companyId, request, onSaved }: RequestFormDialogProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const formId = useId();
  const editing = Boolean(request);
  const [draft, setDraft] = useState<Draft>(() => draftOf(request));
  const [files, setFiles] = useState<File[]>([]);
  const [titleError, setTitleError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(request));
    setFiles([]);
    setTitleError(false);
  }, [open, request]);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
    enabled: open && Boolean(companyId),
    staleTime: 60_000,
  });

  const save = useMutation({
    mutationFn: async () => {
      const input = {
        title: draft.title.trim(),
        description: draft.description.trim() || null,
        projectId: draft.projectId || null,
        priority: draft.priority,
        dueOn: draft.dueOn || null,
      };
      const saved = request ? await requestsApi.update(request.id, input) : await requestsApi.create(companyId, input);
      let failed = 0;
      for (const file of files) {
        try {
          await issuesApi.uploadAttachment(companyId, saved.id, file);
        } catch {
          failed += 1;
        }
      }
      return { saved, failed };
    },
    onSuccess: async ({ saved, failed }) => {
      await queryClient.invalidateQueries({ queryKey: requestKeys.company(companyId) });
      await queryClient.invalidateQueries({ queryKey: requestKeys.detail(saved.id) });
      pushToast({ title: t(editing ? "requests.form.saved" : "requests.form.created"), body: saved.title, tone: "success" });
      if (failed > 0) pushToast({ title: t("requests.form.uploadFailed", { count: failed }), tone: "error" });
      onSaved?.(saved);
      onOpenChange(false);
    },
    onError: (error) => {
      pushToast({
        title: t(editing ? "requests.form.saveError" : "requests.form.error"),
        body: error instanceof Error ? error.message : undefined,
        tone: "error",
      });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.title.trim()) {
      setTitleError(true);
      return;
    }
    save.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-(--sz-85vh) overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(editing ? "requests.form.titleEdit" : "requests.form.titleNew")}</DialogTitle>
          <DialogDescription>{t("requests.form.intro")}</DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-title`}>{t("requests.form.name")}</Label>
            <Input
              id={`${formId}-title`}
              value={draft.title}
              maxLength={200}
              autoFocus
              aria-invalid={titleError || undefined}
              aria-describedby={titleError ? `${formId}-title-error` : undefined}
              placeholder={t("requests.form.namePlaceholder")}
              onChange={(event) => {
                setDraft((value) => ({ ...value, title: event.target.value }));
                if (titleError) setTitleError(false);
              }}
            />
            {titleError ? (
              <p id={`${formId}-title-error`} className="text-xs text-destructive">
                {t("requests.form.titleRequired")}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-description`}>{t("requests.form.description")}</Label>
            <Textarea
              id={`${formId}-description`}
              value={draft.description}
              rows={6}
              placeholder={t("requests.form.descriptionPlaceholder")}
              onChange={(event) => setDraft((value) => ({ ...value, description: event.target.value }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${formId}-product`}>{t("requests.form.product")}</Label>
              <NativeSelect
                id={`${formId}-product`}
                value={draft.projectId}
                onChange={(event) => setDraft((value) => ({ ...value, projectId: event.target.value }))}
              >
                <option value="">{t("requests.form.productNone")}</option>
                {(projectsQuery.data ?? []).map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${formId}-priority`}>{t("requests.form.priority")}</Label>
              <NativeSelect
                id={`${formId}-priority`}
                value={draft.priority}
                onChange={(event) => setDraft((value) => ({ ...value, priority: event.target.value as IssuePriority }))}
              >
                {ISSUE_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {t(`requests.priority.${priority}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${formId}-due`}>{t("requests.form.due")}</Label>
              <Input
                id={`${formId}-due`}
                type="date"
                value={draft.dueOn}
                onChange={(event) => setDraft((value) => ({ ...value, dueOn: event.target.value }))}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${formId}-files`}>{t("requests.form.files")}</Label>
            <Input
              id={`${formId}-files`}
              type="file"
              multiple
              aria-describedby={`${formId}-files-hint`}
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
            <p id={`${formId}-files-hint`} className="text-xs text-muted-foreground">
              {t("requests.form.filesHint")}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("requests.form.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {t(editing ? "requests.form.save" : "requests.form.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
